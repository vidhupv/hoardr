import { execFile } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { lstat, mkdtemp, open, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, extname, isAbsolute, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import {
  fileIdentity, matchesFile, matchesIdentity, scan, validateFile, validateParents, within,
} from './scan.mjs';

const execute = promisify(execFile);
const helper = fileURLToPath(new URL('../native/hoardr-helper', import.meta.url));
const publicDirectory = fileURLToPath(new URL('../public', import.meta.url));
const binaryTypes = {
  mov: 'video/quicktime', mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm',
  avi: 'video/x-msvideo', mpg: 'video/mpeg', mpeg: 'video/mpeg', mkv: 'video/x-matroska',
  '3gp': 'video/3gpp', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav',
  aiff: 'audio/aiff', aif: 'audio/aiff', flac: 'audio/flac', ogg: 'audio/ogg',
  oga: 'audio/ogg', opus: 'audio/ogg', aac: 'audio/aac', caf: 'audio/x-caf',
};
const textExtensions = new Set(
  'txt md markdown csv tsv json js ts tsx jsx py rb rs swift c h cpp css html xml yaml yml toml sh log'.split(' '),
);
const staticTypes = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.json': 'application/json', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.pdf': 'application/pdf',
};
const maxTextSize = 32 * 1024;
const maxRequestSize = 1024;
const maxThumbnailCacheSize = 24 * 1024 * 1024;
const noFollowRead = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function json(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

async function native(command, ...args) {
  try {
    const { stdout } = await execute(helper, [command, ...args], { timeout: 30000, maxBuffer: 128 * 1024 });
    return stdout;
  } catch (error) {
    if (error.code === 'ENOENT') fail(503, 'Build the macOS helper before using previews or Trash.');
    fail(command === 'thumb' ? 415 : 409, error.stderr?.trim() || 'The macOS helper could not complete this action.');
  }
}

function parseRange(header, size) {
  if (header === undefined) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2]) || size === 0) return false;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return start < size && start <= end ? { start, end } : false;
}

async function openRecord(record) {
  await validateParents(record);
  const handle = await open(record.file.path, noFollowRead);
  try {
    if (!matchesFile(await handle.stat({ bigint: true }), record)) {
      fail(409, 'This file changed since the scan. Restart Hoardr to scan again.');
    }
    return handle;
  } catch (error) {
    await handle.close();
    throw error;
  }
}

async function sendMedia(request, response, record) {
  const { ext, kind, size } = record.file;
  const contentType = Object.hasOwn(binaryTypes, ext) && binaryTypes[ext];
  if (!contentType || !['audio', 'video'].includes(kind)) fail(415, 'This file has no playable preview.');
  const segment = parseRange(request.headers.range, size);
  if (segment === false) {
    response.writeHead(416, { 'Content-Range': 'bytes */' + size });
    return response.end();
  }
  const handle = await openRecord(record);
  try {
    const headers = { 'Content-Type': contentType, 'Accept-Ranges': 'bytes', 'Content-Length': size };
    if (segment) {
      headers['Content-Range'] = 'bytes ' + segment.start + '-' + segment.end + '/' + size;
      headers['Content-Length'] = segment.end - segment.start + 1;
    }
    response.writeHead(segment ? 206 : 200, headers);
    await pipeline(handle.createReadStream({ ...segment, autoClose: false }), response);
  } finally {
    await handle.close();
  }
}

async function sendText(response, record) {
  if (!textExtensions.has(record.file.ext)) fail(415, 'This file has no text preview.');
  const handle = await openRecord(record);
  try {
    const buffer = Buffer.alloc(Math.min(record.file.size, maxTextSize));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end(buffer.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}

function limited(work, concurrency) {
  let active = 0;
  const queue = [];
  function next() {
    if (active >= concurrency || !queue.length) return;
    active += 1;
    const { request, resolve, reject } = queue.shift();
    work(request).then(resolve, reject).finally(() => {
      active -= 1;
      next();
    });
  }
  return (request) => new Promise((resolve, reject) => {
    queue.push({ request, resolve, reject });
    next();
  });
}

const readSpotlightDates = limited(async (record) => {
  await validateFile(record);
  let metadata = '';
  try {
    const result = await execute('/usr/bin/mdls', [
      '-name', 'kMDItemDateAdded', '-name', 'kMDItemLastUsedDate', record.file.path,
    ], { timeout: 2000, maxBuffer: 8192 });
    metadata = result.stdout;
  } catch {
    // Volumes and folders excluded from Spotlight may have no date information.
  }
  const values = Object.fromEntries(
    Array.from(metadata.matchAll(/^(kMDItemDateAdded|kMDItemLastUsedDate)\s*= (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) ([+-]\d{4})$/gm),
      ([, key, date, time, offset]) => [key, new Date(date + 'T' + time + offset).toISOString()]),
  );
  return { added: values.kMDItemDateAdded ?? null, lastOpened: values.kMDItemLastUsedDate ?? null };
}, 3);

const makeThumbnail = limited(async (record) => {
  const directory = await mkdtemp(join(tmpdir(), 'hoardr-'));
  try {
    await validateFile(record);
    const destination = join(directory, 'preview.png');
    await native('thumb', record.file.path, destination);
    await validateFile(record);
    return await readFile(destination);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 3);

async function requestId(request) {
  if (request.headers['content-type']?.split(';', 1)[0] !== 'application/json') {
    fail(415, 'Expected a JSON request.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxRequestSize) fail(413, 'Request is too large.');
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    fail(400, 'Invalid JSON request.');
  }
  if (typeof body?.id !== 'string' || !/^[0-9a-f]{24}$/.test(body.id)) fail(400, 'Invalid file ID.');
  return body.id;
}

async function sendStatic(request, response, pathname) {
  const path = resolve(publicDirectory, '.' + (pathname === '/' ? '/index.html' : pathname));
  const contentType = staticTypes[extname(path)];
  if (!within(publicDirectory, path) || !contentType) fail(404, 'Page not found.');
  let stat;
  try {
    stat = await lstat(path);
  } catch {
    fail(404, 'Page not found.');
  }
  if (!stat.isFile()) fail(404, 'Page not found.');
  const supportsRanges = contentType.startsWith('video/') || contentType.startsWith('audio/');
  const segment = supportsRanges ? parseRange(request.headers.range, stat.size) : null;
  if (segment === false) {
    response.writeHead(416, { 'Content-Range': 'bytes */' + stat.size });
    return response.end();
  }
  const headers = { 'Content-Type': contentType, 'Content-Length': stat.size };
  if (supportsRanges) headers['Accept-Ranges'] = 'bytes';
  if (segment) {
    headers['Content-Range'] = 'bytes ' + segment.start + '-' + segment.end + '/' + stat.size;
    headers['Content-Length'] = segment.end - segment.start + 1;
  }
  response.writeHead(segment ? 206 : 200, headers);
  await pipeline(createReadStream(path, segment ?? undefined), response);
}

function matchesSecret(value, secret) {
  return typeof value === 'string' && value.length === secret.length &&
    Buffer.byteLength(value) === secret.length && timingSafeEqual(Buffer.from(value), Buffer.from(secret));
}

export function createHoardrServer({ roots, demo }) {
  const session = randomBytes(16).toString('hex');
  const launchToken = randomBytes(32).toString('hex');
  const cookieSecret = randomBytes(32).toString('hex');
  const cookieName = 'hoardr_' + session;
  let records = new Map();
  const trashed = new Map();
  const thumbnailsInFlight = new Map();
  const thumbnailCache = new Map();
  let thumbnailCacheSize = 0;
  let skipped = 0;
  let scanning = false;
  let revision = 0;
  let operations = Promise.resolve();

  function startScan(initial = false) {
    if (scanning) return;
    scanning = true;
    const discovered = initial ? records : new Map();
    const operation = operations.then(async () => {
      let missed = 0;
      if (!demo) await scan(roots, discovered, () => { missed += 1; });
      records = discovered;
      skipped = missed;
      revision += 1;
    }).catch((error) => {
      skipped += 1;
      console.error('Scan interrupted:', error.message);
    }).finally(() => { scanning = false; });
    operations = operation;
  }

  if (!demo) startScan(true);

  function removeThumbnail(id) {
    const cached = thumbnailCache.get(id);
    if (cached) {
      thumbnailCache.delete(id);
      thumbnailCacheSize -= cached.length;
    }
  }

  async function thumbnail(id, record) {
    const cached = thumbnailCache.get(id);
    if (cached) {
      await validateFile(record);
      if (thumbnailCache.get(id) === cached) {
        thumbnailCache.delete(id);
        thumbnailCache.set(id, cached);
      }
      return cached;
    }
    if (!thumbnailsInFlight.has(id)) {
      const pending = makeThumbnail(record).then((preview) => {
        if (records.get(id) === record && preview.length <= maxThumbnailCacheSize) {
          while (thumbnailCacheSize + preview.length > maxThumbnailCacheSize) {
            removeThumbnail(thumbnailCache.keys().next().value);
          }
          thumbnailCache.set(id, preview);
          thumbnailCacheSize += preview.length;
        }
        return preview;
      }).finally(() => thumbnailsInFlight.delete(id));
      thumbnailsInFlight.set(id, pending);
    }
    return thumbnailsInFlight.get(id);
  }

  const server = createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Cache-Control', 'no-store');
    try {
      const host = '127.0.0.1:' + server.address().port;
      const origin = 'http://' + host;
      if (request.headers.host !== host || request.url[0] !== '/' || request.url.startsWith('//')) {
        fail(403, 'Open Hoardr from its local address.');
      }
      const url = new URL(request.url, origin);
      if (url.origin !== origin) fail(403, 'Open Hoardr from its local address.');
      const pathname = decodeURIComponent(url.pathname);
      if (request.method === 'GET' && pathname === '/launch') {
        if (demo || !matchesSecret(url.searchParams.get('token'), launchToken)) {
          fail(403, 'Use the launch address printed by Hoardr.');
        }
        response.writeHead(303, {
          Location: '/',
          'Set-Cookie': cookieName + '=' + cookieSecret + '; Path=/api/; SameSite=Strict; HttpOnly',
        });
        return response.end();
      }
      if (request.method === 'GET' && !pathname.startsWith('/api/')) return await sendStatic(request, response, pathname);
      if ((request.headers.origin && request.headers.origin !== origin) ||
          ['cross-site', 'same-site'].includes(request.headers['sec-fetch-site'])) {
        fail(403, 'This request must come from Hoardr.');
      }
      const cookie = request.headers.cookie?.split(';').map((pair) => pair.trim())
        .find((pair) => pair.startsWith(cookieName + '='));
      if (!demo && !matchesSecret(cookie?.slice(cookieName.length + 1), cookieSecret)) {
        fail(403, 'Use the launch address printed by Hoardr.');
      }
      if (request.method === 'GET' && pathname === '/api/state') {
        return json(response, 200, {
          files: revision > 0 && url.searchParams.get('since') === String(revision)
            ? undefined : Array.from(records.values(), (entry) => entry.file),
          scanning, skipped, demo, session, revision,
        });
      }
      if (request.method === 'POST' && pathname === '/api/scan') {
        if (request.headers['x-hoardr'] !== '1') fail(403, 'This request must come from Hoardr.');
        startScan();
        return json(response, 202, { scanning: true });
      }
      if (demo) fail(404, 'This file action is unavailable in demo mode.');
      if (request.method === 'GET') {
        const match = /^\/api\/(preview|text|media|details)\/([0-9a-f]{24})$/.exec(pathname);
        if (!match) fail(404, 'Route not found.');
        const [, action, id] = match;
        const record = records.get(id);
        if (!record) fail(404, 'File not found.');
        if (action === 'details') return json(response, 200, await readSpotlightDates(record));
        if (action === 'text') return await sendText(response, record);
        if (action === 'media') return await sendMedia(request, response, record);
        if (!['image', 'screenshot', 'video', 'document'].includes(record.file.kind)) {
          fail(415, 'This file has no visual preview.');
        }
        const preview = await thumbnail(id, record);
        response.writeHead(200, { 'Content-Type': 'image/png' });
        return response.end(preview);
      }
      if (request.method !== 'POST' || !['/api/trash', '/api/undo'].includes(pathname)) {
        fail(404, 'Route not found.');
      }
      if (request.headers['x-hoardr'] !== '1') fail(403, 'This request must come from Hoardr.');
      const id = await requestId(request);
      const operation = operations.then(async () => {
        if (pathname === '/api/trash') {
          const record = records.get(id);
          if (!record) fail(404, 'File not found.');
          await validateFile(record);
          const destination = await native('trash', record.file.path);
          records.delete(id);
          removeThumbnail(id);
          if (!isAbsolute(destination) || destination === record.file.path || basename(destination) === '..') {
            fail(500, 'The macOS helper did not report a restorable Trash path.');
          }
          const fingerprint = fileIdentity(await lstat(destination, { bigint: true }));
          trashed.set(id, { destination, record, fingerprint });
          return { ok: true, id };
        }
        const entry = trashed.get(id);
        if (!entry) fail(404, 'There is no Trash action to undo.');
        const { destination, record, fingerprint } = entry;
        await validateParents(record);
        if (!matchesIdentity(await lstat(destination, { bigint: true }), fingerprint)) {
          fail(409, 'The copy in Trash changed.');
        }
        await native('restore', destination, record.file.path);
        trashed.delete(id);
        const stat = await lstat(record.file.path, { bigint: true });
        record.fingerprint = [...fileIdentity(stat), stat.size, stat.mtimeNs, stat.ctimeNs];
        records.set(id, record);
        return { ok: true, id, file: record.file };
      });
      operations = operation.catch(() => {});
      return json(response, 200, await operation);
    } catch (error) {
      if (response.headersSent) return response.destroy();
      const status = error.status ?? (['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code) ? 409 : 500);
      if (status === 500 && !error.status) console.error(error);
      return json(response, status, {
        error: error.status ? error.message : status === 409 ? 'The file or folder moved.' : 'Hoardr could not complete this request.',
      });
    }
  });
  return { server, launchPath: demo ? '/' : '/launch?token=' + launchToken };
}

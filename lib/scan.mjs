import { createHash } from 'node:crypto';
import { lstat, readdir, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';

export const defaultRoots = ['Downloads', 'Desktop', 'Documents', 'Pictures', 'Movies', 'Music']
  .map((directory) => join(homedir(), directory));

const skippedDirectories = new Set([
  'node_modules', 'vendor', 'coverage', 'dist', 'build', 'target', '__pycache__',
  'Pods', 'DerivedData', 'Library', 'Applications', 'Application Support', 'Carthage', 'venv',
]);
const packageExtensions = new Set([
  'app', 'bundle', 'framework', 'plugin', 'prefpane', 'photoslibrary', 'photolibrary',
  'imovielibrary', 'fcpbundle', 'logicx', 'band', 'rtfd', 'pages', 'numbers', 'key',
  'xcodeproj', 'xcworkspace', 'playground', 'pkg', 'sparsebundle', 'kext', 'appex',
  'service', 'qlgenerator', 'saver', 'mdimporter', 'fcpproject', 'musiclibrary',
]);
const projectMarkers = new Set([
  '.git', '.hg', '.svn', 'package.json', 'Cargo.toml', 'go.mod', 'pyproject.toml',
  'Gemfile', 'Package.swift', 'pom.xml', 'build.gradle', 'build.gradle.kts',
]);
const extensions = {
  image: 'jpg jpeg png gif webp avif heic heif tif tiff bmp svg ico raw dng cr2 nef',
  video: 'mov mp4 m4v webm avi mpg mpeg mkv 3gp',
  document: 'pdf pages numbers key doc docx rtf txt md markdown csv tsv xls xlsx ppt pptx odt ods odp epub json js ts tsx jsx py rb rs swift c h cpp css html xml yaml yml toml sh log',
  audio: 'mp3 m4a wav aiff aif flac ogg oga opus aac caf',
  archive: 'zip tar gz bz2 xz tgz rar 7z dmg iso',
};
const typeByExtension = new Map(Object.entries(extensions).flatMap(
  ([kind, values]) => values.split(' ').map((ext) => [ext, kind]),
));

export function within(base, path) {
  const suffix = relative(base, path);
  return suffix === '' || (suffix !== '..' && !suffix.startsWith('..' + sep));
}

function identity(stat) {
  return [stat.dev, stat.ino, stat.birthtimeNs];
}

function fileVersion(stat) {
  return [...identity(stat), stat.size, stat.mtimeNs, stat.ctimeNs];
}

function equal(left, right) {
  return right.every((value, index) => left[index] === value);
}

function classify(name, ext) {
  const kind = typeByExtension.get(ext) ?? 'other';
  if (kind === 'image' && /^(screen[ ._-]?(shot|capture)|clean[ ._-]?shot)/i.test(name)) {
    return 'screenshot';
  }
  return kind;
}

async function rootsFor(paths, incrementSkipped) {
  const roots = [];
  for (const entry of paths) {
    try {
      const requested = resolve(entry);
      const info = await lstat(requested);
      if (!info.isDirectory()) {
        incrementSkipped();
        continue;
      }
      const path = await realpath(requested);
      roots.push({ path, downloads: basename(requested).toLowerCase() === 'downloads' });
    } catch (error) {
      if (error.code !== 'ENOENT') incrementSkipped();
    }
  }
  return roots.sort((left, right) => right.path.length - left.path.length);
}

export async function scan(paths, records, incrementSkipped) {
  const roots = await rootsFor(paths, incrementSkipped);
  const seen = new Set();
  for (const root of roots) {
    const pending = [{ path: root.path, folder: null, parents: [], downloads: root.downloads }];
    while (pending.length) {
      const directory = pending.pop();
      if (seen.has(directory.path)) continue;
      seen.add(directory.path);
      let children;
      let parents;
      try {
        const stat = await lstat(directory.path, { bigint: true });
        if (!stat.isDirectory() || await realpath(directory.path) !== directory.path) {
          incrementSkipped();
          continue;
        }
        parents = [...directory.parents, { path: directory.path, fingerprint: identity(stat) }];
        children = await readdir(directory.path, { withFileTypes: true });
      } catch {
        incrementSkipped();
        continue;
      }
      const isProject = children.some(child =>
        (projectMarkers.has(child.name) && !child.isSymbolicLink()) ||
        (child.isDirectory() && /\.(xcodeproj|xcworkspace)$/.test(child.name)));
      if (isProject) continue;
      const downloads = directory.downloads || roots.some((candidate) => (
        candidate.downloads && within(candidate.path, directory.path)
      ));
      const candidates = [];
      for (const child of children) {
        if (child.name.startsWith('.') || child.isSymbolicLink()) continue;
        const path = join(directory.path, child.name);
        const ext = extname(child.name).slice(1).toLowerCase();
        if (child.isDirectory() && !skippedDirectories.has(child.name) && !packageExtensions.has(ext)) {
          pending.push({ path, folder: directory.folder ?? path, parents, downloads });
        } else if (child.isFile()) {
          candidates.push({ name: child.name, path, ext });
        }
      }
      // Bound filesystem work so previews can use the same worker pool during a scan.
      const batchSize = 24;
      for (let index = 0; index < candidates.length; index += batchSize) {
        await Promise.all(candidates.slice(index, index + batchSize).map(async ({ name, path, ext }) => {
          try {
            const stat = await lstat(path, { bigint: true });
            if (!stat.isFile()) return;
            const fingerprint = fileVersion(stat);
            const id = createHash('sha256').update(path).update('\0' + fingerprint.join(':')).digest('hex').slice(0, 24);
            const file = {
              id, name, path, ext, downloads, place: root.path, folder: directory.folder,
              kind: classify(name, ext), size: Number(stat.size),
              created: new Date(Number(stat.birthtimeMs)).toISOString(),
              modified: new Date(Number(stat.mtimeMs)).toISOString(),
            };
            records.set(id, { file, parents, fingerprint });
          } catch {
            incrementSkipped();
          }
        }));
      }
    }
  }
}

export async function validateParents(record) {
  for (const parent of record.parents) {
    const info = await lstat(parent.path, { bigint: true });
    if (!info.isDirectory() || !equal(identity(info), parent.fingerprint)) {
      throw Object.assign(new Error('The containing folder changed. Click Scan to refresh the file list.'), { status: 409 });
    }
  }
  const directory = dirname(record.file.path);
  if (await realpath(directory) !== directory) {
    throw Object.assign(new Error('The containing folder moved. Click Scan to refresh the file list.'), { status: 409 });
  }
}

export function matchesFile(stat, record) {
  return stat.isFile() && equal(fileVersion(stat), record.fingerprint);
}

export function fileIdentity(stat) {
  return identity(stat);
}

export function matchesIdentity(stat, fingerprint) {
  return stat.isFile() && equal(identity(stat), fingerprint);
}

export async function validateFile(record) {
  await validateParents(record);
  const stat = await lstat(record.file.path, { bigint: true });
  if (!matchesFile(stat, record)) {
    throw Object.assign(new Error('This file changed since the scan. Click Scan to refresh the file list.'), { status: 409 });
  }
}

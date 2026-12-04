import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createHoardrServer } from '../lib/server.mjs';

test('review only exposes the selected tree and refuses to trash a changed file', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'hoardr-review-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const downloads = join(root, 'Downloads');
  await mkdir(downloads);
  await mkdir(join(downloads, 'node_modules'));
  await writeFile(join(downloads, 'node_modules', 'ignored.txt'), 'dependency');
  await writeFile(join(root, 'outside.txt'), 'outside the selected directory');
  await symlink(join(root, 'outside.txt'), join(downloads, 'link.txt'));
  const project = join(downloads, 'work-project');
  await mkdir(project);
  await mkdir(join(project, '.git'));
  await writeFile(join(project, 'logo.png'), 'project asset');
  const photos = join(downloads, 'Vacation');
  await mkdir(photos);
  await writeFile(join(photos, 'snapshot.jpg'), 'loose photo');
  const original = join(downloads, 'notes.txt');
  await writeFile(original, 'first draft');
  const { server, launchPath } = createHoardrServer({ roots: [downloads], demo: false });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  assert.equal((await fetch(base + '/api/state')).status, 403);
  const launch = await fetch(base + launchPath, { redirect: 'manual' });
  const cookie = launch.headers.get('set-cookie').split(';')[0];
  let state;
  for (let attempt = 0; attempt < 100; attempt++) {
    state = await (await fetch(base + '/api/state', { headers: { cookie } })).json();
    if (!state.scanning) break;
    await delay(10);
  }
  assert.equal(state.scanning, false);
  assert.deepEqual(state.files.map(file => file.name).sort(), ['notes.txt', 'snapshot.jpg']);
  const notes = state.files.find(file => file.name === 'notes.txt');
  const photo = state.files.find(file => file.name === 'snapshot.jpg');
  const { id } = notes;
  assert.equal(notes.downloads, true);
  assert.equal(notes.folder, null);
  assert.equal(photo.folder, join(photo.place, 'Vacation'));
  const preview = await fetch(base + '/api/text/' + id, { headers: { cookie } });
  assert.equal(await preview.text(), 'first draft');

  await writeFile(original, 'second draft with different contents');
  const response = await fetch(base + '/api/trash', {
    method: 'POST',
    headers: { cookie, origin: base, 'content-type': 'application/json', 'x-hoardr': '1' },
    body: JSON.stringify({ id }),
  });
  assert.equal(response.status, 409);

  const scanHeaders = { cookie, origin: base, 'x-hoardr': '1' };
  assert.equal((await fetch(base + '/api/scan', { method: 'POST', headers: { cookie } })).status, 403);
  assert.equal((await fetch(base + '/api/scan', { method: 'POST', headers: scanHeaders })).status, 202);
  for (let attempt = 0; attempt < 100; attempt++) {
    state = await (await fetch(base + '/api/state', { headers: { cookie } })).json();
    if (!state.scanning) break;
    await delay(10);
  }
  assert.equal(state.scanning, false);
  assert.equal(state.revision, 2);
  assert.notEqual(state.files.find(file => file.name === 'notes.txt').id, id);
  const unchanged = await (await fetch(base + '/api/state?since=2', { headers: { cookie } })).json();
  assert.equal(unchanged.files, undefined);
});

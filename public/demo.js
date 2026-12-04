const samples = '/samples/';
const notes = 'WEST RIDGE / SHOOT NOTES\n\nBring the small tripod for the lake.\nThe south shore catches the last light.\n\nFrames to keep\n  01. Waterline at dusk\n  02. West ridge after sunrise\n  03. The last switchback';

const records = [
  ['Afterglow at Mirror Lake.png', 'Pictures/Wallpapers', 35874, 'image', 'afterglow.png'],
  ['West ridge · morning.mp4', 'Downloads', 166524, 'video', 'morning.png', 'morning.mp4'],
  ['Trail inventory.pdf', 'Documents/Field notes', 51756, 'document', 'field-notes.png', 'field-notes.pdf'],
  ['Screenshot 2026-09-12 at 09.41.png', 'Desktop', 12256, 'screenshot', 'screenshot.png'],
  ['Shoot notes.txt', 'Documents/Alpine journal', notes.length, 'document'],
  ['First light.png', 'Downloads', 35107, 'image', 'morning.png']
];

export const demoFiles = records.map(([name, directory, size, kind, preview, media], i) => ({
  id: 'sample-' + i,
  name, kind, size,
  path: '~/' + directory + '/' + name,
  ext: name.split('.').at(-1),
  created: new Date(Date.UTC(2026, 6 - i, 19 - i)).toISOString(),
  modified: new Date(Date.UTC(2026, 10 - i, 13 + i)).toISOString(),
  added: new Date(Date.UTC(2026, 7 - i, 21 - i)).toISOString(),
  lastOpened: i % 3 ? null : new Date(Date.UTC(2026, 10 - i, 15 + i)).toISOString(),
  downloads: directory === 'Downloads',
  place: '~/' + directory.split('/')[0],
  folder: directory.includes('/') ? '~/' + directory : null,
  preview: preview ? samples + preview : undefined,
  media: media ? samples + media : undefined,
  text: i === 4 ? notes : undefined
}));

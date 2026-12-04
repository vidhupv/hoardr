import { flyToDestination } from './motion.js';

const elements = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
const iconPaths = {
  scan: 'M2 5V2h3m6 0h3v3m0 6v3h-3m-6 0H2v-3m1-3h10',
  large: 'M2 13h12M4 11V8m4 3V5m4 6V2',
  disk: 'M3 2h10l2 2v10H2V2h1m2 0v5h7V2m-2 1v3M5 14V9h7v5',
  folder: 'M2 5h5l2 2h5v6H2zm0 0V3h5l2 2h5v2',
  all: 'M2 3h12v10H2zM2 6h12m-9 4h6',
  download: 'M8 2v8m-3-3 3 3 3-3M2 10v4h12v-4',
  image: 'M2 3h12v10H2zm0 8 4-4 3 3 2-2 3 3m-4-5h1',
  screenshot: 'M2 6V2h4m4 0h4v4m0 4v4h-4m-4 0H2v-4m4-2h4m-2-2v4',
  video: 'M2 3h12v10H2zm5 2 4 3-4 3z',
  document: 'M3 2h7l3 3v9H3zM9 2v4h4M5 9h6m-6 2h5',
  audio: 'M6 11V4l7-2v8M6 11c0 3-4 3-4 1s4-3 4-1Zm7-1c0 3-4 3-4 1s4-3 4-1Z',
  archive: 'M2 2h12v4H2zm1 4v8h10V6M6 9h4',
  file: 'M3 2h7l3 3v9H3zM9 2v4h4',
  trash: 'M2 4h12M6 2h4M4 4l1 10h6l1-10M7 7v4m2-4v4',
  check: 'm3 8 3 3 7-7',
  info: 'M8 7v5m0-8v1M2 2h12v12H2z',
  sort: 'M2 3h8M2 7h6m-6 4h4m6-6v8m-2-2 2 2 2-2',
  expand: 'M2 6V2h4m4 0h4v4m0 4v4h-4m-4 0H2v-4',
  undo: 'M2 7h8c4 0 4 6 0 6H7M5 4 2 7l3 3',
  drag: 'M2 8h12M5 5 2 8l3 3m6-6 3 3-3 3',
  spark: 'M8 1v4l3 3H5l3-3m0 3v7m-7-7h4m6 0h4',
  close: 'm4 4 8 8m0-8-8 8',
};
const iconLabels = {
  all: 'All files', large: 'Large files', image: 'Images', screenshot: 'Screenshots', video: 'Videos',
  document: 'Documents', audio: 'Audio', archive: 'Archives', other: 'Other files',
};
const largeFileSize = 50 * 1024 * 1024;
const kindNames = {
  image: 'Image', screenshot: 'Screenshot', video: 'Video', document: 'Document',
  audio: 'Audio', archive: 'Archive', other: 'File',
};

const review = {
  files: [], session: null, revision: null, demo: false, scanning: true, skipped: 0, ready: false, error: false,
  activeBucket: 'all', current: null, rendered: null, folder: '', sort: 'size',
  decisions: new Map(), history: [], moved: new Set(), queueErrors: new Map(), moving: false, animating: false,
};
const textCache = new Map();
const warmedPreviews = new Map();
const detailsCache = new Map();
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const requestedMotion = new URLSearchParams(location.search).get('motion');
elements.motion.value = ['system', 'slow'].includes(requestedMotion) ? requestedMotion : 'full';

function motionIsReduced() {
  return elements.motion.value === 'system' && reduceMotion.matches;
}
const dateFormatter = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const decimalFormatter = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const nameCollator = new Intl.Collator(undefined, { numeric: true });
const textExtensions = new Set(['txt', 'md', 'markdown', 'csv', 'tsv', 'log', 'json', 'yaml', 'yml', 'xml', 'ini', 'toml', 'rtf']);
let feedbackTimer;
let drag;
let lastTrashInput = -Infinity;
let pendingTrash;
let speedUpLanding;
let collectionSignature;
let demoFiles;
let sortedCache;

// A second card lets the next preview appear as soon as the top card moves.
const underCard = elements['file-card'].cloneNode(true);
const under = {};
for (const node of [underCard, ...underCard.querySelectorAll('[id]')]) {
  if (node.id) under[node.id] = node;
  node.removeAttribute('id');
}
underCard.classList.add('under-card');
underCard.setAttribute('aria-hidden', 'true');
underCard.inert = true;
underCard.hidden = true;
elements['file-card'].before(underCard);

function icon(name, holder = document.createElement('span')) {
  holder.dataset.icon = name;
  holder.setAttribute('aria-hidden', 'true');
  holder.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true"><path d="' + (iconPaths[name] || iconPaths.file) + '"/></svg>';
  return holder;
}

document.querySelectorAll('[data-icon]').forEach(holder => icon(holder.dataset.icon, holder));

function extension(file) {
  return String(file.ext || file.name.match(/\.([^.]+)$/)?.[1] || '').replace(/^\./, '').toLowerCase();
}

function sizeLabel(value) {
  if (!Number.isFinite(value)) return '—';
  let size = value;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return decimalFormatter.format(size) + ' ' + units[unit];
}

function belongs(file, bucketId = review.activeBucket) {
  if (bucketId === 'all') return true;
  if (bucketId === 'large') return file.size >= largeFileSize;
  if (bucketId === 'image') return file.kind === 'image' || file.kind === 'screenshot';
  if (bucketId.startsWith('place:')) return 'place:' + file.place === bucketId;
  return file.kind === bucketId;
}

function sortedFiles() {
  if (sortedCache?.files === review.files && sortedCache.sort === review.sort) return sortedCache.sorted;
  const sort = review.sort;
  const sortKey = file => sort === 'size' ? file.size || 0 : Date.parse(file.created || file.modified) || 0;
  const keyed = review.files.map(file => ({ file, key: sort === 'name' ? 0 : sortKey(file) }));
  keyed.sort((left, right) =>
    (sort === 'old' ? left.key - right.key : right.key - left.key) ||
    nameCollator.compare(left.file.name, right.file.name) ||
    left.file.id.localeCompare(right.file.id));
  const sorted = keyed.map(entry => entry.file);
  sortedCache = { files: review.files, sort, sorted };
  return sorted;
}

function pendingFiles(files) {
  return files.filter(file => !review.decisions.has(file.id) && !review.moved.has(file.id));
}

function remainingQueue() {
  return review.files.filter(file => review.decisions.get(file.id) === 'trash' && !review.moved.has(file.id));
}

function savedKey() {
  return 'hoardr-review:' + review.session;
}

function restoreReview() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(savedKey()) || '{}');
    review.decisions = new Map(saved.decisions || []);
    review.history = saved.history || [];
    review.moved = new Set(saved.moved || []);
    review.activeBucket = saved.bucket && !saved.bucket.startsWith('project:') && saved.bucket !== 'download' ? saved.bucket : 'all';
    review.folder = saved.folder || '';
    review.current = saved.current || null;
    review.sort = saved.sort || 'size';
    elements.sort.value = review.sort;
  } catch {
    // Review still works when browser storage is unavailable.
  }
}

function saveReview() {
  if (!review.session) return;
  try {
    sessionStorage.setItem(savedKey(), JSON.stringify({
      decisions: [...review.decisions], history: review.history, current: review.current,
      moved: [...review.moved], bucket: review.activeBucket, folder: review.folder, sort: review.sort,
    }));
  } catch {
    // Review still works when browser storage is unavailable.
  }
}

function selectBucket(id) {
  if (review.animating || review.activeBucket === id) return;
  review.current = null;
  review.activeBucket = id;
  review.folder = '';
  lastTrashInput = -Infinity;
  render();
}

function bucketName(id) {
  return iconLabels[id] || id.slice(id.lastIndexOf('/') + 1) || '/';
}

function filterPlace(files) {
  const folders = [...new Set(files.map(file => file.folder).filter(Boolean))].sort(nameCollator.compare);
  const show = review.activeBucket.startsWith('place:') && folders.length > 0;
  elements['folder-filter'].hidden = !show;
  if (!show) return files;
  const direct = files.some(file => !file.folder) ? [new Option('Loose files', '.')] : [];
  const options = [new Option('All in this folder', ''), ...direct,
    ...folders.map(folder => new Option(bucketName(folder), folder))];
  const select = elements.folder;
  const signature = JSON.stringify(options.map(option => option.value));
  if (select.dataset.options !== signature) {
    select.replaceChildren(...options);
    select.dataset.options = signature;
  }
  select.value = review.folder;
  if (!select.value) return files;
  return files.filter(file => select.value === '.' ? !file.folder : file.folder === select.value);
}

function renderCollections() {
  const stats = new Map();
  const places = new Set();
  for (const file of review.files) {
    const keys = ['all', file.kind];
    if (belongs(file, 'large')) keys.push('large');
    if (file.kind === 'screenshot') keys.push('image');
    if (file.place) {
      const place = 'place:' + file.place;
      places.add(place);
      keys.push(place);
    }
    for (const key of keys) {
      if (!stats.has(key)) stats.set(key, { remaining: 0, bytes: 0 });
      if (!review.moved.has(file.id)) {
        const entry = stats.get(key);
        entry.bytes += file.size || 0;
        if (!review.decisions.has(file.id)) entry.remaining += 1;
      }
    }
  }
  const placeIds = [...places].sort((left, right) => left.localeCompare(right));
  const signature = JSON.stringify([review.activeBucket, [...stats], placeIds]);
  if (signature === collectionSignature) return;
  collectionSignature = signature;
  const focused = document.activeElement?.dataset.bucket;
  const fragment = document.createDocumentFragment();
  for (const id of [...Object.keys(iconLabels), ...placeIds]) {
    if (id !== 'all' && id !== 'large' && id !== review.activeBucket && !stats.has(id)) continue;
    const isPlace = id.startsWith('place:');
    if (id === placeIds[0]) {
      const divider = document.createElement('p');
      divider.className = 'bucket-divider';
      divider.textContent = 'Folders';
      fragment.append(divider);
    }
    const button = document.createElement('button');
    button.className = 'bucket';
    button.type = 'button';
    button.dataset.bucket = id;
    if (id === review.activeBucket) button.setAttribute('aria-current', 'true');
    const label = document.createElement('span');
    label.className = 'bucket-label';
    label.textContent = bucketName(id);
    button.title = isPlace ? id.slice(6) : label.textContent;
    const metrics = document.createElement('span');
    metrics.className = 'bucket-stats';
    const count = document.createElement('span');
    const bytes = document.createElement('span');
    bytes.className = 'bucket-bytes';
    count.textContent = (stats.get(id)?.remaining || 0).toLocaleString();
    bytes.textContent = sizeLabel(stats.get(id)?.bytes || 0);
    button.setAttribute('aria-label', label.textContent + ', ' + count.textContent + ' remaining, ' + bytes.textContent + ' total');
    metrics.append(count, bytes);
    button.append(icon(isPlace ? 'folder' : id), label, metrics);
    button.addEventListener('click', () => selectBucket(id));
    fragment.append(button);
  }
  elements.collections.replaceChildren(fragment);
  if (focused) [...elements.collections.children].find(child => child.dataset.bucket === focused)?.focus({ preventScroll: true });
}

function previewUrl(file) {
  return review.demo ? file.preview : '/api/preview/' + encodeURIComponent(file.id);
}

function mediaUrl(file) {
  return review.demo ? file.media : '/api/media/' + encodeURIComponent(file.id);
}

function previewMessage(container, file, message) {
  const note = document.createElement('div');
  note.className = 'preview-note';
  const label = document.createElement('span');
  label.textContent = message;
  note.append(icon(file.kind), label);
  container.replaceChildren(note);
}

function imagePreview(container, file) {
  const url = previewUrl(file);
  if (!url) {
    previewMessage(container, file, 'Preview unavailable');
    return;
  }
  const image = warmedPreviews.get(url) || document.createElement('img');
  warmedPreviews.delete(url);
  image.alt = 'Preview of ' + file.name;
  image.draggable = false;
  if (review.demo && url.endsWith('.png') && ['image', 'screenshot'].includes(file.kind)) image.classList.add('demo-art');
  image.addEventListener('error', () => {
    if (image.parentElement === container) previewMessage(container, file, 'Preview unavailable');
  }, { once: true });
  container.replaceChildren(image);
  if (!image.src) image.src = url;
  if (image.complete && !image.naturalWidth) previewMessage(container, file, 'Preview unavailable');
}

async function readText(file) {
  if (review.demo) return file.text || '';
  if (!textCache.has(file.id)) {
    const request = fetch('/api/text/' + encodeURIComponent(file.id))
      .then(async response => {
        if (!response.ok) throw new Error('Could not read preview');
        if (!response.headers.get('content-type')?.includes('json')) return response.text();
        const result = await response.json();
        return result.text + (result.truncated ? '\n…' : '');
      })
      .catch(error => {
        textCache.delete(file.id);
        throw error;
      });
    if (textCache.size >= 20) textCache.delete(textCache.keys().next().value);
    textCache.set(file.id, request);
  }
  return textCache.get(file.id);
}

function renderPreview(container, file) {
  container.dataset.previewId = file.id;
  const media = mediaUrl(file);
  if (media && (file.kind === 'video' || file.kind === 'audio')) {
    const player = document.createElement(file.kind);
    player.controls = true;
    player.preload = 'metadata';
    if (file.kind === 'video') {
      player.playsInline = true;
      if (previewUrl(file)) player.poster = previewUrl(file);
    }
    player.addEventListener('error', () => {
      if (player.parentElement === container) imagePreview(container, file);
    }, { once: true });
    player.src = media;
    container.replaceChildren(player);
    return;
  }
  if (file.text || textExtensions.has(extension(file))) {
    previewMessage(container, file, 'Loading preview…');
    readText(file).then(value => {
      if (container.dataset.previewId !== file.id) return;
      if (!value) {
        imagePreview(container, file);
        return;
      }
      const text = document.createElement('pre');
      text.textContent = value;
      text.tabIndex = 0;
      container.replaceChildren(text);
    }).catch(() => {
      if (container.dataset.previewId === file.id) imagePreview(container, file);
    });
    return;
  }
  imagePreview(container, file);
}

function warmNext(files) {
  for (const file of files.slice(0, 2)) {
    if (file.text || textExtensions.has(extension(file))) {
      readText(file).catch(() => {});
      continue;
    }
    const url = previewUrl(file);
    if (!url || warmedPreviews.has(url)) continue;
    if (warmedPreviews.size >= 7) warmedPreviews.delete(warmedPreviews.keys().next().value);
    const image = new Image();
    image.fetchPriority = 'low';
    image.src = url;
    warmedPreviews.set(url, image);
  }
}

function setCardFacts(fields, file) {
  const type = kindNames[file.kind] || 'File';
  fields['card-type'].textContent = [extension(file).toUpperCase(), type.toUpperCase()].filter(Boolean).join(' / ');
  icon(file.kind, fields['file-icon']);
  fields.filename.textContent = file.name;
  fields.filename.title = file.name;
  const separator = file.path.lastIndexOf('/');
  const directory = separator < 0 ? file.path : file.path.slice(0, separator) || '/';
  fields.filepath.textContent = directory;
  fields.filepath.title = file.path;
  fields.filesize.textContent = sizeLabel(file.size);
  putDate(fields.filedate, file.modified, fields['modified-age']);
  putDate(fields['file-created'], file.created);
  putDate(fields['file-added'], file.added);
  putDate(fields['file-opened'], file.lastOpened, fields['opened-age']);
}

function renderCard(file) {
  if (review.rendered === file.id) return;
  review.rendered = file.id;
  elements['file-card'].dataset.file = file.id;
  setCardFacts(elements, file);
  if (!review.demo) loadDetails(file);
  // Reuse the image already visible underneath the outgoing card.
  const underneath = underCard.dataset.file === file.id && under.preview.querySelector('img');
  if (underneath?.naturalWidth && file.kind !== 'video') {
    elements.preview.dataset.previewId = file.id;
    elements.preview.replaceChildren(underneath);
  } else {
    renderPreview(elements.preview, file);
  }
}

function prepareUnderCard(file) {
  // Restore the preview after an undo even if the same ID returns underneath.
  if (!under.preview.hasChildNodes()) delete underCard.dataset.file;
  underCard.hidden = !file;
  if (!file || underCard.dataset.file === file.id) return;
  underCard.dataset.file = file.id;
  setCardFacts(under, file);
  if (file.kind === 'audio' || file.kind === 'archive' || file.kind === 'other') {
    previewMessage(under.preview, file, kindNames[file.kind]);
  } else if (file.kind === 'video') {
    imagePreview(under.preview, file);
  } else {
    renderPreview(under.preview, file);
  }
}

function putDate(element, date, age) {
  const timestamp = Date.parse(date);
  const valid = Number.isFinite(timestamp);
  element.textContent = valid ? dateFormatter.format(timestamp) : '—';
  element.title = valid ? new Date(timestamp).toLocaleString() : '';
  if (!age) return;
  age.textContent = '';
  if (!valid || timestamp > Date.now()) return;
  const days = Math.floor((Date.now() - timestamp) / 86_400_000);
  age.textContent = days === 0 ? 'Today' : days === 1 ? '1 day ago' : days.toLocaleString() + ' days ago';
}

async function loadDetails(file) {
  if (!detailsCache.has(file.id)) {
    if (detailsCache.size >= 50) detailsCache.delete(detailsCache.keys().next().value);
    detailsCache.set(file.id, fetch('/api/details/' + encodeURIComponent(file.id)).then(response => {
      if (!response.ok) throw new Error('File details unavailable');
      return response.json();
    }).catch(() => ({})));
  }
  const details = await detailsCache.get(file.id);
  if (review.rendered !== file.id) return;
  putDate(elements['file-added'], details.added);
  putDate(elements['file-opened'], details.lastOpened, elements['opened-age']);
}

function renderEmpty(total) {
  const emptyTitle = elements['empty-title'];
  const emptyMessage = elements['empty-message'];
  const emptyAction = elements['empty-action'];
  emptyAction.hidden = true;
  if (review.error && !review.ready) {
    emptyTitle.textContent = 'Couldn’t connect';
    emptyMessage.textContent = 'Hoardr will retry while this window is open.';
  } else if (review.scanning) {
    emptyTitle.textContent = 'Looking for files';
    emptyMessage.textContent = 'Files will appear here as the scan finds them.';
  } else if (total) {
    emptyTitle.textContent = 'Collection reviewed';
    emptyMessage.textContent = remainingQueue().length ? 'Review your Trash queue when you’re ready.' : 'You’ve made a decision on every file here.';
    if (remainingQueue().length) {
      emptyAction.hidden = false;
      emptyAction.textContent = 'Review Trash queue';
      emptyAction.onclick = openQueue;
    }
  } else {
    emptyTitle.textContent = 'This collection is empty';
    emptyMessage.textContent = review.activeBucket === 'large' ? 'Files of 50 MiB and up appear here.' : 'Pick another collection to see more files.';
  }
}

function render() {
  const all = filterPlace(sortedFiles().filter(file => belongs(file)));
  const pending = pendingFiles(all);
  const current = pending.find(candidate => candidate.id === review.current);
  const next = pending.filter(candidate => candidate.id !== current?.id);
  const file = current || next.shift();
  review.current = file?.id || null;
  const queue = remainingQueue();
  elements['queue-count'].textContent = queue.length.toLocaleString();
  elements.scan.disabled = !review.ready || review.scanning || review.moving || review.animating;
  elements['scan-label'].textContent = review.scanning ? 'Scanning…' : 'Scan';
  elements.scan.title = review.demo ? 'Refresh the sample deck' : 'Scan the folders selected when Hoardr launched';
  const status = elements['system-status'];
  status.dataset.state = review.error ? 'error' : review.scanning ? 'busy' : 'ready';
  status.lastElementChild.textContent = review.error ? 'Reconnecting' : review.scanning ? (review.demo ? 'Scanning samples…' : 'Scanning your folders…') : review.demo ? 'Demo · Sample files' : 'Your Mac · Scan complete';
  status.title = review.skipped ? review.skipped.toLocaleString() + ' files or folders skipped during scanning' : '';
  elements.heading.textContent = bucketName(review.activeBucket);
  const reviewed = all.length - pending.length;
  elements['progress-text'].textContent = review.ready ? reviewed.toLocaleString() + ' reviewed' : 'Getting your files…';
  const totalBytes = all.reduce((total, candidate) => total + (!review.moved.has(candidate.id) ? candidate.size || 0 : 0), 0);
  elements['progress-total'].textContent = review.ready ? all.length.toLocaleString() + ' total · ' + sizeLabel(totalBytes) : '';
  elements['progress-bar'].max = Math.max(all.length, 1);
  elements['progress-bar'].value = reviewed;
  elements['queue-file'].disabled = !file || review.animating;
  elements['keep-file'].disabled = !file || review.animating;
  elements.undo.disabled = !review.history.length || review.animating;
  elements['expand-preview'].disabled = !file;
  elements['drag-hint'].hidden = !file;
  elements.deck.hidden = !file && (review.ready || review.error);
  elements['empty-state'].hidden = !elements.deck.hidden;
  renderCollections();
  if (elements['queue-dialog'].open && !review.moving) renderQueue();
  if (file) {
    renderCard(file);
    prepareUnderCard(next[0]);
    warmNext(next.slice(1));
  } else {
    elements.preview.querySelector('video, audio')?.pause();
    if (!elements['empty-state'].hidden) renderEmpty(all.length);
  }
  saveReview();
}

async function pollState() {
  try {
    const since = review.revision > 0 ? '?since=' + review.revision : '';
    const response = await fetch('/api/state' + since, { cache: 'no-store' });
    if (!response.ok) throw new Error('State unavailable');
    const state = await response.json();
    review.demo = state.demo;
    if (state.demo && !demoFiles) ({ demoFiles } = await import('./demo.js'));
    if (state.scanning && review.ready && review.session !== state.session) {
      review.current = null;
    }
    const session = state.session || (state.demo ? 'demo' : 'local');
    if (review.session !== session) {
      review.session = session;
      review.decisions.clear();
      review.history = [];
      review.moved.clear();
      review.queueErrors.clear();
      restoreReview();
    }
    if (state.demo) review.files = demoFiles;
    else if (state.files) review.files = state.files;
    if (review.revision !== state.revision && !state.scanning) {
      const visible = new Set(review.files.map(file => file.id));
      let changedQueued = 0;
      for (const [id, decision] of review.decisions) {
        if (visible.has(id)) continue;
        if (decision === 'trash') changedQueued += 1;
        review.decisions.delete(id);
        review.queueErrors.delete(id);
      }
      review.history = review.history.filter(id => visible.has(id));
      if (changedQueued) notify('Scan refreshed. Changed or missing files were removed from the queue.');
    }
    review.revision = state.revision;
    review.scanning = state.scanning;
    review.skipped = state.skipped;
    review.ready = true;
    review.error = false;
  } catch {
    review.error = true;
  }
  if (!review.animating) render();
  if (review.scanning || review.error) setTimeout(pollState, review.error ? 1600 : 520);
}

async function rescan() {
  if (elements.scan.disabled) return;
  review.scanning = true;
  render();
  try {
    const response = await fetch('/api/scan', { method: 'POST', headers: { 'X-Hoardr': '1' } });
    await readAction(response, 'Could not start scanning.');
    await pollState();
    if (!review.scanning && !review.error) notify(review.demo ? 'Sample deck scanned' : 'Scan complete');
  } catch (error) {
    review.scanning = false;
    render();
    notify(error.message);
  }
}

function notify(message) {
  clearTimeout(feedbackTimer);
  elements.feedback.textContent = message;
  feedbackTimer = setTimeout(() => { elements.feedback.textContent = ''; }, 3100);
}

function resetTransform() {
  const card = elements['file-card'];
  card.style.removeProperty('transform');
  card.style.removeProperty('--trash-opacity');
  card.style.removeProperty('--keep-opacity');
  card.classList.remove('dragging');
  elements['queue-file'].classList.remove('aimed');
  elements['keep-file'].classList.remove('aimed');
}

function shiftCard(offset, vertical = 0) {
  const card = elements['file-card'];
  elements['queue-file'].classList.toggle('aimed', offset < -24);
  elements['keep-file'].classList.toggle('aimed', offset > 24);
  const tilt = Math.max(-19, Math.min(19, offset / 22));
  card.style.transform = 'translate(' + offset + 'px, ' + vertical + 'px) rotate(' + tilt + 'deg)';
  const intensity = String(Math.min(1, Math.abs(offset) / 100));
  card.style.setProperty('--trash-opacity', offset < 0 ? intensity : '0');
  card.style.setProperty('--keep-opacity', offset > 0 ? intensity : '0');
}

async function decide(direction, offset = 0, queuedAt) {
  if (!review.current || review.moving || drag || elements['queue-dialog'].open || elements['preview-dialog'].open) return;
  const now = queuedAt ?? performance.now();
  const adaptive = direction === 'trash' && elements.motion.value !== 'slow' && !motionIsReduced();
  const burst = adaptive && (queuedAt !== undefined || now - lastTrashInput < 1350);
  if (review.animating) {
    // One deliberate extra press is enough to accelerate and queue the next card.
    // Never build a backlog of unseen decisions.
    if (adaptive && speedUpLanding && !pendingTrash) {
      pendingTrash = now;
      speedUpLanding(2.8);
    }
    return;
  }
  lastTrashInput = adaptive ? now : -Infinity;
  const file = review.files.find(candidate => candidate.id === review.current);
  if (!file) return;
  review.animating = true;
  elements.sort.disabled = true;
  elements.motion.disabled = true;
  elements.folder.disabled = true;
  elements.scan.disabled = true;
  const target = elements[direction === 'trash' ? 'queue-file' : 'keep-file'];
  target.classList.add('receiving');
  elements.preview.querySelector('audio, video')?.pause();
  try {
    await flyToDestination(elements['file-card'], target, direction, offset, motionIsReduced(),
      elements.motion.value === 'slow' ? 2.7 : burst ? .36 : 1,
      adaptive ? speedup => { speedUpLanding = speedup; } : undefined);
  } catch (error) {
    if (error.name !== 'AbortError') console.warn('Hoardr could not play the landing animation.', error);
  }
  const nextTrash = pendingTrash;
  pendingTrash = undefined;
  speedUpLanding = undefined;
  target.classList.remove('receiving');
  resetTransform();
  review.decisions.set(file.id, direction);
  review.history.push(file.id);
  review.current = null;
  review.animating = false;
  elements.sort.disabled = false;
  elements.motion.disabled = false;
  elements.folder.disabled = false;
  render();
  notify(direction === 'trash' ? 'Queued for Trash' : 'Kept file');
  if (nextTrash !== undefined && performance.now() - nextTrash < 650) void decide('trash', 0, nextTrash);
}

function removeDecision(id) {
  review.decisions.delete(id);
  review.queueErrors.delete(id);
  review.history = review.history.filter(item => item !== id);
  if (review.files.some(file => file.id === id && belongs(file))) review.current = id;
  render();
}

function undoDecision() {
  if (review.animating || review.moving || !review.history.length) return;
  const id = review.history.at(-1);
  removeDecision(id);
  notify('Last decision undone');
}

function renderQueue() {
  const queue = remainingQueue();
  elements['queue-about'].textContent = queue.length
    ? queue.length.toLocaleString() + (queue.length === 1 ? ' file queued' : ' files queued') +
      ' · ' + sizeLabel(queue.reduce((total, file) => total + (file.size || 0), 0)) +
      (review.demo ? ' · Demo only' : ' · Files go to macOS Trash')
    : 'Files you queue will appear here for a final review.';
  const fragment = document.createDocumentFragment();
  for (const file of queue) {
    const item = document.createElement('li');
    item.className = 'queue-item';
    const description = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = file.name;
    name.title = file.name;
    const path = document.createElement('small');
    path.textContent = file.path;
    path.title = file.path;
    description.append(name, path);
    const error = review.queueErrors.get(file.id);
    if (error) {
      const errorText = document.createElement('p');
      errorText.className = 'queue-error';
      errorText.textContent = error;
      description.append(errorText);
    }
    const remove = document.createElement('button');
    remove.className = 'text-button';
    remove.type = 'button';
    remove.textContent = 'Remove';
    remove.setAttribute('aria-label', 'Remove ' + file.name + ' from queue');
    remove.disabled = review.moving;
    remove.addEventListener('click', () => {
      removeDecision(file.id);
      (elements['queued-files'].querySelector('button') || elements['back-queue']).focus();
    });
    item.append(description, remove);
    fragment.append(item);
  }
  elements['queued-files'].replaceChildren(fragment);
  elements['move-trash'].lastElementChild.textContent = review.demo ? 'Simulate moving to Trash' : 'Move to Trash';
  elements['move-trash'].disabled = !queue.length || review.moving;
  elements['back-queue'].disabled = review.moving;
  elements['close-queue'].disabled = review.moving;
  elements['restore-trash'].hidden = !review.moved.size;
  elements['restore-trash'].disabled = review.moving;
}

function openQueue() {
  elements['queue-status'].textContent = '';
  renderQueue();
  elements['queue-dialog'].showModal();
  elements['back-queue'].focus();
}

async function moveTrash() {
  const queue = remainingQueue();
  if (review.moving || !queue.length) return;
  review.moving = true;
  review.queueErrors.clear();
  renderQueue();
  const failures = [];
  let moved = 0;
  for (const file of queue) {
    elements['queue-status'].textContent = 'Moving ' + (moved + failures.length + 1) + ' of ' + queue.length + '…';
    try {
      if (!review.demo) {
        const response = await fetch('/api/trash', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Hoardr': '1' },
          body: JSON.stringify({ id: file.id }),
        });
        await readAction(response, 'Could not move this file to Trash.');
      }
      review.moved.add(file.id);
      review.decisions.delete(file.id);
      review.history = review.history.filter(id => id !== file.id);
      moved += 1;
      saveReview();
    } catch (error) {
      failures.push(file);
      review.queueErrors.set(file.id, error.message);
    }
  }
  review.moving = false;
  render();
  const message = moved + (moved === 1 ? ' file moved to Trash.' : ' files moved to Trash.');
  elements['queue-status'].textContent = review.demo ? 'Demo complete. Your files are untouched.' : failures.length
    ? message + ' ' + failures.length + ' still in the queue.'
    : message;
  elements['back-queue'].focus();
}

async function readAction(response, fallback) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || fallback);
  return data;
}

async function restoreTrash() {
  if (review.moving || !review.moved.size) return;
  const id = [...review.moved].at(-1);
  review.moving = true;
  elements['queue-status'].textContent = 'Restoring last move…';
  renderQueue();
  let message;
  try {
    let file = review.files.find(candidate => candidate.id === id);
    if (!review.demo) {
      const response = await fetch('/api/undo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Hoardr': '1' },
        body: JSON.stringify({ id }),
      });
      const result = await readAction(response, 'Could not restore the last file.');
      file = result.file;
      if (!review.files.some(candidate => candidate.id === id)) review.files = [...review.files, file];
    }
    review.moved.delete(id);
    if (file && belongs(file)) review.current = id;
    message = review.demo ? 'Demo file returned to review.' : 'Restored ' + file.name + '.';
  } catch (error) {
    message = error.message;
  }
  review.moving = false;
  render();
  elements['queue-status'].textContent = message;
  (elements['restore-trash'].hidden ? elements['back-queue'] : elements['restore-trash']).focus();
}

function openPreview() {
  const file = review.files.find(candidate => candidate.id === review.current);
  if (!file) return;
  elements.preview.querySelector('video, audio')?.pause();
  elements['preview-title'].textContent = file.name;
  renderPreview(elements['large-preview'], file);
  elements['preview-dialog'].showModal();
}

function dragStart(event) {
  if (!event.isPrimary || event.button !== 0 || !review.current || review.animating ||
      event.target.closest('button, video, audio, pre, details')) return;
  drag = { id: event.pointerId, x: event.clientX, y: event.clientY, samples: [{ x: event.clientX, time: event.timeStamp }], delta: 0 };
  elements['file-card'].setPointerCapture(event.pointerId);
}

function dragMove(event) {
  if (!drag || event.pointerId !== drag.id) return;
  drag.delta = event.clientX - drag.x;
  const vertical = event.clientY - drag.y;
  if (Math.abs(drag.delta) < 5 && !drag.active) return;
  drag.active = true;
  drag.samples = drag.samples.filter(sample => event.timeStamp - sample.time < 100);
  drag.samples.push({ x: event.clientX, time: event.timeStamp });
  elements['file-card'].classList.add('dragging');
  shiftCard(drag.delta, vertical / 4);
}

function dragEnd(event) {
  if (!drag || event.pointerId !== drag.id) return;
  const { active, delta, samples } = drag;
  drag = undefined;
  if (!active) return;
  const threshold = Math.max(65, elements['file-card'].offsetWidth * .20);
  const last = samples.at(-1);
  const first = samples[0];
  const velocity = (last.x - first.x) / Math.max(1, last.time - first.time);
  const fling = Math.abs(delta) >= 30 && event.timeStamp - last.time < 100 && Math.abs(velocity) > .55 && Math.sign(velocity) === Math.sign(delta);
  if (event.type === 'pointerup' && (Math.abs(delta) > threshold || fling)) {
    void decide(delta < 0 ? 'trash' : 'keep', delta);
    return;
  }
  const card = elements['file-card'];
  if (!motionIsReduced()) card.animate([{ transform: card.style.transform }, { transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.2,.8,.35,1)' });
  resetTransform();
}

elements.folder.addEventListener('change', () => {
  review.folder = elements.folder.value;
  review.current = null;
  lastTrashInput = -Infinity;
  render();
});
elements.scan.addEventListener('click', rescan);
elements.sort.addEventListener('change', () => {
  review.sort = elements.sort.value;
  review.current = null;
  render();
});
elements['open-queue'].addEventListener('click', openQueue);
elements['close-queue'].addEventListener('click', () => elements['queue-dialog'].close());
elements['back-queue'].addEventListener('click', () => elements['queue-dialog'].close());
elements['queue-dialog'].addEventListener('cancel', event => {
  if (review.moving) event.preventDefault();
});
elements['move-trash'].addEventListener('click', moveTrash);
elements['restore-trash'].addEventListener('click', restoreTrash);
elements['queue-file'].addEventListener('click', () => decide('trash'));
elements['keep-file'].addEventListener('click', () => decide('keep'));
elements.undo.addEventListener('click', undoDecision);
elements['expand-preview'].addEventListener('click', openPreview);
elements['close-preview'].addEventListener('click', () => elements['preview-dialog'].close());
elements['preview-dialog'].addEventListener('close', () => {
  elements['large-preview'].replaceChildren();
  delete elements['large-preview'].dataset.previewId;
});
for (const [event, handler] of Object.entries({ pointerdown: dragStart, pointermove: dragMove, pointerup: dragEnd, pointercancel: dragEnd, lostpointercapture: dragEnd })) {
  elements['file-card'].addEventListener(event, handler);
}
document.addEventListener('keydown', event => {
  if (event.isComposing || event.repeat || elements['queue-dialog'].open || elements['preview-dialog'].open ||
      event.target.closest('select, input, textarea, video, audio, pre, [contenteditable="true"]')) return;
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    void decide(event.key === 'ArrowLeft' ? 'trash' : 'keep');
  }
  if (event.key.toLowerCase() === 'z' && !event.altKey && !event.shiftKey) {
    event.preventDefault();
    undoDecision();
  }
});

render();
void pollState();

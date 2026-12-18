import {
  CardFile, RAW_EXTS, Shot, ensureWritable, filesFromList, groupShots, primaryFile, scanDirectory, supportsFolderAccess,
} from '../lib/files';
import { readShotMeta, readSidecarTags, EMPTY_META, PhotoMeta } from '../lib/metadata';
import { clearPreviewCache, largePreview, thumbnailUrl } from '../lib/previews';
import { buildStacks, formatEv, splitReason, StackSizeSetting, summaryLine } from '../lib/stacking';
import { sidecarZip, writeShotTags } from '../lib/tagwriter';
import { ColorLabel, Tags } from '../lib/xmp';
import { dbGet, dbSet } from '../lib/db';
import {
  formatCaptureTime, formatSession, fromInputValue, Session, splitSessions, toInputValue,
} from '../lib/timerange';
import { AppState, Photo, PhotoStack, state, stackTags } from './state';
import { ClientLink } from './client';

const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) =>
  root.querySelector(sel) as T;

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number | boolean | undefined> = {},
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k === 'class') el.className = String(v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c != null && c !== false) el.append(c);
  return el;
}

export const LABEL_KEYS: Record<string, ColorLabel> = { '6': 'Red', '7': 'Yellow', '8': 'Green', '9': 'Blue' };

function parseSetting(v: string): StackSizeSetting {
  return v === 'auto' || v === 'none' ? v : (Number(v) as 3 | 5 | 7);
}

function cardKey(shot: Shot): string {
  return `tags:${state.cardName}:${shot.key}:${primaryFile(shot).size}`;
}

// ---------------------------------------------------------------------------------------
// Loading a card
// ---------------------------------------------------------------------------------------

async function pickFolder() {
  const picker = (window as unknown as {
    showDirectoryPicker(o: object): Promise<FileSystemDirectoryHandle>;
  }).showDirectoryPicker;
  let root: FileSystemDirectoryHandle;
  try {
    root = await picker({ id: 'card', mode: 'readwrite' });
  } catch (e) {
    if ((e as DOMException).name === 'AbortError') return;
    // Write access refused: fall back to read-only.
    try {
      root = await picker({ id: 'card', mode: 'read' });
    } catch {
      return;
    }
  }
  await rememberFolder(root);
  await openFolder(root, true);
}

/** Remember the folder for "Last opened" on the start screen (Chrome and Edge only). */
async function rememberFolder(root: FileSystemDirectoryHandle) {
  await dbSet('lastFolder', root);
  await dbSet('lastFolderAt', Date.now());
}

async function reopenLast() {
  const root = await dbGet<FileSystemDirectoryHandle>('lastFolder');
  if (!root) return;
  const h2 = root as FileSystemDirectoryHandle & {
    requestPermission?(d: { mode: string }): Promise<PermissionState>;
  };
  try {
    let perm = await h2.requestPermission?.({ mode: 'readwrite' });
    if (perm !== 'granted') perm = await h2.requestPermission?.({ mode: 'read' });
    if (perm !== 'granted') return;
  } catch {
    toast('That card is not connected. Open it again.');
    return;
  }
  await openFolder(root, false);
}

async function openFolder(root: FileSystemDirectoryHandle, ask: boolean) {
  showLoading(`Reading ${root.name}…`);
  let files: CardFile[];
  try {
    files = await scanDirectory(root, (n) => showLoading(`Reading ${root.name}… ${n} files`));
  } catch (e) {
    hideLoading();
    toast(`Could not read the folder: ${(e as Error).message}`);
    return;
  }
  const writable = await ensureWritable(root, ask);
  await loadFiles(files, root.name, root, writable);
}

async function openFileList(list: FileList) {
  const files = filesFromList(list);
  const first = files[0]?.path.split('/')[0];
  const name = files.length && files.every((f) => f.path.includes('/')) ? first : 'Selected files';
  await loadFiles(files, name ?? 'Selected files', null, false);
}

async function loadFiles(files: CardFile[], name: string, root: FileSystemDirectoryHandle | null, writable: boolean) {
  clearPreviewCache();
  const shots = groupShots(files);
  if (!shots.length) {
    hideLoading();
    toast('No photos found in that folder.');
    return;
  }
  state.cardName = name;
  state.root = root;
  state.writable = writable;
  state.selection.clear();
  state.anchor = state.focus = null;
  state.choices = (await dbGet<AppState['choices']>(`choices:${name}`)) ?? {};

  const photos: Photo[] = new Array(shots.length);
  let done = 0;
  let next = 0;
  const worker = async () => {
    while (next < shots.length) {
      const i = next++;
      const shot = shots[i];
      const meta: PhotoMeta = await readShotMeta(shot).catch(() => ({ ...EMPTY_META, tags: {} }));
      const fromSidecar = await readSidecarTags(shot);
      const saved = await dbGet<Tags & { written: boolean }>(`tags:${name}:${shot.key}:${primaryFile(shot).size}`);
      const tags: Tags = {
        rating: saved?.rating ?? fromSidecar.rating ?? meta.tags.rating ?? 0,
        label: saved ? saved.label : (fromSidecar.label ?? meta.tags.label ?? null),
      };
      photos[i] = {
        id: shot.key,
        name: primaryFile(shot).name,
        time: meta.time,
        ev: meta.ev,
        focalLength: meta.focalLength,
        fNumber: meta.fNumber,
        orientation: meta.orientation,
        bracketFrame: meta.bracketFrame,
        exposureTime: meta.exposureTime,
        shot,
        meta,
        tags,
        save: saved && !saved.written ? (writable ? 'pending' : 'local') : 'clean',
      };
      if (++done % 10 === 0) showLoading(`Reading camera data… ${done} / ${shots.length}`);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  state.photos = photos;
  hideLoading();
  $('#welcome').hidden = true;
  $('#app').hidden = false;
  $('#card-name').textContent = name;
  restack();
  // Retry tags that were not written last time.
  for (const p of photos) if (p.save === 'pending') scheduleWrite(p);
  updateStatus();
  // Hook for automated browser tests (no UI to pick folders there).
  (window as unknown as Record<string, unknown>).__clientview = { openFolder };
}

// ---------------------------------------------------------------------------------------
// Stacks and the grid
// ---------------------------------------------------------------------------------------

function restack() {
  state.result = buildStacks(state.photos, state.setting, state.choices);
  applyFilter();
}

function matchesFilter(s: PhotoStack): boolean {
  const t = stackTags(s);
  const f = state.filter;
  if (t.rating < f.minRating) return false;
  if (f.label === 'none' && t.label) return false;
  if (f.label && f.label !== 'none' && t.label !== f.label) return false;
  if (f.onlyIds && !f.onlyIds.has(s.id)) return false;
  if (f.from != null || f.to != null) {
    const time = s.frames[0].time;
    if (time == null) return false;
    if (f.from != null && time < f.from) return false;
    // "To" is shown to the second: include everything within that second.
    if (f.to != null && time >= f.to + 1000) return false;
  }
  return true;
}

/** Jobs on the card: runs of shooting separated by breaks of more than 20 minutes. */
let sessions: Session[] = [];

function renderRangeBar() {
  const r = state.result!;
  const stacks = r.stacks;
  sessions = splitSessions(stacks.map((s) => s.frames[0].time));
  const wrap = $('#sessions');
  wrap.replaceChildren();
  const f = state.filter;
  if (sessions.length > 1) {
    for (const ses of sessions) {
      let files = 0;
      for (let i = ses.first; i <= ses.last; i++) files += stacks[i].frames.length;
      const on = f.from === ses.start - (ses.start % 1000) && f.to === ses.end - (ses.end % 1000) && !f.onlyIds;
      const b = h('button', { class: `chip ${on ? 'on' : ''}`, title: 'Show only this job' },
        `${formatSession(ses)} · ${files} ${files === 1 ? 'file' : 'files'}`);
      b.addEventListener('click', () => setRange(ses.start, ses.end));
      wrap.append(b);
    }
  }
  $('#jobs-label').hidden = sessions.length < 2;
  const from = $('#range-from') as HTMLInputElement;
  const to = $('#range-to') as HTMLInputElement;
  const times = stacks.map((s) => s.frames[0].time).filter((t): t is number => t != null);
  if (times.length) {
    from.min = to.min = toInputValue(Math.min(...times));
    from.max = to.max = toInputValue(Math.max(...times));
  }
  from.value = f.from != null ? toInputValue(f.from) : '';
  to.value = f.to != null ? toInputValue(f.to) : '';
  $('#range-reset').hidden = f.from == null && f.to == null && !f.onlyIds;
}

function setRange(from: number | null, to: number | null) {
  state.filter.from = from == null ? null : from - (from % 1000);
  state.filter.to = to == null ? null : to - (to % 1000);
  state.filter.onlyIds = null;
  applyFilter();
}

function showOnlySelected() {
  if (!state.selection.size) return;
  state.filter.onlyIds = new Set(state.selection);
  applyFilter();
}

function showAllTimes() {
  state.filter.from = state.filter.to = null;
  state.filter.onlyIds = null;
  applyFilter();
}

function applyFilter() {
  const r = state.result!;
  state.visible = r.stacks.filter(matchesFilter);
  const ids = new Set(state.visible.map((s) => s.id));
  for (const id of [...state.selection]) if (!ids.has(id)) state.selection.delete(id);
  if (state.focus && !ids.has(state.focus)) state.focus = null;
  renderSummary();
  renderRangeBar();
  renderGrid();
  renderSelectionBar();
}

function renderSummary() {
  const r = state.result!;
  $('#summary-line').textContent = summaryLine(r, state.setting);
  $('#summary-note').textContent =
    state.setting === 'none' ? '' : 'Grouped automatically by capture time, exposure and camera settings.';
  const hidden = r.stacks.length - state.visible.length;
  const files = state.visible.reduce((n, s) => n + s.frames.length, 0);
  $('#filter-note').textContent = hidden > 0
    ? `Showing ${state.visible.length} ${state.visible.length === 1 ? 'image' : 'images'} (${files} files) · ${hidden} hidden`
    : '';
}

let observer: IntersectionObserver | null = null;
const cardEls = new Map<string, HTMLElement>();

function evLightness(ev: number | null): number {
  if (ev == null) return 50;
  return Math.max(12, Math.min(95, 55 + ev * 14));
}

/** Frames from darkest to brightest, for the exposure strip and the loupe. */
function byEv(s: PhotoStack): Photo[] {
  return s.frames.every((f) => f.ev != null) ? [...s.frames].sort((a, b) => a.ev! - b.ev!) : s.frames;
}

function cameraLine(s: PhotoStack): string {
  const parts: string[] = [];
  const m = s.cover.meta;
  if (s.frames.length > 1 && s.evMin != null && s.evMax != null) {
    parts.push(`${formatEv(s.evMin)} … ${formatEv(s.evMax)} EV`);
  } else if (m.ev != null) parts.push(`${formatEv(m.ev)} EV`);
  if (m.fNumber) parts.push(`f/${Math.round(m.fNumber * 10) / 10}`);
  if (m.focalLength) parts.push(`${Math.round(m.focalLength)} mm`);
  if (m.exposureTime) {
    parts.push(m.exposureTime >= 1 ? `${m.exposureTime}s` : `1/${Math.round(1 / m.exposureTime)}`);
  }
  if (m.iso) parts.push(`ISO ${m.iso}`);
  return parts.join(' · ');
}

function starsEl(rating: number, interactive: boolean, onSet?: (r: number) => void): HTMLElement {
  const wrap = h('div', { class: 'stars', 'aria-label': `${rating} stars` });
  for (let i = 1; i <= 5; i++) {
    const b = h(interactive ? 'button' : 'span', { class: i <= rating ? 'star on' : 'star', title: `${i} star${i > 1 ? 's' : ''}` }, '★');
    if (interactive && onSet) {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        onSet(rating === i ? 0 : i);
      });
    }
    wrap.append(b);
  }
  return wrap;
}

/**
 * Why this image did not join the stack before it, when that is worth showing: missing
 * camera data, a settings change, or a pause of up to 10 s. Longer breaks between shots and a
 * new bracket starting (EV repeats) are not shown.
 */
function whyNotStacked(s: PhotoStack): HTMLElement | null {
  if (state.setting === 'none' || !state.result) return null;
  const all = state.result.stacks;
  const i = all.indexOf(s);
  if (i <= 0) {
    // Even the first image: say so when it can never be stacked.
    if (s.frames[0].time == null) return h('div', { class: 'why' }, 'Not stacked: no capture time in the file');
    if (s.frames[0].ev == null) return h('div', { class: 'why' }, 'Not stacked: no exposure compensation in the file');
    return null;
  }
  const r = splitReason(all[i - 1].frames, s.frames[0]);
  if (!r || r.kind === 'ev-repeat' || r.kind === 'orientation' && s.frames.length > 1) return null;
  if (r.kind === 'gap' && (r.seconds ?? 0) > 10) return null; // an ordinary pause between shots
  return h('div', { class: 'why', title: 'Why this did not join the stack before it' }, `Not stacked with ${all[i - 1].number}: ${r.text}`);
}

function buildCard(s: PhotoStack): HTMLElement {
  const img = h('img', { alt: '', draggable: 'false' });
  const thumb = h('div', { class: 'thumb' }, img);
  if (s.frames.length > 1 && s.coverIsZeroEv) thumb.append(h('span', { class: 'badge ev0' }, '0 EV'));
  if (s.frames.length > 1) thumb.append(h('span', { class: 'badge count', title: `${s.frames.length} frames` }, `${s.frames.length}`));
  const zoom = h('button', { class: 'zoom', title: 'Open large (double-click)', 'aria-label': 'Open large' }, '⤢');
  thumb.append(zoom);

  const strip = h('div', { class: 'strip', 'aria-hidden': 'true' });
  if (s.frames.length > 1) {
    for (const f of byEv(s)) {
      const bar = h('i', { title: `${formatEv(f.ev)} EV`, class: f === s.cover ? 'cover' : '' });
      bar.style.background = `hsl(0 0% ${evLightness(f.ev)}%)`;
      strip.append(bar);
    }
  }

  const el = h(
    'div',
    { class: 'card', tabindex: '-1', 'data-id': s.id, role: 'option' },
    thumb,
    strip,
    h('div', { class: 'meta' },
      h('span', { class: 'num' }, String(s.number)),
      h('span', { class: 'name', title: s.cover.name }, s.cover.shot.base),
      h('span', { class: 'label-dot' })),
    h('div', { class: 'when' }, formatCaptureTime(s.frames[0].time)),
    h('div', { class: 'cam' }, cameraLine(s)),
    whyNotStacked(s),
    h('div', { class: 'tagrow' }),
  );
  if (s.irregular) {
    const n = s.frames.length;
    const keep = h('button', {}, `Keep as ${n}`);
    const split = h('button', {}, `Split into ${n} singles`);
    keep.addEventListener('click', (e) => { e.stopPropagation(); chooseIrregular(s.id, 'keep'); });
    split.addEventListener('click', (e) => { e.stopPropagation(); chooseIrregular(s.id, 'split'); });
    el.append(h('div', { class: 'irregular' },
      h('span', {}, `${n} frames, expected ${state.result!.expectedSize}`), keep, split));
    el.classList.add('is-irregular');
  }
  zoom.addEventListener('click', (e) => { e.stopPropagation(); openLoupe(s.id); });
  el.addEventListener('click', (e) => onCardClick(s.id, e));
  el.addEventListener('dblclick', () => openLoupe(s.id));
  updateCard(el, s);
  return el;
}

function updateCard(el: HTMLElement, s: PhotoStack) {
  const t = stackTags(s);
  el.classList.toggle('selected', state.selection.has(s.id));
  el.classList.toggle('focused', state.focus === s.id);
  el.setAttribute('aria-selected', String(state.selection.has(s.id)));
  const dot = $('.label-dot', el);
  dot.className = `label-dot ${t.label ? 'c-' + t.label.toLowerCase() : ''}`;
  dot.title = t.label ?? '';
  const row = $('.tagrow', el);
  row.replaceChildren(starsEl(t.rating, true, (r) => setTagsOn([s], { rating: r })));
  const unsaved = s.frames.some((f) => f.save === 'pending' || f.save === 'saving' || f.save === 'error' || f.save === 'local');
  if (unsaved) {
    const err = s.frames.some((f) => f.save === 'error');
    row.append(h('span', { class: `save ${err ? 'err' : ''}`, title: err ? 'Could not write to the card' : 'Not written to the card yet' }, err ? '!' : '•'));
  }
}

function renderGrid() {
  const grid = $('#grid');
  observer?.disconnect();
  cardEls.clear();
  observer = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const el = e.target as HTMLElement;
        observer!.unobserve(el);
        const s = state.visible.find((x) => x.id === el.dataset.id);
        if (!s) continue;
        thumbnailUrl(s.cover.shot, s.cover.meta.orientation).then((url) => {
          const img = $('img', el) as HTMLImageElement;
          if (url) img.src = url;
          else el.querySelector('.thumb')!.classList.add('no-preview');
        });
      }
    },
    { rootMargin: '600px' },
  );
  const frag = document.createDocumentFragment();
  for (const s of state.visible) {
    const el = buildCard(s);
    cardEls.set(s.id, el);
    frag.append(el);
    observer.observe(el);
  }
  grid.replaceChildren(frag);
  if (!state.visible.length) {
    grid.append(h('p', { class: 'empty' }, state.result?.stacks.length ? 'No images match the filter.' : 'No images.'));
  }
}

function refreshCards(ids?: Iterable<string>) {
  const list = ids ? [...ids] : [...cardEls.keys()];
  for (const id of list) {
    const el = cardEls.get(id);
    const s = state.visible.find((x) => x.id === id);
    if (el && s) updateCard(el, s);
  }
}

async function chooseIrregular(id: string, choice: 'keep' | 'split') {
  state.choices[id] = choice;
  await dbSet(`choices:${state.cardName}`, state.choices);
  restack();
}

// ---------------------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------------------

/**
 * "Select range" for touch screens, where there is no Shift-click:
 * tap the button, tap the first image, then tap the last image.
 */
let rangeStep: 'off' | 'first' | 'last' = 'off';

function setRangeStep(step: typeof rangeStep) {
  rangeStep = step;
  const b = $('#range-select');
  b.classList.toggle('active', step !== 'off');
  b.textContent = step === 'first' ? 'Tap the first image…' : step === 'last' ? 'Now tap the last image…' : 'Select range';
  document.body.classList.toggle('range-selecting', step !== 'off');
}

function onCardClick(id: string, e: MouseEvent) {
  if (rangeStep === 'first') {
    state.selection.add(id);
    state.anchor = id;
    setRangeStep('last');
    setFocus(id, false);
    refreshCards();
    renderSelectionBar();
    return;
  }
  if (rangeStep === 'last' && state.anchor) {
    selectRange(state.anchor, id, true);
    setRangeStep('off');
    setFocus(id, false);
    refreshCards();
    renderSelectionBar();
    return;
  }
  const multi = e.metaKey || e.ctrlKey;
  if (e.shiftKey && state.anchor) selectRange(state.anchor, id, multi);
  else if (multi) {
    if (state.selection.has(id)) state.selection.delete(id);
    else state.selection.add(id);
    state.anchor = id;
  } else {
    state.selection = new Set([id]);
    state.anchor = id;
  }
  setFocus(id, false);
  refreshCards();
  renderSelectionBar();
}

function selectRange(from: string, to: string, add: boolean) {
  const ids = state.visible.map((s) => s.id);
  const a = ids.indexOf(from);
  const b = ids.indexOf(to);
  if (a < 0 || b < 0) return;
  if (!add) state.selection.clear();
  for (let i = Math.min(a, b); i <= Math.max(a, b); i++) state.selection.add(ids[i]);
}

function selectAll() {
  state.selection = new Set(state.visible.map((s) => s.id));
  refreshCards();
  renderSelectionBar();
}

function clearSelection() {
  if (rangeStep !== 'off') setRangeStep('off');
  state.selection.clear();
  refreshCards();
  renderSelectionBar();
}

function setFocus(id: string | null, scroll = true) {
  const prev = state.focus;
  state.focus = id;
  refreshCards([prev, id].filter((x): x is string => !!x));
  if (id) {
    const el = cardEls.get(id);
    if (scroll) el?.scrollIntoView({ block: 'nearest' });
    el?.focus({ preventScroll: true });
    const s = state.visible.find((x) => x.id === id);
    if (s) client.show(s);
  }
}

function targetStacks(): PhotoStack[] {
  if (loupeOpen()) return loupeStack() ? [loupeStack()!] : [];
  if (state.selection.size) return state.visible.filter((s) => state.selection.has(s.id));
  const f = state.visible.find((s) => s.id === state.focus);
  return f ? [f] : [];
}

function renderSelectionBar() {
  const bar = $('#selbar');
  const n = state.selection.size;
  bar.hidden = n === 0;
  document.body.classList.toggle('has-selection', n > 0);
  if (!n) return;
  $('#sel-count').textContent = `${n} ${n === 1 ? 'image' : 'images'} selected`;
  const chosen = state.visible.filter((s) => state.selection.has(s.id));
  const ratings = new Set(chosen.map((s) => stackTags(s).rating));
  const labels = new Set(chosen.map((s) => stackTags(s).label));
  const rating = ratings.size === 1 ? [...ratings][0] : 0;
  $('#sel-stars').replaceChildren(starsEl(rating, true, (r) => setTagsOn(targetStacks(), { rating: r })));
  for (const b of bar.querySelectorAll<HTMLButtonElement>('[data-label]')) {
    b.classList.toggle('on', labels.size === 1 && [...labels][0] === b.dataset.label);
  }
}

// ---------------------------------------------------------------------------------------
// Tagging and writing to the card
// ---------------------------------------------------------------------------------------

function setTagsOn(stacks: PhotoStack[], change: Partial<Tags>) {
  if (!stacks.length) return;
  // A colour key toggles the label off when every target already has it (as in Lightroom).
  if (change.label !== undefined && change.label !== null) {
    if (stacks.every((s) => stackTags(s).label === change.label)) change = { ...change, label: null };
  }
  for (const s of stacks) {
    for (const p of s.frames) {
      p.tags = { ...p.tags, ...change };
      p.save = state.writable ? 'pending' : 'local';
      dbSet(cardKey(p.shot), { ...p.tags, written: false });
      if (state.writable) scheduleWrite(p);
    }
  }
  const ids = stacks.map((s) => s.id);
  // Re-filter only when the change could hide the stack; keep the grid stable otherwise.
  if (state.filter.minRating || state.filter.label) applyFilter();
  else {
    refreshCards(ids);
    renderSelectionBar();
  }
  if (loupeOpen()) renderLoupe();
  const cur = loupeStack() ?? state.visible.find((s) => s.id === state.focus);
  if (cur) client.updateTags(cur);
  updateStatus();
  // Hook for automated browser tests (no UI to pick folders there).
  (window as unknown as Record<string, unknown>).__clientview = { openFolder };
}

const timers = new Map<string, number>();
let writing = Promise.resolve();

function scheduleWrite(p: Photo) {
  clearTimeout(timers.get(p.id));
  timers.set(
    p.id,
    window.setTimeout(() => {
      timers.delete(p.id);
      writing = writing.then(() => doWrite(p));
    }, 500),
  );
}

async function doWrite(p: Photo) {
  const tags = { ...p.tags };
  p.save = 'saving';
  updateStatus();
  try {
    const res = await writeShotTags(p.shot, tags, { embedInJpeg: state.embedInJpeg });
    if (res === 'no-access') {
      p.save = 'local';
    } else {
      // Tags may have changed again while writing; a newer write is then already scheduled.
      if (p.tags.rating === tags.rating && p.tags.label === tags.label) {
        p.save = res === 'written' ? 'saved' : 'local';
        await dbSet(cardKey(p.shot), { ...tags, written: res === 'written' });
      }
    }
  } catch (e) {
    console.error('write failed', p.name, e);
    p.save = 'error';
  }
  const s = state.visible.find((x) => x.frames.includes(p));
  if (s) refreshCards([s.id]);
  updateStatus();
  // Hook for automated browser tests (no UI to pick folders there).
  (window as unknown as Record<string, unknown>).__clientview = { openFolder };
}

function updateStatus() {
  const el = $('#status');
  const all = state.photos;
  const saving = all.filter((p) => p.save === 'saving' || p.save === 'pending').length;
  const errors = all.filter((p) => p.save === 'error').length;
  const local = all.filter((p) => p.save === 'local').length;
  el.className = 'status';
  if (errors) {
    el.textContent = `${errors} could not be written`;
    el.classList.add('err');
  } else if (saving) {
    el.textContent = 'Saving to card…';
  } else if (local) {
    el.textContent = state.writable ? `${local} kept on this device` : `${local} tagged · read-only`;
    el.classList.add('warn');
  } else if (state.writable) {
    el.textContent = 'Tags saved to card';
    el.classList.add('ok');
  } else {
    el.textContent = 'Read-only';
  }
  el.title = state.writable
    ? 'Ratings and labels are written as XMP next to RAW files (and into JPEGs when enabled in settings).'
    : 'This browser cannot write to the card. Tags are kept on this device: use “Export XMP” to get sidecar files.';
}

async function exportXmp() {
  const items = state.photos
    .filter((p) => p.tags.rating > 0 || p.tags.label)
    .map((p) => ({ shot: p.shot, tags: p.tags }));
  if (!items.length) {
    toast('Nothing is tagged yet.');
    return;
  }
  const zip = await sidecarZip(items);
  const a = h('a', {
    href: URL.createObjectURL(new Blob([zip as BlobPart], { type: 'application/zip' })),
    download: `${state.cardName ?? 'clientview'}-xmp.zip`,
  });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  // Sidecars are named after the photo (DSC_0276.xmp), so ones exported from JPGs also
  // match the RAW files of a RAW+JPG card.
  toast(
    `${items.length} sidecar${items.length > 1 ? 's' : ''} exported. Copy them next to the RAW files ` +
      '(same names) before importing into Lightroom.',
  );
}

// ---------------------------------------------------------------------------------------
// Loupe (large view) and presenting
// ---------------------------------------------------------------------------------------

let loupeId: string | null = null;
let loupeFrame = -1; // -1 = cover
let loupeUrl: string | null = null;
let loupeToken = 0;

const loupeOpen = () => loupeId != null;
const loupeStack = () => state.visible.find((s) => s.id === loupeId) ?? null;

function openLoupe(id: string) {
  loupeId = id;
  loupeFrame = -1;
  state.focus = id;
  $('#loupe').hidden = false;
  document.body.classList.add('loupe-open');
  renderLoupe();
}

function closeLoupe() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  $('#loupe').hidden = true;
  document.body.classList.remove('loupe-open', 'presenting');
  const id = loupeId;
  loupeId = null;
  if (id) setFocus(id);
}

function loupeStep(d: number) {
  const i = state.visible.findIndex((s) => s.id === loupeId);
  const n = state.visible[i + d];
  if (!n) return;
  loupeId = n.id;
  loupeFrame = -1;
  state.focus = n.id;
  renderLoupe();
  // Warm the next preview.
  const after = state.visible[i + 2 * d];
  if (after) largePreview(after.cover.shot, after.cover.meta.orientation);
}

function frameStep(d: number) {
  const s = loupeStack();
  if (!s || s.frames.length < 2) return;
  const frames = byEv(s);
  const cur = loupeFrame < 0 ? frames.indexOf(s.cover) : loupeFrame;
  loupeFrame = Math.max(0, Math.min(frames.length - 1, cur + d));
  renderLoupe();
}

async function renderLoupe() {
  const s = loupeStack();
  if (!s) return closeLoupe();
  const frames = byEv(s);
  const frame = loupeFrame < 0 ? s.cover : frames[loupeFrame];
  const i = state.visible.indexOf(s);
  const t = stackTags(s);
  $('#loupe-title').textContent = `${s.number}. ${frame.shot.base}`;
  $('#loupe-pos').textContent = `${i + 1} / ${state.visible.length}`;
  $('#loupe-cam').textContent = cameraLine(s);
  $('#loupe-stars').replaceChildren(starsEl(t.rating, true, (r) => setTagsOn([s], { rating: r })));
  for (const b of document.querySelectorAll<HTMLButtonElement>('#loupe [data-label]')) {
    b.classList.toggle('on', t.label === b.dataset.label);
  }
  const strip = $('#loupe-frames');
  strip.replaceChildren();
  if (s.frames.length > 1) {
    frames.forEach((f, idx) => {
      const b = h('button', { class: `fr ${f === frame ? 'on' : ''} ${f === s.cover ? 'cover' : ''}` }, `${formatEv(f.ev)}`);
      b.style.setProperty('--l', `${evLightness(f.ev)}%`);
      b.addEventListener('click', () => {
        loupeFrame = idx;
        renderLoupe();
      });
      strip.append(b);
    });
  }
  $('#present-caption').textContent = `${s.number}`;
  $('#present-stars').textContent = t.rating ? '★'.repeat(t.rating) : '';
  const dot = $('#present-dot');
  dot.className = `label-dot ${t.label ? 'c-' + t.label.toLowerCase() : ''}`;

  const token = ++loupeToken;
  const img = $('#loupe-img') as HTMLImageElement;
  $('#loupe').classList.add('loading');
  // Show the thumbnail at once, then the large preview.
  thumbnailUrl(frame.shot, frame.meta.orientation).then((u) => {
    if (token === loupeToken && u && !img.dataset.large) img.src = u;
  });
  delete img.dataset.large;
  const blob = await largePreview(frame.shot, frame.meta.orientation);
  if (token !== loupeToken) return;
  $('#loupe').classList.remove('loading');
  if (blob) {
    if (loupeUrl) URL.revokeObjectURL(loupeUrl);
    loupeUrl = URL.createObjectURL(blob);
    img.src = loupeUrl;
    img.dataset.large = '1';
    client.showBlob(blob, s);
  } else {
    img.removeAttribute('src');
    toast('No preview in this file.');
  }
}

async function togglePresent() {
  if (!loupeOpen()) {
    const id = state.focus ?? state.visible[0]?.id;
    if (!id) return;
    openLoupe(id);
  }
  const on = !document.body.classList.contains('presenting');
  document.body.classList.toggle('presenting', on);
  try {
    if (on && !document.fullscreenElement) await document.documentElement.requestFullscreen?.();
    if (!on && document.fullscreenElement) await document.exitFullscreen();
  } catch {
    /* fullscreen not available (iPhone): presenting still hides the controls */
  }
}

// ---------------------------------------------------------------------------------------
// Keyboard and touch
// ---------------------------------------------------------------------------------------

function gridColumns(): number {
  const grid = $('#grid');
  const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
  return Math.max(1, cols);
}

function onKey(e: KeyboardEvent) {
  const t = e.target as HTMLElement;
  if (t.closest('input, select, textarea, dialog')) return;
  if (!state.result) return;
  const mod = e.metaKey || e.ctrlKey;

  if (e.key >= '0' && e.key <= '5' && !mod) {
    setTagsOn(targetStacks(), { rating: Number(e.key) });
    e.preventDefault();
    return;
  }
  if (LABEL_KEYS[e.key] && !mod) {
    setTagsOn(targetStacks(), { label: LABEL_KEYS[e.key] });
    e.preventDefault();
    return;
  }

  if (loupeOpen()) {
    switch (e.key) {
      case 'ArrowRight': loupeStep(1); break;
      case 'ArrowLeft': loupeStep(-1); break;
      case 'ArrowUp': frameStep(-1); break;
      case 'ArrowDown': frameStep(1); break;
      case 'Escape':
        if (document.body.classList.contains('presenting')) togglePresent();
        else closeLoupe();
        break;
      case 'f': case 'F': togglePresent(); break;
      default: return;
    }
    e.preventDefault();
    return;
  }

  const ids = state.visible.map((s) => s.id);
  const idx = state.focus ? ids.indexOf(state.focus) : -1;
  const move = (d: number) => {
    const n = Math.max(0, Math.min(ids.length - 1, (idx < 0 ? 0 : idx + d)));
    const id = ids[n];
    if (e.shiftKey) {
      if (!state.anchor) state.anchor = state.focus ?? id;
      selectRange(state.anchor, id, false);
      renderSelectionBar();
    }
    setFocus(id);
    refreshCards();
  };
  switch (e.key) {
    case 'ArrowRight': move(1); break;
    case 'ArrowLeft': move(-1); break;
    case 'ArrowDown': move(gridColumns()); break;
    case 'ArrowUp': move(-gridColumns()); break;
    case 'Home': move(-ids.length); break;
    case 'End': move(ids.length); break;
    case 'Enter':
    case ' ':
      if (state.focus) {
        if (mod) {
          if (state.selection.has(state.focus)) state.selection.delete(state.focus);
          else state.selection.add(state.focus);
        } else state.selection = new Set([state.focus]);
        state.anchor = state.focus;
        refreshCards();
        renderSelectionBar();
      }
      break;
    case 'a': case 'A':
      if (!mod) return;
      selectAll();
      break;
    case 'Escape': clearSelection(); break;
    case 'l': case 'L': case 'e': case 'E':
      if (state.focus) openLoupe(state.focus);
      break;
    case 'f': case 'F': togglePresent(); break;
    default: return;
  }
  e.preventDefault();
}

function setupSwipe() {
  const stage = $('#loupe-stage');
  let x0 = 0;
  let y0 = 0;
  stage.addEventListener('touchstart', (e) => {
    x0 = e.touches[0].clientX;
    y0 = e.touches[0].clientY;
  }, { passive: true });
  stage.addEventListener('touchend', (e) => {
    if (e.touches.length) return;
    const dx = e.changedTouches[0].clientX - x0;
    const dy = e.changedTouches[0].clientY - y0;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) loupeStep(dx < 0 ? 1 : -1);
    else if (Math.abs(dy) > 60 && Math.abs(dy) > Math.abs(dx) * 1.5) frameStep(dy < 0 ? 1 : -1);
  });
}

// ---------------------------------------------------------------------------------------
// Misc UI
// ---------------------------------------------------------------------------------------

let toastTimer = 0;
function toast(msg: string) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (el.hidden = true), 6000);
}

function showLoading(msg: string) {
  const el = $('#loading');
  el.hidden = false;
  $('#loading-msg').textContent = msg;
}

function hideLoading() {
  $('#loading').hidden = true;
}

const client = new ClientLink();

/**
 * Which files the "Choose photos" picker offers. On iPhone and iPad the picker copies
 * every chosen file in full before the app sees it, so picking only the JPGs of a
 * RAW+JPG card is much faster. Other files are greyed out in the picker.
 * Opening a folder is not affected: there the app already reads the JPG and leaves
 * the RAW alone, and tags still go next to the RAW.
 */
type PickType = 'jpg' | 'all' | 'raw';

const PICK_ACCEPT: Record<PickType, string> = {
  jpg: '.jpg,.jpeg,image/jpeg',
  all: '',
  raw: [...RAW_EXTS].map((e) => '.' + e).join(','),
};

function setupPickType(fileInput: HTMLInputElement) {
  const saved = localStorage.getItem('cv.pickType') as PickType | null;
  let current: PickType = saved && saved in PICK_ACCEPT ? saved : 'all';
  const apply = () => {
    if (PICK_ACCEPT[current]) fileInput.accept = PICK_ACCEPT[current];
    else fileInput.removeAttribute('accept');
    for (const b of document.querySelectorAll<HTMLButtonElement>('[data-pick]')) {
      const on = b.dataset.pick === current;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    }
  };
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-pick]')) {
    b.addEventListener('click', () => {
      current = b.dataset.pick as PickType;
      localStorage.setItem('cv.pickType', current);
      apply();
    });
  }
  apply();
}

export async function startApp() {
  const hasFolderApi = supportsFolderAccess();
  for (const b of document.querySelectorAll<HTMLElement>('.open-folder')) b.hidden = !hasFolderApi;
  $('#no-folder-api').hidden = hasFolderApi;

  const fileInput = $('#file-input') as HTMLInputElement;
  const dirInput = $('#dir-input') as HTMLInputElement;
  for (const b of document.querySelectorAll('.open-folder')) b.addEventListener('click', pickFolder);
  for (const b of document.querySelectorAll('.open-files')) b.addEventListener('click', () => fileInput.click());
  setupPickType(fileInput);
  for (const b of document.querySelectorAll('.open-dir')) b.addEventListener('click', () => dirInput.click());
  // webkitdirectory is not available on iPhone/iPad.
  const dirSupported = 'webkitdirectory' in dirInput && !/iPad|iPhone|iPod/.test(navigator.userAgent) && !(navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
  for (const b of document.querySelectorAll<HTMLElement>('.open-dir')) b.hidden = hasFolderApi || !dirSupported;
  fileInput.addEventListener('change', () => fileInput.files?.length && openFileList(fileInput.files));
  dirInput.addEventListener('change', () => dirInput.files?.length && openFileList(dirInput.files));

  if (hasFolderApi) {
    const last = await dbGet<FileSystemDirectoryHandle>('lastFolder');
    if (last) {
      const at = await dbGet<number>('lastFolderAt');
      const when = at
        ? new Date(at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
        : null;
      const b = $('#reopen');
      b.hidden = false;
      b.replaceChildren(
        h('span', { class: 'reopen-label' }, 'Last opened folder'),
        h('span', { class: 'reopen-name' }, `${last.name}${when ? ' · ' + when : ''}`),
      );
      b.title = 'Open the folder you opened last time again. The card must be connected.';
      b.addEventListener('click', reopenLast);
    }
  }

  const sizeSel = $('#stack-size') as HTMLSelectElement;
  sizeSel.value = String(state.setting);
  if (!sizeSel.value) sizeSel.value = state.setting = 'auto';
  else state.setting = parseSetting(sizeSel.value);
  sizeSel.addEventListener('change', () => {
    state.setting = parseSetting(sizeSel.value);
    localStorage.setItem('cv.setting', sizeSel.value);
    state.selection.clear();
    state.filter.onlyIds = null;
    if (state.result) restack();
  });

  const ratingSel = $('#filter-rating') as HTMLSelectElement;
  const labelSel = $('#filter-label') as HTMLSelectElement;
  const onFilter = () => {
    state.filter = {
      ...state.filter,
      minRating: Number(ratingSel.value),
      label: (labelSel.value || null) as ColorLabel | 'none' | null,
    };
    if (state.result) applyFilter();
  };
  ratingSel.addEventListener('change', onFilter);
  labelSel.addEventListener('change', onFilter);

  const fromIn = $('#range-from') as HTMLInputElement;
  const toIn = $('#range-to') as HTMLInputElement;
  const onRange = () => {
    if (!state.result) return;
    setRange(fromInputValue(fromIn.value), fromInputValue(toIn.value));
  };
  fromIn.addEventListener('change', onRange);
  toIn.addEventListener('change', onRange);
  $('#range-reset').addEventListener('click', showAllTimes);
  $('#show-only-selected').addEventListener('click', showOnlySelected);
  $('#select-all').addEventListener('click', selectAll);
  $('#range-select').addEventListener('click', () => setRangeStep(rangeStep === 'off' ? 'first' : 'off'));
  $('#clear-selection').addEventListener('click', clearSelection);
  $('#export-xmp').addEventListener('click', exportXmp);
  $('#present').addEventListener('click', togglePresent);
  $('#client-window').addEventListener('click', () => client.open());
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-label]')) {
    b.title = `${b.dataset.label}${Object.entries(LABEL_KEYS).find(([, v]) => v === b.dataset.label)?.[0] ? ' (' + Object.entries(LABEL_KEYS).find(([, v]) => v === b.dataset.label)![0] + ')' : ''}`;
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      setTagsOn(targetStacks(), { label: b.dataset.label as ColorLabel });
    });
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-clear-tags]')) {
    b.addEventListener('click', () => setTagsOn(targetStacks(), { rating: 0, label: null }));
  }

  $('#loupe-close').addEventListener('click', closeLoupe);
  $('#loupe-prev').addEventListener('click', () => loupeStep(-1));
  $('#loupe-next').addEventListener('click', () => loupeStep(1));
  $('#loupe-present').addEventListener('click', togglePresent);
  $('#present-exit').addEventListener('click', togglePresent);
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement) document.body.classList.remove('presenting');
  });
  setupSwipe();

  const settings = $('#settings') as HTMLDialogElement;
  const embed = $('#embed-jpeg') as HTMLInputElement;
  embed.checked = state.embedInJpeg;
  embed.addEventListener('change', () => {
    state.embedInJpeg = embed.checked;
    localStorage.setItem('cv.embedInJpeg', String(embed.checked));
  });
  $('#open-settings').addEventListener('click', () => settings.showModal());
  $('#close-settings').addEventListener('click', () => settings.close());

  document.addEventListener('keydown', onKey);
  // Drag and drop files or a folder onto the window (desktop).
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', async (e) => {
    e.preventDefault();
    const items = [...(e.dataTransfer?.items ?? [])];
    const getHandle = (items[0] as DataTransferItem & { getAsFileSystemHandle?(): Promise<FileSystemHandle | null> })
      ?.getAsFileSystemHandle;
    if (getHandle) {
      const handle = await getHandle.call(items[0]);
      if (handle?.kind === 'directory') {
        await rememberFolder(handle as FileSystemDirectoryHandle);
        return openFolder(handle as FileSystemDirectoryHandle, true);
      }
    }
    if (e.dataTransfer?.files.length) openFileList(e.dataTransfer.files);
  });
  client.onHello = () => {
    const s = loupeStack() ?? state.visible.find((x) => x.id === state.focus);
    if (s) client.show(s);
  };
  updateStatus();
  // Hook for automated browser tests (no UI to pick folders there).
  (window as unknown as Record<string, unknown>).__clientview = { openFolder };
}

/**
 * Thumbnails and large previews, made in the browser from the card files.
 * RAWs use their embedded JPEG preview; JPEGs are decoded directly.
 */
import { Shot, extOf } from './files';
import { choosePreview, findPreviews, jpegOrientation } from './rawpreview';
import { blobSource } from './tiff';

const BROWSER_IMAGE = new Set(['jpg', 'jpeg', 'png', 'webp', 'avif', 'heic', 'heif', 'hif']);

interface Source {
  blob: Blob;
  /** Orientation still to apply (the blob carries none of its own). */
  rotate: number;
}

const THUMB_MIN_SIDE = 600;
const LARGE_MIN_SIDE = 1900;

/** The best displayable source for a shot, at least `minSide` pixels where possible. */
async function displaySource(shot: Shot, orientation: number | null, minSide: number): Promise<Source | null> {
  if (shot.image && BROWSER_IMAGE.has(extOf(shot.image.name))) {
    // Browsers honour the EXIF orientation of a JPEG themselves.
    return { blob: await shot.image.getFile(), rotate: 1 };
  }
  const f = shot.raw ?? shot.image;
  if (!f) return null;
  const file = await f.getFile();
  // Only the RAW's header and the chosen preview are read from the card, never the whole file.
  const best = choosePreview(await findPreviews(blobSource(file)), minSide);
  if (!best) return null;
  const blob = file.slice(best.offset, best.offset + best.length, 'image/jpeg');
  const head = new Uint8Array(await blob.slice(0, 128 * 1024).arrayBuffer());
  const own = jpegOrientation(head);
  return { blob, rotate: own && own !== 1 ? 1 : (orientation ?? 1) };
}

async function decode(blob: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if ('createImageBitmap' in window) {
    try {
      return await createImageBitmap(blob, { imageOrientation: 'from-image' });
    } catch {
      /* fall back to <img> (e.g. HEIC on Safari) */
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Decoding a large JPEG takes width x height x 4 bytes of memory (180 MB for 45 MP).
 * Several at once can make iPhone Safari reload the page, so big images are decoded
 * one at a time.
 */
const HEAVY_BYTES = 3 * 1024 * 1024;
let heavyLock: Promise<void> = Promise.resolve();

function withHeavyLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = heavyLock.then(fn, fn);
  heavyLock = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** Draw `src` into a canvas no larger than maxSize, applying EXIF orientation `o`. */
function render(src: Source, maxSize: number): Promise<Blob> {
  return src.blob.size > HEAVY_BYTES ? withHeavyLock(() => renderNow(src, maxSize)) : renderNow(src, maxSize);
}

async function renderNow(src: Source, maxSize: number): Promise<Blob> {
  const img = await decode(src.blob);
  const w0 = 'naturalWidth' in img ? img.naturalWidth : img.width;
  const h0 = 'naturalHeight' in img ? img.naturalHeight : img.height;
  const scale = Math.min(1, maxSize / Math.max(w0, h0));
  const w = Math.max(1, Math.round(w0 * scale));
  const h = Math.max(1, Math.round(h0 * scale));
  const o = src.rotate;
  const swap = o >= 5 && o <= 8;
  const canvas = document.createElement('canvas');
  canvas.width = swap ? h : w;
  canvas.height = swap ? w : h;
  const ctx = canvas.getContext('2d')!;
  // EXIF orientation transforms
  switch (o) {
    case 2: ctx.transform(-1, 0, 0, 1, w, 0); break;
    case 3: ctx.transform(-1, 0, 0, -1, w, h); break;
    case 4: ctx.transform(1, 0, 0, -1, 0, h); break;
    case 5: ctx.transform(0, 1, 1, 0, 0, 0); break;
    case 6: ctx.transform(0, 1, -1, 0, h, 0); break;
    case 7: ctx.transform(0, -1, -1, 0, h, w); break;
    case 8: ctx.transform(0, -1, 1, 0, 0, w); break;
  }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);
  if ('close' in img) img.close();
  const out = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode failed'))), 'image/jpeg', 0.85),
  );
  // Free the canvas memory now rather than at the next garbage collection (matters on iOS).
  canvas.width = canvas.height = 0;
  return out;
}

// --- a small concurrency-limited queue, newest requests first -------------------------

type Job = () => Promise<void>;
const queue: Job[] = [];
let running = 0;
const MAX_RUNNING = 3;

function pump() {
  while (running < MAX_RUNNING && queue.length) {
    const job = queue.pop()!;
    running++;
    job().finally(() => {
      running--;
      pump();
    });
  }
}

function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    queue.push(() => fn().then(resolve, reject));
    pump();
  });
}

const thumbs = new Map<string, Promise<string | null>>();
const THUMB_SIZE = 640;

/** Object URL of a thumbnail for the shot (cached for the session). */
export function thumbnailUrl(shot: Shot, orientation: number | null): Promise<string | null> {
  let p = thumbs.get(shot.key);
  if (!p) {
    p = enqueue(async () => {
      try {
        const src = await displaySource(shot, orientation, THUMB_MIN_SIDE);
        if (!src) return null;
        return URL.createObjectURL(await render(src, THUMB_SIZE));
      } catch (e) {
        console.warn('thumbnail failed', shot.key, e);
        return null;
      }
    });
    thumbs.set(shot.key, p);
  }
  return p;
}

const LARGE_CACHE = 8;
const large = new Map<string, Promise<Blob | null>>();

/** A large preview (up to 2560 px), kept in a small cache. */
export function largePreview(shot: Shot, orientation: number | null): Promise<Blob | null> {
  let p = large.get(shot.key);
  if (p) {
    large.delete(shot.key);
    large.set(shot.key, p);
    return p;
  }
  p = (async () => {
    try {
      const src = await displaySource(shot, orientation, LARGE_MIN_SIDE);
      if (!src) return null;
      return await render(src, 2560);
    } catch (e) {
      console.warn('preview failed', shot.key, e);
      return null;
    }
  })();
  large.set(shot.key, p);
  while (large.size > LARGE_CACHE) large.delete(large.keys().next().value!);
  return p;
}

export function clearPreviewCache(): void {
  for (const p of thumbs.values()) p.then((u) => u && URL.revokeObjectURL(u));
  thumbs.clear();
  large.clear();
  queue.length = 0;
}

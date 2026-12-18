/**
 * Camera data read from each shot. Stacking uses capture time, EV, focal length,
 * aperture and orientation; the grid shows the rest.
 */
import exifr from 'exifr';
import { CardFile, Shot, extOf } from './files';
import { cr3Exif, findPreviews } from './rawpreview';
import { blobSource } from './tiff';
import { readXmpTags, Tags, normalizeLabel, clampRating } from './xmp';

export interface PhotoMeta {
  time: number | null;
  ev: number | null;
  focalLength: number | null;
  fNumber: number | null;
  orientation: number | null;
  bracketFrame: number | null;
  exposureTime: number | null;
  iso: number | null;
  model: string | null;
  /** Rating/label already on the file (set in camera, or by an earlier session). */
  tags: Partial<Tags>;
}

export const EMPTY_META: PhotoMeta = {
  time: null, ev: null, focalLength: null, fNumber: null, orientation: null, bracketFrame: null,
  exposureTime: null, iso: null, model: null, tags: {},
};

/** "2024:05:01 10:00:03" + "45" → ms. Local camera time is treated as UTC: only differences matter. */
export function parseExifDate(dt: unknown, subSec?: unknown): number | null {
  if (dt instanceof Date) return isNaN(dt.getTime()) ? null : dt.getTime() + subSecMs(subSec, dt.getMilliseconds());
  if (typeof dt !== 'string') return null;
  const m = /^(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?/.exec(dt.trim());
  if (!m) return null;
  const base = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  if (isNaN(base)) return null;
  return base + subSecMs(subSec ?? m[7], 0);
}

function subSecMs(subSec: unknown, fallback: number): number {
  if (subSec == null || subSec === '') return fallback;
  const digits = String(subSec).trim().replace(/\D/g, '');
  if (!digits) return fallback;
  return Math.round(parseFloat(`0.${digits}`) * 1000);
}

function n(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (Array.isArray(v) && typeof v[0] === 'number') return v[0];
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

/** Map an exifr result to PhotoMeta. */
export function fromExifr(e: Record<string, unknown> | undefined | null): PhotoMeta {
  if (!e) return { ...EMPTY_META, tags: {} };
  const tags: Partial<Tags> = {};
  const rating = n(e.Rating);
  if (rating != null && rating > 0) tags.rating = clampRating(rating);
  if (typeof e.Label === 'string') tags.label = normalizeLabel(e.Label);
  return {
    time: parseExifDate(e.DateTimeOriginal ?? e.CreateDate ?? e.DateTime, e.SubSecTimeOriginal ?? e.SubSecTime),
    ev: n(e.ExposureCompensation ?? e.ExposureBiasValue),
    focalLength: n(e.FocalLength),
    fNumber: n(e.FNumber),
    orientation: n(e.Orientation),
    bracketFrame: null,
    exposureTime: n(e.ExposureTime),
    iso: n(e.ISO ?? e.ISOSpeedRatings ?? e.PhotographicSensitivity),
    model: typeof e.Model === 'string' ? e.Model : null,
    tags,
  };
}

const EXIFR_OPTIONS = {
  tiff: true,
  exif: true,
  xmp: true,
  ifd1: false,
  gps: false,
  interop: false,
  iptc: false,
  icc: false,
  makerNote: false,
  userComment: false,
  translateValues: false,
  reviveValues: false,
  mergeOutput: true,
};

async function readWithExifr(input: Blob | Uint8Array): Promise<PhotoMeta | null> {
  try {
    const e = await exifr.parse(input as Blob, EXIFR_OPTIONS);
    return e ? fromExifr(e) : null;
  } catch {
    return null;
  }
}

async function readRaw(f: CardFile): Promise<PhotoMeta | null> {
  const file = await f.getFile();
  const ext = extOf(f.name);
  if (ext === 'cr3') {
    const c = await cr3Exif(blobSource(file));
    if (!c) return null;
    return {
      time: parseExifDate(c.dateTimeOriginal, c.subSec),
      ev: c.exposureCompensation,
      focalLength: c.focalLength,
      fNumber: c.fNumber,
      orientation: c.orientation,
      bracketFrame: null,
      exposureTime: c.exposureTime,
      iso: c.iso,
      model: c.model,
      tags: readXmpTags(c.xmp),
    };
  }
  if (ext === 'raf') {
    // The embedded JPEG carries the full EXIF.
    const [p] = await findPreviews(blobSource(file));
    if (p) return readWithExifr(file.slice(p.offset, p.offset + p.length));
    return null;
  }
  return readWithExifr(file);
}

/** Read camera data for a shot. The JPEG of a RAW+JPEG pair is read first: it is quicker. */
export async function readShotMeta(shot: Shot): Promise<PhotoMeta> {
  let meta: PhotoMeta | null = null;
  if (shot.image) meta = await readWithExifr(await shot.image.getFile());
  if ((!meta || meta.time == null) && shot.raw) meta = (await readRaw(shot.raw).catch(() => null)) ?? meta;
  meta = meta ?? { ...EMPTY_META, tags: {} };
  if (shot.raw && shot.image) {
    // In-camera ratings are usually written to both; prefer the RAW's when the JPEG has none.
    if (meta.tags.rating == null && extOf(shot.raw.name) === 'cr3') {
      const c = await cr3Exif(blobSource(await shot.raw.getFile())).catch(() => null);
      if (c) meta.tags = { ...readXmpTags(c.xmp), ...meta.tags };
    }
  }
  // A shot with unknown capture time is never stacked (see stacking.ts).
  return meta;
}

/** Tags in an existing .xmp sidecar. */
export async function readSidecarTags(shot: Shot): Promise<Partial<Tags>> {
  if (!shot.sidecar) return {};
  try {
    return readXmpTags(await (await shot.sidecar.getFile()).text());
  } catch {
    return {};
  }
}

/**
 * Finds the JPEG previews that cameras embed in RAW files, so RAWs can be shown
 * without decoding the sensor data (the same thing Bridge and Photo Mechanic do).
 */
import { ByteSource, TiffReader, num, str, subSource } from './tiff';

export interface JpegRange {
  offset: number;
  length: number;
  /** Pixel size, read from the JPEG header when it is found in the first bytes. */
  width?: number;
  height?: number;
}

const MIN_PREVIEW = 4 * 1024;

/** True when the bytes start a JPEG the browser can decode (not lossless/SOF3 RAW data). */
export function isDisplayableJpeg(head: Uint8Array): boolean {
  if (head.length < 4 || head[0] !== 0xff || head[1] !== 0xd8) return false;
  let p = 2;
  while (p + 4 <= head.length) {
    if (head[p] !== 0xff) return false;
    const m = head[p + 1];
    if (m === 0xff) {
      p++;
      continue;
    }
    // SOF markers: C0..CF except C4 (DHT), C8 (JPG), CC (DAC)
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return m === 0xc0 || m === 0xc1 || m === 0xc2;
    }
    if (m === 0xda || m === 0xd9) return false;
    p += 2 + ((head[p + 2] << 8) | head[p + 3]);
  }
  // SOF not within the bytes we looked at (large EXIF block): assume it is fine.
  return true;
}

/** Width and height from a JPEG's SOF marker, if it is within `head`. */
export function jpegDimensions(head: Uint8Array): { width: number; height: number } | null {
  if (head.length < 4 || head[0] !== 0xff || head[1] !== 0xd8) return null;
  let p = 2;
  while (p + 9 <= head.length) {
    if (head[p] !== 0xff) return null;
    const m = head[p + 1];
    if (m === 0xff) {
      p++;
      continue;
    }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const height = (head[p + 5] << 8) | head[p + 6];
      const width = (head[p + 7] << 8) | head[p + 8];
      return width && height ? { width, height } : null;
    }
    if (m === 0xda || m === 0xd9) return null;
    p += 2 + ((head[p + 2] << 8) | head[p + 3]);
  }
  return null;
}

async function checkCandidate(src: ByteSource, r: JpegRange): Promise<boolean> {
  if (r.length < MIN_PREVIEW || r.offset <= 0 || r.offset + r.length > src.size + 16) return false;
  const head = await src.read(r.offset, 64 * 1024);
  if (!isDisplayableJpeg(head)) return false;
  const dims = jpegDimensions(head);
  if (dims) {
    r.width = dims.width;
    r.height = dims.height;
  }
  return true;
}

/**
 * The preview to use for a given display size: the smallest one whose long side is at
 * least `minSide` pixels, else the largest. Some cameras (Nikon, Pentax, DNG) embed a
 * full-resolution JPEG; decoding a 45 MP preview for a thumbnail is slow and can run a
 * phone out of memory, so a smaller embedded preview is used whenever one is big enough.
 */
export function choosePreview(previews: JpegRange[], minSide: number): JpegRange | null {
  if (!previews.length) return null;
  const side = (r: JpegRange) => Math.max(r.width ?? 0, r.height ?? 0);
  const bySize = [...previews].sort((a, b) => a.length - b.length);
  const fits = bySize.find((r) => side(r) >= minSide);
  return fits ?? bySize[bySize.length - 1];
}

/** JPEG previews in a TIFF based RAW (NEF, NRW, ARW, SR2, CR2, DNG, PEF ...). */
export async function tiffPreviews(src: ByteSource): Promise<JpegRange[]> {
  const tiff = await TiffReader.open(src);
  if (!tiff) return [];
  const out: JpegRange[] = [];
  for (const ifd of await tiff.allIfds()) {
    const jOff = num(ifd.tags.get(0x0201));
    const jLen = num(ifd.tags.get(0x0202));
    if (jOff && jLen) out.push({ offset: jOff, length: jLen });
    const compression = num(ifd.tags.get(0x0103));
    const strips = ifd.tags.get(0x0111);
    const counts = ifd.tags.get(0x0117);
    if ((compression === 6 || compression === 7) && typeof strips === 'number' && typeof counts === 'number') {
      out.push({ offset: strips, length: counts });
    }
  }
  const ok: JpegRange[] = [];
  const seen = new Set<number>();
  for (const r of out) {
    if (seen.has(r.offset)) continue;
    seen.add(r.offset);
    if (await checkCandidate(src, r)) ok.push(r);
  }
  return ok;
}

/** Fujifilm RAF: the header points at a full JPEG (with EXIF). */
export async function rafPreviews(src: ByteSource): Promise<JpegRange[]> {
  const h = await src.read(0, 100);
  if (new TextDecoder().decode(h.subarray(0, 15)) !== 'FUJIFILMCCD-RAW') return [];
  const dv = new DataView(h.buffer, h.byteOffset, h.length);
  const r = { offset: dv.getUint32(84), length: dv.getUint32(88) };
  return (await checkCandidate(src, r)) ? [r] : [];
}

function indexOfAscii(buf: Uint8Array, text: string, from = 0): number {
  const first = text.charCodeAt(0);
  outer: for (let i = from; i <= buf.length - text.length; i++) {
    if (buf[i] !== first) continue;
    for (let j = 1; j < text.length; j++) if (buf[i + j] !== text.charCodeAt(j)) continue outer;
    return i;
  }
  return -1;
}

function u32be(buf: Uint8Array, p: number): number {
  return ((buf[p] << 24) >>> 0) + (buf[p + 1] << 16) + (buf[p + 2] << 8) + buf[p + 3];
}

const CR3_HEAD = 3 * 1024 * 1024;

export function isCr3(head: Uint8Array): boolean {
  return indexOfAscii(head.subarray(0, 32), 'ftypcrx') === 4;
}

/** Locate a box by its 4-character type in the first bytes of a CR3 file. */
function findBox(head: Uint8Array, type: string): { start: number; size: number; data: number } | null {
  const i = indexOfAscii(head, type);
  if (i < 4) return null;
  const size = u32be(head, i - 4);
  if (size < 8) return null;
  return { start: i - 4, size, data: i + 4 };
}

/** Canon CR3: the PRVW box (~1620 px JPEG) and THMB box (160 px JPEG). */
export async function cr3Previews(src: ByteSource): Promise<JpegRange[]> {
  const head = await src.read(0, CR3_HEAD);
  if (!isCr3(head)) return [];
  const out: JpegRange[] = [];
  for (const type of ['PRVW', 'THMB']) {
    const box = findBox(head, type);
    if (!box) continue;
    // Find the SOI marker shortly after the box header.
    for (let p = box.data; p < box.data + 64 && p + 1 < head.length; p++) {
      if (head[p] === 0xff && head[p + 1] === 0xd8) {
        const r = { offset: p, length: box.start + box.size - p };
        if (await checkCandidate(src, r)) out.push(r);
        break;
      }
    }
  }
  return out;
}

export interface Cr3Exif {
  make: string | null;
  model: string | null;
  orientation: number | null;
  dateTimeOriginal: string | null;
  subSec: string | null;
  exposureCompensation: number | null;
  focalLength: number | null;
  fNumber: number | null;
  exposureTime: number | null;
  iso: number | null;
  xmp: string | null;
}

/** EXIF from the CMT1 (IFD0) and CMT2 (Exif IFD) boxes of a CR3, plus its XMP packet. */
export async function cr3Exif(src: ByteSource): Promise<Cr3Exif | null> {
  const head = await src.read(0, CR3_HEAD);
  if (!isCr3(head)) return null;
  const out: Cr3Exif = {
    make: null, model: null, orientation: null, dateTimeOriginal: null, subSec: null,
    exposureCompensation: null, focalLength: null, fNumber: null, exposureTime: null, iso: null, xmp: null,
  };
  const readCmt = async (type: string) => {
    const box = findBox(head, type);
    if (!box) return null;
    const tiff = await TiffReader.open(subSource(src, box.data, box.size - 8));
    return tiff ? tiff.readIfd(tiff.firstIfd) : null;
  };
  const ifd0 = await readCmt('CMT1');
  if (ifd0) {
    out.make = str(ifd0.tags.get(0x010f));
    out.model = str(ifd0.tags.get(0x0110));
    out.orientation = num(ifd0.tags.get(0x0112));
  }
  const exif = await readCmt('CMT2');
  if (exif) {
    out.dateTimeOriginal = str(exif.tags.get(0x9003));
    out.subSec = str(exif.tags.get(0x9291));
    out.exposureCompensation = num(exif.tags.get(0x9204));
    out.focalLength = num(exif.tags.get(0x920a));
    out.fNumber = num(exif.tags.get(0x829d));
    out.exposureTime = num(exif.tags.get(0x829a));
    out.iso = num(exif.tags.get(0x8827));
  }
  const xs = indexOfAscii(head, '<x:xmpmeta');
  if (xs >= 0) {
    const xe = indexOfAscii(head, '</x:xmpmeta>', xs);
    if (xe > xs) out.xmp = new TextDecoder().decode(head.subarray(xs, xe + 12));
  }
  return out;
}

/** All displayable JPEG previews in a RAW file, largest first. */
export async function findPreviews(src: ByteSource): Promise<JpegRange[]> {
  const head = await src.read(0, 32);
  let found: JpegRange[];
  if (isCr3(head)) found = await cr3Previews(src);
  else if (new TextDecoder().decode(head.subarray(0, 15)) === 'FUJIFILMCCD-RAW') found = await rafPreviews(src);
  else found = await tiffPreviews(src);
  return found.sort((a, b) => b.length - a.length);
}

/** Orientation written inside a JPEG's own EXIF block, if any (1..8). */
export function jpegOrientation(buf: Uint8Array): number | null {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let p = 2;
  while (p + 4 <= buf.length) {
    if (buf[p] !== 0xff) return null;
    const m = buf[p + 1];
    if (m === 0xda || m === 0xd9) return null;
    const len = (buf[p + 2] << 8) | buf[p + 3];
    if (m === 0xe1 && indexOfAscii(buf.subarray(p + 4, p + 10), 'Exif') === 0) {
      const t = p + 10;
      const little = buf[t] === 0x49;
      const dv = new DataView(buf.buffer, buf.byteOffset, buf.length);
      if (t + 8 > buf.length) return null;
      const ifd = t + dv.getUint32(t + 4, little);
      if (ifd + 2 > buf.length) return null;
      const n = dv.getUint16(ifd, little);
      for (let i = 0; i < n; i++) {
        const e = ifd + 2 + i * 12;
        if (e + 12 > buf.length) return null;
        if (dv.getUint16(e, little) === 0x0112) return dv.getUint16(e + 8, little);
      }
      return null;
    }
    p += 2 + len;
  }
  return null;
}

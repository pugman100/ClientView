import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export function fixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(join(__dirname, 'fixtures', name)));
}

export interface Entry {
  tag: number;
  type: number; // 2 ascii, 3 short, 4 long, 5 rational, 10 srational
  value: number | number[] | string;
}

/**
 * Build a little-endian TIFF. `ifds` are chained IFD0 → IFD1 → ...; `blobs` are appended
 * after the IFDs and their offsets are passed to the `ifds` factory so entries can point at them.
 */
export function buildTiff(blobs: Uint8Array[], ifds: (blobOffsets: number[]) => Entry[][]): Uint8Array {
  // First pass to compute sizes: entries are fixed size, but out-of-line data varies.
  const layout = (offsets: number[]) => {
    const list = ifds(offsets);
    const parts: number[] = [];
    let p = 8;
    const ifdOffsets: number[] = [];
    for (const entries of list) {
      ifdOffsets.push(p);
      p += 2 + entries.length * 12 + 4;
      for (const e of entries) {
        const size = valueSize(e);
        if (size > 4) p += size + (size % 2);
      }
    }
    parts.push(p);
    return { list, ifdOffsets, end: p };
  };
  const first = layout(blobs.map(() => 0));
  const blobOffsets: number[] = [];
  let p = first.end;
  for (const b of blobs) {
    blobOffsets.push(p);
    p += b.length;
  }
  const { list, ifdOffsets } = layout(blobOffsets);
  const buf = new Uint8Array(p);
  const dv = new DataView(buf.buffer);
  buf.set([0x49, 0x49, 42, 0], 0);
  dv.setUint32(4, ifdOffsets[0], true);
  list.forEach((entries, i) => {
    let q = ifdOffsets[i];
    let extra = q + 2 + entries.length * 12 + 4;
    dv.setUint16(q, entries.length, true);
    q += 2;
    for (const e of entries) {
      const count = typeof e.value === 'string' ? e.value.length + 1 : Array.isArray(e.value) ? e.value.length : 1;
      dv.setUint16(q, e.tag, true);
      dv.setUint16(q + 2, e.type, true);
      dv.setUint32(q + 4, count, true);
      const size = valueSize(e);
      const at = size > 4 ? extra : q + 8;
      if (size > 4) {
        dv.setUint32(q + 8, extra, true);
        extra += size + (size % 2);
      }
      writeValue(dv, at, e);
      q += 12;
    }
    dv.setUint32(q, i + 1 < ifdOffsets.length ? ifdOffsets[i + 1] : 0, true);
  });
  blobs.forEach((b, i) => buf.set(b, blobOffsets[i]));
  return buf;
}

function valueSize(e: Entry): number {
  const unit = { 2: 1, 3: 2, 4: 4, 5: 8, 10: 8 }[e.type as 2 | 3 | 4 | 5 | 10];
  const count = typeof e.value === 'string' ? e.value.length + 1 : Array.isArray(e.value) ? e.value.length : 1;
  return unit * count;
}

function writeValue(dv: DataView, at: number, e: Entry) {
  if (typeof e.value === 'string') {
    for (let i = 0; i < e.value.length; i++) dv.setUint8(at + i, e.value.charCodeAt(i));
    dv.setUint8(at + e.value.length, 0);
    return;
  }
  const vals = Array.isArray(e.value) ? e.value : [e.value];
  vals.forEach((v, i) => {
    switch (e.type) {
      case 3: dv.setUint16(at + i * 2, v, true); break;
      case 4: dv.setUint32(at + i * 4, v, true); break;
      case 5: dv.setUint32(at + i * 8, Math.round(v * 1000), true); dv.setUint32(at + i * 8 + 4, 1000, true); break;
      case 10: dv.setInt32(at + i * 8, Math.round(v * 3), true); dv.setInt32(at + i * 8 + 4, 3, true); break;
    }
  });
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let p = 0;
  for (const part of parts) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}

export function box(type: string, ...payload: Uint8Array[]): Uint8Array {
  const body = concat(...payload);
  const head = new Uint8Array(8);
  new DataView(head.buffer).setUint32(0, 8 + body.length);
  for (let i = 0; i < 4; i++) head[4 + i] = type.charCodeAt(i);
  return concat(head, body);
}

export function ascii(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

/** A fake "lossless JPEG" (SOF3) like the RAW data in CR2/DNG files. */
export function losslessJpeg(size = 8192): Uint8Array {
  const b = new Uint8Array(size);
  b.set([0xff, 0xd8, 0xff, 0xc3, 0x00, 0x0b]);
  return b;
}

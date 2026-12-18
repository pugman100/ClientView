/**
 * Minimal random-access TIFF/IFD reader, enough to:
 *  - find the JPEG previews embedded in TIFF based RAW files (NEF, ARW, CR2, DNG, PEF, ...)
 *  - read a handful of EXIF tags from Canon CR3 CMT boxes (which exifr does not parse).
 *
 * Reads go through a `ByteSource`, so only the parts of a large RAW file that are needed
 * are read from the card.
 */

export interface ByteSource {
  size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

export function blobSource(blob: Blob): ByteSource {
  return {
    size: blob.size,
    async read(offset, length) {
      const end = Math.min(blob.size, offset + length);
      if (offset >= end) return new Uint8Array(0);
      return new Uint8Array(await blob.slice(offset, end).arrayBuffer());
    },
  };
}

export function bytesSource(bytes: Uint8Array): ByteSource {
  return {
    size: bytes.length,
    async read(offset, length) {
      return bytes.subarray(offset, Math.min(bytes.length, offset + length));
    },
  };
}

/** A view on a sub-range of another source (e.g. a TIFF stored inside a CR3 box). */
export function subSource(src: ByteSource, start: number, size: number): ByteSource {
  return {
    size,
    read(offset, length) {
      return src.read(start + offset, Math.max(0, Math.min(length, size - offset)));
    },
  };
}

export type TagValue = number | number[] | string;

export interface Ifd {
  offset: number;
  tags: Map<number, TagValue>;
  next: number;
}

const TYPE_SIZES: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };

export class TiffReader {
  private constructor(
    private src: ByteSource,
    readonly little: boolean,
    readonly firstIfd: number,
  ) {}

  static async open(src: ByteSource): Promise<TiffReader | null> {
    const h = await src.read(0, 8);
    if (h.length < 8) return null;
    let little: boolean;
    if (h[0] === 0x49 && h[1] === 0x49) little = true;
    else if (h[0] === 0x4d && h[1] === 0x4d) little = false;
    else return null;
    const dv = new DataView(h.buffer, h.byteOffset, 8);
    const magic = dv.getUint16(2, little);
    // 42 = TIFF; 0x4f52 / 0x5352 = Olympus ORF; 0x55 = Panasonic RW2
    if (![42, 0x4f52, 0x5352, 0x55].includes(magic)) return null;
    return new TiffReader(src, little, dv.getUint32(4, little));
  }

  async readIfd(offset: number): Promise<Ifd | null> {
    if (offset <= 0 || offset + 2 > this.src.size) return null;
    const head = await this.src.read(offset, 2);
    if (head.length < 2) return null;
    const count = new DataView(head.buffer, head.byteOffset, 2).getUint16(0, this.little);
    if (count === 0 || count > 1000) return null;
    const body = await this.src.read(offset + 2, count * 12 + 4);
    if (body.length < count * 12 + 4) return null;
    const dv = new DataView(body.buffer, body.byteOffset, body.length);
    const tags = new Map<number, TagValue>();
    for (let i = 0; i < count; i++) {
      const e = i * 12;
      const tag = dv.getUint16(e, this.little);
      const type = dv.getUint16(e + 2, this.little);
      const n = dv.getUint32(e + 4, this.little);
      const size = (TYPE_SIZES[type] ?? 0) * n;
      if (!size || size > 1 << 20) continue;
      let data: DataView;
      if (size <= 4) {
        data = new DataView(body.buffer, body.byteOffset + e + 8, 4);
      } else {
        const off = dv.getUint32(e + 8, this.little);
        const bytes = await this.src.read(off, size);
        if (bytes.length < size) continue;
        data = new DataView(bytes.buffer, bytes.byteOffset, size);
      }
      const v = this.decode(type, n, data);
      if (v !== undefined) tags.set(tag, v);
    }
    return { offset, tags, next: dv.getUint32(count * 12, this.little) };
  }

  private decode(type: number, n: number, d: DataView): TagValue | undefined {
    const le = this.little;
    const vals: number[] = [];
    switch (type) {
      case 2: {
        let s = '';
        for (let i = 0; i < n; i++) {
          const c = d.getUint8(i);
          if (c === 0) break;
          s += String.fromCharCode(c);
        }
        return s.trim();
      }
      case 1:
      case 7:
        for (let i = 0; i < n; i++) vals.push(d.getUint8(i));
        break;
      case 6:
        for (let i = 0; i < n; i++) vals.push(d.getInt8(i));
        break;
      case 3:
        for (let i = 0; i < n; i++) vals.push(d.getUint16(i * 2, le));
        break;
      case 8:
        for (let i = 0; i < n; i++) vals.push(d.getInt16(i * 2, le));
        break;
      case 4:
      case 13:
        for (let i = 0; i < n; i++) vals.push(d.getUint32(i * 4, le));
        break;
      case 9:
        for (let i = 0; i < n; i++) vals.push(d.getInt32(i * 4, le));
        break;
      case 5:
        for (let i = 0; i < n; i++) {
          const den = d.getUint32(i * 8 + 4, le);
          vals.push(den ? d.getUint32(i * 8, le) / den : 0);
        }
        break;
      case 10:
        for (let i = 0; i < n; i++) {
          const den = d.getInt32(i * 8 + 4, le);
          vals.push(den ? d.getInt32(i * 8, le) / den : 0);
        }
        break;
      default:
        return undefined;
    }
    return n === 1 ? vals[0] : vals;
  }

  /** Walk IFD0 → IFD1 → ... plus every SubIFD and the Exif IFD. */
  async allIfds(limit = 32): Promise<Ifd[]> {
    const seen = new Set<number>();
    const out: Ifd[] = [];
    const queue = [this.firstIfd];
    while (queue.length && out.length < limit) {
      const off = queue.shift()!;
      if (seen.has(off)) continue;
      seen.add(off);
      const ifd = await this.readIfd(off);
      if (!ifd) continue;
      out.push(ifd);
      if (ifd.next) queue.push(ifd.next);
      for (const t of [0x014a, 0x8769]) {
        const v = ifd.tags.get(t);
        if (typeof v === 'number') queue.push(v);
        else if (Array.isArray(v)) queue.push(...v);
      }
    }
    return out;
  }
}

export function num(v: TagValue | undefined): number | null {
  if (typeof v === 'number') return v;
  if (Array.isArray(v) && v.length) return v[0];
  return null;
}

export function str(v: TagValue | undefined): string | null {
  return typeof v === 'string' ? v : null;
}

/**
 * XMP writing that Adobe Lightroom (and Bridge) read on import:
 *  - xmp:Rating  0..5 (0 = unrated)
 *  - xmp:Label   colour label name. Lightroom's default label set uses
 *                "Red", "Yellow", "Green", "Blue", "Purple".
 *
 * RAW files get a sidecar "<basename>.xmp" next to them. Lightroom ignores sidecars
 * for JPEG/TIFF/HEIC, so for those the XMP packet has to live inside the file:
 * see embedXmpInJpeg.
 */

export const COLOR_LABELS = ['Red', 'Yellow', 'Green', 'Blue', 'Purple'] as const;
export type ColorLabel = (typeof COLOR_LABELS)[number];

export interface Tags {
  rating: number; // 0..5
  label: ColorLabel | null;
}

export const XMP_NS = 'http://ns.adobe.com/xap/1.0/';
const RDF_NS = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';

function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

export function normalizeLabel(label: string | null | undefined): ColorLabel | null {
  if (!label) return null;
  const l = label.trim().toLowerCase();
  return COLOR_LABELS.find((c) => c.toLowerCase() === l) ?? null;
}

export function clampRating(r: unknown): number {
  const n = Math.round(Number(r));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(5, n);
}

/** A fresh sidecar holding only rating and label. */
export function buildSidecar(tags: Tags, toolkit = 'ClientView'): string {
  const label = tags.label ? `\n    xmp:Label="${escapeAttr(tags.label)}"` : '';
  return (
    `<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="${escapeAttr(toolkit)}">\n` +
    ` <rdf:RDF xmlns:rdf="${RDF_NS}">\n` +
    `  <rdf:Description rdf:about=""\n` +
    `    xmlns:xmp="${XMP_NS}"\n` +
    `    xmp:Rating="${clampRating(tags.rating)}"${label}/>\n` +
    ` </rdf:RDF>\n` +
    `</x:xmpmeta>\n`
  );
}

/** Find the prefix bound to the xmp namespace in a packet, if any. */
function xmpPrefix(xml: string): string | null {
  const m = new RegExp(`xmlns:([A-Za-z_][\\w.-]*)\\s*=\\s*["']${XMP_NS.replace(/[./]/g, '\\$&')}["']`).exec(xml);
  return m ? m[1] : null;
}

/** Remove a property written either as attribute or as simple element. */
function removeProp(xml: string, qname: string): string {
  const q = qname.replace('.', '\\.');
  return xml
    .replace(new RegExp(`\\s+${q}\\s*=\\s*"[^"]*"`, 'g'), '')
    .replace(new RegExp(`\\s+${q}\\s*=\\s*'[^']*'`, 'g'), '')
    .replace(new RegExp(`\\s*<${q}\\s*>[^<]*</${q}\\s*>`, 'g'), '')
    .replace(new RegExp(`\\s*<${q}\\s*/>`, 'g'), '');
}

/**
 * Update rating and label in an existing XMP document, keeping everything else
 * (develop settings, keywords, ...) untouched. Falls back to a new sidecar when the
 * existing text is not something we understand.
 */
export function mergeXmp(existing: string | null | undefined, tags: Tags): string {
  if (!existing || !/<rdf:Description\b/.test(existing)) return buildSidecar(tags);
  let xml = existing;
  let prefix = xmpPrefix(xml);
  if (prefix) {
    xml = removeProp(xml, `${prefix}:Rating`);
    xml = removeProp(xml, `${prefix}:Label`);
  }
  const m = /<rdf:Description\b[^>]*?(\/?)>/.exec(xml);
  if (!m) return buildSidecar(tags);
  const selfClosing = m[1] === '/';
  let open = m[0].slice(0, m[0].length - (selfClosing ? 2 : 1));
  if (!prefix) {
    prefix = 'xmp';
    open += `\n    xmlns:xmp="${XMP_NS}"`;
  }
  open += `\n    ${prefix}:Rating="${clampRating(tags.rating)}"`;
  if (tags.label) open += `\n    ${prefix}:Label="${escapeAttr(tags.label)}"`;
  open += selfClosing ? '/>' : '>';
  return xml.slice(0, m.index) + open + xml.slice(m.index + m[0].length);
}

/** Read rating and label from an XMP document (sidecar or embedded packet). */
export function readXmpTags(xml: string | null | undefined): Partial<Tags> {
  if (!xml) return {};
  const prefix = xmpPrefix(xml) ?? 'xmp';
  const get = (name: string): string | undefined => {
    const q = `${prefix}:${name}`;
    const attr = new RegExp(`\\b${q}\\s*=\\s*["']([^"']*)["']`).exec(xml);
    if (attr) return attr[1];
    const el = new RegExp(`<${q}\\s*>([^<]*)</${q}\\s*>`).exec(xml);
    return el?.[1];
  };
  const out: Partial<Tags> = {};
  const r = get('Rating');
  if (r != null && r.trim() !== '') out.rating = clampRating(r);
  const l = get('Label');
  if (l != null) out.label = normalizeLabel(l);
  return out;
}

// ---------------------------------------------------------------------------
// Embedding XMP into a JPEG (APP1 "http://ns.adobe.com/xap/1.0/\0" segment)
// ---------------------------------------------------------------------------

const XMP_HEADER = 'http://ns.adobe.com/xap/1.0/\0';
const MAX_SEGMENT_PAYLOAD = 65533; // 65535 - 2 length bytes

interface Segment {
  marker: number;
  start: number; // offset of 0xFF
  end: number; // offset after the segment
}

function readSegments(buf: Uint8Array): { segments: Segment[]; dataStart: number } {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error('Not a JPEG file');
  const segments: Segment[] = [];
  let p = 2;
  while (p + 4 <= buf.length) {
    if (buf[p] !== 0xff) throw new Error('Corrupt JPEG marker');
    const marker = buf[p + 1];
    if (marker === 0xff) {
      p++; // fill byte
      continue;
    }
    if (marker === 0xda || marker === 0xd9) break; // start of scan / end of image
    const len = (buf[p + 2] << 8) | buf[p + 3];
    if (len < 2 || p + 2 + len > buf.length) throw new Error('Corrupt JPEG segment');
    segments.push({ marker, start: p, end: p + 2 + len });
    p += 2 + len;
  }
  return { segments, dataStart: p };
}

function startsWith(buf: Uint8Array, offset: number, text: string): boolean {
  if (offset + text.length > buf.length) return false;
  for (let i = 0; i < text.length; i++) if (buf[offset + i] !== text.charCodeAt(i)) return false;
  return true;
}

/** The XMP packet embedded in a JPEG, or null. */
export function extractJpegXmp(buf: Uint8Array): string | null {
  const { segments } = readSegments(buf);
  for (const s of segments) {
    if (s.marker === 0xe1 && startsWith(buf, s.start + 4, XMP_HEADER)) {
      return new TextDecoder().decode(buf.subarray(s.start + 4 + XMP_HEADER.length, s.end));
    }
  }
  return null;
}

function wrapPacket(xmpmeta: string, padding = 2048): string {
  let body = xmpmeta.replace(/<\?xpacket[^>]*\?>/g, '');
  // Keep only the xmpmeta element, so padding does not pile up on every write.
  const s = body.indexOf('<x:xmpmeta');
  const e = body.lastIndexOf('</x:xmpmeta>');
  body = s >= 0 && e > s ? body.slice(s, e + '</x:xmpmeta>'.length) : body.trim();
  const pad = (' '.repeat(99) + '\n').repeat(Math.ceil(padding / 100));
  return `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>\n${body}\n${pad}<?xpacket end="w"?>`;
}

/**
 * Return a copy of the JPEG with rating and label written into its XMP packet.
 * Every other segment and the image data are copied byte for byte.
 */
export function embedXmpInJpeg(buf: Uint8Array, tags: Tags): Uint8Array {
  const { segments } = readSegments(buf);
  const existing = segments.find((s) => s.marker === 0xe1 && startsWith(buf, s.start + 4, XMP_HEADER));
  const oldXml = existing
    ? new TextDecoder().decode(buf.subarray(existing.start + 4 + XMP_HEADER.length, existing.end))
    : null;
  const enc = new TextEncoder();
  let packet = enc.encode(wrapPacket(mergeXmp(oldXml, tags)));
  if (packet.length + XMP_HEADER.length > MAX_SEGMENT_PAYLOAD) {
    packet = enc.encode(wrapPacket(mergeXmp(oldXml, tags), 0));
  }
  if (packet.length + XMP_HEADER.length > MAX_SEGMENT_PAYLOAD) throw new Error('XMP packet too large');

  const payloadLen = XMP_HEADER.length + packet.length;
  const seg = new Uint8Array(4 + payloadLen);
  seg[0] = 0xff;
  seg[1] = 0xe1;
  seg[2] = ((payloadLen + 2) >> 8) & 0xff;
  seg[3] = (payloadLen + 2) & 0xff;
  seg.set(enc.encode(XMP_HEADER), 4);
  seg.set(packet, 4 + XMP_HEADER.length);

  let cutStart: number;
  let cutEnd: number;
  if (existing) {
    cutStart = existing.start;
    cutEnd = existing.end;
  } else {
    // Insert after leading APP0 (JFIF) and APP1 (Exif) segments.
    let insertAt = 2;
    for (const s of segments) {
      if (s.marker === 0xe0 || s.marker === 0xe1) insertAt = s.end;
      else break;
    }
    cutStart = cutEnd = insertAt;
  }
  const out = new Uint8Array(buf.length - (cutEnd - cutStart) + seg.length);
  out.set(buf.subarray(0, cutStart), 0);
  out.set(seg, cutStart);
  out.set(buf.subarray(cutEnd), cutStart + seg.length);
  return out;
}

import { describe, expect, it } from 'vitest';
import exifr from 'exifr';
import { choosePreview, cr3Exif, findPreviews, isDisplayableJpeg, jpegDimensions, jpegOrientation } from '../src/lib/rawpreview';
import { bytesSource } from '../src/lib/tiff';
import { fromExifr, parseExifDate } from '../src/lib/metadata';
import { ascii, box, buildTiff, concat, fixture, losslessJpeg } from './helpers';

const preview = fixture('PREVIEW.JPG');

describe('RAW previews', () => {
  it('finds JPEG previews in a TIFF based RAW and skips lossless RAW data', async () => {
    const raw = losslessJpeg(20000);
    const tiff = buildTiff([preview, raw], ([pv, rd]) => [
      // IFD0: preview via JPEGInterchangeFormat (NEF/ARW style)
      [
        { tag: 0x0112, type: 3, value: 1 },
        { tag: 0x0201, type: 4, value: pv },
        { tag: 0x0202, type: 4, value: preview.length },
      ],
      // IFD1: RAW data as a "JPEG" strip (CR2 style), must be ignored
      [
        { tag: 0x0103, type: 3, value: 6 },
        { tag: 0x0111, type: 4, value: rd },
        { tag: 0x0117, type: 4, value: raw.length },
      ],
    ]);
    const found = await findPreviews(bytesSource(tiff));
    expect(found).toHaveLength(1);
    const got = tiff.subarray(found[0].offset, found[0].offset + found[0].length);
    expect(Buffer.from(got).equals(Buffer.from(preview))).toBe(true);
  });

  it('follows SubIFDs (DNG/NEF style)', async () => {
    const tiff = buildTiff([preview], ([pv]) => [
      [{ tag: 0x014a, type: 4, value: 0 }], // patched below
      [
        { tag: 0x0103, type: 3, value: 7 },
        { tag: 0x0111, type: 4, value: pv },
        { tag: 0x0117, type: 4, value: preview.length },
      ],
    ]);
    // Point IFD0's SubIFDs at IFD1 and unlink IFD1 from the chain.
    const dv = new DataView(tiff.buffer);
    const ifd0 = dv.getUint32(4, true);
    const ifd1 = dv.getUint32(ifd0 + 2 + 12, true);
    dv.setUint32(ifd0 + 2 + 8, ifd1, true);
    dv.setUint32(ifd0 + 2 + 12, 0, true);
    const found = await findPreviews(bytesSource(tiff));
    expect(found.map((f) => f.length)).toEqual([preview.length]);
  });

  it('reads the preview and EXIF of a Canon CR3', async () => {
    const cmt1 = buildTiff([], () => [[
      { tag: 0x010f, type: 2, value: 'Canon' },
      { tag: 0x0110, type: 2, value: 'Canon EOS R5' },
      { tag: 0x0112, type: 3, value: 8 },
    ]]);
    const cmt2 = buildTiff([], () => [[
      { tag: 0x829a, type: 5, value: 0.008 },
      { tag: 0x829d, type: 5, value: 8 },
      { tag: 0x8827, type: 3, value: 200 },
      { tag: 0x9003, type: 2, value: '2026:12:01 10:00:02' },
      { tag: 0x9204, type: 10, value: -2 / 3 },
      { tag: 0x920a, type: 5, value: 16 },
      { tag: 0x9291, type: 2, value: '45' },
    ]]);
    const xmp = ascii('<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/"><xmp:Rating>2</xmp:Rating></rdf:Description></rdf:RDF></x:xmpmeta>');
    const prvwHeader = new Uint8Array(16);
    const file = concat(
      box('ftyp', ascii('crx '), new Uint8Array(4), ascii('crx isom')),
      box('moov', box('uuid', new Uint8Array(16), box('CMT1', cmt1), box('CMT2', cmt2), box('XMP ', xmp))),
      box('uuid', new Uint8Array(16), new Uint8Array(8), box('PRVW', prvwHeader, preview)),
      box('mdat', new Uint8Array(1000)),
    );
    const src = bytesSource(file);
    const found = await findPreviews(src);
    expect(found).toHaveLength(1);
    expect(Buffer.from(file.subarray(found[0].offset, found[0].offset + found[0].length)).equals(Buffer.from(preview))).toBe(true);

    const e = await cr3Exif(src);
    expect(e).toMatchObject({
      model: 'Canon EOS R5', orientation: 8, dateTimeOriginal: '2026:12:01 10:00:02', subSec: '45',
      fNumber: 8, focalLength: 16, iso: 200,
    });
    expect(e!.exposureCompensation).toBeCloseTo(-0.667, 2);
    expect(e!.xmp).toContain('<xmp:Rating>2</xmp:Rating>');
  });

  it('reads the preview of a Fujifilm RAF', async () => {
    const header = new Uint8Array(160);
    header.set(ascii('FUJIFILMCCD-RAW 0201FF383501'));
    new DataView(header.buffer).setUint32(84, 160);
    new DataView(header.buffer).setUint32(88, preview.length);
    const file = concat(header, preview, new Uint8Array(500));
    expect(await findPreviews(bytesSource(file))).toEqual([{ offset: 160, length: preview.length, width: 160, height: 120 }]);
  });

  it('reads the pixel size of a preview', () => {
    expect(jpegDimensions(preview)).toEqual({ width: 160, height: 120 });
    expect(jpegDimensions(new Uint8Array([1, 2, 3]))).toBe(null);
  });

  it('uses the smallest preview that is big enough, not the full-size one', () => {
    const thumb = { offset: 1, length: 8_000, width: 160, height: 120 };
    const mid = { offset: 2, length: 300_000, width: 1620, height: 1080 };
    const full = { offset: 3, length: 9_000_000, width: 8256, height: 5504 };
    expect(choosePreview([full, thumb, mid], 600)).toBe(mid);
    expect(choosePreview([full, thumb, mid], 1900)).toBe(full);
    // Nikon-style: only a tiny thumbnail and a full-size JPEG.
    expect(choosePreview([full, thumb], 600)).toBe(full);
    expect(choosePreview([], 600)).toBe(null);
  });

  it('tells displayable JPEGs from lossless RAW data', () => {
    expect(isDisplayableJpeg(preview)).toBe(true);
    expect(isDisplayableJpeg(losslessJpeg())).toBe(false);
    expect(isDisplayableJpeg(new Uint8Array([1, 2, 3, 4]))).toBe(false);
  });

  it('reads a JPEG own orientation', () => {
    expect(jpegOrientation(fixture('IMG_0004.JPG'))).toBe(6);
    expect(jpegOrientation(fixture('IMG_0001.JPG'))).toBe(1);
    expect(jpegOrientation(preview)).toBe(null);
  });
});

describe('camera data', () => {
  it('parses capture time with sub-seconds', () => {
    const a = parseExifDate('2026:12:01 10:00:00', '10')!;
    const b = parseExifDate('2026:12:01 10:00:00', '55')!;
    expect(b - a).toBe(450);
    expect(parseExifDate('2026:12:01 10:00:01', '5')! - a).toBe(1400);
    expect(parseExifDate('garbage')).toBe(null);
  });

  it('maps exifr output from real JPEG files', async () => {
    const e = await exifr.parse(Buffer.from(fixture('IMG_0001.JPG')), {
      tiff: true, exif: true, xmp: true, translateValues: false, reviveValues: false, mergeOutput: true,
    });
    const m = fromExifr(e);
    expect(m.ev).toBeCloseTo(-2);
    expect(m.fNumber).toBe(8);
    expect(m.focalLength).toBe(24);
    expect(m.orientation).toBe(1);
    expect(m.model).toBe('Model X');
    expect(m.time).toBe(parseExifDate('2026:12:01 10:00:00', '10'));
  });

  it('reads an in-camera rating', async () => {
    const e = await exifr.parse(Buffer.from(fixture('IMG_0002.JPG')), {
      tiff: true, exif: true, xmp: true, translateValues: false, reviveValues: false, mergeOutput: true,
    });
    expect(fromExifr(e).tags.rating).toBe(3);
  });
});

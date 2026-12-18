import { describe, expect, it } from 'vitest';
import exifr from 'exifr';
import {
  buildSidecar, embedXmpInJpeg, extractJpegXmp, mergeXmp, normalizeLabel, readXmpTags,
} from '../src/lib/xmp';
import { fixture } from './helpers';

const LIGHTROOM_SIDECAR = `<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Adobe XMP Core 7.0-c000 1.000000, 0000/00/00-00:00:00        ">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:xmp="http://ns.adobe.com/xap/1.0/"
    xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
    xmlns:dc="http://purl.org/dc/elements/1.1/"
   xmp:Rating="1"
   xmp:Label="Blue"
   crs:Exposure2012="+0.35"
   crs:WhiteBalance="As Shot">
   <dc:subject>
    <rdf:Bag>
     <rdf:li>kitchen</rdf:li>
    </rdf:Bag>
   </dc:subject>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
`;

describe('sidecars', () => {
  it('builds a sidecar Lightroom reads', () => {
    const x = buildSidecar({ rating: 4, label: 'Red' });
    expect(x).toContain('xmlns:xmp="http://ns.adobe.com/xap/1.0/"');
    expect(x).toContain('xmp:Rating="4"');
    expect(x).toContain('xmp:Label="Red"');
    expect(readXmpTags(x)).toEqual({ rating: 4, label: 'Red' });
  });

  it('leaves out the label when there is none', () => {
    const x = buildSidecar({ rating: 0, label: null });
    expect(x).not.toContain('Label');
    expect(readXmpTags(x)).toEqual({ rating: 0 });
  });

  it('merges into an existing sidecar and keeps develop settings and keywords', () => {
    const x = mergeXmp(LIGHTROOM_SIDECAR, { rating: 5, label: 'Green' });
    expect(readXmpTags(x)).toEqual({ rating: 5, label: 'Green' });
    expect(x).toContain('crs:Exposure2012="+0.35"');
    expect(x).toContain('<rdf:li>kitchen</rdf:li>');
    expect(x.match(/xmp:Rating/g)!.length).toBe(1);
    expect(x.match(/xmp:Label/g)!.length).toBe(1);
  });

  it('removes the label', () => {
    const x = mergeXmp(LIGHTROOM_SIDECAR, { rating: 2, label: null });
    expect(x).not.toContain('Label');
    expect(readXmpTags(x).rating).toBe(2);
  });

  it('handles element-form properties and other prefixes', () => {
    const src = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
      <rdf:Description rdf:about="" xmlns:xap="http://ns.adobe.com/xap/1.0/"><xap:Rating>3</xap:Rating><xap:Label>Yellow</xap:Label></rdf:Description>
    </rdf:RDF></x:xmpmeta>`;
    expect(readXmpTags(src)).toEqual({ rating: 3, label: 'Yellow' });
    const x = mergeXmp(src, { rating: 1, label: 'Purple' });
    expect(readXmpTags(x)).toEqual({ rating: 1, label: 'Purple' });
    expect(x).not.toContain('<xap:Rating>');
  });

  it('adds the xmp namespace when an existing sidecar lacks it', () => {
    const src = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"/></rdf:RDF></x:xmpmeta>`;
    const x = mergeXmp(src, { rating: 2, label: 'Blue' });
    expect(x).toContain('xmlns:xmp="http://ns.adobe.com/xap/1.0/"');
    expect(readXmpTags(x)).toEqual({ rating: 2, label: 'Blue' });
  });

  it('is well-formed XML with the right namespaces', async () => {
    const { JSDOM } = await import('jsdom');
    const parser = new new JSDOM().window.DOMParser();
    for (const x of [buildSidecar({ rating: 4, label: 'Purple' }), mergeXmp(LIGHTROOM_SIDECAR, { rating: 4, label: 'Purple' })]) {
      const doc = parser.parseFromString(x, 'application/xml');
      expect(doc.getElementsByTagName('parsererror').length).toBe(0);
      const d = doc.getElementsByTagNameNS('http://www.w3.org/1999/02/22-rdf-syntax-ns#', 'Description')[0];
      expect(d.getAttributeNS('http://ns.adobe.com/xap/1.0/', 'Rating')).toBe('4');
      expect(d.getAttributeNS('http://ns.adobe.com/xap/1.0/', 'Label')).toBe('Purple');
    }
  });

  it('normalises label names', () => {
    expect(normalizeLabel('red')).toBe('Red');
    expect(normalizeLabel('Select')).toBe(null);
  });
});

describe('XMP inside JPEG', () => {
  it('writes rating and label without touching the image data', async () => {
    const jpeg = fixture('IMG_0001.JPG');
    const out = embedXmpInJpeg(jpeg, { rating: 3, label: 'Red' });
    expect(readXmpTags(extractJpegXmp(out))).toEqual({ rating: 3, label: 'Red' });

    // Everything after the inserted segment is identical to the original.
    const seglen = out.length - jpeg.length;
    const sos = (b: Uint8Array) => {
      for (let i = 2; i < b.length - 1; i++) if (b[i] === 0xff && b[i + 1] === 0xda) return i;
      return -1;
    };
    expect(Buffer.from(out.subarray(sos(out))).equals(Buffer.from(jpeg.subarray(sos(jpeg))))).toBe(true);
    expect(sos(out) - sos(jpeg)).toBe(seglen);

    // EXIF is still readable and exifr sees the new rating.
    const e = await exifr.parse(Buffer.from(out), { xmp: true, exif: true, reviveValues: false });
    expect(e.Rating).toBe(3);
    expect(e.Label).toBe('Red');
    expect(e.DateTimeOriginal).toBe('2026:12:01 10:00:00');
  });

  it('replaces the existing packet when written again', () => {
    const once = embedXmpInJpeg(fixture('IMG_0002.JPG'), { rating: 3, label: 'Red' });
    const twice = embedXmpInJpeg(once, { rating: 5, label: null });
    expect(readXmpTags(extractJpegXmp(twice))).toEqual({ rating: 5 });
    expect(twice.length).toBe(once.length - ('\n    xmp:Label="Red"'.length));
    const text = Buffer.from(twice).toString('latin1');
    expect(text.split('http://ns.adobe.com/xap/1.0/\0').length - 1).toBe(1);
  });

  it('refuses files that are not JPEGs', () => {
    expect(() => embedXmpInJpeg(new Uint8Array([1, 2, 3, 4]), { rating: 1, label: null })).toThrow();
  });
});

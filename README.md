# ClientView

Browse photos straight from a camera card, the way Adobe Bridge does: nothing is imported or
copied. Exposure brackets are stacked with the 0 EV frame on top, images can be shown full
screen to a client, and star ratings and colour labels are saved where Lightroom reads them
on import.

It is a web app (PWA), so it can be installed to the home screen or dock and works offline.

## Using it

1. Put the card in a card reader (or connect the camera in mass-storage / card-reader mode).
2. Click **Open card or folder** and pick the card (or its `DCIM` folder).
3. Rate and label, then show the client with **Present** or **Client window**.

| Action | How |
| --- | --- |
| Select | click · <kbd>Ctrl/⌘</kbd>-click adds/removes · <kbd>Shift</kbd>-click range · **Select all** / <kbd>Ctrl/⌘</kbd>+<kbd>A</kbd> · <kbd>Enter</kbd>/<kbd>Space</kbd> · <kbd>Esc</kbd> clears |
| Stars | <kbd>1</kbd>–<kbd>5</kbd>, <kbd>0</kbd> clears, or click the stars |
| Colour labels | <kbd>6</kbd> red · <kbd>7</kbd> yellow · <kbd>8</kbd> green · <kbd>9</kbd> blue (same keys as Lightroom), purple by button; pressing the same colour again removes it |
| Large view | double-click, the ⤢ button or <kbd>L</kbd>; <kbd>←</kbd> <kbd>→</kbd> next image, <kbd>↑</kbd> <kbd>↓</kbd> step through the bracket frames (swipe on touch screens) |
| Present to the client | **Present** or <kbd>F</kbd>: full screen with only the photo |
| Second screen | **Client window** opens a window to drag onto the TV/monitor; it follows whatever image you are on |
| Filter | show only ★★★ and up, a given label, etc. (e.g. to review the client's picks) |

Tags apply to every frame in a stack, so in Lightroom the whole bracket carries the rating and
is ready for *Photo Merge → HDR*.

## How tags reach Lightroom

* **RAW files** (and RAW+JPEG pairs): a `<name>.xmp` sidecar is written next to the RAW with
  `xmp:Rating` and `xmp:Label`. An existing sidecar is updated in place: other contents are kept.
  RAW files themselves are never changed. Lightroom reads the sidecar on import.
* **JPEG-only shots**: Lightroom ignores sidecars for JPEGs, so the rating and label are written
  into the JPEG's own XMP block. Only that block is changed; the image data is copied byte for
  byte. This can be turned off in ⚙ Settings.
* Label names are Lightroom's default set: Red, Yellow, Green, Blue, Purple. If you use a
  custom label set in Lightroom, colours from ClientView show as white ("custom") labels.
* Ratings already set in camera are shown when the card is opened.

## Browser support

| Browser | Browse | Write tags to card |
| --- | --- | --- |
| Chrome, Edge, Opera (Mac, Windows, Linux, ChromeOS) | ✓ | ✓ |
| Chrome on Android | ✓ | ✓ |
| Safari (Mac, iPad, iPhone), Firefox | ✓ via *Choose photos* / *Open folder* | ✗ — tags are kept on the device; **Export XMP** downloads the sidecars as a ZIP to copy next to the RAW files |

Safari does not support the File System Access API, so a web page on iPad cannot write to a
card. Writing tags from an iPad would need a native (App Store) wrapper; the app is structured so
that only `src/lib/files.ts` would need a native counterpart.

Cameras connected by USB in PTP/MTP mode do not appear as a folder to browsers. Use a card
reader, or a camera mode that shows up as a drive.

## RAW formats

Previews are the JPEGs that cameras embed in RAW files, so nothing is demosaiced and large RAWs
load quickly. Supported: Canon CR3/CR2, Nikon NEF/NRW, Sony ARW/SR2, Fujifilm RAF, Adobe DNG,
Pentax PEF and other TIFF-based RAWs. Camera data comes from [exifr](https://github.com/MikeKovarik/exifr),
plus a small reader for CR3 (`src/lib/rawpreview.ts`). Olympus ORF and Panasonic RW2 keep their
large preview elsewhere and may show no preview unless shot RAW+JPEG.

## Bracket stacking

Files are sorted by capture time (`DateTimeOriginal` + `SubSecTimeOriginal`). A new stack starts when:

1. more than 2 seconds have passed since the previous frame ended. Capture time is when the
   exposure starts, so the 2 seconds count from the end of the previous exposure
   (`ExposureTime`); from 1 s up, the same time again is allowed for the camera's long-exposure
   noise reduction. A 4 s frame therefore allows up to 2 + 4 + 4 = 10 s before the next frame;
2. the focal length, aperture or orientation changes;
3. the EV value (`ExposureCompensation`) repeats within the stack;
4. the camera's bracket frame number does not increase, where it is present (not read from
   maker notes yet).

**Stacks** setting: *Automatic* uses the most common stack size in the shoot (5 if there is
none), or fixed 3/5/7 frames, or *No grouping*. A stack of another size is flagged, with
**Keep as N** or **Split into N singles**. Each stack shows the 0 EV frame (else the middle
exposure), an exposure strip with a bar per frame, and its number and camera data.

The rules live in `src/lib/stacking.ts` and are covered by `tests/stacking.test.ts`.

## Development

```sh
npm install
npm run dev      # http://localhost:5173
npm test         # unit tests (stacking, XMP, RAW parsing)
npm run build    # static site in dist/
```

The build is a static site: host `dist/` on any HTTPS host (GitHub Pages, Netlify, Cloudflare
Pages…). HTTPS is required for installing and for folder access.

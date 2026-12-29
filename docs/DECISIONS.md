# Decisions and limits

## Platform limits

These were investigated and shape the app. Check that they still hold before relying on them for something new.

- **Safari can't write to a card or open a folder on iPhone and iPad.** It lacks the File System Access API.
  There, photos come in through **Choose photos**, tags stay on the device, and **Export XMP** gives a ZIP of
  sidecars to copy next to the RAW files. Matthew was told this and accepted it.
- **iOS copies every picked file in full before the app sees it.** This makes picking many 45 MB RAWs slow, and
  the app can't avoid it. The copies go to temporary storage that iOS clears by itself.
- **The Apple file picker can't be changed**, beyond choosing which file types it offers.
- **A camera on USB in PTP/MTP mode is invisible to browsers.** Use a card reader or a mode that shows up as a drive.
- **Lightroom ignores sidecars for JPEGs.** Tags for JPEG-only shots have to go inside the JPEG.

## Technical choices

| Decision | Reason |
| --- | --- |
| Static web app: Vite, TypeScript, plain DOM, PWA | Works on every device without an app store, needs no server, and photos never leave the device |
| Hosted on GitHub Pages, deployed on every push to `main` | HTTPS is needed for folder access and installing. Pages → Source must stay on **GitHub Actions**; "Deploy from a branch" serves unbuilt source and breaks the site |
| RAWs show their embedded JPEG preview | Fast, and nothing has to be demosaiced |
| Use the smallest embedded preview that is big enough (600 px for thumbnails, 1900 px for the large view) | Some cameras embed a full-size JPEG, and decoding 45 MP for every thumbnail was slow and ran iPhones out of memory. Images over 3 MB are decoded one at a time for the same reason |
| RAW + JPEG with the same name is one shot. The JPEG is displayed, and the tags go to the RAW's sidecar | Fastest to read, and right for Lightroom |
| Existing sidecars are merged, not replaced | Keeps edits made elsewhere |
| Tags are embedded in JPEG-only shots by default, with a setting to turn it off | See the Lightroom limit above. Image data is copied byte for byte |
| Labels are Red, Yellow, Green, Blue, Purple | Lightroom's default label set. Keys 1–5, 0 and 6–9 also match Lightroom |
| A tag applies to every frame in a stack | The whole bracket is then ready for Photo Merge → HDR |

## Behaviour agreed with Matthew

- **Stacking gap.** Two seconds, counted from when the previous exposure *ends*. From 1 second up, the exposure
  time is allowed once more for the camera's long-exposure noise reduction. After a 4 s frame the next may
  start up to 10 s later (4 + 4 + 2). Long exposures were being split from their stack before this.
- **Jobs.** Matthew finds a job by its time. The card is split at breaks of more than 20 minutes, and From/To
  covers any other range. The 20 minutes was Claude's choice.
- **Select range** on touch screens is tap first, tap last. Dragging across images was left out because it
  clashes with scrolling.
- **Choose photos is the primary button**, at his request, even though photos picked that way are read-only.
- **JPG only / All / RAW only** was his idea, so that Select all on an iPhone skips the RAWs. JPGs are enough: the
  exported sidecars match RAW files with the same name.
- **Last opened folder** reopens the last folder in Chrome or Edge while the card is connected. He asked for
  the label to say so.
- **Not stacked** notes skip pauses over 10 seconds and new brackets starting, so ordinary shots stay quiet.

## Brand

- `docs/brand/pugsley-logo-original.png` is the logo as Matthew supplied it: white on a black band, black text below.
- `public/logo-dark.png` is the version for dark backgrounds that the app uses: a white band with the name cut
  out, and white text below.

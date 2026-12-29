# ClientView: notes for Claude

ClientView is a web app (installable PWA) for a photographer, Matthew (Pugsley Photography). It
browses photos straight from a camera card without importing them, stacks exposure brackets with
the 0 EV frame on top, shows images to a client on a larger screen, and saves stars and colour
labels where Lightroom reads them on import.

- Live app: https://pugman100.github.io/ClientView/
- Repository: `pugman100/ClientView` (**public**, see "Keep private things out" below)

This file and `docs/` were written on 29 December 2026 to hold everything known about the project
up to then, so work can continue without the earlier conversations.

## Read before you work

| File | Read it for |
| --- | --- |
| [README.md](README.md) | How the app is used, how tags reach Lightroom, browser support, stacking rules |
| [docs/SPEC.md](docs/SPEC.md) | Matthew's original brief in full, and what is built, changed or missing |
| [docs/BACKLOG.md](docs/BACKLOG.md) | Open problems, features that are specified but not built, untested areas |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Why things are the way they are, and platform limits already investigated |
| [docs/HISTORY.md](docs/HISTORY.md) | What was asked for and shipped, change by change |
| [docs/NEW-ACCOUNT.md](docs/NEW-ACCOUNT.md) | Steps for Matthew to connect a new Claude account, and what the repository can't carry |

## How Matthew works

- **Always tell him when a change has been merged.** He asked for this as a standing rule.
- **He approves merges himself**, with words like "merge it" or "merge all". Open a pull request, say
  what it does, and wait. Each approval covers the pull requests open or named at that time, not later
  ones. "Merge it when done" covers only the change being discussed.
- Every merge to `main` goes live by itself, so say when the new version is live, and that he may
  need to refresh or tap **Update**.
- He tests on real devices, mainly an **iPhone in Safari**, and reports what he sees, sometimes with a
  screenshot. Check that a change works on an iPhone-size touch screen as well as a desktop.
- He wants plain explanations of what the app does and why, not code details.
- He is a photographer. Brackets, EV, RAW, XMP and Lightroom need no explaining.

## Product rules

- Never import, copy or upload the photos. They are read in place, on the device.
- Never change a RAW file. Tags go in an `.xmp` sidecar.
- Tags must be readable by Lightroom on import (`xmp:Rating`, `xmp:Label`).
- Look: dark grey (`#2b2b2b`), dark mode as standard, sans-serif everywhere, Pugsley logo top left.
- **Choose photos** is the primary (blue, leftmost) button. **Open card or folder** comes second.
- The interface is in English. The tool the brief borrows from has Norwegian wording.

## Code

Vite + TypeScript with plain DOM code, no UI framework. The only runtime dependency is `exifr`.

```sh
npm ci
npm test         # vitest, 46 tests as of 29 December 2026
npm run build    # type check, then static site in dist/
npm run dev      # http://localhost:5173
```

| Path | What it holds |
| --- | --- |
| `src/lib/stacking.ts` | Bracket rules. Pure functions, no DOM |
| `src/lib/files.ts` | Reading and writing the card; pairs RAW + JPG + XMP into one shot |
| `src/lib/metadata.ts` | Camera data for each shot |
| `src/lib/tiff.ts`, `rawpreview.ts` | Finding the embedded JPEG previews in RAW files, and CR3 camera data |
| `src/lib/previews.ts` | Thumbnails and large previews, with memory limits for iPhone |
| `src/lib/xmp.ts`, `tagwriter.ts`, `zip.ts` | XMP sidecars, XMP inside JPEGs, the Export XMP ZIP |
| `src/lib/timerange.ts` | Jobs (breaks over 20 minutes) and the From/To fields |
| `src/lib/db.ts` | IndexedDB: tags, the last folder, choices for irregular stacks |
| `src/ui/app.ts` | The whole main interface |
| `src/ui/client.ts` | The Client window for a second screen |
| `src/update.ts`, `public/sw.js` | "New version available" prompt, offline support |

- Capture times are camera clock times stored as if they were UTC. Format them with `timerange.ts`,
  never with local-time functions.
- The File System Access picker can't be driven by an automated browser. After photos have been loaded
  once, `window.__clientview.openFolder(handle, ask)` opens a directory handle directly.
- `.github/workflows/ci.yml` tests every pull request. `pages.yml` tests, builds and deploys `main`.

## Keep private things out

The repository and the live site are public. Don't commit client photos, screenshots that show real
photos or homes, email addresses, or anything personal. Test images must be generated ones, like
those in `tests/fixtures/`.

## Keep these notes current

When a decision is made, a feature ships or a problem is found, update the matching file in `docs/` in
the same pull request.

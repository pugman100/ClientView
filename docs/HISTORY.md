# History

Everything below happened on 18 December 2026, and all of it is merged and live. Each pull request on GitHub has
a fuller description and its test notes.

| PR | What Matthew asked for or reported | What shipped |
| --- | --- | --- |
| [1](https://github.com/pugman100/ClientView/pull/1) | The original brief | First version: card browsing, stacking, tags for Lightroom, large view, Present, Client window, PWA |
| [2](https://github.com/pugman100/ClientView/pull/2) | "I activated GitHub pages for this. Can you check that it is set up correctly" | It served unbuilt source. Added a build and deploy workflow, and Matthew switched Pages → Source to GitHub Actions |
| [3](https://github.com/pugman100/ClientView/pull/3) | Sans-serif fonts, the logo upper left, dark grey, dark mode as standard | All of it |
| [4](https://github.com/pugman100/ClientView/pull/4) | Choose individual files, "for example file 23 to file 64", by the time they were taken. Say that the reopen button is the last opened folder | Capture time on every image, job buttons, From/To, Show only these, Last opened folder |
| [5](https://github.com/pugman100/ClientView/pull/5) | One frame did not join its stack, probably a long exposure. "2 seconds from when the previous image finished, not started" | The gap counts from the end of the exposure, plus a noise-reduction allowance |
| [6](https://github.com/pugman100/ClientView/pull/6) | Choose photos on the left, blue, as the primary choice | Done |
| [7](https://github.com/pugman100/ClientView/pull/7) | Select from–to on iPhone | Select range, and a phone layout that scrolls as a whole with the tag bar at the bottom |
| [8](https://github.com/pugman100/ClientView/pull/8) | On iPhone "it is all squished together" | His phone had a cached version from before PR 7. Added the "New version available" prompt |
| [9](https://github.com/pugman100/ClientView/pull/9) | 45 MB RAWs open slowly and sometimes fail | Uses the smallest suitable embedded preview, and decodes big images one at a time |
| [10](https://github.com/pugman100/ClientView/pull/10) | "Stacking on iPhone isn't working" | Not solved. Added notes saying why an image was not stacked (see [BACKLOG](BACKLOG.md)) |
| [11](https://github.com/pugman100/ClientView/pull/11) | A filter before picking: JPGs, all, or RAWs | JPG only / All / RAW only |

Nothing changed between then and 29 December 2026, when these notes were added.

## Questions Matthew asked

The answers are worth knowing, because they show what is not obvious in the app.

- **Can Safari on iPhone save tags back to the card?** No. See [DECISIONS](DECISIONS.md).
- **How do I use Export XMP?** Tag as usual, tap Export XMP, unzip, copy the `.xmp` files next to the RAW files with the
  same names, then import into Lightroom.
- **Can it read the JPGs when shooting RAW+JPG?** It already does. On iPhone, pick only the JPGs, so iOS doesn't
  copy the RAWs first.
- **Where do copied RAWs go on the phone, and are they deleted?** Into temporary storage that iOS clears by itself.
  ClientView never saves the images.

## Screenshots

In `docs/screenshots/`, all with generated test images. The app has changed since some were taken:

| File | Shows | Still accurate? |
| --- | --- | --- |
| `clientview-start.png` | Start screen at PR 3 | No: button order, no file type choice |
| `clientview-last-opened.png` | Last opened folder button, PR 4 | No: button order |
| `clientview-choose-photos-primary.png` | Start screen at PR 6 | Mostly: no file type choice |
| `clientview-grid.png` | Grid at PR 3 | No: no capture times or jobs |
| `clientview-jobs-and-times.png` | Grid with jobs and times, PR 4 | Mostly: no Select range, old button order |
| `clientview-iphone-range.png` | iPhone layout, PR 7 | Yes, apart from later Not stacked notes |

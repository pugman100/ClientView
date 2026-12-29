# Backlog

State on 29 December 2026. There were no open pull requests or GitHub issues.

## Open problem

### Stacking on iPhone

On 18 December Matthew reported "Stacking on iPhone isn't working". The cause has **not** been found.

What is known:

- He uses Safari with **Choose photos**. The files were named `DSC_0276` and similar, and the RAWs are about 45 MB.
- A screenshot he sent nine minutes earlier showed "24 files → 8 images (4 bracket stacks, 4 single images)", with
  5-frame stacks. So stacking worked at least partly on the phone. The numbers fit four full brackets and
  four frames left on their own. That is a reading of the screenshot, not something he said.
- That phone was running a cached older version. It may not have had the long-exposure fix (PR 5).
- PR 10 then added a **Not stacked** note on each image, giving the reason. PR 8 added the update prompt.

What to do next: ask Matthew whether it still happens on the current version. If it does, ask for:

1. a screenshot showing the amber **Not stacked** notes;
2. whether he picked the photos through **Files** (the card) or the **Photo Library**. The library may
   strip the camera data that stacking needs.

Such a screenshot may show a client's home, so don't commit it.

## Specified but not built

### Room names

The full behaviour is in [SPEC.md](SPEC.md) under "Naming and tagging stacks". It was left out of the first version
and Matthew has not asked for it since, so check that he wants it here before building it. To settle first:

- **Where the name goes.** In the other tool it follows images to the editor's folders, the delivery order and
  the property page. ClientView has none of those. An XMP field that Lightroom imports, such as a title,
  caption or keyword, is one option.
- **Language.** ClientView is in English and the quick tags are Norwegian.
- **Suggestions.** The brief says how suggested names look and are accepted, not how they are worked out.

### Bracket frame number

`stacking.ts` already applies the rule when `bracketFrame` is set, but `metadata.ts` always sets it to null. The
number is in the camera's maker notes, which differ by brand, so real sample files are needed.

### Writing tags to the card from iPhone or iPad

Safari gives web pages no way to do this. It needs a native wrapper app. The intent was that only
`src/lib/files.ts` would need a native counterpart. Matthew's brief mentions an installable app as a
future possibility. Until then, tags leave the device through **Export XMP**.

## Not tested yet

- Real RAW files from a camera, in an automated or supervised test. Tests use generated files. Matthew has
  opened his own RAWs on his phone.
- An actual Lightroom import, of sidecars and of tags written inside JPEGs. **This is the most valuable check to
  do next**, because the tags are the point of the app.
- Whether **JPG only** greys out RAWs in the iPhone file picker as intended. It has not been confirmed on a phone.
- The live site was never opened by Claude, because the cloud environment could not reach `github.io`.
  Matthew's reports are the evidence that it works.

## Seen in the code, not reported by Matthew

Found by reading the code while writing these notes. None has been reproduced.

- **Older tags can win over newer ones.** When photos load, tags saved in the browser are used before the `.xmp`
  sidecar, even if they were already written to the card. If a rating is later changed in Lightroom or on
  another computer, ClientView would keep showing its own older one. See `loadFiles` in `src/ui/app.ts`.
- **RAW and JPG picks don't share tags.** Saved tags are keyed by card name, file and file size, so tags set
  after picking only JPGs don't appear when the same shots are opened as RAW.
- **Olympus ORF and Panasonic RW2** may show no preview unless shot as RAW+JPEG.

## Housekeeping

- The branches of merged pull requests 1–11 are still on GitHub and can be deleted when Matthew agrees.

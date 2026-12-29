# Specification

Part 1 compares the brief with the app. Part 2 is the brief itself, in Matthew's words.

## 1. Status against the brief (29 December 2026)

| Asked for | Status |
| --- | --- |
| Web app, possibly an installable app later | Built as a PWA. A native app is not started |
| View photos on a connected camera or card, no import | Built. A camera on USB must appear as a drive (see [DECISIONS](DECISIONS.md)) |
| Show files to the customer on a larger screen | Built: large view, **Present**, and **Client window** for a second screen |
| Brackets shown as a stack, 0 EV on top | Built. A report of stacking problems on iPhone is open (see [BACKLOG](BACKLOG.md)) |
| Stars 1–5 and colour labels, readable in Lightroom | Built. Not yet confirmed with a real Lightroom import |
| Stacking rule 1: 2 seconds between frames | Built, then **changed with Matthew's agreement**: counted from the end of the previous exposure, plus an allowance for noise reduction |
| Rule 2: focal length, aperture, orientation | Built |
| Rule 3: EV repeats | Built |
| Rule 4: bracket frame number | The rule is in the code, but the number is **not read** from the files, so it never applies |
| Stack size: automatic, 3, 5, 7, no grouping | Built |
| Irregular stacks: keep as N, or split into singles | Built. The choice is remembered per card name |
| 0 EV thumbnail and badge, exposure strip, number, camera data | Built |
| Summary line and note | Built, in English |
| Click, ⌘/Ctrl-click, Shift-click, select all, Enter/Space, clear | Built, plus **Select range** for touch screens |
| Room names, quick tags, custom name, suggestions | **Not built** (see [BACKLOG](BACKLOG.md)) |
| Drone, Plantegning and Video categories that are not stacked | **Not built.** They belong to the other tool, and ClientView has no categories. Video files are ignored |

Added later at Matthew's request, and not in the brief: capture time on every image, job buttons, From/To
times, **Show only these**, **Last opened folder**, the **JPG only / All / RAW only** choice, **Not stacked** notes, the
update prompt, and the logo and dark grey look. [HISTORY](HISTORY.md) has the details.

## 2. The original brief

The stacking and naming sections describe another tool Matthew built, for real-estate photo delivery.
They were given as the logic to follow. The Norwegian texts are that tool's own wording.

> Make a web-app, that in the future might be an installable app.
> The purpose of this app is to view photographs on a connected camera or memory card, stack multiple
> exposure brackets, display the 0-exposure, and allow tagging (stars 1-5 and/or colors).
> the images do not import to the phone/ipad, they are only browsed on the card/camera, in the same way
> Adobe Bridge does. Does not require import.
> The tags added to an image should be readable when later importing into Adobe Lightroom.
>
> The goal is to be able to:
>
> 1. View the files
> 2. Show the files to my customer on a larger screen than the camera
> 3. View the multi-exposure brackets as a stack, with the normal exposure visible "on top"
> 4. Tag and label images to indicate selection, and save time later when they are imported into Lightroom
>
> On another tool I have built in Claude, here is the logic for detection of image stacks, etc.
>
> ### Camera data read from each file
>
> The browser reads these EXIF fields before upload; stacking uses them.
>
> | Field | Used for |
> | --- | --- |
> | DateTimeOriginal + SubSecTimeOriginal | time between frames (the 2-second rule) |
> | ExposureCompensation | the EV of each frame, the 0 EV thumbnail and the exposure strip |
> | FocalLength | a change starts a new stack |
> | FNumber (aperture) | a change starts a new stack |
> | Orientation | a change starts a new stack |
> | Bracket frame number | confirms the sequence where the camera writes it (not read yet: see Not built yet) |
>
> ### Bracket stacking
>
> Photos (Bilder) are grouped automatically into bracket stacks, usually 5 frames from −2 to +2 EV; each
> stack becomes one delivered image. Drone, Plantegning and Video are not stacked.
>
> Grouping rule. Frames are sorted by capture time. A new stack starts when any of these is true:
>
> 1. more than 2 seconds have passed since the previous frame;
> 2. the focal length, aperture or orientation changes;
> 3. the EV value repeats within the current stack (the exposure sequence has restarted);
> 4. the camera's bracket frame number does not increase, where it is present.
>
> Stack size setting (dropdown above the stacks):
>
> | Option | Behaviour |
> | --- | --- |
> | Automatisk (default) | uses the most common stack size in the shoot (more than one frame); 5 if there is none |
> | 3 bilder / 5 bilder / 7 bilder | expects that size |
> | Ingen gruppering | every file is its own image; the summary says "126 filer · ingen gruppering — hver fil blir et eget bilde" |
>
> Irregular stacks. A stack of another size than expected (not a single frame) is flagged, e.g. 4 frames
> when 5 are expected. The photographer chooses "Behold som 4" (keep as one image) or "Del opp i 4
> enkeltbilder" (split into single images).
>
> What each stack shows:
>
> - a thumbnail from the 0 EV frame (else the middle frame), marked "0 EV";
> - an exposure strip with one bar per frame, brighter for higher EV, the 0 EV bar highlighted;
> - its number, name and camera data (e.g. EV range "−2 … +2").
>
> Summary line above the stacks, e.g. "126 filer → 27 bilder å levere (25 bracket-grupper, 2
> enkeltbilder)", with the note "Gruppert automatisk etter opptakstid, eksponering og kamerainnstillinger."
>
> ### Naming and tagging stacks
>
> Each stack gets a room name; the name follows the images to the editor's folders, the delivery order and
> the captions on the property page.
>
> Selecting: click selects one stack; ⌘/Ctrl-click adds or removes one; Shift-click selects everything
> between two stacks; "Velg alle" selects all. Enter or Space selects from the keyboard. "Fjern valg" clears.
>
> Naming the selection (a bar appears, "3 grupper valgt"):
>
> - quick tags: Utvendig, Inngang, Gang, Stue, Kjøkken, Spiseplass, Soverom, Bad, Vaskerom, Hage, Detalj;
> - a custom name in "Eget navn, f.eks. Peisestue" + "Bruk navn";
> - several stacks can share a name (e.g. three Soverom).
>
> Suggestions: a suggested name shows with the tag FORSLAG until accepted with "Godta forslag" (selected
> stacks) or "Godta alle forslag". A stack with no name and no suggestion shows "\<filnavn\> (uten navn)".
> Naming is optional; unnamed stacks can still go to the editor.
>
> Naming is hidden when the setting is "Ingen gruppering".

The "Not built yet" section that the brief refers to is part of the other tool's own documentation. It was
never supplied here. Headings and tables were added to the brief for readability; the wording is unchanged.

# 0.4.2: a library that stays, faster sorting, a better crop and export options

The user asked for these four, built "with detail and speed in mind. This app
should be able to comfortably run on most devices". 0.5.0 stays free for a
bigger release.

## Where the time goes today

On a 2.1 GHz processor, with 24 MP photos:

| Step | Today |
|---|---|
| Developing a RAW photo for the screen, every time it is opened | 0.6 s |
| Developing it at full size for an export | 1.6 s, 730 MB of memory |
| The rest of that export, in the window's code on one core | 1.5 s and more |

A library that stays also grows. Lists have to stay quick with thousands of
photos in them.

## Approaches

1. **Keep photos as files the window holds, and copy them somewhere.** No
   change to the import, but it doubles the disk space of every shoot.
2. **Remember where photos are, and let the native side read them.** Chosen.
   Files no longer pass through the window, and export options such as camera
   details belong on that side anyway.
3. **Draw exports on the graphics chip.** Fast, but chips differ in the largest
   picture they take and in how they round. Exports have to be the same
   everywhere.

## The library

- The native side keeps a list of photos: where each is, its size, its camera,
  how it was developed. It is written to a file a second after a change, by
  writing a new file and swapping it in, so a crash can't leave half of one.
- The window only ever names a photo by its key. It can't ask for any other
  file on the computer. Photos get on the list through the system's own file
  window or by being dropped on Sharply, folders included.
- A key is a file's name, size and modified time, as before, so ratings and
  edits from earlier versions carry over. The time is in whole seconds, which
  is what Ubuntu's browser engine gave. Windows gave thousandths, so those keys
  are rounded once.
- Thumbnails are kept as files. The last developed previews are too, up to
  1 GB, so that opening a photo again takes a fraction of a second.
- Importing a moved photo again from its new place repairs it. Nothing else is
  lost: marks and edits belong to the key.
- Photos can be removed from the library. That never deletes a file, and what
  was done to them comes back if they are imported again.

## Sorting

Arrow keys go to the photo beside, above or below. With Shift they extend the
selection. 0 to 5 rate. When a rated photo leaves the list, the next one is
selected, not the first. Keys in a text box, a menu or on a slider keep their
usual meaning, except that a slider has no use for digits.

## Crop

- A crop has a shape (original, 1:1, 4:5, 16:9 or free), a middle, and a size
  relative to the largest crop of that shape. That still makes sense when it is
  pasted onto a photo with other proportions.
- Straightening turns the photo up to 45 degrees either way under an upright
  box. The box shrinks as needed so that no corner is ever empty, and grows
  back, because what was chosen is kept.
- While cropping, the whole photo is shown and turned by the page itself, so
  nothing has to be drawn again.
- Pasting: the crop goes with Crop, the angle with Rotation.

## Export

- Size (full, or a longest side), quality, watermark (text or a logo, with a
  corner, a size and an opacity), camera details, location, copyright, folder.
  They are remembered. Enter exports.
- Location is off by default. Photos on a website would otherwise tell where a
  client lives.
- Photos with a colour profile other than sRGB are converted, as the browser
  did.
- Existing files are still never replaced.

## Speed and memory

- Full-size developing works in strips.
- Exports use every core but one.
- Lists only contain the photos that are in sight.
- Two photos are imported at a time on computers with at least 4 cores.

## What has to hold

- The three ways of drawing a photo (window, graphics chip, native) are held
  together by tests.
- Full-size developing in strips gives the pixels it gave before: a few colour
  values in a million may be one step out of 255 off.
- Edits, ratings and collections of 0.4.0 and 0.4.1 are intact.

## Not in this version

Thumbnails that show edits, masks, finding moved files by itself, reading the
JPEG formats browsers can't, and more than 5 MB of ratings and edits, which is
about nine thousand edited photos.

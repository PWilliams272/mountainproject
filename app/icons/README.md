# Climbing app icons

Finished icon artwork for the outdoor climbing app (map, routes, grades, gear). Look at `preview.png` in each folder first.

## Rules for the coding agent

1. Use these files as they are. Do not redraw, simplify, trace or "improve" the artwork, and do not generate replacement icons.
2. Install one icon only. If Peter has not said which, ask him.
3. Pick the folder that matches the project: `android/` for a native app, `web/` for a website or installable web app.
4. After installing, render the result at 48 px and 512 px, look at both, and compare them with `preview.png`.
5. If a new size is needed, export it from `icon.svg` or `icon-square.svg`.

## The options

"Canvas label" is the name on the design canvas linked at the end.

| Folder | Canvas label | Artwork |
|---|---|---|
| `tower-two-routes` | Tower C | Dark rock tower, two routes with small X bolts and anchor rings |
| `tower-two-routes-light` | Tower D | Same, light rock with dark routes |
| `tower-two-lines` | Tower A | Dark rock tower, two plain route lines with anchor rings |
| `tower-two-lines-light` | Tower B | Same, light rock with dark routes |
| `boulder-two-lines` | Rock and route 6 | Wider dark rock, two plain route lines with anchor rings |
| `boulder-two-lines-light` | Rock and route 7 | Same, light rock with dark routes |
| `quickdraw` | Quickdraw | Quickdraw, both gates closed |
| `quickdraw-open-gate` | Quickdraw, open gate | Quickdraw, top gate open |
| `quickdraw-rope` | Quickdraw with rope | Closed quickdraw with a rope through the lower carabiner |
| `quickdraw-rope-open-gate` | Quickdraw with rope, open gate | Same, with the top gate open |

## Colors

| Use | Hex |
|---|---|
| Artwork, dark green | `#1B4D2E` |
| Background, light green | `#C3E6C5` |
| Shaded side, dark rock icons | `#477555` (dark green at 74% over the background) |
| Rock face, light rock icons | `#87AF8F` (dark green at 36%) |
| Shaded side, light rock icons | `#628D6D` (dark green at 58%) |

## Android

Copy the contents of `android/res/` into `app/src/main/res/`, replacing the existing `ic_launcher` files. Remove any old `ic_launcher_foreground` or `ic_launcher_background` files in other formats so that names do not clash. If the project already defines `ic_launcher_background` as a color, keep one definition.

The manifest needs `android:icon="@mipmap/ic_launcher"` and `android:roundIcon="@mipmap/ic_launcher_round"`.

- `ic_launcher_monochrome.xml` is the layer that Android tints for themed icons. Keep the `<monochrome>` entry in the adaptive icon files.
- The rock icons use partial opacity in that layer: 74% for the shaded side of dark rock, 36% and 58% for the two sides of light rock. The light rock icons depend on it most. Check on a real phone with themed icons on that the shades still show; if they flatten into one solid shape, use a dark rock icon.
- All vector files are plain filled paths: no masks, strokes or groups.
- `play-store-512.png` is the store listing icon.

## Web

Copy the images in `web/` to the public root and merge `manifest-icons.json` into the web app manifest. Adjust the paths if the images live elsewhere. Then add to the page head:

```html
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon-32.png" sizes="32x32">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/manifest.webmanifest">
```

The `maskable` images have extra space around the artwork on purpose. Do not crop it.

## Inside the app

Use `icon-mono.svg` where the mark sits in the interface, such as a header. For buttons and other small interface icons, use one existing icon set throughout instead of drawing new ones.

## Design source

https://claude.ai/artifact/9ugpjr79TazwiZY99T8kGX has every concept, including rejected ones. The canvas drawings use masks and strokes that Android vector files do not support, so use the files here for the app.

# DASZFRAME

Cut video on a multi-track timeline, turn a portrait into a fragmented collage, or grade photos like film.
Everything runs in your browser: **your files never leave your device.**

**Use it online:** https://magwima.github.io/daszframe/

By Michael Kahuhu.

---

## What it does

### Video
The opening screen. Photo is at `#photo` and Spotlight at `#spotlight`.

- **Timeline** — a main track, overlay tracks and audio tracks. Drag a clip above the top track or
  below the bottom one to make a new track. Film strips and waveforms show what is in each clip.
- **Editing** — split, trim by the edges, reorder, duplicate, copy and paste, delete, undo and redo.
  **Magnet** keeps the main track free of gaps; **Snap** lines clips up with each other and the playhead.
- **Text** — nine styles, eleven fonts, colours, outline, box and shadow. Drag, resize and turn it on the picture.
- **Automatic captions** — turns speech into timed captions in 26 languages, on your own device. The speech
  model (44 or 80 MB) downloads from Hugging Face once and is then kept by the browser. Always read the result
  through: names and noisy sound can come out wrong.
- **Caption styles** — highlight, box, enlarge or reveal each word as it is spoken. You can also type or paste
  the words and tap along to time them, or open and save `.srt` files.
- **Overlays** — move, resize, turn, mirror and fade any clip, with keyframes and one-click camera moves.
  Text, stickers and overlays can stick to a face or any object you point at.
- **Looks and effects** — the film looks from Photo, ten adjustments and fifteen effects, from grain and glow to
  old film, comic dots and kaleidoscope.
- **Colour tools** — curve, colour wheels, a mixer for single colours, and `.cube` colour files (LUTs).
- **Stickers and styles** — drawn stickers in any colour, emoji, and six one-click styles that restyle a whole
  video: colour, cuts, movement, title and captions.
- **Transitions and animations** — thirteen transitions between clips, plus in and out animations.
- **People** — remove or blur the background, green screen, blur or brighten faces, or keep a face in the middle.
  Face tracking can miss faces that are turned away, so check before sharing.
- **Objects** — draw a box around something and it is followed through the clip: blur it, keep it in the middle,
  or stick text to it. Tracking can slip when something passes in front, so watch it through.
- **Steady** — smooths shaky video and evens out flickering light.
- **Clean sound** — removes background noise, evens out loudness and changes voices (deeper, robot, telephone and
  more). It makes a copy, so the original is untouched. Files up to 20 minutes.
- **Sound** — volume up to 200%, fades, separate audio, voice recording, and beat finding with cuts to the beat.
- **Speed** — 0.25× to 4× without changing pitch, speed changes inside a clip, reverse (up to 5 minutes)
  and freeze frames.
- **Photo link** — send any frame to Photo, and any finished picture back with **Use in video**.
- **Preview** — real-time playback of every track, in 16:9, 9:16, 1:1, 4:5 or the shape of your first clip.
- **Projects** — keep several videos in this browser. They save by themselves. Save one as a `.daszvideo` file,
  with all its media inside, to carry on with it on another computer.
- **Export** — MP4 at 720p, 1080p or the original size, 30 or 60 frames a second, with no watermark.
  Every frame is read from your original files, so a slow computer never drops frames. Needs a recent
  Chrome or Edge; there the file is saved straight to disk, so long videos don't fill up memory.

| Key | Action | Key | Action |
|-----|--------|-----|--------|
| Space | Play or pause | S | Split at the playhead |
| ← → | One frame (Shift: one second) | Q / W | Trim left / right to the playhead |
| Home / End | Start / end | Del | Delete (Shift: also close the gap) |
| + / − | Zoom (or Ctrl + wheel) | N | Snap on or off |
| Ctrl+Z / Y | Undo / redo | Ctrl+C / X / V / D | Copy / cut / paste / duplicate |

### Photo
- **Face collages** — DASZFRAME finds the face in your photo and cuts it into 13 fragments
  (eyes, nose, mouth, cheeks, forehead, chin, halves and strips) that follow the real features.
  If no face is found, it falls back to standard portrait crops and tells you.
- **7 layouts** — DASZ (signature), Mosaic, Editorial, Cubist, Symmetry, Gallery, Experimental.
  Drag fragments to rearrange them; rotate, flip, round corners, change order, duplicate or delete.
- **Layers** — stack photo, collage and solid-colour layers, each with its own grade, opacity and blend mode.
- **Canvas that fits your photo** — the first photo sets the canvas to its own shape, so nothing is
  cropped. Later photos fit inside whole (switch any photo between **Fit** and **Fill**), and
  **Match Canvas to Photo** reshapes the canvas at any time.
- **Film looks** — Cinematic, Vintage, B&W, Noir, Bleach Bypass, Teal & Orange, Editorial, Kodak,
  Fuji, Documentary, and a real dot-screen Halftone, each with adjustable strength.
- **Portrait retouch** — Face Light, Eye Enhancer, Skin Smoothing and Teeth Whitening, guided by
  the detected face so only skin, eyes and teeth are touched. On a collage, every fragment updates.
- **Background tools** — DASZFRAME separates the people from the background (on your device) and
  lets you blur, darken, desaturate or recolour only the background, replace it with a colour or
  another image, or remove it for a transparent PNG cut-out. Looks, Grade and FX can be applied to
  the whole photo, the subject only or the background only. Edge softness and shift controls,
  plus a mask view, help with tricky edges.
- **Colour grading** — exposure, contrast, highlights, shadows, whites, blacks, saturation,
  vibrance, temperature, tint, lift / gamma / gain, a draggable **Tone Curve**, and a
  **Color Mixer** (hue, saturation and luminance for 8 colour ranges).
- **Before / after and histogram** — hold the `\` key (or the ◐ Before button) to see the original;
  a live histogram shows when highlights or shadows are clipping.
- **Optical FX** — vignette, film grain, chromatic aberration, blur, glow, clarity, sharpness.
- **LUTs** — import any 3D `.cube` LUT.
- **Export** — PNG or JPG at **Original size** (your photo's own pixels) or 1×, 2× and 4×. Exports render from the full-resolution
  source, and the preview uses the same renderer, so what you see is what you get.
- **Projects** — save and reopen `.daszframe` files. Your work also autosaves in the browser,
  and DASZFRAME offers to restore it next time you open it.
- **Undo / redo** — Ctrl+Z / Ctrl+Y (⌘ on Mac). Del removes the selected fragment.

### Spotlight
Drag over any area of an image to create a CCTV-style detail badge with a connector line.
Badges can be moved, resized and labelled, then exported as PNG.

---

## Repository layout

| Path | What it is |
|------|------------|
| `docs/` | The app. GitHub Pages serves this folder as the website. |
| `docs/app.js` | User interface (React, no build step). |
| `docs/js/timeline.js` | Video timeline rules (cut, trim, move, snap), with no interface code. |
| `docs/js/compose.js` | Draws one moment of the video: text, looks, effects, animations, transitions. Shared by preview and export. |
| `docs/js/tools.js` | Face tracking, beat finding, caption files, voice recording. |
| `docs/js/motion.js` | Steadying, flicker, object tracking and reverse. |
| `docs/js/sound.js`, `sound-worker.js` | Noise removal, loudness and voice changes, run in the background. |
| `docs/js/kit.js` | Stickers and one-click styles. |
| `docs/js/parts.js` | Panel building blocks, colour tools, stickers, styles and the projects window. |
| `docs/js/caption-worker.js` | Runs the speech model in the background. |
| `docs/js/panels.js` | Video side panels: text, captions, clip settings. |
| `docs/js/media.js` | Video import, film strips, waveforms, storage and playback. |
| `docs/js/export.js` | Video export: frame reading, sound mixing and MP4 encoding. |
| `docs/js/video.js` | Video editor screen. |
| `docs/js/engine.js` | Renderer shared by the live preview and export. |
| `docs/js/faces.js` | In-browser face detection and fragment regions. |
| `docs/js/portrait.js` | Face-guided retouch (light, eyes, skin, teeth). |
| `docs/js/seg.js` | Subject / background separation with edge refinement. |
| `docs/js/background.js` | Background blur, adjustments, replacement and removal. |
| `docs/js/store.js` | Project files and autosave (IndexedDB). |
| `docs/vendor/transformers/` | [Transformers.js](https://github.com/huggingface/transformers.js) 4.3.2 (Apache-2.0) and the ONNX Runtime Web engine (MIT), ~27 MB, loaded only for automatic captions. |
| `docs/vendor/mediabunny/` | [Mediabunny](https://github.com/Vanilagy/mediabunny) 1.66.8 (MPL-2.0, unmodified), ~770 KB, loaded only when exporting. |
| `docs/vendor/selfie/` | [MediaPipe Selfie Segmentation](https://github.com/google/mediapipe) (Apache-2.0), ~6 MB, loaded only when background tools are used. |
| `docs/vendor/face-api/` | [face-api](https://github.com/vladmandic/face-api) (MIT) and its two models (~2 MB, loaded only when you make a collage). |
| `extension/` | Chrome extension shell (manifest, background script, icons) and its build script. |

## Run it locally

Any static file server works, for example:

```sh
cd docs
python3 -m http.server 8000
# open http://localhost:8000
```

Opening `index.html` directly from disk will not load the face detector, because browsers block
`file://` fetches.

## Publish on GitHub Pages

Repository **Settings → Pages → Build and deployment**: Source **Deploy from a branch**,
Branch **main**, folder **/docs**. The site appears at the address above within a minute or two.

## Chrome extension

The extension is built from the same code as the website:

```sh
sh extension/build.sh
```

Then open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose
`dist/daszframe-extension`. Clicking the toolbar icon opens the studio in a full tab.

## Browser support

Recent Chrome, Edge, Firefox and Safari on desktop. It is designed for a mouse or trackpad on a
large screen; dragging works with touch, but the layout is not yet adapted for phones.

## Licence notes

Bundled third-party code: React (MIT), face-api by Vladimir Mandic (MIT, see
`docs/vendor/face-api/LICENSE`), MediaPipe Selfie Segmentation (Apache-2.0, see
`docs/vendor/selfie/LICENSE`), Mediabunny (MPL-2.0, see `docs/vendor/mediabunny/LICENSE`).

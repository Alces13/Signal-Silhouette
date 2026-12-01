# Signal Silhouette

*media editing software for eponymous aesthetic* — © 2026 M. Alces

Signal Silhouette turns photos, GIFs and videos into the **Signal Silhouette** look from the *Radio World* project:
a white, hard-edged silhouette, 4×4 Bayer-dithered and upscaled with nearest-neighbour pixels.
It runs as a single web page with a Windows 98 style interface, and as a small Windows app (Tauri).

## Use it online

The web version is published with GitHub Pages: **https://alces13.github.io/Signal-Silhouette/**
(rebuilt automatically from `main` by `.github/workflows/pages.yml`).

## Features

- Open an image, GIF or video (or start from the built-in sample)
- **Size / Tone / Color** — canvas size, pixel size, levels, dither pattern (Bayer, Floyd–Steinberg, random), despeckle, colour cards and Palette mode (k-means, kept stable across frames)
- **Sensor** — simulated circuit-bent camera sensor faults
- **Bend** — glitch effects (hue shift, invert, scanlines, tearing, blocks, ghosting, …)
- **Export** — PNG, SVG, GIF, MP4 (WebCodecs H.264), WebM
- Processed desktop background with Bend and Emboss options

## Project layout

```
src/            page markup + the app's JavaScript modules
vendor/         mp4-muxer 5.2.2 (MIT)
assets/         cat.mp4
build.py        assembles everything into dist/index.html
src-tauri/      Windows app wrapper (Tauri 2)
```

## Build

**Web version** — needs Python 3:

```
python3 build.py
```

Open `dist/index.html` from a local web server (for example `python3 -m http.server -d dist`).

**Windows app** — needs Node.js, Rust and the Tauri prerequisites (https://tauri.app/start/prerequisites/):

```
npm install
npm run build:exe
```

To cross-compile from Linux (MinGW): `python3 build.py`, then in `src-tauri/`
`cargo build --release --target x86_64-pc-windows-gnu --features tauri/custom-protocol`.
Ship `signal-silhouette.exe` together with `WebView2Loader.dll` from the same folder.

## Credits

- [mp4-muxer](https://github.com/Vanilagy/mp4-muxer) by Vanilagy — MIT License

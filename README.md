# FastPlanPDF

**60–120 FPS CAD-Speed Engineering PDF Viewer** for massive A0/A1 AutoCAD, Civil, GIS, and technical vector drawings (`50,000–200,000+` lines, solid fills, and text labels), built with **Tauri v2** (Rust + HTML5 Canvas 2D) and an offline **Vector Spatial Index + HD Raster (`pdf.js`)** hybrid engine.

---

## Key Features

- **Ultra-Fast CAD Vector Engine (60–120 FPS):**
  - Custom zero-dependency PDF 1.4–1.7 binary parser (`Flate`, `CMap ToUnicode`, `OCG` layers, `/VP /Measure` viewports, `XRef`/`ObjStm`).
  - O(1) Uniform Spatial Grids (`lineGrid`, `fillGrid`, `textGrid`) + full-sheet offscreen backing cache for silky zoomed-out panning and razor-sharp zooming up to **12,000%**.
  - True solid fills (`f`, `F`, `f*`, `B`, `B*`, `b`, `b*`) with per-op winding fidelity, crisp `0 w` PDF hairlines, exact un-clamped CAD font sizing, `Tz` horizontal scaling, and `/BaseFont` weight/family rendering.
  - Exact `/Rotate` (`0° / 90° / 180° / 270°`) upright coordinate and text-angle baking.
- **Hybrid Offline HD Raster Mode (`pdf.js`):**
  - Seamlessly switches to bundled offline `pdf.js` for scanned or image-heavy PDFs (or on-demand via 1-click **⚡ Vector / 🖼️ Raster** toggle) with progressive HD viewport zoom patches.
- **White Paper & Dark CAD Sheet (`🌙`):**
  - 1-click switch between crisp white paper and eye-friendly Dark CAD mode — works in **both Vector and Raster** modes while preserving engineering line/layer colors.
- **Engineering Navigation & Inspection Tools:**
  - Multi-tab PDF workspace with Drag & Drop and Windows *Open With* CLI support.
  - Inline **Ctrl+F Search** with ranked results, auto-zoom pinpoint, and pulsing highlight ring.
  - Interactive **🗺️ Overview Minimap** (click/drag viewport teleport).
  - **📑 AutoCAD OCG Layers** toggle & search (with automatic Virtual Color Layers fallback on layerless CAD PDFs).
  - **📏 2-Point Distance Measure** with automatic PDF `/VP` geospatial scale detection or manual calibration.
  - **Continuous multi-page scrolling** (v1.1.11): pages flow one after another; mouse wheel scrolls multi-page PDFs, Ctrl + wheel zooms (single-page drawings keep wheel = zoom).
  - **Select and copy text** (v1.1.20): the **T** tool (key `T`) selects text letter by letter by dragging, double-click selects a word, `Ctrl+A` the whole page, `Ctrl+C` copies.
  - **Open links** (v1.1.20): click a web link in the PDF to open it in the browser after a confirmation.
  - **Mixed PDFs** (v1.1.20): scanned pages inside a CAD drawing set are shown with the raster engine instead of staying blank.
  - **App updates** (v1.1.11): Settings → Check for Updates downloads the new Setup, checks it (SHA-256, size) and installs it with only a progress bar, then reopens the app; the portable EXE opens the download page.

---

## Android App (v1.1.23)

A clean phone reader that uses the same Vector + HD Raster engines, fully offline.

- **Continuous multi-page scrolling:** all pages flow one after another, like a normal PDF reader, also when zoomed in. Only pages on or near the screen are loaded, so long documents stay light on memory.
- **Long, natural fling:** a strong swipe glides about 20+ pages, repeated swipes add up, and slow swipes stay easy to control. Scrolling stops at the first and last page.
- **Smooth zoom:** pinch-to-zoom and animated double-tap zoom; zooming out stops at about two pages on screen (half of the fitted page for single-page PDFs).
- **Right-edge page scrollbar:** lights up during a fast swipe; drag it to jump anywhere, with a large page number shown at the bottom.
- **Search** in both Vector and Raster PDFs: the match is brought into view at your current zoom (no automatic zoom) and marked with an animated highlight ring.
- **☰ Menu** (on the Recent Files screen and inside the reader): Recent Files, Open New PDF, Check for Updates, Hindi / English language, About.
- **In-app updates:** ☰ → Check for Updates downloads the new APK inside the app with a progress bar, checks it (SHA-256, size, package, version) and opens the Android installer. Android asks once to allow installs from this app (Android 17: choose "Always allow").
- **Ultra-high-res scanned plans (v1.1.23):** streaming tiled JPEG engine opens giant 600 DPI A0 scans (20,000+ px / 500+ MP) in low RAM on both Windows and Android, with crisp 1:1 HD zoom patches.
- Pages stay centred while scrolling (also in PDFs that mix portrait and landscape pages); Back returns straight to the caller app (such as WhatsApp) when opened via *Open With*, or to Recent Files when opened from the launcher.
- **Share app:** the share button (and ☰ → Share App) can also send the app itself as an APK file.
- **Select and copy text:** press and hold on a word to select it, then drag the two handles to select exactly the letters, words or lines you want (also across lines); the selection stays while you zoom or scroll. Copy it, or select the whole page.
- **Open links:** tap a web link in the PDF to open it after a confirmation.
- **Festival icons:** around Holi, Diwali, Eid, Christmas and New Year (the day before and the day itself) the launcher icon changes to a festival version by itself, offline, and goes back afterwards.
- Native *Open With PDF* and *Share*; Android 7.0+ (API 24–36).

---

## Download (Windows x64 & Android)

Grab the latest lightweight binaries from [**GitHub Releases**](https://github.com/Aurobindoji/FastPlanPDF/releases):

- **Android APK (`~1.6 MiB`, Android 7.0+):** `FastPlanPDF-Android-1.1.23.apk`
- **Windows Installer (`~1.5 MiB`):** `FastPlanPDF-Setup-1.1.23.exe`
- **Windows Portable (`~3.1 MiB`):** `FastPlanPDF-Portable-1.1.23.exe`

Already have the Android app? Open **☰ → Check for Updates** to get the newest APK (from v1.1.9 on, the update downloads and installs from inside the app).

---

## Build From Source

### Prerequisites
- [Node.js](https://nodejs.org/) (v18+)
- [Rust & Cargo](https://rustup.rs/) (for Tauri v2 desktop build)
- For Android: JDK 17+, Android SDK (platform 36, build-tools 36.0.0) and Gradle 8.x

### Windows Desktop
```bash
npm install
npm test
npm run build:tauri
```

Built binaries will be generated under `src-tauri/target/release/`.

### Android APK
```bash
npm install
npm run prepare:android      # stages the mobile UI + engines into android/app/src/main/assets/www/
cd android
gradle assembleDebug         # or assembleRelease
```

The APK is generated under `android/app/build/outputs/apk/`.

---

## License

[MIT](LICENSE)

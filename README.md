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

---

## Download (Windows x64 & Android)

Grab the latest lightweight binaries from [**GitHub Releases**](https://github.com/Aurobindoji/FastPlanPDF/releases):

- **Windows Installer (`~1.5 MiB`):** `FastPlanPDF-Setup-1.0.0.exe`
- **Windows Portable (`~3.1 MiB`):** `FastPlanPDF-Portable-1.0.0.exe`
- **Android APK (`~1.6 MiB`, Android 7.0+):** `FastPlanPDF-Android-1.0.0.apk` (with Pinch-to-Zoom, Touch-Pan & native *Open With PDF*)

---

## Build From Source

### Prerequisites
- [Node.js](https://nodejs.org/) (v18+)
- [Rust & Cargo](https://rustup.rs/) (for Tauri v2 desktop build)

### Commands
```bash
npm install
npm test
npm run build:tauri
```

Built binaries will be generated under `src-tauri/target/release/`.

---

## License

[MIT](LICENSE)

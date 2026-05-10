# HEIC to JPG — Browser Extension (extension_v2)

A premium, on‑device HEIC/HEIF → JPG converter packaged as a Manifest V3 browser
extension. Wraps the same WebAssembly engine that powers the heicfast.com
website — no servers, no uploads, no tracking.

## Highlights

- **100% local** — files are decoded in a Web Worker via WebAssembly. Nothing
  ever leaves the browser.
- **Reuses the production engine** — the website's `heic_converter.js` glue
  and `heic_converter.wasm` binary are vendored as‑is into `wasm/`, so the
  extension benefits from the same battle‑tested decode path.
- **Premium UX** — drag‑and‑drop, batch conversion, per‑file progress, live
  thumbnails of the JPG result, quality slider, persisted settings, light /
  dark theme that tracks the OS, accessible keyboard interactions.
- **Robust** — clean queue with per‑file status (queued / processing / done /
  error), graceful failure messages, type validation, no popup‑close download
  interruptions (uses `chrome.downloads` when available).

## Architecture

```
extension_v2/
├── manifest.json         # MV3 manifest
├── popup.html            # Popup UI shell
├── popup.css             # Design system + components
├── popup.js              # UI state, queue, drag/drop, downloads
├── worker.js             # Module Web Worker — runs the WASM decoder
├── wasm/
│   ├── heic_converter.js   # ← copied verbatim from website
│   └── heic_converter.wasm # ← copied verbatim from website
└── icons/                # 16 / 32 / 48 / 128 px action + extension icons
```

### Mapping to the website

| Website file | Extension equivalent | Notes |
| --- | --- | --- |
| `assets/wasm/heic_converter.wasm` | `wasm/heic_converter.wasm` | unchanged |
| `assets/js/heic_converter.js` | `wasm/heic_converter.js` | unchanged Emscripten glue |
| `assets/js/worker.js` | `worker.js` | adapted: `locateFile` resolves via `import.meta.url` so it works under `chrome-extension://` |
| `assets/js/wasm-loader.js` + `worker-pool.js` + `file-queue.js` + `main.js` | `popup.js` | distilled into a single popup‑sized controller; one warm worker handles the whole queue (perfectly sufficient for the popup's scale and avoids spinning N copies of the WASM heap inside a 380 px popup) |
| `index.html` drop‑zone section | `popup.html` | redesigned for the popup form factor |

The actual decode call is identical:

```
_heic_to_jpeg(inputPtr, byteLength, outPtrPtr, outSizePtr, quality, fastMode)
```

Memory is allocated, the input is copied into `HEAPU8`, the output pointer/size
are read back, the JPG bytes are copied out, and all WASM allocations are
freed in a `finally` block — same contract as the website worker.

## Install (unpacked)

1. Open `chrome://extensions` (works in Chrome, Edge, Brave, Arc, Opera).
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select the `extension_v2/` folder.
4. Pin the extension and click the icon to open the popup.

## Package for distribution

```bash
cd extension_v2
zip -r ../heic-to-jpg-extension.zip . \
  -x "*.DS_Store" "README.md"
```

(Or `nix run nixpkgs#zip -- -r ...` in sandboxes without zip.)

Upload the resulting ZIP to the Chrome Web Store / Edge Add‑ons.

## Permissions rationale

- `downloads` — used to save converted JPGs without closing the popup. The
  extension falls back to a plain `<a download>` click if the API is denied.
- `web_accessible_resources` — exposes the WASM glue + binary so the module
  worker (loaded with `new Worker(url, { type: 'module' })`) can fetch them.
- **No host permissions, no tabs, no storage permission** — the extension
  intentionally has zero access to web pages or browsing data. Quality
  preference is stored in `localStorage` inside the popup origin only.

## Design notes

- Colors, spacing, radii, and shadows are defined as CSS variables in
  `popup.css` and adapt to the OS theme via `prefers-color-scheme`.
- The popup is a fixed 380 px wide and grows vertically up to 600 px; the
  file list scrolls inside that envelope.
- Drag‑and‑drop is bound to the entire document so dropping anywhere in the
  popup window works, not only on the dashed target.
- Downloaded filenames preserve the original basename and swap the extension
  to `.jpg`.

## Limitations & caveats

- HEIC files containing **image sequences / Live Photos** decode the primary
  still image only (matches the website behaviour).
- Browsers cap popup memory; very large bursts of huge HEICs (e.g. 50+ files
  at >20 MB each) should be split into smaller batches. The queue handles
  files sequentially to keep memory pressure predictable.
- Firefox MV3 is not targeted in this build; the manifest uses Chromium‑style
  `action` and `web_accessible_resources` v3 syntax. Porting is straightforward
  if needed.

## Privacy

No network requests are made by the extension. The WASM module and glue are
loaded from the extension's own bundle. Open `chrome://extensions` →
**Inspect views: popup** → Network tab to verify.

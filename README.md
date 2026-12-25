# TaxRadar

**Live site:** https://peterkuo.github.io/tax-radar/ · **Directory:** https://peterkuo.github.io/webApps/

TaxRadar is a **100% local, zero-upload, zero-OCR** web app for rapidly scanning Taiwan electronic invoice dual-QR codes (電子發票雙 QR) during checkout or petty-cash expense review.

It catches **missing buyer Tax IDs (`00000000`)**, **wrong or invalid Tax IDs**, **duplicate claims**, and **out-of-period invoices** in under a second with audio and haptic feedback, then exports **UTF-8 BOM CSV (Excel-safe)** and **red-box rejection cards (PNG)** ready to paste into chat—while discarding original receipt images immediately.

> **Status:** `v001 · Beta` (Full English and Traditional Chinese UI; other 16 locales fall back cleanly to English for app-specific labels while preserving localized common controls.)

## Key Features

- **Strict MoF Left-QR parsing (first 77 chars):** Deterministically extracts track number, ROC date, bimonthly claim period, random code, hex sales/total amounts, buyer Tax ID, and seller Tax ID.
- **Fault-tolerant Right-QR fallback:** Corrupted or torn right QR codes degrade gracefully without blocking expense validation.
- **Crumpled thermal paper ready:** Dual-ROI cropping + integral-image Bradley-Roth adaptive binarization + native `BarcodeDetector` with local `jsQR` fallback (fixes iOS Safari lacking `BarcodeDetector`).
- **Instant duplicate guard (KB-only):** Stores only compact track metadata in local IndexedDB (never images or full item text) with graceful `localStorage` fallback.
- **Excel-safe export & rejection cards:** Generates UTF-8 BOM CSV (with spreadsheet formula-injection neutralization) and clean red-box PNG rejection notices without retaining raw receipt photos.
- **No-camera Interactive Demo Mode:** Generates real scannable dual-QR Taiwan sample receipts on Canvas with a synthetic wrinkle/shadow slider so anyone can test the complete decoding pipeline on desktop or headless browsers.
- **Shareable preset link:** Copy a `#taxid=...&period=...` link to pre-fill your company Tax ID and target claim period.
- **Offline-first & standalone HTML:** Press `Ctrl+S` / `⌘S` (or open Help `?`) to download a single self-contained `offline.html` that works via `file://` with zero network access.

## Privacy & Analytics

- All camera frames, imported photos, QR decoding, CSV generation, and PNG cards stay **100% on your device**.
- No OCR API, no backend server, no cookies, no user accounts, no runtime CDN calls.
- On the public GitHub Pages URL (`https://peterkuo.github.io/tax-radar/`) only, one anonymous page view is sent to GoatCounter (`https://taione.goatcounter.com/count`) using the fixed path `/tax-radar/` without query parameters, hash fragments, Tax IDs, or invoice data. Offline files, local previews, and embedded frames never send analytics.

## Install to Home Screen

- **iPhone / iPad (Safari):** Open the live site, tap **Share** → **Add to Home Screen** → **Add**.
- **Android (Chrome):** Open the **⋮** menu, choose **Install** or **Add to Home screen**, and follow the prompts.

## Update Modes

- **Browser tab / Directory link:** Checks for updates automatically when opened or reloaded online.
- **Installed Home Screen app:** Updates manually only when you click **Check for updates and install** inside Help (`?`), taking effect on the next launch.
- **Downloaded `offline.html`:** Fixed snapshot; never updates itself even online.

## Development & Verification

```sh
node tools/icons.mjs
node tools/offline.mjs
node --test tools/verify.mjs
node tools/preview.mjs 4173
```

## Third-Party Software

See [vendor/THIRD-PARTY-NOTICES.txt](vendor/THIRD-PARTY-NOTICES.txt) and [docs/RIGHTS.md](docs/RIGHTS.md):
- **jsQR v1.4.0** (Apache-2.0) — local QR decoder fallback.
- **@paulmillr/qr v0.3.0** (MIT) — local QR encoder for interactive Demo Mode sample receipts.

## Author and License

I write under the pen name **TaiOne**, which sounds like Taiwan. If these little tools make your day a bit easier, I hope they’ll bring Taiwan a little closer to your heart.

[MIT License](LICENSE) · [Rights](docs/RIGHTS.md) · [Handoff](docs/HANDOFF.md)

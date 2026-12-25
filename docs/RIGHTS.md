# 權利與第三方素材紀錄（tax-radar）

- **查核日期**：2026-12-25
- **作者署名**：TaiOne（諧音「臺灣」；筆名商標已於 `webapp-kit` 共通紀錄查核完成，本案沿用不重複檢索）。
- **本專案授權**：MIT License（詳見根目錄 `LICENSE`，年份 2026，著作權人 TaiOne）。

## 自製原創內容
- `index.html`、`style.css`、`app.js`、`invoice-parser.js`、`qr-pipeline.js`、`storage.js`、`card-export.js`、`locales.js`（App 新增字串）、`site.js`、`download.js`、`versions.js`、`sw.js`、`tools/*`、`icons/app-180.png`、`icons/app-192.png`、`icons/app-512.png`（由 `tools/icons.mjs` 程式生成原創幾何圖示）。

## 第三方本地套件（已內嵌離線單檔，無 CDN）

| 套件 | 版本 | 著作權人 | 授權 | 用途 | 本地路徑 | 再散布與離線打包 |
| --- | --- | --- | --- | --- | --- | --- |
| `jsqr` | 1.4.0 | Cosmo Wolfe, Jefff Nelson | Apache-2.0 | 本機 QR 解碼備援（解決 iOS 無 `BarcodeDetector` 與抗皺折二值化影像解碼） | `vendor/jsQR.js` | 允許商用、修改與單檔內嵌再散布；已於 `vendor/THIRD-PARTY-NOTICES.txt` 與 `offline.html` 內嵌授權聲明。 |
| `@paulmillr/qr` | 0.3.0 | Paul Miller (2023) | MIT（雙授權 Apache-2.0 OR MIT，選用 MIT） | 互動示範模式產生可掃描台灣電子發票雙 QR 測試圖 | `vendor/qr-encode.js` | 允許商用、修改與單檔內嵌再散布；已保留檔頭完整 MIT 聲明並收錄於 `vendor/THIRD-PARTY-NOTICES.txt` 與 `offline.html`。 |

## 範本來源
- 共用離線更新、歷史版本與 18 語系基礎介面文字沿用自 `TaiOne` 自家 `webapp-kit` 範本。

## 產品名稱與隱私確認
- 英文名稱 `TaxRadar`、繁中名稱 `統編雷達`，屬功能描述性小工具名稱，未宣稱財政部官方出品或背書。
- **零上傳與個資最小化**：所有發票影像解碼完畢即丟棄，IndexedDB 僅保存發票字軌號碼、期別、買賣方統編與金額供防重比對。
- **統計服務**：僅正式站 `https://peterkuo.github.io/tax-radar/` 送出一次匿名瀏覽給 GoatCounter（`https://taione.goatcounter.com/count`），固定路徑 `/tax-radar/`，不夾帶查詢參數、片段、統編或發票資料。

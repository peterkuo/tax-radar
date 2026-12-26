# tax-radar 專案交接

## 目標與使用情境
- **統編雷達（TaxRadar）**：零 OCR、零雲端上傳的台灣電子發票雙 QR 連掃報帳工具。
- 目標場景：結帳櫃台確認統編、或整疊零用金報帳時快速連掃，0.3 秒以音震即時攔截「漏打／打錯統編、重複請款、跨期發票」，一鍵匯出 Excel 不亂碼 UTF-8 BOM CSV 與紅框退件圖卡 PNG，同時焚毀原圖僅留 KB 級字軌防重索引。
- 裝置優先順序：偏行動裝置（實戰單手掃描），完整兼顧桌面滑鼠鍵盤與免相機互動示範模式。

## 使用者已確認的偏好、專案例外及原因
- 使用者在相機類 Web App 30 人腦暴定案後一次明確授權：直接完成規格設計、實作、自動化驗收、`offline.html` 打包、本機 Git 提交、建立並推送 GitHub 公開儲存庫、啟用 GitHub Pages、登記本機與公開 `webApps` 清單（標記 `v001 · Beta`）並完成收尾。
- **Beta 標記（v002 · Beta）**：`version.js` 保持標準 `v002`，頁首低調顯示 `Beta` 標籤；完整翻譯繁體中文（台灣）與英文，其餘 16 語系 App 專屬字串暫 fallback 至英文，共用控制保留 18 語系。
- **R053 分享按鈕位置**：屬可分享設定參數（`#taxid=...&period=...&prev=1`）之實用互動工具，將「分享統編連結」置於頂列低誤觸處。

## 檔案分工、資料保存、版本與快取機制
- `index.html` / `style.css` / `app.js`：主介面、無印低彩度樣式與互動流程（含全域錯誤逃生提示與 Undo）。
- `invoice-parser.js`：財政部電子發票左碼前 77 碼嚴格解析、2023/04 新版統編 mod-5 檢核、右碼容錯降級、雙月期別歸併、重複判定、6 組示範發票、UTF-8 BOM 防公式注入 CSV。
- `qr-pipeline.js`：雙 ROI 動態裁切、積分圖 Bradley-Roth 局部自適應二值化、原生 `BarcodeDetector`＋本機 `jsQR` 雙軌解碼、真實可掃台灣發票熱感紙示範 Canvas 產生器。
- `storage.js`：IndexedDB `tax-radar-dedup`（僅存 KB 級字軌防重索引，無圖片／無個資），具 `localStorage` 與記憶體降級備援；偏好設定採 `schemaVersion: 1`。
- `card-export.js`：Canvas 2D 產生 1080px 紅框退件圖卡 PNG（不保留原圖）。
- `vendor/jsQR.js`（Apache-2.0, v1.4.0）、`vendor/qr-encode.js`（MIT, @paulmillr/qr v0.3.0）。
- `sw.js` / `site.js` / `download.js` / `versions.js` / `manifest.webmanifest`：快取隔離（browser / manual）、R037 `from=webApps`、Ctrl/⌘+S 單檔下載、按需歷史版本、僅正式站 GoatCounter `/tax-radar/`。

## 單檔離線版產生與驗收、授權和素材來源
- `node tools/offline.mjs` 內聯 CSS、全部本機 JS（含 `jsQR.js` 與 `qr-encode.js`）、`LICENSE` 及 `vendor/THIRD-PARTY-NOTICES.txt` 為單一 `offline.html`（零外部連結、零統計、零 Service Worker）。
- 完整權利與第三方盤點見 `docs/RIGHTS.md`。

## 本機預覽、測試、建置及發布指令
```sh
node tools/icons.mjs
node tools/offline.mjs
node --test tools/verify.mjs
node tools/preview.mjs 4173
node tools/publish.mjs
```

## GitHub 儲存庫、分支、Pages 來源、正式網址
- 儲存庫：`https://github.com/peterkuo/tax-radar`（public，`main` 分支根目錄 Pages）
- 正式網址：`https://peterkuo.github.io/tax-radar/`
- 版本：`v002 · Beta`（依 `docs/REVIEW.md` 完成 Wave1-PublicFix 修繕）
  - **v002 修繕摘要**：
    1. 修復空統編／無效目標統編誤判 `PASS` 漏洞（新增 `NO_TARGET_TAX_ID` 攔截）；修正 B2C 無統編且 `salesAmount=0` 時推算稅額誤算為總額問題。
    2. 將公司統編與報帳期別設定條移至首屏最上方；行動裝置預設進入即時鏡頭模式，桌機保留互動示範。
    3. 解放原生 `BarcodeDetector`（不再因抗皺折啟用而旁路）、統一 `.roi-overlay` 與 `computeRoiBoxes` 座標（`padding: 16% 4%`、`gap: 2%`）且僅相機模式顯示、延長連掃防重冷卻至 `5000ms`。
    4. 80/20 介面瘦身：移除 `#chkEnhance` 與 `#chkBinPreview`（改全自動增強），折疊 `#demoControls` 為 `<details>`，`#exportCardBtn` 改 `.btn-secondary`，`#cardDialog` 新增「複製圖卡」（`ClipboardItem`），`statAmount` 改僅累計 `PASS` 合格總額，更新 `#shareLink` 與去工程師腔文案，並為 `#toast` 補上 `popover="manual"`。
- GitHub Pages Deployment：`8838579291`（狀態：`success`，`https_enforced: true`）。
- 公開清單 `webApps`：已登記為 `app79`（`mathTools` 分類、`data-version-file data-beta`、18 語系名稱與摘要、`about/tax-radar/`、`about/zh-tw/tax-radar/`、`about/cards/tax-radar.svg`、`sitemap.xml`），於 `webApps v144`（commit `dad420952cebf81d96865026a87fd88cd3ac9fd5`）通過 `36/36` 測試並推送，Deployment `8838640727` 建立中。
- Local 測試清單：`catalog.mjs --add tax-radar "統編雷達"` 已執行；`--refresh` 因本機 4417 清單服務當下未啟動未刷新。
- `sitemap-sync` 狀態：`pending`（原因：本機環境無法直連 `peterkuo.github.io:443` 逾時，`preflight-failed`）。

## 已測項目與結果、實機待測項目
- 已測（v002）：`node tools/offline.mjs` 重建離線單檔、`node --test tools/verify.mjs`（13/13 PASS，含空統編攔截與 B2C 稅額歸零回歸測試）、`stability-lint.mjs tax-radar`（0 error / 0 warn）、`stability-smoke.mjs tax-radar`（5/5 gates PASS）。
- 線上抽查受限：GitHub API 已確認 Pages 部署 `success`，但本機對 `peterkuo.github.io:443` 連線逾時，未能直接從本機抓取線上 `version.js` 內容或完成 `sitemap-sync`。
- 待實機驗證：iPhone Safari / Android Chrome 真實鏡頭連續掃描實體熱感紙電子發票、iOS 主畫面安裝版手動更新與頂端模糊區、手電筒補光燈、震動觸感、GoatCounter 後台實際入帳。

## 已知限制與下一步
- 右碼含中文 Big5 編碼在純靜態環境下若未經 UTF-8 標記會僅解析可讀欄位或安全降級，不影響左碼前 77 碼報帳核心判斷。
- 下一步待實機測試後補齊其餘 16 語系 App 專屬文案並視使用者決定轉正移除 `Beta` 標記。

# tax-radar 專案規範

- 本專案為獨立純靜態 Web App，資料夾、GitHub 儲存庫與 GitHub Pages 路徑均固定為 `tax-radar`。
- 遵循同層 `../webapp-kit/AGENTS.md`（設計、語言、授權、發布與知識庫規範）。
- **核心原則（不可妥協）**：
  1. 100% 本機處理零上傳、零 OCR、零外部付費 API、零 runtime CDN。
  2. 財政部台灣電子發票左碼嚴格固定前 77 碼確定性解析；右碼容錯降級。
  3. 即時焚毀原始影像緩衝區，IndexedDB 僅保存 KB 級發票字軌防重索引（並具 `localStorage` / 記憶體降級）。
  4. 內建免相機互動示範模式（真正使用 `@paulmillr/qr` 產生可掃雙 QR + `jsQR` 解碼，絕非假字串）。
  5. 首版標記為 `v001 · Beta`，`version.js` 保持 `v001`，頁首低調顯示 `Beta` 標籤；繁體中文（台灣）與英文完整翻譯，其餘 16 語系暫 fallback 至英文並保留共用介面 18 語系。
- **第三方本地程式**：`vendor/jsQR.js`（Apache-2.0）、`vendor/qr-encode.js`（MIT），完整聲明見 `vendor/THIRD-PARTY-NOTICES.txt` 與 `docs/RIGHTS.md`。
- **常用指令**：
  - 產生圖示：`node tools/icons.mjs`
  - 打包離線單檔：`node tools/offline.mjs`
  - 預覽準備：`node tools/prepare-preview.mjs`
  - 本機預覽：`node tools/preview.mjs 4173`
  - 驗證測試：`node --test tools/verify.mjs`
  - 發布：`node tools/publish.mjs`（須經授權與鎖定）

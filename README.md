# 車帳通 CarLedger — 第二階段部署與串接指南

本專案為行動優先（Mobile-First）的個人多車輛記帳與保養管理 PWA，後端使用 **Google 試算表 + Google Apps Script (GAS)**，前端採用純靜態網頁部署（如 GitHub Pages / Netlify / Cloudflare Pages），讓 iPhone 與 Android 手機都能「加入主畫面」成為全螢幕原生感 App。

---

## 檔案架構總覽

```text
car-tracker/
├── index.html          # PWA 主畫面（含 iOS/Android 加入主畫面設定與 Chart.js）
├── styles.css          # Mobile-First 響應式樣式
├── manifest.json       # PWA Manifest
├── sw.js               # 離線快取 Service Worker（自動略過 GAS API）
├── icons/icon.svg      # App 桌面圖示
├── js/
│   ├── schema.js       # 4 個 Google 試算表分頁欄位定義與初始假資料
│   ├── calculator.js   # 加滿合併油耗、每公里成本、預計加油推估、雙條件提醒引擎
│   ├── storage.js      # 本機快取與 Google Apps Script JSON API 串接層
│   └── app.js          # 完整前端介面與雲端同步設定視窗
└── gas/
    └── Code.gs         # Google Apps Script 後端 API 與一鍵初始化腳本
```

---

## 步驟一：建立 Google 試算表與初始化 4 個分頁

1. 前往 [Google 試算表](https://sheets.google.com) 建立一份新的空白試算表（例如命名為 `我的個人車帳通`）。
2. 點選上方選單 **「擴充功能」→「Apps Script」**。
3. 刪除編輯器中原本的 `function myFunction() {}`，將 [`gas/Code.gs`](./gas/Code.gs) 的全部程式碼複製貼上並按 `Ctrl+S`（或 `Cmd+S`）儲存。
4. （建議）設定個人存取密碼：
   - 找到 `Code.gs` 第 20 行：
     ```javascript
     const API_TOKEN = '';
     ```
   - 填入自訂密碼（例如 `const API_TOKEN = 'my-car-2026';`）並儲存，防止外人即使知道網址也能讀寫你的試算表。
5. 在工具列的函式下拉選單選擇 **`setupDatabase`**，點擊 **「執行」**：
   - 第一次執行會跳出「需要授權」→ 點「審查權限」→ 選你的 Google 帳號 → 點左下「進階」→「前往未命名專案（不安全）」→「允許」。
   - 執行完成後回到試算表，即可看到自動建好並格式化表頭的 4 個分頁：`Vehicles`、`Fuel_Logs`、`Expense_Logs`、`Reminders`。
6. （選用）若想先放入 1 台汽車 + 1 台機車的範例資料測試，可在下拉選單選擇 **`seedSampleData`** 執行一次；若要從空白開始則略過此步。

---

## 步驟二：部署 Google Apps Script 為網頁應用程式 (API)

1. 在 Apps Script 編輯器右上角點選 **「部署」→「新增部署作業」**。
2. 點擊左上角齒輪圖示，選擇類型：**「網頁應用程式」**。
3. 欄位設定：
   - **說明**：`CarLedger API v1`
   - **執行身分**：**`我`**（Me）
   - **誰可以存取**：**`所有人`**（Anyone）  
     > 註：因前端由瀏覽器透過 `fetch` 呼叫 GAS API，必須設為「所有人」才能正常回傳 JSON；安全性已由 `API_TOKEN` 把關。
4. 點選 **「部署」**，複製產生的 **網頁應用程式網址**（格式為 `https://script.google.com/macros/s/xxxxx/exec`）。

> ⚠️ 未來若修改了 `Code.gs` 程式碼，請點「部署」→「管理部署作業」→ 點筆圖示 → 版本選「**建立新版本**」再按「部署」，更新才會生效（網址維持不變）。

---

## 步驟三：部署靜態前端 PWA（免費 HTTPS）

為了讓 iPhone Safari 與 Android Chrome 完整支援「加入主畫面」全螢幕 PWA（不受 GAS iframe 限制），建議將 `car-tracker` 資料夾內的前端檔案部署至任一免費 HTTPS 靜態空間：

- **方式 A：GitHub Pages（最推薦）**
  1. 在 GitHub 建立一個 Repository，上傳 `car-tracker/` 內所有檔案（不含 `gas/` 也可）。
  2. 進入 Repo 的 **Settings → Pages → Source** 選擇 `main` 分支根目錄並儲存。
  3. 約 1 分鐘後即可透過 `https://<你的帳號>.github.io/<repo名稱>/` 開啟。
- **方式 B：Netlify Drop / Cloudflare Pages**
  - 直接將 `car-tracker` 資料夾拖曳上傳即可取得專屬 HTTPS 網址。

### （選用）多裝置免重複貼網址
若你會在多支手機與電腦使用，不想每台裝置手動貼 GAS 網址，可直接編輯 [`js/storage.js`](./js/storage.js) 最上方兩行後再部署：
```javascript
const DEFAULT_GAS_URL = 'https://script.google.com/macros/s/你的ID/exec';
const DEFAULT_API_TOKEN = '你的密碼';
```

---

## 步驟四：在 App 內連結 Google 試算表

1. 用手機或電腦開啟你的前端網址。
2. 點擊頂部列右上角的 **同步圖示按鈕**（圓點＋雙箭頭），或在「管理車輛 → ☁️ Google 試算表同步設定」開啟設定視窗。
3. 貼上步驟二取得的 **GAS 網頁應用程式網址** 與（若有設定）**`API_TOKEN`**。
4. 點選 **「測試連線並切換為 Google 試算表模式」**：
   - 成功後頂部同步燈號會變成**綠點**，之後每一筆新增、編輯、刪除都會即時同步寫入 Google 試算表，同時保留本機快取讓開啟速度極快。
   - 若先前在假資料/本機模式下已建立資料，也可點「↑ 上傳本機資料覆蓋試算表」一次匯入。

---

## 步驟五：手機「加入主畫面」當作原生 App 使用

- **iPhone (Safari)**：用 Safari 開啟前端網址 → 點下方 **「分享」圖示** → 往下滑點 **「加入主畫面」** → 點「新增」。
- **Android (Chrome)**：用 Chrome 開啟前端網址 → 點右上角 **「⋮」選單** → 點 **「安裝應用程式」** 或 **「加到主畫面」**。

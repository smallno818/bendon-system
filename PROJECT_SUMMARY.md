# Bendon 便當團購系統 — 專案架構與業務邏輯摘要

> 本文件用於快速交接專案上下文，反映目前最新程式碼狀態。

---

## 一、技術棧與架構概觀

* **前端框架**：Next.js 16 (App Router)、React 19、TypeScript 5、Tailwind CSS 4。
* **後端與資料庫**：Supabase（PostgreSQL 資料庫、Realtime 訂單即時同步、Storage `stores_picture` 儲存店家菜單圖片）。
* **AI 整合**：Next.js API Route (`app/api/extract-menu/route.ts`) 串接 `@google/generative-ai` (`gemini-2.5-flash`)，支援圖片直接辨識菜單並轉為 JSON 匯入資料庫。
* **狀態管理**：自訂 Hook `useGroupOrders` (`hooks/UseGroupOrders.ts`) 封裝所有團購、訂單增刪查改、結單、歷史紀錄 (`group_history_logs`)、伺服器時間驗證 (`/api/server-time`) 與 Supabase Realtime 監聽邏輯。

---

## 二、核心業務邏輯與規則

### 1. 開團防重複鎖 (Double-Click Prevention)
* 前端於 `app/page.tsx` 設定 `isCreatingGroup` 狀態鎖，防止網路延遲造成連續點擊重複開團。
* 點擊店家卡片 (`handleCardClick`) 與送出開團 (`handleCreateGroupSubmit`) 均有防呆檢查。
* `StartGroupModal` 接收 `isCreating` prop，開團期間「取消」與「確定開團！」按鈕皆會禁用，送出按鈕反灰並顯示「開團中...」。

### 2. 智慧份數統計邏輯 (`components/OrderSummary.tsx`)
* **水餃/鍋貼合併計數**：品項名稱包含「水餃」或「鍋貼」時，單一訂購人不論點幾顆，在總計處均僅計為 **1 份**。
* **一般品項**：依據點餐數量 `quantity` 累加。
* **顯示格式**：列表維持各品項詳細數量；最下方總計列僅顯示真實份數（`{totalOrders} 份`）。
* **標頭資訊**：結單時間旁顯示當前團購名稱（`groupName`），風格樣式與時間一致。

### 3. Supabase Storage 圖片防孤兒機制 (`app/admin/page.tsx`)
* **連續上傳清理**：在未儲存店家前若重新選取圖片，`handleImageUpload` 會先將前一張暫存圖片自 `stores_picture` 移除 (`remove([pendingFileName])`)。
* **更新/刪除清理**：店家變更圖片 (`handleAddStore`) 或刪除店家 (`handleDeleteStore`) 時，同步刪除 Storage 中的舊圖檔。

---

## 三、關鍵模組與檔案結構

* `app/page.tsx`：前台主頁，包含現有活躍團購視窗、快速切換、首頁開團彈窗 (`StartGroupModal`)、未列印警告與關閉確認彈窗、歷史紀錄查詢 (`HistoryModal`)。
* `components/OrderSummary.tsx`：訂單明細彙整與列印頁面，具備水餃/鍋貼統計規則、快速跟單 (+1) 及團名展示。
* `components/StartGroupModal.tsx`：開團設定彈窗，包含開團中防重複點擊與按鈕反灰狀態。
* `hooks/UseGroupOrders.ts`：系統狀態管理核心，處理即時訂單更新、伺服器時間防竄改驗證、歷史快照與開團上限控制（最多同時開 5 團）。
* `app/admin/page.tsx`：店家與後台管理入口，負責店家 CRUD、圖片上傳清理維護、Excel 匯入與菜單管理。
* `components/admin/EditMenuModal.tsx`：菜單編輯器，支援手動編輯、Excel 批次匯入與 AI 圖片菜單辨識。
* `components/admin/ui/AdminButton.tsx`：後台共用按鈕元件（`icon-delete` 刪除按鈕為常態顯示，適配行動裝置無懸停效果情境）。
* `app/api/extract-menu/route.ts`：AI 圖片菜單辨識 API Route。
* `app/api/server-time/route.ts`：伺服器標準時間 API Route（防止竄改本地時間繞過結單）。

---

## 四、近期已完成項目

* ✅ 補齊 `StartGroupModal` 開團期間按鈕反灰與顯示「開團中...」狀態。
* ✅ 補齊 `app/admin/page.tsx` 未儲存店家前連續上傳圖片之暫存圖檔清理 (`remove([pendingFileName])`)。
* ✅ 確認 `EditMenuModal` 手機端排版正常運作。

# 旅人停泊的歌｜行動版 PWA 音樂播放器 & 新創歌手上傳平台

這是一套**免付費（\$0）、免建置工具、可直接放上 GitHub Pages** 的完整 PWA 手機 App：
- 內建原本網站全部 **90 首歌、9 個港灣、6 種心情分類與完整歌詞**（音檔續用 GitHub Releases，完全不佔額外空間）。
- 支援**所有播放方式**：順序連播、列表循環、單曲循環、隨機播放、背景播放、鎖屏／耳機控制（Media Session API）、待播佇列（插播下一首／調整順序／洗牌）、快退／快進 15 秒、倍速播放（0.75x～2x）、**A-B 段循環（練唱專用）**、睡眠定時（10/20/30/60 分或播完這首停泊）、我的收藏、自建歌單、歌單備份匯出、以及**音檔離線快取**（重聽 0 流量）。
- 支援**新創歌手用手機直接上傳 MP3 / M4A 作品**：接上免費免綁卡的 **Supabase 1 GB 空間**（可容納約 180～200 首 MP3），上傳後網站與所有人的手機 App 即時同步！

---

## 一、5 分鐘免費開通 Supabase（讓新創歌手跨裝置上傳）

> 免綁信用卡！超過免費額度只會暫停不會扣費。

1. 前往 [https://supabase.com](https://supabase.com) 用 GitHub 帳號免費登入，點 **New project** 建立一個免費專案（Region 可選 `Northeast Asia (Tokyo)` 或 `Southeast Asia (Singapore)` 台灣連線最快）。
2. 建立完成後，點左側選單 **SQL Editor** → **New query**。
3. 打開本專案的 `supabase/schema.sql`，把全部內容複製貼上後按 **Run**（會自動建立 `songs` 資料表、權限規則 RLS、播放次數統計與 10 MB 單檔上限的 `songs-audio` 音檔空間）。
4. （選填，讓歌手註冊免收驗證信即可立即上傳）點左側 **Authentication → Providers → Email**，視需求決定是否關閉 `Confirm email`。
5. 點左側 **Project Settings → API**，複製兩個值：
   - **Project URL**（例如 `https://xxxxxx.supabase.co`）
   - **anon public** Key（`eyJ...` 開頭的公開金鑰）
6. 打開本專案的 `js/config.js`，把那兩個值貼進 `DEFAULT_CONFIG`：
   ```js
   export const DEFAULT_CONFIG = {
     supabaseUrl: 'https://你的專案.supabase.co',
     supabaseAnonKey: '你的_anon_public_key',
     storageBucket: 'songs-audio',
     maxAudioSizeMB: 10,
     maxCloudSongsWarning: 200,
   };
   ```

---

## 二、部署到你的 GitHub Pages（`https://jeatpei.github.io/traveler-songs/`）

不需要安裝 Node.js 或任何打包工具！直接把 `traveler-songs-pwa/` 裡的所有檔案放進你的 `Jeatpei/traveler-songs` 儲存庫即可（如果你想保留舊版網頁，可以把舊版 `index.html` 改名為 `legacy.html` 備份，或把這整包放到 `/app/` 子資料夾變成 `https://jeatpei.github.io/traveler-songs/app/`）：

```
index.html
manifest.webmanifest
sw.js
css/app.css
js/config.js
js/store.js
js/supabase-service.js
js/player.js
js/app.js
data/songs.json
assets/
  icon-192.png
  icon-512.png
  apple-touch-icon.png
  favicon.png
  hero-harbor.webp
  hero-harbor.jpg
```

推上 GitHub 後等待 1 分鐘，打開你的 GitHub Pages 網址就上線了！

---

## 三、安裝到手機當 App 使用（\$0 免上架費）

- **iPhone（Safari）**：打開網站 → 點底部「分享 ↑」→ 點「**加入主畫面**」→ 桌面會出現專屬燈塔圖示，打開就是全螢幕 App！
- **Android（Chrome）**：打開網站 → 點「安裝應用程式」提示（或右上角「⋮」→「安裝應用程式」）。

---

## 四、省空間與省流量小提醒（免費額度最佳化）

1. **音檔格式**：建議請新創歌手上傳 **128～192 kbps 的 MP3 或 M4A**（每首約 3.5～5 MB），Supabase 1 GB 空間可穩穩容納 **180～200 首新歌**，加上你原本 GitHub Releases 的 90 首，總曲庫可達 **270～290 首**！
2. **離線快取省流量**：鼓勵常聽的聽眾點歌曲旁的 **⬇ 離線快取**，快取後重聽或單曲循環完全不消耗每月 10 GB 的免費流量。
3. **7 天休眠提醒**：Supabase 免費專案如果連續 7 天完全沒有任何人打開 App，會自動暫停，登入 Supabase 後台點一下 **Restore project** 就能免費喚醒。

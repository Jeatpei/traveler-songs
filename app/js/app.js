import { getAppConfig, isSupabaseConfigured, saveConfigOverride } from './config.js';
import { libraryStore, localUploadStore } from './store.js';
import {
  compressCoverImage,
  deleteCloudSong,
  fetchCloudSongs,
  getSupabaseUser,
  recordCloudPlay,
  resetSupabaseClient,
  signInWithEmail,
  signOutUser,
  signUpWithEmail,
  subscribeAuth,
  uploadCloudSong,
} from './supabase-service.js';
import {
  extractAudioDuration,
  formatTime,
  PLAYBACK_MODES,
  TravelerAudioPlayer,
} from './player.js';

/* ---------- Helpers ---------- */
const $ = (id) => document.getElementById(id);

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message, kind = 'info') {
  const container = $('toastContainer');
  const el = document.createElement('div');
  el.className = `toast${kind === 'error' ? ' error' : ''}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 2600);
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2];
const MODE_ICONS = {
  'repeat-all': '🔁',
  'repeat-one': '🔂',
  shuffle: '🔀',
  sequence: '➡️',
};

/* ---------- App State ---------- */
const state = {
  harbors: [],
  moods: [],
  githubSongs: [],
  cloudSongs: [],
  localSongs: [],
  cloudBytes: 0,
  cloudConnected: false,
  user: null,
  activeTab: 'explore',
  activeLibTab: 'favorites',
  selectedHarbor: 'all',
  selectedTag: '',
  searchQuery: '',
  favorites: libraryStore.getFavorites(),
  playlists: libraryStore.getPlaylists(),
  lyricsScale: libraryStore.getPrefs().lyricsScale || 1,
  fpView: 'art',
  seeking: false,
  selectedAudioFile: null,
  selectedAudioDuration: '',
  deferredInstallPrompt: null,
  authMode: 'signin', // 'signin' | 'signup'
};

const player = new TravelerAudioPlayer();

function getAllSongs() {
  return [...state.cloudSongs, ...state.localSongs, ...state.githubSongs];
}

function getSongById(id) {
  return getAllSongs().find((s) => s.id === id) || null;
}

function getFilteredSongs() {
  const q = state.searchQuery.trim().toLowerCase();
  return getAllSongs().filter((s) => {
    if (state.selectedHarbor !== 'all' && s.harborId !== state.selectedHarbor) return false;
    if (state.selectedTag && !(s.tags || []).includes(state.selectedTag)) return false;
    if (!q) return true;
    const hay = [
      s.title,
      s.artist,
      s.harbor,
      s.quote,
      s.story,
      s.lyrics,
      s.meta,
      ...(s.tags || []),
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });
}

function getMoodSongs(mood) {
  const all = getAllSongs();
  return all.filter((s) => {
    if (mood.harborIds?.includes(s.harborId)) return true;
    if (mood.tags?.length && s.tags?.some((t) => mood.tags.includes(t))) return true;
    return false;
  });
}

function getDailyPickSong() {
  const all = state.githubSongs.length ? state.githubSongs : getAllSongs();
  if (!all.length) return null;
  const now = new Date();
  const seed = now.getFullYear() * 10000 + (now.getMonth() + 1) * 100 + now.getDate();
  return all[seed % all.length];
}

/* ---------- Rendering: Explore ---------- */
function renderHeaderStatus() {
  const total = getAllSongs().length;
  const cloudCount = state.cloudSongs.length;
  const localCount = state.localSongs.length;

  $('mobileSubCount').textContent = `${total} 首原創港灣作品`;
  $('heroSubtitle').textContent = `累了，就在這裡停一停 · 收錄 ${total} 首歌與原創港灣`;
  $('catalogTotalLabel').textContent = `共 ${total} 首`;

  const dot = $('cloudStatusDot');
  const label = $('cloudStatusLabel');
  const deskBadge = $('deskCloudBadge');

  if (state.cloudConnected) {
    dot.classList.add('cloud');
    label.textContent = `雲端已連線 (${cloudCount})`;
    deskBadge.textContent = `☁️ Supabase 已連線 · 雲端 ${cloudCount} 首`;
  } else {
    dot.classList.remove('cloud');
    label.textContent = localCount ? `本機試玩 (+${localCount})` : 'GitHub 90 首';
    deskBadge.textContent = `⚓ GitHub 90 首 + 本機試玩 (${localCount})`;
  }
}

function renderTodayPick() {
  const now = new Date();
  $('todayDateLabel').textContent = `${now.getMonth() + 1} 月 ${now.getDate()} 日`;
  const song = getDailyPickSong();
  const box = $('todayPickContainer');
  if (!song) {
    box.innerHTML = '';
    return;
  }
  const artStyle = song.coverUrl ? '' : `background:${song.coverGradient || '#2c3468'}`;
  box.innerHTML = `
    <div class="today-card">
      <div class="today-art" style="${artStyle}">
        ${song.coverUrl ? `<img src="${esc(song.coverUrl)}" alt="${esc(song.title)}">` : esc(song.harborEmoji || '⚓')}
      </div>
      <div class="today-info">
        <div class="today-badge">${esc(song.harbor)} · ${esc(song.duration || '')}</div>
        <div class="today-title">《${esc(song.title)}》</div>
        <p class="today-quote">${song.quote ? `「${esc(song.quote)}」` : esc(song.artist)}</p>
      </div>
      <div class="today-btns">
        <button class="btn-primary" id="todayPlayBtn" type="button" style="padding:8px 14px;font-size:13px;">▶ 播放</button>
        <button class="btn-ghost" id="todayLyricsBtn" type="button">歌詞</button>
      </div>
    </div>
  `;
  $('todayPlayBtn').addEventListener('click', () => {
    player.playSongInContext(song, getAllSongs());
  });
  $('todayLyricsBtn').addEventListener('click', () => {
    if (player.currentSong?.id !== song.id) {
      player.playSongInContext(song, getAllSongs());
    }
    openFullPlayer('lyrics');
  });
}

function renderMoods() {
  const strip = $('moodsStrip');
  strip.innerHTML = state.moods
    .map((m) => {
      const count = getMoodSongs(m).length;
      return `
        <button class="mood-card" data-mood-id="${esc(m.id)}" type="button">
          <span class="mood-emoji">${esc(m.emoji)}</span>
          <span class="mood-title">${esc(m.title)}</span>
          <span class="mood-sub">${esc(m.subtitle)} · ${count} 首</span>
        </button>
      `;
    })
    .join('');

  strip.querySelectorAll('.mood-card').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mood = state.moods.find((m) => m.id === btn.dataset.moodId);
      if (!mood) return;
      const list = getMoodSongs(mood);
      if (!list.length) {
        showToast('這個心情分類目前還沒有歌曲');
        return;
      }
      player.playSongInContext(list[0], list);
      showToast(`開始連播「${mood.title}」（${list.length} 首）`);
    });
  });
}

function renderHarborFilters() {
  const all = getAllSongs();
  const counts = {};
  all.forEach((s) => {
    counts[s.harborId] = (counts[s.harborId] || 0) + 1;
  });

  const chips = [
    `<button class="chip${state.selectedHarbor === 'all' ? ' active' : ''}" data-harbor="all" type="button">⚓ 全部港灣<span class="count">${all.length}</span></button>`,
    ...state.harbors
      .filter((h) => (counts[h.id] || 0) > 0 || h.id === 'indie')
      .map(
        (h) =>
          `<button class="chip${state.selectedHarbor === h.id ? ' active' : ''}" data-harbor="${esc(h.id)}" type="button">${esc(h.emoji)} ${esc(h.name)}<span class="count">${counts[h.id] || 0}</span></button>`
      ),
  ];

  const strip = $('harborFilterStrip');
  strip.innerHTML = chips.join('');
  strip.querySelectorAll('.chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedHarbor = btn.dataset.harbor;
      renderHarborFilters();
      renderSongCatalog();
    });
  });
}

function renderTagFilters() {
  const tagCounts = new Map();
  getAllSongs().forEach((s) => {
    (s.tags || []).forEach((t) => {
      tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
    });
  });
  const topTags = [...tagCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 22);

  const strip = $('tagFilterStrip');
  strip.innerHTML = topTags
    .map(
      ([tag, cnt]) =>
        `<button class="chip tag-chip${state.selectedTag === tag ? ' active' : ''}" data-tag="${esc(tag)}" type="button">#${esc(tag)}<span class="count">${cnt}</span></button>`
    )
    .join('');

  strip.querySelectorAll('.tag-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const t = btn.dataset.tag;
      state.selectedTag = state.selectedTag === t ? '' : t;
      renderTagFilters();
      renderSongCatalog();
    });
  });
}

function createSongCardHtml(song) {
  const isCurrent = player.currentSong?.id === song.id;
  const isFav = state.favorites.has(song.id);
  const isCached = player.isCached(song);
  const coverStyle = song.coverUrl ? '' : `background:${song.coverGradient || '#2c3468'}`;

  let sourceBadge = '';
  if (song.source === 'supabase') {
    sourceBadge = `<span class="source-tag">新創</span>`;
  } else if (song.source === 'local') {
    sourceBadge = `<span class="source-tag local">本機</span>`;
  }

  return `
    <article class="song-card${isCurrent ? ' is-playing' : ''}" data-song-id="${esc(song.id)}">
      <div class="song-cover" style="${coverStyle}" data-action="play">
        ${song.coverUrl ? `<img src="${esc(song.coverUrl)}" alt="${esc(song.title)}" loading="lazy">` : esc(song.harborEmoji || '⚓')}
        <div class="cover-play-overlay">
          ${
            isCurrent
              ? `<div class="eq-bars${player.isPlaying ? '' : ' paused'}"><span></span><span></span><span></span></div>`
              : '▶'
          }
        </div>
      </div>
      <div class="song-body" data-action="play">
        <div class="song-title-row">
          <h3 class="song-title">${esc(song.title)}</h3>
          ${sourceBadge}
          ${isCached ? `<span class="cached-badge" title="已離線快取">⬇</span>` : ''}
        </div>
        <div class="song-sub">${esc(song.artist)} · ${esc(song.harbor)}</div>
        ${song.quote ? `<div class="song-quote-line">「${esc(song.quote)}」</div>` : ''}
      </div>
      <div class="song-actions">
        ${song.duration ? `<span class="song-duration">${esc(song.duration)}</span>` : ''}
        <button class="icon-btn${isFav ? ' active' : ''}" data-action="fav" type="button" aria-label="收藏">${isFav ? '♥' : '♡'}</button>
        <button class="icon-btn" data-action="more" type="button" aria-label="更多操作">⋯</button>
      </div>
    </article>
  `;
}

function bindSongGridEvents(container, contextSongs) {
  container.querySelectorAll('.song-card').forEach((card) => {
    const song = contextSongs.find((s) => s.id === card.dataset.songId) || getSongById(card.dataset.songId);
    if (!song) return;

    card.querySelectorAll('[data-action="play"]').forEach((el) => {
      el.addEventListener('click', () => {
        if (player.currentSong?.id === song.id) {
          player.togglePlay();
        } else {
          player.playSongInContext(song, contextSongs);
        }
      });
    });

    card.querySelector('[data-action="fav"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleSongFavorite(song);
    });

    card.querySelector('[data-action="more"]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      openSongActionsModal(song, contextSongs);
    });
  });
}

function renderSongCatalog() {
  const list = getFilteredSongs();
  $('resultsCountLabel').textContent = `找到 ${list.length} 首`;
  const hasFilter = state.selectedHarbor !== 'all' || Boolean(state.selectedTag) || Boolean(state.searchQuery.trim());
  $('resetFilterBtn').style.display = hasFilter ? 'inline-flex' : 'none';

  const grid = $('songGrid');
  if (!list.length) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column:1/-1;">
        <span class="empty-icon">⚓</span>
        <div>沒有符合條件的歌曲，試試別的關鍵字或切換港灣。</div>
      </div>
    `;
    return;
  }
  grid.innerHTML = list.map(createSongCardHtml).join('');
  bindSongGridEvents(grid, list);
}

/* ---------- Rendering: Library ---------- */
function renderLibrary() {
  const host = $('libraryContent');
  const tab = state.activeLibTab;

  if (tab === 'favorites') {
    const songs = getAllSongs().filter((s) => state.favorites.has(s.id));
    if (!songs.length) {
      host.innerHTML = `<div class="empty-state"><span class="empty-icon">❤️</span><div>還沒有收藏歌曲，點任何一首歌旁的 ♡ 即可加入。</div></div>`;
      return;
    }
    host.innerHTML = `
      <div class="results-toolbar" style="margin-top:0;">
        <span>已收藏 ${songs.length} 首</span>
        <button class="btn-primary" id="libPlayAllBtn" type="button" style="padding:7px 14px;font-size:13px;">▶ 連播全部收藏</button>
      </div>
      <div class="song-grid" id="libSongsGrid">${songs.map(createSongCardHtml).join('')}</div>
    `;
    $('libPlayAllBtn').addEventListener('click', () => player.setQueue(songs, 0));
    bindSongGridEvents($('libSongsGrid'), songs);
    return;
  }

  if (tab === 'playlists') {
    if (!state.playlists.length) {
      host.innerHTML = `<div class="empty-state"><span class="empty-icon">📂</span><div>還沒有自建歌單，點右上角「＋ 新建歌單」建立專屬歌單吧！</div></div>`;
      return;
    }
    host.innerHTML = `<div class="playlist-grid">${state.playlists
      .map((pl) => {
        const validSongs = pl.songIds.map(getSongById).filter(Boolean);
        return `
          <div class="playlist-card" data-pl-id="${esc(pl.id)}">
            <div class="playlist-card-head">
              <div>
                <h3 class="playlist-name">${esc(pl.name)}</h3>
                <div class="field-hint">${validSongs.length} 首歌曲</div>
              </div>
              <button class="icon-btn btn-danger" data-pl-del="${esc(pl.id)}" type="button" title="刪除歌單">🗑</button>
            </div>
            <div style="display:flex;gap:8px;">
              <button class="btn-primary" data-pl-play="${esc(pl.id)}" type="button" style="flex:1;padding:8px 12px;font-size:13px;">▶ 播放</button>
              <button class="btn-ghost" data-pl-view="${esc(pl.id)}" type="button">檢視</button>
            </div>
          </div>
        `;
      })
      .join('')}</div>`;

    host.querySelectorAll('[data-pl-play]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pl = state.playlists.find((p) => p.id === btn.dataset.plPlay);
        const songs = (pl?.songIds || []).map(getSongById).filter(Boolean);
        if (!songs.length) {
          showToast('這個歌單還是空的，到任何歌曲點 ⋯ 即可加入');
          return;
        }
        player.setQueue(songs, 0);
      });
    });

    host.querySelectorAll('[data-pl-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pl = state.playlists.find((p) => p.id === btn.dataset.plView);
        if (pl) openPlaylistDetailModal(pl);
      });
    });

    host.querySelectorAll('[data-pl-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pl = state.playlists.find((p) => p.id === btn.dataset.plDel);
        if (!pl) return;
        state.playlists = libraryStore.deletePlaylist(pl.id);
        showToast(`已刪除歌單「${pl.name}」`);
        renderLibrary();
      });
    });
    return;
  }

  if (tab === 'cached') {
    const songs = getAllSongs().filter((s) => player.isCached(s));
    if (!songs.length) {
      host.innerHTML = `<div class="empty-state"><span class="empty-icon">⬇️</span><div>尚未離線快取歌曲。在任何歌曲選單或全螢幕播放器點 ⬇，快取後重聽完全不消耗流量！</div></div>`;
      return;
    }
    host.innerHTML = `
      <div class="results-toolbar" style="margin-top:0;">
        <span>已離線快取 ${songs.length} 首（重聽 0 流量）</span>
        <button class="btn-primary" id="libPlayCachedBtn" type="button" style="padding:7px 14px;font-size:13px;">▶ 離線連播</button>
      </div>
      <div class="song-grid" id="libCachedGrid">${songs.map(createSongCardHtml).join('')}</div>
    `;
    $('libPlayCachedBtn').addEventListener('click', () => player.setQueue(songs, 0));
    bindSongGridEvents($('libCachedGrid'), songs);
    return;
  }

  if (tab === 'history') {
    const songs = libraryStore.getHistory().map((h) => getSongById(h.id)).filter(Boolean);
    if (!songs.length) {
      host.innerHTML = `<div class="empty-state"><span class="empty-icon">🕒</span><div>還沒有播放紀錄，選一首歌開始停泊吧。</div></div>`;
      return;
    }
    host.innerHTML = `<div class="song-grid" id="libHistGrid">${songs.map(createSongCardHtml).join('')}</div>`;
    bindSongGridEvents($('libHistGrid'), songs);
    return;
  }

  if (tab === 'uploads') {
    const songs = [...state.cloudSongs, ...state.localSongs];
    if (!songs.length) {
      host.innerHTML = `<div class="empty-state"><span class="empty-icon">🎤</span><div>還沒有新創歌手上傳的歌曲，去「上傳」分頁發佈第一首作品吧！</div></div>`;
      return;
    }
    host.innerHTML = `<div class="song-grid" id="libUpGrid">${songs.map(createSongCardHtml).join('')}</div>`;
    bindSongGridEvents($('libUpGrid'), songs);
  }
}

/* ---------- Rendering: Upload Studio ---------- */
function renderUploadStudio() {
  const cfg = getAppConfig();
  const configured = isSupabaseConfigured(cfg);
  const banner = $('uploadStatusBanner');
  const authCard = $('authCard');
  const quotaCard = $('quotaCard');
  const modeMeta = $('uploadModeMeta');

  // Populate harbor dropdown once
  const harborSel = $('upHarbor');
  if (!harborSel.options.length && state.harbors.length) {
    harborSel.innerHTML = state.harbors
      .map((h) => `<option value="${esc(h.id)}"${h.id === 'indie' ? ' selected' : ''}>${esc(h.emoji)} ${esc(h.name)}</option>`)
      .join('');
  }

  if (!configured) {
    modeMeta.textContent = '本機試玩模式';
    banner.className = 'notice-banner';
    banner.innerHTML = `
      <strong>🎧 目前為「本機試玩上傳模式」</strong><br>
      你現在就能直接選擇手機或電腦的 MP3/M4A 音檔上傳試聽（儲存在這台裝置的瀏覽器內）。<br>
      若要開放所有新創歌手註冊登入、跨手機與網站即時同步，請到「<strong>安裝與設定</strong>」貼上免費的 Supabase 連線資訊即可一鍵升級！
    `;
    authCard.style.display = 'none';
    quotaCard.style.display = 'none';
  } else {
    modeMeta.textContent = 'Supabase 雲端模式';
    banner.className = 'notice-banner success';
    banner.innerHTML = `
      <strong>☁️ 已連線至 Supabase 免費雲端曲庫</strong><br>
      登入歌手帳號後上傳的歌曲，會自動儲存在 1 GB 免費雲端空間，網站與所有人的手機 App 都會即時同步聽到！
    `;

    // Quota Meter
    quotaCard.style.display = 'block';
    const usedMB = (state.cloudBytes / (1024 * 1024)).toFixed(1);
    const pct = Math.min(100, (state.cloudBytes / (1024 * 1024 * 1024)) * 100);
    $('quotaText').textContent = `${usedMB} MB / 1024 MB（目前 ${state.cloudSongs.length} 首）`;
    $('quotaFill').style.width = `${pct.toFixed(1)}%`;

    // Auth Card
    authCard.style.display = 'block';
    if (state.user) {
      const artistName = state.user.user_metadata?.artist_name || state.user.email;
      authCard.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
          <div>
            <div style="font-size:12px;color:var(--success);">✓ 已登入新創歌手帳號</div>
            <strong style="font-size:15px;">${esc(artistName)}</strong>
            <div class="field-hint">${esc(state.user.email)}</div>
          </div>
          <button class="btn-ghost" id="signOutBtn" type="button">登出</button>
        </div>
      `;
      if (!$('upArtist').value && state.user.user_metadata?.artist_name) {
        $('upArtist').value = state.user.user_metadata.artist_name;
      }
      $('signOutBtn').addEventListener('click', async () => {
        await signOutUser();
        state.user = null;
        showToast('已登出歌手帳號');
        renderUploadStudio();
      });
    } else {
      const isSignUp = state.authMode === 'signup';
      authCard.innerHTML = `
        <h3>${isSignUp ? '註冊新創歌手帳號' : '登入新創歌手帳號'}</h3>
        <p class="card-desc">登入後即可發布原創歌曲到雲端，並管理自己的作品。</p>
        <form id="authForm" class="form-grid">
          ${
            isSignUp
              ? `<div class="field"><label for="authArtist">歌手藝名</label><input class="input" id="authArtist" type="text" placeholder="你的音樂人名稱" required></div>`
              : ''
          }
          <div class="form-grid two-col">
            <div class="field"><label for="authEmail">Email</label><input class="input" id="authEmail" type="email" placeholder="singer@example.com" required></div>
            <div class="field"><label for="authPass">密碼（至少 6 碼）</label><input class="input" id="authPass" type="password" minlength="6" placeholder="••••••" required></div>
          </div>
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
            <button class="btn-primary" type="submit">${isSignUp ? '建立歌手帳號' : '登入'}</button>
            <button class="btn-ghost" id="toggleAuthModeBtn" type="button">${isSignUp ? '已有帳號？改用登入' : '還沒有帳號？免費註冊'}</button>
          </div>
        </form>
      `;
      $('toggleAuthModeBtn').addEventListener('click', () => {
        state.authMode = isSignUp ? 'signin' : 'signup';
        renderUploadStudio();
      });
      $('authForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = $('authEmail').value.trim();
        const pass = $('authPass').value;
        try {
          if (isSignUp) {
            const artist = $('authArtist').value.trim();
            const res = await signUpWithEmail(email, pass, artist);
            if (res.session) {
              state.user = res.user;
              showToast('註冊並登入成功！開始上傳你的第一首歌吧 🎤');
            } else {
              showToast('註冊成功！請到信箱點擊驗證連結後再登入');
            }
          } else {
            state.user = await signInWithEmail(email, pass);
            showToast('歡迎回來，已登入歌手帳號 🎤');
          }
          renderUploadStudio();
        } catch (err) {
          showToast(err?.message || '帳號驗證失敗', 'error');
        }
      });
    }
  }

  // Render uploaded songs list
  const uploaded = [...state.cloudSongs, ...state.localSongs];
  $('uploadedManageCount').textContent = `${uploaded.length} 首`;
  const manageList = $('uploadedManageList');
  if (!uploaded.length) {
    manageList.innerHTML = `<div class="empty-state" style="grid-column:1/-1;"><span class="empty-icon">🎤</span><div>還沒有新上傳的作品，使用上方表單發布你的第一首創作吧！</div></div>`;
  } else {
    manageList.innerHTML = uploaded.map(createSongCardHtml).join('');
    bindSongGridEvents(manageList, uploaded);
  }
}

/* ---------- Rendering: Player UI ---------- */
function renderPlayerUI() {
  const song = player.currentSong;
  const mini = $('miniPlayer');

  if (!song) {
    mini.classList.add('empty');
    return;
  }
  mini.classList.remove('empty');

  // Mini Player
  const miniArt = $('miniArt');
  if (song.coverUrl) {
    miniArt.style.background = '';
    miniArt.innerHTML = `<img src="${esc(song.coverUrl)}" alt="${esc(song.title)}">`;
  } else {
    miniArt.style.background = song.coverGradient || '#2c3468';
    miniArt.textContent = song.harborEmoji || '⚓';
  }
  $('miniTitle').textContent = song.title;
  $('miniSub').textContent = `${song.artist} · ${song.harbor}`;
  $('miniPlayBtn').textContent = player.isLoading ? '…' : player.isPlaying ? '⏸' : '▶';

  // Full-Screen Player
  const fpArtWrap = $('fpArtWrap');
  fpArtWrap.classList.toggle('playing', player.isPlaying);
  if (song.coverUrl) {
    fpArtWrap.style.background = '';
    fpArtWrap.innerHTML = `<img src="${esc(song.coverUrl)}" alt="${esc(song.title)}">`;
  } else {
    fpArtWrap.style.background = song.coverGradient || '#2c3468';
    fpArtWrap.innerHTML = `
      <span>${esc(song.harborEmoji || '⚓')}</span>
      <svg class="fp-wave-svg" viewBox="0 0 400 80" preserveAspectRatio="none">
        <path d="M0,45 Q100,10 200,45 T400,45 L400,80 L0,80 Z" fill="#f7efdd"/>
      </svg>
    `;
  }

  $('fpTitle').textContent = song.title;
  $('fpArtist').textContent = `${song.artist} · ${song.harbor}`;
  $('fpQuote').textContent = song.quote ? `「${song.quote}」` : '';
  $('fpStory').textContent = song.story || '';
  $('fpStory').style.display = song.story ? 'block' : 'none';
  $('fpLyricsText').textContent = song.lyrics || '這首歌尚未填寫歌詞。';
  $('fpLyricsText').style.fontSize = `${Math.round(15 * state.lyricsScale)}px`;

  $('fpPlayBtn').textContent = player.isLoading ? '…' : player.isPlaying ? '⏸' : '▶';

  const isFav = state.favorites.has(song.id);
  const favBtn = $('fpFavBtn');
  favBtn.textContent = isFav ? '♥' : '♡';
  favBtn.classList.toggle('active', isFav);

  const isCached = player.isCached(song);
  const cacheBtn = $('fpCacheBtn');
  cacheBtn.textContent = isCached ? '✓' : '⬇';
  cacheBtn.classList.toggle('active', isCached);
  cacheBtn.title = isCached ? '已離線快取（點擊移除）' : '離線快取此歌曲';

  // Playback mode
  const modeObj = PLAYBACK_MODES.find((m) => m.id === player.mode) || PLAYBACK_MODES[0];
  $('fpModeIcon').textContent = MODE_ICONS[modeObj.id] || '🔁';
  $('fpModeLabel').textContent = modeObj.label;
  $('fpModeBtn').classList.toggle('active', player.mode !== 'sequence');

  // Speed
  $('fpSpeedLabel').textContent = `${player.rate}x`;
  $('fpSpeedBtn').classList.toggle('active', player.rate !== 1);

  // A-B Loop
  const abBtn = $('fpABBtn');
  if (player.abLoop.a !== null && player.abLoop.b !== null) {
    $('fpABLabel').textContent = `${formatTime(player.abLoop.a)}–${formatTime(player.abLoop.b)}`;
    abBtn.classList.add('active');
  } else if (player.abLoop.a !== null) {
    $('fpABLabel').textContent = `A: ${formatTime(player.abLoop.a)}`;
    abBtn.classList.add('active');
  } else {
    $('fpABLabel').textContent = 'A-B 循環';
    abBtn.classList.remove('active');
  }

  // Sleep Timer
  renderSleepLabel();

  // Volume
  $('fpVolume').value = Math.round((player.muted ? 0 : player.volume) * 100);
  $('fpMuteBtn').textContent = player.muted || player.volume === 0 ? '🔇' : player.volume < 0.45 ? '🔉' : '🔊';

  // Queue position
  $('fpQueuePos').textContent = player.queue.length
    ? `${player.currentIndex + 1} / ${player.queue.length}`
    : '';
}

function renderSleepLabel() {
  const sleepBtn = $('fpSleepBtn');
  if (player.sleepAfterTrack) {
    $('fpSleepLabel').textContent = '播完這首';
    sleepBtn.classList.add('active');
  } else if (player.sleepEndAt) {
    $('fpSleepLabel').textContent = formatTime(player.getSleepRemainingSec());
    sleepBtn.classList.add('active');
  } else {
    $('fpSleepLabel').textContent = '睡眠定時';
    sleepBtn.classList.remove('active');
  }
}

function renderProgressUI(currentTime, duration) {
  const pct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  $('miniProgressFill').style.width = `${pct}%`;
  if (!state.seeking) {
    $('fpSeek').value = Math.round(pct * 10);
  }
  $('fpCurTime').textContent = formatTime(currentTime);
  $('fpDurTime').textContent = duration > 0 ? formatTime(duration) : player.currentSong?.duration || '0:00';

  const abBar = $('abMarkerBar');
  if (duration > 0 && player.abLoop.a !== null && player.abLoop.b !== null) {
    const leftPct = (player.abLoop.a / duration) * 100;
    const widthPct = ((player.abLoop.b - player.abLoop.a) / duration) * 100;
    abBar.style.display = 'block';
    abBar.style.left = `${leftPct}%`;
    abBar.style.width = `${Math.max(1, widthPct)}%`;
  } else {
    abBar.style.display = 'none';
  }
}

function renderQueueDrawer() {
  $('queueDrawerTitle').textContent = `待播佇列（${player.queue.length} 首）`;
  const body = $('queueListBody');
  if (!player.queue.length) {
    body.innerHTML = `<div class="empty-state">待播佇列是空的，點選任何一首歌即可開始播放。</div>`;
    return;
  }
  body.innerHTML = player.queue
    .map((s, idx) => {
      const isCur = idx === player.currentIndex;
      return `
        <div class="queue-row${isCur ? ' current' : ''}">
          <div class="queue-idx">${isCur ? '♪' : idx + 1}</div>
          <div class="queue-info" data-q-jump="${idx}">
            <div class="queue-title">${esc(s.title)}</div>
            <div class="queue-sub">${esc(s.artist)} · ${esc(s.harbor)}</div>
          </div>
          <button class="icon-btn" data-q-up="${idx}" type="button" title="上移" ${idx === 0 ? 'disabled style="opacity:.3"' : ''}>↑</button>
          <button class="icon-btn" data-q-down="${idx}" type="button" title="下移" ${idx === player.queue.length - 1 ? 'disabled style="opacity:.3"' : ''}>↓</button>
          <button class="icon-btn" data-q-rm="${idx}" type="button" title="移除">✕</button>
        </div>
      `;
    })
    .join('');

  body.querySelectorAll('[data-q-jump]').forEach((el) => {
    el.addEventListener('click', () => player.jumpToQueueIndex(Number(el.dataset.qJump)));
  });
  body.querySelectorAll('[data-q-up]').forEach((el) => {
    el.addEventListener('click', () => {
      const i = Number(el.dataset.qUp);
      player.moveQueueItem(i, i - 1);
    });
  });
  body.querySelectorAll('[data-q-down]').forEach((el) => {
    el.addEventListener('click', () => {
      const i = Number(el.dataset.qDown);
      player.moveQueueItem(i, i + 1);
    });
  });
  body.querySelectorAll('[data-q-rm]').forEach((el) => {
    el.addEventListener('click', () => player.removeFromQueue(Number(el.dataset.qRm)));
  });
}

function renderSettingsInfo() {
  const cfg = getAppConfig();
  $('cfgUrl').value = cfg.supabaseUrl;
  $('cfgKey').value = cfg.supabaseAnonKey;
  $('cacheStatsText').textContent = `目前已離線快取 ${player.cachedUrls.size} 首歌曲（快取後重聽完全不消耗雲端流量）。`;
}

/* ---------- Modals & Actions ---------- */
function openFullPlayer(view = 'art') {
  if (!player.currentSong) return;
  state.fpView = view;
  $('fpArtPane').classList.toggle('hidden', view === 'lyrics');
  $('fpLyricsPane').classList.toggle('active', view === 'lyrics');
  $('fpTabArt').classList.toggle('active', view === 'art');
  $('fpTabLyrics').classList.toggle('active', view === 'lyrics');
  $('fullPlayer').classList.add('open');
}

function closeFullPlayer() {
  $('fullPlayer').classList.remove('open');
}

function openActionModal(title, html, onBind) {
  $('actionModalTitle').textContent = title;
  const body = $('actionModalBody');
  body.innerHTML = html;
  $('actionModal').classList.add('open');
  onBind?.(body);
}

function closeActionModal() {
  $('actionModal').classList.remove('open');
}

function toggleSongFavorite(song) {
  const { added, favorites } = libraryStore.toggleFavorite(song.id);
  state.favorites = favorites;
  showToast(added ? `已收藏《${song.title}》❤️` : `已取消收藏《${song.title}》`);
  refreshAllSongViews();
}

function shareSong(song) {
  const shareUrl = `${window.location.origin}${window.location.pathname}?song=${encodeURIComponent(song.id)}`;
  const text = `來聽聽《${song.title}》— ${song.artist}${song.quote ? `「${song.quote}」` : ''}`;
  if (navigator.share) {
    navigator.share({ title: `《${song.title}》｜旅人停泊的歌`, text, url: shareUrl }).catch(() => {});
  } else if (navigator.clipboard) {
    navigator.clipboard.writeText(`${text}\n${shareUrl}`).then(() => {
      showToast('已複製歌曲分享連結 ✓');
    });
  } else {
    showToast(shareUrl);
  }
}

function openSongActionsModal(song, contextSongs) {
  const isCached = player.isCached(song);
  const canDelete =
    song.source === 'local' ||
    (song.source === 'supabase' && state.user && song.userId === state.user.id);

  openActionModal(
    `《${song.title}》`,
    `
      <div style="display:flex;flex-direction:column;gap:8px;">
        <button class="btn-ghost" data-act="play" style="justify-content:flex-start;padding:12px;">▶ 立即播放</button>
        <button class="btn-ghost" data-act="next" style="justify-content:flex-start;padding:12px;">⏭ 插播為下一首</button>
        <button class="btn-ghost" data-act="queue" style="justify-content:flex-start;padding:12px;">➕ 加入待播佇列</button>
        <button class="btn-ghost" data-act="playlist" style="justify-content:flex-start;padding:12px;">📂 加入自建歌單</button>
        <button class="btn-ghost" data-act="lyrics" style="justify-content:flex-start;padding:12px;">📜 查看完整歌詞與故事</button>
        <button class="btn-ghost" data-act="cache" style="justify-content:flex-start;padding:12px;">${isCached ? '🗑️ 移除離線快取' : '⬇️ 離線快取（重聽 0 流量）'}</button>
        <button class="btn-ghost" data-act="share" style="justify-content:flex-start;padding:12px;">↗ 分享這首歌</button>
        ${canDelete ? `<button class="btn-ghost btn-danger" data-act="delete" style="justify-content:flex-start;padding:12px;">🗑️ 刪除這首上傳作品</button>` : ''}
      </div>
    `,
    (body) => {
      body.querySelector('[data-act="play"]').onclick = () => {
        closeActionModal();
        player.playSongInContext(song, contextSongs || getAllSongs());
      };
      body.querySelector('[data-act="next"]').onclick = () => {
        closeActionModal();
        player.playNext(song);
      };
      body.querySelector('[data-act="queue"]').onclick = () => {
        closeActionModal();
        player.addToQueue(song);
      };
      body.querySelector('[data-act="playlist"]').onclick = () => {
        openAddToPlaylistModal(song);
      };
      body.querySelector('[data-act="lyrics"]').onclick = () => {
        closeActionModal();
        if (player.currentSong?.id !== song.id) {
          player.playSongInContext(song, contextSongs || getAllSongs());
        }
        openFullPlayer('lyrics');
      };
      body.querySelector('[data-act="cache"]').onclick = async () => {
        closeActionModal();
        try {
          if (isCached) await player.uncacheSong(song);
          else await player.cacheSong(song);
        } catch (err) {
          showToast(err?.message || '快取失敗', 'error');
        }
      };
      body.querySelector('[data-act="share"]').onclick = () => {
        closeActionModal();
        shareSong(song);
      };
      body.querySelector('[data-act="delete"]')?.addEventListener('click', async () => {
        closeActionModal();
        await handleDeleteUploadedSong(song);
      });
    }
  );
}

function openAddToPlaylistModal(song) {
  openActionModal(
    `將《${song.title}》加入歌單`,
    `
      <div style="display:flex;gap:8px;margin-bottom:14px;">
        <input class="input" id="quickPlName" type="text" placeholder="或直接輸入新歌單名稱…">
        <button class="btn-primary" id="quickPlCreate" type="button" style="white-space:nowrap;">建立並加入</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px;" id="plPickList">
        ${
          state.playlists.length
            ? state.playlists
                .map(
                  (pl) =>
                    `<button class="btn-ghost" data-pick-pl="${esc(pl.id)}" style="justify-content:space-between;padding:12px;">
                      <span>📂 ${esc(pl.name)}</span>
                      <span class="field-hint">${pl.songIds.length} 首</span>
                    </button>`
                )
                .join('')
            : `<div class="field-hint" style="text-align:center;padding:12px;">目前還沒有自建歌單，直接在上方建立一個吧！</div>`
        }
      </div>
    `,
    (body) => {
      body.querySelector('#quickPlCreate').onclick = () => {
        const name = body.querySelector('#quickPlName').value.trim();
        if (!name) return;
        const pl = libraryStore.createPlaylist(name);
        if (pl) {
          libraryStore.addSongToPlaylist(pl.id, song.id);
          state.playlists = libraryStore.getPlaylists();
          showToast(`已建立歌單「${pl.name}」並加入《${song.title}》`);
          closeActionModal();
          renderLibrary();
        }
      };
      body.querySelectorAll('[data-pick-pl]').forEach((btn) => {
        btn.onclick = () => {
          const added = libraryStore.addSongToPlaylist(btn.dataset.pickPl, song.id);
          state.playlists = libraryStore.getPlaylists();
          showToast(added ? `已加入歌單 ✓` : '這首歌已經在該歌單裡了');
          closeActionModal();
          renderLibrary();
        };
      });
    }
  );
}

function openPlaylistDetailModal(pl) {
  const songs = pl.songIds.map(getSongById).filter(Boolean);
  openActionModal(
    `📂 ${pl.name}（${songs.length} 首）`,
    songs.length
      ? `<div style="display:flex;flex-direction:column;gap:8px;">
          <button class="btn-primary" id="plModalPlayAll" type="button" style="margin-bottom:6px;">▶ 連播此歌單</button>
          ${songs
            .map(
              (s) => `
              <div class="queue-row">
                <div class="queue-info" data-pl-play-song="${esc(s.id)}">
                  <div class="queue-title">${esc(s.title)}</div>
                  <div class="queue-sub">${esc(s.artist)} · ${esc(s.harbor)}</div>
                </div>
                <button class="icon-btn btn-danger" data-pl-rm-song="${esc(s.id)}" type="button" title="從歌單移除">✕</button>
              </div>`
            )
            .join('')}
        </div>`
      : `<div class="empty-state">歌單內還沒有歌曲，到任何歌曲點 ⋯ 選擇「加入自建歌單」。</div>`,
    (body) => {
      body.querySelector('#plModalPlayAll')?.addEventListener('click', () => {
        closeActionModal();
        player.setQueue(songs, 0);
      });
      body.querySelectorAll('[data-pl-play-song]').forEach((el) => {
        el.onclick = () => {
          const s = songs.find((x) => x.id === el.dataset.plPlaySong);
          if (s) {
            closeActionModal();
            player.playSongInContext(s, songs);
          }
        };
      });
      body.querySelectorAll('[data-pl-rm-song]').forEach((btn) => {
        btn.onclick = () => {
          libraryStore.removeSongFromPlaylist(pl.id, btn.dataset.plRmSong);
          state.playlists = libraryStore.getPlaylists();
          const updated = state.playlists.find((p) => p.id === pl.id);
          renderLibrary();
          if (updated) openPlaylistDetailModal(updated);
        };
      });
    }
  );
}

function openSleepTimerModal() {
  const options = [
    { val: 'off', label: '關閉睡眠定時' },
    { val: 'end-of-track', label: '🎵 播完目前這首歌自動停泊' },
    { val: '10', label: '🌙 10 分鐘後暫停' },
    { val: '20', label: '🌙 20 分鐘後暫停' },
    { val: '30', label: '🌙 30 分鐘後暫停' },
    { val: '60', label: '🌙 60 分鐘後暫停' },
  ];
  openActionModal(
    '睡眠定時停泊',
    `<div style="display:flex;flex-direction:column;gap:8px;">
      ${options.map((o) => `<button class="btn-ghost" data-sleep="${o.val}" style="justify-content:flex-start;padding:12px;">${o.label}</button>`).join('')}
    </div>`,
    (body) => {
      body.querySelectorAll('[data-sleep]').forEach((btn) => {
        btn.onclick = () => {
          player.setSleepTimer(btn.dataset.sleep);
          closeActionModal();
        };
      });
    }
  );
}

/* ---------- Upload & Delete Logic ---------- */
async function handleDeleteUploadedSong(song) {
  try {
    if (song.source === 'local') {
      await localUploadStore.deleteSong(song.id);
      state.localSongs = await localUploadStore.listSongs();
    } else if (song.source === 'supabase') {
      await deleteCloudSong(song);
      await loadCloudSongs();
    }
    showToast(`已刪除《${song.title}》`);
    refreshAllSongViews();
  } catch (err) {
    showToast(err?.message || '刪除失敗', 'error');
  }
}

function bindUploadForm() {
  const dropzone = $('audioDropzone');
  const fileInput = $('audioFileInput');
  const preview = $('uploadPreviewAudio');

  const handleFilePicked = async (file) => {
    if (!file) return;
    const cfg = getAppConfig();
    const maxBytes = cfg.maxAudioSizeMB * 1024 * 1024;
    if (file.size > maxBytes) {
      showToast(`音檔大小 ${(file.size / 1048576).toFixed(1)} MB 超過 ${cfg.maxAudioSizeMB} MB 上限，請壓成 MP3/M4A 再上傳`, 'error');
      return;
    }
    state.selectedAudioFile = file;
    $('audioDropLabel').textContent = `✓ 已選擇：${file.name}（${(file.size / 1048576).toFixed(2)} MB）`;
    const dur = await extractAudioDuration(file);
    state.selectedAudioDuration = dur;
    $('audioFileMeta').textContent = dur ? `偵測歌曲長度：${dur}` : '音檔已就緒';
    preview.src = URL.createObjectURL(file);
    preview.style.display = 'block';
    if (!$('upTitle').value) {
      $('upTitle').value = file.name.replace(/\.[^.]+$/, '').replace(/^\d+[-_\s]*/, '');
    }
  };

  dropzone.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', (e) => handleFilePicked(e.target.files?.[0]));
  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
    handleFilePicked(e.dataTransfer.files?.[0]);
  });

  $('uploadResetBtn').addEventListener('click', () => {
    state.selectedAudioFile = null;
    state.selectedAudioDuration = '';
    $('audioDropLabel').textContent = '🎵 點擊選擇或拖曳 MP3 / M4A 音檔（≤ 10 MB）';
    $('audioFileMeta').textContent = '會自動偵測歌曲長度';
    preview.style.display = 'none';
    preview.removeAttribute('src');
  });

  $('uploadForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.selectedAudioFile) {
      showToast('請先選擇要上傳的 MP3 / M4A 音檔', 'error');
      return;
    }

    const title = $('upTitle').value.trim();
    const artist = $('upArtist').value.trim();
    if (!title || !artist) {
      showToast('請填寫歌曲名稱與歌手名稱', 'error');
      return;
    }

    const harborId = $('upHarbor').value || 'indie';
    const harborObj = state.harbors.find((h) => h.id === harborId) || state.harbors[state.harbors.length - 1];
    const tags = $('upTags')
      .value.split(/[\s,，#]+/)
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 8);

    const payload = {
      file: state.selectedAudioFile,
      coverFile: $('upCoverInput').files?.[0] || null,
      title,
      artist,
      harborId: harborObj.id,
      harbor: harborObj.name,
      harborEmoji: harborObj.emoji,
      coverGradient: harborObj.gradient,
      quote: $('upQuote').value.trim(),
      story: $('upStory').value.trim(),
      lyrics: $('upLyrics').value.trim(),
      duration: state.selectedAudioDuration,
      tags,
      meta: $('upMeta').value.trim() || `演唱：${artist}`,
    };

    const progressWrap = $('uploadProgressWrap');
    const submitBtn = $('uploadSubmitBtn');
    const setProgress = (pct, msg) => {
      progressWrap.classList.add('active');
      $('uploadProgressBar').style.width = `${pct}%`;
      $('uploadProgressPct').textContent = `${pct}%`;
      $('uploadProgressLabel').textContent = msg;
    };

    submitBtn.disabled = true;
    try {
      let createdSongId = null;
      if (isSupabaseConfigured()) {
        if (!state.user) {
          throw new Error('請先在上方登入或註冊新創歌手帳號，再上傳到雲端');
        }
        const inserted = await uploadCloudSong(payload, setProgress);
        createdSongId = `sb-${inserted.id}`;
        await loadCloudSongs();
      } else {
        setProgress(40, '正在儲存到本機試玩曲庫…');
        const coverBlob = payload.coverFile ? await compressCoverImage(payload.coverFile) : null;
        const id = `local-${Date.now()}`;
        await localUploadStore.saveSong({
          id,
          title: payload.title,
          artist: payload.artist,
          harborId: payload.harborId,
          harbor: payload.harbor,
          harborEmoji: payload.harborEmoji,
          coverGradient: payload.coverGradient,
          quote: payload.quote,
          story: payload.story,
          lyrics: payload.lyrics,
          duration: payload.duration,
          tags: payload.tags,
          meta: payload.meta,
          audioBlob: payload.file,
          coverBlob,
          audioSizeBytes: payload.file.size,
          createdAt: Date.now(),
        });
        setProgress(100, '已加入本機曲庫！');
        createdSongId = id;
        state.localSongs = await localUploadStore.listSongs();
      }

      $('uploadForm').reset();
      $('uploadResetBtn').click();
      refreshAllSongViews();
      showToast(`🎉《${title}》發布成功！`);

      const newSong = getSongById(createdSongId);
      if (newSong) {
        player.playSongInContext(newSong, getAllSongs());
      }
    } catch (err) {
      showToast(err?.message || '上傳失敗，請稍後再試', 'error');
    } finally {
      submitBtn.disabled = false;
      setTimeout(() => progressWrap.classList.remove('active'), 1400);
    }
  });
}

/* ---------- Navigation & Refresh ---------- */
function switchTab(tabId) {
  state.activeTab = tabId;
  document.querySelectorAll('.view-panel').forEach((el) => {
    el.classList.toggle('active', el.id === `view-${tabId}`);
  });
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabId);
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (tabId === 'library') renderLibrary();
  if (tabId === 'upload') renderUploadStudio();
  if (tabId === 'settings') renderSettingsInfo();
}

function refreshAllSongViews() {
  renderHeaderStatus();
  renderTodayPick();
  renderMoods();
  renderHarborFilters();
  renderTagFilters();
  renderSongCatalog();
  renderPlayerUI();
  renderQueueDrawer();
  if (state.activeTab === 'library') renderLibrary();
  if (state.activeTab === 'upload') renderUploadStudio();
  if (state.activeTab === 'settings') renderSettingsInfo();
}

/* ---------- Data Loading ---------- */
async function loadCloudSongs() {
  if (!isSupabaseConfigured()) {
    state.cloudSongs = [];
    state.cloudBytes = 0;
    state.cloudConnected = false;
    return;
  }
  try {
    const res = await fetchCloudSongs();
    state.cloudSongs = res.songs;
    state.cloudBytes = res.totalBytes;
    state.cloudConnected = res.connected;
  } catch (err) {
    state.cloudConnected = false;
    showToast(`無法連線 Supabase：${err?.message || '請檢查 URL / Key 與資料表'}`, 'error');
  }
}

async function initAuthAndCloud() {
  resetSupabaseClient();
  if (!isSupabaseConfigured()) {
    state.user = null;
    state.cloudConnected = false;
    state.cloudSongs = [];
    return;
  }
  try {
    state.user = await getSupabaseUser();
    await subscribeAuth((u) => {
      state.user = u;
      renderUploadStudio();
    });
  } catch {
    state.user = null;
  }
  await loadCloudSongs();
}

/* ---------- Global Event Bindings ---------- */
function bindControls() {
  // Tab navigation
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  $('cloudStatusBtn').addEventListener('click', () => switchTab('settings'));
  $('heroUploadJumpBtn').addEventListener('click', () => switchTab('upload'));

  // Hero quick play
  $('heroShuffleBtn').addEventListener('click', () => {
    player.playShuffleAll(getAllSongs());
    showToast('已開啟隨機連播・一直聽 ⚓');
  });
  $('heroRandomBtn').addEventListener('click', () => {
    const all = getAllSongs();
    if (!all.length) return;
    const pick = all[Math.floor(Math.random() * all.length)];
    player.playSongInContext(pick, all);
    showToast(`🎲 為你停泊在《${pick.title}》`);
  });

  // Search & filter controls
  const searchInput = $('searchInput');
  const searchClear = $('searchClearBtn');
  searchInput.addEventListener('input', () => {
    state.searchQuery = searchInput.value;
    searchClear.classList.toggle('visible', Boolean(state.searchQuery));
    renderSongCatalog();
  });
  searchClear.addEventListener('click', () => {
    searchInput.value = '';
    state.searchQuery = '';
    searchClear.classList.remove('visible');
    renderSongCatalog();
  });
  $('resetFilterBtn').addEventListener('click', () => {
    state.selectedHarbor = 'all';
    state.selectedTag = '';
    state.searchQuery = '';
    searchInput.value = '';
    searchClear.classList.remove('visible');
    renderHarborFilters();
    renderTagFilters();
    renderSongCatalog();
  });
  $('playFilteredBtn').addEventListener('click', () => {
    const list = getFilteredSongs();
    if (!list.length) return;
    player.setQueue(list, 0);
    showToast(`開始連播目前列表（${list.length} 首）`);
  });

  // Library tabs & new playlist
  $('libraryTabs').querySelectorAll('.seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeLibTab = btn.dataset.lib;
      $('libraryTabs').querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
      renderLibrary();
    });
  });

  $('newPlaylistBtn').addEventListener('click', () => {
    openActionModal(
      '建立新歌單',
      `
        <form id="createPlForm" class="form-grid">
          <div class="field">
            <label for="newPlInput">歌單名稱</label>
            <input class="input" id="newPlInput" type="text" maxlength="40" placeholder="例如：深夜慢跑歌單" required>
          </div>
          <button class="btn-primary" type="submit">建立歌單</button>
        </form>
      `,
      (body) => {
        body.querySelector('#createPlForm').onsubmit = (e) => {
          e.preventDefault();
          const name = body.querySelector('#newPlInput').value.trim();
          const pl = libraryStore.createPlaylist(name);
          if (pl) {
            state.playlists = libraryStore.getPlaylists();
            state.activeLibTab = 'playlists';
            $('libraryTabs').querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.lib === 'playlists'));
            renderLibrary();
            closeActionModal();
            showToast(`已建立歌單「${pl.name}」`);
          }
        };
      }
    );
  });

  // Mini Player
  $('miniOpenFullBtn').addEventListener('click', () => openFullPlayer('art'));
  $('miniPlayBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    player.togglePlay();
  });
  $('miniNextBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    player.next(false);
  });
  $('miniQueueBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    $('queueDrawer').classList.add('open');
  });

  // Full-Screen Player
  $('fpCloseBtn').addEventListener('click', closeFullPlayer);
  $('fpTabArt').addEventListener('click', () => openFullPlayer('art'));
  $('fpTabLyrics').addEventListener('click', () => openFullPlayer('lyrics'));
  $('fpQueueBtn').addEventListener('click', () => $('queueDrawer').classList.add('open'));

  $('lyricsSmallerBtn').addEventListener('click', () => {
    state.lyricsScale = Math.max(0.8, Number((state.lyricsScale - 0.1).toFixed(2)));
    libraryStore.updatePrefs({ lyricsScale: state.lyricsScale });
    renderPlayerUI();
  });
  $('lyricsLargerBtn').addEventListener('click', () => {
    state.lyricsScale = Math.min(1.6, Number((state.lyricsScale + 0.1).toFixed(2)));
    libraryStore.updatePrefs({ lyricsScale: state.lyricsScale });
    renderPlayerUI();
  });
  $('lyricsCopyBtn').addEventListener('click', () => {
    const song = player.currentSong;
    if (!song?.lyrics) return;
    navigator.clipboard?.writeText(`《${song.title}》— ${song.artist}\n\n${song.lyrics}`).then(() => {
      showToast('已複製完整歌詞 ✓');
    });
  });

  $('fpFavBtn').addEventListener('click', () => {
    if (player.currentSong) toggleSongFavorite(player.currentSong);
  });
  $('fpAddPlBtn').addEventListener('click', () => {
    if (player.currentSong) openAddToPlaylistModal(player.currentSong);
  });
  $('fpCacheBtn').addEventListener('click', async () => {
    const song = player.currentSong;
    if (!song) return;
    try {
      if (player.isCached(song)) await player.uncacheSong(song);
      else await player.cacheSong(song);
    } catch (err) {
      showToast(err?.message || '快取失敗', 'error');
    }
  });
  $('fpShareBtn').addEventListener('click', () => {
    if (player.currentSong) shareSong(player.currentSong);
  });

  // Seek bar
  const seekEl = $('fpSeek');
  seekEl.addEventListener('input', () => {
    state.seeking = true;
    const dur = player.audio.duration || 0;
    const target = (Number(seekEl.value) / 1000) * dur;
    $('fpCurTime').textContent = formatTime(target);
  });
  seekEl.addEventListener('change', () => {
    const dur = player.audio.duration || 0;
    player.seek((Number(seekEl.value) / 1000) * dur);
    state.seeking = false;
  });

  // Transport controls
  $('fpPlayBtn').addEventListener('click', () => player.togglePlay());
  $('fpPrevBtn').addEventListener('click', () => player.prev());
  $('fpNextBtn').addEventListener('click', () => player.next(false));
  $('fpBack15Btn').addEventListener('click', () => player.seekBy(-15));
  $('fpFwd15Btn').addEventListener('click', () => player.seekBy(15));
  $('fpStopBtn').addEventListener('click', () => {
    player.stop();
    showToast('已停泊休息 ⚓');
  });

  // Utility controls
  $('fpModeBtn').addEventListener('click', () => player.cycleMode());
  $('fpSpeedBtn').addEventListener('click', () => {
    const idx = SPEED_OPTIONS.indexOf(player.rate);
    const nextRate = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
    player.setRate(nextRate);
    showToast(`播放速度：${nextRate}x`);
  });
  $('fpABBtn').addEventListener('click', () => player.toggleABStep());
  $('fpSleepBtn').addEventListener('click', openSleepTimerModal);

  $('fpVolume').addEventListener('input', (e) => {
    player.setVolume(Number(e.target.value) / 100);
  });
  $('fpMuteBtn').addEventListener('click', () => player.toggleMute());

  // Queue Drawer
  $('queueCloseBtn').addEventListener('click', () => $('queueDrawer').classList.remove('open'));
  $('queueDrawer').addEventListener('click', (e) => {
    if (e.target === $('queueDrawer')) $('queueDrawer').classList.remove('open');
  });
  $('queueShuffleNowBtn').addEventListener('click', () => {
    if (!player.queue.length) return;
    const current = player.currentSong;
    const rest = player.queue.filter((_, idx) => idx !== player.currentIndex);
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    player.queue = current ? [current, ...rest] : rest;
    player.currentIndex = 0;
    renderQueueDrawer();
    renderPlayerUI();
    showToast('已將待播佇列重新洗牌 🔀');
  });

  // Action modal close
  $('actionModalClose').addEventListener('click', closeActionModal);
  $('actionModal').addEventListener('click', (e) => {
    if (e.target === $('actionModal')) closeActionModal();
  });

  // Settings: Supabase Config Form
  $('supabaseConfigForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    saveConfigOverride($('cfgUrl').value, $('cfgKey').value);
    await initAuthAndCloud();
    refreshAllSongViews();
    if (state.cloudConnected) {
      showToast('☁️ Supabase 雲端連線成功！已同步歌曲列表');
    } else if (!isSupabaseConfigured()) {
      showToast('已回復為本機試玩模式');
    }
  });

  $('cfgClearBtn').addEventListener('click', async () => {
    saveConfigOverride('', '');
    await initAuthAndCloud();
    refreshAllSongViews();
    showToast('已清除測試連線設定，回復本機試玩模式');
  });

  // Settings: Cache & Backup
  $('clearCacheBtn').addEventListener('click', async () => {
    await player.clearAudioCache();
    renderSettingsInfo();
    refreshAllSongViews();
  });

  $('exportBackupBtn').addEventListener('click', () => {
    const json = libraryStore.exportBackup();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `traveler-songs-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('已匯出收藏與歌單備份檔 ✓');
  });

  $('importBackupInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const res = libraryStore.importBackup(text);
      state.favorites = libraryStore.getFavorites();
      state.playlists = libraryStore.getPlaylists();
      refreshAllSongViews();
      showToast(`已匯入 ${res.favoritesCount} 首收藏與 ${res.playlistsCount} 個歌單 ✓`);
    } catch {
      showToast('備份檔格式不正確', 'error');
    }
    e.target.value = '';
  });

  // PWA Install Prompt
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    $('pwaInstallBtn').style.display = 'inline-flex';
  });

  $('pwaInstallBtn').addEventListener('click', async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    const { outcome } = await state.deferredInstallPrompt.userChoice;
    if (outcome === 'accepted') {
      showToast('感謝安裝！現在可以從主畫面直接開啟旅人停泊的歌 ⚓');
    }
    state.deferredInstallPrompt = null;
    $('pwaInstallBtn').style.display = 'none';
  });

  // Keyboard shortcuts (desktop convenience)
  window.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.code === 'Space' && player.currentSong) {
      e.preventDefault();
      player.togglePlay();
    } else if (e.code === 'ArrowRight' && player.currentSong) {
      player.seekBy(10);
    } else if (e.code === 'ArrowLeft' && player.currentSong) {
      player.seekBy(-10);
    } else if (e.code === 'Escape') {
      closeActionModal();
      $('queueDrawer').classList.remove('open');
      closeFullPlayer();
    }
  });

  // Player events
  player.addEventListener('state', () => {
    renderPlayerUI();
    renderSongCatalog();
    if (state.activeTab === 'library') renderLibrary();
  });
  player.addEventListener('track', (e) => {
    renderPlayerUI();
    renderQueueDrawer();
    renderSongCatalog();
    recordCloudPlay(e.detail?.song);
  });
  player.addEventListener('time', (e) => {
    renderProgressUI(e.detail.currentTime, e.detail.duration);
  });
  player.addEventListener('queue', () => {
    renderQueueDrawer();
    renderPlayerUI();
  });
  player.addEventListener('sleep', renderSleepLabel);
  player.addEventListener('cache', () => {
    renderPlayerUI();
    renderSongCatalog();
    renderSettingsInfo();
    if (state.activeTab === 'library') renderLibrary();
  });
  player.addEventListener('toast', (e) => {
    showToast(e.detail.message, e.detail.kind);
  });
}

/* ---------- Service Worker Registration ---------- */
function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // SW registration optional on non-HTTPS dev origins
      });
    });
  }
}

/* ---------- Bootstrap ---------- */
async function bootstrap() {
  bindControls();
  bindUploadForm();
  registerServiceWorker();

  try {
    const resp = await fetch('./data/songs.json');
    const data = await resp.json();
    state.harbors = data.harbors || [];
    state.moods = data.moods || [];
    state.githubSongs = data.songs || [];
  } catch (err) {
    showToast('載入歌曲清單失敗，請重新整理頁面', 'error');
  }

  state.localSongs = await localUploadStore.listSongs();
  await initAuthAndCloud();
  refreshAllSongViews();

  // Support shared song deep link (?song=<id>)
  const params = new URLSearchParams(window.location.search);
  const sharedSongId = params.get('song');
  if (sharedSongId) {
    const target = getSongById(sharedSongId);
    if (target) {
      player.queue = getAllSongs();
      player.currentIndex = player.queue.findIndex((s) => s.id === target.id);
      renderPlayerUI();
      openFullPlayer('art');
      showToast(`已載入分享歌曲《${target.title}》，點擊 ▶ 開始播放`);
    }
  }
}

bootstrap();

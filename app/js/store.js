/**
 * 本機狀態與 IndexedDB 儲存層
 * - LocalStorage：收藏、自建歌單、最近播放、播放器偏好設定
 * - IndexedDB：未連接 Supabase 時的「本機試玩上傳歌曲」完整音檔與中繼資料
 */

const KEYS = {
  favorites: 'traveler_favorites_v1',
  playlists: 'traveler_playlists_v1',
  history: 'traveler_history_v1',
  prefs: 'traveler_prefs_v1',
};

const IDB_NAME = 'traveler_local_uploads_v1';
const IDB_STORE = 'songs';

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // quota exceeded or private mode
  }
}

export const libraryStore = {
  getFavorites() {
    return new Set(readJson(KEYS.favorites, []));
  },

  toggleFavorite(songId) {
    const set = this.getFavorites();
    let added = false;
    if (set.has(songId)) {
      set.delete(songId);
    } else {
      set.add(songId);
      added = true;
    }
    writeJson(KEYS.favorites, [...set]);
    return { added, favorites: set };
  },

  getPlaylists() {
    return readJson(KEYS.playlists, []);
  },

  savePlaylists(playlists) {
    writeJson(KEYS.playlists, playlists);
    return playlists;
  },

  createPlaylist(name) {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const playlists = this.getPlaylists();
    const pl = {
      id: `pl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed,
      songIds: [],
      createdAt: new Date().toISOString(),
    };
    playlists.unshift(pl);
    this.savePlaylists(playlists);
    return pl;
  },

  deletePlaylist(playlistId) {
    const playlists = this.getPlaylists().filter((p) => p.id !== playlistId);
    this.savePlaylists(playlists);
    return playlists;
  },

  addSongToPlaylist(playlistId, songId) {
    const playlists = this.getPlaylists();
    const target = playlists.find((p) => p.id === playlistId);
    if (!target) return false;
    if (!target.songIds.includes(songId)) {
      target.songIds.push(songId);
      this.savePlaylists(playlists);
      return true;
    }
    return false;
  },

  removeSongFromPlaylist(playlistId, songId) {
    const playlists = this.getPlaylists();
    const target = playlists.find((p) => p.id === playlistId);
    if (!target) return;
    target.songIds = target.songIds.filter((id) => id !== songId);
    this.savePlaylists(playlists);
  },

  getHistory() {
    return readJson(KEYS.history, []);
  },

  recordHistory(songId) {
    const list = this.getHistory().filter((item) => item.id !== songId);
    list.unshift({ id: songId, playedAt: Date.now() });
    writeJson(KEYS.history, list.slice(0, 50));
    return list;
  },

  getPrefs() {
    return {
      mode: 'repeat-all',
      rate: 1,
      volume: 0.9,
      lyricsScale: 1,
      ...readJson(KEYS.prefs, {}),
    };
  },

  updatePrefs(patch) {
    const next = { ...this.getPrefs(), ...patch };
    writeJson(KEYS.prefs, next);
    return next;
  },

  exportBackup() {
    return JSON.stringify(
      {
        app: '旅人停泊的歌',
        exportedAt: new Date().toISOString(),
        favorites: [...this.getFavorites()],
        playlists: this.getPlaylists(),
      },
      null,
      2
    );
  },

  importBackup(jsonText) {
    const data = JSON.parse(jsonText);
    if (Array.isArray(data.favorites)) {
      writeJson(KEYS.favorites, data.favorites);
    }
    if (Array.isArray(data.playlists)) {
      writeJson(KEYS.playlists, data.playlists);
    }
    return {
      favoritesCount: this.getFavorites().size,
      playlistsCount: this.getPlaylists().length,
    };
  },
};

/* ---------- IndexedDB for Local Demo Uploads ---------- */

function openDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('此瀏覽器不支援 IndexedDB'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const activeObjectUrls = new Map();

export const localUploadStore = {
  async listSongs() {
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).getAll();
        req.onsuccess = () => {
          const rows = (req.result || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
          const hydrated = rows.map((row) => {
            let audioUrl = activeObjectUrls.get(row.id);
            if (!audioUrl && row.audioBlob) {
              audioUrl = URL.createObjectURL(row.audioBlob);
              activeObjectUrls.set(row.id, audioUrl);
            }
            let coverUrl = activeObjectUrls.get(`${row.id}:cover`) || '';
            if (!coverUrl && row.coverBlob) {
              coverUrl = URL.createObjectURL(row.coverBlob);
              activeObjectUrls.set(`${row.id}:cover`, coverUrl);
            }
            return {
              id: row.id,
              title: row.title,
              artist: row.artist,
              harborId: row.harborId,
              harbor: row.harbor,
              harborEmoji: row.harborEmoji,
              coverGradient: row.coverGradient,
              coverUrl,
              quote: row.quote,
              story: row.story,
              lyrics: row.lyrics,
              duration: row.duration,
              tags: row.tags || [],
              meta: row.meta || '本機試玩作品',
              audioUrl: audioUrl || '',
              audioSizeBytes: row.audioSizeBytes || 0,
              createdAt: row.createdAt,
              source: 'local',
            };
          });
          resolve(hydrated);
        };
        req.onerror = () => reject(req.error);
      });
    } catch {
      return [];
    }
  },

  async saveSong(record) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(record);
      tx.oncomplete = () => resolve(record);
      tx.onerror = () => reject(tx.error);
    });
  },

  async deleteSong(id) {
    const db = await openDb();
    const audioUrl = activeObjectUrls.get(id);
    if (audioUrl) {
      URL.revokeObjectURL(audioUrl);
      activeObjectUrls.delete(id);
    }
    const coverUrl = activeObjectUrls.get(`${id}:cover`);
    if (coverUrl) {
      URL.revokeObjectURL(coverUrl);
      activeObjectUrls.delete(`${id}:cover`);
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
};

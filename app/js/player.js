/**
 * 旅人停泊的歌｜全功能音訊播放引擎
 * 支援：
 * - 順序連播 / 列表循環 / 單曲循環 / 隨機播放（含上一首歷史回溯）
 * - 背景播放與系統鎖屏控制（Media Session API）
 * - 倍速播放（0.75x ~ 2.0x）、快退/快進 15 秒、音量與靜音
 * - A-B 段循環（練唱／吉他扒譜專用）
 * - 睡眠定時關閉（10/20/30/60 分或播完這首停泊）
 * - 待播佇列（插播下一首、加入佇列、上下調整順序、移除）
 * - 音檔離線快取（Cache Storage，重聽不耗雲端流量）
 */
import { libraryStore } from './store.js';

export const AUDIO_CACHE_NAME = 'traveler-audio-v1';

export const PLAYBACK_MODES = [
  { id: 'repeat-all', label: '列表循環', short: '循環' },
  { id: 'repeat-one', label: '單曲循環', short: '單曲' },
  { id: 'shuffle', label: '隨機播放', short: '隨機' },
  { id: 'sequence', label: '順序連播', short: '順序' },
];

export function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

export function extractAudioDuration(file) {
  return new Promise((resolve) => {
    const tempAudio = document.createElement('audio');
    const url = URL.createObjectURL(file);
    tempAudio.preload = 'metadata';
    tempAudio.onloadedmetadata = () => {
      const dur = formatTime(tempAudio.duration);
      URL.revokeObjectURL(url);
      resolve(dur);
    };
    tempAudio.onerror = () => {
      URL.revokeObjectURL(url);
      resolve('');
    };
    tempAudio.src = url;
  });
}

export class TravelerAudioPlayer extends EventTarget {
  constructor() {
    super();
    this.audio = new Audio();
    this.audio.preload = 'auto';

    const prefs = libraryStore.getPrefs();
    this.mode = prefs.mode || 'repeat-all';
    this.rate = prefs.rate || 1;
    this.volume = typeof prefs.volume === 'number' ? prefs.volume : 0.9;
    this.muted = false;
    this.audio.playbackRate = this.rate;
    this.audio.volume = this.volume;

    this.queue = [];
    this.currentIndex = -1;
    this.shuffleHistory = [];
    this.isPlaying = false;
    this.isLoading = false;
    this.error = null;

    // A-B Loop
    this.abLoop = { a: null, b: null };

    // Sleep timer
    this.sleepEndAt = null;
    this.sleepAfterTrack = false;
    this.sleepInterval = null;

    // Cached URLs set
    this.cachedUrls = new Set();

    this._bindAudioEvents();
    this._bindMediaSession();
    this.refreshCacheIndex();
  }

  get currentSong() {
    if (this.currentIndex < 0 || this.currentIndex >= this.queue.length) return null;
    return this.queue[this.currentIndex];
  }

  _emit(type, detail = {}) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  _bindAudioEvents() {
    this.audio.addEventListener('loadstart', () => {
      this.isLoading = true;
      this.error = null;
      this._emit('state');
    });

    this.audio.addEventListener('canplay', () => {
      this.isLoading = false;
      this._emit('state');
    });

    this.audio.addEventListener('playing', () => {
      this.isPlaying = true;
      this.isLoading = false;
      this.error = null;
      this._updateMediaSessionPlayback();
      this._emit('state');
    });

    this.audio.addEventListener('pause', () => {
      this.isPlaying = false;
      this._updateMediaSessionPlayback();
      this._emit('state');
    });

    this.audio.addEventListener('timeupdate', () => {
      // A-B Loop enforcement
      if (
        this.abLoop.a !== null &&
        this.abLoop.b !== null &&
        this.audio.currentTime >= this.abLoop.b
      ) {
        this.audio.currentTime = this.abLoop.a;
      }
      this._updatePositionState();
      this._emit('time', {
        currentTime: this.audio.currentTime,
        duration: this.audio.duration || 0,
      });
    });

    this.audio.addEventListener('loadedmetadata', () => {
      this.audio.playbackRate = this.rate;
      this._updatePositionState();
      this._emit('time', {
        currentTime: this.audio.currentTime,
        duration: this.audio.duration || 0,
      });
    });

    this.audio.addEventListener('ended', () => {
      if (this.sleepAfterTrack) {
        this.clearSleepTimer();
        this.stop();
        this._emit('toast', { message: '這首歌已播完，晚安，已為你停泊 🌙' });
        return;
      }
      if (this.mode === 'repeat-one') {
        this.audio.currentTime = 0;
        this.audio.play().catch(() => {});
        return;
      }
      this.next(true);
    });

    this.audio.addEventListener('error', () => {
      this.isLoading = false;
      this.isPlaying = false;
      this.error = '音檔暫時無法載入，請檢查網路或稍後再試';
      this._emit('state');
      this._emit('toast', { message: this.error, kind: 'error' });
    });
  }

  _bindMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    const safeBind = (action, handler) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        // unsupported action in browser
      }
    };
    safeBind('play', () => this.play());
    safeBind('pause', () => this.pause());
    safeBind('previoustrack', () => this.prev());
    safeBind('nexttrack', () => this.next(false));
    safeBind('seekbackward', (d) => this.seekBy(-(d?.seekOffset || 15)));
    safeBind('seekforward', (d) => this.seekBy(d?.seekOffset || 15));
    safeBind('seekto', (d) => {
      if (typeof d?.seekTime === 'number') this.seek(d.seekTime);
    });
    safeBind('stop', () => this.stop());
  }

  _updateMediaSessionMetadata(song) {
    if (!('mediaSession' in navigator) || !song) return;
    const artworkSrc = song.coverUrl || new URL('./assets/icon-512.png', window.location.href).href;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: song.title,
      artist: song.artist || '倔強的體育老師 × 小九',
      album: `${song.harbor || '旅人停泊的歌'}`,
      artwork: [
        { src: artworkSrc, sizes: '512x512', type: 'image/png' },
      ],
    });
  }

  _updateMediaSessionPlayback() {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.playbackState = this.isPlaying ? 'playing' : 'paused';
  }

  _updatePositionState() {
    if (!('mediaSession' in navigator) || !navigator.mediaSession.setPositionState) return;
    const duration = this.audio.duration;
    if (!Number.isFinite(duration) || duration <= 0) return;
    try {
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: this.audio.playbackRate || 1,
        position: Math.min(this.audio.currentTime || 0, duration),
      });
    } catch {
      // ignore invalid timing
    }
  }

  async _loadCurrentAndPlay() {
    const song = this.currentSong;
    if (!song) return;
    this.clearAB();
    this.error = null;
    this.isLoading = true;
    this.audio.src = song.audioUrl;
    this.audio.playbackRate = this.rate;
    this._updateMediaSessionMetadata(song);
    document.title = `♪ ${song.title}｜旅人停泊的歌`;

    libraryStore.recordHistory(song.id);
    this._emit('track', { song });
    this._emit('state');

    try {
      await this.audio.play();
    } catch (err) {
      if (err?.name !== 'AbortError') {
        this.isPlaying = false;
        this.isLoading = false;
        this._emit('state');
      }
    }
  }

  playSongInContext(song, contextList) {
    const list = Array.isArray(contextList) && contextList.length ? [...contextList] : [song];
    const idx = list.findIndex((s) => s.id === song.id);
    this.queue = list;
    this.currentIndex = idx >= 0 ? idx : 0;
    this.shuffleHistory = [this.currentIndex];
    this._emit('queue');
    return this._loadCurrentAndPlay();
  }

  setQueue(songs, startIndex = 0) {
    if (!songs || !songs.length) return;
    this.queue = [...songs];
    this.currentIndex = Math.max(0, Math.min(startIndex, this.queue.length - 1));
    this.shuffleHistory = [this.currentIndex];
    this._emit('queue');
    return this._loadCurrentAndPlay();
  }

  playShuffleAll(songs) {
    if (!songs || !songs.length) return;
    this.setMode('shuffle');
    const idx = Math.floor(Math.random() * songs.length);
    return this.setQueue(songs, idx);
  }

  play() {
    if (!this.currentSong) return;
    this.audio.play().catch(() => {});
  }

  pause() {
    this.audio.pause();
  }

  togglePlay() {
    if (!this.currentSong) return;
    if (this.isPlaying) {
      this.pause();
    } else {
      this.play();
    }
  }

  stop() {
    this.audio.pause();
    this.audio.currentTime = 0;
    this.isPlaying = false;
    this.clearAB();
    document.title = '旅人停泊的歌｜累了，就在這裡停一停';
    this._emit('state');
    this._emit('time', { currentTime: 0, duration: this.audio.duration || 0 });
  }

  next(autoAdvance = false) {
    if (!this.queue.length) return;

    if (this.mode === 'shuffle') {
      if (this.queue.length === 1) {
        this.audio.currentTime = 0;
        this.play();
        return;
      }
      const unplayed = [];
      for (let i = 0; i < this.queue.length; i++) {
        if (!this.shuffleHistory.includes(i)) unplayed.push(i);
      }
      let nextIdx;
      if (unplayed.length > 0) {
        nextIdx = unplayed[Math.floor(Math.random() * unplayed.length)];
      } else {
        this.shuffleHistory = [this.currentIndex];
        do {
          nextIdx = Math.floor(Math.random() * this.queue.length);
        } while (nextIdx === this.currentIndex && this.queue.length > 1);
      }
      this.currentIndex = nextIdx;
      this.shuffleHistory.push(nextIdx);
      return this._loadCurrentAndPlay();
    }

    if (this.currentIndex + 1 < this.queue.length) {
      this.currentIndex += 1;
      return this._loadCurrentAndPlay();
    }

    if (this.mode === 'repeat-all' || !autoAdvance) {
      this.currentIndex = 0;
      return this._loadCurrentAndPlay();
    }

    // sequence mode reached end
    this.stop();
    this._emit('toast', { message: '播放清單已全部播完，已停泊休息 ⚓' });
  }

  prev() {
    if (!this.queue.length) return;
    if (this.audio.currentTime > 3) {
      this.seek(0);
      return;
    }
    if (this.mode === 'shuffle' && this.shuffleHistory.length > 1) {
      this.shuffleHistory.pop();
      this.currentIndex = this.shuffleHistory[this.shuffleHistory.length - 1];
      return this._loadCurrentAndPlay();
    }
    this.currentIndex = (this.currentIndex - 1 + this.queue.length) % this.queue.length;
    return this._loadCurrentAndPlay();
  }

  jumpToQueueIndex(idx) {
    if (idx < 0 || idx >= this.queue.length) return;
    this.currentIndex = idx;
    this.shuffleHistory.push(idx);
    return this._loadCurrentAndPlay();
  }

  playNext(song) {
    if (!this.queue.length) {
      return this.playSongInContext(song, [song]);
    }
    const existingIdx = this.queue.findIndex((s) => s.id === song.id);
    if (existingIdx === this.currentIndex) {
      this._emit('toast', { message: `《${song.title}》正在播放中` });
      return;
    }
    if (existingIdx >= 0) {
      this.queue.splice(existingIdx, 1);
      if (existingIdx < this.currentIndex) this.currentIndex -= 1;
    }
    this.queue.splice(this.currentIndex + 1, 0, song);
    this._emit('queue');
    this._emit('toast', { message: `已插播《${song.title}》為下一首` });
  }

  addToQueue(song) {
    if (!this.queue.length) {
      return this.playSongInContext(song, [song]);
    }
    if (!this.queue.some((s) => s.id === song.id)) {
      this.queue.push(song);
      this._emit('queue');
      this._emit('toast', { message: `已加入待播佇列：《${song.title}》` });
    } else {
      this._emit('toast', { message: `《${song.title}》已在待播佇列中` });
    }
  }

  removeFromQueue(idx) {
    if (idx < 0 || idx >= this.queue.length) return;
    if (idx === this.currentIndex) {
      if (this.queue.length === 1) {
        this.queue = [];
        this.currentIndex = -1;
        this.stop();
      } else {
        this.queue.splice(idx, 1);
        this.currentIndex = Math.min(idx, this.queue.length - 1);
        this._loadCurrentAndPlay();
      }
    } else {
      this.queue.splice(idx, 1);
      if (idx < this.currentIndex) this.currentIndex -= 1;
    }
    this._emit('queue');
  }

  moveQueueItem(fromIdx, toIdx) {
    if (
      fromIdx < 0 ||
      toIdx < 0 ||
      fromIdx >= this.queue.length ||
      toIdx >= this.queue.length ||
      fromIdx === toIdx
    ) {
      return;
    }
    const currentId = this.currentSong?.id;
    const [moved] = this.queue.splice(fromIdx, 1);
    this.queue.splice(toIdx, 0, moved);
    if (currentId) {
      this.currentIndex = this.queue.findIndex((s) => s.id === currentId);
    }
    this._emit('queue');
  }

  seek(seconds) {
    if (!Number.isFinite(this.audio.duration)) return;
    this.audio.currentTime = Math.max(0, Math.min(seconds, this.audio.duration));
    this._updatePositionState();
    this._emit('time', {
      currentTime: this.audio.currentTime,
      duration: this.audio.duration || 0,
    });
  }

  seekBy(delta) {
    this.seek((this.audio.currentTime || 0) + delta);
  }

  cycleMode() {
    const idx = PLAYBACK_MODES.findIndex((m) => m.id === this.mode);
    const next = PLAYBACK_MODES[(idx + 1) % PLAYBACK_MODES.length];
    this.setMode(next.id);
    this._emit('toast', { message: `播放模式：${next.label}` });
    return next;
  }

  setMode(modeId) {
    this.mode = modeId;
    libraryStore.updatePrefs({ mode: modeId });
    this._emit('state');
  }

  setRate(rate) {
    this.rate = rate;
    this.audio.playbackRate = rate;
    libraryStore.updatePrefs({ rate });
    this._emit('state');
  }

  setVolume(vol) {
    this.volume = Math.max(0, Math.min(1, vol));
    this.audio.volume = this.volume;
    if (this.volume > 0 && this.muted) {
      this.muted = false;
      this.audio.muted = false;
    }
    libraryStore.updatePrefs({ volume: this.volume });
    this._emit('state');
  }

  toggleMute() {
    this.muted = !this.muted;
    this.audio.muted = this.muted;
    this._emit('state');
  }

  /* ---------- A-B Loop ---------- */
  toggleABStep() {
    if (!this.currentSong || !Number.isFinite(this.audio.duration)) return;
    if (this.abLoop.a === null) {
      this.abLoop.a = this.audio.currentTime;
      this._emit('toast', { message: `已設定 A 點：${formatTime(this.abLoop.a)}，再點一次設 B 點` });
    } else if (this.abLoop.b === null) {
      const now = this.audio.currentTime;
      if (now <= this.abLoop.a + 1) {
        this._emit('toast', { message: 'B 點需晚於 A 點至少 1 秒' });
        return;
      }
      this.abLoop.b = now;
      this.audio.currentTime = this.abLoop.a;
      this._emit('toast', {
        message: `A-B 循環開啟：${formatTime(this.abLoop.a)} → ${formatTime(this.abLoop.b)}`,
      });
    } else {
      this.clearAB();
      this._emit('toast', { message: '已關閉 A-B 段循環' });
    }
    this._emit('state');
  }

  clearAB() {
    this.abLoop = { a: null, b: null };
    this._emit('state');
  }

  /* ---------- Sleep Timer ---------- */
  setSleepTimer(value) {
    this.clearSleepTimer(true);
    if (!value || value === 'off') {
      this._emit('state');
      return;
    }
    if (value === 'end-of-track') {
      this.sleepAfterTrack = true;
      this._emit('toast', { message: '已設定：這首歌播完後自動停泊 🌙' });
      this._emit('state');
      return;
    }
    const mins = Number(value);
    if (!Number.isFinite(mins) || mins <= 0) return;
    this.sleepEndAt = Date.now() + mins * 60 * 1000;
    this.sleepInterval = setInterval(() => {
      const rem = this.getSleepRemainingSec();
      if (rem <= 0) {
        this.clearSleepTimer(true);
        this.pause();
        this._emit('toast', { message: '睡眠定時時間到，晚安 🌙' });
      }
      this._emit('sleep');
    }, 1000);
    this._emit('toast', { message: `睡眠定時：${mins} 分鐘後自動暫停 🌙` });
    this._emit('state');
  }

  clearSleepTimer(silent = false) {
    if (this.sleepInterval) {
      clearInterval(this.sleepInterval);
      this.sleepInterval = null;
    }
    this.sleepEndAt = null;
    this.sleepAfterTrack = false;
    if (!silent) {
      this._emit('state');
      this._emit('sleep');
    }
  }

  getSleepRemainingSec() {
    if (!this.sleepEndAt) return 0;
    return Math.max(0, Math.ceil((this.sleepEndAt - Date.now()) / 1000));
  }

  /* ---------- Offline Audio Cache ---------- */
  async refreshCacheIndex() {
    if (!('caches' in window)) return;
    try {
      const cache = await caches.open(AUDIO_CACHE_NAME);
      const keys = await cache.keys();
      this.cachedUrls = new Set(keys.map((req) => req.url));
      this._emit('cache');
    } catch {
      // ignore
    }
  }

  isCached(song) {
    if (!song?.audioUrl) return false;
    return this.cachedUrls.has(song.audioUrl);
  }

  async cacheSong(song) {
    if (!('caches' in window) || !song?.audioUrl) {
      throw new Error('此瀏覽器不支援離線快取');
    }
    if (song.source === 'local') {
      this._emit('toast', { message: '本機試玩歌曲已在你的裝置上，無需再快取' });
      return;
    }
    const cache = await caches.open(AUDIO_CACHE_NAME);
    try {
      const resp = await fetch(song.audioUrl);
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      await cache.put(song.audioUrl, resp);
    } catch {
      // Fallback for cross-origin redirects without CORS headers (e.g., GitHub Releases)
      const opaqueResp = await fetch(song.audioUrl, { mode: 'no-cors' });
      await cache.put(song.audioUrl, opaqueResp);
    }
    this.cachedUrls.add(song.audioUrl);
    this._emit('cache');
    this._emit('toast', { message: `已離線快取《${song.title}》，重聽不耗流量 ✓` });
  }

  async uncacheSong(song) {
    if (!('caches' in window) || !song?.audioUrl) return;
    const cache = await caches.open(AUDIO_CACHE_NAME);
    await cache.delete(song.audioUrl);
    this.cachedUrls.delete(song.audioUrl);
    this._emit('cache');
    this._emit('toast', { message: `已移除《${song.title}》的離線快取` });
  }

  async clearAudioCache() {
    if (!('caches' in window)) return;
    await caches.delete(AUDIO_CACHE_NAME);
    this.cachedUrls.clear();
    this._emit('cache');
    this._emit('toast', { message: '已清除全部離線音檔快取' });
  }
}

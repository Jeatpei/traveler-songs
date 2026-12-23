/**
 * Supabase 雲端服務層（免費方案：Auth + Postgres + 1GB Storage）
 * 僅在設定了 supabaseUrl 與 supabaseAnonKey 後啟用；未設定時優雅降級為純靜態＋本機試玩模式。
 */
import { getAppConfig, isSupabaseConfigured } from './config.js';

let client = null;
let clientConfigKey = '';

async function ensureClient() {
  const cfg = getAppConfig();
  if (!isSupabaseConfigured(cfg)) {
    client = null;
    clientConfigKey = '';
    return null;
  }
  const key = `${cfg.supabaseUrl}|${cfg.supabaseAnonKey}`;
  if (client && clientConfigKey === key) return client;

  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
  client = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  clientConfigKey = key;
  return client;
}

export function resetSupabaseClient() {
  client = null;
  clientConfigKey = '';
}

export async function getSupabaseUser() {
  const sb = await ensureClient();
  if (!sb) return null;
  const { data } = await sb.auth.getUser();
  return data?.user || null;
}

export async function subscribeAuth(callback) {
  const sb = await ensureClient();
  if (!sb) return () => {};
  const { data } = sb.auth.onAuthStateChange((_event, session) => {
    callback(session?.user || null);
  });
  return () => data?.subscription?.unsubscribe();
}

export async function signInWithEmail(email, password) {
  const sb = await ensureClient();
  if (!sb) throw new Error('尚未設定 Supabase 連線資訊');
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data.user;
}

export async function signUpWithEmail(email, password, artistName) {
  const sb = await ensureClient();
  if (!sb) throw new Error('尚未設定 Supabase 連線資訊');
  const { data, error } = await sb.auth.signUp({
    email,
    password,
    options: {
      data: { artist_name: artistName || email.split('@')[0] },
    },
  });
  if (error) throw error;
  return data;
}

export async function signOutUser() {
  const sb = await ensureClient();
  if (!sb) return;
  await sb.auth.signOut();
}

export async function fetchCloudSongs() {
  const sb = await ensureClient();
  if (!sb) return { songs: [], totalBytes: 0, connected: false };

  const { data, error } = await sb
    .from('songs')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) throw error;

  let totalBytes = 0;
  const songs = (data || []).map((row) => {
    totalBytes += Number(row.audio_size_bytes || 0);
    return {
      id: `sb-${row.id}`,
      cloudId: row.id,
      userId: row.user_id,
      title: row.title,
      artist: row.artist,
      harborId: row.harbor_id || 'indie',
      harbor: row.harbor || '新創歌手港灣',
      harborEmoji: row.harbor_emoji || '🎤',
      coverGradient: row.cover_gradient || 'linear-gradient(140deg,#d49a4a,#7a5248 55%,#253459)',
      coverUrl: row.cover_url || '',
      quote: row.quote || '',
      story: row.story || '',
      lyrics: row.lyrics || '',
      duration: row.duration || '',
      tags: Array.isArray(row.tags) ? row.tags : [],
      meta: row.meta || `演唱：${row.artist}`,
      audioUrl: row.audio_url,
      audioPath: row.audio_path,
      audioSizeBytes: Number(row.audio_size_bytes || 0),
      playsCount: Number(row.plays_count || 0),
      createdAt: row.created_at,
      source: 'supabase',
    };
  });

  return { songs, totalBytes, connected: true };
}

/**
 * 將封面圖壓縮成輕量 WebP/JPEG（最大 640px）以節省 1GB 免費空間
 */
export async function compressCoverImage(file) {
  if (!file) return null;
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const maxDim = 640;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const ratio = Math.min(maxDim / width, maxDim / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => resolve(blob || file),
        'image/webp',
        0.82
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });
}

function sanitizeExt(filename, fallback = 'mp3') {
  const m = (filename || '').toLowerCase().match(/\.([a-z0-9]{2,5})$/);
  return m ? m[1] : fallback;
}

export async function uploadCloudSong(payload, onProgress) {
  const sb = await ensureClient();
  const cfg = getAppConfig();
  if (!sb) throw new Error('尚未設定 Supabase 連線資訊');

  const user = await getSupabaseUser();
  if (!user) throw new Error('請先登入歌手帳號再上傳歌曲');

  const { file, coverFile } = payload;
  const maxBytes = cfg.maxAudioSizeMB * 1024 * 1024;
  if (file.size > maxBytes) {
    throw new Error(`音檔超過 ${cfg.maxAudioSizeMB} MB 上限，建議轉成 128–192 kbps MP3 或 M4A 再上傳`);
  }

  onProgress?.(15, '正在上傳音檔到雲端空間…');
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const ext = sanitizeExt(file.name, 'mp3');
  const audioPath = `${user.id}/${stamp}.${ext}`;

  const { error: uploadErr } = await sb.storage
    .from(cfg.storageBucket)
    .upload(audioPath, file, {
      cacheControl: '31536000',
      contentType: file.type || 'audio/mpeg',
      upsert: false,
    });
  if (uploadErr) throw uploadErr;

  const { data: audioPub } = sb.storage.from(cfg.storageBucket).getPublicUrl(audioPath);

  let coverUrl = '';
  if (coverFile) {
    onProgress?.(65, '正在壓縮並上傳專輯封面…');
    const compressed = await compressCoverImage(coverFile);
    const coverPath = `${user.id}/${stamp}-cover.webp`;
    const { error: covErr } = await sb.storage
      .from(cfg.storageBucket)
      .upload(coverPath, compressed, {
        cacheControl: '31536000',
        contentType: compressed?.type || 'image/webp',
        upsert: false,
      });
    if (!covErr) {
      const { data: covPub } = sb.storage.from(cfg.storageBucket).getPublicUrl(coverPath);
      coverUrl = covPub?.publicUrl || '';
    }
  }

  onProgress?.(85, '正在寫入歌曲資料與歌詞…');
  const { data: inserted, error: dbErr } = await sb
    .from('songs')
    .insert({
      user_id: user.id,
      title: payload.title,
      artist: payload.artist,
      harbor_id: payload.harborId,
      harbor: payload.harbor,
      harbor_emoji: payload.harborEmoji,
      cover_gradient: payload.coverGradient,
      cover_url: coverUrl,
      quote: payload.quote,
      story: payload.story,
      lyrics: payload.lyrics,
      duration: payload.duration,
      tags: payload.tags,
      meta: payload.meta,
      audio_url: audioPub.publicUrl,
      audio_path: audioPath,
      audio_size_bytes: file.size,
    })
    .select()
    .single();

  if (dbErr) {
    // Rollback uploaded file on DB insert failure
    await sb.storage.from(cfg.storageBucket).remove([audioPath]);
    throw dbErr;
  }

  onProgress?.(100, '上傳完成！');
  return inserted;
}

export async function deleteCloudSong(song) {
  const sb = await ensureClient();
  const cfg = getAppConfig();
  if (!sb || !song?.cloudId) return;

  const { error: dbErr } = await sb.from('songs').delete().eq('id', song.cloudId);
  if (dbErr) throw dbErr;

  if (song.audioPath) {
    await sb.storage.from(cfg.storageBucket).remove([song.audioPath]);
  }
}

export async function recordCloudPlay(song) {
  if (!song || song.source !== 'supabase' || !song.cloudId) return;
  try {
    const sb = await ensureClient();
    if (!sb) return;
    await sb.rpc('increment_song_play', { song_uuid: song.cloudId });
  } catch {
    // non-blocking analytics
  }
}

/**
 * 旅人停泊的歌｜雲端後端設定檔（Supabase 免費方案）
 *
 * 步驟：
 * 1. 到 https://supabase.com 建立免費專案
 * 2. 在 SQL Editor 貼上執行 supabase/schema.sql
 * 3. 到 Project Settings -> API 複製 Project URL 與 anon public key 填到下方
 *
 * 尚未填寫時，App 仍可完整播放原本 90 首歌，且上傳功能會自動切換為「本機試玩模式」供測試！
 */
export const DEFAULT_CONFIG = {
  supabaseUrl: 'https://hpbviykemdqgepfjahhk.supabase.co',
  supabaseAnonKey: 'sb_publishable_z8AIkbmCpjCi-vJsXb0MaA_KCVl3nQu',
  storageBucket: 'songs-audio',
  maxAudioSizeMB: 10, // 單檔上限 10MB，讓 1GB 免費空間穩定容納 ~200 首歌
  maxCloudSongsWarning: 200,
};

const OVERRIDE_KEY = 'traveler_supabase_override_v1';

export function getAppConfig() {
  try {
    const raw = localStorage.getItem(OVERRIDE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        ...DEFAULT_CONFIG,
        supabaseUrl: (parsed.supabaseUrl || DEFAULT_CONFIG.supabaseUrl || '').trim().replace(/\/$/, ''),
        supabaseAnonKey: (parsed.supabaseAnonKey || DEFAULT_CONFIG.supabaseAnonKey || '').trim(),
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    ...DEFAULT_CONFIG,
    supabaseUrl: DEFAULT_CONFIG.supabaseUrl.trim().replace(/\/$/, ''),
    supabaseAnonKey: DEFAULT_CONFIG.supabaseAnonKey.trim(),
  };
}

export function saveConfigOverride(supabaseUrl, supabaseAnonKey) {
  const cleaned = {
    supabaseUrl: (supabaseUrl || '').trim().replace(/\/$/, ''),
    supabaseAnonKey: (supabaseAnonKey || '').trim(),
  };
  if (!cleaned.supabaseUrl && !cleaned.supabaseAnonKey) {
    localStorage.removeItem(OVERRIDE_KEY);
  } else {
    localStorage.setItem(OVERRIDE_KEY, JSON.stringify(cleaned));
  }
  return getAppConfig();
}

export function isSupabaseConfigured(cfg = getAppConfig()) {
  return Boolean(cfg.supabaseUrl && cfg.supabaseAnonKey && cfg.supabaseUrl.startsWith('https://'));
}

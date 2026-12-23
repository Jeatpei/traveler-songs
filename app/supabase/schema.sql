-- ============================================================
-- 旅人停泊的歌｜Supabase 免費方案資料庫與音檔儲存初始化腳本
-- 使用方式：在 Supabase Dashboard -> SQL Editor 貼上全部內容並點 Run
-- ============================================================

-- 1. 建立歌手上傳歌曲資料表
create table if not exists public.songs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 80),
  artist text not null check (char_length(trim(artist)) between 1 and 60),
  harbor_id text not null default 'indie',
  harbor text not null default '新創歌手港灣',
  harbor_emoji text not null default '🎤',
  cover_gradient text not null default 'linear-gradient(140deg,#d49a4a,#7a5248 55%,#253459)',
  cover_url text default '',
  quote text default '' check (char_length(quote) <= 140),
  story text default '' check (char_length(story) <= 1200),
  lyrics text default '' check (char_length(lyrics) <= 8000),
  duration text default '',
  tags text[] default '{}',
  meta text default '',
  audio_url text not null,
  audio_path text not null,
  audio_size_bytes bigint default 0,
  plays_count integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists songs_created_at_idx on public.songs (created_at desc);
create index if not exists songs_user_id_idx on public.songs (user_id);
create index if not exists songs_harbor_id_idx on public.songs (harbor_id);

-- 2. 開啟列級安全性 (RLS)：所有人可聽歌，登入歌手可新增、只能改/刪自己的歌
alter table public.songs enable row level security;

drop policy if exists "任何人都可以讀取歌曲" on public.songs;
create policy "任何人都可以讀取歌曲"
  on public.songs for select
  using (true);

drop policy if exists "登入歌手可以上傳歌曲" on public.songs;
create policy "登入歌手可以上傳歌曲"
  on public.songs for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "歌手只能修改自己的歌曲" on public.songs;
create policy "歌手只能修改自己的歌曲"
  on public.songs for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "歌手只能刪除自己的歌曲" on public.songs;
create policy "歌手只能刪除自己的歌曲"
  on public.songs for delete
  to authenticated
  using (auth.uid() = user_id);

-- 3. 播放次數 +1 的安全函式（所有人都能觸發播放統計，但無法竄改其他欄位）
create or replace function public.increment_song_play(song_uuid uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.songs
  set plays_count = plays_count + 1
  where id = song_uuid;
$$;

grant execute on function public.increment_song_play(uuid) to anon, authenticated;

-- 4. 建立音檔儲存空間 Bucket（公開串流讀取，單檔上限 10MB 保護 1GB 免費額度）
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'songs-audio',
  'songs-audio',
  true,
  10485760, -- 10 MB，約可穩定容納 180~200 首 MP3/M4A
  array['audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/x-m4a', 'audio/aac', 'audio/ogg', 'audio/webm', 'image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- 5. Storage 安全規則：公開串流播放；歌手只能上傳與刪除自己資料夾（<user_id>/...）的檔案
drop policy if exists "公開讀取音檔與封面" on storage.objects;
create policy "公開讀取音檔與封面"
  on storage.objects for select
  using (bucket_id = 'songs-audio');

drop policy if exists "登入歌手上傳到個人資料夾" on storage.objects;
create policy "登入歌手上傳到個人資料夾"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'songs-audio'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "登入歌手刪除自己的檔案" on storage.objects;
create policy "登入歌手刪除自己的檔案"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'songs-audio'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

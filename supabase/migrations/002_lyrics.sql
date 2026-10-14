-- Run in Supabase SQL Editor after 001_band.sql.
-- Lyrics are looked up on LRCLIB the first time someone opens them and cached here,
-- so the rest of the band loads them instantly.

alter table public.tracks
  -- LRC ("[01:23.45] line") when synced, plain text otherwise; null = not looked up yet
  add column if not exists lyrics text,
  -- Shifts the lyric timing for recordings whose intro differs from the LRCLIB version
  add column if not exists lyrics_offset_ms integer not null default 0;

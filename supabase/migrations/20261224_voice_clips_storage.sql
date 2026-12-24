-- Non-destructive migration for persistent voice prompt storage on Supabase.
-- Stores canonical 16 kHz mono 16-bit PCM WAV files in a private Storage bucket
-- so uploaded, recorded, and Gemini-generated voice clips survive server restarts.
-- Access is restricted to the backend server (service_role) and authenticated ESP32
-- requests served via GET /api/device/audio/:clip with X-Device-Key.

-- 1) Private Storage bucket for voice clips
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'voice-clips',
  'voice-clips',
  false,
  5242880,
  array['audio/wav', 'audio/x-wav', 'audio/wave']
)
on conflict (id) do update
set
  public = false,
  file_size_limit = 5242880,
  allowed_mime_types = array['audio/wav', 'audio/x-wav', 'audio/wave'];

-- 2) Metadata table for each stored clip slot (custom / gemini)
create table if not exists public.voice_clip_assets (
  clip_id text not null check (
    clip_id in (
      'ready',
      'card',
      'pet',
      'glass',
      'metal',
      'reject',
      'full',
      'wifi',
      'card_invalid',
      'camera_error'
    )
  ),
  source text not null check (source in ('custom', 'gemini')),
  storage_path text not null,
  mime_type text not null default 'audio/wav',
  size_bytes integer not null check (size_bytes > 0),
  sample_rate integer not null default 16000 check (sample_rate = 16000),
  channels integer not null default 1 check (channels = 1),
  bit_depth integer not null default 16 check (bit_depth = 16),
  duration_ms integer not null default 0,
  gemini_cache_key text,
  prompt_text text,
  updated_at timestamptz not null default now(),
  primary key (clip_id, source)
);

-- 3) Singleton settings row for voice studio configuration
create table if not exists public.voice_studio_settings (
  id integer primary key check (id = 1),
  mode text not null default 'wemos_stream' check (
    mode in ('wemos_stream', 'gemini_cached', 'custom_recorded', 'wemos_local', 'muted')
  ),
  voice text not null default 'Kore' check (
    voice in ('Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr')
  ),
  style text not null default 'Net, sıcak, anlaşılır ve güler yüzlü okul asistanı tonu; doğal Türkçe telaffuz',
  volume integer not null default 42 check (volume >= 0 and volume <= 100),
  texts_json jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

insert into public.voice_studio_settings (id)
values (1)
on conflict (id) do nothing;

-- 4) Enable Row Level Security (strictly server service_role / admins only)
alter table public.voice_clip_assets enable row level security;
alter table public.voice_studio_settings enable row level security;

drop policy if exists "voice_clip_assets_admin_all" on public.voice_clip_assets;
create policy "voice_clip_assets_admin_all"
  on public.voice_clip_assets
  for all
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'admin'
    )
  )
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'admin'
    )
  );

drop policy if exists "voice_studio_settings_admin_all" on public.voice_studio_settings;
create policy "voice_studio_settings_admin_all"
  on public.voice_studio_settings
  for all
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'admin'
    )
  )
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'admin'
    )
  );

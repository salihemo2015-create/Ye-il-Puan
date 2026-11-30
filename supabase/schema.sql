-- YEŞİL PUAN V2 — Supabase PostgreSQL Şeması ve RLS Politikaları
-- Tüm tarih/saat alanları UTC (timestamptz) olarak saklanır; arayüzde Europe/Istanbul gösterilir.

create extension if not exists "pgcrypto";

-- 1. Sınıflar
create table if not exists public.classes (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  grade_level text not null,
  student_capacity integer not null default 30 check (student_capacity > 0),
  target_items integer not null default 200 check (target_items > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- 2. Profiller (Supabase Auth users ile 1:1 + sunucu tarafı scrypt doğrulama desteği)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  email text not null,
  password_hash text,
  class_id uuid references public.classes(id) on delete set null,
  role text not null default 'student' check (role in ('student', 'admin')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Yeni kullanıcı kaydında role her zaman 'student' olarak atanır; metadata'daki role yok sayılır.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_class_id uuid;
  v_full_name text;
begin
  v_full_name := coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'), ''), split_part(new.email, '@', 1));
  begin
    v_class_id := nullif(trim(new.raw_user_meta_data->>'class_id'), '')::uuid;
  exception when others then
    v_class_id := null;
  end;

  insert into public.profiles (id, full_name, email, class_id, role)
  values (new.id, v_full_name, new.email, v_class_id, 'student')
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 3. RFID Kartları (UID benzersiz ve yönetici onayına bağlı)
create table if not exists public.rfid_cards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  uid_norm text not null unique,
  uid_masked text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'revoked')),
  rejection_reason text,
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_rfid_cards_user on public.rfid_cards(user_id);

-- 4. Bilimsel Karbon Faktörleri (Kaynaklı ve yönetici onaylı)
create table if not exists public.impact_factors (
  id uuid primary key default gen_random_uuid(),
  material text not null check (material in ('pet', 'glass', 'metal')),
  kg_co2e_per_kg numeric(10, 4) not null check (kg_co2e_per_kg >= 0),
  virgin_kg_co2e_per_kg numeric(10, 4) check (virgin_kg_co2e_per_kg >= 0),
  recycled_process_kg_co2e_per_kg numeric(10, 4) check (recycled_process_kg_co2e_per_kg >= 0),
  source_title text not null,
  source_url text not null,
  year integer not null check (year >= 2000 and year <= 2100),
  region text not null,
  methodology text not null,
  notes text not null default '',
  is_approved boolean not null default false,
  is_active boolean not null default false,
  created_by text not null default 'admin',
  approved_at timestamptz,
  created_at timestamptz not null default now()
);

-- 5. Sistem ve Donanım Konfigürasyonu (Tek satır)
create table if not exists public.device_registry (
  id text primary key default 'default-bin-01',
  bin_name text not null default 'Okul Ana Geri Dönüşüm Kutusu',
  wemos_ip text not null default '',
  camera_ip text not null default '',
  camera_mode text not null default 'jpeg_endpoint' check (camera_mode in ('jpeg_endpoint', 'mjpeg_stream', 'browser_preview')),
  camera_status_path text not null default '/status',
  camera_capture_path text not null default '/capture',
  camera_stream_path text not null default ':81/stream',
  poll_interval_ms integer not null default 1250 check (poll_interval_ms between 800 and 5000),
  camera_delay_ms integer not null default 3000 check (camera_delay_ms between 500 and 10000),
  confidence_threshold integer not null default 75 check (confidence_threshold between 50 and 99),
  pet_weight_g numeric(10, 2) not null default 20,
  glass_weight_g numeric(10, 2) not null default 250,
  metal_weight_g numeric(10, 2) not null default 15,
  pet_points integer not null default 2,
  glass_points integer not null default 3,
  metal_points integer not null default 4,
  servo_closed_angle integer not null default 0 check (servo_closed_angle between 0 and 180),
  servo_open_angle integer not null default 90 check (servo_open_angle between 0 and 180),
  servo_open_ms integer not null default 5000 check (servo_open_ms between 1000 and 15000),
  ranking_mode text not null default 'avg_per_student' check (ranking_mode in ('total_points', 'avg_per_student')),
  updated_at timestamptz not null default now()
);

-- 6. Geri Dönüşüm Olayları (scan_id idempotency anahtarı)
create table if not exists public.recycling_events (
  id uuid primary key default gen_random_uuid(),
  scan_id text not null unique,
  user_id uuid not null references public.profiles(id) on delete cascade,
  class_id uuid references public.classes(id) on delete set null,
  material text not null check (material in ('pet', 'glass', 'metal')),
  item_count integer not null default 1 check (item_count > 0),
  weight_g numeric(10, 2) not null check (weight_g > 0),
  weight_method text not null default 'estimated_per_item' check (weight_method in ('estimated_per_item', 'load_cell_measured')),
  points_awarded integer not null check (points_awarded >= 0),
  estimated_co2e_avoided_g numeric(12, 2),
  co2_factor_id uuid references public.impact_factors(id) on delete set null,
  confidence numeric(5, 2) not null check (confidence >= 0 and confidence <= 100),
  servo_gpio integer not null check (servo_gpio in (13, 32, 33)),
  device_id text not null default 'default-bin-01',
  verification_note text not null default 'PWM komutu gönderildi; fiziksel hareket gözle kontrol edilmeli',
  created_at timestamptz not null default now()
);

create index if not exists idx_recycling_events_user_created on public.recycling_events(user_id, created_at desc);
create index if not exists idx_recycling_events_class_created on public.recycling_events(class_id, created_at desc);

-- 7. Değişmez Puan Muhasebe Defteri (Ledger)
create table if not exists public.point_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  delta integer not null,
  tx_type text not null check (tx_type in ('recycling', 'mission_bonus', 'reward_redeem', 'admin_adjustment', 'reward_refund')),
  reference_id text,
  description text not null,
  created_by text not null default 'system',
  created_at timestamptz not null default now()
);

create index if not exists idx_point_transactions_user on public.point_transactions(user_id, created_at desc);

-- 8. Rozetler ve Kullanıcı Rozetleri
create table if not exists public.badges (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  description text not null,
  icon_key text not null default 'leaf',
  rule_type text not null check (rule_type in ('total_items', 'pet_items', 'glass_items', 'metal_items', 'distinct_days', 'class_goal')),
  threshold integer not null check (threshold > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.user_badges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  badge_id uuid not null references public.badges(id) on delete cascade,
  awarded_at timestamptz not null default now(),
  unique(user_id, badge_id)
);

-- 9. Görevler ve İlerleme
create table if not exists public.missions (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text not null,
  mission_type text not null check (mission_type in ('weekly', 'monthly', 'special')),
  scope text not null default 'individual' check (scope in ('individual', 'class')),
  target_material text not null default 'any' check (target_material in ('any', 'pet', 'glass', 'metal')),
  target_count integer not null check (target_count > 0),
  bonus_points integer not null check (bonus_points >= 0),
  class_id uuid references public.classes(id) on delete set null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.mission_progress (
  id uuid primary key default gen_random_uuid(),
  mission_id uuid not null references public.missions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  current_count integer not null default 0,
  completed_at timestamptz,
  reward_claimed_at timestamptz,
  updated_at timestamptz not null default now(),
  unique(mission_id, user_id)
);

-- 10. Ödüller ve Talepler
create table if not exists public.rewards (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text not null,
  icon_key text not null default 'gift',
  points_cost integer not null check (points_cost > 0),
  stock integer check (stock is null or stock >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.reward_redemptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  reward_id uuid not null references public.rewards(id) on delete restrict,
  points_spent integer not null check (points_spent > 0),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'delivered')),
  admin_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 11. Denetim Kayıtları (Audit Logs)
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor text not null,
  action text not null,
  entity_type text not null,
  entity_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- 12. Atomik Ödül Talebi RPC
create or replace function public.redeem_reward_atomic(p_user_id uuid, p_reward_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reward record;
  v_balance integer;
  v_redemption_id uuid;
begin
  perform 1 from public.profiles where id = p_user_id and is_active = true for update;
  if not found then
    raise exception 'USER_NOT_ACTIVE';
  end if;

  select * into v_reward from public.rewards where id = p_reward_id and is_active = true for update;
  if not found then
    raise exception 'REWARD_NOT_FOUND';
  end if;

  if v_reward.stock is not null and v_reward.stock <= 0 then
    raise exception 'OUT_OF_STOCK';
  end if;

  select coalesce(sum(delta), 0)::integer into v_balance
  from public.point_transactions
  where user_id = p_user_id;

  if v_balance < v_reward.points_cost then
    raise exception 'INSUFFICIENT_POINTS';
  end if;

  if v_reward.stock is not null then
    update public.rewards set stock = stock - 1 where id = p_reward_id;
  end if;

  insert into public.reward_redemptions (user_id, reward_id, points_spent, status)
  values (p_user_id, p_reward_id, v_reward.points_cost, 'pending')
  returning id into v_redemption_id;

  insert into public.point_transactions (user_id, delta, tx_type, reference_id, description, created_by)
  values (p_user_id, -v_reward.points_cost, 'reward_redeem', v_redemption_id::text, 'Ödül talebi: ' || v_reward.title, 'student');

  return jsonb_build_object(
    'redemption_id', v_redemption_id,
    'points_spent', v_reward.points_cost,
    'new_balance', v_balance - v_reward.points_cost
  );
end;
$$;

-- RLS Etkinleştirme
alter table public.classes enable row level security;
alter table public.profiles enable row level security;
alter table public.rfid_cards enable row level security;
alter table public.impact_factors enable row level security;
alter table public.device_registry enable row level security;
alter table public.recycling_events enable row level security;
alter table public.point_transactions enable row level security;
alter table public.badges enable row level security;
alter table public.user_badges enable row level security;
alter table public.missions enable row level security;
alter table public.mission_progress enable row level security;
alter table public.rewards enable row level security;
alter table public.reward_redemptions enable row level security;
alter table public.audit_logs enable row level security;

-- Sınıflar, rozetler, görevler, ödüller, onaylı faktörler okunabilir
create policy "classes_read_active" on public.classes for select using (is_active = true);
create policy "badges_read_active" on public.badges for select using (is_active = true);
create policy "missions_read_active" on public.missions for select using (is_active = true);
create policy "rewards_read_active" on public.rewards for select using (is_active = true);
create policy "impact_factors_read_approved" on public.impact_factors for select using (is_approved = true and is_active = true);

-- Öğrenci yalnızca kendi kayıtlarını okuyabilir; hiçbir ledger/event tablosuna doğrudan yazamaz
create policy "profiles_read_own" on public.profiles for select using (auth.uid() = id);
create policy "rfid_read_own" on public.rfid_cards for select using (auth.uid() = user_id);
create policy "events_read_own" on public.recycling_events for select using (auth.uid() = user_id);
create policy "transactions_read_own" on public.point_transactions for select using (auth.uid() = user_id);
create policy "user_badges_read_own" on public.user_badges for select using (auth.uid() = user_id);
create policy "mission_progress_read_own" on public.mission_progress for select using (auth.uid() = user_id);
create policy "redemptions_read_own" on public.reward_redemptions for select using (auth.uid() = user_id);

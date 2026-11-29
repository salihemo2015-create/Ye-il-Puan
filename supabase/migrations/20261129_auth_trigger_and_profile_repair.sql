-- YEŞİL PUAN V2 — Güvenli ve Geriye Uyumlu Kimlik Doğrulama Tetikleyici Onarımı
-- Mevcut verileri silmez, tablo düşürmez (DROP TABLE / DELETE içermez).
-- auth.users ile public.profiles senkronizasyonunu güvence altına alır.

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_class_id uuid;
  v_full_name text;
  v_email text;
begin
  v_email := lower(trim(coalesce(new.email, '')));
  v_full_name := coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'), ''), split_part(v_email, '@', 1));
  begin
    v_class_id := nullif(trim(new.raw_user_meta_data->>'class_id'), '')::uuid;
  exception when others then
    v_class_id := null;
  end;

  insert into public.profiles (id, full_name, email, class_id, role, is_active)
  values (new.id, v_full_name, v_email, v_class_id, 'student', true)
  on conflict (id) do update
    set email = excluded.email,
        full_name = coalesce(nullif(public.profiles.full_name, ''), excluded.full_name),
        class_id = coalesce(public.profiles.class_id, excluded.class_id),
        updated_at = now();

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Eski kayıtlarda trigger çalışmadığı için profiles satırı eksik kalmış auth.users kayıtlarını
-- mevcut rolleri/puanları bozmadan güvenli biçimde tamamlar:
insert into public.profiles (id, full_name, email, class_id, role, is_active)
select
  u.id,
  coalesce(nullif(trim(u.raw_user_meta_data->>'full_name'), ''), split_part(lower(trim(coalesce(u.email, ''))), '@', 1)),
  lower(trim(coalesce(u.email, ''))),
  case
    when nullif(trim(u.raw_user_meta_data->>'class_id'), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then (trim(u.raw_user_meta_data->>'class_id'))::uuid
    else null
  end,
  'student',
  true
from auth.users u
left join public.profiles p on p.id = u.id
where p.id is null
on conflict (id) do nothing;

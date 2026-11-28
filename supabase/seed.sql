-- YEŞİL PUAN V2 — Başlangıç Verileri (Demo rozetler, görevler, ödüller, sınıflar ve kaynaklı CO2e katsayıları)
-- Varsayılan öğrenci hesabı veya gerçek API anahtarı içermez.

insert into public.device_registry (id, bin_name)
values ('default-bin-01', 'Okul Ana Geri Dönüşüm Kutusu')
on conflict (id) do nothing;

insert into public.classes (name, grade_level, student_capacity, target_items, is_active) values
  ('9-A', '9. Sınıf', 28, 200, true),
  ('9-B', '9. Sınıf', 26, 200, true),
  ('10-A', '10. Sınıf', 30, 220, true),
  ('10-B', '10. Sınıf', 29, 220, true),
  ('11-A', '11. Sınıf', 25, 180, true)
on conflict (name) do nothing;

insert into public.badges (slug, title, description, icon_key, rule_type, threshold, is_active) values
  ('ilk-adim', 'İlk Adım', 'İlk onaylı atığını geri dönüşüm kutusuna kazandırdın.', 'sprout', 'total_items', 1, true),
  ('yesil-10', 'Yeşil 10', 'Toplam 10 onaylı atık teslim ettin.', 'leaf', 'total_items', 10, true),
  ('yesil-50', 'Yeşil 50', 'Toplam 50 onaylı atık ile sürdürülebilirlik öncüsü oldun.', 'award', 'total_items', 50, true),
  ('cam-ustasi', 'Cam Ustası', '20 adet cam atığı doğru hazneye yönlendirdin.', 'sparkles', 'glass_items', 20, true),
  ('pet-avcisi', 'PET Avcısı', '30 adet PET içecek şişesini geri dönüşüme kazandırdın.', 'droplets', 'pet_items', 30, true),
  ('metal-ustasi', 'Metal Ustası', '15 adet metal kutuyu geri dönüşüme kazandırdın.', 'shield', 'metal_items', 15, true),
  ('istikrarli', 'İstikrarlı', '7 farklı takvim gününde en az bir onaylı geri dönüşüm yaptın.', 'calendar', 'distinct_days', 7, true),
  ('sinif-elcisi', 'Sınıf Elçisi', 'Sınıfın dönem geri dönüşüm hedefine ulaştığında aktif katılımcı oldun.', 'trophy', 'class_goal', 1, true)
on conflict (slug) do nothing;

insert into public.missions (title, description, mission_type, scope, target_material, target_count, bonus_points, starts_at, ends_at, is_active) values
  ('Haftalık PET Hedefi', 'Bu hafta 5 adet PET içecek şişesi teslim et.', 'weekly', 'individual', 'pet', 5, 20, date_trunc('week', now()), date_trunc('week', now()) + interval '7 days', true),
  ('Aylık Cam Koruyucusu', 'Bu ay 10 adet cam şişe veya kavanoz teslim et.', 'monthly', 'individual', 'glass', 10, 60, date_trunc('month', now()), date_trunc('month', now()) + interval '1 month', true),
  ('Haftalık Düzenli Katılım', 'Bu hafta toplam 8 onaylı atık teslim et.', 'weekly', 'individual', 'any', 8, 30, date_trunc('week', now()), date_trunc('week', now()) + interval '7 days', true),
  ('Okul Dönemi Sınıf Hedefi', 'Sınıf olarak 200 onaylı atık toplayarak topluluk bonusunu açın.', 'special', 'class', 'any', 200, 50, now() - interval '7 days', now() + interval '60 days', true);

insert into public.rewards (title, description, icon_key, points_cost, stock, is_active) values
  ('Kantin İçecek Kuponu', 'Okul kantininde 1 adet doğal meyve suyu veya ayran için geçerlidir.', 'cup', 40, 25, true),
  ('Geri Dönüştürülmüş Defter', '100 yapraklı sert kapaklı çevre dostu okul defteri.', 'book', 75, 15, true),
  ('Paslanmaz Çelik Matara', 'Okul logosu baskılı 500 ml yeniden kullanılabilir matara.', 'bottle', 150, 10, true),
  ('Fidan Dikim Sertifikası', 'Öğrenci adına okul bahçesi veya TEMA iş birliği ile fidan dikimi.', 'tree', 120, null, true);

-- Kaynaklı bilimsel CO2e faktörleri (kg CO2e önlenen / kg malzeme)
insert into public.impact_factors (
  material, kg_co2e_per_kg, virgin_kg_co2e_per_kg, recycled_process_kg_co2e_per_kg,
  source_title, source_url, year, region, methodology, notes, is_approved, is_active, created_by, approved_at
) values
  (
    'pet', 1.5000, 2.7300, 1.2300,
    'US EPA WARM v16 / PlasticsEurope Eco-profiles (PET Bottle-Grade)',
    'https://www.epa.gov/warm',
    2023, 'Avrupa / Küresel Referans',
    'Beşikten kapıya (cradle-to-gate) birincil PET üretimi ile mekanik geri dönüşüm ikame farkı; toplama ve ayırma taşıması hariç/ortalama kabul.',
    'Yalnızca net PET şişe kütlesi için geçerlidir. Kapak/etiket ayrıştırma kayıpları yerel tesise göre değişebilir.',
    true, true, 'system-seed', now()
  ),
  (
    'glass', 0.3100, 0.8600, 0.5500,
    'FEVE European Container Glass Federation — LCA Report',
    'https://feve.org/about-glass/life-cycle-assessment/',
    2022, 'Avrupa Birliği',
    'Kırık cam (cullet) ikamesinin fırın ergitme enerjisi ve karbonat ayrışma emisyonlarındaki net azaltımı.',
    'Renk ayrımı (şeffaf/yeşil/kahverengi) verimliliği ve taşıma mesafesine duyarlıdır.',
    true, true, 'system-seed', now()
  ),
  (
    'metal', 8.1000, 9.1600, 1.0600,
    'European Aluminium — Environmental Profile Report (Alüminyum Kutu)',
    'https://european-aluminium.eu/',
    2023, 'Avrupa',
    'Birincil elektroliz alüminyum üretimi ile ikincil ergitme (remelting) arasındaki net sera gazı farkı.',
    'Alüminyum içecek kutuları için geçerlidir; çelik/teneke kutularda faktör daha düşüktür (~1.8 kg CO2e/kg).',
    true, true, 'system-seed', now()
  );

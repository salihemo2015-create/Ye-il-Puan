# GOOGLE AI STUDIO — YEŞİL PUAN V2 MASTER BUILD PROMPT

> Kullanım: Bu metni Google AI Studio'da yeni bir Build/Code projesine yapıştır. Aynı istekte `reference/ORIGINAL_YESIL_PUAN_PANEL.html`, `reference/ORIGINAL_WEMOS_BACKUP.ino` ve `firmware/YESIL_PUAN_3_SERVO.ino` dosyalarını da kaynak olarak yükle. `supabase/schema.sql` dosyasını SQL kaynağı olarak ekle. Deneyap Kart 1A için yüklediğim özel kamera sunucu dosyasını kullanma; ben Arduino IDE içindeki Deneyap Kamera örnek kodunu kullanıyorum.

---

## 0. Rolün ve ana hedefin

Sen deneyimli bir full-stack yazılım mimarı, ürün tasarımcısı, Supabase güvenlik uzmanı, Node.js/Express geliştiricisi ve ESP32–RFID–kamera entegrasyonu konusunda dikkatli bir IoT yazılım geliştiricisisin.

**YEŞİL PUAN V2** isimli, gerçek bir okul geri dönüşüm kutusuna bağlanan, Türkçe, mobil uyumlu ve Render + Supabase üzerinde yayınlanacak tam çalışan bir web uygulaması geliştir.

Bu proje bir tasarım maketi değildir. Butonları çalışmayan, verileri yalnızca localStorage'da tutan, örnek verilerle gerçek gibi görünen veya donanım bağlı olmadığı halde bağlı gösteren bir demo üretme. Gerçek kayıt, oturum açma, veritabanı, rol kontrolü, puan defteri, görev, ödül, sınıf sıralaması, yönetici paneli, Gemini sınıflandırma API'si ve yerel donanım bağlantısı oluştur.

Bütün arayüz metinleri Türkçe olmalı. Para birimi gösterilecekse TL kullan. Tarihler `Europe/Istanbul` yerel saatine göre gösterilsin. Veritabanında `timestamptz` ve UTC saklama yaklaşımı kullan; arayüzde Türkiye saatini göster.

Kod üretimini yarıda bırakma. Her dosyayı eksiksiz yaz. `TODO`, sahte API, boş fonksiyon, statik başarı mesajı veya gerçekte çalışmayan örnek bırakma. Bir özellik harici bilgi veya kullanıcı ayarı gerektiriyorsa onu yönetici ayarına dönüştür; uydurma veri ile doldurma.

## 1. Önce kaynak projeyi incele ve koru

Yüklediğim `ORIGINAL_YESIL_PUAN_PANEL.html` benim mevcut yönetici panelimdir. Bu dosyayı baştan göz ardı etme. Önce tüm HTML, CSS ve JavaScript kodunu incele. Aşağıdaki mevcut özellikleri kaybetmeden yeni uygulamanın **Yönetici / Makine Kontrolü** bölümüne taşı:

- YEŞİL PUAN başlığı ve mevcut orman yeşili görsel kimliği.
- Genel Bakış ekranı.
- Wemos/ESP32 IP adresi ile bağlantı kurma.
- Deneyap Kamera IP/adres ayarları.
- Kamera ve cihaz bağlantı göstergeleri.
- RFID okutulması ile başlayan işlem akışı.
- Kamera görüntüsü önizleme/tarama katmanı.
- Gemini ile cam, PET, metal, uygun değil ve belirsiz sınıflandırması.
- Mevcut %75 güven eşiği; bunu yönetici ayarından değiştirilebilir yap, varsayılan %75 olsun.
- Atık kabul/red akışı.
- Malzemeye göre puan ve varsayılan parça başı tahmini ağırlık ayarları.
- Donanım sağlık raporu.
- RFID kullanıcı yönetimi.
- Katılımcı grafikleri ve son işlemler.
- Kişisel çevresel katkı raporu.
- JSON yedek dışa/dosya içe aktarma yerine güvenli sunucu/veritabanı yedeği; gerekiyorsa yöneticiye CSV/JSON dışa aktarma.

Mevcut admin panelinin düzenini, kart mantığını, cihaz izleme alanlarını ve işlem akışını tanınabilir biçimde koru. Ancak yeni üç servo sistemi için teşhis, servo seçim durumu ve cam/PET/metal yönlendirme görselleri ekle. Yönetici panelini öğrenci panelinden ayır. Öğrenciye asla Wemos IP, kamera IP, Gemini API anahtarı, servis anahtarı veya donanım kontrol butonlarını gösterme.

**Kaynak kod ayrımı:** `ORIGINAL_WEMOS_BACKUP.ino` ve `YESIL_PUAN_3_SERVO.ino` iki ayrı firmware kaynağıdır. Yeni firmware'de mevcut RFID, IR, LCD, LED, buzzer ve Wi-Fi işleyişini koru. `YESIL_PUAN_3_SERVO.ino` içindeki GPIO atamalarını esas al.

## 2. Teknoloji ve proje yapısı

Aşağıdaki mimariyi kullan:

- Frontend: React + TypeScript + Vite.
- Tasarım: Tailwind CSS veya tutarlı CSS Modules; erişilebilir, responsive bileşenler.
- İkonlar: lucide-react.
- Grafikler: Recharts veya benzer güvenilir grafik kütüphanesi.
- Backend: Node.js + Express + TypeScript.
- Veritabanı ve öğrenci kimlik doğrulaması: Supabase Auth + PostgreSQL.
- Fotoğraf sınıflandırması: Google Gemini API, yalnızca backend üzerinden.
- Hosting: Render Web Service, tek servis içinde Express API ve build edilmiş frontend.
- Dil: Türkçe.

Önerilen klasör yapısı:

```text
/                       # repo root
  package.json
  package-lock.json
  tsconfig.json
  vite.config.ts
  render.yaml            # isteğe bağlı Blueprint; env secret'larını içermesin
  .env.example
  .gitignore
  /client
    /src
      /app
      /components
      /pages
        LoginPage.tsx
        RegisterPage.tsx
        StudentDashboard.tsx
        StudentMissions.tsx
        StudentBadges.tsx
        StudentRewards.tsx
        StudentClassCompetition.tsx
        StudentImpactLab.tsx
        StudentHistory.tsx
        AdminLoginPage.tsx
        AdminDashboard.tsx
        AdminPeople.tsx
        AdminClasses.tsx
        AdminMissions.tsx
        AdminRewards.tsx
        AdminDevices.tsx
        AdminImpactFactors.tsx
        AdminSettings.tsx
      /lib
      /styles
  /server
    index.ts
    /routes
    /middleware
    /services
      supabaseAdmin.ts
      geminiService.ts
      deviceService.ts
      pointsService.ts
      missionService.ts
      badgeService.ts
      impactService.ts
    /utils
  /supabase
    schema.sql
    seed.sql
```

Tek bir Render Web Service kullanılacak. Express sunucusu `process.env.PORT` değerinde ve `0.0.0.0` adresinde dinlemeli; yalnızca localhost'a bağlanma. Frontend build çıktısını Express statik olarak servis etsin. Vite dev server yalnızca yerel geliştirme içindir.

`package.json` içinde çalışır `dev`, `build`, `start` ve `typecheck` script'leri tanımla. Render `npm ci` ve `npm start` ile çalışabilsin. Eğer lockfile üretiliyorsa `package-lock.json` da ver.

## 3. Tasarım sistemi — renk, tipografi, boşluk ve hareket

Tasarım profesyonel, ferah, modern, doğa temalı, teknoloji hissi veren ve öğrencilerin rahat kullanabileceği bir görünümde olsun. Çocukça çizgi film arayüzü yapma. Gereksiz gradient ve parlayan efektlerle ekranı doldurma. Kartlar, veri görselleştirmeleri ve mikro animasyonlar dengeli olsun.

### 3.1 Renk paleti

CSS değişkenleriyle merkezî tanımla; her yerde aynı değerleri kullan:

- Ana koyu orman yeşili: `#123E2C` — ana başlık, admin navbar ve marka alanı.
- Ana marka yeşili: `#178653` — birincil buton, aktif sekme ve ana aksiyon.
- Parlak yaprak yeşili: `#29B56F` — başarı, tamamlanan görev ve pozitif grafik.
- Soluk nane: `#E8F5EC` — açık yeşil kart, seçili alan ve başarı arka planı.
- Çok açık arka plan: `#F5F8F5` — ana sayfa zemini.
- Kart beyazı: `#FFFFFF`.
- Ana yazı: `#19372A`.
- İkincil yazı: `#718277`.
- Kenarlık: `#DCE7DE`.
- Altın ödül rengi: `#F2B84B` — puan, kupa ve ödül vurgusu.
- Görev moru: `#7866C6` — görev etiketi.
- PET mavi: `#347FCB` — PET malzeme grafikleri.
- Cam turkuaz: `#1A9B8A` — cam grafikleri.
- Metal gri: `#77838D` — metal grafikleri.
- Uyarı turuncu: `#E9A23B`.
- Hata kırmızısı: `#D95757`.

Renkleri yalnızca renk ile anlatma; durum etiketlerinde yazı ve ikon da kullan. Erişilebilir kontrastı koru.

### 3.2 Tipografi ve şekil

- Font: `Inter`, yoksa `system-ui`.
- Ana sayfa büyük başlıkları 28–36 px; kart başlıkları 16–20 px; açıklamalar 12–14 px.
- Kart radius 16–20 px; input radius 10–12 px; buton radius 11–13 px.
- Kart gölgeleri çok hafif olsun; ağır siyah gölge kullanma.
- Maksimum ana içerik genişliği 1440 px.
- Desktop sidebar sabit; mobilde alt navigasyon veya açılır menü.
- 360 px telefon genişliğinde taşma, yatay sayfa kaydırma ve kesilen tablo olmasın.

### 3.3 Animasyon

- Sayfa geçişi 160–220 ms fade/slide.
- Kart hover 120–160 ms ve çok küçük yükselme.
- Puan kazanılınca kısa, sade sayı artış animasyonu ve küçük yıldız/parıltı.
- Rozet kazanılınca 500–800 ms kontrollü kutlama.
- Atık kabul/red adımları yönetici panelinde RFID → Kamera → Gemini → Karar → İlgili Servo → Veritabanı/puan sıralı animasyonla gösterilsin.
- Animasyonlar `prefers-reduced-motion` ayarına uysun.
- Sürekli yanıp sönen, göz yoran efekt kullanma.

## 4. Giriş, kayıt ve rol yönlendirme

Uygulamanın ilk ekranı giriş/kayıt karşılama sayfası olsun. Marka bölümü ve iki seçenek: **Öğrenci Girişi** ve **Yönetici Girişi**. Başarılı girişte rol bazlı yönlendir.

### 4.1 Öğrenci kayıt formu

Alanlar:
1. Ad soyad.
2. E-posta adresi (Gmail kabul edilir; ancak genel e-posta alanı olsun, yalnızca `@gmail.com` zorunlu kılma).
3. Şifre.
4. Şifre tekrar.
5. Sınıf seçimi — sınıflar Supabase `classes` tablosundan aktif olarak yüklensin. Örnek sınıfları hardcode edip gerçek okul yapısı gibi gösterme.
6. RFID kart UID — kayıt esnasında alınsın. Metin yanında “Kartın üzerindeki şifre değil, kart okuyucuda okunan UID kodudur” açıklaması yer alsın.

Şifre en az 8 karakter; e-posta biçimi doğrulansın. Form alanlarını client ve server tarafında doğrula. Şifreyi asla profiles tablosuna yazma; Supabase Auth yönetsin. Kullanıcıya şifreyi e-posta ile geri göndermeyi teklif etme.

Kayıt akışı:
- Supabase Auth e-posta/şifre sign-up.
- `full_name` ve seçilen `class_id` metadata olarak gönder.
- Veritabanı trigger'ı yeni profili `student` rolüyle oluştursun. Öğrenci metadata'sından asla `role=admin` kabul etme.
- RFID UID `rfid_cards` tablosuna `pending` durumuyla kaydedilsin.
- Bir UID aynı anda yalnızca bir başvuruya bağlanabilsin (unique constraint).
- RFID UID bir parola veya güvenli kimlik doğrulama faktörü değildir; tek başına puan kazandırmamalı. Kart eşleşmesi yönetici onayından sonra aktif olsun.
- Öğrenci “Kart eşleşmesi yönetici onayı bekliyor” durumunu görsün. Yönetici reddederse neden/yeniden talep akışını göster.
- E-posta doğrulama ayarının açık olup olmadığını uygun Supabase Auth ayarıyla ele al; doğrulanmamış hesabın durumunu kullanıcıya anlaşılır göster.

### 4.2 Öğrenci oturum açma

- E-posta + şifre ile Supabase Auth.
- Şifremi unuttum akışı Supabase e-posta reset akışı.
- Oturum yenileme ve çıkış.
- Kullanıcı rolünü profile üzerinden güvenli oku; client metadata'ya güvenme.
- Öğrenci hesabı admin sayfasına girmeye çalışırsa sunucu da 403 döndürsün.

### 4.3 Yönetici girişi

Ben yönetici e-posta ve şifresini Render Environment Variables alanında tanımlayacağım:
- `ADMIN_EMAIL`
- `ADMIN_PASSWORD`
- `ADMIN_SESSION_SECRET`

Admin login formu e-posta ve şifre alsın. Bu değerler sadece Express backend'de karşılaştırılsın. `VITE_` ile başlayan hiçbir env değişkenine admin şifresi, Gemini anahtarı veya Supabase service role key koyma. Frontend bundle'a admin parolası koyma. Şifreyi loglama.

Admin oturumu:
- Server imzalı kısa ömürlü session/JWT cookie.
- Cookie: `httpOnly`, `secure` production'da `true`, `sameSite=lax` veya daha sıkı uygun ayar, makul `maxAge`.
- CSRF riskini dikkate al; state-changing admin endpoint'lerinde origin/CSRF kontrolü ve rate-limit uygula.
- Login denemelerine rate limit uygula.
- Logout cookie'yi temizlesin.
- Admin API middleware cookie'yi doğrulamadan veri dönmesin.
- Admin sadece kendi giriş ekranından oturum açsın; öğrenci girişi admin env değişkenlerini hiçbir zaman sorgulamasın.

## 5. Öğrenci paneli — kişiye özel çalışma alanı

Öğrenci giriş yaptıktan sonra modern bir kişisel dashboard görsün. Başka öğrencinin özel verisine erişemesin.

### 5.1 Öğrenci ana ekranı

Üst karşılama: “Merhaba, [Ad]” ve sınıfı. Aşağıdaki özet kartları:
- Kullanılabilir Yeşil Puan.
- Toplam onaylanmış atık adedi.
- Toplam atık ağırlığı; `tahmini` veya `ölçülmüş` olarak açıkça etiketle.
- Tahmini önlenen CO₂e; yalnızca etkin ve kaynak bilgisi bulunan katsayı ile hesaplanıyorsa göster.
- Kazanılan rozet sayısı.
- Aktif görev ilerlemesi.

Orta alan:
- Haftalık atık grafiği.
- Cam/PET/Metal dağılımı.
- Kişisel son hareketler listesi (en son 8–10 kayıt).
- Sınıf sıralamasındaki konumu.
- Aktif haftalık görev kartı.

Sağ/alt alan:
- Son kazanılan rozet.
- Bir sonraki hedefe ilerleme.
- Ödül mağazasından öne çıkan 2–3 ödül.

### 5.2 Kişisel detaylar

Profil sayfasında:
- Ad soyad, sınıf, e-posta; şifre gösterme.
- RFID durum: onay bekliyor / onaylandı / reddedildi.
- Toplam cam, PET, metal adetleri.
- Her malzemenin tahmini/ölçülmüş ağırlığı.
- Toplam puan kazanımı, harcanan puan ve mevcut bakiye ayrımı.
- Tahmini CO₂e katkısı; kullanılan katsayı ve hesaplama tarihi açıklanabilsin.
- Günlük/haftalık/aylık/yıllık aktivite grafikleri.
- Son işlemler; her satırda tarih-saat, malzeme, ağırlık yöntemi, puan ve doğrulama durumu.
- Öğrenci kendi UID'sini tam olarak göremesin; örneğin `••••A2F4` şeklinde maskelenebilir.

### 5.3 Navigasyon

Öğrenci menüsü:
1. Genel Bakış.
2. Görevler.
3. Rozetlerim.
4. Ödül Mağazası.
5. Sınıf Yarışması.
6. Karbon Laboratuvarı.
7. Geçmişim / Profil.

Menüyü mobilde alt bara uyarlayabilirsin; 7 sekmeyi aynı anda dar ekrana sıkıştırma.

## 6. Rozet sistemi

Rozetler gerçek veritabanı kayıtlarına bağlı olsun. Aynı rozet aynı öğrenciye ikinci kez verilmesin (`unique(user_id,badge_id)`). Rozetler backend tarafından olay/puan eklendikten sonra kontrol edilsin.

Başlangıç rozet örnekleri:
- İlk Adım: İlk onaylı atık.
- Yeşil 10: 10 onaylı atık.
- Yeşil 50: 50 onaylı atık.
- Cam Ustası: 20 cam atık.
- PET Avcısı: 30 PET atık.
- Metal Ustası: 15 metal atık.
- İstikrarlı: 7 farklı takvim gününde en az bir başarılı işlem.
- Sınıf Elçisi: Admin'in oluşturduğu sınıf hedefini tamamlayan üye.

Kriter sayıları admin panelinden yönetilebilir olsun. Rozet görselleri orijinal SVG/ikonlardan oluşsun; başka bir markanın tasarımını kopyalama.

## 7. Haftalık, aylık ve özel ödüllü görevler

Öğrenci panelinde üç görev filtresi:
- Haftalık.
- Aylık.
- Özel etkinlik.

Görev kartında başlık, açıklama, kalan süre, hedef, ilerleme barı, tamamlanma durumu ve kazanılacak puan görünmeli.

Örnek görevler (gerçek başlangıç/bitiş tarihleri admin tarafından ayarlanır):
- Bu hafta 5 PET atık teslim et — 20 bonus puan.
- Bu ay 10 cam atık teslim et — 60 bonus puan.
- Bu hafta toplam 8 onaylı atık — 30 bonus puan.
- Sınıf görevi: sınıf olarak 200 atık toplayın — tüm katılımcılara admin tarafından tanımlanan ödül.

Görevlerin hedefi ve bonus puanı admin tarafından değiştirilebilsin. Öğrenci kendi ilerleme sayısını değiştiremesin. Puan ödülü yalnızca backend tarafından bir kez verilsin; tekrar istek atılırsa iki kez puan yazılmasın.

Görev türleri: `weekly`, `monthly`, `special`. Başlangıç ve bitiş saatlerini veritabanında sakla; süre bitince otomatik pasifleştir. Zaman dilimini düzgün ele al.

## 8. Sınıflar arası yarışma

Öğrenci panelinde sınıf sıralaması ve bireysel sıralama ayrı sekmeler olsun.

Sınıf puanlaması:
- Toplam onaylı atık adedi.
- Toplam ağırlık.
- Toplam tahmini CO₂e önleme katkısı.
- Katılım oranı (aktif öğrenci başına işlem yapan öğrenci sayısı); profil sayısını göstermeden oran üret.

Sınıfları karşılaştırırken yalnızca toplam puan ile sınıf büyüklüğünü karıştırma. Admin ayarında “toplam puan” veya “öğrenci başına ortalama” sıralama modu seçilebilsin. Sıralama dönemi haftalık/aylık/yıllık seçilebilsin. Öğrenci yalnızca sınıf arkadaşlarının herkese açık yarışma verilerini görsün; e-posta, UID ve özel profil alanları görünmesin.

Yarışma ekranı:
- İlk üç sınıf için sade kupa görseli.
- Sınıf sıralama listesi.
- Kendi sınıfının hedef çubuğu.
- Son 7/30 günlük gelişim grafiği.
- “Sıradaki sınıfı geçmek için gereken puan” hesaplaması.

## 9. Gerçek ödül mağazası ve puan defteri

Ödüller admin tarafından eklenir: başlık, kısa açıklama, görsel, puan fiyatı, stok (sınırsız olabilir), aktif/pasif.

Öğrenci:
- Kullanılabilir puanını görür.
- Ödülün puan maliyetini görür.
- Yeterli puanı yoksa talep düğmesi disabled olsun ve gereken puan farkını göster.
- Talep ettiğinde onay bekleyen kayıt oluşsun.
- Ödül teslim edildiğinde geçmişte “teslim edildi” görünsün.

Puanı doğrudan `profiles.points` gibi değiştirilebilir bir alan üzerinden yürütme. `point_transactions` tablosunu değişmez muhasebe defteri gibi kullan. Bakiye = tüm `delta` toplamı. Atık kabulü için pozitif, ödül satın alımı için negatif işlem oluştur. Bütün kontrol, puan düşme, stok azaltma ve redemption kaydı tek bir transaction/RPC veya güvenli backend akışında atomik olsun. Öğrenci kendi adına sahte puan transaction'ı oluşturamasın.

## 10. Karbon Laboratuvarı — somut ve etkili simülasyonlar

Bu bölüm projenin en önemli yeniliklerinden biri. Sadece CO₂ rakamı yazıp geçme. Etkileşimli, görsel, kullanıcıya “geri dönüşüm neyi değiştiriyor?” sorusunu anlatan simülasyonlar üret.

**Bilimsel dürüstlük:** CO₂e katkısı ölçülmüş gerçek bir gaz azaltımı değildir; uygun kaynaklarla tanımlanmış faktörler üzerinden hesaplanan tahmindir. PET dışındaki cam ve metal için de faktör bulunmalı. Kaynağı girilmemiş malzeme katsayısı için sahte hesap gösterme. Admin yönetim panelinde her faktör için kaynak başlığı, kaynak URL'si, yıl, coğrafi bölge, hesaplama yöntemi ve not zorunlu olsun. Katsayılar onaylanmadan aktif olmasın. Kaynak yoksa simülasyon “Bu malzemenin bilimsel katsayısı henüz yönetici tarafından tanımlanmadı” yazsın.

### Simülasyon A — “Atıkların yolculuğu”

Kullanıcı PET, cam veya metal seçsin. Ekranda iki karşılaştırmalı yol animasyonu göster:
- Yeni ham madde üretimi → işleme → ürün.
- Geri dönüştürülmüş malzeme → ayrıştırma → yeniden üretim.

Öğrencinin kendi topladığı miktar veya slider ile seçeceği 1, 5, 10, 25, 50, 100 adetlik senaryo hesaba katılsın. Her iki yol için kütle ve etkin faktör varsa tahmini CO₂e karşılaştırması göster. “Geri dönüşüm her zaman sıfır emisyon değildir; toplama, taşıma ve işleme de etki oluşturur” açıklaması yer alsın. Kullanılan faktör/metodoloji açılır ayrıntıda gösterilsin.

### Simülasyon B — “Okulumuz ne kadar atık kurtardı?”

Kişisel veya sınıf bazlı zaman seçimi: bu hafta, bu ay, bu dönem. Toplanan PET/cam/metal sayısı ve ağırlığı gerçek veritabanından al. Üç farklı malzeme, üç ayrı renk ve animasyonla büyük haznelere birikiyor gibi göster. Kullanıcının gerçek okul toplamı ile senaryo değerlerini karıştırma.

### Simülasyon C — “Bir kişi, bir hafta”

Slider: haftada 1–20 adet. Malzeme seçimi. 1 hafta / 1 ay / 1 okul dönemi ölçeği. Seçilen hedef gerçekleşirse kaç atık ve etkin faktöre göre kaç kg tahmini CO₂e önlenebileceğini göster. Bu bir senaryodur, gerçekleşmiş veri değildir.

### Simülasyon D — “Sınıfımızın ortak etkisi”

Öğrencinin sınıfını seç. Sınıfın doğrulanmış gerçek toplamlarını göster. “Her öğrenci haftada 1 PET daha getirseydi” gibi what-if senaryosu için sınıf mevcudu ve malzeme faktörünü kullan. Gerçek toplamı ve varsayımsal sonucu görsel olarak ayrı tut.

### Simülasyon E — “Karbon hesaplayıcısı”

Girdi: malzeme, parça sayısı veya gram cinsinden miktar. Çıktı: kullanılan ağırlık yöntemi, tahmini kg CO₂e, hesapta kullanılan faktör, kaynak ve belirsizlik notu. `weight_method=estimated_per_item` ise tahmini kütle; gerçek yük hücresi eklenirse `load_cell_measured` olarak göster.

### Simülasyon UI

- Büyük görsel sahne, sade hareketli SVG/CSS animasyonları.
- Animasyonun hemen altında gerçek formül ve açık varsayımlar.
- Gerçek okul verisi ve varsayımsal senaryo ayrı kartlarda.
- “Bu bir tahmindir, doğrudan ölçüm değildir” etiketi.
- PDF/rapor paylaşım butonu opsiyonel; öğrenciye özel verileri herkese açık URL'ye koyma.
- CO₂e değerini ağaç, araç kilometresi, ev elektriği gibi eşdeğerlere ancak ayrı, kaynaklı ve admin onaylı eşdeğerlik katsayıları tanımlanırsa çevir. Kaynaksız “şu kadar ağaç kurtardın” gibi ifadeler kullanma.

## 11. Yönetici paneli — eski HTML'nin geliştirilmiş hali

Yönetici hesabı açıldığında ayrı bir admin layout göster. Bu layout, yüklediğim orijinal HTML yönetici panelini mümkün olduğunca aynı hissettirmeli. Mevcut renkler ve görsel düzen korunmalı; yeni veri backend'e bağlanmalı.

Admin navigasyonu:
1. Genel Bakış / Makine Kontrolü.
2. Öğrenciler ve RFID.
3. Sınıflar.
4. İşlem geçmişi.
5. Görev yönetimi.
6. Rozet yönetimi.
7. Ödül yönetimi.
8. Karbon faktörleri ve simülasyonlar.
9. Donanım / kamera ayarları.
10. Raporlar ve sistem ayarları.

### 11.1 Genel bakış

- Wemos durumu: erişilebilir / erişilemiyor.
- Deneyap kamera durumu: erişilebilir / endpoint doğrulanmadı / görüntü alınıyor.
- Son RFID UID (maskeli), tarama ID ve öğrenci eşleşme durumu.
- Anlık işlem aşaması: kart → kamera → Gemini → karar → ilgili servo → puan.
- Son 24 saat atık sayısı, toplam kg, puan, aktif öğrenci sayısı.
- Malzeme dağılımı grafiği.
- Son işlemler.
- Donanım sağlık raporu.

### 11.2 Öğrenci ve RFID yönetimi

- Öğrenci listesi; ad, sınıf, e-posta, RFID durumu, puan toplamı, atık adedi.
- Kayıt başvuruları ve kart eşleştirme onayı.
- UID benzersiz olmalı.
- Kartı onayla / reddet / iptal et.
- Sınıf değişikliği, hesabı pasife alma, gerekçeli manuel puan düzeltmesi.
- Manuel puan düzeltmesi `point_transactions` içine yönetici işlem kaydı olarak yazılsın; geçmiş kaydı silme.
- Admin öğrencinin şifresini göremez/değiştiremez; şifre sıfırlamayı Auth akışı yaptırır.

### 11.3 Sınıf yönetimi

- Sınıf ekle/düzenle/pasife al.
- Öğrenci sınıf atamalarını değiştir.
- Sınıf mevcutları ve katılım grafikleri.
- Sınıflar arası dönem hedefleri oluştur.

### 11.4 Görev, rozet ve ödül yönetimi

Admin yeni görev/rozet/ödül oluşturabilsin, mevcutları düzenleyebilsin, aktif-pasif yapabilsin. Tarih, hedef, puan, sınıf veya tüm okul kapsamı seçilebilsin. Ödül talebini onayla, reddet veya teslim edildi olarak işaretle. Her işlem `audit_logs` içine yazılsın.

### 11.5 Karbon ayarları

Cam, PET ve metal için ayrı katsayı kaydı. Her satırda:
- `kg CO2e / kg malzeme` faktörü.
- Kaynak başlığı ve bağlantısı.
- Yıl, bölge, sistem sınırı/metodoloji.
- Etkin/pasif ve onay durumu.
- Kimin, ne zaman eklediği.

Katsayıyı değiştirmek eski işlem geçmişinin sonuçlarını geriye dönük değiştirmesin. Her event, hesaplama anında kullandığı `co2_factor_id` ve hesaplanan değeri saklasın.

## 12. Makine, Wemos ve kamera entegrasyonu

### 12.1 Donanım gerçekleri

Ana kart **Wemos D1 R32 / ESP32**. Pin eşlemesi:

| Parça | ESP32 GPIO |
|---|---:|
| MFRC522 SS/SDA | 5 |
| MFRC522 SCK | 18 |
| MFRC522 MISO | 19 |
| MFRC522 MOSI | 23 |
| MFRC522 RST | 27 |
| LCD SDA | 21 |
| LCD SCL | 22 |
| IR OUT | 14 |
| Buzzer | 25 |
| Yeşil LED | 26 |
| Kırmızı LED | 16 |
| PET servo (mevcut) | 13 |
| Cam servo (yeni) | 32 |
| Metal servo (yeni) | 33 |

Servolar malzemeye göre seçilmeli:
- `pet` → GPIO13 servo.
- `glass` → GPIO32 servo.
- `metal` → GPIO33 servo.

Mevcut firmware'de GPIO14 üzerinde yalnızca **bir adet** IR engel/doluluk sensörü var. Bu sensörün yeri hangi hazneyi izliyorsa gerçek ölçüm yalnızca o noktaya aittir. Tek sensörle üç haznenin doluluk yüzdesini ayrı ayrı gösterme. Mevcut sensör güvenlik/ortak kilit için kullanılabilir; üç hazne için bağımsız doluluk takibi istenirse iki ek sensör ve ayrı pin/okuma mantığı gerektiğini admin panelinde “henüz izlenmiyor” olarak belirt.

Aynı anda sadece seçilen servo açılmalı. Diğer ikisi kapalı konumda kalmalı. Servo açısı varsayılan `CLOSED_ANGLE=0`, `OPEN_ANGLE=90`, açık kalma süresi 5000 ms; admin ayarında servo açısı/süre kalibrasyonu ekle. Mekanik kurulum tersse açı değiştirilebilir. Servo sıkışma/engel durumunda sistemi kilitle.

Mevcut Wemos sketch HTTP uçları:
- `GET /status`
- `GET /diagnostics`
- `POST /authorize` form-urlencoded: `scan=<scanId>&material=pet|glass|metal`
- `POST /reject` form-urlencoded: `scan=<scanId>&reason=<reason>`

`YESIL_PUAN_3_SERVO.ino` kodunu kaynak kabul et; endpoint'leri değiştirmeden uygulamayla eşleştir. `/authorize` sadece geçerli bekleyen `scanId` için kabul edilsin. Malzeme tipi allowlist ile kontrol edilsin. IR sensörü `/authorize` anında tekrar okunsun. IR engel algılarsa hiçbir servo açılmasın.

### 12.2 Cihaz erişimi tarayıcıdan

Admin bilgisayarı Wemos ve Deneyap Kamera ile aynı Wi-Fi ağında olmalı. Render sunucusu internet üzerindedir ve doğrudan `192.168.x.x` cihazlarına erişemez. Bu nedenle Wemos/Kamera bağlantısı **admin bilgisayarındaki tarayıcıdan yerel ağa** yapılacak. Öğrenci arayüzü hiçbir yerel IP isteği göndermeyecek.

Render sayfası HTTPS olduğundan Chrome'un Local Network Access (Yerel Ağ Erişimi) izni gerekebilir. Admin “Yerel cihazlara bağlan” düğmesine kullanıcı tıklayınca Wemos `/status` isteği yap; izin sorulursa admin kullanıcı izin versin. Otomatik sayfa yüklenirken ilk yerel ağ isteğini başlatma.

Yerel fetch örneği:

```ts
const response = await fetch(`${deviceBase}/status`, {
  method: 'GET',
  mode: 'cors',
  cache: 'no-store',
  credentials: 'omit',
  // Chrome desteklediğinde HTTPS sayfasının yerel HTTP cihaza erişimini bildirir.
  targetAddressSpace: 'local' as RequestInit['targetAddressSpace']
});
```

TypeScript bu property'yi standart RequestInit'e eklemiyorsa küçük ve doğru bir tip tanımı oluştur; runtime fetch'e parametreyi geçir. CORS için cihaz `Access-Control-Allow-Origin` ve gerekli methods/headers dönmeli. Eski `Access-Control-Allow-Private-Network` başlığı tek başına yeterli değildir; Chrome'un kullanıcı izin istemini ve standart CORS'u kullan. Yerel ağ izni reddedilirse açık hata göster ve admin'e site izinlerinden Local Network Access'e izin vermesini anlat.

Wemos IP adresi admin ekranında yazılabilir ve sadece adminin tarayıcısında yerel ayar olarak tutulabilir. Wemos'a port yönlendirme yapma, cihazı internete açma, herkese açık sunucuya local IP ile istek attırma.

### 12.3 Deneyap Kart 1A kamera — çok önemli

Ben Arduino IDE içindeki **hazır Deneyap Kamera örnek kodunu** kullanıyorum. Yüklediğim eski `DENEYAP_KAMERA_SERVER.ino` dosyası bu yeni projede kullanılmayacak. Yeni web uygulaması benden farklı bir kamera firmware'i yüklememi istemesin ve hazır örnek kodu değiştirmesin.

Örnek kodun HTTP arayüzü/endpoint'i yüklediğim belgelerde kesin olarak belirtilmemiştir. Bu yüzden `/capture` yolunu kesin varsayma. Admin > Donanım Ayarları'nda şu alanları oluştur:
- Deneyap Kart IP / Base URL.
- Kamera durum URL/path (opsiyonel).
- Tek JPEG fotoğraf URL/path (opsiyonel).
- Canlı MJPEG/stream URL (opsiyonel).
- Kamera modu: JPEG endpoint / MJPEG stream / tarayıcıdan görüntü.
- “Bağlantıyı test et” ve “Önizlemeyi aç” butonları.

Kamera adaptörü oluştur:
- JPEG endpoint modu: endpoint'ten `image/jpeg` blob al.
- Stream modu: CORS izin veriyorsa canlı kareyi `<video>`/`<img>` üzerinden göster; fotoğraf çekmek için canvas'a yakala.
- Sadece HTML arayüzü sunan ama tarayıcıya kare sağlamayan örnek varsa bunu “kamera IP'si ulaşılıyor ama fotoğraf endpoint'i doğrulanmadı” olarak göster. Sahte başarı gösterme.
- Kamera örneği dışarıdan tarayıcıya görüntü vermiyorsa tam kamera örnek kodunu veya gerçek endpoint bilgisini istemek gerektiğini açıklayan uyarı ver; kamera firmware'ini otomatik olarak değiştirme.

İşlem akışında kart okutulduktan yaklaşık 3 saniye sonra fotoğraf alınsın (bu ayar admin tarafından değiştirilebilir). Ekrana alınan gerçek görüntü yerleştirilsin; örnek sahte görsel kullanma.

### 12.4 Tarama akışı

1. Admin paneli Wemos `/status` endpoint'ini 1.0–1.5 saniyelik aralıkla kontrollü poll eder; üst üste istekleri engelle.
2. `state=waiting` ve geçerli yeni `scanId` geldiğinde aynı taramayı ikinci kez işleme. `scanId` idempotency anahtarıdır.
3. `uid` ile yalnızca `status=approved` olan `rfid_cards` kaydını server API üzerinden eşleştir. UID hiçbir zaman öğrenci sayfasına veya loglara açık yazılmasın.
4. Kart eşleşmiyorsa Wemos'a `/reject` çağır ve “Kart kayıtlı/onaylı değil” göster. Puan yok.
5. Yaklaşık 3 saniye bekle; seçilmiş kamera adaptörü ile gerçek fotoğrafı çek.
6. Görüntüyü authenticated admin API endpoint'ine gönder. Görüntü boyutunu sınırla; MIME türünü doğrula; base64/gereksiz log yok.
7. Backend Gemini API ile `glass`, `pet`, `metal`, `other`, `uncertain` JSON sonucunu alsın. Gemini anahtarı sadece `GEMINI_API_KEY` olarak sunucuda dursun.
8. Güven eşiği varsayılan %75. Sonuç `other`, `uncertain`, düşük güven veya API hatasıysa Wemos `/reject` çağrısı; puan yok.
9. Sonuç cam/PET/metal ise Wemos `/authorize` çağrısına `scan` ve `material` gönder. Wemos IR sensörünü tekrar kontrol eder ve malzemeye uygun tek servo açılır.
10. Wemos 200 OK verirse admin API'ye `scanId`, user id'nin server-side eşlemesi ve doğrulama bilgisiyle `complete` bildirimi gönder. Backend unique `scan_id` ile aynı işlemi ikinci kez yazmayı engeller.
11. `recycling_events`, `point_transactions`, görev ilerlemesi ve rozet kontrolü tek güvenli, idempotent server-side işlemle güncellenir.
12. Kamera, Gemini, Wemos veya veritabanı hatasında puan verme. Hatanın hangi aşamada olduğunu yöneticiye açıkça göster.
13. Wemos servo endpoint'i PWM komutunu verdiğini bildirir; servo fiziksel konum geri bildirimi yoksa “mekanik olarak doğrulandı” deme. Panel “PWM komutu gönderildi; fiziksel hareket gözle kontrol edilmeli” gösterebilir.

Aynı `scanId` için aynı anda iki işlem yapılamasın. `requestBusy` benzeri kilit ve backend unique constraint kullan. Timeout halinde otomatik puan yazma.

### 12.5 Cihaz konfigürasyonu

Admin cihaz ayarında:
- Wemos IP.
- Kamera IP.
- Kamera mode ve endpoint.
- Polling interval (1000–1500 ms varsayılan).
- Kamera bekleme süresi 3000 ms.
- Gemini confidence eşiği %75.
- PET/cam/metal parça başı tahmini ağırlık ve puan.
- Servo open/close açıları ve açık kalma süresi.

Bu ayarları admin-only API ile Supabase'de sakla; hassas değerler loglanmasın. Wemos/camera IP'sini öğrenci client'a gönderme.

## 13. Ağırlık, puan ve CO₂ hesaplama kuralları

Mevcut projede gerçek load cell yok. Bu nedenle başlangıçta parça başı yaklaşık ağırlık kullan:
- Cam: 250 g / parça (başlangıç ayarı; yönetici değiştirir).
- PET: 20 g / parça.
- Metal: 15 g / parça.

Bu sayılar ölçülmüş veri değil, değiştirilebilir örnek varsayımlardır. Event'e `weight_method='estimated_per_item'` yaz. İleride load cell bağlanırsa ölçülmüş değeri `load_cell_measured` işaretle.

Başlangıç puanları:
- Cam: 3.
- PET: 2.
- Metal: 4.

Admin ayarında değiştirilebilir; fakat eski event puanları geriye dönük değişmesin.

CO₂e formülü, admin tarafından onaylanan faktör tanımına göre uygula:

```text
estimated_co2e_avoided_g = weight_g / 1000 * factor_kg_co2e_per_kg * 1000
```

Faktörün gerçekten “kg CO₂e avoided / kg material” biçiminde tanımlandığını ve sistem sınırını açıklayan kaynak olduğunu doğrula. Uygun kaynak/faktör yoksa `estimated_co2e_avoided_g = null`; 0 yazıp gerçek katkı varmış gibi gösterme. Her event kullanılan `co2_factor_id` değerini saklasın.

## 14. Backend API tasarımı

Aşağıdaki REST API gruplarını oluştur. Request ve response tipleri TypeScript ile tanımlansın. Input validation için Zod veya benzeri kullan. Hata yanıtlarını ortak JSON formatında dön.

### Auth
- `POST /api/auth/admin-login`
- `POST /api/auth/admin-logout`
- `GET /api/auth/admin-session`
- Öğrenci auth işlemleri Supabase Auth SDK ile; backend'de token doğrulama gereken uçlar ekle.

### Student
- `GET /api/student/me`
- `GET /api/student/dashboard`
- `GET /api/student/history`
- `GET /api/student/badges`
- `GET /api/student/missions`
- `GET /api/student/rewards`
- `POST /api/student/rewards/:id/redeem`
- `GET /api/student/class-ranking`
- `GET /api/student/impact-summary`

### Admin
- `GET /api/admin/overview`
- `GET /api/admin/students`
- `PATCH /api/admin/students/:id`
- `GET /api/admin/rfid/pending`
- `POST /api/admin/rfid/:id/approve`
- `POST /api/admin/rfid/:id/reject`
- `GET/POST/PATCH /api/admin/classes...`
- `GET/POST/PATCH /api/admin/missions...`
- `GET/POST/PATCH /api/admin/badges...`
- `GET/POST/PATCH /api/admin/rewards...`
- `GET/POST/PATCH /api/admin/impact-factors...`
- `GET/PATCH /api/admin/device-config`
- `GET /api/admin/audit-logs`
- `POST /api/admin/scans/resolve`
- `POST /api/admin/scans/classify`
- `POST /api/admin/scans/complete`

### Health
- `GET /api/health` — secrets veya kişisel veri döndürmeden servis durumunu göster.

Admin uçlarının tümünde admin middleware; öğrenci uçlarının tümünde Supabase JWT doğrulaması ve kullanıcıya göre sahiplik kontrolü kullan. Admin API isteğinde yalnızca cookie var diye değil, imza, süre ve origin kontrolünden sonra yetki ver.

## 15. Supabase güvenliği ve veritabanı

Yüklediğim `supabase/schema.sql` dosyasını incele ve gerçek uygulamanın ihtiyaçlarına göre genişlet. Tablo adlarını uyumlu tut veya değiştiriyorsan tüm kodu senkronize güncelle.

- Supabase Auth email/password.
- `profiles` tablosunda id = `auth.users.id`.
- `classes`.
- `rfid_cards` (UID unique, pending/approved/rejected/revoked).
- `recycling_events` (scan_id unique, material, item_count, weight_g, weight_method, points_awarded, estimated_co2e_avoided_g, co2_factor_id, confidence, device_id, created_at).
- `point_transactions` (değişmez ledger, delta).
- `badges`, `user_badges`.
- `missions`, `mission_progress`.
- `rewards`, `reward_redemptions`.
- `impact_factors` (kaynaklı ve admin onaylı katsayı).
- `device_registry`, `audit_logs`.

RLS tüm kullanıcı tablolarında etkin olsun. Öğrenci yalnızca kendine ait profil/işlem/puan/rozet/görev geçmişini görebilsin. Aktif sınıf, görev, rozet ve ödül listeleri okunabilir olabilir. Öğrenci başka öğrencinin e-posta, RFID UID veya kişisel detaylarını göremesin.

Öğrenci client'ı `recycling_events`, `point_transactions`, `user_badges`, `mission_progress` veya admin ayarlarına doğrudan insert/update/delete yapamasın. Bu yazma işlemleri yalnızca backend'deki Supabase service role kullanılarak yapılsın. Service role key'i hiçbir şekilde frontend'e koyma. `.env.example` placeholder içersin; gerçek `.env` gitignore'da olsun.

Admin env login, Supabase Auth öğrenci hesabından ayrı olabilir. Admin service-role erişimi yalnızca Express backend üzerinden olsun. Admin env değerlerini RLS policy'lerine veya frontend metadata'sına gömme.

## 16. Gemini sınıflandırma

Gemini'ye gönderilen prompt kısa ama katı olsun. Görüntüde yalnızca bir nesne seçilebiliyorsa sınıflandır:
- `glass`: cam şişe/kavanoz.
- `pet`: gerçekten PET içecek şişesi; her plastik PET sayılmaz.
- `metal`: metal içecek/gıda kutusu.
- `other`: uygun olmayan nesne.
- `uncertain`: bulanık, karanlık, birden fazla nesne veya güven yetersiz.

Backend Gemini JSON yanıtını validate etsin. `confidence` 0–100 arası sayı. Sınıflandırma sonucu allowlist dışında ise reddet. Düşük güven durumunda servo açma, puan yazma. Hatalı/boş/503/429 API yanıtlarında kullanıcıya teknik hata kodunu anlamlı biçimde göster; sonsuz retry yapma (en fazla bir kontrollü retry).

Fotoğrafı gereksiz yere veritabanına kaydetme. Varsayılan olarak işlem bittikten sonra bellekte tut ve loglara base64 yazma. Görüntü öğrenciye ait kişisel bilgi gösterebilir; yönetici önizlemesinden sonra temizlenmesini sağla.

## 17. Admin panelindeki cihaz bağlantı ve güvenlik görünümü

Donanım sağlık kartları:
- Wemos Wi-Fi ve HTTP `/status`.
- RFID: firmware'in VersionReg raporu.
- LCD: I2C ACK.
- IR sensör: GPIO14, algılama seviyesi ve ham değer.
- PET servo GPIO13 PWM attach.
- Cam servo GPIO32 PWM attach.
- Metal servo GPIO33 PWM attach.
- LED ve buzzer komut testi.
- Deneyap Wi-Fi/IP erişimi.
- Kamera görüntü endpoint doğrulaması.

Yazılımla yalnızca PWM attach kontrol edilebiliyorsa “servo çalışıyor” deme. “PWM kanalı hazır — mekanik hareket gözle kontrol edilmeli” de. Donanım raporunda `verified:false` değerini dikkate al.

Ayrıca bağlantı butonuna tıklanmadan yerel cihazlara istek atma. Bağlantı kesilirse otomatik olarak tehlikeli servo komutu yollama. Her işlem için timeout ve abort controller kullan.

## 18. Raporlama ve dışa aktarma

Admin:
- Tarih aralığı seçimi.
- Günlük/haftalık/aylık/yıllık toplamlar.
- Sınıfa göre atık/p/s/CO₂e özetleri.
- Cam/PET/metal dağılımı.
- Öğrenci katılım listesi.
- PDF veya CSV dışa aktarma; CSV'de UTF-8 BOM ile Türkçe Excel uyumluluğu.

Öğrenci:
- Kişisel dönem raporu; yalnızca kendi verisi.
- Grafik ve simülasyon sonuçlarını PNG/PDF dışa aktarma opsiyonel.

Hiçbir yerde gerçek veriye bağlı olmayan sabit grafik değerleri üretme. İlk kurulumda veri yoksa boş durum ekranı göster.

## 19. Boş durumlar, hatalar ve UX

Her sayfada:
- Yükleniyor skeleton.
- Veri yok empty state.
- Ağ hatası / tekrar dene.
- Yetki yok ekranı.
- Oturum süresi doldu ekranı.

Butonlar gerçekten çalışmalı. Disabled/Loading durumları olmalı. Form gönderme sırasında çift kayıt önlensin. Mobil tablolar kart biçimine dönüşsün veya kontrollü yatay scroll kullansın. Türkçe tarih ve sayı biçimi kullan.

## 20. Test ve kabul kriterleri

Kod tamamlandı demeden önce aşağıdaki senaryoları uygula veya test dosyalarını yaz:

1. Öğrenci kayıt olabilir; sınıf listesi Supabase'den gelir.
2. Aynı RFID UID ikinci kez kaydedilemez.
3. Yeni UID pending kalır; yönetici onaylamadan cihaz işleminde puan alamaz.
4. Öğrenci giriş yaptıktan sonra yalnızca kendi dashboard verisini görür.
5. Öğrenci API ile başka user_id göndererek başkasının bilgilerini alamaz.
6. Öğrenci role değerini admin olarak değiştiremez.
7. Admin değişkenlerde tanımlı email/şifre ile giriş yapar; yanlış şifrede erişim reddedilir.
8. Admin endpoint'i oturumsuz 401/403 döndürür.
9. Gemini API key frontend JS bundle'da bulunmaz.
10. Kayıt/oturum/puan bilgileri localStorage tek kaynak değildir; Supabase gerçek kaynaktır.
11. PET sonucu yalnızca GPIO13 servosunu açar.
12. Cam sonucu yalnızca GPIO32 servosunu açar.
13. Metal sonucu yalnızca GPIO33 servosunu açar.
14. `other`, `uncertain`, düşük güven ve kamera hatasında hiçbir servo açılmaz, puan yazılmaz.
15. IR engel algılarsa Wemos kapak açmayı reddeder.
16. Aynı `scanId` yeniden işlenirse puan ikinci kez yazılmaz.
17. Servo HTTP isteği başarılı değilse işlem kaydı ve puan kesinleştirilmez.
18. Görev bonusu bir kez verilir.
19. Rozet aynı kişiye ikinci kez verilmez.
20. Öğrenci ödül talebinde bakiye yetersizse sunucu reddeder.
21. CO₂e faktörü kaynaksızsa simülasyon tahmini sayı uydurmaz.
22. Chrome yerel ağ izni reddedilirse admin ekranı anlaşılır hata gösterir.
23. Kamera endpoint'i bilinmiyorsa kamera “hazır” gösterilmez.
24. Ekran 360 px genişlikte kullanılabilir.
25. `npm run build` ve `npm run typecheck` hatasız tamamlanır.

Testler için Vitest/Jest ve API için Supertest kullanabilirsin. Supabase entegrasyon testleri env yoksa açıkça atlanmalı; test ortamı yokken başarı uydurma.

## 21. Render dağıtımına hazır hale getirme

Uygulama Render **Web Service** olarak yayınlanacak; çünkü Express backend ve gizli env değişkenleri gerekiyor. Express `process.env.PORT` ve `0.0.0.0` üzerinde dinlemeli. Frontend'i aynı servis sunmalı.

Proje içinde:
- README Türkçe.
- `.env.example`.
- `.gitignore`.
- `supabase/schema.sql`.
- `supabase/seed.sql` — yalnızca demo rozetleri/görevleri gibi açıkça demo olan güvenli örnekler; varsayılan öğrenci hesapları veya gerçek API key yok.
- Render start/build komutları.
- `/api/health` health-check.
- Build sırasında typecheck.

Render değişken adları:
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `ADMIN_EMAIL`
- `ADMIN_PASSWORD`
- `ADMIN_SESSION_SECRET`
- `GEMINI_API_KEY`
- `GEMINI_MODEL`
- `APP_ORIGIN`
- `NODE_ENV=production`
- `COOKIE_SECURE=true`

Bunların gerçek değerini asla kaynak dosyalara gömme. `.env.example` yalnızca örnek isimler ve placeholder içersin.

## 22. Son çıktı biçimi

Üretim sonunda bana şu dosyaları ve açıklamaları ver:

1. Tam proje kaynak kodu.
2. `package.json` ve lockfile.
3. `supabase/schema.sql` ve `supabase/seed.sql`.
4. `.env.example`.
5. Render dağıtım adımları.
6. Öğrenci ve admin ekranları.
7. Wemos 3 servo firmware dosyası (ayrı Arduino `.ino`).
8. Servo pin bağlantı tablosu ve besleme açıklaması.
9. Deneyap hazır kamera örneği için endpoint uyarlama ekranı. Kamera sketch'ini değiştirme.
10. Çalıştırma ve test kontrol listesi.
11. Tamamlanan ve donanım/endpoint nedeniyle henüz doğrulanamayan maddeleri dürüstçe ayır.

Proje dosyaları birbirini tutarlı referans etsin. Önce kaynak HTML ve Wemos kodunu analiz et; sonra tüm dosyaları üret. Sadece tasarım ekranı veya açıklama verme: çalışan uygulamanın tamamını hazırla.

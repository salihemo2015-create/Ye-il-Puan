# YEŞİL PUAN V2 — Akıllı Okul Geri Dönüşüm Platformu

**YEŞİL PUAN V2**, Wemos D1 R32 (ESP32) tabanlı 3 servolu akıllı geri dönüşüm kutusu ve Deneyap Kart 1A kamerası ile entegre çalışan, Türkiye okulları için geliştirilmiş tam kapsamlı (full-stack) web uygulamasıdır.

- **Arayüz Dili & Saat Dilimi:** %100 Türkçe (`tr-TR`), gösterimde `Europe/Istanbul`, veritabanında UTC `timestamptz`.
- **Kimlik ve Güvenlik:** Öğrenci kayıt/giriş (Supabase Auth + `role='student'` sunucu zorlaması), yönetici oturumu (`HttpOnly` imzalı çerez + CSRF koruması), sunucu taraflı Gemini API doğrulaması (`GEMINI_API_KEY` asla tarayıcıya gönderilmez).
- **Bilimsel Karbon Laboratuvarı:** 5 etkileşimli simülasyon (A–E), yalnızca kaynaklı ve yönetici onaylı LCA emisyon katsayılarıyla çalışır; kaynaksız tahmin üretmez.

---

## 1. Mimari Özet

```text
[Öğrenci / Yönetici Tarayıcısı (Render HTTPS veya localhost:3000)]
       │
       ├──► Sunucu (/api/* — Node.js + Express + Gemini SDK)
       │         ├── Supabase PostgreSQL + Auth (Üretim)
       │         └── Yerel SQLite .data/yesilpuan.db (Önizleme)
       │
       └──► Yalnızca Yönetici Tarayıcısı (Yerel Ağ / targetAddressSpace: 'local')
                 ├── Wemos D1 R32 (ESP32): /status, /diagnostics, /authorize, /reject, /servo-test, /ir-config
                 └── Deneyap Kart 1A Kamera: /capture veya :81/stream (kod değiştirmeden)
```

> **Güvenlik Sınırı:** Öğrenci oturumları hiçbir zaman Wemos IP, Kamera IP veya ham RFID UID bilgisini görmez ve yerel ağa istek göndermez.

---

## 2. Donanım Bağlantısı ve Pin Eşlemesi (`firmware/YESIL_PUAN_3_SERVO.ino`)

### 2.1 Wemos D1 R32 (ESP32) Pin Tablosu

| Bileşen | Sinyal / Görev | ESP32 GPIO | Notlar |
| :--- | :--- | :---: | :--- |
| **MFRC522 RFID** | SS / SDA | `GPIO 5` (`IO5`) | SPI Chip Select |
| **MFRC522 RFID** | SCK | `GPIO 18` (`IO18`) | SPI Clock |
| **MFRC522 RFID** | MISO | `GPIO 19` (`IO19`) | SPI MISO |
| **MFRC522 RFID** | MOSI | `GPIO 23` (`IO23`) | SPI MOSI |
| **MFRC522 RFID** | RST | `GPIO 27` (`IO27`) | Reset |
| **LCD I2C (16x2)** | SDA | `GPIO 21` (`SDA`) | I2C Data (`0x27`) |
| **LCD I2C (16x2)** | SCL | `GPIO 22` (`SCL`) | I2C Clock |
| **IR Engel Sensörü** | OUT | `GPIO 14` (`IO14`) | **Tek ortak sensör**, çoklu örnekleme + `/ir-config` (`LOW`/`HIGH`) |
| **Buzzer** | Sinyal (+) | `GPIO 25` (`IO25`) | `ESP32PWM` Timer 3 (servo timer çakışması yok) |
| **Yeşil LED** | Anot (+) | `GPIO 26` (`IO26`) | 220Ω–330Ω direnç önerilir |
| **Kırmızı LED** | Anot (+) | `GPIO 16` (`IO16`) | 220Ω–330Ω direnç önerilir |
| **PET Hazne Servosu** | PWM Sinyal | `GPIO 13` (`IO13`) | Sadece PET onayında veya bağımsız testte açılır |
| **Cam Hazne Servosu** | PWM Sinyal | `GPIO 17` (`IO17`) | Sadece Cam onayında veya bağımsız testte açılır |
| **Metal Hazne Servosu** | PWM Sinyal | `GPIO 4` (`A1`) | Sadece Metal onayında veya bağımsız testte açılır |

> **Önemli Pin Notu:** Wemos D1 R32 kartı üzerindeki fiziksel pin düzeni nedeniyle `GPIO 32` ve `GPIO 33` kullanılmaz; Cam için `GPIO 17 (IO17)`, Metal için `GPIO 4 (A1)` pinleri atanmıştır.

### 2.2 Harici 5V Servo Besleme Uyarısı (Çok Önemli)

3 adet servoyu (özellikle SG90/MG90S/MG996R) doğrudan Wemos D1 R32'nin 5V/3.3V regülatöründen beslemek voltaj çökmesine ve ESP32'nin sürekli reset atmasına neden olur.
- Servolar için **harici 5V / min. 2A–3A regüleli güç kaynağı (veya UBEC)** kullanın.
- Harici 5V kaynağın **GND (Toprak)** hattını mutlaka Wemos D1 R32'nin **GND** piniyle birleştirin (ortak şase).
- Aynı anda **yalnızca tek bir servo** (`PET`, `Cam` veya `Metal`) aktif edilir (`servoActive` kilidi) ve her `attach()` sonrası `srv.attached()` doğrulanır.
- Yönetici panelindeki **Bağımsız Servo Test Sistemi** (`POST /servo-test`), veritabanına veya öğrenci puanına dokunmadan her bir servoyu tek tek test etmenizi sağlar.

### 2.3 Deneyap Kart 1A Kamera Kurulumu

Deneyap Kart 1A için Arduino IDE içindeki **dahili Deneyap kamera WebServer örneğini değiştirmenize gerek yoktur**:
1. Kamerayı okul Wi-Fi ağına bağlayın ve Seri Monitör'den aldığı IP adresini not edin (ör. `192.168.1.51`).
2. Yönetici panelinde **Donanım / Kamera Ayarları** sekmesine girin.
3. Kameranız doğrudan JPEG kare veriyorsa `JPEG Endpoint (/capture)`, canlı yayın portu açıyorsa `MJPEG Canlı Akış (:81/stream)` modunu seçin ve **"Bağlantıyı Test Et"** düğmesiyle doğrulayın.
4. Chrome üzerinde **Yerel Ağ Erişimi (Local Network Access)** izni istendiğinde onay verin (tarayıcı HTTPS -> yerel HTTP isteğinde `targetAddressSpace: 'local'` kullanır).

---

## 3. Supabase Kurulumu (Üretim Veritabanı)

1. [Supabase](https://supabase.com) üzerinde yeni bir proje oluşturun.
2. **SQL Editor** ekranını açın ve önce `supabase/schema.sql` dosyasını çalıştırın (mevcut bir veritabanını güncelliyorsanız sıfırlama yapmadan yalnızca `supabase/migrations/20261211_servo_gpio_13_17_4.sql` dosyasını çalıştırın).
   - Bu dosya tabloları, `handle_new_user()` tetikleyicisini (her yeni kayıtta `role='student'` zorlar), RLS politikalarını ve atomik ödül düşme fonksiyonunu (`redeem_reward_atomic`) kurar.
3. Ardından başlangıç sınıfları, 8 rozet, 4 görev, 4 ödül ve bilimsel kaynaklı LCA karbon katsayıları için `supabase/seed.sql` dosyasını çalıştırın.
4. **Project Settings -> API** bölümünden şu değerleri alın:
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` (asla istemciye koymayın)

---

## 4. Render Web Service Kurulumu (Ücretsiz / Tek Servis)

Bu depo kökünde hazır `render.yaml` bulunur:

1. Projeyi GitHub deponuza aktarın ve Render'da **New -> Blueprint** (veya **Web Service**) seçin.
2. Build komutu: `npm ci && npm run build`
3. Start komutu: `npm start`
4. Render **Environment Variables** bölümünde şu değişkenleri tanımlayın:
   - `NODE_ENV=production`
   - `GEMINI_API_KEY=<Google AI Studio Gemini API anahtarınız>`
   - `SUPABASE_URL=<Supabase URL>`
   - `SUPABASE_ANON_KEY=<Supabase Anon Key>`
   - `SUPABASE_SERVICE_ROLE_KEY=<Supabase Service Role Key>`
   - `ADMIN_EMAIL=<okul yöneticisi e-postası>`
   - `ADMIN_PASSWORD=<güçlü yönetici parolası>`
   - `ADMIN_SESSION_SECRET=<en az 32 karakter rastgele gizli anahtar>`
   - `APP_ORIGIN=https://<uygulamaniz>.onrender.com`

> **Önemli:** Yönetici panelinde **"Yerel Cihazlara Bağlan"** butonuna basmadan tarayıcı yerel ağa bağlanmaz. Donanım bağlantısı yalnız okul Wi-Fi ağındaki yönetici bilgisayarında çalıştırılır.

---

## 5. Yerel Geliştirme ve Doğrulama

```bash
npm install
npm test          # Saf mantık ve API güvenlik testleri (node:test)
npm run typecheck # TypeScript tip denetimi
npm run build     # İstemci (Vite) + Sunucu (esbuild) derlemesi
npm run dev       # http://localhost:3000 üzerinde tam yığın geliştirme sunucusu
```

### Manuel Doğrulama Kontrol Listesi
- [ ] **Öğrenci Kayıt & Giriş:** Sınıf seçimi + RFID UID kaydı -> Öğrenci panelinde maskelenmiş `••••XXXX` ve `Onay Bekliyor` uyarısı.
- [ ] **Yönetici RFID Onayı:** Yönetici girişi -> Öğrenciler & RFID -> Onayla -> Öğrenci kartı aktifleşir.
- [ ] **Karbon Laboratuvarı:** A–E simülasyonları -> Kaynak linkleri ve katsayı yoksa "bilimsel veri eksik" uyarısı.
- [ ] **Ödül Mağazası:** Yetersiz puanda buton kilitli -> Yeterli puanda talep oluşturur -> Yönetici reddederse puan iade edilir.
- [ ] **Donanım & Gemini Testi:** Fotoğraf yükleyerek sunucu Gemini testini çalıştır (`GEMINI_API_KEY` istemci paketine sızmamalı).

---

## 6. Dürüst Doğrulama Ayrımı (Yazılım vs. Fiziksel Donanım)

- **Yazılım Ortamında Doğrulanabilenler:**
  - HTTP API rotaları, kimlik doğrulama, RBAC, CSRF koruması, atomik puan/ödül muhasebesi, 3-servo yönlendirme mantığı, %75 güven eşiği kapısı, Karbon Laboratuvarı formülleri, arayüz ve responsive düzen.
- **Fiziksel Okul Donanımıyla Doğrulanması Gerekenler (`verified: false`):**
  - Wemos D1 R32 + MFRC522 + LCD I2C + IR GPIO 14 + 3 servo (`GPIO 13 / IO13`, `GPIO 17 / IO17`, `GPIO 4 / A1`) mekanik hareketi, Arduino IDE / ESP32 Arduino Core derlemesi ve harici 5V besleme kararlılığı.
  - Deneyap Kart 1A gerçek kameranın ağ üzerinden JPEG/MJPEG akışı ve aydınlatma altında Gemini görüntü kalitesi.

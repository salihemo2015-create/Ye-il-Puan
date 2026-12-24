/**
 * ============================================================================
 *  YESIL PUAN V2 - WEMOS D1 R32 (ESP32) MAX98357A SESLI FIRMWARE (v2.2 DETAYLI)
 *  RFID + LCD 16x2 I2C + IR + 3 Servo + MAX98357A I2S + Wi-Fi + HTTP API
 *  + Dahili Web Kontrol Paneli (GET /) + Etkilesimli Seri Monitor Komutlari
 * ============================================================================
 *
 *  KRITIK ARDUINO IDE AYARI ("Sketch too big" hatasini onlemek icin!):
 *  ------------------------------------------------------------------
 *  audio_prompts.h icindeki 10 adet gomulu Turkce ses (~344 KiB ADPCM) + Wi-Fi
 *  + WebServer nedeniyle varsayilan 1.3 MB uygulama alani yetmez.
 *  Yuklemeden ONCE su secenegi mutlaka secin:
 *    Araclar (Tools) -> Partition Scheme -> Huge APP (3MB No OTA/1MB SPIFFS)
 *  (Alternatif: "No OTA (2MB APP/2MB SPIFFS)" veya "Minimal SPIFFS (1.9MB APP)")
 *
 *  DOSYA YERLESIMI:
 *  ----------------
 *  Bu .ino dosyasi ve degistirilmemis `audio_prompts.h` dosyasi AYNI klasorde
 *  olmalidir (dosya adi `audio_prompts.h.txt` degil, `audio_prompts.h` olmali!).
 *  `audio_prompts.h` icindeki AudioPromptClip, AudioPromptId, AUDIO_PROMPTS ve
 *  PROMPT_COUNT yapisi byte-for-byte degistirilmeden kullanilir.
 *
 *  KESIN PIN ESLEMESI (KORUNDU):
 *  -----------------------------
 *  | Modul            | Sinyal         | Wemos GPIO | Not                      |
 *  |------------------|----------------|------------|--------------------------|
 *  | MFRC522 RFID     | SS / SDA       | GPIO 5     | IO5                      |
 *  | MFRC522 RFID     | SCK            | GPIO 18    | IO18                     |
 *  | MFRC522 RFID     | MISO           | GPIO 19    | IO19                     |
 *  | MFRC522 RFID     | MOSI           | GPIO 23    | IO23                     |
 *  | MFRC522 RFID     | RST            | GPIO 27    | IO27                     |
 *  | LCD 16x2 I2C     | SDA            | GPIO 21    | Adres: 0x27              |
 *  | LCD 16x2 I2C     | SCL            | GPIO 22    | Adres: 0x27              |
 *  | IR Engel Sensoru | OUT            | GPIO 14    | 7-ornek cogunluk filtresi|
 *  | MAX98357A I2S    | BCLK           | GPIO 25    | Eski buzzer pini         |
 *  | MAX98357A I2S    | LRC / LRCLK    | GPIO 26    | Eski yesil LED pini      |
 *  | MAX98357A I2S    | DIN            | GPIO 16    | Eski kirmizi LED pini    |
 *  | PET Servo        | PWM (50 Hz)    | GPIO 13    | LEDC Timer 0             |
 *  | CAM Servo        | PWM (50 Hz)    | GPIO 17    | LEDC Timer 1             |
 *  | METAL Servo      | PWM (50 Hz)    | GPIO 4     | A1 / LEDC Timer 2        |
 *
 *  GUC VE BAGLANTI KURALLARI:
 *  --------------------------
 *  - Servolar icin harici regule 5V (minimum 2A-3A) kullanin.
 *  - MAX98357A VIN pini kararli 5V (veya 3.3V, dusuk guc) ile beslenir.
 *  - Tum guc kaynaklarinin GND hatlarini Wemos GND ile ORTAKLAYIN.
 *  - GPIO25/26/16 I2S ses cikisina ayrildigindan eski buzzer ve LED'leri baglamayin.
 *  - Arduino-ESP32 hem 2.x (driver/i2s.h) hem 3.x (ESP_I2S.h) ile otomatik derlenir.
 *
 *  HTTP API ENDPOINTLERI (Port 80, CORS aktif):
 *  --------------------------------------------
 *  - GET  /                                   : Dahili canli web kontrol paneli
 *  - GET  /status                             : Anlik durum, IR, servo, ses, heap
 *  - GET  /diagnostics                        : Detayli donanim & bellek teshisi
 *  - GET  /audio-test?clip=<ad>               : 10 Turkce ses klibinden birini cal
 *  - POST /audio-config?volume=<0..100>       : Anlik ses seviyesini degistir
 *  - POST /audio-stop                         : Kuyrugu temizle, aktif sesi durdur
 *  - GET/POST /audio-beep?freq=1000&ms=1000   : 1 kHz / 1 sn dusuk ses sinus testi
 *  - POST /authorize?scan=...&material=...    : Dogrulanmis tarama -> servo ac
 *  - POST /reject?scan=...&reason=...         : Tarama reddi -> LCD + sesli uyari
 *  - POST /servo-test?material=pet|glass|metal: Bagimsiz PWM servo testi
 *  - POST /ir-config?activeLevel=LOW|HIGH     : IR aktif seviyesini degistir
 *
 *  SERI MONITOR KOMUTLARI (115200 baud, satir sonu LF/CRLF):
 *  ---------------------------------------------------------
 *  help | status | audio | clips | play <clip> | vol <0-100> | stop |
 *  beep [hz] [ms] | servo <pet|glass|metal> | ir [low|high] | wifi |
 *  lcd <satir1>|<satir2> | reboot
 *
 *  NOT: Bu firmware derlenmis/fiziksel kartta test edilmis olarak varsayilmamalidir;
 *  PWM hazir bilgisi fiziksel hareketin yerine gecmez, gozle kontrol edilmelidir.
 * ============================================================================
 */

#include <Arduino.h>
#include <math.h>
#include <WiFi.h>
#include <WebServer.h>
#include <SPI.h>
#include <MFRC522.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <ESP32Servo.h>
#include <esp_system.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include <freertos/task.h>

#if __has_include(<pgmspace.h>)
  #include <pgmspace.h>
#endif

#if __has_include(<esp_arduino_version.h>)
  #include <esp_arduino_version.h>
#endif

#include "audio_prompts.h"

// Arduino-ESP32 3.x icin native driver/i2s_std.h (acik DMA tamponu + auto_clear),
// yoksa ESP_I2S.h fallback; Arduino-ESP32 2.x icin driver/i2s.h kullanilir.
#if defined(ESP_ARDUINO_VERSION_MAJOR) && (ESP_ARDUINO_VERSION_MAJOR >= 3)
  #if __has_include(<driver/i2s_std.h>)
    #define YESIL_I2S_BACKEND 3
    #include <driver/i2s_std.h>
    #include <driver/gpio.h>
    static i2s_chan_handle_t audioTxHandle = nullptr;
  #else
    #define YESIL_I2S_BACKEND 2
    #include <ESP_I2S.h>
    I2SClass audioI2S;
  #endif
#else
  #define YESIL_I2S_BACKEND 1
  #include <driver/i2s.h>
#endif

#if YESIL_I2S_BACKEND == 3
  static const char* I2S_API_NAME = "driver_i2s_std_3x";
#elif YESIL_I2S_BACKEND == 2
  static const char* I2S_API_NAME = "ESP_I2S_3x";
#else
  static const char* I2S_API_NAME = "driver_i2s_2x";
#endif

#ifdef ESP_ARDUINO_VERSION_STR
  static const char* ARDUINO_CORE_STR = ESP_ARDUINO_VERSION_STR;
#else
  static const char* ARDUINO_CORE_STR = "bilinmiyor";
#endif

static const char* FIRMWARE_VERSION = "2.3.0-sesli-i2s-fix";

// ============================================================
// 1) WIFI AYARLARI - KENDI 2.4 GHz AG BILGILERINIZI GIRIN
// ============================================================
const char* WIFI_SSID = "WIFI_ADINIZ";
const char* WIFI_PASS = "WIFI_SIFRENIZ";

// ============================================================
// 2) KESIN PIN AYARLARI (DEGISMEDI)
// ============================================================
static const uint8_t RFID_SS_PIN   = 5;
static const uint8_t RFID_RST_PIN  = 27;
static const uint8_t RFID_SCK_PIN  = 18;
static const uint8_t RFID_MISO_PIN = 19;
static const uint8_t RFID_MOSI_PIN = 23;

static const uint8_t LCD_SDA_PIN   = 21;
static const uint8_t LCD_SCL_PIN   = 22;
static const uint8_t LCD_I2C_ADDR  = 0x27;

static const uint8_t IR_SENSOR_PIN = 14;

// MAX98357A ses cikisi: eski buzzer ve LED pinleri bu is icin ayrildi.
static const uint8_t I2S_BCLK_PIN  = 25;
static const uint8_t I2S_LRC_PIN   = 26;
static const uint8_t I2S_DOUT_PIN  = 16;

// Ses yapilandirmasi (16 kHz mono 4-bit IMA-ADPCM -> cift slot 16-bit I2S)
static const uint32_t AUDIO_SAMPLE_RATE      = 16000;
static const uint8_t  AUDIO_DEFAULT_VOLUME   = 42;    // Guvenli temiz baslangic seviyesi (%40-45; MAX98357A varsayilan +9 dB)
static const uint8_t  AUDIO_BEEP_MAX_VOL     = 30;    // Sinus test tonu icin ust guvenli seviye
static const size_t   AUDIO_BLOCK_SAMPLES    = 256;   // DMA frame sayisiyla 1:1 eslesir (16 ms/blok)
static const uint32_t AUDIO_DMA_BUF_COUNT    = 10;    // 10 x 256 = 2560 stereo frame (~160 ms tampon)
static const uint32_t AUDIO_DMA_BUF_LEN      = 256;   // 256 * 4 byte = 1024 byte/tanimlayici (max 4092 alti)
static const size_t   AUDIO_PREROLL_BLOCKS   = 1;     // Klip basi uyandirma sessizligi (~16 ms)
static const size_t   AUDIO_SILENCE_BLOCKS   = 4;     // Klip sonu / anonslar arasi kontrollu sessizlik (~64 ms)
static const size_t   AUDIO_FADE_SAMPLES     = 128;   // Yumusak fade-in/fade-out (8.0 ms @ 16 kHz)
static const uint32_t AUDIO_WRITE_TIMEOUT_MS = 500;   // I2S write maksimum bekleme suresi
static const uint32_t AUDIO_TASK_STACK       = 6144;
static const uint8_t  AUDIO_QUEUE_LENGTH     = 8;
static const BaseType_t AUDIO_TASK_CORE      = 1;     // Core 1: Core 0 Wi-Fi/lwIP/RF kesmelerinden izole
static const UBaseType_t AUDIO_TASK_PRIORITY = 3;     // loop() (prio 1) ustunde gercek zamanli DMA besleme

static const uint8_t SERVO_PET_PIN   = 13;
static const uint8_t SERVO_GLASS_PIN = 17;
static const uint8_t SERVO_METAL_PIN = 4;

// ============================================================
// 3) KALIBRASYON VE ZAMANLAYICI AYARLARI
// ============================================================
static const int SERVO_PWM_HZ = 50;
int servoMinUs = 500;
int servoMaxUs = 2400;
int closedAngle = 0;
int openAngle = 90;
unsigned long servoOpenDurationMs = 5000;

// Cogu IR engel modulunde algilama LOW seviyesidir.
// POST /ir-config?activeLevel=HIGH|LOW veya seri komut "ir high" ile degisir.
int irObstacleLevel = LOW;
static const int IR_SAMPLE_COUNT = 7;
static const int IR_MAJORITY_THRESHOLD = 5;

static const unsigned long WIFI_CONNECT_TIMEOUT_MS   = 20000;
static const unsigned long WIFI_RETRY_INTERVAL_MS    = 10000;
static const unsigned long SCAN_TIMEOUT_MS           = 45000;
static const unsigned long SERVO_SETTLE_MS           = 350;
static const unsigned long IR_CHECK_INTERVAL_MS      = 120;
static const unsigned long REJECT_LCD_HOLD_MS        = 2200;
static const unsigned long SERIAL_STATUS_INTERVAL_MS = 10000;
static const unsigned long RFID_COOLDOWN_MS          = 1500;

// ============================================================
// 4) DONANIM NESNELERI
// ============================================================
WebServer server(80);
MFRC522 mfrc522(RFID_SS_PIN, RFID_RST_PIN);
LiquidCrystal_I2C lcd(LCD_I2C_ADDR, 16, 2);

Servo servoPet;
Servo servoGlass;
Servo servoMetal;

bool petAttached = false;
bool glassAttached = false;
bool metalAttached = false;
bool lcdReady = false;
bool rfidReady = false;
byte rfidVersion = 0x00;

// ============================================================
// 5) SISTEM DURUMU VE TELEMETRI (millis() tabanli, bloklamasiz)
// ============================================================
// Durumlar: ready | waiting | open | closing | box_full | testing
String currentState = "ready";
String activeScanId = "";
String activeUid = "";
unsigned long scanCreatedMs = 0;
unsigned long lastRfidReadMs = 0;

// Aktif servo hareketi (authorize veya servo-test)
String activeServoMaterial = "";
int activeServoGpio = 0;
unsigned long servoActionStartMs = 0;
unsigned long servoActionDurationMs = 5000;
unsigned long closingStartMs = 0;
bool servoMoveIsTest = false;

// IR sensor durumu
int lastIrRaw = HIGH;
int lastIrVotes = 0;
bool irBlocked = false;
bool irUnstable = false;
int irFlipCount = 0;
int prevIrRawSample = -1;
unsigned long irFlipWindowStartMs = 0;
unsigned long lastIrCheckMs = 0;

// LCD gecici mesaj zamanlayicisi
bool rejectLcdActive = false;
unsigned long rejectLcdUntilMs = 0;
String lastLcdLine1 = "";
String lastLcdLine2 = "";

// Wi-Fi ve teshis durumu
unsigned long lastWifiRetryMs = 0;
unsigned long lastSerialStatusMs = 0;
bool wifiWasConnected = false;
uint32_t wifiReconnects = 0;
String lastPwmCommand = "Henuz PWM komutu gonderilmedi";
String lastErrorMsg = "";
String lastEventMsg = "Sistem baslatiliyor";
unsigned long lastEventMs = 0;

// Operasyon sayaclari
uint32_t rfidScansTotal = 0;
uint32_t servosAuthorizedTotal = 0;
uint32_t servoTestsTotal = 0;
uint32_t rejectionsTotal = 0;

// Seri komut tamponu
static char serialCmdBuf[96];
static size_t serialCmdLen = 0;

// Ses sistemi (FreeRTOS goreviyle cekirdekler arasi guvenli iletisim)
enum AudioCommandKind : uint8_t {
  AUDIO_CMD_CLIP = 0,
  AUDIO_CMD_TONE = 1
};

struct AudioCommand {
  uint8_t kind;
  uint8_t promptId;
  uint16_t freqHz;
  uint16_t durationMs;
  uint8_t volumeOverride; // 0xFF ise genel audioVolumePercent kullanilir
};

bool audioReady = false;
QueueHandle_t audioQueue = nullptr;
TaskHandle_t audioTaskHandle = nullptr;
SemaphoreHandle_t audioMutex = nullptr;
volatile uint8_t audioVolumePercent = AUDIO_DEFAULT_VOLUME;
volatile bool audioAbortRequested = false;
volatile bool audioPlaying = false;
volatile uint32_t audioClipsPlayed = 0;
volatile uint32_t audioWriteErrors = 0;
volatile uint32_t audioPartialWrites = 0;
volatile int16_t lastAudioClipIndex = -1;
volatile int16_t activeAudioClipIndex = -1; // -1: bos, -2: sinus ton, 0..PROMPT_COUNT-1: klip
volatile uint16_t lastClipPeak = 0;
volatile uint16_t lastClipClamped = 0;

// Klip isim tablosu (AudioPromptId sirasiyla birebir ayni)
static const char* const PROMPT_NAMES[PROMPT_COUNT] = {
  "ready",
  "card",
  "pet",
  "glass",
  "metal",
  "reject",
  "full",
  "wifi",
  "card_invalid",
  "camera_error"
};

static const char* const PROMPT_LABELS_TR[PROMPT_COUNT] = {
  "Hazir",
  "Kart Okundu",
  "PET Onay",
  "Cam Onay",
  "Metal Onay",
  "Reddedildi",
  "Kutu Dolu",
  "Wi-Fi Hatasi",
  "Gecersiz Kart",
  "Kamera Hatasi"
};

// ============================================================
// 6) YARDIMCI FONKSIYONLAR
// ============================================================
String jsonEscape(const String& s) {
  String out;
  out.reserve(s.length() + 8);
  for (unsigned int i = 0; i < s.length(); i++) {
    const char c = s[i];
    if (c == '"') out += "\\\"";
    else if (c == '\\') out += "\\\\";
    else if (c == '\n') out += ' ';
    else if (c == '\r') continue;
    else out += c;
  }
  return out;
}

void recordEvent(const String& msg) {
  lastEventMsg = msg;
  lastEventMs = millis();
}

const char* resetReasonText(esp_reset_reason_t reason) {
  switch (reason) {
    case ESP_RST_POWERON:   return "POWERON";
    case ESP_RST_EXT:       return "EXTERNAL_PIN";
    case ESP_RST_SW:        return "SOFTWARE";
    case ESP_RST_PANIC:     return "PANIC_CRASH";
    case ESP_RST_INT_WDT:   return "INT_WATCHDOG";
    case ESP_RST_TASK_WDT:  return "TASK_WATCHDOG";
    case ESP_RST_WDT:       return "OTHER_WATCHDOG";
    case ESP_RST_DEEPSLEEP: return "DEEPSLEEP";
    case ESP_RST_BROWNOUT:  return "BROWNOUT_LOW_VOLT";
    case ESP_RST_SDIO:      return "SDIO";
    default:                return "UNKNOWN";
  }
}

const char* clipNameByIndex(int idx) {
  if (idx == -2) return "tone";
  if (idx >= 0 && idx < (int)PROMPT_COUNT) return PROMPT_NAMES[idx];
  return "";
}

int findClipIndexByName(String name) {
  name.toLowerCase();
  name.trim();
  for (int i = 0; i < (int)PROMPT_COUNT; ++i) {
    if (name == PROMPT_NAMES[i]) return i;
  }
  return -1;
}

String pad16(const String& text) {
  String clean = text.substring(0, 16);
  while (clean.length() < 16) clean += ' ';
  return clean;
}

void showLcd(const String& line1, const String& line2) {
  if (!lcdReady) return;
  const String p1 = pad16(line1);
  const String p2 = pad16(line2);
  if (p1 == lastLcdLine1 && p2 == lastLcdLine2) return;
  lastLcdLine1 = p1;
  lastLcdLine2 = p2;
  lcd.setCursor(0, 0);
  lcd.print(p1);
  lcd.setCursor(0, 1);
  lcd.print(p2);
}

void sendCorsHeaders() {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.sendHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  server.sendHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  server.sendHeader("Access-Control-Allow-Private-Network", "true");
  server.sendHeader("Cache-Control", "no-store, no-cache, must-revalidate");
}

void handleOptions() {
  sendCorsHeaders();
  server.send(204, "text/plain", "");
}

int clampAngle(int a) {
  if (a < 0) return 0;
  if (a > 180) return 180;
  return a;
}

bool isServoAttachedForMaterial(const String& mat) {
  if (mat == "pet") return petAttached && servoPet.attached();
  if (mat == "glass") return glassAttached && servoGlass.attached();
  if (mat == "metal") return metalAttached && servoMetal.attached();
  return false;
}

int gpioForMaterial(const String& mat) {
  if (mat == "pet") return SERVO_PET_PIN;
  if (mat == "glass") return SERVO_GLASS_PIN;
  if (mat == "metal") return SERVO_METAL_PIN;
  return 0;
}

String labelForMaterial(const String& mat) {
  if (mat == "pet") return "PET";
  if (mat == "glass") return "CAM";
  if (mat == "metal") return "METAL";
  return "";
}

void closeAllServos() {
  const int safeClosed = clampAngle(closedAngle);
  if (servoPet.attached()) servoPet.write(safeClosed);
  if (servoGlass.attached()) servoGlass.write(safeClosed);
  if (servoMetal.attached()) servoMetal.write(safeClosed);
}

bool attachSingleServo(Servo& srv, int pin, int minUs, int maxUs, int initialClosed) {
  if (srv.attached()) {
    srv.detach();
  }
  srv.setPeriodHertz(SERVO_PWM_HZ);
  // attach() donusu kanal numarasina bagli olarak 0 olabilir; attached() ile kontrol edilir.
  srv.attach(pin, minUs, maxUs);
  delay(20);
  const bool ok = srv.attached();
  if (ok) {
    srv.write(clampAngle(initialClosed));
  }
  return ok;
}

void attachAllServos() {
  petAttached   = attachSingleServo(servoPet, SERVO_PET_PIN, servoMinUs, servoMaxUs, closedAngle);
  glassAttached = attachSingleServo(servoGlass, SERVO_GLASS_PIN, servoMinUs, servoMaxUs, closedAngle);
  metalAttached = attachSingleServo(servoMetal, SERVO_METAL_PIN, servoMinUs, servoMaxUs, closedAngle);

  if (!petAttached || !glassAttached || !metalAttached) {
    lastErrorMsg = "Servo PWM baglanti hatasi:";
    if (!petAttached) lastErrorMsg += " PET(GPIO13)";
    if (!glassAttached) lastErrorMsg += " CAM(GPIO17)";
    if (!metalAttached) lastErrorMsg += " METAL(GPIO4)";
  }
}

void writeTargetServoAngle(const String& mat, int angle) {
  const int safe = clampAngle(angle);
  if (mat == "pet" && servoPet.attached()) {
    servoPet.write(safe);
  } else if (mat == "glass" && servoGlass.attached()) {
    servoGlass.write(safe);
  } else if (mat == "metal" && servoMetal.attached()) {
    servoMetal.write(safe);
  }
}

String formatUptime(unsigned long ms) {
  const unsigned long totalSec = ms / 1000UL;
  const unsigned long days = totalSec / 86400UL;
  const unsigned long hrs = (totalSec % 86400UL) / 3600UL;
  const unsigned long mins = (totalSec % 3600UL) / 60UL;
  const unsigned long secs = totalSec % 60UL;
  char buf[40];
  if (days > 0) snprintf(buf, sizeof(buf), "%lug %02lu:%02lu:%02lu", days, hrs, mins, secs);
  else snprintf(buf, sizeof(buf), "%02lu:%02lu:%02lu", hrs, mins, secs);
  return String(buf);
}

// ============================================================
// 6A) MAX98357A + KAYITLI TURKCE SESLER (audio_prompts.h)
//     + DINAMIK SES SEVIYESI, FADE-IN/OUT, DURDURMA VE SINUS TON
// ============================================================
static const int16_t IMA_STEP_TABLE[89] = {
  7,8,9,10,11,12,13,14,16,17,19,21,23,25,28,31,
  34,37,41,45,50,55,60,66,73,80,88,97,107,118,130,143,
  157,173,190,209,230,253,279,307,337,371,408,449,494,544,
  598,658,724,796,876,963,1060,1166,1282,1411,1552,1707,1878,
  2066,2272,2499,2749,3024,3327,3660,4026,4428,4871,5358,5894,
  6484,7132,7845,8630,9493,10442,11487,12635,13899,15289,16818,
  18500,20350,22385,24623,27086,29794,32767
};
static const int8_t IMA_INDEX_TABLE[8] = {-1,-1,-1,-1,2,4,6,8};

// audioPlaybackTask tarafindan paylasilan tek statik DMA tamponu (yigin dostu + mutex korumali)
static int16_t gAudioStereoBuffer[AUDIO_BLOCK_SAMPLES * 2];

int16_t decodeImaNibble(uint8_t code, int16_t& predictor, int& stepIndex, uint16_t* clampCounter) {
  const int safeIndex = constrain(stepIndex, 0, 88);
  const int step = IMA_STEP_TABLE[safeIndex];
  int diff = step >> 3;
  if (code & 1) diff += step >> 2;
  if (code & 2) diff += step >> 1;
  if (code & 4) diff += step;

  // int16_t tasma/wrap-around patlamalarini onlemek icin 32-bit ara hesap
  int32_t nextPredictor = (int32_t)predictor;
  if (code & 8) nextPredictor -= diff;
  else nextPredictor += diff;

  if (nextPredictor > 32767) {
    nextPredictor = 32767;
    if (clampCounter) (*clampCounter)++;
  } else if (nextPredictor < -32768) {
    nextPredictor = -32768;
    if (clampCounter) (*clampCounter)++;
  }
  predictor = (int16_t)nextPredictor;

  stepIndex = constrain(safeIndex + IMA_INDEX_TABLE[code & 0x07], 0, 88);
  return predictor;
}

bool writeI2SAudio(int16_t* stereoSamples, size_t sampleCount) {
  if (!audioReady || stereoSamples == nullptr || sampleCount == 0) return false;
  // Non-const pointer hem ESP_I2S hem IDF suruculeriyle uyumludur.
  uint8_t* bytes = reinterpret_cast<uint8_t*>(stereoSamples);
  const size_t totalBytes = sampleCount * 2 * sizeof(int16_t);
  // 16-bit stereo hizalama garantisi (4 byte kati)
  size_t offset = 0;
  uint8_t zeroWriteRetries = 0;

  while (offset < totalBytes) {
#if YESIL_I2S_BACKEND == 3
    if (audioTxHandle == nullptr) {
      audioWriteErrors++;
      return false;
    }
    size_t written = 0;
    const esp_err_t result = i2s_channel_write(
      audioTxHandle,
      bytes + offset,
      totalBytes - offset,
      &written,
      pdMS_TO_TICKS(AUDIO_WRITE_TIMEOUT_MS)
    );
    if (result != ESP_OK) {
      audioWriteErrors++;
      return false;
    }
    if (written == 0) {
      zeroWriteRetries++;
      if (zeroWriteRetries > 10) {
        audioWriteErrors++;
        return false;
      }
      vTaskDelay(pdMS_TO_TICKS(2));
      continue;
    }
    if (written < (totalBytes - offset)) {
      audioPartialWrites++;
    }
    zeroWriteRetries = 0;
    offset += written;
#elif YESIL_I2S_BACKEND == 2
    const size_t written = audioI2S.write(bytes + offset, totalBytes - offset);
    if (written == 0) {
      zeroWriteRetries++;
      if (zeroWriteRetries > 20) {
        audioWriteErrors++;
        return false;
      }
      vTaskDelay(pdMS_TO_TICKS(2));
      continue;
    }
    if (written < (totalBytes - offset)) {
      audioPartialWrites++;
    }
    zeroWriteRetries = 0;
    offset += written;
#else
    size_t written = 0;
    const esp_err_t result = i2s_write(
      I2S_NUM_0,
      bytes + offset,
      totalBytes - offset,
      &written,
      pdMS_TO_TICKS(AUDIO_WRITE_TIMEOUT_MS)
    );
    if (result != ESP_OK) {
      audioWriteErrors++;
      return false;
    }
    if (written == 0) {
      zeroWriteRetries++;
      if (zeroWriteRetries > 10) {
        audioWriteErrors++;
        return false;
      }
      vTaskDelay(pdMS_TO_TICKS(2));
      continue;
    }
    if (written < (totalBytes - offset)) {
      audioPartialWrites++;
    }
    zeroWriteRetries = 0;
    offset += written;
#endif
  }
  return true;
}

void writeSilenceBlocks(size_t blockCount) {
  memset(gAudioStereoBuffer, 0, sizeof(gAudioStereoBuffer));
  for (size_t i = 0; i < blockCount; ++i) {
    if (!writeI2SAudio(gAudioStereoBuffer, AUDIO_BLOCK_SAMPLES)) {
      break;
    }
  }
}

void playAudioPromptNow(uint8_t promptId) {
  if (!audioReady || promptId >= PROMPT_COUNT) return;

  const AudioPromptClip& clip = AUDIO_PROMPTS[promptId];
  if (clip.data == nullptr || clip.sampleCount == 0 || clip.packedBytes == 0) return;

  int16_t predictor = clip.initialPredictor;
  int stepIndex = constrain((int)clip.initialIndex, 0, 88);
  uint32_t samplePosition = 0;
  uint16_t peakAbs = 0;
  uint16_t clampedCount = 0;
  const uint32_t lastIdx = clip.sampleCount - 1;

  audioAbortRequested = false;
  audioPlaying = true;
  activeAudioClipIndex = (int16_t)promptId;
  lastAudioClipIndex = (int16_t)promptId;

  // MAX98357A uyanis citirtisini onlemek icin klip oncesi kisa sessizlik (~16 ms)
  writeSilenceBlocks(AUDIO_PREROLL_BLOCKS);

  while (samplePosition < clip.sampleCount && !audioAbortRequested) {
    const uint32_t remaining = clip.sampleCount - samplePosition;
    const size_t thisBlock = (remaining < (uint32_t)AUDIO_BLOCK_SAMPLES)
      ? (size_t)remaining
      : AUDIO_BLOCK_SAMPLES;

    const int32_t vol = constrain((int32_t)audioVolumePercent, 0, 100);
    size_t generated = 0;
    bool hitDataEnd = false;

    for (size_t i = 0; i < thisBlock; ++i) {
      int16_t sample;
      if (samplePosition == 0) {
        sample = predictor;
      } else {
        const uint32_t nibblePosition = samplePosition - 1;
        const uint32_t byteIndex = nibblePosition >> 1;
        if (byteIndex >= clip.packedBytes) {
          hitDataEnd = true;
          break;
        }
        const uint8_t packed = pgm_read_byte(clip.data + byteIndex);
        // audio_prompts.h: dusuk nibble ilk, yuksek nibble ikinci (Python DSP analiziyle dogrulandi).
        const uint8_t code = (nibblePosition & 1) ? (packed >> 4) : (packed & 0x0F);
        sample = decodeImaNibble(code, predictor, stepIndex, &clampedCount);
      }

      const int32_t absSample = (sample < 0) ? -((int32_t)sample) : (int32_t)sample;
      if (absSample > (int32_t)peakAbs) {
        peakAbs = (absSample > 32767) ? 32767 : (uint16_t)absSample;
      }

      // Baslangic/bitis citirtilarini onlemek icin 8 ms yumusak lineer fade-in/fade-out
      int32_t env = 256;
      if (samplePosition < AUDIO_FADE_SAMPLES) {
        env = ((int32_t)samplePosition * 256) / (int32_t)AUDIO_FADE_SAMPLES;
      } else if ((lastIdx - samplePosition) < AUDIO_FADE_SAMPLES) {
        env = ((int32_t)(lastIdx - samplePosition) * 256) / (int32_t)AUDIO_FADE_SAMPLES;
      }

      // Tek bolme islemiyle yuksek hassasiyetli olcekleme (cift yuvarlama gurultusunu onler)
      // 32768 * 100 * 256 = 838,860,800 < INT32_MAX (tasma olmaz).
      const int32_t scaled = ((int32_t)sample * vol * env) / 25600;
      const int16_t outputSample = (int16_t)constrain(scaled, -32768, 32767);
      // MAX98357A varsayilan mono-mix modunda; iki I2S kanalina ayni ornek yazilir.
      gAudioStereoBuffer[i * 2] = outputSample;
      gAudioStereoBuffer[i * 2 + 1] = outputSample;
      samplePosition++;
      generated++;
    }

    if (generated > 0 && !writeI2SAudio(gAudioStereoBuffer, generated)) {
      Serial.println("[AUDIO] I2S veri yazma hatasi.");
      break;
    }

    if (hitDataEnd) {
      break;
    }
  }

  // Klip sonu DMA temizligi + anonslar arasi kontrollu sessizlik (~64 ms)
  writeSilenceBlocks(AUDIO_SILENCE_BLOCKS);
  lastClipPeak = peakAbs;
  lastClipClamped = clampedCount;
  activeAudioClipIndex = -1;
  audioPlaying = false;
  if (!audioAbortRequested && samplePosition >= clip.sampleCount) {
    audioClipsPlayed++;
  }
}

void playSineToneNow(uint16_t freqHz, uint16_t durationMs, uint8_t volumeOverride) {
  if (!audioReady) return;
  const uint32_t safeFreq = constrain((int)freqHz, 120, 4000);
  const uint32_t safeMs = constrain((int)durationMs, 40, 3000);
  const uint32_t totalSamples = (AUDIO_SAMPLE_RATE * safeMs) / 1000UL;
  const uint32_t lastIdx = (totalSamples > 0) ? (totalSamples - 1) : 0;
  const float phaseStep = (2.0f * PI * (float)safeFreq) / (float)AUDIO_SAMPLE_RATE;
  const int32_t baseVol = (volumeOverride <= 100)
    ? (int32_t)volumeOverride
    : min((int32_t)audioVolumePercent, (int32_t)AUDIO_BEEP_MAX_VOL);
  float phase = 0.0f;
  uint32_t produced = 0;

  audioAbortRequested = false;
  audioPlaying = true;
  activeAudioClipIndex = -2;
  lastAudioClipIndex = -2;

  writeSilenceBlocks(AUDIO_PREROLL_BLOCKS);

  while (produced < totalSamples && !audioAbortRequested) {
    const uint32_t remaining = totalSamples - produced;
    const size_t thisBlock = (remaining < (uint32_t)AUDIO_BLOCK_SAMPLES)
      ? (size_t)remaining
      : AUDIO_BLOCK_SAMPLES;

    for (size_t i = 0; i < thisBlock; ++i) {
      int32_t env = 256;
      if (produced < AUDIO_FADE_SAMPLES) {
        env = ((int32_t)produced * 256) / (int32_t)AUDIO_FADE_SAMPLES;
      } else if ((lastIdx - produced) < AUDIO_FADE_SAMPLES) {
        env = ((int32_t)(lastIdx - produced) * 256) / (int32_t)AUDIO_FADE_SAMPLES;
      }
      // Temiz headroom: sinus genligi 16000 (~-6.2 dBFS), dusuk/temiz test seviyesi
      const int32_t raw = (int32_t)(sinf(phase) * 16000.0f);
      const int32_t scaled = (raw * baseVol * env) / 25600;
      const int16_t out = (int16_t)constrain(scaled, -32768, 32767);
      gAudioStereoBuffer[i * 2] = out;
      gAudioStereoBuffer[i * 2 + 1] = out;
      phase += phaseStep;
      if (phase >= 2.0f * PI) phase -= 2.0f * PI;
      produced++;
    }

    if (!writeI2SAudio(gAudioStereoBuffer, thisBlock)) {
      break;
    }
  }

  writeSilenceBlocks(AUDIO_SILENCE_BLOCKS);
  activeAudioClipIndex = -1;
  audioPlaying = false;
}

void audioPlaybackTask(void* parameter) {
  (void)parameter;
  AudioCommand cmd;
  for (;;) {
    if (xQueueReceive(audioQueue, &cmd, portMAX_DELAY) == pdTRUE) {
      // Mutex sayesinde I2S ve paylasimli tampona eszamanli erisim imkansizdir.
      if (audioMutex == nullptr || xSemaphoreTake(audioMutex, portMAX_DELAY) == pdTRUE) {
        if (cmd.kind == AUDIO_CMD_CLIP) {
          playAudioPromptNow(cmd.promptId);
        } else if (cmd.kind == AUDIO_CMD_TONE) {
          playSineToneNow(cmd.freqHz, cmd.durationMs, cmd.volumeOverride);
        }
        if (audioMutex != nullptr) {
          xSemaphoreGive(audioMutex);
        }
      }
    }
  }
}

void queueAudio(AudioPromptId promptId) {
  if (!audioReady || audioQueue == nullptr) {
    Serial.println("[AUDIO] Ses sistemi hazir degil; mesaj atlandi.");
    return;
  }
  AudioCommand cmd = {};
  cmd.kind = AUDIO_CMD_CLIP;
  cmd.promptId = (uint8_t)promptId;
  cmd.volumeOverride = 0xFF;
  if (xQueueSend(audioQueue, &cmd, 0) != pdTRUE) {
    Serial.println("[AUDIO] Ses kuyrugu dolu; mesaj atlandi.");
  }
}

void queueTone(uint16_t freqHz, uint16_t durationMs, uint8_t volumeOverride = 0xFF) {
  if (!audioReady || audioQueue == nullptr) return;
  AudioCommand cmd = {};
  cmd.kind = AUDIO_CMD_TONE;
  cmd.freqHz = freqHz;
  cmd.durationMs = durationMs;
  cmd.volumeOverride = volumeOverride;
  if (xQueueSend(audioQueue, &cmd, 0) != pdTRUE) {
    Serial.println("[AUDIO] Ses kuyrugu dolu; ton atlandi.");
  }
}

void stopAudioNow() {
  audioAbortRequested = true;
  if (audioQueue != nullptr) {
    xQueueReset(audioQueue);
  }
}

uint8_t getAudioQueueDepth() {
  if (audioQueue == nullptr) return 0;
  return (uint8_t)uxQueueMessagesWaiting(audioQueue);
}

uint32_t getTotalPromptBytes() {
  uint32_t sum = 0;
  for (uint8_t i = 0; i < PROMPT_COUNT; ++i) {
    sum += AUDIO_PROMPTS[i].packedBytes;
  }
  return sum;
}

uint32_t getTotalPromptSamples() {
  uint32_t sum = 0;
  for (uint8_t i = 0; i < PROMPT_COUNT; ++i) {
    sum += AUDIO_PROMPTS[i].sampleCount;
  }
  return sum;
}

void printAudioClipInventory() {
  Serial.println("---------- GOMULU SES ENVANTERI (audio_prompts.h) ----------");
  uint32_t totalBytes = 0;
  uint32_t totalSamples = 0;
  for (uint8_t i = 0; i < PROMPT_COUNT; ++i) {
    const AudioPromptClip& c = AUDIO_PROMPTS[i];
    const float sec = (float)c.sampleCount / (float)AUDIO_SAMPLE_RATE;
    totalBytes += c.packedBytes;
    totalSamples += c.sampleCount;
    Serial.printf("  [%u] %-13s | %-14s | %6lu byte | %.2f sn\n",
                  (unsigned)i, PROMPT_NAMES[i], PROMPT_LABELS_TR[i],
                  (unsigned long)c.packedBytes, sec);
  }
  Serial.printf("  TOPLAM: %u klip | %lu byte (%.1f KiB) | %.2f sn\n",
                (unsigned)PROMPT_COUNT, (unsigned long)totalBytes,
                (float)totalBytes / 1024.0f,
                (float)totalSamples / (float)AUDIO_SAMPLE_RATE);
  Serial.println("------------------------------------------------------------");
}

void setupAudio() {
  Serial.println("[AUDIO] MAX98357A I2S baslatiliyor...");
  Serial.printf("[AUDIO] Surucu modu: %s\n", I2S_API_NAME);

#if YESIL_I2S_BACKEND == 3
  i2s_chan_config_t chan_cfg = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_0, I2S_ROLE_MASTER);
  chan_cfg.dma_desc_num = AUDIO_DMA_BUF_COUNT;
  chan_cfg.dma_frame_num = AUDIO_DMA_BUF_LEN;
  chan_cfg.auto_clear = true; // Tampon bosalirsa eski sesi tekrarlamak yerine sifir (sessizlik) gonder

  if (i2s_new_channel(&chan_cfg, &audioTxHandle, nullptr) == ESP_OK) {
    i2s_std_config_t std_cfg = {};
    std_cfg.clk_cfg = I2S_STD_CLK_DEFAULT_CONFIG(AUDIO_SAMPLE_RATE);
    std_cfg.slot_cfg = I2S_STD_PHILIPS_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_STEREO);
    std_cfg.gpio_cfg.mclk = I2S_GPIO_UNUSED;
    std_cfg.gpio_cfg.bclk = (gpio_num_t)I2S_BCLK_PIN;
    std_cfg.gpio_cfg.ws   = (gpio_num_t)I2S_LRC_PIN;
    std_cfg.gpio_cfg.dout = (gpio_num_t)I2S_DOUT_PIN;
    std_cfg.gpio_cfg.din  = I2S_GPIO_UNUSED;
    std_cfg.gpio_cfg.invert_flags.mclk_inv = false;
    std_cfg.gpio_cfg.invert_flags.bclk_inv = false;
    std_cfg.gpio_cfg.invert_flags.ws_inv   = false;

    if (i2s_channel_init_std_mode(audioTxHandle, &std_cfg) == ESP_OK &&
        i2s_channel_enable(audioTxHandle) == ESP_OK) {
      audioReady = true;
    } else {
      audioReady = false;
      i2s_del_channel(audioTxHandle);
      audioTxHandle = nullptr;
    }
  } else {
    audioReady = false;
    audioTxHandle = nullptr;
  }
#elif YESIL_I2S_BACKEND == 2
  audioI2S.setPins(I2S_BCLK_PIN, I2S_LRC_PIN, I2S_DOUT_PIN);
  audioReady = audioI2S.begin(
    I2S_MODE_STD,
    AUDIO_SAMPLE_RATE,
    I2S_DATA_BIT_WIDTH_16BIT,
    I2S_SLOT_MODE_STEREO,
    I2S_STD_SLOT_BOTH
  );
#else
  i2s_config_t config = {};
  config.mode = (i2s_mode_t)(I2S_MODE_MASTER | I2S_MODE_TX);
  config.sample_rate = AUDIO_SAMPLE_RATE;
  config.bits_per_sample = I2S_BITS_PER_SAMPLE_16BIT;
  config.channel_format = I2S_CHANNEL_FMT_RIGHT_LEFT;
  #if defined(I2S_COMM_FORMAT_STAND_I2S)
    config.communication_format = I2S_COMM_FORMAT_STAND_I2S;
  #else
    config.communication_format = (i2s_comm_format_t)(I2S_COMM_FORMAT_I2S | I2S_COMM_FORMAT_I2S_MSB);
  #endif
  config.intr_alloc_flags = ESP_INTR_FLAG_LEVEL1;
  config.dma_buf_count = AUDIO_DMA_BUF_COUNT;
  config.dma_buf_len = AUDIO_DMA_BUF_LEN;
  config.use_apll = false;
  config.tx_desc_auto_clear = true;
  config.fixed_mclk = 0;

  i2s_pin_config_t pins = {};
  #if defined(ESP_ARDUINO_VERSION_MAJOR) && (ESP_ARDUINO_VERSION_MAJOR == 2)
    // Core 2.0.x (IDF 4.4) icinde mck_io_num=0 kalirsa GPIO0 surulur; devre disi birakilir.
    pins.mck_io_num = I2S_PIN_NO_CHANGE;
  #endif
  pins.bck_io_num = I2S_BCLK_PIN;
  pins.ws_io_num = I2S_LRC_PIN;
  pins.data_out_num = I2S_DOUT_PIN;
  pins.data_in_num = I2S_PIN_NO_CHANGE;

  const esp_err_t installResult = i2s_driver_install(I2S_NUM_0, &config, 0, nullptr);
  if (installResult == ESP_OK) {
    audioReady = (i2s_set_pin(I2S_NUM_0, &pins) == ESP_OK);
    if (audioReady) {
      i2s_zero_dma_buffer(I2S_NUM_0);
    }
  } else {
    audioReady = false;
  }
#endif

  if (!audioReady) {
    Serial.println("[AUDIO] HATA: I2S baslatilamadi. ESP32 Arduino core surumunu kontrol edin.");
    return;
  }

  // Baslangic DMA tamponunu temiz sessizlikle doldur (acilis tik sesini onler)
  writeSilenceBlocks(2);

  audioMutex = xSemaphoreCreateMutex();
  if (audioMutex == nullptr) {
    audioReady = false;
    Serial.println("[AUDIO] HATA: Ses mutex icin bellek ayrilamadi.");
    return;
  }

  audioQueue = xQueueCreate(AUDIO_QUEUE_LENGTH, sizeof(AudioCommand));
  if (audioQueue == nullptr) {
    audioReady = false;
    vSemaphoreDelete(audioMutex);
    audioMutex = nullptr;
    Serial.println("[AUDIO] HATA: Ses kuyrugu icin bellek ayrilamadi.");
    return;
  }

  const BaseType_t taskResult = xTaskCreatePinnedToCore(
    audioPlaybackTask,
    "audioPlayback",
    AUDIO_TASK_STACK,
    nullptr,
    AUDIO_TASK_PRIORITY,
    &audioTaskHandle,
    AUDIO_TASK_CORE
  );
  if (taskResult != pdPASS) {
    audioReady = false;
    vQueueDelete(audioQueue);
    audioQueue = nullptr;
    vSemaphoreDelete(audioMutex);
    audioMutex = nullptr;
    Serial.println("[AUDIO] HATA: Ses gorevi baslatilamadi.");
    return;
  }

  Serial.printf("[AUDIO] MAX98357A hazir | BCLK=%u LRC=%u DIN=%u | %lu Hz | Ses=%%%u | DMA=%lux%lu (%lu ms) | Core=%d Prio=%u\n",
                I2S_BCLK_PIN, I2S_LRC_PIN, I2S_DOUT_PIN,
                (unsigned long)AUDIO_SAMPLE_RATE, (unsigned)audioVolumePercent,
                (unsigned long)AUDIO_DMA_BUF_COUNT, (unsigned long)AUDIO_DMA_BUF_LEN,
                (unsigned long)((AUDIO_DMA_BUF_COUNT * AUDIO_DMA_BUF_LEN * 1000UL) / AUDIO_SAMPLE_RATE),
                (int)AUDIO_TASK_CORE, (unsigned)AUDIO_TASK_PRIORITY);
}

// ============================================================
// 6B) IR, RFID, WI-FI VE DURUM YARDIMCILARI
// ============================================================
void sampleIrSensor(bool trackFlip) {
  int votes = 0;
  int raw = HIGH;
  for (int i = 0; i < IR_SAMPLE_COUNT; i++) {
    raw = digitalRead(IR_SENSOR_PIN);
    if (raw == irObstacleLevel) votes++;
    if (i + 1 < IR_SAMPLE_COUNT) delayMicroseconds(250);
  }
  lastIrRaw = raw;
  lastIrVotes = votes;
  irBlocked = (votes >= IR_MAJORITY_THRESHOLD);

  if (trackFlip) {
    const unsigned long now = millis();
    if (irFlipWindowStartMs == 0 || now - irFlipWindowStartMs > 4000) {
      irFlipWindowStartMs = now;
      irFlipCount = 0;
    }
    if (prevIrRawSample != -1 && prevIrRawSample != raw) {
      irFlipCount++;
    }
    prevIrRawSample = raw;
    irUnstable = (votes > 0 && votes < IR_SAMPLE_COUNT) || (irFlipCount >= 4);
  }
}

String readRfidUidHex() {
  String uid = "";
  for (byte i = 0; i < mfrc522.uid.size; i++) {
    if (mfrc522.uid.uidByte[i] < 0x10) uid += "0";
    uid += String(mfrc522.uid.uidByte[i], HEX);
  }
  uid.toUpperCase();
  return uid;
}

void applyReadyOrFullState() {
  sampleIrSensor(false);
  activeServoMaterial = "";
  activeServoGpio = 0;
  servoMoveIsTest = false;
  rejectLcdActive = false;

  if (irBlocked) {
    currentState = "box_full";
    showLcd("KUTU DOLU", "LUTFEN BOSALTIN");
  } else {
    currentState = "ready";
    showLcd("YESIL PUAN HAZIR", "KARTINIZI OKUTUN");
  }
}

String wifiStatusText() {
  switch (WiFi.status()) {
    case WL_CONNECTED:       return "CONNECTED";
    case WL_NO_SSID_AVAIL:   return "SSID_NOT_FOUND";
    case WL_CONNECT_FAILED:  return "CONNECT_FAILED";
    case WL_CONNECTION_LOST: return "CONNECTION_LOST";
    case WL_DISCONNECTED:    return "DISCONNECTED";
    case WL_IDLE_STATUS:     return "IDLE";
    default:                 return "UNKNOWN";
  }
}

void printWifiDetails() {
  if (WiFi.status() == WL_CONNECTED) {
    const IPAddress ip = WiFi.localIP();
    Serial.println("[WIFI] BAGLANTI BASARILI");
    Serial.print  ("[WIFI] SSID      : "); Serial.println(WiFi.SSID());
    Serial.print  ("[WIFI] IP ADRESI : "); Serial.println(ip);
    Serial.print  ("[WIFI] MAC       : "); Serial.println(WiFi.macAddress());
    Serial.print  ("[WIFI] RSSI      : "); Serial.print(WiFi.RSSI()); Serial.println(" dBm");
    Serial.print  ("[WIFI] PANEL     : http://"); Serial.print(ip); Serial.println("/");
    Serial.print  ("[WIFI] STATUS    : http://"); Serial.print(ip); Serial.println("/status");
    Serial.print  ("[WIFI] DIAG      : http://"); Serial.print(ip); Serial.println("/diagnostics");
    Serial.print  ("[WIFI] SES TESTI : http://"); Serial.print(ip); Serial.println("/audio-test?clip=ready");
  } else {
    Serial.print("[WIFI] BAGLANTI YOK | Durum: ");
    Serial.println(wifiStatusText());
  }
}

void connectWiFiAtStartup() {
  Serial.println();
  Serial.println("[WIFI] Ag baglantisi baslatiliyor...");
  Serial.print("[WIFI] Hedef SSID: ");
  Serial.println(WIFI_SSID);

  if (String(WIFI_SSID) == "WIFI_ADINIZ" || String(WIFI_PASS) == "WIFI_SIFRENIZ") {
    Serial.println("[WIFI] UYARI: Kod icindeki WIFI_SSID / WIFI_PASS alanlarini kendi 2.4 GHz aginizla doldurun.");
  }

  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASS);

  const unsigned long startedAt = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - startedAt < WIFI_CONNECT_TIMEOUT_MS) {
    Serial.print(".");
    delay(500);
  }
  Serial.println();

  if (WiFi.status() == WL_CONNECTED) {
    wifiWasConnected = true;
    printWifiDetails();
    showLcd("WIFI BAGLANDI", WiFi.localIP().toString());
    recordEvent("Wi-Fi baglandi: " + WiFi.localIP().toString());
  } else {
    wifiWasConnected = false;
    Serial.println("[WIFI] 20 saniyede baglanti kurulamadi (2.4 GHz, SSID ve sifreyi kontrol edin).");
    printWifiDetails();
    showLcd("WIFI HATASI", "Tekrar denenecek");
    recordEvent("Wi-Fi baglanamadi (" + wifiStatusText() + ")");
  }
  lastWifiRetryMs = millis();
}

void maintainWiFi() {
  const bool connected = (WiFi.status() == WL_CONNECTED);

  if (connected && !wifiWasConnected) {
    wifiWasConnected = true;
    wifiReconnects++;
    Serial.println("[WIFI] Yeniden baglandi.");
    printWifiDetails();
    showLcd("WIFI BAGLANDI", WiFi.localIP().toString());
    recordEvent("Wi-Fi yeniden baglandi");
    queueAudio(PROMPT_READY);
  }

  if (!connected && wifiWasConnected) {
    wifiWasConnected = false;
    Serial.println("[WIFI] Baglanti kesildi.");
    recordEvent("Wi-Fi baglantisi kesildi");
    queueAudio(PROMPT_WIFI);
  }

  if (!connected && millis() - lastWifiRetryMs >= WIFI_RETRY_INTERVAL_MS) {
    lastWifiRetryMs = millis();
    Serial.println("[WIFI] Yeniden baglanma deneniyor...");
    WiFi.disconnect(false);
    WiFi.begin(WIFI_SSID, WIFI_PASS);
  }
}

void printBootDiagnostics() {
  const uint32_t flashMb = ESP.getFlashChipSize() / (1024UL * 1024UL);
  const uint32_t sketchKb = ESP.getSketchSize() / 1024UL;
  const uint32_t freeSketchKb = ESP.getFreeSketchSpace() / 1024UL;
  const uint32_t heapKb = ESP.getFreeHeap() / 1024UL;
  const uint32_t minHeapKb = ESP.getMinFreeHeap() / 1024UL;

  Serial.println();
  Serial.println("================ SISTEM VE DONANIM RAPORU ================");
  Serial.printf("  Firmware   : %s\n", FIRMWARE_VERSION);
  Serial.printf("  Cip        : %s (rev %d, %d cekirdek @ %u MHz)\n",
                ESP.getChipModel(), (int)ESP.getChipRevision(),
                (int)ESP.getChipCores(), (unsigned)ESP.getCpuFreqMHz());
  Serial.printf("  Core / SDK : Arduino-ESP32 %s | IDF %s\n", ARDUINO_CORE_STR, ESP.getSdkVersion());
  Serial.printf("  Reset Seb. : %s\n", resetReasonText(esp_reset_reason()));
  Serial.printf("  Flash      : %lu MB | Sketch: %lu KB | Bos: %lu KB\n",
                (unsigned long)flashMb, (unsigned long)sketchKb, (unsigned long)freeSketchKb);
  Serial.printf("  Heap RAM   : Bos %lu KB | Minimum %lu KB\n",
                (unsigned long)heapKb, (unsigned long)minHeapKb);
  Serial.printf("  MAC Adresi : %s\n", WiFi.macAddress().c_str());
  Serial.println("--------------------- DONANIM DURUMU ---------------------");
  Serial.printf("  [SERVO] PET   GPIO13 : %s\n", petAttached ? "PWM BAGLI" : "BAGLANAMADI");
  Serial.printf("  [SERVO] CAM   GPIO17 : %s\n", glassAttached ? "PWM BAGLI" : "BAGLANAMADI");
  Serial.printf("  [SERVO] METAL GPIO4  : %s\n", metalAttached ? "PWM BAGLI" : "BAGLANAMADI");
  Serial.printf("  [RFID]  MFRC522 SPI  : %s (VersionReg=0x%02X)\n",
                rfidReady ? "OK" : "YANIT YOK", (unsigned)rfidVersion);
  Serial.printf("  [LCD]   I2C 0x27     : %s\n", lcdReady ? "OK" : "YANIT YOK");
  Serial.printf("  [IR]    GPIO14       : raw=%d (aktif=%s, engel=%s)\n",
                digitalRead(IR_SENSOR_PIN),
                irObstacleLevel == LOW ? "LOW" : "HIGH",
                irBlocked ? "VAR" : "YOK");
  Serial.printf("  [AUDIO] MAX98357A    : %s | API=%s | %lu Hz | Ses=%%%u\n",
                audioReady ? "HAZIR" : "BAGLANAMADI",
                I2S_API_NAME,
                (unsigned long)AUDIO_SAMPLE_RATE,
                (unsigned)audioVolumePercent);
  Serial.printf("  [AUDIO] DMA / Gorev  : %lux%lu (%lu ms) | Fade=%lu ms | Bosluk=%lu ms | Core=%d Prio=%u\n",
                (unsigned long)AUDIO_DMA_BUF_COUNT,
                (unsigned long)AUDIO_DMA_BUF_LEN,
                (unsigned long)((AUDIO_DMA_BUF_COUNT * AUDIO_DMA_BUF_LEN * 1000UL) / AUDIO_SAMPLE_RATE),
                (unsigned long)((AUDIO_FADE_SAMPLES * 1000UL) / AUDIO_SAMPLE_RATE),
                (unsigned long)((AUDIO_SILENCE_BLOCKS * AUDIO_BLOCK_SAMPLES * 1000UL) / AUDIO_SAMPLE_RATE),
                (int)AUDIO_TASK_CORE,
                (unsigned)AUDIO_TASK_PRIORITY);
  Serial.println("==========================================================");
  printAudioClipInventory();
  Serial.println("[SERI] Komut listesi icin 'help' yazip Enter'a basin.");
}

// ============================================================
// 7) DAHILI CANLI WEB KONTROL PANELI (GET / - CDN GEREKTIRMEZ)
// ============================================================
static const char DASHBOARD_HTML[] PROGMEM = R"HTML(<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Yeşil Puan V2 · Wemos Kontrol Paneli</title>
<style>
*{box-sizing:border-box;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
body{margin:0;background:#f2f7f3;color:#143326;padding:16px}
.wrap{max-width:980px;margin:0 auto}
header{background:#123e2c;color:#fff;padding:16px 20px;border-radius:16px;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px}
header h1{margin:0;font-size:18px}
header small{opacity:.8;display:block;margin-top:2px}
.badge{padding:5px 10px;border-radius:99px;font-size:12px;font-weight:700;background:#29b56f;color:#fff}
.badge.warn{background:#d98b2b}.badge.err{background:#d95757}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px;margin-top:14px}
.card{background:#fff;border:1px solid #d7e4da;border-radius:14px;padding:14px}
.card h2{margin:0 0 10px;font-size:14px;color:#123e2c}
.kv{display:flex;justify-content:space-between;font-size:12px;padding:4px 0;border-bottom:1px dashed #e6efe8}
.kv:last-child{border:0}
.kv b{font-family:ui-monospace,monospace}
.btns{display:flex;flex-wrap:wrap;gap:7px}
button{border:1px solid #c9dcd0;background:#eef6f0;color:#123e2c;padding:7px 11px;border-radius:9px;font-size:12px;font-weight:600;cursor:pointer}
button:hover{background:#d8eee0}
button.pri{background:#178653;color:#fff;border-color:#178653}
button.red{background:#fff0f0;color:#a52828;border-color:#efc2c2}
.row{display:flex;align-items:center;gap:10px;margin:8px 0}
input[type=range]{flex:1;accent-color:#178653}
#log{margin-top:12px;font-size:12px;font-family:ui-monospace,monospace;background:#10291e;color:#c9f2d7;padding:10px 12px;border-radius:10px;min-height:36px}
</style>
</head>
<body>
<div class="wrap">
<header>
  <div>
    <h1>Yeşil Puan V2 · Wemos D1 R32 Kontrol Paneli</h1>
    <small id="sub">Yükleniyor...</small>
  </div>
  <span id="stateBadge" class="badge">HAZIR</span>
</header>
<div class="grid">
  <div class="card">
    <h2>Sistem & Bellek</h2>
    <div class="kv"><span>Çip / Hız</span><b id="chip">-</b></div>
    <div class="kv"><span>Core / Reset</span><b id="core">-</b></div>
    <div class="kv"><span>Çalışma Süresi</span><b id="uptime">-</b></div>
    <div class="kv"><span>RAM (Boş / Min)</span><b id="heap">-</b></div>
    <div class="kv"><span>Flash (Sketch / Boş)</span><b id="flash">-</b></div>
    <div class="kv"><span>Wi-Fi RSSI</span><b id="rssi">-</b></div>
    <div class="kv"><span>Son Olay</span><b id="lastEv">-</b></div>
  </div>
  <div class="card">
    <h2>Donanım & Sensör</h2>
    <div class="kv"><span>MFRC522 RFID</span><b id="rfid">-</b></div>
    <div class="kv"><span>LCD 16x2 (0x27)</span><b id="lcd">-</b></div>
    <div class="kv"><span>IR GPIO14</span><b id="ir">-</b></div>
    <div class="kv"><span>MAX98357A I2S</span><b id="aud">-</b></div>
    <div class="kv"><span>Çalınan Klip / Kuyruk</span><b id="audCnt">-</b></div>
    <div class="kv"><span>RFID / Servo / Red</span><b id="opsCnt">-</b></div>
    <div class="btns" style="margin-top:10px">
      <button onclick="setIr('LOW')">IR Aktif: LOW</button>
      <button onclick="setIr('HIGH')">IR Aktif: HIGH</button>
    </div>
  </div>
  <div class="card">
    <h2>3 Servo Bağımsız Test</h2>
    <div class="kv"><span>PET (GPIO13)</span><b id="sp">-</b></div>
    <div class="kv"><span>CAM (GPIO17)</span><b id="sg">-</b></div>
    <div class="kv"><span>METAL (GPIO4)</span><b id="sm">-</b></div>
    <div class="btns" style="margin-top:10px">
      <button class="pri" onclick="servo('pet')">PET Test</button>
      <button class="pri" onclick="servo('glass')">CAM Test</button>
      <button class="pri" onclick="servo('metal')">METAL Test</button>
    </div>
    <div class="kv" style="margin-top:8px"><span>Son PWM</span><b id="pwm">-</b></div>
  </div>
  <div class="card">
    <h2>MAX98357A Ses Kontrolü</h2>
    <div class="row">
      <span style="font-size:12px">Ses: <b id="volTxt">%42</b></span>
      <input id="vol" type="range" min="0" max="100" value="42" oninput="volTxt.textContent='%'+this.value" onchange="setVol(this.value)">
    </div>
    <div class="btns" style="margin-bottom:10px">
      <button onclick="post('/audio-beep?freq=1000&ms=1000','1000 Hz / 1 sn ton')">Ton Testi (1 kHz · 1 sn)</button>
      <button class="red" onclick="post('/audio-stop','Ses durduruldu')">Durdur</button>
    </div>
    <div class="btns" id="clips"></div>
  </div>
</div>
<div id="log">Hazır — /status her 2 saniyede güncellenir.</div>
</div>
<script>
const CLIPS=[['ready','Hazır'],['card','Kart'],['pet','PET'],['glass','Cam'],['metal','Metal'],['reject','Red'],['full','Dolu'],['wifi','Wi-Fi'],['card_invalid','Geç.Kart'],['camera_error','Kamera']];
const cWrap=document.getElementById('clips');
CLIPS.forEach(([k,l])=>{const b=document.createElement('button');b.textContent=l;b.onclick=()=>get('/audio-test?clip='+k,'Ses: '+l);cWrap.appendChild(b);});
const log=m=>document.getElementById('log').textContent='['+new Date().toLocaleTimeString('tr-TR')+'] '+m;
async function get(u,msg){try{const r=await fetch(u);const j=await r.json();log((msg||u)+' -> '+(r.ok?'OK':(j.error||r.status)));}catch(e){log('Hata: '+e.message);}}
async function post(u,msg){try{const r=await fetch(u,{method:'POST'});const j=await r.json();log((msg||u)+' -> '+(r.ok?'OK':(j.error||r.status)));}catch(e){log('Hata: '+e.message);}}
const servo=m=>post('/servo-test?material='+m,'Servo '+m.toUpperCase());
const setIr=l=>post('/ir-config?activeLevel='+l,'IR '+l);
const setVol=v=>post('/audio-config?volume='+v,'Ses %'+v);
async function refresh(){
  try{
    const [s,d]=await Promise.all([fetch('/status').then(r=>r.json()),fetch('/diagnostics').then(r=>r.json())]);
    sub.textContent='IP '+s.ip+' · FW '+s.firmwareVersion+' · MAC '+(s.mac||'-');
    stateBadge.textContent=s.state.toUpperCase();
    stateBadge.className='badge '+(s.state==='box_full'?'err':(s.state==='ready'?'':'warn'));
    chip.textContent=(s.chip||'-')+' @ '+s.cpuMhz+'MHz';
    core.textContent=(s.coreVersion||'-')+' / '+(s.resetReason||'-');
    uptime.textContent=s.uptimeText||(Math.round(s.uptimeMs/1000)+'s');
    heap.textContent=Math.round(s.freeHeap/1024)+'K / '+Math.round(s.minFreeHeap/1024)+'K';
    flash.textContent=Math.round(s.sketchSize/1024)+'K / '+Math.round(s.sketchFreeSpace/1024)+'K';
    rssi.textContent=s.wifiConnected?(s.rssi+' dBm'):'Bağlı Değil';
    lastEv.textContent=s.lastEvent||'-';
    rfid.textContent=d.rfid.ok?('OK ('+d.rfid.versionReg+')'):('HATA ('+d.rfid.versionReg+')');
    lcd.textContent=d.lcd.ok?'OK':'Yanıt Yok';
    ir.textContent='raw='+s.irRaw+' aktif='+s.irActiveLevel+(s.irBlocked?' ENGEL':' TEMİZ');
    aud.textContent=s.audioReady?(d.audio.i2sApi+' · '+d.audio.sampleRate+'Hz'+(s.audioPlaying?(' · ÇALIYOR: '+(s.audioActiveClip||'?')):'')):'HAZIR DEĞİL';
    audCnt.textContent=s.audioClipsPlayed+' / '+s.audioQueueDepth+' | hata='+d.audio.writeErrors+' DMA='+d.audio.dmaBufCount+'x'+d.audio.dmaBufLen;
    opsCnt.textContent=s.rfidScansTotal+' / '+s.servosAuthorizedTotal+' / '+s.rejectionsTotal;
    sp.textContent=s.petAttached?'PWM OK':'YOK';
    sg.textContent=s.glassAttached?'PWM OK':'YOK';
    sm.textContent=s.metalAttached?'PWM OK':'YOK';
    pwm.textContent=s.lastPwmCommand||'-';
    if(document.activeElement!==vol){vol.value=s.audioVolume;volTxt.textContent='%'+s.audioVolume;}
  }catch(e){stateBadge.textContent='BAĞLANTI YOK';stateBadge.className='badge err';}
}
refresh();setInterval(refresh,2000);
</script>
</body>
</html>)HTML";

// ============================================================
// 8) HTTP ENDPOINTLERI
// ============================================================
void handleRootDashboard() {
  sendCorsHeaders();
  server.send_P(200, "text/html; charset=utf-8", DASHBOARD_HTML);
}

void handleStatus() {
  sendCorsHeaders();
  sampleIrSensor(false);

  const bool wifiConn = (WiFi.status() == WL_CONNECTED);
  const unsigned long now = millis();
  const unsigned long waitingElapsed =
    (currentState == "waiting" && scanCreatedMs > 0) ? (now - scanCreatedMs) : 0;

  String json = "{";
  json += "\"device\":\"yesil-puan-wemos-r32\",";
  json += "\"firmwareVersion\":\"" + String(FIRMWARE_VERSION) + "\",";
  json += "\"chip\":\"" + String(ESP.getChipModel()) + "\",";
  json += "\"cpuMhz\":" + String(ESP.getCpuFreqMHz()) + ",";
  json += "\"flashMb\":" + String(ESP.getFlashChipSize() / (1024UL * 1024UL)) + ",";
  json += "\"freeHeap\":" + String(ESP.getFreeHeap()) + ",";
  json += "\"minFreeHeap\":" + String(ESP.getMinFreeHeap()) + ",";
  json += "\"sketchSize\":" + String(ESP.getSketchSize()) + ",";
  json += "\"sketchFreeSpace\":" + String(ESP.getFreeSketchSpace()) + ",";
  json += "\"coreVersion\":\"" + String(ARDUINO_CORE_STR) + "\",";
  json += "\"resetReason\":\"" + String(resetReasonText(esp_reset_reason())) + "\",";
  json += "\"mac\":\"" + WiFi.macAddress() + "\",";
  json += "\"audioReady\":" + String(audioReady ? "true" : "false") + ",";
  json += "\"audioVolume\":" + String((unsigned)audioVolumePercent) + ",";
  json += "\"audioPlaying\":" + String(audioPlaying ? "true" : "false") + ",";
  json += "\"audioQueueDepth\":" + String((unsigned)getAudioQueueDepth()) + ",";
  json += "\"audioClipsPlayed\":" + String(audioClipsPlayed) + ",";
  json += "\"audioWriteErrors\":" + String(audioWriteErrors) + ",";
  json += "\"audioPartialWrites\":" + String(audioPartialWrites) + ",";
  json += "\"audioActiveClip\":\"" + String(clipNameByIndex(activeAudioClipIndex)) + "\",";
  json += "\"lastAudioClip\":\"" + String(clipNameByIndex(lastAudioClipIndex)) + "\",";
  json += "\"wifiConnected\":" + String(wifiConn ? "true" : "false") + ",";
  json += "\"wifiReconnects\":" + String(wifiReconnects) + ",";
  json += "\"state\":\"" + currentState + "\",";
  json += "\"scanId\":\"" + jsonEscape(activeScanId) + "\",";
  json += "\"uid\":\"" + jsonEscape(activeUid) + "\",";
  json += "\"waitingElapsedMs\":" + String(waitingElapsed) + ",";
  json += "\"objectDetected\":" + String(irBlocked ? "true" : "false") + ",";
  json += "\"irBlocked\":" + String(irBlocked ? "true" : "false") + ",";
  json += "\"irRaw\":" + String(lastIrRaw) + ",";
  json += "\"irActiveLevel\":\"" + String(irObstacleLevel == LOW ? "LOW" : "HIGH") + "\",";
  json += "\"irUnstable\":" + String(irUnstable ? "true" : "false") + ",";
  json += "\"petAttached\":" + String(isServoAttachedForMaterial("pet") ? "true" : "false") + ",";
  json += "\"glassAttached\":" + String(isServoAttachedForMaterial("glass") ? "true" : "false") + ",";
  json += "\"metalAttached\":" + String(isServoAttachedForMaterial("metal") ? "true" : "false") + ",";
  json += "\"rfidScansTotal\":" + String(rfidScansTotal) + ",";
  json += "\"servosAuthorizedTotal\":" + String(servosAuthorizedTotal) + ",";
  json += "\"servoTestsTotal\":" + String(servoTestsTotal) + ",";
  json += "\"rejectionsTotal\":" + String(rejectionsTotal) + ",";
  json += "\"lastPwmCommand\":\"" + jsonEscape(lastPwmCommand) + "\",";
  json += "\"lastError\":\"" + jsonEscape(lastErrorMsg) + "\",";
  json += "\"lastEvent\":\"" + jsonEscape(lastEventMsg) + "\",";
  json += "\"ip\":\"" + WiFi.localIP().toString() + "\",";
  json += "\"rssi\":" + String(wifiConn ? WiFi.RSSI() : 0) + ",";
  json += "\"uptimeMs\":" + String(now) + ",";
  json += "\"uptimeText\":\"" + formatUptime(now) + "\"";
  json += "}";
  server.send(200, "application/json", json);
}

void handleDiagnostics() {
  sendCorsHeaders();
  sampleIrSensor(false);

  const bool wifiOk = (WiFi.status() == WL_CONNECTED);
  const bool pOk = isServoAttachedForMaterial("pet");
  const bool gOk = isServoAttachedForMaterial("glass");
  const bool mOk = isServoAttachedForMaterial("metal");
  const bool allServosOk = (pOk && gOk && mOk);
  const String irDetail = irBlocked
    ? "Engel algilandi (Kutu Dolu / Bloke)"
    : (irUnstable ? "Sensor degeri dalgalaniyor; kablo veya esik kontrol edin" : "Engel yok, sensor kararli");

  String json = "{";
  json += "\"firmware\":{\"version\":\"" + String(FIRMWARE_VERSION)
       + "\",\"coreVersion\":\"" + String(ARDUINO_CORE_STR)
       + "\",\"sdkVersion\":\"" + String(ESP.getSdkVersion())
       + "\",\"chip\":\"" + String(ESP.getChipModel())
       + "\",\"chipRevision\":" + String(ESP.getChipRevision())
       + ",\"cores\":" + String(ESP.getChipCores())
       + ",\"cpuMhz\":" + String(ESP.getCpuFreqMHz())
       + ",\"flashMb\":" + String(ESP.getFlashChipSize() / (1024UL * 1024UL))
       + ",\"sketchSize\":" + String(ESP.getSketchSize())
       + ",\"sketchFreeSpace\":" + String(ESP.getFreeSketchSpace())
       + ",\"freeHeap\":" + String(ESP.getFreeHeap())
       + ",\"minFreeHeap\":" + String(ESP.getMinFreeHeap())
       + ",\"resetReason\":\"" + String(resetReasonText(esp_reset_reason()))
       + "\",\"uptimeMs\":" + String(millis()) + "},";

  json += "\"wifi\":{\"ok\":" + String(wifiOk ? "true" : "false")
       + ",\"connected\":" + String(wifiOk ? "true" : "false")
       + ",\"ip\":\"" + WiFi.localIP().toString()
       + "\",\"mac\":\"" + WiFi.macAddress()
       + "\",\"rssi\":" + String(wifiOk ? WiFi.RSSI() : 0)
       + ",\"reconnects\":" + String(wifiReconnects)
       + ",\"detail\":\"" + String(wifiOk ? "Wi-Fi bagli" : "Wi-Fi baglantisi yok") + "\"},";

  json += "\"rfid\":{\"ok\":" + String(rfidReady ? "true" : "false")
       + ",\"version\":\"0x" + String(rfidVersion, HEX)
       + "\",\"versionReg\":\"0x" + String(rfidVersion, HEX)
       + "\",\"scansTotal\":" + String(rfidScansTotal)
       + ",\"detail\":\"" + String(rfidReady ? "MFRC522 SPI hazir" : "MFRC522 SPI yanit vermiyor (VersionReg=0x00/FF)") + "\"},";

  json += "\"lcd\":{\"ok\":" + String(lcdReady ? "true" : "false")
       + ",\"i2cAck\":" + String(lcdReady ? "true" : "false")
       + ",\"address\":\"0x27\",\"detail\":\"" + String(lcdReady ? "16x2 I2C LCD hazir" : "0x27 adresinde LCD bulunamadi") + "\"},";

  json += "\"ir\":{\"gpio\":14,\"raw\":" + String(lastIrRaw)
       + ",\"blocked\":" + String(irBlocked ? "true" : "false")
       + ",\"activeLevel\":\"" + String(irObstacleLevel == LOW ? "LOW" : "HIGH")
       + "\",\"note\":\"Tek ortak sensor; 3 hazne bagimsiz olculmez\"},";

  json += "\"irSensor\":{\"ok\":true,\"pin\":14,\"raw\":" + String(lastIrRaw)
       + ",\"rawLevel\":\"" + String(lastIrRaw == LOW ? "LOW" : "HIGH")
       + "\",\"activeLevel\":\"" + String(irObstacleLevel == LOW ? "LOW" : "HIGH")
       + "\",\"detectedVotes\":" + String(lastIrVotes)
       + ",\"sampleCount\":" + String(IR_SAMPLE_COUNT)
       + ",\"objectDetected\":" + String(irBlocked ? "true" : "false")
       + ",\"unstable\":" + String(irUnstable ? "true" : "false")
       + ",\"flipCount\":" + String(irFlipCount)
       + ",\"detail\":\"" + irDetail + "\"},";

  json += "\"servo\":{\"ok\":" + String(allServosOk ? "true" : "false")
       + ",\"verified\":false,\"hz\":50,\"minUs\":" + String(servoMinUs)
       + ",\"maxUs\":" + String(servoMaxUs)
       + ",\"closedAngle\":" + String(closedAngle)
       + ",\"openAngle\":" + String(openAngle)
       + ",\"openDurationMs\":" + String(servoOpenDurationMs)
       + ",\"authorizedTotal\":" + String(servosAuthorizedTotal)
       + ",\"testsTotal\":" + String(servoTestsTotal)
       + ",\"detail\":\"" + String(allServosOk ? "3 servo PWM kanali hazir; fiziksel hareket gozle kontrol edilmeli" : "Bir veya daha fazla servo PWM baglantisi yok") + "\"},";

  json += "\"servos\":{";
  json += "\"pet\":{\"gpio\":13,\"pwmAttached\":" + String(pOk ? "true" : "false") + ",\"verified\":false},";
  json += "\"glass\":{\"gpio\":17,\"pwmAttached\":" + String(gOk ? "true" : "false") + ",\"verified\":false},";
  json += "\"metal\":{\"gpio\":4,\"pwmAttached\":" + String(mOk ? "true" : "false") + ",\"verified\":false}";
  json += "},";

  json += "\"audio\":{\"ok\":" + String(audioReady ? "true" : "false")
       + ",\"i2sReady\":" + String(audioReady ? "true" : "false")
       + ",\"module\":\"MAX98357A\",\"sampleRate\":" + String((unsigned long)AUDIO_SAMPLE_RATE)
       + ",\"bitsPerSample\":16,\"slotMode\":\"STEREO_DUPLICATED_MONO\""
       + ",\"bclkGpio\":25,\"lrcGpio\":26,\"dinGpio\":16"
       + ",\"volume\":" + String((unsigned)audioVolumePercent)
       + ",\"playing\":" + String(audioPlaying ? "true" : "false")
       + ",\"activeClip\":\"" + String(clipNameByIndex(activeAudioClipIndex))
       + "\",\"queueDepth\":" + String((unsigned)getAudioQueueDepth())
       + ",\"queueCapacity\":" + String((unsigned)AUDIO_QUEUE_LENGTH)
       + ",\"clipsPlayed\":" + String(audioClipsPlayed)
       + ",\"writeErrors\":" + String(audioWriteErrors)
       + ",\"partialWrites\":" + String(audioPartialWrites)
       + ",\"lastClipPeak\":" + String((unsigned)lastClipPeak)
       + ",\"lastClipClamped\":" + String((unsigned)lastClipClamped)
       + ",\"dmaBufCount\":" + String((unsigned long)AUDIO_DMA_BUF_COUNT)
       + ",\"dmaBufLen\":" + String((unsigned long)AUDIO_DMA_BUF_LEN)
       + ",\"dmaTotalMs\":" + String((unsigned long)((AUDIO_DMA_BUF_COUNT * AUDIO_DMA_BUF_LEN * 1000UL) / AUDIO_SAMPLE_RATE))
       + ",\"fadeMs\":" + String((unsigned long)((AUDIO_FADE_SAMPLES * 1000UL) / AUDIO_SAMPLE_RATE))
       + ",\"interClipSilenceMs\":" + String((unsigned long)((AUDIO_SILENCE_BLOCKS * AUDIO_BLOCK_SAMPLES * 1000UL) / AUDIO_SAMPLE_RATE))
       + ",\"taskCore\":" + String((int)AUDIO_TASK_CORE)
       + ",\"taskPriority\":" + String((unsigned)AUDIO_TASK_PRIORITY)
       + ",\"lastClip\":\"" + String(clipNameByIndex(lastAudioClipIndex))
       + "\",\"clipCount\":" + String((unsigned)PROMPT_COUNT)
       + ",\"promptFlashBytes\":" + String(getTotalPromptBytes())
       + ",\"i2sApi\":\"" + String(I2S_API_NAME) + "\"},";

  json += "\"counters\":{\"rfidScans\":" + String(rfidScansTotal)
       + ",\"authorized\":" + String(servosAuthorizedTotal)
       + ",\"servoTests\":" + String(servoTestsTotal)
       + ",\"rejections\":" + String(rejectionsTotal)
       + ",\"wifiReconnects\":" + String(wifiReconnects) + "},";

  json += "\"leds\":{\"ok\":false,\"verified\":false,\"greenGpio\":26,\"redGpio\":16,\"detail\":\"GPIO26 ve GPIO16 MAX98357A ses cikisina ayrildi; LED'ler kullanilmiyor.\"},";
  json += "\"buzzer\":{\"ok\":false,\"verified\":false,\"gpio\":25,\"detail\":\"GPIO25 MAX98357A BCLK cikisina ayrildi; buzzer kullanilmiyor.\"},";
  json += "\"ledBuzzer\":{\"greenGpio\":26,\"redGpio\":16,\"buzzerGpio\":25},";
  json += "\"lastPwmCommand\":\"" + jsonEscape(lastPwmCommand) + "\",";
  json += "\"lastEvent\":\"" + jsonEscape(lastEventMsg) + "\",";
  json += "\"lastError\":\"" + jsonEscape(lastErrorMsg) + "\"";
  json += "}";

  server.send(200, "application/json", json);
}

// Yerel agdan hoparlor testi: /audio-test?clip=ready|card|pet|glass|metal|reject|full|wifi|card_invalid|camera_error
void handleAudioTest() {
  sendCorsHeaders();
  if (!audioReady) {
    server.send(503, "application/json", "{\"ok\":false,\"error\":\"AUDIO_NOT_READY\"}");
    return;
  }

  String clip = server.arg("clip");
  clip.toLowerCase();
  clip.trim();
  if (clip.length() == 0) clip = "ready";

  const int idx = findClipIndexByName(clip);
  if (idx < 0) {
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"UNKNOWN_CLIP\"}");
    return;
  }

  queueAudio((AudioPromptId)idx);
  recordEvent("Ses testi: " + clip);
  server.send(200, "application/json",
              "{\"ok\":true,\"queued\":true,\"clip\":\"" + jsonEscape(clip)
              + "\",\"volume\":" + String((unsigned)audioVolumePercent)
              + ",\"queueDepth\":" + String((unsigned)getAudioQueueDepth()) + "}");
}

// Calisma aninda ses seviyesi ayari: POST /audio-config?volume=0..100
void handleAudioConfig() {
  sendCorsHeaders();
  if (!server.hasArg("volume")) {
    server.send(200, "application/json",
                "{\"ok\":true,\"volume\":" + String((unsigned)audioVolumePercent)
                + ",\"audioReady\":" + String(audioReady ? "true" : "false") + "}");
    return;
  }

  const int vol = server.arg("volume").toInt();
  if (vol < 0 || vol > 100) {
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"volume 0 ile 100 arasinda olmalidir\"}");
    return;
  }
  audioVolumePercent = (uint8_t)vol;
  recordEvent("Ses seviyesi: %" + String(vol));
  Serial.printf("[AUDIO] Ses seviyesi guncellendi: %%%d\n", vol);
  server.send(200, "application/json",
              "{\"ok\":true,\"volume\":" + String(vol) + "}");
}

// Aktif sesi durdur ve kuyrugu temizle: POST /audio-stop
void handleAudioStop() {
  sendCorsHeaders();
  stopAudioNow();
  recordEvent("Ses durduruldu");
  Serial.println("[AUDIO] Oynatma durduruldu ve kuyruk temizlendi.");
  server.send(200, "application/json", "{\"ok\":true,\"stopped\":true}");
}

// Sentetik sinus test tonu: GET/POST /audio-beep?freq=1000&ms=1000&vol=30
void handleAudioBeep() {
  sendCorsHeaders();
  if (!audioReady) {
    server.send(503, "application/json", "{\"ok\":false,\"error\":\"AUDIO_NOT_READY\"}");
    return;
  }
  const int freq = server.hasArg("freq") ? constrain(server.arg("freq").toInt(), 120, 4000) : 1000;
  const int ms   = server.hasArg("ms")   ? constrain(server.arg("ms").toInt(), 40, 3000)   : 1000;
  uint8_t volOverride = 0xFF;
  if (server.hasArg("vol")) {
    volOverride = (uint8_t)constrain(server.arg("vol").toInt(), 0, 100);
  }
  const int effectiveVol = (volOverride <= 100)
    ? (int)volOverride
    : min((int)audioVolumePercent, (int)AUDIO_BEEP_MAX_VOL);
  queueTone((uint16_t)freq, (uint16_t)ms, volOverride);
  recordEvent("I2S ton testi: " + String(freq) + " Hz / " + String(ms) + " ms");
  server.send(200, "application/json",
              "{\"ok\":true,\"queued\":true,\"freq\":" + String(freq)
              + ",\"ms\":" + String(ms)
              + ",\"volume\":" + String(effectiveVol)
              + ",\"queueDepth\":" + String((unsigned)getAudioQueueDepth())
              + ",\"writeErrors\":" + String(audioWriteErrors) + "}");
}

void handleIrConfig() {
  sendCorsHeaders();
  String level = server.arg("activeLevel");
  level.toUpperCase();
  level.trim();
  if (level != "LOW" && level != "HIGH") {
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"activeLevel LOW veya HIGH olmalidir\"}");
    return;
  }

  irObstacleLevel = (level == "HIGH") ? HIGH : LOW;
  sampleIrSensor(false);
  if (currentState == "ready" || currentState == "box_full") {
    applyReadyOrFullState();
  }
  recordEvent("IR aktif seviye: " + level);

  String resp = "{\"ok\":true,\"activeLevel\":\"" + level
              + "\",\"irRaw\":" + String(lastIrRaw)
              + ",\"objectDetected\":" + String(irBlocked ? "true" : "false") + "}";
  server.send(200, "application/json", resp);
}

void handleAuthorize() {
  sendCorsHeaders();

  String scan = server.arg("scan");
  String material = server.arg("material");
  material.toLowerCase();
  material.trim();

  if (material != "pet" && material != "glass" && material != "metal") {
    lastErrorMsg = "Gecersiz malzeme turu: " + material;
    server.send(400, "application/json", "{\"ok\":false,\"reason\":\"invalid_material\",\"error\":\"Gecersiz malzeme turu\"}");
    return;
  }

  if (currentState != "waiting" || activeScanId.length() == 0 || scan != activeScanId) {
    lastErrorMsg = "Gecersiz veya zaman asimina ugrayan scanId: " + scan;
    server.send(409, "application/json", "{\"ok\":false,\"reason\":\"scan_expired\",\"error\":\"Gecersiz veya zaman asimina ugrayan scanId\"}");
    return;
  }

  sampleIrSensor(false);
  if (irBlocked) {
    lastErrorMsg = "IR sensoru engel algiladi; servo acilmadi";
    showLcd("KUTU DOLU", "LUTFEN BOSALTIN");
    queueAudio(PROMPT_FULL);
    rejectLcdActive = true;
    rejectLcdUntilMs = millis() + REJECT_LCD_HOLD_MS;
    recordEvent("IR engel: servo acilmadi");
    Serial.println("[ISLEM] IR engel algiladi. Servo acilmadi.");
    server.send(423, "application/json", "{\"ok\":false,\"reason\":\"object_detected\",\"error\":\"IR sensoru engel algiladi\"}");
    return;
  }

  if (!isServoAttachedForMaterial(material)) {
    const int gpio = gpioForMaterial(material);
    lastErrorMsg = "Hedef servo PWM bagli degil: " + material + " (GPIO" + String(gpio) + ")";
    showLcd("SERVO HATASI", "YONETICIYE BILDIR");
    queueAudio(PROMPT_REJECT);
    rejectLcdActive = true;
    rejectLcdUntilMs = millis() + REJECT_LCD_HOLD_MS;
    recordEvent("Servo PWM hatasi: " + material);
    Serial.printf("[SERVO] HATA: %s servosu PWM bagli degil.\n", labelForMaterial(material).c_str());
    server.send(503, "application/json", "{\"ok\":false,\"reason\":\"servo_not_attached\",\"servoGpio\":" + String(gpio) + ",\"error\":\"Secilen servo PWM baglantisi hazir degil\"}");
    return;
  }

  bool pulseChanged = false;
  if (server.hasArg("minUs")) {
    const int mn = server.arg("minUs").toInt();
    if (mn >= 400 && mn <= 1200 && mn != servoMinUs) { servoMinUs = mn; pulseChanged = true; }
  }
  if (server.hasArg("maxUs")) {
    const int mx = server.arg("maxUs").toInt();
    if (mx >= 1800 && mx <= 2600 && mx > servoMinUs && mx != servoMaxUs) { servoMaxUs = mx; pulseChanged = true; }
  }
  if (server.hasArg("openAngle")) {
    openAngle = clampAngle(server.arg("openAngle").toInt());
  }
  if (server.hasArg("closedAngle")) {
    closedAngle = clampAngle(server.arg("closedAngle").toInt());
  }
  if (server.hasArg("openMs")) {
    const int value = server.arg("openMs").toInt();
    if (value >= 1000 && value <= 15000) servoOpenDurationMs = (unsigned long)value;
  }

  if (pulseChanged) {
    attachAllServos();
    if (!isServoAttachedForMaterial(material)) {
      server.send(503, "application/json", "{\"ok\":false,\"reason\":\"servo_not_attached\",\"error\":\"Kalibrasyon sonrasi servo baglantisi basarisiz\"}");
      return;
    }
  }

  const int selectedGpio = gpioForMaterial(material);
  const String materialLabel = labelForMaterial(material);

  Serial.printf("[SERVO] %s servo GPIO%d aciliyor. Aci: %d deg (%lu ms)\n",
                materialLabel.c_str(), selectedGpio, openAngle, servoOpenDurationMs);

  closeAllServos();
  writeTargetServoAngle(material, openAngle);

  servosAuthorizedTotal++;
  lastPwmCommand = "AUTHORIZE " + material + " GPIO" + String(selectedGpio) + " -> " + String(openAngle) + " deg @50Hz";
  lastErrorMsg = "";
  rejectLcdActive = false;
  recordEvent("Servo acildi: " + materialLabel);

  activeServoMaterial = material;
  activeServoGpio = selectedGpio;
  servoActionStartMs = millis();
  servoActionDurationMs = servoOpenDurationMs;
  servoMoveIsTest = false;
  currentState = "open";

  showLcd("ONAYLANDI: " + materialLabel, "ATIGI BIRAKINIZ");
  if (material == "pet") queueAudio(PROMPT_PET);
  else if (material == "glass") queueAudio(PROMPT_GLASS);
  else queueAudio(PROMPT_METAL);

  String response = "{";
  response += "\"ok\":true,";
  response += "\"scanId\":\"" + jsonEscape(activeScanId) + "\",";
  response += "\"material\":\"" + material + "\",";
  response += "\"servoGpio\":" + String(selectedGpio) + ",";
  response += "\"angle\":" + String(openAngle) + ",";
  response += "\"servoAttached\":true,";
  response += "\"verified\":false,";
  response += "\"note\":\"PWM kanali bagli ve komut gonderildi; fiziksel hareket gozle dogrulanmali\"";
  response += "}";
  server.send(200, "application/json", response);
}

void handleReject() {
  sendCorsHeaders();
  const String scan = server.arg("scan");
  String reason = server.arg("reason");
  if (reason.length() == 0) reason = "Uygun degil";

  closeAllServos();
  activeServoMaterial = "";
  activeServoGpio = 0;
  servoMoveIsTest = false;
  rejectionsTotal++;

  if (reason == "unregistered_card") {
    showLcd("KART TANINMADI", "ONAYLI KART KULLAN");
    queueAudio(PROMPT_CARD_INVALID);
  } else if (reason == "camera_or_gemini_error") {
    showLcd("GORUNTU HATASI", "TEKRAR DENEYIN");
    queueAudio(PROMPT_CAMERA_ERROR);
  } else {
    showLcd("ISLEM REDDEDILDI", "ATIK UYGUN DEGIL");
    queueAudio(PROMPT_REJECT);
  }

  lastErrorMsg = "Reddedildi: " + reason;
  recordEvent("Red: " + reason);
  Serial.print("[ISLEM] Reddedildi: ");
  Serial.println(reason);

  if (scan.length() == 0 || scan == activeScanId || currentState == "waiting") {
    activeScanId = "";
    activeUid = "";
  }

  sampleIrSensor(false);
  currentState = irBlocked ? "box_full" : "ready";
  rejectLcdActive = true;
  rejectLcdUntilMs = millis() + REJECT_LCD_HOLD_MS;

  server.send(200, "application/json", "{\"ok\":true,\"rejected\":true}");
}

bool startServoTestInternal(const String& material, int testClosed, int testAngle, unsigned long testDuration, String& errOut, int& httpCodeOut) {
  if (material != "pet" && material != "glass" && material != "metal") {
    errOut = "Yalnizca pet, glass veya metal test edilebilir";
    httpCodeOut = 400;
    return false;
  }

  if (currentState != "ready") {
    errOut = (currentState == "box_full")
      ? "IR sensoru engel algiliyor (kutu dolu); servo testi kilitli."
      : "Baska bir tarama veya servo testi devam ediyor (" + currentState + ").";
    httpCodeOut = (currentState == "box_full") ? 423 : 409;
    return false;
  }

  sampleIrSensor(false);
  if (irBlocked) {
    lastErrorMsg = "IR engel nedeniyle servo testi engellendi";
    showLcd("KUTU DOLU", "LUTFEN BOSALTIN");
    queueAudio(PROMPT_FULL);
    currentState = "box_full";
    errOut = "IR sensoru engel algiladi; servo testi baslatilmadi";
    httpCodeOut = 423;
    return false;
  }

  const int expectedGpio = gpioForMaterial(material);
  if (!isServoAttachedForMaterial(material)) {
    lastErrorMsg = "Servo test basarisiz: " + material + " GPIO" + String(expectedGpio) + " PWM bagli degil";
    errOut = "Servo PWM kanali bagli degil";
    httpCodeOut = 503;
    return false;
  }

  if (testAngle == testClosed) {
    testAngle = (testClosed <= 90) ? 90 : 0;
  }

  closedAngle = clampAngle(testClosed);
  closeAllServos();
  writeTargetServoAngle(material, testAngle);

  servoTestsTotal++;
  lastPwmCommand = "TEST " + material + " GPIO" + String(expectedGpio) + " -> " + String(testAngle) + " deg @50Hz";
  lastErrorMsg = "";
  rejectLcdActive = false;
  recordEvent("Servo testi: " + labelForMaterial(material));

  activeServoMaterial = material;
  activeServoGpio = expectedGpio;
  servoActionStartMs = millis();
  servoActionDurationMs = testDuration;
  servoMoveIsTest = true;
  currentState = "testing";

  showLcd("SERVO TESTI", labelForMaterial(material) + " GPIO" + String(expectedGpio));
  httpCodeOut = 200;
  return true;
}

void handleServoTest() {
  sendCorsHeaders();

  String material = server.arg("material");
  material.toLowerCase();
  material.trim();

  if (material != "pet" && material != "glass" && material != "metal") {
    server.send(400, "application/json", "{\"ok\":false,\"reason\":\"invalid_material\",\"error\":\"Yalnizca pet, glass veya metal test edilebilir\"}");
    return;
  }

  const int expectedGpio = gpioForMaterial(material);
  if (server.hasArg("gpio")) {
    const int reqGpio = server.arg("gpio").toInt();
    if (reqGpio != expectedGpio) {
      server.send(400, "application/json", "{\"ok\":false,\"reason\":\"invalid_gpio\",\"error\":\"Beklenen pinler: PET=13, CAM=17, METAL=4\"}");
      return;
    }
  }

  const int testClosed = server.hasArg("closedAngle") ? clampAngle(server.arg("closedAngle").toInt()) : clampAngle(closedAngle);
  int testAngle = server.hasArg("openAngle") ? clampAngle(server.arg("openAngle").toInt()) : clampAngle(openAngle);
  if (testAngle == testClosed) testAngle = (testClosed <= 90) ? 90 : 0;
  unsigned long testDuration = 1200;
  if (server.hasArg("durationMs")) {
    const int dm = server.arg("durationMs").toInt();
    if (dm >= 500 && dm <= 4000) testDuration = (unsigned long)dm;
  }

  String err;
  int httpCode = 200;
  if (!startServoTestInternal(material, testClosed, testAngle, testDuration, err, httpCode)) {
    const char* reason = (httpCode == 423) ? "object_detected" : (httpCode == 503 ? "servo_not_attached" : "busy_or_blocked");
    server.send(httpCode, "application/json",
                "{\"ok\":false,\"reason\":\"" + String(reason) + "\",\"state\":\"" + currentState
                + "\",\"error\":\"" + jsonEscape(err) + "\"}");
    return;
  }

  String resp = "{";
  resp += "\"ok\":true,";
  resp += "\"test\":true,";
  resp += "\"material\":\"" + material + "\",";
  resp += "\"servoGpio\":" + String(expectedGpio) + ",";
  resp += "\"angle\":" + String(testAngle) + ",";
  resp += "\"closedAngle\":" + String(testClosed) + ",";
  resp += "\"durationMs\":" + String(testDuration) + ",";
  resp += "\"servoAttached\":true,";
  resp += "\"verified\":false,";
  resp += "\"note\":\"PWM test komutu gonderildi; fiziksel hareket gozle kontrol edilmeli\"";
  resp += "}";
  server.send(200, "application/json", resp);
}

// ============================================================
// 9) ETKILESIMLI SERI MONITOR KOMUT ISLEYICISI (BLOKLAMASIZ)
// ============================================================
void processSerialCommand(String line) {
  line.trim();
  if (line.length() == 0) return;

  String lower = line;
  lower.toLowerCase();

  if (lower == "help" || lower == "?") {
    Serial.println("---------- SERI KOMUTLAR ----------");
    Serial.println("  status                 : Detayli sistem ve donanim ozeti");
    Serial.println("  audio                  : MAX98357A ses durumu");
    Serial.println("  clips                  : Gomulu 10 klip envanteri");
    Serial.println("  play <clip>            : Klip cal (ready|card|pet|glass|metal|reject|full|wifi|card_invalid|camera_error)");
    Serial.println("  vol <0-100>            : Ses seviyesini ayarla");
    Serial.println("  stop                   : Aktif sesi durdur, kuyrugu temizle");
    Serial.println("  beep [hz] [ms]         : Sentetik sinus ton testi (orn: beep 880 250)");
    Serial.println("  servo <pet|glass|metal>: Bagimsiz PWM servo testi");
    Serial.println("  ir [low|high]          : IR durumunu goster / aktif seviyeyi degistir");
    Serial.println("  wifi                   : Wi-Fi baglanti bilgilerini yazdir");
    Serial.println("  lcd <satir1>|<satir2>  : LCD ekrana test metni yaz");
    Serial.println("  reboot                 : Wemos'u yeniden baslat");
    Serial.println("-----------------------------------");
    return;
  }

  if (lower == "status") {
    printBootDiagnostics();
    Serial.printf("[DURUM] state=%s | uptime=%s | lastEvent=%s\n",
                  currentState.c_str(), formatUptime(millis()).c_str(), lastEventMsg.c_str());
    return;
  }

  if (lower == "audio") {
    Serial.printf("[AUDIO] i2sReady=%s | api=%s | rate=%lu Hz | vol=%%%u | playing=%s | active=%s | last=%s\n",
                  audioReady ? "YES" : "NO",
                  I2S_API_NAME,
                  (unsigned long)AUDIO_SAMPLE_RATE,
                  (unsigned)audioVolumePercent,
                  audioPlaying ? "YES" : "NO",
                  clipNameByIndex(activeAudioClipIndex),
                  clipNameByIndex(lastAudioClipIndex));
    Serial.printf("[AUDIO] dma=%lux%lu (%lu ms) | queue=%u/%u | played=%lu | writeErr=%lu | partial=%lu | peak=%u | clamp=%u | core=%d prio=%u\n",
                  (unsigned long)AUDIO_DMA_BUF_COUNT,
                  (unsigned long)AUDIO_DMA_BUF_LEN,
                  (unsigned long)((AUDIO_DMA_BUF_COUNT * AUDIO_DMA_BUF_LEN * 1000UL) / AUDIO_SAMPLE_RATE),
                  (unsigned)getAudioQueueDepth(),
                  (unsigned)AUDIO_QUEUE_LENGTH,
                  (unsigned long)audioClipsPlayed,
                  (unsigned long)audioWriteErrors,
                  (unsigned long)audioPartialWrites,
                  (unsigned)lastClipPeak,
                  (unsigned)lastClipClamped,
                  (int)AUDIO_TASK_CORE,
                  (unsigned)AUDIO_TASK_PRIORITY);
    return;
  }

  if (lower == "clips") {
    printAudioClipInventory();
    return;
  }

  if (lower.startsWith("play ")) {
    const int idx = findClipIndexByName(lower.substring(5));
    if (idx < 0) {
      Serial.println("[AUDIO] Bilinmeyen klip. 'clips' yazarak listeyi gorun.");
      return;
    }
    queueAudio((AudioPromptId)idx);
    Serial.printf("[AUDIO] Kuyruga alindi: %s\n", PROMPT_NAMES[idx]);
    return;
  }

  if (lower.startsWith("vol ")) {
    const int v = lower.substring(4).toInt();
    if (v < 0 || v > 100) {
      Serial.println("[AUDIO] Kullanim: vol <0-100>");
      return;
    }
    audioVolumePercent = (uint8_t)v;
    Serial.printf("[AUDIO] Yeni ses seviyesi: %%%d\n", v);
    return;
  }

  if (lower == "stop") {
    stopAudioNow();
    Serial.println("[AUDIO] Durduruldu.");
    return;
  }

  if (lower == "beep" || lower.startsWith("beep ")) {
    int freq = 1000;
    int ms = 1000;
    if (lower.startsWith("beep ")) {
      String args = lower.substring(5);
      args.trim();
      const int sp = args.indexOf(' ');
      if (sp > 0) {
        freq = constrain(args.substring(0, sp).toInt(), 120, 4000);
        ms = constrain(args.substring(sp + 1).toInt(), 40, 3000);
      } else {
        freq = constrain(args.toInt(), 120, 4000);
      }
    }
    const int effVol = min((int)audioVolumePercent, (int)AUDIO_BEEP_MAX_VOL);
    queueTone((uint16_t)freq, (uint16_t)ms, 0xFF);
    Serial.printf("[AUDIO] Ton testi kuyrukta: %d Hz / %d ms (dusuk seviye %%%d)\n", freq, ms, effVol);
    return;
  }

  if (lower.startsWith("servo ")) {
    String mat = lower.substring(6);
    mat.trim();
    String err;
    int code = 200;
    if (startServoTestInternal(mat, closedAngle, openAngle, 1200, err, code)) {
      Serial.printf("[SERVO] %s test baslatildi.\n", labelForMaterial(mat).c_str());
    } else {
      Serial.printf("[SERVO] Test reddedildi (%d): %s\n", code, err.c_str());
    }
    return;
  }

  if (lower == "ir" || lower.startsWith("ir ")) {
    if (lower.length() > 3) {
      String lv = lower.substring(3);
      lv.trim();
      if (lv == "low") irObstacleLevel = LOW;
      else if (lv == "high") irObstacleLevel = HIGH;
      else { Serial.println("[IR] Kullanim: ir [low|high]"); return; }
      sampleIrSensor(false);
      if (currentState == "ready" || currentState == "box_full") applyReadyOrFullState();
    } else {
      sampleIrSensor(false);
    }
    Serial.printf("[IR] GPIO14 raw=%d | votes=%d/%d | aktif=%s | engel=%s | kararsiz=%s\n",
                  lastIrRaw, lastIrVotes, IR_SAMPLE_COUNT,
                  irObstacleLevel == LOW ? "LOW" : "HIGH",
                  irBlocked ? "VAR" : "YOK",
                  irUnstable ? "EVET" : "HAYIR");
    return;
  }

  if (lower == "wifi") {
    printWifiDetails();
    return;
  }

  if (lower.startsWith("lcd ")) {
    String msg = line.substring(4);
    const int bar = msg.indexOf('|');
    if (bar >= 0) showLcd(msg.substring(0, bar), msg.substring(bar + 1));
    else showLcd(msg, "SERI TEST");
    Serial.println("[LCD] Metin guncellendi.");
    return;
  }

  if (lower == "reboot") {
    Serial.println("[SISTEM] Yeniden baslatiliyor...");
    delay(150);
    ESP.restart();
    return;
  }

  Serial.printf("[SERI] Bilinmeyen komut: '%s' ('help' yazin)\n", line.c_str());
}

void pollSerialCommands() {
  while (Serial.available() > 0) {
    const char c = (char)Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      serialCmdBuf[serialCmdLen] = '\0';
      processSerialCommand(String(serialCmdBuf));
      serialCmdLen = 0;
    } else if (serialCmdLen < sizeof(serialCmdBuf) - 1) {
      serialCmdBuf[serialCmdLen++] = c;
    }
  }
}

// ============================================================
// 10) SETUP
// ============================================================
void setup() {
  Serial.begin(115200);
  delay(1200);

  Serial.println();
  Serial.println("==========================================================");
  Serial.println("                    YESIL PUAN V2");
  Serial.println("         WEMOS D1 R32 + MAX98357A SESLI FIRMWARE");
  Serial.printf ("              Surum: %s\n", FIRMWARE_VERSION);
  Serial.println("==========================================================");
  Serial.flush();

  pinMode(IR_SENSOR_PIN, INPUT_PULLUP);
  setupAudio();

  // I2C + LCD
  Wire.begin(LCD_SDA_PIN, LCD_SCL_PIN);
  Wire.beginTransmission(LCD_I2C_ADDR);
  lcdReady = (Wire.endTransmission() == 0);
  if (lcdReady) {
    lcd.init();
    lcd.backlight();
    showLcd("YESIL PUAN V2", "BASLATILIYOR...");
    Serial.println("[LCD] 0x27 adresinde LCD bulundu.");
  } else {
    Serial.println("[LCD] 0x27 yanit vermedi. Kablolari/adresi kontrol edin.");
  }

  // SPI + MFRC522 RFID
  SPI.begin(RFID_SCK_PIN, RFID_MISO_PIN, RFID_MOSI_PIN, RFID_SS_PIN);
  mfrc522.PCD_Init();
  delay(50);
  rfidVersion = mfrc522.PCD_ReadRegister(MFRC522::VersionReg);
  rfidReady = (rfidVersion != 0x00 && rfidVersion != 0xFF);
  Serial.printf("[RFID] VersionReg: 0x%02X -> %s\n",
                (unsigned)rfidVersion,
                rfidReady ? "Okuyucu hazir" : "Okuyucu bulunamadi; baglantilari kontrol edin");

  // Servo PWM (LEDC Timer 0-2 servolara ayrilir; I2S ayri donanim cevre birimidir)
  ESP32PWM::allocateTimer(0);
  ESP32PWM::allocateTimer(1);
  ESP32PWM::allocateTimer(2);
  attachAllServos();
  Serial.printf("[SERVO] PET(13)=%s | CAM(17)=%s | METAL(4)=%s\n",
                petAttached ? "OK" : "HATA",
                glassAttached ? "OK" : "HATA",
                metalAttached ? "OK" : "HATA");

  // Wi-Fi - HTTP sunucusu baglanti kurulmasa da baslatilir
  connectWiFiAtStartup();

  // HTTP rotalari
  server.on("/", HTTP_GET, handleRootDashboard);
  server.on("/status", HTTP_GET, handleStatus);
  server.on("/status", HTTP_OPTIONS, handleOptions);
  server.on("/diagnostics", HTTP_GET, handleDiagnostics);
  server.on("/diagnostics", HTTP_OPTIONS, handleOptions);
  server.on("/audio-test", HTTP_GET, handleAudioTest);
  server.on("/audio-test", HTTP_OPTIONS, handleOptions);
  server.on("/audio-config", HTTP_GET, handleAudioConfig);
  server.on("/audio-config", HTTP_POST, handleAudioConfig);
  server.on("/audio-config", HTTP_OPTIONS, handleOptions);
  server.on("/audio-stop", HTTP_POST, handleAudioStop);
  server.on("/audio-stop", HTTP_OPTIONS, handleOptions);
  server.on("/audio-beep", HTTP_GET, handleAudioBeep);
  server.on("/audio-beep", HTTP_POST, handleAudioBeep);
  server.on("/audio-beep", HTTP_OPTIONS, handleOptions);
  server.on("/authorize", HTTP_POST, handleAuthorize);
  server.on("/authorize", HTTP_OPTIONS, handleOptions);
  server.on("/reject", HTTP_POST, handleReject);
  server.on("/reject", HTTP_OPTIONS, handleOptions);
  server.on("/servo-test", HTTP_POST, handleServoTest);
  server.on("/servo-test", HTTP_OPTIONS, handleOptions);
  server.on("/ir-config", HTTP_POST, handleIrConfig);
  server.on("/ir-config", HTTP_OPTIONS, handleOptions);
  server.onNotFound([]() {
    sendCorsHeaders();
    server.send(404, "application/json", "{\"ok\":false,\"error\":\"NOT_FOUND\"}");
  });
  server.begin();
  Serial.println("[HTTP] Web sunucusu 80 portunda baslatildi.");

  if (WiFi.status() == WL_CONNECTED) {
    applyReadyOrFullState();
    queueAudio(irBlocked ? PROMPT_FULL : PROMPT_READY);
  } else {
    showLcd("WIFI BEKLENIYOR", "Baglanti yok");
    queueAudio(PROMPT_WIFI);
  }

  printBootDiagnostics();
  recordEvent("Kurulum tamamlandi");
  Serial.println("[BOOT] Kurulum tamamlandi. Sistem RFID kart bekliyor.");
}

// ============================================================
// 11) LOOP (Tamamen bloklamasiz)
// ============================================================
void loop() {
  const unsigned long now = millis();

  server.handleClient();
  pollSerialCommands();
  maintainWiFi();

  // Periyodik coklu orneklemeli IR kontrolu (~120 ms)
  if (now - lastIrCheckMs >= IR_CHECK_INTERVAL_MS) {
    lastIrCheckMs = now;
    sampleIrSensor(true);

    if (currentState == "ready" && irBlocked) {
      currentState = "box_full";
      rejectLcdActive = false;
      showLcd("KUTU DOLU", "LUTFEN BOSALTIN");
      recordEvent("IR: kutu dolu algilandi");
      queueAudio(PROMPT_FULL);
    } else if (currentState == "box_full" && !irBlocked) {
      recordEvent("IR: engel temizlendi");
      applyReadyOrFullState();
    }
  }

  // Gecici red/uyari LCD mesaji suresi dolunca ekrani geri yukle
  if (rejectLcdActive && (long)(now - rejectLcdUntilMs) >= 0) {
    rejectLcdActive = false;
    if (currentState == "ready" || currentState == "box_full") {
      applyReadyOrFullState();
    }
  }

  // Acik veya test edilen servoyu millis() ile bloklamadan kapat
  if ((currentState == "open" || currentState == "testing") &&
      (now - servoActionStartMs >= servoActionDurationMs)) {
    closeAllServos();
    Serial.printf("[SERVO] %s servo kapali konuma komutlandi.\n", labelForMaterial(activeServoMaterial).c_str());
    closingStartMs = now;
    currentState = "closing";
  }

  // Servo kapanis yerlesme suresi dolunca hazir/dolu durumuna don
  if (currentState == "closing" && (now - closingStartMs >= SERVO_SETTLE_MS)) {
    activeScanId = "";
    activeUid = "";
    applyReadyOrFullState();
  }

  // Bekleyen tarama zaman asimi
  if (currentState == "waiting" && (now - scanCreatedMs > SCAN_TIMEOUT_MS)) {
    Serial.println("[RFID] Tarama zaman asimina ugradi; hazir duruma donuluyor.");
    activeScanId = "";
    activeUid = "";
    lastErrorMsg = "Tarama zaman asimi (45 sn)";
    recordEvent("RFID tarama zaman asimi");
    applyReadyOrFullState();
  }

  // Yeni RFID kart okuma (yalnizca ready durumunda + cift okuma korumasi)
  if (currentState == "ready" && rfidReady && (now - lastRfidReadMs >= RFID_COOLDOWN_MS) &&
      mfrc522.PICC_IsNewCardPresent() && mfrc522.PICC_ReadCardSerial()) {
    lastRfidReadMs = now;
    activeUid = readRfidUidHex();
    const unsigned int prefixLen = min((unsigned int)4, activeUid.length());
    activeScanId = "scan-" + String(now) + "-" + activeUid.substring(0, prefixLen);
    scanCreatedMs = now;
    currentState = "waiting";
    lastErrorMsg = "";
    rejectLcdActive = false;
    rfidScansTotal++;
    recordEvent("RFID okundu: " + activeUid);

    Serial.println();
    Serial.printf("[RFID] KART OKUNDU | UID=%s | ScanID=%s\n", activeUid.c_str(), activeScanId.c_str());

    showLcd("KART OKUNDU", "KAMERA BEKLENIYOR");
    queueAudio(PROMPT_CARD);

    mfrc522.PICC_HaltA();
    mfrc522.PCD_StopCrypto1();
  }

  // Duzenli seri durum ozeti (10 sn)
  if (now - lastSerialStatusMs >= SERIAL_STATUS_INTERVAL_MS) {
    lastSerialStatusMs = now;
    Serial.printf("[DURUM] %s | WiFi=%s(%ddBm) | IP=%s | IR=%d(%s) | Audio=%s(%%=%u,k=%u) | Heap=%luK | Up=%s\n",
                  currentState.c_str(),
                  WiFi.status() == WL_CONNECTED ? "OK" : "YOK",
                  WiFi.status() == WL_CONNECTED ? WiFi.RSSI() : 0,
                  WiFi.localIP().toString().c_str(),
                  lastIrRaw,
                  irBlocked ? "ENGEL" : "OK",
                  audioReady ? "OK" : "ERR",
                  (unsigned)audioVolumePercent,
                  (unsigned)getAudioQueueDepth(),
                  (unsigned long)(ESP.getFreeHeap() / 1024UL),
                  formatUptime(now).c_str());
  }
}

/**
 * YESIL PUAN V2 - Wemos D1 R32 (ESP32) MAX98357A HTTPS PCM + Yerel Yedek Sesli Firmware
 * RFID + LCD + IR + 3 Servo + MAX98357A I2S + HTTPS Akis + PROGMEM Yedek + Wi-Fi + HTTP API
 *
 * SURUM: v4.0.0-https-pcm-fallback
 *
 * ARDUINO IDE DERLEME AYARI (ONEMLI):
 * - Kart: Wemos D1 R32 / LOLIN D32 (esp32:esp32:d1_uno32)
 * - Partition Scheme: "Huge APP (3MB No OTA/1MB SPIFFS)" secin
 *   (audio_prompts.h ~345 KB + WiFiClientSecure/mbedTLS birlikte varsayilan 1.3 MB
 *   bolume sigmayabilir).
 *
 * KESIN PIN ESLEMESI (KORUNDU):
 * - RFID SS/SDA          : GPIO 5   (IO5)
 * - RFID SCK             : GPIO 18  (IO18)
 * - RFID MISO            : GPIO 19  (IO19)
 * - RFID MOSI            : GPIO 23  (IO23)
 * - RFID RST             : GPIO 27  (IO27)
 * - LCD 16x2 I2C SDA     : GPIO 21  (SDA, adres 0x27)
 * - LCD 16x2 I2C SCL     : GPIO 22  (SCL)
 * - IR Engel OUT         : GPIO 14  (IO14 - tek ortak sensor)
 * - MAX98357A I2S BCLK   : GPIO 25
 * - MAX98357A I2S LRC    : GPIO 26
 * - MAX98357A I2S DIN    : GPIO 16
 * - PET Servo            : GPIO 13  (IO13)
 * - CAM Servo            : GPIO 17  (IO17)
 * - METAL Servo          : GPIO 4   (A1)
 *
 * SES MIMARISI:
 * - Ek program (Python / TCP / tarayicidan /audio-upload) GEREKTIRMEZ.
 * - Her anons calinacagi zaman ESP32 dogrudan uygulamanin HTTPS uc noktasina gider:
 *     GET <SERVER_BASE_URL>/api/device/audio/<clip>
 *     Baslik: X-Device-Key: <DEVICE_AUDIO_KEY>
 * - Yanit basliksiz ham 16 kHz mono signed 16-bit LE PCM olarak parca parca okunur
 *   ve dogrudan I2S DMA tamponuna yazilir (tum ses RAM'e ALINMAZ).
 * - TLS dogrulamasi kok sertifika (ROOT_CA_CERT) ile yapilir; setInsecure() KULLANILMAZ.
 * - Baglanti, zaman asimi, sertifika, anahtar (401), bulunamadi (404) veya sunucu
 *   hatalarinda Seri Monitor'e HTTP kodu yazilir ve karttaki kayitli audio_prompts.h
 *   sesi (4-bit IMA-ADPCM) otomatik yedek olarak calinir.
 *
 * SERI MONITOR: 115200 baud
 */

#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <WebServer.h>
#include <SPI.h>
#include <MFRC522.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <ESP32Servo.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include <freertos/semphr.h>
#include <freertos/task.h>
#include <string.h>
#include <time.h>

// Yerel yedek anons sesleri (PROGMEM, 16 kHz mono 4-bit IMA-ADPCM).
// audio_prompts.h dosyasinin yapisi degistirilmeden korunmustur.
#include "audio_prompts.h"

#if __has_include(<esp_arduino_version.h>)
  #include <esp_arduino_version.h>
#endif

// Arduino-ESP32 3.x: once native driver/i2s_std.h, yoksa ESP_I2S.h.
// Arduino-ESP32 2.x: eski driver/i2s.h.
#if defined(ESP_ARDUINO_VERSION_MAJOR) && (ESP_ARDUINO_VERSION_MAJOR >= 3)
  #if __has_include(<driver/i2s_std.h>)
    #define YESIL_I2S_BACKEND_IDF_STD 1
    #define YESIL_I2S_BACKEND_ESP_I2S 0
    #define YESIL_I2S_BACKEND_LEGACY  0
    #include <driver/i2s_std.h>
    i2s_chan_handle_t audioTxHandle = nullptr;
  #else
    #define YESIL_I2S_BACKEND_IDF_STD 0
    #define YESIL_I2S_BACKEND_ESP_I2S 1
    #define YESIL_I2S_BACKEND_LEGACY  0
    #include <ESP_I2S.h>
    I2SClass audioI2S;
  #endif
#else
  #define YESIL_I2S_BACKEND_IDF_STD 0
  #define YESIL_I2S_BACKEND_ESP_I2S 0
  #define YESIL_I2S_BACKEND_LEGACY  1
  #include <driver/i2s.h>
#endif

// ============================================================
// 1) WIFI, SUNUCU VE CIHAZ ANAHTARI AYARLARI (BURAYI DOLDURUN)
// ============================================================
const char* WIFI_SSID = "ALPEREN12";
const char* WIFI_PASS = "ALPEREN1221";

// Uygulamanizin HTTPS kok adresi (sonunda / olmadan)
// Ornek: "https://yesil-puan-v2.onrender.com"
const char* SERVER_BASE_URL = "https://UYGULAMA-ADRESINIZ.onrender.com";

// Sunucudaki DEVICE_AUDIO_KEY ortam degiskeni ile birebir ayni degeri girin.
// Gemini veya Supabase API anahtarlarini BURAYA ASLA YAZMAYIN.
const char* DEVICE_AUDIO_KEY = "";

// Kok sertifika (ISRG Root X1 - Let's Encrypt; Render.com ve bircok HTTPS sunucu
// icin gecerlidir). Farkli bir sertifika otoritesi kullanan bir host'a yayinliyorsaniz
// (ornek: Google Trust Services / Cloudflare), o host'un kok CA PEM sertifikasini yapistirin.
static const char* ROOT_CA_CERT = R"EOF(
-----BEGIN CERTIFICATE-----
MIIFazCCA1OgAwIBAgIRAIIQz7DSQONZRGPgu2OCiwAwDQYJKoZIhvcNAQELBQAw
TzELMAkGA1UEBhMCVVMxKTAnBgNVBAoTIEludGVybmV0IFNlY3VyaXR5IFJlc2Vh
cmNoIEdyb3VwMRUwEwYDVQQDEwxJU1JHIFJvb3QgWDEwHhcNMTUwNjA0MTEwNDM4
WhcNMzUwNjA0MTEwNDM4WjBPMQswCQYDVQQGEwJVUzEpMCcGA1UEChMgSW50ZXJu
ZXQgU2VjdXJpdHkgUmVzZWFyY2ggR3JvdXAxFTATBgNVBAMTDElTUkcgUm9vdCBY
MTCCAiIwDQYJKoZIhvcNAQEBBQADggIPADCCAgoCggIBAK3oJHP0FDfzm54rVygc
h77ct984kIxuPOZXoHj3dcKi/vVqbvYATyjb3miGbESTtrFj/RQSa78f0uoxmyF+
0TM8ukj13Xnfs7j/EvEhmkvBioZxaUpmZmyPfjxwv60pIgbz5MDmgK7iS4+3mX6U
A5/TR5d8mUgjU+g4rk8Kb4Mu0UlXjIB0ttov0DiNewNwIRt18jA8+o+u3dpjq+sW
T8KOEUt+zwvo/7V3LvSye0rgTBIlDHCNAymg4VMk7BPZ7hm/ELNKjD+Jo2FR3qyH
B5T0Y3HsLuJvW5iB4YlcNHlsdu87kGJ55tukmi8mxdAQ4Q7e2RCOFvu396j3x+UC
B5iPNgiV5+I3lg02dZ77DnKxHZu8A/lJBdiB3QW0KtZB6awBdpUKD9jf1b0SHzUv
KBds0pjBqAlkd25HN7rOrFleaJ1/ctaJxQZBKT5ZPt0m9STJEadao0xAH0ahmbWn
OlFuhjuefXKnEgV4We0+UXgVCwOPjdAvBbI+e0ocS3MFEvzG6uBQE3xDk3SzynTn
jh8BCNAw1FtxNrQHusEwMFxIt4I7mKZ9YIqioymCzLq9gwQbooMDQaHWBfEbwrbw
qHyGO0aoSCqI3Haadr8faqU9GY/rOPNk3sgrDQoo//fb4hVC1CLQJ13hef4Y53CI
rU7m2Ys6xt0nUW7/vGT1M0NPAgMBAAGjQjBAMA4GA1UdDwEB/wQEAwIBBjAPBgNV
HRMBAf8EBTADAQH/MB0GA1UdDgQWBBR5tFnme7bl5AFzgAiIyBpY9umbbjANBgkq
hkiG9w0BAQsFAAOCAgEAVR9YqbyyqFDQDLHYGmkgJykIrGF1XIpu+ILlaS/V9lZL
ubhzEFnTIZd+50xx+7LSYK05qAvqFyFWhfFQDlnrzuBZ6brJFe+GnY+EgPbk6ZGQ
3BebYhtF8GaV0nxvwuo77x/Py9auJ/GpsMiu/X1+mvoiBOv/2X/qkSsisRcOj/KK
NFtY2PwByVS5uCbMiogziUwthDyC3+6WVwW6LLv3xLfHTjuCvjHIInNzktHCgKQ5
ORAzI4JMPJ+GslWYHb4phowim57iaztXOoJwTdwJx4nLCgdNbOhdjsnvzqvHu7Ur
TkXWStAmzOVyyghqpZXjFaH3pO3JLF+l+/+sKAIuvtd7u+Nxe5AW0wdeRlN8NwdC
jNPElpzVmbUq4JUagEiuTDkHzsxHpFKVK7q4+63SM1N95R1NbdWhscdCb+ZAJzVc
oyi3B43njTOQ5yOf+1CceWxG1bQVs5ZufpsMljq4Ui0/1lvh+wjChP4kqKOJ2qxq
4RgqsahDYVvTH9w7jXbyLeiNdd8XM2w9U/t7y0Ff/9yi0GE44Za4rF2LN9d11TPA
mRGunUHBcnWEvgJBQl9nJEiU0Zsnvgc/ubhPgXRR4Xq37Z0j4r7g1SgEEzwxA57d
emyPxgcYxn/eR44/KJ4EBs+lVDR3veyJm+kXQ99b21/+jh5Xos1AnX5iItreGCc=
-----END CERTIFICATE-----
)EOF";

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

// ============================================================
// 2) KESIN PIN AYARLARI (KORUNDU)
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

// MAX98357A ses cikisi
static const uint8_t I2S_BCLK_PIN  = 25;
static const uint8_t I2S_LRC_PIN   = 26;
static const uint8_t I2S_DOUT_PIN  = 16;

// Ses parametreleri (16 kHz mono s16le PCM)
static const uint32_t AUDIO_SAMPLE_RATE        = 16000;
static const size_t   AUDIO_BLOCK_SAMPLES      = 256;    // 16 ms @ 16 kHz
static const size_t   AUDIO_PREROLL_BLOCKS     = 1;      // 16 ms sessizlik (tiklama onleme)
static const size_t   AUDIO_SILENCE_BLOCKS     = 4;      // 64 ms klip sonu DMA temizleme
static const size_t   AUDIO_FADE_SAMPLES       = 128;    // 8 ms fade-in / fade-out @ 16 kHz
static const size_t   AUDIO_DMA_BUF_COUNT      = 10;     // 160 ms toplam DMA tamponu
static const size_t   AUDIO_DMA_BUF_LEN        = 256;
static const uint32_t AUDIO_TASK_STACK         = 10240;  // mbedTLS HTTPS handshake icin yeterli yigin
static const uint8_t  AUDIO_QUEUE_LEN          = 6;
static const size_t   AUDIO_HTTP_CHUNK_BYTES   = 512;    // kucuk parcali okuma (tum ses RAM'e alinmaz)
static const uint32_t AUDIO_CONNECT_TIMEOUT_MS = 5000;
static const uint32_t AUDIO_READ_TIMEOUT_MS    = 6000;
static const uint32_t AUDIO_STREAM_IDLE_MS     = 4000;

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

int irObstacleLevel = LOW;
static const int IR_SAMPLE_COUNT = 7;
static const int IR_MAJORITY_THRESHOLD = 5;

static const unsigned long WIFI_CONNECT_TIMEOUT_MS   = 20000;
static const unsigned long WIFI_RETRY_INTERVAL_MS    = 10000;
static const unsigned long SCAN_TIMEOUT_MS           = 45000;
static const unsigned long SERVO_SETTLE_MS           = 350;
static const unsigned long IR_CHECK_INTERVAL_MS      = 120;
static const unsigned long REJECT_LCD_HOLD_MS        = 2200;
static const unsigned long SERIAL_STATUS_INTERVAL_MS = 5000;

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
// 5) SISTEM DURUMU (millis() tabanli, bloklamasiz)
// ============================================================
String currentState = "ready";
String activeScanId = "";
String activeUid = "";
unsigned long scanCreatedMs = 0;

String activeServoMaterial = "";
int activeServoGpio = 0;
unsigned long servoActionStartMs = 0;
unsigned long servoActionDurationMs = 5000;
unsigned long closingStartMs = 0;
bool servoMoveIsTest = false;

int lastIrRaw = HIGH;
int lastIrVotes = 0;
bool irBlocked = false;
bool irUnstable = false;
int irFlipCount = 0;
int prevIrRawSample = -1;
unsigned long irFlipWindowStartMs = 0;
unsigned long lastIrCheckMs = 0;

bool rejectLcdActive = false;
unsigned long rejectLcdUntilMs = 0;
String lastLcdLine1 = "";
String lastLcdLine2 = "";

unsigned long lastWifiRetryMs = 0;
unsigned long lastSerialStatusMs = 0;
bool wifiWasConnected = false;
bool ntpConfigured = false;
String lastPwmCommand = "Henuz PWM komutu gonderilmedi";
String lastErrorMsg = "";

// ============================================================
// 5A) SES KUYRUGU VE TESHIS DURUMU
// ============================================================
enum AudioCmdType : uint8_t {
  AUDIO_CMD_CLIP = 0,
  AUDIO_CMD_FALLBACK_ONLY = 1,
  AUDIO_CMD_BEEP = 2
};

struct AudioQueueCmd {
  AudioCmdType type;
  uint8_t promptId;
  uint16_t freqHz;
  uint16_t durationMs;
};

bool audioReady = false;
volatile bool audioPlaying = false;
volatile bool audioStopRequested = false;
volatile uint8_t audioVolumePercent = 42;
QueueHandle_t audioCmdQueue = nullptr;
SemaphoreHandle_t audioMutex = nullptr;
TaskHandle_t audioTaskHandle = nullptr;

// Teshis sayaclari
static volatile uint32_t audioWriteErrors = 0;
static volatile uint32_t audioPartialWrites = 0;
static volatile uint32_t audioHttpsSuccess = 0;
static volatile uint32_t audioHttpsFailures = 0;
static volatile uint32_t audioFallbackPlays = 0;
static volatile uint32_t audioLastHttpCode = 0;
static volatile int32_t  audioLastHttpStatus = 0;
static String audioLastClipPlayed = "";
static String audioLastSource = "none";

// Eski /status uyumlulugu icin salt-okunur alanlar
static String audioRequestClip = "";
static uint32_t audioRequestSeq = 0;

// Cift calmamasi icin son kuyruklanan anons bilgisi
static volatile int8_t audioLastQueuedClip = -1;
static volatile unsigned long audioLastQueuedAtMs = 0;
static volatile int8_t audioActiveClip = -1;
static const unsigned long AUDIO_DEDUPE_WINDOW_MS = 1500;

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

const char* i2sBackendName() {
#if YESIL_I2S_BACKEND_IDF_STD
  return "idf_i2s_std_3x";
#elif YESIL_I2S_BACKEND_ESP_I2S
  return "ESP_I2S_3x";
#else
  return "driver_i2s_2x";
#endif
}

// ============================================================
// 6A) I2S + IMA-ADPCM YEDEK + DOGRUDAN HTTPS PCM AKISI
// ============================================================
static const uint16_t IMA_STEP_TABLE[89] = {
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31,
  34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143,
  157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544,
  598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878,
  2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894,
  6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818,
  18500, 20350, 22385, 24623, 27086, 29794, 32767
};

static const int8_t IMA_INDEX_TABLE[8] = { -1, -1, -1, -1, 2, 4, 6, 8 };

int16_t applyVolumeAndClamp(int32_t sample, uint8_t volPercent) {
  int32_t scaled = (sample * (int32_t)volPercent) / 100;
  if (scaled > 32767) scaled = 32767;
  else if (scaled < -32768) scaled = -32768;
  return (int16_t)scaled;
}

bool writeI2SAudio(int16_t* stereoSamples, size_t sampleCount) {
  uint8_t* bytes = reinterpret_cast<uint8_t*>(stereoSamples);
  const size_t totalBytes = sampleCount * 2 * sizeof(int16_t);
  size_t offset = 0;
  uint8_t zeroWriteRetries = 0;

  while (offset < totalBytes) {
    size_t written = 0;
#if YESIL_I2S_BACKEND_IDF_STD
    if (audioTxHandle == nullptr) {
      audioWriteErrors++;
      return false;
    }
    const esp_err_t res = i2s_channel_write(
      audioTxHandle,
      bytes + offset,
      totalBytes - offset,
      &written,
      pdMS_TO_TICKS(500)
    );
    if (res != ESP_OK) {
      audioWriteErrors++;
      return false;
    }
#elif YESIL_I2S_BACKEND_ESP_I2S
    written = audioI2S.write(bytes + offset, totalBytes - offset);
#else
    const esp_err_t res = i2s_write(
      I2S_NUM_0,
      bytes + offset,
      totalBytes - offset,
      &written,
      pdMS_TO_TICKS(500)
    );
    if (res != ESP_OK) {
      audioWriteErrors++;
      return false;
    }
#endif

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
  }
  return true;
}

void writeSilenceBlocks(int16_t* stereoBuffer, size_t blockCount) {
  memset(stereoBuffer, 0, AUDIO_BLOCK_SAMPLES * 2 * sizeof(int16_t));
  for (size_t i = 0; i < blockCount; ++i) {
    if (!writeI2SAudio(stereoBuffer, AUDIO_BLOCK_SAMPLES)) {
      break;
    }
  }
}

void writeFadeOutRamp(int16_t* stereoBuffer, int16_t lastOutSample) {
  if (lastOutSample == 0) return;
  for (size_t i = 0; i < AUDIO_FADE_SAMPLES; ++i) {
    const int16_t ramp = (int16_t)(((int32_t)lastOutSample * (int32_t)(AUDIO_FADE_SAMPLES - i)) / (int32_t)AUDIO_FADE_SAMPLES);
    stereoBuffer[i * 2] = ramp;
    stereoBuffer[i * 2 + 1] = ramp;
  }
  writeI2SAudio(stereoBuffer, AUDIO_FADE_SAMPLES);
}

bool isServerConfigured() {
  const String url = String(SERVER_BASE_URL);
  if (!url.startsWith("https://")) return false;
  if (url.indexOf("UYGULAMA-ADRESINIZ") >= 0) return false;
  if (strlen(DEVICE_AUDIO_KEY) == 0) return false;
  return true;
}

void syncNtpClockOnce() {
  if (ntpConfigured || WiFi.status() != WL_CONNECTED) return;
  ntpConfigured = true;
  configTime(0, 0, "pool.ntp.org", "time.nist.gov");
  Serial.println("[NTP] TLS sertifika dogrulamasi icin saat esitleniyor...");
}

bool hasValidSystemClock() {
  time_t now = 0;
  time(&now);
  // 2024-01-01 epoch esigi: saat henuz NTP ile esitlenmemisse TLS tarih kontrolu basarisiz olur.
  return (now >= 1704067200);
}

int16_t decodeImaAdpcmNibble(uint8_t code, int32_t& predictor, int32_t& stepIndex) {
  const int32_t step = IMA_STEP_TABLE[stepIndex];
  int32_t delta = step >> 3;
  if (code & 4) delta += step;
  if (code & 2) delta += (step >> 1);
  if (code & 1) delta += (step >> 2);

  if (code & 8) predictor -= delta;
  else predictor += delta;

  if (predictor > 32767) predictor = 32767;
  else if (predictor < -32768) predictor = -32768;

  stepIndex += IMA_INDEX_TABLE[code & 0x07];
  if (stepIndex < 0) stepIndex = 0;
  else if (stepIndex > 88) stepIndex = 88;

  return (int16_t)predictor;
}

// Karttaki kayitli PROGMEM sesini (audio_prompts.h) dogrudan flash'tan cozumleyip calar.
void playFallbackPrompt(AudioPromptId promptId) {
  if (!audioReady || promptId >= PROMPT_COUNT) return;

  const AudioPromptClip clip = AUDIO_PROMPTS[promptId];
  if (clip.data == nullptr || clip.sampleCount == 0) return;

  static int16_t stereoBuf[AUDIO_BLOCK_SAMPLES * 2];
  const uint8_t vol = audioVolumePercent;
  int32_t predictor = clip.initialPredictor;
  int32_t stepIndex = (clip.initialIndex > 88) ? 88 : clip.initialIndex;

  Serial.print("[AUDIO-FALLBACK] Yerel PROGMEM sesi caliniyor: ");
  Serial.println(PROMPT_NAMES[promptId]);
  audioLastClipPlayed = PROMPT_NAMES[promptId];
  audioLastSource = "fallback_progmem";
  audioFallbackPlays++;

  if (audioMutex != nullptr) xSemaphoreTake(audioMutex, portMAX_DELAY);
  audioActiveClip = (int8_t)promptId;
  audioPlaying = true;
  audioStopRequested = false;
  writeSilenceBlocks(stereoBuf, AUDIO_PREROLL_BLOCKS);

  size_t blockPos = 0;
  int16_t lastOutSample = 0;
  uint32_t sampleIdx = 0;

  while (sampleIdx < clip.sampleCount && !audioStopRequested) {
    int32_t rawSample = 0;
    if (sampleIdx == 0) {
      rawSample = predictor;
    } else {
      const uint32_t nibblePos = sampleIdx - 1;
      const uint32_t byteIdx = nibblePos >> 1;
      if (byteIdx < clip.packedBytes) {
        const uint8_t packed = pgm_read_byte(clip.data + byteIdx);
        const uint8_t code = (nibblePos & 1) ? ((packed >> 4) & 0x0F) : (packed & 0x0F);
        rawSample = decodeImaAdpcmNibble(code, predictor, stepIndex);
      } else {
        rawSample = predictor;
      }
    }

    if (sampleIdx < AUDIO_FADE_SAMPLES) {
      rawSample = (rawSample * (int32_t)sampleIdx) / (int32_t)AUDIO_FADE_SAMPLES;
    } else if (clip.sampleCount - sampleIdx <= AUDIO_FADE_SAMPLES) {
      const int32_t tail = (int32_t)(clip.sampleCount - sampleIdx);
      rawSample = (rawSample * tail) / (int32_t)AUDIO_FADE_SAMPLES;
    }

    const int16_t out = applyVolumeAndClamp(rawSample, vol);
    lastOutSample = out;
    stereoBuf[blockPos * 2] = out;
    stereoBuf[blockPos * 2 + 1] = out;
    blockPos++;
    sampleIdx++;

    if (blockPos >= AUDIO_BLOCK_SAMPLES) {
      if (!writeI2SAudio(stereoBuf, blockPos)) {
        break;
      }
      blockPos = 0;
    }
  }

  if (blockPos > 0 && !audioStopRequested) {
    writeI2SAudio(stereoBuf, blockPos);
  }
  if (audioStopRequested) {
    writeFadeOutRamp(stereoBuf, lastOutSample);
  }
  writeSilenceBlocks(stereoBuf, AUDIO_SILENCE_BLOCKS);

  audioPlaying = false;
  audioActiveClip = -1;
  if (audioMutex != nullptr) xSemaphoreGive(audioMutex);
}

static const uint8_t STREAM_AUDIO_OK = 0;
static const uint8_t STREAM_AUDIO_PARTIAL = 1;
static const uint8_t STREAM_AUDIO_FAILED = 2;

// HTTPS'ten parca parca ham 16 kHz mono s16le PCM indirip dogrudan I2S'e yazar.
// STREAM_AUDIO_FAILED donerse hic ses calinmamistir; yalnizca bu durumda yerel yedek calinir.
uint8_t streamPromptFromServer(AudioPromptId promptId) {
  if (!audioReady || promptId >= PROMPT_COUNT) return STREAM_AUDIO_FAILED;

  if (WiFi.status() != WL_CONNECTED) {
    audioLastHttpStatus = -100;
    Serial.println("[AUDIO-HTTP] Wi-Fi bagli degil; yerel yedek sese geciliyor.");
    return STREAM_AUDIO_FAILED;
  }

  if (!isServerConfigured()) {
    audioLastHttpStatus = -101;
    Serial.println("[AUDIO-HTTP] SERVER_BASE_URL veya DEVICE_AUDIO_KEY ayarlanmamis; yerel yedek sese geciliyor.");
    return STREAM_AUDIO_FAILED;
  }

  syncNtpClockOnce();
  // Saat henuz hazir degilse kisa bir bekleme (en fazla 2 sn)
  const unsigned long ntpWaitStart = millis();
  while (!hasValidSystemClock() && (millis() - ntpWaitStart < 2000)) {
    vTaskDelay(pdMS_TO_TICKS(100));
  }

  String baseUrl = String(SERVER_BASE_URL);
  while (baseUrl.endsWith("/")) {
    baseUrl.remove(baseUrl.length() - 1);
  }
  const String fullUrl = baseUrl + "/api/device/audio/" + String(PROMPT_NAMES[promptId]);

  WiFiClientSecure client;
  client.setCACert(ROOT_CA_CERT);
  client.setTimeout((AUDIO_READ_TIMEOUT_MS + 999) / 1000);

  HTTPClient http;
  http.setConnectTimeout(AUDIO_CONNECT_TIMEOUT_MS);
  http.setTimeout(AUDIO_READ_TIMEOUT_MS);
  http.setReuse(false);

  if (!http.begin(client, fullUrl)) {
    audioLastHttpStatus = -102;
    audioHttpsFailures++;
    Serial.print("[AUDIO-HTTP] clip=");
    Serial.print(PROMPT_NAMES[promptId]);
    Serial.println(" code=-102 (http.begin basarisiz)");
    return STREAM_AUDIO_FAILED;
  }

  http.addHeader("X-Device-Key", DEVICE_AUDIO_KEY);
  const int httpCode = http.GET();
  audioLastHttpStatus = httpCode;
  if (httpCode > 0) audioLastHttpCode = (uint32_t)httpCode;

  Serial.print("[AUDIO-HTTP] clip=");
  Serial.print(PROMPT_NAMES[promptId]);
  Serial.print(" code=");
  Serial.println(httpCode);

  if (httpCode != HTTP_CODE_OK) {
    http.end();
    audioHttpsFailures++;
    return STREAM_AUDIO_FAILED;
  }

  const int contentLength = http.getSize(); // -1 ise Content-Length yok
  const uint32_t expectedSamples = (contentLength > 0) ? ((uint32_t)contentLength / 2U) : 0U;

  WiFiClient* stream = http.getStreamPtr();
  if (stream == nullptr) {
    http.end();
    audioHttpsFailures++;
    return STREAM_AUDIO_FAILED;
  }

  static uint8_t rawChunk[AUDIO_HTTP_CHUNK_BYTES];
  static int16_t stereoBuf[AUDIO_BLOCK_SAMPLES * 2];

  bool hasCarryByte = false;
  uint8_t carryByte = 0;
  size_t totalBytesRead = 0;
  uint32_t sampleIdx = 0;
  size_t blockPos = 0;
  int16_t lastOutSample = 0;
  bool streamStarted = false;
  bool mutexHeld = false;
  bool ok = false;
  unsigned long lastDataMs = millis();

  audioStopRequested = false;

  while (!audioStopRequested) {
    const int avail = stream->available();
    if (avail > 0) {
      size_t toRead = (size_t)avail;
      if (toRead > AUDIO_HTTP_CHUNK_BYTES) toRead = AUDIO_HTTP_CHUNK_BYTES;
      const int nRead = stream->readBytes(rawChunk, toRead);

      if (nRead > 0) {
        lastDataMs = millis();
        totalBytesRead += (size_t)nRead;

        if (!streamStarted) {
          streamStarted = true;
          audioLastClipPlayed = PROMPT_NAMES[promptId];
          audioLastSource = "https_pcm";
          if (audioMutex != nullptr) {
            xSemaphoreTake(audioMutex, portMAX_DELAY);
            mutexHeld = true;
          }
          audioActiveClip = (int8_t)promptId;
          audioPlaying = true;
          writeSilenceBlocks(stereoBuf, AUDIO_PREROLL_BLOCKS);
        }

        const uint8_t vol = audioVolumePercent;
        int idx = 0;

        if (hasCarryByte && idx < nRead) {
          const uint16_t lo = carryByte;
          const uint16_t hi = rawChunk[idx++];
          int32_t rawSample = (int16_t)(lo | (hi << 8));
          hasCarryByte = false;

          if (sampleIdx < AUDIO_FADE_SAMPLES) {
            rawSample = (rawSample * (int32_t)sampleIdx) / (int32_t)AUDIO_FADE_SAMPLES;
          } else if (expectedSamples > AUDIO_FADE_SAMPLES && (expectedSamples - sampleIdx) <= AUDIO_FADE_SAMPLES) {
            rawSample = (rawSample * (int32_t)(expectedSamples - sampleIdx)) / (int32_t)AUDIO_FADE_SAMPLES;
          }

          const int16_t out = applyVolumeAndClamp(rawSample, vol);
          lastOutSample = out;
          stereoBuf[blockPos * 2] = out;
          stereoBuf[blockPos * 2 + 1] = out;
          blockPos++;
          sampleIdx++;
          if (blockPos >= AUDIO_BLOCK_SAMPLES) {
            if (!writeI2SAudio(stereoBuf, blockPos)) break;
            blockPos = 0;
          }
        }

        while (idx + 1 < nRead && !audioStopRequested) {
          const uint16_t lo = rawChunk[idx];
          const uint16_t hi = rawChunk[idx + 1];
          idx += 2;
          int32_t rawSample = (int16_t)(lo | (hi << 8));

          if (sampleIdx < AUDIO_FADE_SAMPLES) {
            rawSample = (rawSample * (int32_t)sampleIdx) / (int32_t)AUDIO_FADE_SAMPLES;
          } else if (expectedSamples > AUDIO_FADE_SAMPLES && (expectedSamples - sampleIdx) <= AUDIO_FADE_SAMPLES) {
            rawSample = (rawSample * (int32_t)(expectedSamples - sampleIdx)) / (int32_t)AUDIO_FADE_SAMPLES;
          }

          const int16_t out = applyVolumeAndClamp(rawSample, vol);
          lastOutSample = out;
          stereoBuf[blockPos * 2] = out;
          stereoBuf[blockPos * 2 + 1] = out;
          blockPos++;
          sampleIdx++;

          if (blockPos >= AUDIO_BLOCK_SAMPLES) {
            if (!writeI2SAudio(stereoBuf, blockPos)) break;
            blockPos = 0;
          }
        }

        if (idx < nRead) {
          carryByte = rawChunk[idx];
          hasCarryByte = true;
        }
        continue;
      }
    }

    if (contentLength >= 0 && (int)totalBytesRead >= contentLength) {
      ok = (totalBytesRead >= 2);
      break;
    }

    if (!http.connected() && stream->available() == 0) {
      ok = (totalBytesRead >= 2);
      break;
    }

    if (millis() - lastDataMs > AUDIO_STREAM_IDLE_MS) {
      Serial.print("[AUDIO-HTTP] Akis zaman asimi (clip=");
      Serial.print(PROMPT_NAMES[promptId]);
      Serial.println(")");
      ok = false;
      break;
    }

    vTaskDelay(pdMS_TO_TICKS(2));
  }

  if (streamStarted) {
    if (blockPos > 0 && !audioStopRequested) {
      writeI2SAudio(stereoBuf, blockPos);
    }
    if (audioStopRequested || (!ok && lastOutSample != 0)) {
      writeFadeOutRamp(stereoBuf, lastOutSample);
    }
    writeSilenceBlocks(stereoBuf, AUDIO_SILENCE_BLOCKS);
    audioPlaying = false;
    audioActiveClip = -1;
    if (mutexHeld && audioMutex != nullptr) {
      xSemaphoreGive(audioMutex);
    }
  }

  http.end();

  if (ok || audioStopRequested) {
    audioHttpsSuccess++;
    return STREAM_AUDIO_OK;
  }

  audioHttpsFailures++;
  if (streamStarted) {
    Serial.println("[AUDIO-HTTP] Akis yarida kesildi; cift okunmamasi icin yerel yedek tekrar calinmadi.");
    return STREAM_AUDIO_PARTIAL;
  }
  return STREAM_AUDIO_FAILED;
}

// Donanim testi: 1000 Hz bip. Wi-Fi/sunucudan bagimsizdir.
void playBeepNow(uint16_t freqHz, uint16_t durationMs) {
  if (!audioReady) return;
  if (freqHz < 200 || freqHz > 4000) freqHz = 1000;
  if (durationMs < 80 || durationMs > 2500) durationMs = 600;

  static int16_t buf[AUDIO_BLOCK_SAMPLES * 2];
  const uint32_t totalSamples = ((uint32_t)AUDIO_SAMPLE_RATE * durationMs) / 1000;
  const uint32_t calcHalf = AUDIO_SAMPLE_RATE / ((uint32_t)freqHz * 2U);
  const uint32_t halfPeriod = (calcHalf > 1U) ? calcHalf : 1U;
  const uint8_t vol = audioVolumePercent;

  if (audioMutex != nullptr) xSemaphoreTake(audioMutex, portMAX_DELAY);
  audioPlaying = true;
  writeSilenceBlocks(buf, AUDIO_PREROLL_BLOCKS);

  uint32_t pos = 0;
  while (pos < totalSamples) {
    const uint32_t rem = totalSamples - pos;
    const size_t n = (rem < AUDIO_BLOCK_SAMPLES) ? (size_t)rem : AUDIO_BLOCK_SAMPLES;
    for (size_t i = 0; i < n; ++i) {
      const uint32_t sIdx = pos + i;
      int32_t raw = ((sIdx / halfPeriod) % 2) ? 16000 : -16000;
      if (sIdx < AUDIO_FADE_SAMPLES) {
        raw = (raw * (int32_t)sIdx) / (int32_t)AUDIO_FADE_SAMPLES;
      } else if (totalSamples - sIdx <= AUDIO_FADE_SAMPLES) {
        const int32_t tail = (int32_t)(totalSamples - sIdx);
        raw = (raw * tail) / (int32_t)AUDIO_FADE_SAMPLES;
      }
      const int16_t out = applyVolumeAndClamp(raw, vol);
      buf[i * 2] = out;
      buf[i * 2 + 1] = out;
    }
    if (!writeI2SAudio(buf, n)) {
      break;
    }
    pos += n;
  }

  writeSilenceBlocks(buf, AUDIO_SILENCE_BLOCKS);
  audioPlaying = false;
  if (audioMutex != nullptr) xSemaphoreGive(audioMutex);
}

void queueBeep(uint16_t freqHz, uint16_t durationMs) {
  if (!audioReady || audioCmdQueue == nullptr) return;
  AudioQueueCmd cmd = { AUDIO_CMD_BEEP, 0, freqHz, durationMs };
  xQueueSend(audioCmdQueue, &cmd, 0);
}

void queueAudio(AudioPromptId promptId) {
  if (!audioReady || audioCmdQueue == nullptr || promptId >= PROMPT_COUNT) return;
  const unsigned long now = millis();
  // Ayni anons aktifken veya cok kisa sure icinde tekrar gelirse cift calmamasi icin yoksay.
  if ((audioActiveClip == (int8_t)promptId && audioPlaying) ||
      (audioLastQueuedClip == (int8_t)promptId && (now - audioLastQueuedAtMs) < AUDIO_DEDUPE_WINDOW_MS)) {
    Serial.print("[AUDIO] Yinelenen istek yoksayildi: ");
    Serial.println(PROMPT_NAMES[promptId]);
    return;
  }
  audioLastQueuedClip = (int8_t)promptId;
  audioLastQueuedAtMs = now;
  audioRequestClip = PROMPT_NAMES[promptId];
  audioRequestSeq++;
  AudioQueueCmd cmd = { AUDIO_CMD_CLIP, (uint8_t)promptId, 0, 0 };
  if (xQueueSend(audioCmdQueue, &cmd, 0) != pdTRUE) {
    // Kuyruk doluysa yeni olay eskiyi beklemesin
    AudioQueueCmd dropped;
    xQueueReceive(audioCmdQueue, &dropped, 0);
    xQueueSend(audioCmdQueue, &cmd, 0);
  }
}

void queueFallbackAudio(AudioPromptId promptId) {
  if (!audioReady || audioCmdQueue == nullptr || promptId >= PROMPT_COUNT) return;
  AudioQueueCmd cmd = { AUDIO_CMD_FALLBACK_ONLY, (uint8_t)promptId, 0, 0 };
  xQueueSend(audioCmdQueue, &cmd, 0);
}

void audioPlaybackTask(void* parameter) {
  (void)parameter;
  AudioQueueCmd cmd;
  for (;;) {
    if (audioCmdQueue != nullptr && xQueueReceive(audioCmdQueue, &cmd, portMAX_DELAY) == pdTRUE) {
      if (cmd.type == AUDIO_CMD_BEEP) {
        playBeepNow(cmd.freqHz, cmd.durationMs);
      } else if (cmd.type == AUDIO_CMD_FALLBACK_ONLY) {
        playFallbackPrompt((AudioPromptId)cmd.promptId);
      } else {
        const AudioPromptId pid = (AudioPromptId)cmd.promptId;
        if (streamPromptFromServer(pid) == STREAM_AUDIO_FAILED) {
          playFallbackPrompt(pid);
        }
      }
    }
  }
}

void setupAudio() {
  Serial.println("[AUDIO] MAX98357A I2S baslatiliyor...");
  Serial.print("[AUDIO] Surucu modu: ");
  Serial.println(i2sBackendName());

#if YESIL_I2S_BACKEND_IDF_STD
  i2s_chan_config_t chanCfg = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_AUTO, I2S_ROLE_MASTER);
  chanCfg.dma_desc_num = AUDIO_DMA_BUF_COUNT;
  chanCfg.dma_frame_num = AUDIO_DMA_BUF_LEN;
  chanCfg.auto_clear = true;

  if (i2s_new_channel(&chanCfg, &audioTxHandle, nullptr) == ESP_OK) {
    i2s_std_config_t stdCfg = {};
    stdCfg.clk_cfg = I2S_STD_CLK_DEFAULT_CONFIG(AUDIO_SAMPLE_RATE);
    stdCfg.slot_cfg = I2S_STD_PHILIPS_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_STEREO);
    stdCfg.slot_cfg.slot_mask = I2S_STD_SLOT_BOTH;
    stdCfg.gpio_cfg.mclk = I2S_GPIO_UNUSED;
    stdCfg.gpio_cfg.bclk = (gpio_num_t)I2S_BCLK_PIN;
    stdCfg.gpio_cfg.ws = (gpio_num_t)I2S_LRC_PIN;
    stdCfg.gpio_cfg.dout = (gpio_num_t)I2S_DOUT_PIN;
    stdCfg.gpio_cfg.din = I2S_GPIO_UNUSED;
    stdCfg.gpio_cfg.invert_flags.mclk_inv = false;
    stdCfg.gpio_cfg.invert_flags.bclk_inv = false;
    stdCfg.gpio_cfg.invert_flags.ws_inv = false;

    if (i2s_channel_init_std_mode(audioTxHandle, &stdCfg) == ESP_OK &&
        i2s_channel_enable(audioTxHandle) == ESP_OK) {
      audioReady = true;
    } else {
      i2s_del_channel(audioTxHandle);
      audioTxHandle = nullptr;
      audioReady = false;
    }
  } else {
    audioReady = false;
  }
#elif YESIL_I2S_BACKEND_ESP_I2S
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
    pins.mck_io_num = I2S_PIN_NO_CHANGE;
  #endif
  pins.bck_io_num = I2S_BCLK_PIN;
  pins.ws_io_num = I2S_LRC_PIN;
  pins.data_out_num = I2S_DOUT_PIN;
  pins.data_in_num = I2S_PIN_NO_CHANGE;

  if (i2s_driver_install(I2S_NUM_0, &config, 0, nullptr) == ESP_OK) {
    audioReady = (i2s_set_pin(I2S_NUM_0, &pins) == ESP_OK);
    if (audioReady) {
      i2s_zero_dma_buffer(I2S_NUM_0);
    }
  } else {
    audioReady = false;
  }
#endif

  if (!audioReady) {
    Serial.println("[AUDIO] I2S baslatilamadi.");
    return;
  }

  audioMutex = xSemaphoreCreateMutex();
  audioCmdQueue = xQueueCreate(AUDIO_QUEUE_LEN, sizeof(AudioQueueCmd));
  if (audioMutex == nullptr || audioCmdQueue == nullptr) {
    audioReady = false;
    Serial.println("[AUDIO] Ses senkronizasyon nesneleri olusturulamadi.");
    return;
  }

  const BaseType_t taskResult = xTaskCreatePinnedToCore(
    audioPlaybackTask,
    "audioPlayback",
    AUDIO_TASK_STACK,
    nullptr,
    3,
    &audioTaskHandle,
    1
  );
  if (taskResult != pdPASS) {
    audioReady = false;
    vQueueDelete(audioCmdQueue);
    audioCmdQueue = nullptr;
    vSemaphoreDelete(audioMutex);
    audioMutex = nullptr;
    Serial.println("[AUDIO] Ses gorevi baslatilamadi.");
    return;
  }

  Serial.print("[AUDIO] MAX98357A hazir. BCLK=25, LRC=26, DIN=16, 16kHz, vol=%");
  Serial.println(audioVolumePercent);
  Serial.println("[AUDIO] Mod: HTTPS PCM akisi + audio_prompts.h yerel yedek.");
}

// ============================================================
// 6B) IR, RFID VE WIFI YARDIMCILARI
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
    case WL_CONNECTED: return "CONNECTED";
    case WL_NO_SSID_AVAIL: return "SSID_NOT_FOUND";
    case WL_CONNECT_FAILED: return "CONNECT_FAILED";
    case WL_CONNECTION_LOST: return "CONNECTION_LOST";
    case WL_DISCONNECTED: return "DISCONNECTED";
    case WL_IDLE_STATUS: return "IDLE";
    default: return "UNKNOWN";
  }
}

void printWifiDetails() {
  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("[WIFI] BAGLANTI BASARILI");
    Serial.print("[WIFI] SSID: ");
    Serial.println(WiFi.SSID());
    Serial.print("[WIFI] IP ADRESI: ");
    Serial.println(WiFi.localIP());
    Serial.print("[WIFI] RSSI: ");
    Serial.print(WiFi.RSSI());
    Serial.println(" dBm");
    Serial.print("[WIFI] WEB STATUS: http://");
    Serial.print(WiFi.localIP());
    Serial.println("/status");
    Serial.print("[WIFI] DIAGNOSTICS: http://");
    Serial.print(WiFi.localIP());
    Serial.println("/diagnostics");
  } else {
    Serial.print("[WIFI] BAGLANTI YOK. Durum: ");
    Serial.println(wifiStatusText());
  }
}

void connectWiFiAtStartup() {
  Serial.println();
  Serial.println("[WIFI] Ag baglantisi baslatiliyor...");
  Serial.print("[WIFI] Baglanilacak SSID: ");
  Serial.println(WIFI_SSID);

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
    syncNtpClockOnce();
    showLcd("WIFI BAGLANDI", WiFi.localIP().toString());
  } else {
    wifiWasConnected = false;
    Serial.println("[WIFI] 20 saniyede baglanti kurulamadi.");
    printWifiDetails();
    showLcd("WIFI HATASI", "Tekrar denenecek");
  }
  lastWifiRetryMs = millis();
}

void maintainWiFi() {
  const bool connected = (WiFi.status() == WL_CONNECTED);

  if (connected && !wifiWasConnected) {
    wifiWasConnected = true;
    Serial.println("[WIFI] Yeniden baglandi.");
    printWifiDetails();
    syncNtpClockOnce();
    showLcd("WIFI BAGLANDI", WiFi.localIP().toString());
    queueAudio(PROMPT_READY);
  }

  if (!connected && wifiWasConnected) {
    wifiWasConnected = false;
    Serial.println("[WIFI] Baglanti kesildi.");
    queueFallbackAudio(PROMPT_WIFI);
  }

  if (!connected && millis() - lastWifiRetryMs >= WIFI_RETRY_INTERVAL_MS) {
    lastWifiRetryMs = millis();
    Serial.println("[WIFI] Yeniden baglanma deneniyor...");
    WiFi.disconnect(false);
    WiFi.begin(WIFI_SSID, WIFI_PASS);
  }
}

void printBootDiagnostics() {
  Serial.println();
  Serial.println("========== DONANIM TESTI ==========");
  Serial.print("[SERVO] PET GPIO13: ");
  Serial.println(petAttached ? "PWM BAGLI" : "PWM BAGLANAMADI");
  Serial.print("[SERVO] CAM GPIO17: ");
  Serial.println(glassAttached ? "PWM BAGLI" : "PWM BAGLANAMADI");
  Serial.print("[SERVO] METAL GPIO4: ");
  Serial.println(metalAttached ? "PWM BAGLI" : "PWM BAGLANAMADI");
  Serial.print("[RFID] VersionReg: 0x");
  Serial.println(rfidVersion, HEX);
  Serial.print("[RFID] Durum: ");
  Serial.println(rfidReady ? "OK" : "KONTROL GEREKLI");
  Serial.print("[LCD] I2C 0x27: ");
  Serial.println(lcdReady ? "OK" : "YANIT YOK");
  Serial.print("[IR] GPIO14 raw: ");
  Serial.println(digitalRead(IR_SENSOR_PIN));
  Serial.print("[AUDIO] MAX98357A I2S: ");
  Serial.println(audioReady ? "HAZIR" : "BAGLANAMADI");
  Serial.print("[AUDIO] Sunucu yapilandirildi: ");
  Serial.println(isServerConfigured() ? "EVET (HTTPS + X-Device-Key)" : "HAYIR (yalnizca yerel yedek)");
  Serial.println("[AUDIO] Seri komutlar: b=bip, s=ready(HTTPS+yedek), f=ready(yedek), a=ozet");
  Serial.println("===================================");
}

// ============================================================
// 7) HTTP ENDPOINTLERI
// ============================================================
void handleStatus() {
  sendCorsHeaders();
  sampleIrSensor(false);

  const bool wifiConn = (WiFi.status() == WL_CONNECTED);
  const unsigned long waitingElapsed =
    (currentState == "waiting" && scanCreatedMs > 0) ? (millis() - scanCreatedMs) : 0;

  String json = "{";
  json += "\"device\":\"yesil-puan-wemos-r32\",";
  json += "\"firmwareVersion\":\"v4.0.0-https-pcm-fallback\",";
  json += "\"audioReady\":" + String(audioReady ? "true" : "false") + ",";
  json += "\"audioPlaying\":" + String(audioPlaying ? "true" : "false") + ",";
  json += "\"audioVolume\":" + String(audioVolumePercent) + ",";
  json += "\"audioRequestClip\":\"" + jsonEscape(audioRequestClip) + "\",";
  json += "\"audioRequestSeq\":" + String(audioRequestSeq) + ",";
  json += "\"wifiConnected\":" + String(wifiConn ? "true" : "false") + ",";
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
  json += "\"lastPwmCommand\":\"" + jsonEscape(lastPwmCommand) + "\",";
  json += "\"lastError\":\"" + jsonEscape(lastErrorMsg) + "\",";
  json += "\"ip\":\"" + WiFi.localIP().toString() + "\",";
  json += "\"rssi\":" + String(wifiConn ? WiFi.RSSI() : 0) + ",";
  json += "\"uptimeMs\":" + String(millis());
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
  json += "\"wifi\":{\"ok\":" + String(wifiOk ? "true" : "false")
       + ",\"connected\":" + String(wifiOk ? "true" : "false")
       + ",\"ip\":\"" + WiFi.localIP().toString()
       + "\",\"rssi\":" + String(wifiOk ? WiFi.RSSI() : 0)
       + ",\"detail\":\"" + String(wifiOk ? "Wi-Fi bagli" : "Wi-Fi baglantisi yok") + "\"},";

  json += "\"rfid\":{\"ok\":" + String(rfidReady ? "true" : "false")
       + ",\"version\":\"0x" + String(rfidVersion, HEX)
       + "\",\"versionReg\":\"0x" + String(rfidVersion, HEX)
       + "\",\"detail\":\"" + String(rfidReady ? "MFRC522 SPI hazir" : "MFRC522 SPI yanit vermiyor (VersionReg=0x00/FF)") + "\"},";

  json += "\"lcd\":{\"ok\":" + String(lcdReady ? "true" : "false")
       + ",\"i2cAck\":" + String(lcdReady ? "true" : "false")
       + ",\"address\":\"0x27\",\"detail\":\"" + String(lcdReady ? "16x2 I2C LCD hazir" : "0x27 adresinde LCD bulunamadi") + "\"},";

  json += "\"ir\":{\"gpio\":14,\"raw\":" + String(lastIrRaw)
       + ",\"blocked\":" + String(irBlocked ? "true" : "false")
       + ",\"note\":\"Tek ortak sensor; 3 hazne bagimsiz olculmez\"},";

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
       + ",\"detail\":\"" + String(allServosOk ? "3 servo PWM kanali hazir; fiziksel hareket gozle kontrol edilmeli" : "Bir veya daha fazla servo PWM baglantisi yok") + "\"},";

  json += "\"servos\":{";
  json += "\"pet\":{\"gpio\":13,\"pwmAttached\":" + String(pOk ? "true" : "false") + ",\"verified\":false},";
  json += "\"glass\":{\"gpio\":17,\"pwmAttached\":" + String(gOk ? "true" : "false") + ",\"verified\":false},";
  json += "\"metal\":{\"gpio\":4,\"pwmAttached\":" + String(mOk ? "true" : "false") + ",\"verified\":false}";
  json += "},";

  json += "\"audio\":{\"ok\":" + String(audioReady ? "true" : "false")
       + ",\"module\":\"MAX98357A\""
       + ",\"mode\":\"https_pcm_with_progmem_fallback\""
       + ",\"serverConfigured\":" + String(isServerConfigured() ? "true" : "false")
       + ",\"sampleRate\":" + String(AUDIO_SAMPLE_RATE)
       + ",\"volume\":" + String(audioVolumePercent)
       + ",\"playing\":" + String(audioPlaying ? "true" : "false")
       + ",\"bclkGpio\":25,\"lrcGpio\":26,\"dinGpio\":16"
       + ",\"i2sApi\":\"" + String(i2sBackendName()) + "\""
       + ",\"httpsSuccess\":" + String(audioHttpsSuccess)
       + ",\"httpsFailures\":" + String(audioHttpsFailures)
       + ",\"fallbackPlays\":" + String(audioFallbackPlays)
       + ",\"lastHttpStatus\":" + String((long)audioLastHttpStatus)
       + ",\"lastClip\":\"" + jsonEscape(audioLastClipPlayed) + "\""
       + ",\"lastSource\":\"" + jsonEscape(audioLastSource) + "\""
       + ",\"writeErrors\":" + String(audioWriteErrors)
       + ",\"partialWrites\":" + String(audioPartialWrites) + "},";

  json += "\"leds\":{\"ok\":false,\"verified\":false,\"greenGpio\":26,\"redGpio\":16,\"detail\":\"GPIO26 ve GPIO16 MAX98357A ses cikisina ayrildi.\"},";
  json += "\"buzzer\":{\"ok\":false,\"verified\":false,\"gpio\":25,\"detail\":\"GPIO25 MAX98357A BCLK cikisina ayrildi.\"},";
  json += "\"lastPwmCommand\":\"" + jsonEscape(lastPwmCommand) + "\",";
  json += "\"lastError\":\"" + jsonEscape(lastErrorMsg) + "\"";
  json += "}";

  server.send(200, "application/json", json);
}

void handleAudioConfig() {
  sendCorsHeaders();
  if (server.hasArg("volume")) {
    const int v = server.arg("volume").toInt();
    if (v < 0 || v > 100) {
      server.send(400, "application/json", "{\"ok\":false,\"error\":\"volume 0-100 araliginda olmalidir\"}");
      return;
    }
    audioVolumePercent = (uint8_t)v;
  }
  String resp = "{\"ok\":true,\"volume\":" + String(audioVolumePercent)
              + ",\"audioReady\":" + String(audioReady ? "true" : "false") + "}";
  server.send(200, "application/json", resp);
}

void handleAudioStop() {
  sendCorsHeaders();
  audioStopRequested = true;
  if (audioCmdQueue != nullptr) {
    xQueueReset(audioCmdQueue);
  }
  server.send(200, "application/json", "{\"ok\":true,\"stopped\":true}");
}

void handleAudioBeep() {
  sendCorsHeaders();
  if (!audioReady) {
    server.send(503, "application/json", "{\"ok\":false,\"error\":\"AUDIO_NOT_READY\"}");
    return;
  }
  const uint16_t freq = server.hasArg("freq") ? (uint16_t)constrain(server.arg("freq").toInt(), 200, 4000) : 1000;
  const uint16_t ms = server.hasArg("ms") ? (uint16_t)constrain(server.arg("ms").toInt(), 80, 2500) : 700;
  queueBeep(freq, ms);
  server.send(200, "application/json", "{\"ok\":true,\"queued\":true,\"freq\":" + String(freq) + ",\"ms\":" + String(ms) + "}");
}

// GET /audio-test?clip=ready (veya beep)
// Kart sesi dogrudan HTTPS /api/device/audio/<clip> adresinden indirir; hata olursa yedek sesi calar.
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

  if (clip == "beep") {
    queueBeep(1000, 700);
    server.send(200, "application/json", "{\"ok\":true,\"queued\":true,\"clip\":\"beep\",\"mode\":\"local_beep\"}");
    return;
  }

  int matched = -1;
  for (int i = 0; i < PROMPT_COUNT; ++i) {
    if (clip == PROMPT_NAMES[i]) {
      matched = i;
      break;
    }
  }
  if (matched < 0) {
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"UNKNOWN_CLIP\"}");
    return;
  }

  queueAudio((AudioPromptId)matched);
  server.send(200, "application/json",
    "{\"ok\":true,\"queued\":true,\"mode\":\"https_pcm_with_fallback\",\"clip\":\"" + jsonEscape(clip) + "\"}");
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
    currentState = "box_full";
    activeScanId = "";
    activeUid = "";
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

  closeAllServos();
  writeTargetServoAngle(material, openAngle);

  lastPwmCommand = "AUTHORIZE " + material + " GPIO" + String(selectedGpio) + " -> " + String(openAngle) + " deg @50Hz";
  lastErrorMsg = "";
  rejectLcdActive = false;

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

  if (currentState != "waiting" || (scan.length() > 0 && scan != activeScanId)) {
    server.send(200, "application/json", "{\"ok\":true,\"rejected\":false,\"ignored\":true}");
    return;
  }

  closeAllServos();
  activeServoMaterial = "";
  activeServoGpio = 0;
  servoMoveIsTest = false;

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
  activeScanId = "";
  activeUid = "";

  sampleIrSensor(false);
  currentState = irBlocked ? "box_full" : "ready";
  rejectLcdActive = true;
  rejectLcdUntilMs = millis() + REJECT_LCD_HOLD_MS;

  server.send(200, "application/json", "{\"ok\":true,\"rejected\":true}");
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

  if (currentState != "ready") {
    const String errMsg = (currentState == "box_full")
      ? "IR sensoru engel algiliyor (kutu dolu); servo testi kilitli."
      : "Baska bir tarama veya servo testi devam ediyor (" + currentState + ").";
    const int code = (currentState == "box_full") ? 423 : 409;
    server.send(code, "application/json", "{\"ok\":false,\"reason\":\"busy_or_blocked\",\"state\":\"" + currentState + "\",\"error\":\"" + jsonEscape(errMsg) + "\"}");
    return;
  }

  sampleIrSensor(false);
  if (irBlocked) {
    lastErrorMsg = "IR engel nedeniyle servo testi engellendi";
    showLcd("KUTU DOLU", "LUTFEN BOSALTIN");
    queueAudio(PROMPT_FULL);
    currentState = "box_full";
    server.send(423, "application/json", "{\"ok\":false,\"reason\":\"object_detected\",\"error\":\"IR sensoru engel algiladi; servo testi baslatilmadi\"}");
    return;
  }

  if (!isServoAttachedForMaterial(material)) {
    lastErrorMsg = "Servo test basarisiz: " + material + " GPIO" + String(expectedGpio) + " PWM bagli degil";
    server.send(503, "application/json", "{\"ok\":false,\"reason\":\"servo_not_attached\",\"material\":\"" + material + "\",\"servoGpio\":" + String(expectedGpio) + ",\"error\":\"Servo PWM kanali bagli degil\"}");
    return;
  }

  const int testClosed = server.hasArg("closedAngle") ? clampAngle(server.arg("closedAngle").toInt()) : clampAngle(closedAngle);
  int testAngle = server.hasArg("openAngle") ? clampAngle(server.arg("openAngle").toInt()) : clampAngle(openAngle);
  if (testAngle == testClosed) {
    testAngle = (testClosed <= 90) ? 90 : 0;
  }
  unsigned long testDuration = 1200;
  if (server.hasArg("durationMs")) {
    const int dm = server.arg("durationMs").toInt();
    if (dm >= 500 && dm <= 4000) testDuration = (unsigned long)dm;
  }

  closedAngle = testClosed;
  closeAllServos();
  writeTargetServoAngle(material, testAngle);

  lastPwmCommand = "TEST " + material + " GPIO" + String(expectedGpio) + " -> " + String(testAngle) + " deg @50Hz";
  lastErrorMsg = "";
  rejectLcdActive = false;

  activeServoMaterial = material;
  activeServoGpio = expectedGpio;
  servoActionStartMs = millis();
  servoActionDurationMs = testDuration;
  servoMoveIsTest = true;
  currentState = "testing";

  showLcd("SERVO TESTI", labelForMaterial(material) + " GPIO" + String(expectedGpio));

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
// 8) SETUP
// ============================================================
void setup() {
  Serial.begin(115200);
  delay(1500);

  Serial.println();
  Serial.println("====================================");
  Serial.println("          YESIL PUAN V2");
  Serial.println("  WEMOS D1 R32 + HTTPS PCM + YEDEK");
  Serial.println("====================================");
  Serial.flush();

  pinMode(IR_SENSOR_PIN, INPUT_PULLUP);
  setupAudio();
  queueBeep(1000, 600);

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
    Serial.println("[LCD] 0x27 yanit vermedi.");
  }

  // SPI + MFRC522 RFID
  SPI.begin(RFID_SCK_PIN, RFID_MISO_PIN, RFID_MOSI_PIN, RFID_SS_PIN);
  mfrc522.PCD_Init();
  delay(50);
  rfidVersion = mfrc522.PCD_ReadRegister(MFRC522::VersionReg);
  rfidReady = (rfidVersion != 0x00 && rfidVersion != 0xFF);
  Serial.print("[RFID] VersionReg: 0x");
  Serial.println(rfidVersion, HEX);

  // Servo PWM
  ESP32PWM::allocateTimer(0);
  ESP32PWM::allocateTimer(1);
  ESP32PWM::allocateTimer(2);
  attachAllServos();

  // Wi-Fi
  connectWiFiAtStartup();

  // HTTP rotalari (TCP/Python /audio-upload kaldirildi; ses dogrudan HTTPS'ten cekilir)
  server.on("/status", HTTP_GET, handleStatus);
  server.on("/status", HTTP_OPTIONS, handleOptions);
  server.on("/diagnostics", HTTP_GET, handleDiagnostics);
  server.on("/diagnostics", HTTP_OPTIONS, handleOptions);
  server.on("/audio-test", HTTP_GET, handleAudioTest);
  server.on("/audio-test", HTTP_OPTIONS, handleOptions);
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
    queueFallbackAudio(PROMPT_WIFI);
  }

  printBootDiagnostics();
  Serial.println("[BOOT] Kurulum tamamlandi. Sistem RFID kart bekliyor.");
}

// ============================================================
// 9) LOOP (Bloklamasiz)
// ============================================================
void loop() {
  const unsigned long now = millis();

  server.handleClient();
  maintainWiFi();

  if (Serial.available()) {
    const int c = Serial.read();
    if (c == 'b') {
      queueBeep(1000, 700);
    } else if (c == 's') {
      queueAudio(PROMPT_READY);
    } else if (c == 'f') {
      queueFallbackAudio(PROMPT_READY);
    } else if (c == 'a') {
      Serial.print("[AUDIO-DIAG] ready=");
      Serial.print(audioReady ? "1" : "0");
      Serial.print(" playing=");
      Serial.print(audioPlaying ? "1" : "0");
      Serial.print(" vol=");
      Serial.print(audioVolumePercent);
      Serial.print("% httpsOk=");
      Serial.print(audioHttpsSuccess);
      Serial.print(" httpsFail=");
      Serial.print(audioHttpsFailures);
      Serial.print(" fallback=");
      Serial.print(audioFallbackPlays);
      Serial.print(" lastHttp=");
      Serial.print((long)audioLastHttpStatus);
      Serial.print(" wrErr=");
      Serial.print(audioWriteErrors);
      Serial.print(" backend=");
      Serial.println(i2sBackendName());
    }
  }

  if (now - lastIrCheckMs >= IR_CHECK_INTERVAL_MS) {
    lastIrCheckMs = now;
    sampleIrSensor(true);

    if (currentState == "ready" && irBlocked) {
      currentState = "box_full";
      rejectLcdActive = false;
      showLcd("KUTU DOLU", "LUTFEN BOSALTIN");
      queueAudio(PROMPT_FULL);
    } else if (currentState == "box_full" && !irBlocked) {
      applyReadyOrFullState();
    }
  }

  if (rejectLcdActive && (long)(now - rejectLcdUntilMs) >= 0) {
    rejectLcdActive = false;
    if (currentState == "ready" || currentState == "box_full") {
      applyReadyOrFullState();
    }
  }

  if ((currentState == "open" || currentState == "testing") &&
      (millis() - servoActionStartMs >= servoActionDurationMs)) {
    closeAllServos();
    closingStartMs = millis();
    currentState = "closing";
  }

  if (currentState == "closing" && (millis() - closingStartMs >= SERVO_SETTLE_MS)) {
    activeScanId = "";
    activeUid = "";
    applyReadyOrFullState();
  }

  if (currentState == "waiting" && (now - scanCreatedMs > SCAN_TIMEOUT_MS)) {
    activeScanId = "";
    activeUid = "";
    lastErrorMsg = "Tarama zaman asimi (45 sn)";
    applyReadyOrFullState();
  }

  if (currentState == "ready" && rfidReady &&
      mfrc522.PICC_IsNewCardPresent() && mfrc522.PICC_ReadCardSerial()) {
    activeUid = readRfidUidHex();
    const unsigned int prefixLen = min((unsigned int)4, activeUid.length());
    activeScanId = "scan-" + String(now) + "-" + activeUid.substring(0, prefixLen);
    scanCreatedMs = now;
    currentState = "waiting";
    lastErrorMsg = "";
    rejectLcdActive = false;

    Serial.print("[RFID] UID: ");
    Serial.println(activeUid);
    Serial.print("[RFID] Scan ID: ");
    Serial.println(activeScanId);

    showLcd("KART OKUNDU", "KAMERA BEKLENIYOR");
    queueAudio(PROMPT_CARD);

    mfrc522.PICC_HaltA();
    mfrc522.PCD_StopCrypto1();
  }

  if (now - lastSerialStatusMs >= SERIAL_STATUS_INTERVAL_MS) {
    lastSerialStatusMs = now;
    Serial.print("[DURUM] Sistem=");
    Serial.print(currentState);
    Serial.print(" | WiFi=");
    Serial.print(WiFi.status() == WL_CONNECTED ? "BAGLI" : "BAGLI_DEGIL");
    Serial.print(" | IP=");
    Serial.print(WiFi.localIP());
    Serial.print(" | IR=");
    Serial.print(lastIrRaw);
    Serial.print(" | Audio=");
    Serial.print(audioReady ? "OK" : "ERR");
    Serial.print(" | LastHTTP=");
    Serial.print((long)audioLastHttpStatus);
    Serial.print(" | Vol=%");
    Serial.println(audioVolumePercent);
  }
}

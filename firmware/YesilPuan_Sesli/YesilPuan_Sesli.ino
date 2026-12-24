/**
 * YESIL PUAN V2 - Wemos D1 R32 (ESP32) MAX98357A Canli PCM Sesli Firmware
 * RFID + LCD + IR + 3 Servo + MAX98357A I2S (Uygulamadan PCM Akisi) + Wi-Fi + HTTP API
 *
 * SURUM: v3.0.0-pcm-stream (audio_prompts.h gerektirmez - "Sketch too big" hatasi yok!)
 *
 * KESIN PIN ESLEMESI:
 * - RFID SS/SDA          : GPIO 5   (IO5)
 * - RFID SCK             : GPIO 18  (IO18)
 * - RFID MISO            : GPIO 19  (IO19)
 * - RFID MOSI            : GPIO 23  (IO23)
 * - RFID RST             : GPIO 27  (IO27)
 * - LCD 16x2 I2C SDA     : GPIO 21  (SDA, adres 0x27)
 * - LCD 16x2 I2C SCL     : GPIO 22  (SCL)
 * - IR Engel OUT         : GPIO 14  (IO14 - tek ortak sensor)
 * - MAX98357A I2S BCLK   : GPIO 25  (eski buzzer pini)
 * - MAX98357A I2S LRC    : GPIO 26  (eski yesil LED pini)
 * - MAX98357A I2S DIN    : GPIO 16  (eski kirmizi LED pini)
 * - PET Servo            : GPIO 13  (IO13)
 * - CAM Servo            : GPIO 17  (IO17)
 * - METAL Servo          : GPIO 4   (A1)
 *
 * ONEMLI NOTLAR:
 * - Bu surumde audio_prompts.h DOSYASI DAHIL EDILMEZ (sketch boyutu kucuktur,
 *   varsayilan bolum semasi ile rahatca derlenir).
 * - 10 anons sesi (ready, card, pet, glass, metal, reject, full, wifi,
 *   card_invalid, camera_error) web uygulamasinda tutulur; zamani geldiginde
 *   16 kHz mono signed 16-bit LE PCM olarak POST /audio-upload uzerinden
 *   Wemos'a aktarilir ve 16 KB (8.192 ornek) statik halka tamponla anlik calinir.
 * - GPIO25/26/16 ses cikisina ayrildigi icin eski buzzer ve LED'leri baglamayin.
 * - Servolar icin harici regule 5V (min 2A-3A), MAX98357A icin kararli 5V kullanin.
 * - Tum guc kaynaklarinin GND hatlarini Wemos GND ile ortaklayin.
 * - millis() tabanli durum makinesi ve Core 1 FreeRTOS ses gorevi sayesinde ses
 *   calarken RFID, LCD, Wi-Fi, HTTP ve servo islemleri bloklanmadan devam eder.
 *
 * SERI MONITOR: 115200 baud
 */

#include <Arduino.h>
#include <WiFi.h>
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

#if __has_include(<esp_arduino_version.h>)
  #include <esp_arduino_version.h>
#endif

// Arduino-ESP32 3.x: once native driver/i2s_std.h (en kararli), yoksa ESP_I2S.h.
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

// Anons kimlikleri (uygulama ve eski API ile birebir uyumlu)
enum AudioPromptId : uint8_t {
  PROMPT_READY = 0,
  PROMPT_CARD = 1,
  PROMPT_PET = 2,
  PROMPT_GLASS = 3,
  PROMPT_METAL = 4,
  PROMPT_REJECT = 5,
  PROMPT_FULL = 6,
  PROMPT_WIFI = 7,
  PROMPT_CARD_INVALID = 8,
  PROMPT_CAMERA_ERROR = 9,
  PROMPT_COUNT = 10
};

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
// 1) WIFI AYARLARI - KENDI 2.4 GHz AG BILGILERINIZI GIRIN
// ============================================================
const char* WIFI_SSID = "ALPEREN12";
const char* WIFI_PASS = "ALPEREN1221";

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

// MAX98357A ses cikisi: eski buzzer ve LED pinleri bu is icin ayrildi.
static const uint8_t I2S_BCLK_PIN  = 25;
static const uint8_t I2S_LRC_PIN   = 26;
static const uint8_t I2S_DOUT_PIN  = 16;

// Ses parametreleri (16 kHz mono s16le PCM akisi)
static const uint32_t AUDIO_SAMPLE_RATE        = 16000;
static const size_t   AUDIO_BLOCK_SAMPLES      = 256;    // 16 ms @ 16 kHz
static const size_t   AUDIO_PREROLL_BLOCKS     = 1;      // 16 ms sessizlik (tiklama onleme)
static const size_t   AUDIO_SILENCE_BLOCKS     = 4;      // 64 ms klip sonu DMA temizleme
static const size_t   AUDIO_FADE_SAMPLES       = 128;    // 8 ms fade-in / fade-out @ 16 kHz
static const size_t   AUDIO_DMA_BUF_COUNT      = 10;     // 160 ms toplam DMA tamponu
static const size_t   AUDIO_DMA_BUF_LEN        = 256;
static const uint32_t AUDIO_TASK_STACK         = 6144;
static const uint8_t  AUDIO_CMD_QUEUE_LEN      = 6;
static const size_t   PCM_RING_SAMPLES         = 8192;   // 16 KB (512 ms @ 16 kHz mono s16le)
static const uint32_t PCM_UPLOAD_WAIT_MS       = 1500;
static const uint32_t PCM_STREAM_IDLE_STOP_MS  = 1500;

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
// POST /ir-config?activeLevel=HIGH|LOW ile calisma aninda degistirilebilir.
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
// Durumlar: ready | waiting | open | closing | box_full | testing
String currentState = "ready";
String activeScanId = "";
String activeUid = "";
unsigned long scanCreatedMs = 0;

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
String lastPwmCommand = "Henuz PWM komutu gonderilmedi";
String lastErrorMsg = "";

// Ses sistemi (16 KB statik PCM halka tamponu + FreeRTOS gorevi)
struct AudioBeepCmd {
  uint16_t freqHz;
  uint16_t durationMs;
};

bool audioReady = false;
volatile bool audioPlaying = false;
volatile uint8_t audioVolumePercent = 42; // Baslangic ses seviyesi (%40-45 guvenli aralik)
QueueHandle_t audioBeepQueue = nullptr;
SemaphoreHandle_t audioMutex = nullptr;
TaskHandle_t audioTaskHandle = nullptr;

// PCM halka tamponu (yalnizca sabit RAM; buyuk malloc yok)
portMUX_TYPE pcmMux = portMUX_INITIALIZER_UNLOCKED;
static int16_t pcmRingBuf[PCM_RING_SAMPLES];
static volatile size_t pcmHead = 0;
static volatile size_t pcmTail = 0;
static volatile size_t pcmCount = 0;
static volatile bool pcmStreamActive = false;
static volatile bool pcmStreamEof = false;
static volatile uint32_t pcmStreamGen = 0;
static volatile uint32_t pcmLastChunkMs = 0;
static bool pcmHasCarryByte = false;
static uint8_t pcmCarryByte = 0;
static volatile bool audioUploadAccepted = false;
static volatile size_t audioUploadBytes = 0;
static String audioUploadClip = "";
static String audioUploadError = "";

// Teshis sayaclari
static volatile uint32_t audioWriteErrors = 0;
static volatile uint32_t audioPartialWrites = 0;
static volatile uint32_t audioStreamBytesTotal = 0;
static volatile uint32_t audioStreamDrops = 0;
static volatile uint32_t audioClipsPlayed = 0;
static String lastStreamedClip = "";

// Web uygulamasindan anlik ses isteme (GET /status -> audioRequestClip / audioRequestSeq)
static String audioRequestClip = "";
static uint32_t audioRequestSeq = 0;
// Web panelinin ayni anonsu ikinci kez calmasini onlemek icin (8 sn koruma)
int lastEventPrompt = -1;
unsigned long lastEventPromptMs = 0;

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
// 6A) MAX98357A + CANLI 16 kHz MONO s16le PCM AKISI
// ============================================================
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

void resetPcmRing(bool startActive) {
  portENTER_CRITICAL(&pcmMux);
  pcmHead = 0;
  pcmTail = 0;
  pcmCount = 0;
  pcmStreamActive = startActive;
  pcmStreamEof = false;
  pcmHasCarryByte = false;
  pcmCarryByte = 0;
  pcmLastChunkMs = millis();
  pcmStreamGen++;
  portEXIT_CRITICAL(&pcmMux);
}

void stopAudioStream() {
  portENTER_CRITICAL(&pcmMux);
  pcmStreamActive = false;
  pcmStreamEof = true;
  pcmHead = 0;
  pcmTail = 0;
  pcmCount = 0;
  pcmHasCarryByte = false;
  pcmCarryByte = 0;
  pcmStreamGen++;
  portEXIT_CRITICAL(&pcmMux);
}

bool pushPcmSamplesWithWait(const int16_t* samples, size_t count, uint32_t expectedGen) {
  size_t pushed = 0;
  const unsigned long startWait = millis();

  while (pushed < count) {
    bool aborted = false;
    size_t chunk = 0;

    portENTER_CRITICAL(&pcmMux);
    if (!pcmStreamActive || pcmStreamGen != expectedGen) {
      aborted = true;
    } else {
      const size_t freeSpace = PCM_RING_SAMPLES - pcmCount;
      const size_t remaining = count - pushed;
      chunk = (remaining < freeSpace) ? remaining : freeSpace;
      for (size_t i = 0; i < chunk; ++i) {
        pcmRingBuf[pcmHead] = samples[pushed + i];
        pcmHead = (pcmHead + 1) % PCM_RING_SAMPLES;
      }
      pcmCount += chunk;
      pcmLastChunkMs = millis();
    }
    portEXIT_CRITICAL(&pcmMux);

    if (aborted) return false;

    if (chunk > 0) {
      pushed += chunk;
      continue;
    }

    if (millis() - startWait > PCM_UPLOAD_WAIT_MS) {
      audioStreamDrops += (uint32_t)(count - pushed);
      return false;
    }
    vTaskDelay(pdMS_TO_TICKS(2));
  }
  return true;
}

size_t popPcmSamples(
  int16_t* outSamples,
  size_t maxCount,
  bool& streamActive,
  bool& streamEof,
  bool& isFinalBlock,
  uint32_t& genOut
) {
  size_t popped = 0;
  portENTER_CRITICAL(&pcmMux);
  genOut = pcmStreamGen;
  streamActive = pcmStreamActive;
  streamEof = pcmStreamEof;
  const size_t take = (pcmCount < maxCount) ? pcmCount : maxCount;
  for (size_t i = 0; i < take; ++i) {
    outSamples[i] = pcmRingBuf[pcmTail];
    pcmTail = (pcmTail + 1) % PCM_RING_SAMPLES;
  }
  pcmCount -= take;
  popped = take;
  isFinalBlock = (streamEof && pcmCount == 0);
  if (popped == 0 && streamEof) {
    pcmStreamActive = false;
  }
  portEXIT_CRITICAL(&pcmMux);
  return popped;
}

// Donanim testi: 1000 Hz, yumusak fade-in/out ile bip. Uygulama/Wi-Fi'den bagimsizdir.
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
  if (!audioReady || audioBeepQueue == nullptr) return;
  AudioBeepCmd cmd = { freqHz, durationMs };
  xQueueSend(audioBeepQueue, &cmd, 0);
}

// Halka tampondan gelen PCM akisini I2S'e kesintisiz aktarir (Core 1, oncelik 3).
void audioPlaybackTask(void* parameter) {
  (void)parameter;
  static int16_t monoBuf[AUDIO_BLOCK_SAMPLES];
  static int16_t stereoBuf[AUDIO_BLOCK_SAMPLES * 2];

  bool inStream = false;
  uint32_t activeGen = 0;
  size_t fadeInPos = 0;
  int16_t lastOutSample = 0;

  for (;;) {
    // 1) PCM akisi aktifse oncelikle onu cal
    bool streamActive = false;
    bool streamEof = false;
    bool isFinalBlock = false;
    uint32_t gen = 0;
    const size_t got = popPcmSamples(monoBuf, AUDIO_BLOCK_SAMPLES, streamActive, streamEof, isFinalBlock, gen);

    if (got > 0) {
      if (!inStream) {
        inStream = true;
        activeGen = gen;
        fadeInPos = 0;
        lastOutSample = 0;
        if (audioMutex != nullptr) xSemaphoreTake(audioMutex, portMAX_DELAY);
        audioPlaying = true;
        writeSilenceBlocks(stereoBuf, AUDIO_PREROLL_BLOCKS);
      } else if (activeGen != gen) {
        // Yeni bir akis mevcut akisi devraldi; mutex zaten bu gorevde oldugundan tekrar alinmaz.
        activeGen = gen;
        fadeInPos = 0;
        lastOutSample = 0;
      }

      const uint8_t vol = audioVolumePercent;
      for (size_t i = 0; i < got; ++i) {
        int32_t sample = (int32_t)monoBuf[i];
        if (fadeInPos < AUDIO_FADE_SAMPLES) {
          sample = (sample * (int32_t)fadeInPos) / (int32_t)AUDIO_FADE_SAMPLES;
          fadeInPos++;
        }
        if (isFinalBlock) {
          const size_t tailRem = got - i;
          if (tailRem <= AUDIO_FADE_SAMPLES) {
            sample = (sample * (int32_t)tailRem) / (int32_t)AUDIO_FADE_SAMPLES;
          }
        }
        const int16_t out = applyVolumeAndClamp(sample, vol);
        lastOutSample = out;
        stereoBuf[i * 2] = out;
        stereoBuf[i * 2 + 1] = out;
      }

      if (!writeI2SAudio(stereoBuf, got)) {
        Serial.println("[AUDIO] I2S akis yazma hatasi.");
        stopAudioStream();
      }
      continue;
    }

    // 2) Akis bittiyse yumusak kuyruk ve DMA temizligi
    if (inStream) {
      const bool timedOut = (millis() - pcmLastChunkMs > PCM_STREAM_IDLE_STOP_MS);
      if (streamEof || !streamActive || timedOut) {
        if (lastOutSample != 0) {
          for (size_t i = 0; i < AUDIO_FADE_SAMPLES; ++i) {
            const int16_t ramp = (int16_t)(((int32_t)lastOutSample * (int32_t)(AUDIO_FADE_SAMPLES - i)) / (int32_t)AUDIO_FADE_SAMPLES);
            stereoBuf[i * 2] = ramp;
            stereoBuf[i * 2 + 1] = ramp;
          }
          writeI2SAudio(stereoBuf, AUDIO_FADE_SAMPLES);
        }
        writeSilenceBlocks(stereoBuf, AUDIO_SILENCE_BLOCKS);
        audioClipsPlayed++;
        audioPlaying = false;
        inStream = false;
        lastOutSample = 0;
        if (timedOut) {
          stopAudioStream();
        }
        if (audioMutex != nullptr) xSemaphoreGive(audioMutex);
        continue;
      }
      // Halka tampon gecici bosaldi; bir sonraki ag paketi icin kisa bekle
      vTaskDelay(pdMS_TO_TICKS(2));
      continue;
    }

    // 3) Akis yokken donanim bip testi istegi var mi?
    AudioBeepCmd cmd;
    if (audioBeepQueue != nullptr && xQueueReceive(audioBeepQueue, &cmd, pdMS_TO_TICKS(10)) == pdTRUE) {
      playBeepNow(cmd.freqHz, cmd.durationMs);
    }
  }
}

// Web uygulamasindan bu anonsun PCM verisini gondermesini ister (/status -> audioRequestClip/Seq)
void queueAudio(AudioPromptId promptId) {
  if (promptId >= PROMPT_COUNT) return;
  lastEventPrompt = (int)promptId;
  lastEventPromptMs = millis();
  audioRequestClip = PROMPT_NAMES[promptId];
  audioRequestSeq++;
  Serial.print("[AUDIO] Uygulamadan anons istendi: ");
  Serial.print(audioRequestClip);
  Serial.print(" (seq=");
  Serial.print(audioRequestSeq);
  Serial.println(")");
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
    // Core 2.0.x (IDF 4.4) icinde mck_io_num=0 kalirsa GPIO0 surulur; devre disi birakilir.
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
    Serial.println("[AUDIO] I2S baslatilamadi. ESP32 Arduino core surumunu kontrol edin.");
    return;
  }

  audioMutex = xSemaphoreCreateMutex();
  audioBeepQueue = xQueueCreate(AUDIO_CMD_QUEUE_LEN, sizeof(AudioBeepCmd));
  if (audioMutex == nullptr || audioBeepQueue == nullptr) {
    audioReady = false;
    Serial.println("[AUDIO] Ses senkronizasyon nesneleri olusturulamadi.");
    return;
  }

  // Ses gorevi Core 1, oncelik 3 (Wi-Fi Core 0 kesmelerinden izole)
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
    vQueueDelete(audioBeepQueue);
    audioBeepQueue = nullptr;
    vSemaphoreDelete(audioMutex);
    audioMutex = nullptr;
    Serial.println("[AUDIO] Ses gorevi baslatilamadi.");
    return;
  }

  Serial.print("[AUDIO] MAX98357A hazir. BCLK=25, LRC=26, DIN=16, 16kHz, vol=%");
  Serial.println(audioVolumePercent);
  Serial.println("[AUDIO] Sesler uygulamadan POST /audio-upload (PCM s16le) olarak alinir.");
}

// ============================================================
// 6B) IR, RFID VE DURUM YARDIMCILARI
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
    Serial.print("[WIFI] AUDIO UPLOAD: POST http://");
    Serial.print(WiFi.localIP());
    Serial.println("/audio-upload?clip=ready&rate=16000");
    Serial.print("[WIFI] BEEP TEST: http://");
    Serial.print(WiFi.localIP());
    Serial.println("/audio-beep");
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
    showLcd("WIFI BAGLANDI", WiFi.localIP().toString());
  } else {
    wifiWasConnected = false;
    Serial.println("[WIFI] 20 saniyede baglanti kurulamadi.");
    Serial.println("[WIFI] 2.4 GHz ag, SSID ve sifreyi kontrol edin.");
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
    showLcd("WIFI BAGLANDI", WiFi.localIP().toString());
    queueAudio(PROMPT_READY);
  }

  if (!connected && wifiWasConnected) {
    wifiWasConnected = false;
    Serial.println("[WIFI] Baglanti kesildi.");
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
  Serial.print("[AUDIO] Mod: PCM stream (audio_prompts.h yok) | Backend: ");
  Serial.println(i2sBackendName());
  Serial.println("[AUDIO] Seri komutlar: b = bip testi, s = ready iste, a = ses ozeti");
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
  json += "\"firmwareVersion\":\"v3.0.0-pcm-stream\",";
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
       + ",\"mode\":\"pcm_stream\""
       + ",\"sampleRate\":" + String(AUDIO_SAMPLE_RATE)
       + ",\"format\":\"s16le_mono\""
       + ",\"volume\":" + String(audioVolumePercent)
       + ",\"playing\":" + String(audioPlaying ? "true" : "false")
       + ",\"bclkGpio\":25,\"lrcGpio\":26,\"dinGpio\":16"
       + ",\"i2sApi\":\"" + String(i2sBackendName()) + "\""
       + ",\"ringSamples\":" + String(PCM_RING_SAMPLES)
       + ",\"dmaBufCount\":" + String(AUDIO_DMA_BUF_COUNT)
       + ",\"dmaBufLen\":" + String(AUDIO_DMA_BUF_LEN)
       + ",\"streamBytesTotal\":" + String(audioStreamBytesTotal)
       + ",\"streamDrops\":" + String(audioStreamDrops)
       + ",\"clipsPlayed\":" + String(audioClipsPlayed)
       + ",\"lastStreamedClip\":\"" + jsonEscape(lastStreamedClip) + "\""
       + ",\"writeErrors\":" + String(audioWriteErrors)
       + ",\"partialWrites\":" + String(audioPartialWrites) + "},";

  json += "\"leds\":{\"ok\":false,\"verified\":false,\"greenGpio\":26,\"redGpio\":16,\"detail\":\"GPIO26 ve GPIO16 MAX98357A ses cikisina ayrildi; LED'ler kullanilmiyor.\"},";
  json += "\"buzzer\":{\"ok\":false,\"verified\":false,\"gpio\":25,\"detail\":\"GPIO25 MAX98357A BCLK cikisina ayrildi; buzzer kullanilmiyor.\"},";
  json += "\"ledBuzzer\":{\"greenGpio\":26,\"redGpio\":16,\"buzzerGpio\":25},";
  json += "\"lastPwmCommand\":\"" + jsonEscape(lastPwmCommand) + "\",";
  json += "\"lastError\":\"" + jsonEscape(lastErrorMsg) + "\"";
  json += "}";

  server.send(200, "application/json", json);
}

// Canli PCM yukleme akisi: POST /audio-upload?clip=<id>&rate=16000&vol=42 (multipart form-data)
static uint32_t currentUploadGen = 0;

void handleAudioUploadChunk() {
  HTTPUpload& upload = server.upload();

  if (upload.status == UPLOAD_FILE_START) {
    audioUploadAccepted = false;
    audioUploadBytes = 0;
    audioUploadError = "";
    audioUploadClip = server.arg("clip");
    audioUploadClip.toLowerCase();
    audioUploadClip.trim();
    if (audioUploadClip.length() == 0) audioUploadClip = "stream";

    if (!audioReady) {
      audioUploadError = "AUDIO_NOT_READY";
      return;
    }

    if (server.hasArg("rate")) {
      const uint32_t reqRate = (uint32_t)server.arg("rate").toInt();
      if (reqRate != AUDIO_SAMPLE_RATE) {
        audioUploadError = "UNSUPPORTED_SAMPLE_RATE_EXPECTED_16000";
        return;
      }
    }

    if (server.hasArg("vol")) {
      const int v = server.arg("vol").toInt();
      if (v >= 0 && v <= 100) audioVolumePercent = (uint8_t)v;
    }

    resetPcmRing(true);
    portENTER_CRITICAL(&pcmMux);
    currentUploadGen = pcmStreamGen;
    portEXIT_CRITICAL(&pcmMux);
    audioUploadAccepted = true;
    lastStreamedClip = audioUploadClip;
    Serial.print("[AUDIO] PCM akisi basladi: ");
    Serial.println(audioUploadClip);
    return;
  }

  if (upload.status == UPLOAD_FILE_WRITE) {
    if (!audioUploadAccepted || upload.currentSize == 0) return;

    static int16_t sampleChunk[256];
    size_t sampleCount = 0;
    size_t idx = 0;

    // Onceki paketten kalan tek bayt varsa eslestir (16-bit hizalama koruma)
    if (pcmHasCarryByte) {
      const uint16_t lo = pcmCarryByte;
      const uint16_t hi = upload.buf[0];
      sampleChunk[sampleCount++] = (int16_t)(lo | (hi << 8));
      pcmHasCarryByte = false;
      idx = 1;
    }

    while (idx + 1 < upload.currentSize) {
      const uint16_t lo = upload.buf[idx];
      const uint16_t hi = upload.buf[idx + 1];
      sampleChunk[sampleCount++] = (int16_t)(lo | (hi << 8));
      idx += 2;

      if (sampleCount >= 256) {
        if (!pushPcmSamplesWithWait(sampleChunk, sampleCount, currentUploadGen)) {
          audioUploadError = "RING_BUFFER_TIMEOUT";
          audioUploadAccepted = false;
          return;
        }
        sampleCount = 0;
      }
    }

    if (sampleCount > 0) {
      if (!pushPcmSamplesWithWait(sampleChunk, sampleCount, currentUploadGen)) {
        audioUploadError = "RING_BUFFER_TIMEOUT";
        audioUploadAccepted = false;
        return;
      }
    }

    if (idx < upload.currentSize) {
      pcmCarryByte = upload.buf[idx];
      pcmHasCarryByte = true;
    }

    audioUploadBytes += upload.currentSize;
    audioStreamBytesTotal += (uint32_t)upload.currentSize;
    return;
  }

  if (upload.status == UPLOAD_FILE_END) {
    if (audioUploadAccepted) {
      portENTER_CRITICAL(&pcmMux);
      if (pcmStreamGen == currentUploadGen) {
        pcmStreamEof = true;
      }
      portEXIT_CRITICAL(&pcmMux);
      Serial.print("[AUDIO] PCM akisi tamamlandi: ");
      Serial.print(audioUploadClip);
      Serial.print(" (");
      Serial.print((unsigned long)audioUploadBytes);
      Serial.println(" bayt)");
    }
    return;
  }

  if (upload.status == UPLOAD_FILE_ABORTED) {
    if (audioUploadAccepted) {
      stopAudioStream();
      audioUploadAccepted = false;
      audioUploadError = "UPLOAD_ABORTED";
    }
  }
}

void handleAudioUploadDone() {
  sendCorsHeaders();
  if (!audioReady) {
    server.send(503, "application/json", "{\"ok\":false,\"error\":\"AUDIO_NOT_READY\"}");
    return;
  }
  if (audioUploadError.length() > 0) {
    const int statusCode = (audioUploadError == "UNSUPPORTED_SAMPLE_RATE_EXPECTED_16000") ? 400 : 500;
    server.send(statusCode, "application/json", "{\"ok\":false,\"error\":\"" + jsonEscape(audioUploadError) + "\"}");
    return;
  }
  if (audioUploadBytes < 2) {
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"EMPTY_PCM_UPLOAD\"}");
    return;
  }

  String resp = "{\"ok\":true,\"clip\":\"" + jsonEscape(audioUploadClip)
              + "\",\"bytes\":" + String((unsigned long)audioUploadBytes)
              + ",\"volume\":" + String(audioVolumePercent)
              + ",\"sampleRate\":" + String(AUDIO_SAMPLE_RATE) + "}";
  server.send(200, "application/json", resp);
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
  stopAudioStream();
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

// Eski GET /audio-test?clip=... ile tam uyumlu: beep yerel calar, digerleri uygulamadan PCM ister.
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

  // Firmware bu anonsu son 8 sn icinde kendisi istediyse tekrar etme.
  if (lastEventPrompt >= 0 && clip == PROMPT_NAMES[lastEventPrompt] && millis() - lastEventPromptMs < 8000) {
    server.send(200, "application/json", "{\"ok\":true,\"queued\":false,\"reason\":\"already_requested\"}");
    return;
  }
  const int previousPrompt = lastEventPrompt;
  const unsigned long previousPromptMs = lastEventPromptMs;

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
  lastEventPrompt = previousPrompt;  // elle yapilan testler engellenmesin
  lastEventPromptMs = previousPromptMs;

  server.send(200, "application/json",
    "{\"ok\":true,\"queued\":true,\"mode\":\"stream_from_app\",\"clip\":\"" + jsonEscape(clip)
    + "\",\"audioRequestSeq\":" + String(audioRequestSeq) + "}");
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
    Serial.print("[SERVO] HATA: ");
    Serial.print(labelForMaterial(material));
    Serial.println(" servosu PWM bagli degil. Islem reddedildi.");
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

  Serial.print("[SERVO] ");
  Serial.print(materialLabel);
  Serial.print(" servo GPIO");
  Serial.print(selectedGpio);
  Serial.print(" aciliyor. Aci: ");
  Serial.println(openAngle);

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

  // Eski / gecersiz tarama icin gelen red istegi sistemi bozmasin.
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
  Serial.println("   WEMOS D1 R32 + MAX98357A PCM");
  Serial.println("====================================");
  Serial.flush();

  pinMode(IR_SENSOR_PIN, INPUT_PULLUP);
  setupAudio();
  queueBeep(1000, 600);  // Acilista bip duyulmuyorsa sorun donanim/baglanti tarafindadir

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
  Serial.print("[RFID] VersionReg: 0x");
  Serial.println(rfidVersion, HEX);
  Serial.println(rfidReady ? "[RFID] Okuyucu hazir." : "[RFID] Okuyucu bulunamadi; baglantilari kontrol edin.");

  // Servo PWM (LEDC Timer 0-2 servolara ayrilir; I2S ayri donanim cevre birimidir)
  ESP32PWM::allocateTimer(0);
  ESP32PWM::allocateTimer(1);
  ESP32PWM::allocateTimer(2);
  attachAllServos();
  Serial.println(petAttached ? "[SERVO] PET GPIO13 PWM hazir." : "[SERVO] PET GPIO13 PWM HATASI!");
  Serial.println(glassAttached ? "[SERVO] CAM GPIO17 PWM hazir." : "[SERVO] CAM GPIO17 PWM HATASI!");
  Serial.println(metalAttached ? "[SERVO] METAL GPIO4 PWM hazir." : "[SERVO] METAL GPIO4 PWM HATASI!");
  Serial.println("[SERVO] Not: PWM hazir bilgisi fiziksel hareketin kaniti degildir.");

  // Wi-Fi - HTTP sunucusu baglanti kurulmasa da baslatilir
  connectWiFiAtStartup();

  // HTTP rotalari
  server.on("/status", HTTP_GET, handleStatus);
  server.on("/status", HTTP_OPTIONS, handleOptions);
  server.on("/diagnostics", HTTP_GET, handleDiagnostics);
  server.on("/diagnostics", HTTP_OPTIONS, handleOptions);
  server.on("/audio-test", HTTP_GET, handleAudioTest);
  server.on("/audio-test", HTTP_OPTIONS, handleOptions);
  server.on("/audio-upload", HTTP_POST, handleAudioUploadDone, handleAudioUploadChunk);
  server.on("/audio-upload", HTTP_OPTIONS, handleOptions);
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
  Serial.println("[BOOT] Kurulum tamamlandi. Sistem RFID kart bekliyor.");
}

// ============================================================
// 9) LOOP (Bloklamasiz)
// ============================================================
void loop() {
  const unsigned long now = millis();

  server.handleClient();
  maintainWiFi();

  // Seri Monitor: b = bip testi, s = "ready" anons istegi, a = ses ozeti
  if (Serial.available()) {
    const int c = Serial.read();
    if (c == 'b') {
      queueBeep(1000, 700);
    } else if (c == 's') {
      queueAudio(PROMPT_READY);
    } else if (c == 'a') {
      Serial.print("[AUDIO-DIAG] ready=");
      Serial.print(audioReady ? "1" : "0");
      Serial.print(" playing=");
      Serial.print(audioPlaying ? "1" : "0");
      Serial.print(" vol=");
      Serial.print(audioVolumePercent);
      Serial.print("% bytes=");
      Serial.print(audioStreamBytesTotal);
      Serial.print(" drops=");
      Serial.print(audioStreamDrops);
      Serial.print(" wrErr=");
      Serial.print(audioWriteErrors);
      Serial.print(" backend=");
      Serial.println(i2sBackendName());
    }
  }

  // Periyodik coklu orneklemeli IR kontrolu (~120 ms)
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

  // Gecici red/uyari LCD mesaji suresi dolunca ekrani geri yukle
  if (rejectLcdActive && (long)(now - rejectLcdUntilMs) >= 0) {
    rejectLcdActive = false;
    if (currentState == "ready" || currentState == "box_full") {
      applyReadyOrFullState();
    }
  }

  // Acik veya test edilen servoyu millis() ile bloklamadan kapat
  if ((currentState == "open" || currentState == "testing") &&
      (millis() - servoActionStartMs >= servoActionDurationMs)) {
    closeAllServos();
    Serial.print("[SERVO] ");
    Serial.print(labelForMaterial(activeServoMaterial));
    Serial.println(" servo kapali konuma komutlandi.");
    closingStartMs = millis();
    currentState = "closing";
  }

  // Servo kapanis yerlesme suresi dolunca hazir/dolu durumuna don
  if (currentState == "closing" && (millis() - closingStartMs >= SERVO_SETTLE_MS)) {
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
    applyReadyOrFullState();
  }

  // Yeni RFID kart okuma (yalnizca ready durumunda)
  if (currentState == "ready" && rfidReady &&
      mfrc522.PICC_IsNewCardPresent() && mfrc522.PICC_ReadCardSerial()) {
    activeUid = readRfidUidHex();
    const unsigned int prefixLen = min((unsigned int)4, activeUid.length());
    activeScanId = "scan-" + String(now) + "-" + activeUid.substring(0, prefixLen);
    scanCreatedMs = now;
    currentState = "waiting";
    lastErrorMsg = "";
    rejectLcdActive = false;

    Serial.println();
    Serial.println("[RFID] KART OKUNDU");
    Serial.print("[RFID] UID: ");
    Serial.println(activeUid);
    Serial.print("[RFID] Scan ID: ");
    Serial.println(activeScanId);

    showLcd("KART OKUNDU", "KAMERA BEKLENIYOR");
    queueAudio(PROMPT_CARD);

    mfrc522.PICC_HaltA();
    mfrc522.PCD_StopCrypto1();
  }

  // Duzenli seri durum mesaji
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
    Serial.print(" | Vol=%");
    Serial.println(audioVolumePercent);
  }
}

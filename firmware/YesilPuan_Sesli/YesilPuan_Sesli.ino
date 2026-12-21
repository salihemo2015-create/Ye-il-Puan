/**
 * YESIL PUAN V2 - Wemos D1 R32 (ESP32) MAX98357A Sesli Firmware
 * RFID + LCD + IR + 3 Servo + MAX98357A I2S + Wi-Fi + HTTP API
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
 * - audio_prompts.h dosyasi bu .ino dosyasi ile AYNI klasorde olmalidir.
 * - Ses verileri degistirilmeden PROGMEM icinde 16 kHz mono IMA-ADPCM olarak tutulur.
 * - GPIO25/26/16 ses cikisina ayrildigi icin eski buzzer ve LED'leri baglamayin.
 * - Servolar icin harici regule 5V (min 2A-3A), MAX98357A icin kararli 5V kullanin.
 * - Tum guc kaynaklarinin GND hatlarini Wemos GND ile ortaklayin.
 * - millis() tabanli durum makinesi ve FreeRTOS ses gorevi sayesinde ses calarken
 *   RFID, LCD, Wi-Fi, HTTP ve servo islemleri bloklanmadan devam eder.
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
#include <freertos/task.h>

#if __has_include(<pgmspace.h>)
  #include <pgmspace.h>
#endif

#if __has_include(<esp_arduino_version.h>)
  #include <esp_arduino_version.h>
#endif

#include "audio_prompts.h"

// Arduino-ESP32 3.x yeni ESP_I2S API'sini, 2.x eski I2S surucusunu kullanir.
#if defined(ESP_ARDUINO_VERSION_MAJOR) && (ESP_ARDUINO_VERSION_MAJOR >= 3)
  #define YESIL_USE_ESP_I2S_V3 1
  #include <ESP_I2S.h>
  I2SClass audioI2S;
#else
  #define YESIL_USE_ESP_I2S_V3 0
  #include <driver/i2s.h>
#endif

// ============================================================
// 1) WIFI AYARLARI - KENDI 2.4 GHz AG BILGILERINIZI GIRIN
// ============================================================
const char* WIFI_SSID = "WIFI_ADINIZ";
const char* WIFI_PASS = "WIFI_SIFRENIZ";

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
static const uint32_t AUDIO_SAMPLE_RATE    = 16000;
static const uint8_t AUDIO_VOLUME_PERCENT  = 68; // Baslangic ses seviyesi (0-100)
static const size_t AUDIO_BLOCK_SAMPLES    = 256;
static const size_t AUDIO_SILENCE_BLOCKS   = 2;  // Klip sonu DMA temizleme (~32 ms)
static const uint32_t AUDIO_TASK_STACK     = 6144;
static const uint8_t AUDIO_QUEUE_LENGTH    = 8;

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

// Ses sistemi
bool audioReady = false;
QueueHandle_t audioQueue = nullptr;
TaskHandle_t audioTaskHandle = nullptr;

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

// ============================================================
// 6A) MAX98357A + KAYITLI TURKCE SESLER (audio_prompts.h)
// audio_prompts.h icindeki AudioPromptClip, AudioPromptId ve
// AUDIO_PROMPTS yapisi aynen kullanilir.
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

int16_t decodeImaNibble(uint8_t code, int16_t& predictor, int& stepIndex) {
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

  if (nextPredictor > 32767) nextPredictor = 32767;
  else if (nextPredictor < -32768) nextPredictor = -32768;
  predictor = (int16_t)nextPredictor;

  stepIndex = constrain(safeIndex + IMA_INDEX_TABLE[code & 0x07], 0, 88);
  return predictor;
}

bool writeI2SAudio(int16_t* stereoSamples, size_t sampleCount) {
  // Non-const pointer hem ESP_I2S write(uint8_t*, size_t) hem write(const uint8_t*, size_t) ile uyumludur.
  uint8_t* bytes = reinterpret_cast<uint8_t*>(stereoSamples);
  const size_t totalBytes = sampleCount * 2 * sizeof(int16_t);
  size_t offset = 0;
  uint8_t zeroWriteRetries = 0;

  while (offset < totalBytes) {
#if YESIL_USE_ESP_I2S_V3
    const size_t written = audioI2S.write(bytes + offset, totalBytes - offset);
    if (written == 0) {
      zeroWriteRetries++;
      if (zeroWriteRetries > 20) {
        return false;
      }
      vTaskDelay(pdMS_TO_TICKS(2));
      continue;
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
      portMAX_DELAY
    );
    if (result != ESP_OK) return false;
    if (written == 0) {
      zeroWriteRetries++;
      if (zeroWriteRetries > 20) return false;
      vTaskDelay(pdMS_TO_TICKS(2));
      continue;
    }
    zeroWriteRetries = 0;
    offset += written;
#endif
  }
  return true;
}

void flushAudioSilence(int16_t* stereoBuffer) {
  memset(stereoBuffer, 0, AUDIO_BLOCK_SAMPLES * 2 * sizeof(int16_t));
  for (size_t i = 0; i < AUDIO_SILENCE_BLOCKS; ++i) {
    if (!writeI2SAudio(stereoBuffer, AUDIO_BLOCK_SAMPLES)) {
      break;
    }
  }
}

void playAudioPromptNow(uint8_t promptId) {
  if (!audioReady || promptId >= PROMPT_COUNT) return;

  const AudioPromptClip& clip = AUDIO_PROMPTS[promptId];
  if (clip.data == nullptr || clip.sampleCount == 0) return;

  int16_t predictor = clip.initialPredictor;
  int stepIndex = constrain((int)clip.initialIndex, 0, 88);
  uint32_t samplePosition = 0;

  // Yalnizca tek audioPlaybackTask tarafindan kullanildigi icin static tutularak yigin korunur.
  static int16_t stereoBuffer[AUDIO_BLOCK_SAMPLES * 2];

  while (samplePosition < clip.sampleCount) {
    const uint32_t remaining = clip.sampleCount - samplePosition;
    const size_t thisBlock = (remaining < (uint32_t)AUDIO_BLOCK_SAMPLES)
      ? (size_t)remaining
      : AUDIO_BLOCK_SAMPLES;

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
        const uint8_t code = (nibblePosition & 1) ? (packed >> 4) : (packed & 0x0F);
        sample = decodeImaNibble(code, predictor, stepIndex);
      }

      const int32_t scaled = ((int32_t)sample * (int32_t)AUDIO_VOLUME_PERCENT) / 100;
      const int16_t outputSample = (int16_t)constrain(scaled, -32768, 32767);
      // MAX98357A varsayilan mono-mix modunda; iki I2S kanalina ayni ornek yazilir.
      stereoBuffer[i * 2] = outputSample;
      stereoBuffer[i * 2 + 1] = outputSample;
      samplePosition++;
      generated++;
    }

    if (generated > 0 && !writeI2SAudio(stereoBuffer, generated)) {
      Serial.println("[AUDIO] I2S veri yazma hatasi.");
      return;
    }

    if (hitDataEnd) {
      break;
    }
  }

  flushAudioSilence(stereoBuffer);
}

void audioPlaybackTask(void* parameter) {
  (void)parameter;
  uint8_t promptId = 0;
  for (;;) {
    if (xQueueReceive(audioQueue, &promptId, portMAX_DELAY) == pdTRUE) {
      playAudioPromptNow(promptId);
    }
  }
}

void queueAudio(AudioPromptId promptId) {
  if (!audioReady || audioQueue == nullptr) {
    Serial.println("[AUDIO] Ses sistemi hazir degil; mesaj atlandi.");
    return;
  }
  const uint8_t id = (uint8_t)promptId;
  if (xQueueSend(audioQueue, &id, 0) != pdTRUE) {
    Serial.println("[AUDIO] Ses kuyrugu dolu; mesaj atlandi.");
  }
}

void setupAudio() {
  Serial.println("[AUDIO] MAX98357A I2S baslatiliyor...");

#if YESIL_USE_ESP_I2S_V3
  Serial.println("[AUDIO] Surucu modu: Arduino-ESP32 3.x (ESP_I2S)");
  audioI2S.setPins(I2S_BCLK_PIN, I2S_LRC_PIN, I2S_DOUT_PIN);
  audioReady = audioI2S.begin(
    I2S_MODE_STD,
    AUDIO_SAMPLE_RATE,
    I2S_DATA_BIT_WIDTH_16BIT,
    I2S_SLOT_MODE_STEREO,
    I2S_STD_SLOT_BOTH
  );
#else
  Serial.println("[AUDIO] Surucu modu: Arduino-ESP32 2.x (driver/i2s.h)");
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
  config.dma_buf_count = 8;
  config.dma_buf_len = 256;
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
    Serial.println("[AUDIO] I2S baslatilamadi. ESP32 Arduino core surumunu kontrol edin.");
    return;
  }

  audioQueue = xQueueCreate(AUDIO_QUEUE_LENGTH, sizeof(uint8_t));
  if (audioQueue == nullptr) {
    audioReady = false;
    Serial.println("[AUDIO] Ses kuyrugu icin bellek ayrilamadi.");
    return;
  }

  const BaseType_t taskResult = xTaskCreatePinnedToCore(
    audioPlaybackTask,
    "audioPlayback",
    AUDIO_TASK_STACK,
    nullptr,
    1,
    &audioTaskHandle,
    0
  );
  if (taskResult != pdPASS) {
    audioReady = false;
    vQueueDelete(audioQueue);
    audioQueue = nullptr;
    Serial.println("[AUDIO] Ses gorevi baslatilamadi.");
    return;
  }

  Serial.println("[AUDIO] MAX98357A hazir. BCLK=25, LRC=26, DIN=16, 16kHz.");
  Serial.println("[AUDIO] Hazir sesler dahili flash bellegindedir (audio_prompts.h).");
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
    Serial.print("[WIFI] AUDIO TEST: http://");
    Serial.print(WiFi.localIP());
    Serial.println("/audio-test?clip=ready");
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

  if (String(WIFI_SSID) == "WIFI_ADINIZ" || String(WIFI_PASS) == "WIFI_SIFRENIZ") {
    Serial.println("[WIFI] UYARI: Kod icindeki Wi-Fi SSID/sifre alanlarini doldurun.");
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
  Serial.println("[AUDIO] Eski buzzer ve LED pinleri ses cikisina ayrildi.");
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
  json += "\"audioReady\":" + String(audioReady ? "true" : "false") + ",";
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
       + ",\"module\":\"MAX98357A\",\"sampleRate\":16000"
       + ",\"bclkGpio\":25,\"lrcGpio\":26,\"dinGpio\":16"
       + ",\"i2sApi\":\"" + String(YESIL_USE_ESP_I2S_V3 ? "ESP_I2S_3x" : "driver_i2s_2x") + "\"},";

  json += "\"leds\":{\"ok\":false,\"verified\":false,\"greenGpio\":26,\"redGpio\":16,\"detail\":\"GPIO26 ve GPIO16 MAX98357A ses cikisina ayrildi; LED'ler kullanilmiyor.\"},";
  json += "\"buzzer\":{\"ok\":false,\"verified\":false,\"gpio\":25,\"detail\":\"GPIO25 MAX98357A BCLK cikisina ayrildi; buzzer kullanilmiyor.\"},";
  json += "\"ledBuzzer\":{\"greenGpio\":26,\"redGpio\":16,\"buzzerGpio\":25},";
  json += "\"lastPwmCommand\":\"" + jsonEscape(lastPwmCommand) + "\",";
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

  if (clip == "ready") queueAudio(PROMPT_READY);
  else if (clip == "card") queueAudio(PROMPT_CARD);
  else if (clip == "pet") queueAudio(PROMPT_PET);
  else if (clip == "glass") queueAudio(PROMPT_GLASS);
  else if (clip == "metal") queueAudio(PROMPT_METAL);
  else if (clip == "reject") queueAudio(PROMPT_REJECT);
  else if (clip == "full") queueAudio(PROMPT_FULL);
  else if (clip == "wifi") queueAudio(PROMPT_WIFI);
  else if (clip == "card_invalid") queueAudio(PROMPT_CARD_INVALID);
  else if (clip == "camera_error") queueAudio(PROMPT_CAMERA_ERROR);
  else {
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"UNKNOWN_CLIP\"}");
    return;
  }

  server.send(200, "application/json", "{\"ok\":true,\"queued\":true,\"clip\":\"" + jsonEscape(clip) + "\"}");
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
  Serial.println("    WEMOS D1 R32 + MAX98357A");
  Serial.println("====================================");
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
      (now - servoActionStartMs >= servoActionDurationMs)) {
    closeAllServos();
    Serial.print("[SERVO] ");
    Serial.print(labelForMaterial(activeServoMaterial));
    Serial.println(" servo kapali konuma komutlandi.");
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
    Serial.println(audioReady ? "OK" : "ERR");
  }
}

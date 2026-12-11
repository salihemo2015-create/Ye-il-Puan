/**
 * YEŞİL PUAN V2 — Wemos D1 R32 (ESP32) 3 Servo Geri Dönüşüm Firmware (v2.2)
 *
 * KESİN PIN EŞLEMESİ (Wemos D1 R32 Fiziksel Kart Pinleri):
 *  - MFRC522 SS/SDA : GPIO 5   (IO5)
 *  - MFRC522 SCK    : GPIO 18  (IO18)
 *  - MFRC522 MISO   : GPIO 19  (IO19)
 *  - MFRC522 MOSI   : GPIO 23  (IO23)
 *  - MFRC522 RST    : GPIO 27  (IO27)
 *  - LCD I2C SDA    : GPIO 21  (SDA)
 *  - LCD I2C SCL    : GPIO 22  (SCL)
 *  - IR Engel OUT   : GPIO 14  (IO14 - Tek ortak engel sensörü)
 *  - Buzzer         : GPIO 25  (IO25)
 *  - Yeşil LED      : GPIO 26  (IO26)
 *  - Kırmızı LED    : GPIO 16  (IO16)
 *  - PET Servo      : GPIO 13  (IO13)
 *  - CAM Servo      : GPIO 17  (IO17)
 *  - METAL Servo    : GPIO 4   (A1)
 *
 * ÖNEMLİ:
 *  - GPIO32 ve GPIO33 bu donanım revizyonunda KULLANILMAZ.
 *  - 3 servo için harici 5V (min 2A-3A) güç kaynağı kullanın ve GND hatlarını Wemos GND ile birleştirin.
 *  - Aynı anda yalnızca tek servo açılır; diğer iki servo kapalı açıda sabit tutulur.
 *  - millis() tabanlı durum makinesi kullanılır; servo açıkken HTTP sunucusu bloklanmaz.
 */

#include <WiFi.h>
#include <WebServer.h>
#include <SPI.h>
#include <MFRC522.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <ESP32Servo.h>

// --- Wi-Fi Ayarları (Okul ağınıza göre güncelleyin) ---
const char* WIFI_SSID = "OKUL_WIFI_ADI";
const char* WIFI_PASS = "WIFI_SIFRESI";

// --- Kesin Pin Tanımları ---
#define RFID_SS_PIN      5
#define RFID_SCK_PIN     18
#define RFID_MISO_PIN    19
#define RFID_MOSI_PIN    23
#define RFID_RST_PIN     27

#define LCD_SDA_PIN      21
#define LCD_SCL_PIN      22
#define LCD_I2C_ADDR     0x27

#define IR_SENSOR_PIN    14
#define BUZZER_PIN       25
#define GREEN_LED_PIN    26
#define RED_LED_PIN      16

#define SERVO_PET_PIN    13
#define SERVO_GLASS_PIN  17
#define SERVO_METAL_PIN  4

// --- Servo PWM & Kalibrasyon Ayarları (50 Hz, güvenli mekanik sınırlar) ---
const int SERVO_PWM_HZ = 50;
int servoMinUs = 500;
int servoMaxUs = 2400;
int closedAngle = 0;
int openAngle = 90;
unsigned long servoOpenDurationMs = 5000;

// --- IR Sensör Ayarları ---
// Çoğu 3 pinli IR modülü engel gördüğünde LOW verir; gerekirse HIGH olarak değiştirilebilir
// veya POST /ir-config?activeLevel=HIGH|LOW ile çalışma anında ayarlanabilir.
int irObstacleLevel = LOW;
const int IR_SAMPLE_COUNT = 7;
const int IR_MAJORITY_THRESHOLD = 5;

// --- Donanım Nesneleri ---
WebServer server(80);
MFRC522 mfrc522(RFID_SS_PIN, RFID_RST_PIN);
LiquidCrystal_I2C lcd(LCD_I2C_ADDR, 16, 2);

Servo servoPet;
Servo servoGlass;
Servo servoMetal;
ESP32PWM buzzerPwm;

bool petAttached = false;
bool glassAttached = false;
bool metalAttached = false;
bool lcdReady = false;
byte rfidVersion = 0x00;

// --- IR Sensör Durumu ---
int lastIrRaw = HIGH;
int lastIrVotes = 0;
bool irBlocked = false;
bool irUnstable = false;
int irFlipCount = 0;
int prevIrRawSample = -1;
unsigned long irFlipWindowStartMs = 0;
unsigned long lastIrCheckMs = 0;

// --- Durum Makinesi (millis tabanlı, bloklamasız) ---
// Durumlar: ready | waiting | open | closing | box_full | testing
String currentState = "ready";
String activeScanId = "";
String activeUid = "";
unsigned long scanCreatedMs = 0;
const unsigned long SCAN_TIMEOUT_MS = 45000;

// Aktif servo hareketi (authorize veya servo-test)
String activeServoMaterial = "";
int activeServoGpio = 0;
unsigned long servoActionStartMs = 0;
unsigned long servoActionDurationMs = 5000;
unsigned long closingStartMs = 0;
const unsigned long SERVO_SETTLE_MS = 350;
bool servoMoveIsTest = false;

// Buzzer ve Hata LED zamanlayıcıları
unsigned long buzzerOffMs = 0;
bool buzzerActive = false;
unsigned long redLedOffMs = 0;
bool redLedTimed = false;

// Wi-Fi yeniden bağlanma zamanlayıcısı
unsigned long lastWifiCheckMs = 0;
const unsigned long WIFI_RECONNECT_INTERVAL_MS = 10000;

// Teşhis İzleme Bilgileri
String lastPwmCommand = "Henuz PWM komutu gonderilmedi";
String lastErrorMsg = "";
String lastLcdLine1 = "";
String lastLcdLine2 = "";

// --- Yardımcı Fonksiyonlar ---
String jsonEscape(const String& s) {
  String out;
  out.reserve(s.length() + 8);
  for (unsigned int i = 0; i < s.length(); i++) {
    char c = s[i];
    if (c == '"') out += "\\\"";
    else if (c == '\\') out += "\\\\";
    else if (c == '\n') out += " ";
    else if (c == '\r') continue;
    else out += c;
  }
  return out;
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

String pad16(const String& text) {
  String clean = text.substring(0, 16);
  while (clean.length() < 16) clean += " ";
  return clean;
}

void showLcd(const String& line1, const String& line2) {
  if (!lcdReady) return;
  String p1 = pad16(line1);
  String p2 = pad16(line2);
  if (p1 == lastLcdLine1 && p2 == lastLcdLine2) return;
  lastLcdLine1 = p1;
  lastLcdLine2 = p2;
  lcd.setCursor(0, 0);
  lcd.print(p1);
  lcd.setCursor(0, 1);
  lcd.print(p2);
}

void startBeep(int freqHz, unsigned long durationMs) {
  if (freqHz < 100) freqHz = 100;
  if (freqHz > 4000) freqHz = 4000;
  // Timer 0-2 servolara ayrıldığı için buzzer ayrı ESP32PWM kanalı kullanır
  buzzerPwm.attachPin(BUZZER_PIN, (double)freqHz, 10);
  buzzerPwm.writeScaled(0.5);
  buzzerActive = true;
  buzzerOffMs = millis() + durationMs;
}

void stopBeepIfDue() {
  if (buzzerActive && (long)(millis() - buzzerOffMs) >= 0) {
    buzzerPwm.detachPin(BUZZER_PIN);
    pinMode(BUZZER_PIN, OUTPUT);
    digitalWrite(BUZZER_PIN, LOW);
    buzzerActive = false;
  }
}

void triggerRedLedTimed(unsigned long durationMs) {
  digitalWrite(GREEN_LED_PIN, LOW);
  digitalWrite(RED_LED_PIN, HIGH);
  redLedTimed = true;
  redLedOffMs = millis() + durationMs;
}

void updateLedsIfDue() {
  if (redLedTimed && (long)(millis() - redLedOffMs) >= 0) {
    redLedTimed = false;
    if (currentState != "box_full") {
      digitalWrite(RED_LED_PIN, LOW);
    }
  }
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

void closeAllServos() {
  int safeClosed = clampAngle(closedAngle);
  if (servoPet.attached()) servoPet.write(safeClosed);
  if (servoGlass.attached()) servoGlass.write(safeClosed);
  if (servoMetal.attached()) servoMetal.write(safeClosed);
}

bool attachSingleServo(Servo& srv, int pin, int minUs, int maxUs, int initialClosed) {
  if (srv.attached()) {
    srv.detach();
  }
  srv.setPeriodHertz(SERVO_PWM_HZ);
  // attach() bazı ESP32Servo sürümlerinde kanal 0 döndürür; bu nedenle > 0 değil attached() kontrol edilir!
  srv.attach(pin, minUs, maxUs);
  delay(20);
  bool ok = srv.attached();
  if (ok) {
    srv.write(clampAngle(initialClosed));
  }
  return ok;
}

void attachAllServos() {
  petAttached = attachSingleServo(servoPet, SERVO_PET_PIN, servoMinUs, servoMaxUs, closedAngle);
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
  int safe = clampAngle(angle);
  if (mat == "pet" && servoPet.attached()) {
    servoPet.write(safe);
  } else if (mat == "glass" && servoGlass.attached()) {
    servoGlass.write(safe);
  } else if (mat == "metal" && servoMetal.attached()) {
    servoMetal.write(safe);
  }
}

// Çoklu örnekleme ile kararlı IR okuma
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
    unsigned long now = millis();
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
  String uidStr = "";
  for (byte i = 0; i < mfrc522.uid.size; i++) {
    if (mfrc522.uid.uidByte[i] < 0x10) uidStr += "0";
    uidStr += String(mfrc522.uid.uidByte[i], HEX);
  }
  uidStr.toUpperCase();
  return uidStr;
}

void applyReadyOrFullState() {
  sampleIrSensor(false);
  activeServoMaterial = "";
  activeServoGpio = 0;
  servoMoveIsTest = false;
  digitalWrite(GREEN_LED_PIN, LOW);

  if (irBlocked) {
    currentState = "box_full";
    digitalWrite(RED_LED_PIN, HIGH);
    showLcd("KUTU DOLU", "LUTFEN BOSALTIN");
  } else {
    currentState = "ready";
    if (!redLedTimed) {
      digitalWrite(RED_LED_PIN, LOW);
    }
    showLcd("YESIL PUAN HAZIR", "KARTINIZI OKUTUN");
  }
}

// --- HTTP Endpoint İşleyicileri ---
void handleStatus() {
  sendCorsHeaders();
  sampleIrSensor(false);

  bool wifiConn = (WiFi.status() == WL_CONNECTED);
  unsigned long waitingElapsed = 0;
  if (currentState == "waiting" && scanCreatedMs > 0) {
    waitingElapsed = millis() - scanCreatedMs;
  }

  String json = "{";
  json += "\"device\":\"yesil-puan-wemos-r32\",";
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
  json += "\"rssi\":" + String(wifiConn ? WiFi.RSSI() : -100) + ",";
  json += "\"uptimeMs\":" + String(millis());
  json += "}";
  server.send(200, "application/json", json);
}

void handleDiagnostics() {
  sendCorsHeaders();
  sampleIrSensor(false);

  bool wifiOk = (WiFi.status() == WL_CONNECTED);
  bool rfidOk = (rfidVersion != 0x00 && rfidVersion != 0xFF);
  bool pOk = isServoAttachedForMaterial("pet");
  bool gOk = isServoAttachedForMaterial("glass");
  bool mOk = isServoAttachedForMaterial("metal");
  bool allServosOk = (pOk && gOk && mOk);

  String json = "{";
  json += "\"wifi\":{\"ok\":" + String(wifiOk ? "true" : "false") + ",\"connected\":" + String(wifiOk ? "true" : "false") + ",\"ip\":\"" + WiFi.localIP().toString() + "\",\"rssi\":" + String(wifiOk ? WiFi.RSSI() : -100) + ",\"detail\":\"" + String(wifiOk ? "Wi-Fi bagli" : "Wi-Fi baglantisi yok") + "\"},";
  json += "\"rfid\":{\"ok\":" + String(rfidOk ? "true" : "false") + ",\"version\":\"0x" + String(rfidVersion, HEX) + "\",\"versionReg\":\"0x" + String(rfidVersion, HEX) + "\",\"detail\":\"" + String(rfidOk ? "MFRC522 SPI hazir" : "MFRC522 SPI yanit vermiyor (VersionReg=0x00/FF)") + "\"},";
  json += "\"lcd\":{\"ok\":" + String(lcdReady ? "true" : "false") + ",\"i2cAck\":" + String(lcdReady ? "true" : "false") + ",\"address\":\"0x27\",\"detail\":\"" + String(lcdReady ? "16x2 I2C LCD hazir" : "0x27 adresinde LCD bulunamadi") + "\"},";
  json += "\"irSensor\":{\"ok\":true,\"pin\":14,\"raw\":" + String(lastIrRaw) + ",\"rawLevel\":\"" + String(lastIrRaw == LOW ? "LOW" : "HIGH") + "\",\"activeLevel\":\"" + String(irObstacleLevel == LOW ? "LOW" : "HIGH") + "\",\"detectedVotes\":" + String(lastIrVotes) + ",\"sampleCount\":" + String(IR_SAMPLE_COUNT) + ",\"objectDetected\":" + String(irBlocked ? "true" : "false") + ",\"unstable\":" + String(irUnstable ? "true" : "false") + ",\"flipCount\":" + String(irFlipCount) + ",\"detail\":\"" + String(irBlocked ? "Engel algilandi (Kutu Dolu / Bloke)" : (irUnstable ? "Sensor degeri dalgalaniyor; kablo veya esik kontrol edin" : "Engel yok, sensor kararli")) + "\"},";
  json += "\"servo\":{\"ok\":" + String(allServosOk ? "true" : "false") + ",\"verified\":false,\"hz\":50,\"minUs\":" + String(servoMinUs) + ",\"maxUs\":" + String(servoMaxUs) + ",\"detail\":\"" + String(allServosOk ? "3 servo PWM kanali hazir — fiziksel hareket gozle kontrol edilmeli" : "Bir veya daha fazla servo PWM baglantisi yok") + "\"},";
  json += "\"servos\":{";
  json += "\"pet\":{\"gpio\":13,\"pwmAttached\":" + String(pOk ? "true" : "false") + ",\"verified\":false},";
  json += "\"glass\":{\"gpio\":17,\"pwmAttached\":" + String(gOk ? "true" : "false") + ",\"verified\":false},";
  json += "\"metal\":{\"gpio\":4,\"pwmAttached\":" + String(mOk ? "true" : "false") + ",\"verified\":false}";
  json += "},";
  json += "\"ledBuzzer\":{\"greenGpio\":26,\"redGpio\":16,\"buzzerGpio\":25},";
  json += "\"lastPwmCommand\":\"" + jsonEscape(lastPwmCommand) + "\",";
  json += "\"lastError\":\"" + jsonEscape(lastErrorMsg) + "\"";
  json += "}";
  server.send(200, "application/json", json);
}

void handleIrConfig() {
  sendCorsHeaders();
  String level = server.arg("activeLevel");
  level.toUpperCase();
  if (level != "LOW" && level != "HIGH") {
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"activeLevel LOW veya HIGH olmalidir\"}");
    return;
  }
  irObstacleLevel = (level == "HIGH") ? HIGH : LOW;
  sampleIrSensor(false);
  if (currentState == "ready" || currentState == "box_full") {
    applyReadyOrFullState();
  }
  String resp = "{\"ok\":true,\"activeLevel\":\"" + level + "\",\"irRaw\":" + String(lastIrRaw) + ",\"objectDetected\":" + String(irBlocked ? "true" : "false") + "}";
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
    server.send(400, "application/json", "{\"ok\":false,\"reason\":\"invalid_material\",\"error\":\"Gecersiz malzeme turu (pet, glass veya metal olmali).\"}");
    return;
  }

  if (currentState != "waiting" || activeScanId.length() == 0 || scan != activeScanId) {
    lastErrorMsg = "Tarama oturumu gecersiz veya suresi dolmus (" + scan + ")";
    server.send(409, "application/json", "{\"ok\":false,\"reason\":\"scan_expired\",\"error\":\"Gecersiz veya zaman asimina ugramis scanId.\"}");
    return;
  }

  // Güvenlik 1: IR engel kontrolü (çoklu örnekleme)
  sampleIrSensor(false);
  if (irBlocked) {
    lastErrorMsg = "IR sensoru engel algiladi; kapak acilmadi ve puan verilmedi";
    triggerRedLedTimed(1600);
    startBeep(300, 400);
    showLcd("KUTU DOLU", "LUTFEN BOSALTIN");
    server.send(423, "application/json", "{\"ok\":false,\"reason\":\"object_detected\",\"error\":\"IR sensoru engel algiladi; servo acilmadi.\"}");
    return;
  }

  // Güvenlik 2: Seçilen servonun gerçek PWM bağlantı kontrolü (attach kontrolü!)
  if (!isServoAttachedForMaterial(material)) {
    int gpio = gpioForMaterial(material);
    lastErrorMsg = "Hedef servo PWM bagli degil: " + material + " (GPIO" + String(gpio) + ")";
    triggerRedLedTimed(1800);
    startBeep(260, 450);
    showLcd("ISLEM REDDEDILDI", "YONETICIYE BASVURUN");
    String errResp = "{\"ok\":false,\"reason\":\"servo_not_attached\",\"servoGpio\":" + String(gpio) + ",\"error\":\"Hedef servo PWM kanali bagli degil.\"}";
    server.send(503, "application/json", errResp);
    return;
  }

  // Kalibrasyon parametrelerini güvenli sınırlar içinde uygula
  bool pulseChanged = false;
  if (server.hasArg("minUs")) {
    int mn = server.arg("minUs").toInt();
    if (mn >= 400 && mn <= 1200 && mn != servoMinUs) { servoMinUs = mn; pulseChanged = true; }
  }
  if (server.hasArg("maxUs")) {
    int mx = server.arg("maxUs").toInt();
    if (mx >= 1800 && mx <= 2600 && mx > servoMinUs && mx != servoMaxUs) { servoMaxUs = mx; pulseChanged = true; }
  }
  if (server.hasArg("openAngle")) {
    openAngle = clampAngle(server.arg("openAngle").toInt());
  }
  if (server.hasArg("closedAngle")) {
    closedAngle = clampAngle(server.arg("closedAngle").toInt());
  }
  if (server.hasArg("openMs")) {
    int om = server.arg("openMs").toInt();
    if (om >= 1000 && om <= 15000) servoOpenDurationMs = (unsigned long)om;
  }
  if (pulseChanged) {
    attachAllServos();
    if (!isServoAttachedForMaterial(material)) {
      server.send(503, "application/json", "{\"ok\":false,\"reason\":\"servo_not_attached\",\"error\":\"Kalibrasyon sonrasi servo baglantisi basarisiz.\"}");
      return;
    }
  }

  // Önce tüm servoları kapalı açıya getir, sonra yalnızca hedef servoyu aç
  closeAllServos();
  writeTargetServoAngle(material, openAngle);

  int selectedGpio = gpioForMaterial(material);
  lastPwmCommand = "AUTHORIZE " + material + " GPIO" + String(selectedGpio) + " -> " + String(openAngle) + " deg @50Hz";
  lastErrorMsg = "";

  activeServoMaterial = material;
  activeServoGpio = selectedGpio;
  servoActionStartMs = millis();
  servoActionDurationMs = servoOpenDurationMs;
  servoMoveIsTest = false;
  currentState = "open";

  digitalWrite(RED_LED_PIN, LOW);
  digitalWrite(GREEN_LED_PIN, HIGH);
  startBeep(1200, 180);
  showLcd("ATIK ONAYLANDI", "ATIGI BIRAKINIZ");

  String resp = "{";
  resp += "\"ok\":true,";
  resp += "\"scanId\":\"" + jsonEscape(activeScanId) + "\",";
  resp += "\"material\":\"" + material + "\",";
  resp += "\"servoGpio\":" + String(selectedGpio) + ",";
  resp += "\"angle\":" + String(openAngle) + ",";
  resp += "\"servoAttached\":true,";
  resp += "\"verified\":false,";
  resp += "\"note\":\"PWM komutu gonderildi (50Hz); fiziksel hareket gozle kontrol edilmeli\"";
  resp += "}";
  server.send(200, "application/json", resp);
}

void handleReject() {
  sendCorsHeaders();
  String scan = server.arg("scan");
  String reason = server.arg("reason");
  if (reason.length() == 0) reason = "Uygun degil";

  closeAllServos();
  activeServoMaterial = "";
  activeServoGpio = 0;
  servoMoveIsTest = false;

  if (scan.length() == 0 || scan == activeScanId || currentState == "waiting") {
    activeScanId = "";
    activeUid = "";
  }

  lastErrorMsg = "Reddedildi: " + reason;
  triggerRedLedTimed(1800);
  startBeep(320, 380);
  showLcd("ISLEM REDDEDILDI", "YONETICIYE BASVURUN");

  sampleIrSensor(false);
  currentState = irBlocked ? "box_full" : "ready";

  server.send(200, "application/json", "{\"ok\":true,\"rejected\":true}");
}

void handleServoTest() {
  sendCorsHeaders();

  String material = server.arg("material");
  material.toLowerCase();
  material.trim();

  if (material != "pet" && material != "glass" && material != "metal") {
    server.send(400, "application/json", "{\"ok\":false,\"reason\":\"invalid_material\",\"error\":\"Gecersiz malzeme: yalnizca pet, glass veya metal test edilebilir.\"}");
    return;
  }

  int expectedGpio = gpioForMaterial(material);
  if (server.hasArg("gpio")) {
    int reqGpio = server.arg("gpio").toInt();
    if (reqGpio != expectedGpio) {
      server.send(400, "application/json", "{\"ok\":false,\"reason\":\"invalid_gpio\",\"error\":\"Gecersiz GPIO numarasi. Beklenen pinler: PET=13, CAM=17, METAL=4.\"}");
      return;
    }
  }

  // Yalnızca bekleme (ready) durumunda izin ver; aktif tarama veya başka test varken reddet
  if (currentState != "ready") {
    String errMsg = (currentState == "box_full")
      ? "IR sensoru engel algiliyor (kutu dolu); servo testi kilitli."
      : "Baska bir tarama veya servo testi devam ediyor (" + currentState + ").";
    int code = (currentState == "box_full") ? 423 : 409;
    server.send(code, "application/json", "{\"ok\":false,\"reason\":\"busy_or_blocked\",\"state\":\"" + currentState + "\",\"error\":\"" + errMsg + "\"}");
    return;
  }

  // IR güvenlik kontrolü servo testinde de aktiftir
  sampleIrSensor(false);
  if (irBlocked) {
    lastErrorMsg = "IR engel nedeniyle servo testi engellendi";
    triggerRedLedTimed(1400);
    startBeep(300, 300);
    showLcd("KUTU DOLU", "LUTFEN BOSALTIN");
    currentState = "box_full";
    server.send(423, "application/json", "{\"ok\":false,\"reason\":\"object_detected\",\"error\":\"IR sensoru engel algiladi; guvenlik nedeniyle servo testi baslatilmadi.\"}");
    return;
  }

  // Hedef servo bağlı değilse kesinlikle başarılı yanıt verme
  if (!isServoAttachedForMaterial(material)) {
    lastErrorMsg = "Servo test basarisiz: " + material + " GPIO" + String(expectedGpio) + " PWM bagli degil";
    triggerRedLedTimed(1400);
    startBeep(260, 300);
    String respErr = "{\"ok\":false,\"reason\":\"servo_not_attached\",\"material\":\"" + material + "\",\"servoGpio\":" + String(expectedGpio) + ",\"error\":\"Servo PWM kanali bagli degil.\"}";
    server.send(503, "application/json", respErr);
    return;
  }

  int testClosed = server.hasArg("closedAngle") ? clampAngle(server.arg("closedAngle").toInt()) : clampAngle(closedAngle);
  int testAngle = server.hasArg("openAngle") ? clampAngle(server.arg("openAngle").toInt()) : clampAngle(openAngle);
  if (testAngle == testClosed) {
    testAngle = (testClosed <= 90) ? 90 : 0;
  }
  unsigned long testDuration = 1200;
  if (server.hasArg("durationMs")) {
    int dm = server.arg("durationMs").toInt();
    if (dm >= 500 && dm <= 4000) testDuration = (unsigned long)dm;
  }

  closedAngle = testClosed;
  // Diğer iki servoyu kapalı pozisyonda sabitle, seçilen servoyu güvenli başlangıca alıp hareket ettir
  closeAllServos();
  delay(40);
  writeTargetServoAngle(material, testAngle);

  lastPwmCommand = "TEST " + material + " GPIO" + String(expectedGpio) + " -> " + String(testAngle) + " deg @50Hz";
  lastErrorMsg = "";

  activeServoMaterial = material;
  activeServoGpio = expectedGpio;
  servoActionStartMs = millis();
  servoActionDurationMs = testDuration;
  servoMoveIsTest = true;
  currentState = "testing";

  digitalWrite(GREEN_LED_PIN, HIGH);
  digitalWrite(RED_LED_PIN, LOW);
  startBeep(1050, 100);
  showLcd("SERVO TESTI", material + " GPIO" + String(expectedGpio));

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

void setup() {
  Serial.begin(115200);

  pinMode(IR_SENSOR_PIN, INPUT_PULLUP);
  pinMode(BUZZER_PIN, OUTPUT);
  pinMode(GREEN_LED_PIN, OUTPUT);
  pinMode(RED_LED_PIN, OUTPUT);
  digitalWrite(BUZZER_PIN, LOW);
  digitalWrite(GREEN_LED_PIN, LOW);
  digitalWrite(RED_LED_PIN, LOW);

  // I2C & 16x2 LCD
  Wire.begin(LCD_SDA_PIN, LCD_SCL_PIN);
  Wire.beginTransmission(LCD_I2C_ADDR);
  lcdReady = (Wire.endTransmission() == 0);
  if (lcdReady) {
    lcd.init();
    lcd.backlight();
    showLcd("YESIL PUAN V2", "BASLATILIYOR...");
  }

  // SPI & MFRC522 RFID
  SPI.begin(RFID_SCK_PIN, RFID_MISO_PIN, RFID_MOSI_PIN, RFID_SS_PIN);
  mfrc522.PCD_Init();
  rfidVersion = mfrc522.PCD_ReadRegister(MFRC522::VersionReg);

  // Önce 3 Servo için ayrı LEDC Timer tahsisi (Timer 0, 1, 2; Timer 3 buzzer için ayrılır)
  ESP32PWM::allocateTimer(0);
  ESP32PWM::allocateTimer(1);
  ESP32PWM::allocateTimer(2);
  ESP32PWM::allocateTimer(3);
  attachAllServos();

  // Wi-Fi Bağlantısı
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  unsigned long startWait = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - startWait < 15000) {
    delay(300);
  }

  // HTTP Sunucu Rotaları
  server.on("/status", HTTP_GET, handleStatus);
  server.on("/status", HTTP_OPTIONS, handleOptions);
  server.on("/diagnostics", HTTP_GET, handleDiagnostics);
  server.on("/diagnostics", HTTP_OPTIONS, handleOptions);
  server.on("/authorize", HTTP_POST, handleAuthorize);
  server.on("/authorize", HTTP_OPTIONS, handleOptions);
  server.on("/reject", HTTP_POST, handleReject);
  server.on("/reject", HTTP_OPTIONS, handleOptions);
  server.on("/servo-test", HTTP_POST, handleServoTest);
  server.on("/servo-test", HTTP_OPTIONS, handleOptions);
  server.on("/ir-config", HTTP_POST, handleIrConfig);
  server.on("/ir-config", HTTP_OPTIONS, handleOptions);
  server.begin();

  if (WiFi.status() == WL_CONNECTED) {
    showLcd("HAZIR: IP", WiFi.localIP().toString());
    delay(1500);
    applyReadyOrFullState();
  } else {
    lastErrorMsg = "Wi-Fi baslangic baglantisi kurulamadi";
    showLcd("WIFI HATASI", "BAGLANTI YOK");
  }
}

void loop() {
  unsigned long now = millis();

  // HTTP isteklerini ve zamanlı LED/buzzer görevlerini kesintisiz yönet
  server.handleClient();
  stopBeepIfDue();
  updateLedsIfDue();

  // Wi-Fi kopması halinde otomatik yeniden bağlan
  if (now - lastWifiCheckMs >= WIFI_RECONNECT_INTERVAL_MS) {
    lastWifiCheckMs = now;
    if (WiFi.status() != WL_CONNECTED) {
      WiFi.reconnect();
    }
  }

  // Periyodik IR örnekleme (~120 ms)
  if (now - lastIrCheckMs >= 120) {
    lastIrCheckMs = now;
    sampleIrSensor(true);

    if (currentState == "ready" && irBlocked) {
      currentState = "box_full";
      digitalWrite(RED_LED_PIN, HIGH);
      showLcd("KUTU DOLU", "LUTFEN BOSALTIN");
    } else if (currentState == "box_full" && !irBlocked) {
      applyReadyOrFullState();
    }
  }

  // Açık veya test edilen servoyu millis() ile bloklamadan kapatma durumuna geçir
  if ((currentState == "open" || currentState == "testing") &&
      (now - servoActionStartMs >= servoActionDurationMs)) {
    closeAllServos();
    digitalWrite(GREEN_LED_PIN, LOW);
    closingStartMs = now;
    currentState = "closing";
  }

  // Servo kapanış yerleşme süresi tamamlanınca hazır/dolu durumuna dön
  if (currentState == "closing" && (now - closingStartMs >= SERVO_SETTLE_MS)) {
    activeScanId = "";
    activeUid = "";
    applyReadyOrFullState();
  }

  // Bekleyen RFID taraması zaman aşımına uğradıysa hazır duruma dön
  if (currentState == "waiting" && (now - scanCreatedMs > SCAN_TIMEOUT_MS)) {
    activeScanId = "";
    activeUid = "";
    lastErrorMsg = "Tarama zaman asimi (45 sn)";
    applyReadyOrFullState();
  }

  // Yeni RFID kart okuma (yalnızca ready veya box_full değilken, yani sistem hazır ve boşken)
  if (currentState == "ready" && mfrc522.PICC_IsNewCardPresent() && mfrc522.PICC_ReadCardSerial()) {
    activeUid = readRfidUidHex();
    activeScanId = "scan-" + String(now) + "-" + activeUid.substring(0, min((unsigned int)4, activeUid.length()));
    scanCreatedMs = now;
    currentState = "waiting";
    lastErrorMsg = "";

    startBeep(950, 120);
    showLcd("KART OKUNDU", "KAMERA BEKLENIYOR");

    mfrc522.PICC_HaltA();
    mfrc522.PCD_StopCrypto1();
  }
}

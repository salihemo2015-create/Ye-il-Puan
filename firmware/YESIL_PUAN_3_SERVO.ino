/**
 * YEŞİL PUAN V2 — Wemos D1 R32 (ESP32) 3 Servo Geri Dönüşüm Firmware
 *
 * Pin Eşlemesi (YESIL_PUAN_3_SERVO):
 *  - MFRC522 SS/SDA : GPIO 5
 *  - MFRC522 SCK    : GPIO 18
 *  - MFRC522 MISO   : GPIO 19
 *  - MFRC522 MOSI   : GPIO 23
 *  - MFRC522 RST    : GPIO 27
 *  - LCD I2C SDA    : GPIO 21
 *  - LCD I2C SCL    : GPIO 22
 *  - IR Engel OUT   : GPIO 14 (Tek ortak sensör)
 *  - Buzzer         : GPIO 25
 *  - Yeşil LED      : GPIO 26
 *  - Kırmızı LED    : GPIO 16
 *  - PET Servo      : GPIO 13
 *  - Cam Servo      : GPIO 32
 *  - Metal Servo    : GPIO 33
 */

#include <WiFi.h>
#include <WebServer.h>
#include <SPI.h>
#include <MFRC522.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <ESP32Servo.h>

// --- Wi-Fi Ayarları (Kendi ağınıza göre güncelleyin) ---
const char* WIFI_SSID = "OKUL_WIFI_ADI";
const char* WIFI_PASS = "WIFI_SIFRESI";

// --- Pin Tanımları ---
#define RFID_SS_PIN   5
#define RFID_RST_PIN  27
#define IR_SENSOR_PIN 14
#define BUZZER_PIN    25
#define GREEN_LED_PIN 26
#define RED_LED_PIN   16

#define SERVO_PET_PIN   13
#define SERVO_GLASS_PIN 32
#define SERVO_METAL_PIN 33

// --- Servo Kalibrasyon Varsayılanları ---
int closedAngle = 0;
int openAngle = 90;
unsigned long servoOpenDurationMs = 5000;

// IR sensör mantığı: çoğu engel sensörü engel algıladığında LOW verir
const int IR_OBSTACLE_LEVEL = LOW;

// --- Donanım Nesneleri ---
WebServer server(80);
MFRC522 mfrc522(RFID_SS_PIN, RFID_RST_PIN);
LiquidCrystal_I2C lcd(0x27, 16, 2);

Servo servoPet;
Servo servoGlass;
Servo servoMetal;

bool petAttached = false;
bool glassAttached = false;
bool metalAttached = false;
bool lcdReady = false;
byte rfidVersion = 0x00;

// --- Tarama Durumu ---
String currentState = "idle"; // idle | waiting | authorized | rejected
String activeScanId = "";
String activeUid = "";
unsigned long scanCreatedMs = 0;
const unsigned long SCAN_TIMEOUT_MS = 45000;

void sendCorsHeaders() {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.sendHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  server.sendHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  server.sendHeader("Access-Control-Allow-Private-Network", "true");
  server.sendHeader("Cache-Control", "no-store");
}

void handleOptions() {
  sendCorsHeaders();
  server.send(204, "text/plain", "");
}

void showLcd(const String& line1, const String& line2) {
  if (!lcdReady) return;
  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print(line1.substring(0, 16));
  lcd.setCursor(0, 1);
  lcd.print(line2.substring(0, 16));
}

void beepTone(int freq, int durationMs) {
  tone(BUZZER_PIN, freq, durationMs);
}

void closeAllServos() {
  if (petAttached) servoPet.write(closedAngle);
  if (glassAttached) servoGlass.write(closedAngle);
  if (metalAttached) servoMetal.write(closedAngle);
}

bool checkIrBlocked() {
  return digitalRead(IR_SENSOR_PIN) == IR_OBSTACLE_LEVEL;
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

void handleStatus() {
  sendCorsHeaders();
  int irRaw = digitalRead(IR_SENSOR_PIN);
  bool irBlocked = (irRaw == IR_OBSTACLE_LEVEL);

  String json = "{";
  json += "\"device\":\"yesil-puan-wemos-r32\",";
  json += "\"state\":\"" + currentState + "\",";
  json += "\"scanId\":\"" + activeScanId + "\",";
  json += "\"uid\":\"" + activeUid + "\",";
  json += "\"irBlocked\":" + String(irBlocked ? "true" : "false") + ",";
  json += "\"irRaw\":" + String(irRaw) + ",";
  json += "\"ip\":\"" + WiFi.localIP().toString() + "\",";
  json += "\"rssi\":" + String(WiFi.RSSI()) + ",";
  json += "\"uptimeMs\":" + String(millis());
  json += "}";
  server.send(200, "application/json", json);
}

void handleDiagnostics() {
  sendCorsHeaders();
  int irRaw = digitalRead(IR_SENSOR_PIN);
  bool irBlocked = (irRaw == IR_OBSTACLE_LEVEL);

  String json = "{";
  json += "\"wifi\":{\"connected\":" + String(WiFi.status() == WL_CONNECTED ? "true" : "false") + ",\"ip\":\"" + WiFi.localIP().toString() + "\",\"rssi\":" + String(WiFi.RSSI()) + "},";
  json += "\"rfid\":{\"versionReg\":\"0x" + String(rfidVersion, HEX) + "\",\"ok\":" + String((rfidVersion != 0x00 && rfidVersion != 0xFF) ? "true" : "false") + "},";
  json += "\"lcd\":{\"i2cAck\":" + String(lcdReady ? "true" : "false") + "},";
  json += "\"ir\":{\"gpio\":14,\"raw\":" + String(irRaw) + ",\"blocked\":" + String(irBlocked ? "true" : "false") + ",\"note\":\"Tek ortak sensor; 3 hazne bagimsiz olcumu yoktur\"},";
  json += "\"servos\":{";
  json += "\"pet\":{\"gpio\":13,\"pwmAttached\":" + String(petAttached ? "true" : "false") + ",\"verified\":false},";
  json += "\"glass\":{\"gpio\":32,\"pwmAttached\":" + String(glassAttached ? "true" : "false") + ",\"verified\":false},";
  json += "\"metal\":{\"gpio\":33,\"pwmAttached\":" + String(metalAttached ? "true" : "false") + ",\"verified\":false}";
  json += "},";
  json += "\"ledBuzzer\":{\"greenGpio\":26,\"redGpio\":16,\"buzzerGpio\":25}";
  json += "}";
  server.send(200, "application/json", json);
}

void handleAuthorize() {
  sendCorsHeaders();

  String scan = server.arg("scan");
  String material = server.arg("material");
  material.toLowerCase();

  if (currentState != "waiting" || activeScanId.length() == 0 || scan != activeScanId) {
    server.send(409, "application/json", "{\"ok\":false,\"error\":\"Gecersiz veya zaman asimina ugramis scanId\"}");
    return;
  }

  if (material != "pet" && material != "glass" && material != "metal") {
    server.send(400, "application/json", "{\"ok\":false,\"error\":\"Gecersiz malzeme turu\"}");
    return;
  }

  // Güvenlik: /authorize anında IR sensörü tekrar okunur
  if (checkIrBlocked()) {
    digitalWrite(RED_LED_PIN, HIGH);
    beepTone(300, 450);
    showLcd("HAZNE ENGEL / DOLU", "Kapak acilmadi");
    delay(600);
    digitalWrite(RED_LED_PIN, LOW);
    server.send(423, "application/json", "{\"ok\":false,\"error\":\"IR sensoru engel algiladi; servo acilmadi\"}");
    return;
  }

  // Opsiyonel kalibrasyon parametreleri (admin gönderirse)
  if (server.hasArg("openAngle")) {
    int oa = server.arg("openAngle").toInt();
    if (oa >= 0 && oa <= 180) openAngle = oa;
  }
  if (server.hasArg("closedAngle")) {
    int ca = server.arg("closedAngle").toInt();
    if (ca >= 0 && ca <= 180) closedAngle = ca;
  }
  if (server.hasArg("openMs")) {
    int om = server.arg("openMs").toInt();
    if (om >= 1000 && om <= 15000) servoOpenDurationMs = (unsigned long)om;
  }

  // Önce tüm servoları kapalı konuma al, sonra yalnızca ilgili tek servoyu aç
  closeAllServos();
  delay(80);

  int selectedGpio = 13;
  String matLabel = "PET";
  if (material == "pet" && petAttached) {
    selectedGpio = 13;
    matLabel = "PET";
    servoPet.write(openAngle);
  } else if (material == "glass" && glassAttached) {
    selectedGpio = 32;
    matLabel = "CAM";
    servoGlass.write(openAngle);
  } else if (material == "metal" && metalAttached) {
    selectedGpio = 33;
    matLabel = "METAL";
    servoMetal.write(openAngle);
  }

  digitalWrite(GREEN_LED_PIN, HIGH);
  digitalWrite(RED_LED_PIN, LOW);
  beepTone(1200, 180);
  showLcd("ONAYLANDI: " + matLabel, "Atigi birakiniz");

  currentState = "authorized";
  String resp = "{\"ok\":true,\"scanId\":\"" + activeScanId + "\",\"material\":\"" + material + "\",\"servoGpio\":" + String(selectedGpio) + ",\"verified\":false,\"note\":\"PWM komutu gonderildi; fiziksel hareket gozle kontrol edilmeli\"}";
  server.send(200, "application/json", resp);

  delay(servoOpenDurationMs);
  closeAllServos();
  digitalWrite(GREEN_LED_PIN, LOW);

  activeScanId = "";
  activeUid = "";
  currentState = "idle";
  showLcd("YESIL PUAN HAZIR", "Kartinizi okutun");
}

void handleReject() {
  sendCorsHeaders();
  String scan = server.arg("scan");
  String reason = server.arg("reason");
  if (reason.length() == 0) reason = "Uygun degil";

  closeAllServos();
  digitalWrite(GREEN_LED_PIN, LOW);
  digitalWrite(RED_LED_PIN, HIGH);
  beepTone(320, 380);
  showLcd("REDDEDILDI", reason);

  if (scan == activeScanId || activeScanId.length() > 0) {
    activeScanId = "";
    activeUid = "";
    currentState = "idle";
  }

  server.send(200, "application/json", "{\"ok\":true,\"rejected\":true}");
  delay(1500);
  digitalWrite(RED_LED_PIN, LOW);
  showLcd("YESIL PUAN HAZIR", "Kartinizi okutun");
}

void setup() {
  Serial.begin(115200);

  pinMode(IR_SENSOR_PIN, INPUT_PULLUP);
  pinMode(BUZZER_PIN, OUTPUT);
  pinMode(GREEN_LED_PIN, OUTPUT);
  pinMode(RED_LED_PIN, OUTPUT);
  digitalWrite(GREEN_LED_PIN, LOW);
  digitalWrite(RED_LED_PIN, LOW);

  // I2C & LCD
  Wire.begin(21, 22);
  Wire.beginTransmission(0x27);
  lcdReady = (Wire.endTransmission() == 0);
  if (lcdReady) {
    lcd.init();
    lcd.backlight();
    showLcd("YESIL PUAN V2", "Baslatiliyor...");
  }

  // SPI & MFRC522
  SPI.begin(18, 19, 23, RFID_SS_PIN);
  mfrc522.PCD_Init();
  rfidVersion = mfrc522.PCD_ReadRegister(MFRC522::VersionReg);

  // 3 Servo PWM Attach (Aynı anda sadece biri açılır)
  ESP32PWM::allocateTimer(0);
  ESP32PWM::allocateTimer(1);
  ESP32PWM::allocateTimer(2);
  petAttached = (servoPet.attach(SERVO_PET_PIN, 500, 2400) > 0);
  glassAttached = (servoGlass.attach(SERVO_GLASS_PIN, 500, 2400) > 0);
  metalAttached = (servoMetal.attach(SERVO_METAL_PIN, 500, 2400) > 0);
  closeAllServos();

  // Wi-Fi Bağlantısı
  WiFi.mode(WIFI_STA);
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
  server.begin();

  if (WiFi.status() == WL_CONNECTED) {
    showLcd("HAZIR: IP", WiFi.localIP().toString());
  } else {
    showLcd("WIFI HATASI", "Baglanti yok");
  }
}

void loop() {
  server.handleClient();

  // Bekleyen tarama zaman aşımı temizliği
  if (currentState == "waiting" && (millis() - scanCreatedMs > SCAN_TIMEOUT_MS)) {
    activeScanId = "";
    activeUid = "";
    currentState = "idle";
    showLcd("YESIL PUAN HAZIR", "Kartinizi okutun");
  }

  // Yeni RFID kart okuma (yalnızca idle durumunda)
  if (currentState == "idle" && mfrc522.PICC_IsNewCardPresent() && mfrc522.PICC_ReadCardSerial()) {
    activeUid = readRfidUidHex();
    activeScanId = "scan-" + String(millis()) + "-" + activeUid.substring(0, 4);
    scanCreatedMs = millis();
    currentState = "waiting";

    beepTone(950, 120);
    showLcd("KART OKUNDU", "Kamera bekleniyor");

    mfrc522.PICC_HaltA();
    mfrc522.PCD_StopCrypto1();
  }
}

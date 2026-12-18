/*
  EasyEXG stream: reads the board's OUT pin and sends raw ADC values to a PC.

  SAFETY: EasyEXG has no isolation. With electrodes on a person, power everything
  from a battery. A laptop must be unplugged from its charger.

  Wiring (J3 on EasyEXG):  GND -> GND,  OUT -> A0,  VREF not connected
    Arduino UNO / Nano:    VCC -> 5V
    ESP32:                 VCC -> 3V3   (its ADC pins must never see 5 V)

  Serial, 115200 baud, text:
    # easyexg fs=500 bits=10 vcc=5.0 ch=1 n=1500     about once a second;
                                                     n = index of the next sample
    512                                              one line per sample, raw ADC
    512,498                                          with two pins in PINS

  BLE (ESP32, if USE_BLE is 1), device name "EasyEXG":
    service a5e70001-9c3b-4f6e-8d25-3e8f5a1c0b10
    ...0002 read:    "fs=500 bits=12 vcc=3.3 ch=1"
    ...0003 notify:  uint32 index of the first sample, uint8 number of samples,
                     then uint16 raw values; little-endian, channels interleaved

  The bridge (bridge.py) turns either one into the PiEEG-server WebSocket format.
*/

// ---------------- settings ----------------
const uint8_t PINS[] = {A0};        // one pin per EasyEXG; two people: read demos/arm-wrestling/README.md first
const uint16_t FS = 500;            // samples per second: EOG/EEG 250, ECG 500, EMG 500-1000
#define USE_BLE 1                   // ESP32 only; serial works at the same time

// ---------------- board ----------------
#if defined(ESP32)
const uint8_t ADC_BITS = 12;
#define VCC_TEXT "3.3"
#else
#undef USE_BLE
#define USE_BLE 0
const uint8_t ADC_BITS = 10;
#define VCC_TEXT "5.0"
#endif

const uint8_t CHANNELS = sizeof(PINS);
const uint32_t PERIOD_US = 1000000UL / FS;

uint32_t sampleIndex = 0;
uint32_t nextHeader = 0;  // sample index at which the next header line is due
uint32_t nextUs;

#if USE_BLE
#include <BLE2902.h>
#include <BLEDevice.h>
#include <BLEServer.h>

#define SERVICE_UUID "a5e70001-9c3b-4f6e-8d25-3e8f5a1c0b10"
#define CONFIG_UUID  "a5e70002-9c3b-4f6e-8d25-3e8f5a1c0b10"
#define DATA_UUID    "a5e70003-9c3b-4f6e-8d25-3e8f5a1c0b10"

// 5 header bytes plus the samples must fit in one notification (MTU 185 - 3).
const uint8_t BLE_SAMPLES = 80 / CHANNELS < FS / 25 ? 80 / CHANNELS : FS / 25;
BLECharacteristic* bleData;
volatile bool bleConnected = false;
uint8_t blePacket[5 + 160];
uint8_t bleCount = 0;

class Connection : public BLEServerCallbacks {
  void onConnect(BLEServer*) override { bleConnected = true; }
  void onDisconnect(BLEServer*) override {
    bleConnected = false;
    BLEDevice::startAdvertising();
  }
};

void startBle() {
  BLEDevice::init("EasyEXG");
  BLEDevice::setMTU(185);
  BLEServer* server = BLEDevice::createServer();
  server->setCallbacks(new Connection());
  BLEService* service = server->createService(SERVICE_UUID);
  BLECharacteristic* config = service->createCharacteristic(CONFIG_UUID, BLECharacteristic::PROPERTY_READ);
  char text[48];
  snprintf(text, sizeof(text), "fs=%u bits=%u vcc=" VCC_TEXT " ch=%u", FS, ADC_BITS, CHANNELS);
  config->setValue(text);
  bleData = service->createCharacteristic(DATA_UUID, BLECharacteristic::PROPERTY_NOTIFY);
  bleData->addDescriptor(new BLE2902());
  service->start();
  BLEDevice::getAdvertising()->addServiceUUID(SERVICE_UUID);
  BLEDevice::startAdvertising();
}

void sendBle(const uint16_t* values) {
  if (!bleConnected) {
    bleCount = 0;
    return;
  }
  if (bleCount == 0) memcpy(blePacket, &sampleIndex, 4);
  memcpy(blePacket + 5 + bleCount * CHANNELS * 2, values, CHANNELS * 2);
  if (++bleCount == BLE_SAMPLES) {
    blePacket[4] = bleCount;
    bleData->setValue(blePacket, 5 + bleCount * CHANNELS * 2);
    bleData->notify();
    bleCount = 0;
  }
}
#endif

void printHeader() {
  Serial.print(F("# easyexg fs="));
  Serial.print(FS);
  Serial.print(F(" bits="));
  Serial.print(ADC_BITS);
  Serial.print(F(" vcc=" VCC_TEXT " ch="));
  Serial.print(CHANNELS);
  Serial.print(F(" n="));
  Serial.println(sampleIndex);
}

void setup() {
  Serial.begin(115200);
#if defined(ESP32)
  analogReadResolution(ADC_BITS);
#endif
#if USE_BLE
  startBle();
#endif
  nextUs = micros();
}

void loop() {
  if ((int32_t)(micros() - nextUs) < 0) return;
  nextUs += PERIOD_US;
  // After a long stall, skip the lost samples and send a header at once, so the
  // bridge knows how many are missing.
  while ((int32_t)(micros() - nextUs) > (int32_t)(20 * PERIOD_US)) {
    nextUs += PERIOD_US;
    sampleIndex++;
    nextHeader = sampleIndex;
#if USE_BLE
    bleCount = 0;
#endif
  }

  if (sampleIndex >= nextHeader) {
    printHeader();
    nextHeader = sampleIndex + FS;
  }
  uint16_t values[CHANNELS];
  for (uint8_t i = 0; i < CHANNELS; i++) values[i] = analogRead(PINS[i]);
  for (uint8_t i = 0; i < CHANNELS; i++) {
    if (i) Serial.print(',');
    Serial.print(values[i]);
  }
  Serial.print('\n');
#if USE_BLE
  sendBle(values);
#endif
  sampleIndex++;
}

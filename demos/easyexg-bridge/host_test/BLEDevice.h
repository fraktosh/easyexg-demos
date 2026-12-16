// BLE stand-in: notifications are printed as "ble <hex>", the settings as "config <text>".
#pragma once
#include "Arduino.h"

struct BLE2902 {};
struct BLECharacteristic {
  static const uint32_t PROPERTY_READ = 1, PROPERTY_NOTIFY = 2;
  uint8_t data[512];
  size_t size = 0;
  void setValue(const char* text) { printf("config %s\n", text); }
  void setValue(uint8_t* p, size_t n) { memcpy(data, p, n); size = n; }
  void addDescriptor(BLE2902*) {}
  void notify() {
    printf("ble ");
    for (size_t i = 0; i < size; i++) printf("%02x", data[i]);
    printf("\n");
  }
};
struct BLEServer;
struct BLEServerCallbacks {
  virtual void onConnect(BLEServer*) {}
  virtual void onDisconnect(BLEServer*) {}
};
struct BLEService {
  BLECharacteristic* createCharacteristic(const char*, uint32_t) { return new BLECharacteristic(); }
  void start() {}
};
struct BLEServer {
  BLEServerCallbacks* callbacks = nullptr;
  void setCallbacks(BLEServerCallbacks* c) { callbacks = c; }
  BLEService* createService(const char*) { return new BLEService(); }
};
struct BLEAdvertising { void addServiceUUID(const char*) {} };
struct BLEDevice {
  static inline BLEServer server;
  static void init(const char*) {}
  static void setMTU(int) {}
  static BLEServer* createServer() { return &server; }
  static BLEAdvertising* getAdvertising() { static BLEAdvertising a; return &a; }
  static void startAdvertising() {}
};

// Just enough of the Arduino and ESP32 BLE interfaces to run the sketch on a PC.
// This checks the sketch's logic. It is not a build for a real board.
#pragma once
#include <cstdint>
#include <cstdio>
#include <cstring>

#define F(text) text
const uint8_t A0 = 0, A3 = 3;

// Time starts just before micros() wraps around, which happens every 71 minutes.
inline uint32_t fakeUs = 0xFFFFFFFFu - 300000u;
inline uint32_t micros() { return fakeUs += 8; }
inline int analogRead(uint8_t) { static int n = 0; fakeUs += 110; return n++ % 1000; }
inline void analogReadResolution(int) {}

struct FakeSerial {
  void begin(long) {}
  void print(const char* s) { fputs(s, stdout); }
  void print(char c) { putchar(c); }
  // Like Arduino's Print class: an unsigned char is printed as a number.
  void print(unsigned char v) { printf("%u", v); }
  void print(int v) { printf("%d", v); }
  void print(unsigned v) { printf("%u", v); }
  void println(unsigned v) { printf("%u\r\n", v); }
};
inline FakeSerial Serial;

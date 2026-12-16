// Runs the sketch for 4 simulated seconds, with a 0.5 s stall in the middle.
#include "Arduino.h"
#include "../firmware/easyexg_stream/easyexg_stream.ino"

int main() {
  setup();
#if USE_BLE
  BLEDevice::server.callbacks->onConnect(&BLEDevice::server);
#endif
  const uint32_t start = fakeUs;
  bool stalled = false;
  while (fakeUs - start < 4000000u) {
    loop();
    if (!stalled && fakeUs - start > 2100000u) {
      fakeUs += 500000u;
      stalled = true;
    }
  }
}

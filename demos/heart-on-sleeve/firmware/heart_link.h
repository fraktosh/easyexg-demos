/*
  Decoder for the packets of matrix_serial.py. Plain C99, no heap, no libraries.

  Call heart_link_push() for every byte from the UART or USB CDC. You can call it
  in the receive interrupt, if only one context calls it.

    static heart_link_t link;                      // zero-initialised
    switch (heart_link_push(&link, byte)) {
      case HEART_BEAT:   start_pulse(link.bpm);  break;
      case HEART_STATUS: show_signal(link.alive); break;
    }
*/
#ifndef HEART_LINK_H
#define HEART_LINK_H

#include <stdint.h>

enum { HEART_NONE = 0, HEART_BEAT = 1, HEART_STATUS = 2 };

typedef struct {
  uint8_t bpm;     /* smoothed heart rate, 0 = not known yet */
  uint16_t rr_ms;  /* time since the beat before, 0 = not known yet */
  uint8_t alive;   /* 1 = beats are arriving */
  /* private */
  uint8_t state, type, length, count, crc;
  uint8_t payload[8];
} heart_link_t;

static uint8_t heart_crc8(uint8_t crc, uint8_t byte) {
  crc ^= byte;
  for (int i = 0; i < 8; i++) crc = (uint8_t)(crc & 0x80 ? (crc << 1) ^ 0x07 : crc << 1);
  return crc;
}

/* Returns the type of a packet when its last byte arrives intact, else HEART_NONE. */
static int heart_link_push(heart_link_t *p, uint8_t byte) {
  switch (p->state) {
    case 0: /* start byte */
      if (byte == 0xA5) { p->state = 1; p->crc = 0; }
      return HEART_NONE;
    case 1: /* type */
      p->type = byte;
      p->crc = heart_crc8(p->crc, byte);
      p->state = 2;
      return HEART_NONE;
    case 2: /* length */
      p->length = byte;
      p->count = 0;
      p->crc = heart_crc8(p->crc, byte);
      p->state = byte > sizeof p->payload ? 0 : byte ? 3 : 4;
      return HEART_NONE;
    case 3: /* payload */
      p->payload[p->count++] = byte;
      p->crc = heart_crc8(p->crc, byte);
      if (p->count == p->length) p->state = 4;
      return HEART_NONE;
    default: /* checksum */
      p->state = 0;
      if (byte != p->crc) return HEART_NONE;
      if (p->type == HEART_BEAT && p->length == 3) {
        p->bpm = p->payload[0];
        p->rr_ms = (uint16_t)(p->payload[1] | p->payload[2] << 8);
        return HEART_BEAT;
      }
      if (p->type == HEART_STATUS && p->length == 1) {
        p->alive = p->payload[0];
        return HEART_STATUS;
      }
      return HEART_NONE; /* unknown type: skipped */
  }
}

#endif

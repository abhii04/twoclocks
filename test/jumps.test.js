import assert from 'node:assert/strict'
import { test } from 'node:test'
import { align } from '../src/align.js'
import { call, guest, recordWith } from './recordings.js'

const noop = () => {}

for (const lost of [0.35, -0.35]) {
  test(`separates a jump of ${lost} s from the drift`, () => {
    const track = recordWith(guest, { startsAt: 3, ppm: 80, seconds: 280, lostAt: 150, lost })
    const clock = align(call, track, noop)
    assert.equal(clock.segments.length, 2)
    assert.ok(Math.abs(clock.segments[1].offset - clock.segments[0].offset - lost) < 0.002)
    assert.ok(Math.abs(clock.segments[1].start - 147) < 1, `cut at ${clock.segments[1].start}`)
    assert.ok(Math.abs(clock.drift * 1e6 - 80) < 5, `drift ${clock.drift * 1e6}`)
  })
}

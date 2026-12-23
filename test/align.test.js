import assert from 'node:assert/strict'
import { test } from 'node:test'
import { align } from '../src/align.js'
import { RATE } from '../src/features.js'
import { babble, call, guest, recordWith } from './recordings.js'

const noop = () => {}

test('finds the start and the drift of one voice inside a mix', () => {
  const track = recordWith(guest, { startsAt: 12.345, ppm: 120, seconds: 270 })
  const clock = align(call, track, noop)
  assert.ok(Math.abs(clock.offset - 12.345) < 0.001, `offset ${clock.offset}`)
  assert.ok(Math.abs(clock.drift * 1e6 - 120) < 3, `drift ${clock.drift * 1e6}`)
  assert.equal(clock.segments.length, 1)
})

test('handles a track that starts before the call and has flipped polarity', () => {
  const track = recordWith(guest, { startsAt: -8, ppm: -60, seconds: 300 }).map((sample) => -sample)
  const clock = align(call, track, noop)
  assert.ok(Math.abs(clock.offset + 8) < 0.001, `offset ${clock.offset}`)
  assert.ok(Math.abs(clock.drift * 1e6 + 60) < 3, `drift ${clock.drift * 1e6}`)
})

test('refuses a recording of something else', () => {
  assert.equal(align(call, babble(200, 3), noop), null)
})

test('returns nothing for silence', () => {
  assert.equal(align(call, new Float32Array(100 * RATE), noop), null)
})

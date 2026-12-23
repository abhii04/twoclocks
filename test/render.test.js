import assert from 'node:assert/strict'
import { test } from 'node:test'
import { align } from '../src/align.js'
import { analysisCopy, RATE } from '../src/features.js'
import { planRuns, renderAligned } from '../src/render.js'
import { MemorySource, openWav } from '../src/wav.js'
import { call, guest, recordWith } from './recordings.js'

const noop = () => {}

test('the written file lines up with the call from start to end', async () => {
  const track = recordWith(guest, { startsAt: 5, ppm: 200, seconds: 280, lostAt: 120, lost: 0.5 })
  const clock = align(call, track, noop)
  const parts = []
  for await (const part of renderAligned(new MemorySource([track], RATE), clock, 300, noop)) parts.push(part)
  const written = await openWav(new Blob(parts))
  assert.equal(written.frames, 300 * RATE)
  const again = align(call, await analysisCopy(written, noop), noop)
  assert.equal(again.segments.length, 1)
  assert.ok(Math.abs(again.offset) < 0.001, `offset ${again.offset}`)
  assert.ok(Math.abs(again.drift * 1e6) < 3, `drift ${again.drift * 1e6}`)
})

test('runs never overlap when a jump goes backwards', () => {
  const runs = planRuns({ drift: 0, segments: [{ start: 0, offset: 0 }, { start: 10, offset: -2 }] }, 20000, 1000)
  assert.deepEqual(runs.map(({ first, end, position }) => [first, end, position]), [[0, 10000, 0], [10000, 20000, 12000]])
})

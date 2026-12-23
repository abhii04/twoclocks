import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resample } from '../src/resample.js'
import { encodeSamples, MemorySource, openWav, wavHeader } from '../src/wav.js'

const samples = [Float32Array.of(0, 0.5, -0.5, 0.25), Float32Array.of(-1, 0.125, 0, -0.75)]

for (const isFloat of [false, true]) {
  test(`${isFloat ? 'float' : '24-bit'} files survive a round trip`, async () => {
    const header = wavHeader({ channels: 2, sampleRate: 48000, frames: 4, isFloat })
    const wav = await openWav(new Blob([header, encodeSamples(samples, isFloat)]))
    assert.equal(wav.sampleRate, 48000)
    assert.equal(wav.isFloat, isFloat)
    assert.deepEqual(await wav.read(0, 4), samples)
    assert.deepEqual([...(await wav.read(-2, 4))[0]], [0, 0, 0, 0.5])
  })
}

test('reads to the end of the file when the recorder never wrote the size', async () => {
  const header = wavHeader({ channels: 1, sampleRate: 44100, frames: 0, isFloat: false })
  const wav = await openWav(new Blob([header, encodeSamples([samples[0]], false)]))
  assert.equal(wav.frames, 4)
})

test('clips instead of wrapping', async () => {
  const header = wavHeader({ channels: 1, sampleRate: 48000, frames: 2, isFloat: false })
  const wav = await openWav(new Blob([header, encodeSamples([Float32Array.of(1.5, -1.5)], false)]))
  const [[high, low]] = await wav.read(0, 2)
  assert.ok(high > 0.999 && low === -1)
})

test('returns null for anything that is not a WAV', async () => {
  assert.equal(await openWav(new Blob(['ID3'.padEnd(100)])), null)
})

test('resampling keeps a tone clean while shifting it by a fraction of a sample', async () => {
  const rate = 48000
  const tone = (position) => 0.5 * Math.sin((2 * Math.PI * 5000 * position) / rate)
  const source = new MemorySource([Float32Array.from({ length: 5000 }, (_, i) => tone(i))], rate)
  const step = 1 / 1.0001
  const [output] = await resample(source, 100.3, step, 4000)
  const worst = Math.max(...output.map((sample, i) => Math.abs(sample - tone(100.3 + i * step))))
  assert.ok(worst < 1e-4, `worst error ${worst}`)
})

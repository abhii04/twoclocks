import { fft } from './fft.js'
import { resample } from './resample.js'

export const RATE = 8000
export const FEATURE_HOP = 160
export const FEATURE_RATE = RATE / FEATURE_HOP

const FRAME = 256
const BAND_EDGES = [150, 300, 450, 650, 900, 1300, 1800, 2500, 3600].map((hz) => Math.round((hz * FRAME) / RATE))
const CHUNK = RATE * 20

// Mono, 8 kHz copy of a source: enough to time speech, small enough to keep in memory.
export async function analysisCopy(source, onProgress) {
  const step = source.sampleRate / RATE
  const length = Math.floor(source.frames / step)
  const mono = new Float32Array(length)
  for (let at = 0; at < length; at += CHUNK) {
    const channels = await resample(source, at * step, step, Math.min(CHUNK, length - at))
    for (const channel of channels) {
      for (let i = 0; i < channel.length; i++) mono[at + i] += channel[i] / channels.length
    }
    onProgress(Math.min(1, (at + CHUNK) / length))
  }
  return mono
}

// Loudness of eight frequency bands, 50 times a second, each relative to its own last second or so.
export function bandFeatures(signal) {
  const count = Math.max(0, Math.floor((signal.length - FRAME) / FEATURE_HOP) + 1)
  const bands = Array.from({ length: BAND_EDGES.length - 1 }, () => new Float32Array(count))
  const window = Float64Array.from({ length: FRAME }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME))
  const re = new Float64Array(FRAME)
  const im = new Float64Array(FRAME)
  for (let frame = 0; frame < count; frame++) {
    for (let i = 0; i < FRAME; i++) re[i] = signal[frame * FEATURE_HOP + i] * window[i]
    im.fill(0)
    fft(re, im)
    bands.forEach((band, b) => {
      let energy = 0
      for (let k = BAND_EDGES[b]; k < BAND_EDGES[b + 1]; k++) energy += re[k] * re[k] + im[k] * im[k]
      band[frame] = Math.log10(energy + 1e-4)
    })
  }
  for (const band of bands) removeSlowChanges(band)
  return bands
}

function removeSlowChanges(band) {
  const reach = FEATURE_RATE
  const original = band.slice()
  let sum = 0
  let size = 0
  for (let i = 0; i < Math.min(reach, original.length); i++, size++) sum += original[i]
  for (let i = 0; i < original.length; i++) {
    if (i + reach < original.length) { sum += original[i + reach]; size++ }
    if (i - reach - 1 >= 0) { sum -= original[i - reach - 1]; size-- }
    band[i] = original[i] - sum / size
  }
}

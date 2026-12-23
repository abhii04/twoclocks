import { RATE } from '../src/features.js'

function randomFrom(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296
    return seed / 4294967296
  }
}

// Speech-like test signal: syllables of changing pitch and colour, with pauses between phrases.
export function babble(seconds, seed) {
  const random = randomFrom(seed)
  const signal = new Float32Array(seconds * RATE)
  let at = 0
  while (at < signal.length) {
    const length = Math.round((0.08 + 0.2 * random()) * RATE)
    const pitch = 90 + 120 * random()
    const colour = 300 + 2200 * random()
    const loudness = 0.05 + 0.3 * random()
    for (let i = 0; i < length && at + i < signal.length; i++) {
      const phase = ((i * pitch) / RATE) % 1
      const voiced = Math.exp(-phase * 6) * Math.sin((2 * Math.PI * colour * phase) / pitch)
      signal[at + i] = loudness * Math.sin((Math.PI * i) / length) * (voiced + 0.2 * (random() - 0.5))
    }
    at += length + Math.round((random() < 0.15 ? 0.6 * random() : 0.02) * RATE)
  }
  return signal
}

// What a recorder with a different clock would have captured. `lost` drops audio at a time.
export function recordWith(signal, { startsAt, ppm, seconds, lostAt = Infinity, lost = 0 }) {
  const speed = 1 + ppm / 1e6
  return Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => {
    let time = startsAt + (i / RATE) * speed
    if (time >= lostAt) time += lost
    const position = time * RATE
    const whole = Math.floor(position)
    const [a, b, c, d] = [whole - 1, whole, whole + 1, whole + 2].map((n) => signal[n] ?? 0)
    const x = position - whole
    return b + 0.5 * x * (c - a + x * (2 * a - 5 * b + 4 * c - d + x * (3 * (b - c) + d - a)))
  })
}

const host = babble(300, 1)
export const guest = babble(300, 2)
export const call = host.map((sample, i) => sample + 0.8 * guest[i])

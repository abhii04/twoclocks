const HALF_TAPS = 16
const HALF_TAPS_DOWN = 8
const PHASES = 512
const kernels = new Map()

// Windowed-sinc kernel, tabulated at PHASES positions between two samples.
function kernelFor(cutoff, halfTaps) {
  if (!kernels.has(cutoff)) {
    const reach = Math.ceil(halfTaps / cutoff)
    const table = new Float32Array((PHASES + 1) * 2 * reach)
    for (let phase = 0; phase <= PHASES; phase++) {
      let sum = 0
      const row = phase * 2 * reach
      for (let tap = 0; tap < 2 * reach; tap++) {
        const x = tap - reach + 1 - phase / PHASES
        const sinc = x === 0 ? 1 : Math.sin(Math.PI * cutoff * x) / (Math.PI * cutoff * x)
        const window = Math.abs(x) >= reach ? 0 : 0.42 + 0.5 * Math.cos((Math.PI * x) / reach) + 0.08 * Math.cos((2 * Math.PI * x) / reach)
        table[row + tap] = sinc * window
        sum += sinc * window
      }
      for (let tap = 0; tap < 2 * reach; tap++) table[row + tap] /= sum
    }
    kernels.set(cutoff, { reach, table })
  }
  return kernels.get(cutoff)
}

// Reads `count` samples at source positions start, start + step, start + 2 * step, ...
// Positions are in source frames and may be fractional. Outside the source is silence.
export async function resample(source, start, step, count) {
  // Going down in rate is only for analysis, where a shorter filter is good enough.
  const { reach, table } = step > 1.01 ? kernelFor(0.92 / step, HALF_TAPS_DOWN) : kernelFor(1, HALF_TAPS)
  const first = Math.floor(start) - reach + 1
  const last = Math.floor(start + step * (count - 1)) + reach
  const input = await source.read(first, last - first + 1)
  return input.map((channel) => {
    const output = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      const position = start + i * step
      const whole = Math.floor(position)
      const phase = (position - whole) * PHASES
      const row = Math.floor(phase)
      const blend = phase - row
      const a = row * 2 * reach
      const b = a + 2 * reach
      const base = whole - reach + 1 - first
      let near = 0
      for (let tap = 0; tap < 2 * reach; tap++) near += channel[base + tap] * table[a + tap]
      if (blend === 0) {
        output[i] = near
        continue
      }
      let next = 0
      for (let tap = 0; tap < 2 * reach; tap++) next += channel[base + tap] * table[b + tap]
      output[i] = near + (next - near) * blend
    }
    return output
  })
}

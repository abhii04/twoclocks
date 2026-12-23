import { resample } from './resample.js'
import { encodeSamples, wavHeader } from './wav.js'

const BLOCK = 1 << 18
const FADE_SECONDS = 0.004

// Splits the output into runs that each read the track at a steady speed.
// Between runs there is silence where the track lost audio.
export function planRuns({ drift, segments }, frames, sampleRate) {
  const speed = 1 + drift
  return segments
    .map(({ start, offset }, i) => {
      const nextStart = segments[i + 1]?.start
      const from = i === 0 ? 0 : Math.max(start * speed + offset, segments[i - 1].offset + start * speed)
      const until = nextStart === undefined ? Infinity : nextStart * speed + offset
      const first = Math.max(0, Math.round(from * sampleRate))
      const end = Math.min(frames, Math.round(until * sampleRate))
      return { first, end, position: (first - offset * sampleRate) / speed, step: 1 / speed }
    })
    .filter((run) => run.end > run.first)
}

// Yields the parts of a WAV that starts and ends with the reference.
export async function* renderAligned(source, clock, referenceSeconds, onProgress) {
  const { sampleRate, channels, isFloat } = source
  const frames = Math.round(referenceSeconds * sampleRate)
  yield wavHeader({ channels, sampleRate, frames, isFloat })
  const runs = planRuns(clock, frames, sampleRate)
  const fade = Math.round(FADE_SECONDS * sampleRate)

  for (let at = 0; at < frames; at += BLOCK) {
    const count = Math.min(BLOCK, frames - at)
    const block = Array.from({ length: channels }, () => new Float32Array(count))
    for (const run of runs) {
      const first = Math.max(at, run.first)
      const end = Math.min(at + count, run.end)
      if (end <= first) continue
      const audio = await resample(source, run.position + (first - run.first) * run.step, run.step, end - first)
      audio.forEach((channel, c) => {
        if (runs.length > 1) fadeEdges(channel, first, run, fade)
        block[c].set(channel, first - at)
      })
    }
    yield encodeSamples(block, isFloat)
    onProgress((at + count) / frames)
  }
}

function fadeEdges(channel, first, run, fade) {
  for (let i = 0; i < channel.length; i++) {
    const fromEdge = Math.min(first + i - run.first, run.end - 1 - first - i)
    if (fromEdge < fade) channel[i] *= fromEdge / fade
  }
}

import { fft, inverseFft, nextPowerOfTwo } from './fft.js'
import { bandFeatures, FEATURE_RATE, RATE } from './features.js'

const ANCHOR_SECONDS = 40
const ANCHORS = 24
const MAX_JUMP_SECONDS = 30
const WINDOW_SECONDS = 7
const MIN_SPAN_FOR_DRIFT = 60
const OUTLIER = 0.04
const JUMP_PENALTY = 0.09
const MIN_JUMP = 0.03

// Offsets are in seconds: a sound at time u in the track is at u + offset in the reference.
// Returns { offset, drift, segments, points, scatter }, or null when the recordings do not match.
export function align(reference, track, onProgress) {
  const anchors = findAnchors(bandFeatures(reference), bandFeatures(track), (done) => onProgress(done * 0.5))
  if (!anchors) return null
  const points = measureOffsets(reference, track, anchors, (done) => onProgress(0.5 + done * 0.5))
  if (points.length < 3) return null
  return fitClock(points, (before, after, from, to) => findCut(reference, track, before, after, from, to))
}

// Finds long stretches of the track in the whole reference, then keeps the ones that agree.
function findAnchors(reference, track, onProgress) {
  const trackFrames = track[0].length
  const length = Math.min(ANCHOR_SECONDS * FEATURE_RATE, trackFrames)
  const count = Math.max(1, Math.min(ANCHORS, Math.floor((2 * trackFrames) / length) - 1))
  const size = nextPowerOfTwo(reference[0].length + length)
  const spectra = reference.map((band) => {
    const re = new Float64Array(size)
    const im = new Float64Array(size)
    re.set(band)
    fft(re, im)
    return { re, im }
  })
  const energyBefore = new Float64Array(reference[0].length + 1)
  for (let i = 0; i < reference[0].length; i++) {
    energyBefore[i + 1] = energyBefore[i] + reference.reduce((sum, band) => sum + band[i] ** 2, 0)
  }

  const found = []
  for (let n = 0; n < count; n++) {
    const start = count === 1 ? 0 : Math.round((n * (trackFrames - length)) / (count - 1))
    const match = matchStretch(spectra, energyBefore, track, start, length, size)
    if (match) found.push({ time: (start + length / 2) / FEATURE_RATE, offset: (match.lag - start) / FEATURE_RATE, score: match.score })
    onProgress((n + 1) / count)
  }

  let best = []
  for (const candidate of found) {
    const agreeing = found.filter((other) => Math.abs(other.offset - candidate.offset) < MAX_JUMP_SECONDS / 2)
    if (total(agreeing) > total(best)) best = agreeing
  }
  const needed = count < 4 ? 1 : 2
  return best.length >= needed ? best : null
}

function total(anchors) {
  return anchors.reduce((sum, anchor) => sum + anchor.score, 0)
}

function matchStretch(spectra, energyBefore, track, start, length, size) {
  const sumRe = new Float64Array(size)
  const sumIm = new Float64Array(size)
  let energy = 0
  track.forEach((band, b) => {
    const re = new Float64Array(size)
    const im = new Float64Array(size)
    for (let i = 0; i < length; i++) {
      re[i] = band[start + i]
      energy += re[i] * re[i]
    }
    fft(re, im)
    const other = spectra[b]
    for (let k = 0; k < size; k++) {
      sumRe[k] += other.re[k] * re[k] + other.im[k] * im[k]
      sumIm[k] += other.im[k] * re[k] - other.re[k] * im[k]
    }
  })
  if (energy === 0) return null
  inverseFft(sumRe, sumIm)

  const referenceFrames = energyBefore.length - 1
  const scoreAt = (lag) => {
    const covered = energyBefore[Math.min(referenceFrames, lag + length)] - energyBefore[Math.max(0, lag)]
    // Stretches that barely overlap the reference would otherwise score well by luck.
    const floor = 0.25 * energyBefore[referenceFrames] * Math.min(1, length / referenceFrames)
    return sumRe[(lag + size) % size] / size / Math.sqrt(energy * Math.max(covered, floor))
  }
  let best = { lag: 0, score: -Infinity }
  for (let lag = 1 - length; lag < referenceFrames; lag++) {
    const score = scoreAt(lag)
    if (score > best.score) best = { lag, score }
  }
  let runnerUp = 0
  for (let lag = 1 - length; lag < referenceFrames; lag++) {
    if (Math.abs(lag - best.lag) > FEATURE_RATE) runnerUp = Math.max(runnerUp, scoreAt(lag))
  }
  return best.score > 0.2 && best.score > 1.25 * runnerUp ? best : null
}

// Times short windows of the track against the reference, to a fraction of a sample.
function measureOffsets(reference, track, anchors, onProgress) {
  const length = WINDOW_SECONDS * RATE
  const duration = track.length / RATE
  const hop = Math.max(3, duration / 400)
  const starts = []
  for (let time = 0; time + WINDOW_SECONDS <= duration; time += hop) starts.push(Math.round(time * RATE))
  const levels = starts.map((start) => rms(track, start, length))
  const speaking = [...levels].sort((a, b) => b - a)[Math.floor(levels.length / 10)] * 0.1

  const points = []
  starts.forEach((start, i) => {
    onProgress((i + 1) / starts.length)
    if (!levels[i] || levels[i] < speaking) return
    const time = (start + length / 2) / RATE
    const before = anchors.findLast((anchor) => anchor.time <= time) ?? anchors[0]
    const after = anchors.find((anchor) => anchor.time >= time) ?? anchors.at(-1)
    const from = Math.min(before.offset, after.offset) - 0.5
    const to = Math.max(before.offset, after.offset) + 0.5
    const lag = matchWindow(reference, track, start, length, start + Math.round(from * RATE), Math.round((to - from) * RATE))
    if (lag !== null) points.push({ time, offset: (Math.round(from * RATE) + lag) / RATE })
  })
  return points
}

function rms(signal, start, length) {
  let sum = 0
  for (let i = start; i < start + length; i++) sum += signal[i] ** 2
  return Math.sqrt(sum / length)
}

// Partly whitened correlation: speech repeats itself every few milliseconds, whitening keeps the true peak on top.
function matchWindow(reference, track, start, length, from, range) {
  const size = nextPowerOfTwo(length + range)
  const aRe = new Float64Array(size)
  const aIm = new Float64Array(size)
  const bRe = new Float64Array(size)
  const bIm = new Float64Array(size)
  for (let i = 0; i < length + range; i++) aRe[i] = reference[from + i] ?? 0
  for (let i = 0; i < length; i++) bRe[i] = track[start + i]
  fft(aRe, aIm)
  fft(bRe, bIm)
  const low = (150 / RATE) * size
  const high = (3400 / RATE) * size
  for (let k = 0; k < size; k++) {
    const frequency = Math.min(k, size - k)
    const re = aRe[k] * bRe[k] + aIm[k] * bIm[k]
    const im = aIm[k] * bRe[k] - aRe[k] * bIm[k]
    const weight = frequency < low || frequency > high ? 0 : 1 / (Math.hypot(re, im) ** 0.7 + 1e-12)
    aRe[k] = re * weight
    aIm[k] = im * weight
  }
  inverseFft(aRe, aIm)

  // Some interfaces flip polarity, so a strong negative peak counts too.
  let peak = 1
  let energy = 0
  for (let lag = 1; lag < range; lag++) {
    energy += aRe[lag] ** 2
    if (Math.abs(aRe[lag]) > Math.abs(aRe[peak])) peak = lag
  }
  if (Math.abs(aRe[peak]) < 8 * Math.sqrt(energy / range)) return null
  const [left, middle, right] = [aRe[peak - 1], aRe[peak], aRe[peak + 1]].map(Math.abs)
  const curve = left - 2 * middle + right
  return peak + (curve === 0 ? 0 : (0.5 * (left - right)) / curve)
}

// One clock speed for the whole track, and a new offset wherever audio was lost.
export function fitClock(points, cutBetween) {
  const span = points.at(-1).time - points[0].time
  const canSeeDrift = span >= MIN_SPAN_FOR_DRIFT
  let drift = canSeeDrift ? typicalSlope(points, span) : 0
  let levels
  for (let pass = 0; pass < 4; pass++) {
    levels = findLevels(points.map((point) => point.offset - drift * point.time))
    if (canSeeDrift) drift += remainingSlope(points, levels, drift)
  }

  const segments = []
  points.forEach((point, i) => {
    if (i === 0 || levels[i] !== levels[i - 1]) segments.push({ points: [] })
    segments.at(-1).points.push(point)
  })
  const fitted = segments.map(({ points: own }) => ({
    offset: median(own.map((point) => point.offset - drift * point.time)),
    firstTime: own[0].time,
    lastTime: own.at(-1).time,
  }))
  const kept = [{ start: 0, offset: fitted[0].offset }]
  for (let i = 1; i < fitted.length; i++) {
    const before = kept.at(-1).offset
    const after = fitted[i].offset
    if (Math.abs(after - before) < MIN_JUMP) continue
    const start = cutBetween((time) => before + drift * time, (time) => after + drift * time, fitted[i - 1].lastTime, fitted[i].firstTime)
    kept.push({ start, offset: after })
  }

  const residuals = points.map((point) => Math.abs(point.offset - offsetAt({ drift, segments: kept }, point.time)))
  return { offset: kept[0].offset, drift, canSeeDrift, segments: kept, points, scatter: median(residuals) }
}

export function offsetAt({ drift, segments }, time) {
  return segments.findLast((segment) => segment.start <= time).offset + drift * time
}

function typicalSlope(points, span) {
  const slopes = []
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const gap = points[j].time - points[i].time
      if (gap >= span / 8 && gap <= span / 3) slopes.push((points[j].offset - points[i].offset) / gap)
    }
  }
  return slopes.length ? median(slopes) : 0
}

function remainingSlope(points, levels, drift) {
  const errors = points.map((point, i) => Math.abs(point.offset - drift * point.time - levels[i]))
  const trusted = Math.min(OUTLIER, Math.max(0.001, 4 * median(errors)))
  const groups = new Map()
  points.forEach((point, i) => {
    const residual = point.offset - drift * point.time
    if (errors[i] > trusted) return
    if (!groups.has(levels[i])) groups.set(levels[i], [])
    groups.get(levels[i]).push([point.time, residual])
  })
  let top = 0
  let bottom = 0
  for (const group of groups.values()) {
    const meanTime = group.reduce((sum, [time]) => sum + time, 0) / group.length
    const meanResidual = group.reduce((sum, [, residual]) => sum + residual, 0) / group.length
    for (const [time, residual] of group) {
      top += (time - meanTime) * (residual - meanResidual)
      bottom += (time - meanTime) ** 2
    }
  }
  return bottom ? top / bottom : 0
}

// Cheapest path through constant levels: a jump has to explain several windows to be worth its price.
function findLevels(residuals) {
  const count = residuals.length
  let costs = new Float64Array(count)
  const cameFrom = []
  residuals.forEach((residual, i) => {
    let cheapest = 0
    for (let level = 1; level < count; level++) if (costs[level] < costs[cheapest]) cheapest = level
    const next = new Float64Array(count)
    const from = new Int32Array(count)
    for (let level = 0; level < count; level++) {
      const jump = i > 0 && costs[cheapest] + JUMP_PENALTY < costs[level]
      from[level] = jump ? cheapest : level
      next[level] = costs[from[level]] + (jump ? JUMP_PENALTY : 0) + Math.min(OUTLIER, Math.abs(residual - residuals[level]))
    }
    costs = next
    cameFrom.push(from)
  })
  let level = costs.indexOf(Math.min(...costs))
  const path = new Array(count)
  for (let i = count - 1; i >= 0; i--) {
    path[i] = residuals[level]
    level = cameFrom[i][level]
  }
  return path
}

// Walks the gap between two windows and picks the moment where the old offset stops matching.
function findCut(reference, track, before, after, from, to) {
  const frame = RATE / 10
  const start = Math.max(0, Math.round((from - WINDOW_SECONDS / 2) * RATE))
  const end = Math.min(track.length, Math.round((to + WINDOW_SECONDS / 2) * RATE))
  let balance = 0
  let best = { balance: 0, at: start }
  for (let at = start; at + frame <= end; at += frame) {
    const time = at / RATE
    balance += similarity(reference, track, at, frame, before(time)) - similarity(reference, track, at, frame, after(time))
    if (balance > best.balance) best = { balance, at: at + frame }
  }
  return best.at / RATE
}

// Energy-weighted correlation at one offset, allowing half a millisecond of play.
function similarity(reference, track, at, frame, offset) {
  const centre = at + Math.round(offset * RATE)
  let best = 0
  for (let shift = centre - 4; shift <= centre + 4; shift++) {
    let product = 0
    let own = 0
    let other = 0
    for (let i = 0; i < frame; i++) {
      const a = track[at + i]
      const b = reference[shift + i] ?? 0
      product += a * b
      own += a * a
      other += b * b
    }
    if (own && other) best = Math.max(best, Math.abs(product) / Math.sqrt(other))
  }
  return best
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

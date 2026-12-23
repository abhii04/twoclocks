import { offsetAt } from './align.js'

const SVG = 'http://www.w3.org/2000/svg'
const HEIGHT = 190
const MARGIN = { top: 14, right: 12, bottom: 34, left: 58 }

function element(name, attributes, text) {
  const node = document.createElementNS(SVG, name)
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value)
  if (text !== undefined) node.textContent = text
  return node
}

function ticks(low, high, target, steps) {
  const step = steps.find((candidate) => (high - low) / candidate <= target) ?? steps.at(-1)
  const values = []
  for (let value = Math.ceil(low / step) * step; value <= high + 1e-9; value += step) values.push(value)
  return values
}

const TIME_STEPS = [5, 10, 30, 60, 300, 600, 1200, 1800, 3600, 7200]
const MS_STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]

export function formatTime(seconds) {
  const whole = Math.max(0, Math.round(seconds))
  const [h, m, s] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60]
  const pad = (n) => String(n).padStart(2, '0')
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

// How far out of line the track would be, over time, if only its start were matched.
export function drawSlip(clock, trackSeconds, width) {
  const slip = (time, offset) => (offset - clock.offset) * 1000
  const lines = clock.segments.map((segment, i) => {
    const from = segment.start
    const to = clock.segments[i + 1]?.start ?? trackSeconds
    const single = { drift: clock.drift, segments: [{ start: 0, offset: segment.offset }] }
    return [[from, slip(from, offsetAt(single, from))], [to, slip(to, offsetAt(single, to))]]
  })
  const values = lines.flat().map(([, value]) => value).concat(0)
  const spread = Math.max(1, Math.max(...values) - Math.min(...values))
  const low = Math.min(...values) - spread * 0.12
  const high = Math.max(...values) + spread * 0.12

  const right = width - MARGIN.right
  const bottom = HEIGHT - MARGIN.bottom
  const x = (time) => MARGIN.left + (time / trackSeconds) * (right - MARGIN.left)
  const y = (value) => bottom - ((value - low) / (high - low)) * (bottom - MARGIN.top)

  const svg = element('svg', { width, height: HEIGHT, viewBox: `0 0 ${width} ${HEIGHT}`, role: 'img' })
  svg.append(element('title', {}, 'Milliseconds out of line over the recording if only the start were matched'))
  for (const value of ticks(low, high, 4, MS_STEPS)) {
    svg.append(element('line', { class: value === 0 ? 'zero' : 'grid', x1: MARGIN.left, x2: right, y1: y(value), y2: y(value) }))
    svg.append(element('text', { x: MARGIN.left - 8, y: y(value) + 4, 'text-anchor': 'end' }, `${+value.toFixed(1)} ms`))
  }
  for (const time of ticks(0, trackSeconds, width < 480 ? 4 : 7, TIME_STEPS)) {
    const anchor = time === 0 ? 'start' : right - x(time) < 20 ? 'end' : 'middle'
    svg.append(element('text', { x: x(time), y: HEIGHT - 10, 'text-anchor': anchor }, formatTime(time)))
  }
  for (const point of clock.points) {
    const value = slip(point.time, point.offset)
    if (value > low && value < high) svg.append(element('circle', { cx: x(point.time), cy: y(value), r: 2 }))
  }
  for (const [[x1, y1], [x2, y2]] of lines) {
    svg.append(element('line', { class: 'fit', x1: x(x1), y1: y(y1), x2: x(x2), y2: y(y2) }))
  }
  return svg
}

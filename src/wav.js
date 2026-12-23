const PCM = 1
const FLOAT = 3
const EXTENSIBLE = 0xfffe

const readers = {
  pcm16: (view, at) => view.getInt16(at, true) / 0x8000,
  pcm24: (view, at) => (view.getUint16(at, true) | (view.getInt8(at + 2) << 16)) / 0x800000,
  pcm32: (view, at) => view.getInt32(at, true) / 0x80000000,
  float32: (view, at) => view.getFloat32(at, true),
}

function tag(view, at) {
  return String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3))
}

// Opens a WAV without loading it, so an hour of audio does not have to fit in memory.
// Returns null when the file is not a WAV this can read.
export async function openWav(file) {
  if (file.size < 44) return null
  const head = new DataView(await file.slice(0, 12).arrayBuffer())
  if (!['RIFF', 'RF64'].includes(tag(head, 0)) || tag(head, 8) !== 'WAVE') return null

  let format = null
  let at = 12
  while (at + 8 <= file.size) {
    const chunk = new DataView(await file.slice(at, at + 48).arrayBuffer())
    const id = tag(chunk, 0)
    const size = chunk.getUint32(4, true)
    if (id === 'fmt ') {
      let code = chunk.getUint16(8, true)
      if (code === EXTENSIBLE) code = chunk.getUint16(32, true)
      format = {
        code,
        channels: chunk.getUint16(10, true),
        sampleRate: chunk.getUint32(12, true),
        bits: chunk.getUint16(22, true),
      }
    }
    if (id === 'data') {
      if (!format) return null
      const reader = readers[`${{ [PCM]: 'pcm', [FLOAT]: 'float' }[format.code]}${format.bits}`]
      if (!reader || !format.channels || !format.sampleRate) return null
      // Recorders that crash, and files over 4 GB, leave a wrong size here. Trust the file instead.
      const available = file.size - at - 8
      const bytes = size === 0 || size > available ? available : size
      return new WavSource(file, at + 8, bytes, format, reader)
    }
    at += 8 + size + (size % 2)
  }
  return null
}

class WavSource {
  constructor(file, dataStart, bytes, { channels, sampleRate, bits, code }, readSample) {
    this.file = file
    this.dataStart = dataStart
    this.channels = channels
    this.sampleRate = sampleRate
    this.bytesPerSample = bits / 8
    this.isFloat = code === FLOAT
    this.frames = Math.floor(bytes / (channels * this.bytesPerSample))
    this.readSample = readSample
  }

  async read(start, count) {
    const output = Array.from({ length: this.channels }, () => new Float32Array(count))
    const from = Math.max(0, start)
    const to = Math.min(this.frames, start + count)
    if (to <= from) return output
    const frameBytes = this.channels * this.bytesPerSample
    const slice = this.file.slice(this.dataStart + from * frameBytes, this.dataStart + to * frameBytes)
    const view = new DataView(await slice.arrayBuffer())
    for (let channel = 0; channel < this.channels; channel++) {
      let at = channel * this.bytesPerSample
      for (let i = from - start; i < to - start; i++, at += frameBytes) output[channel][i] = this.readSample(view, at)
    }
    return output
  }
}

export class MemorySource {
  isFloat = false

  constructor(data, sampleRate) {
    this.data = data
    this.sampleRate = sampleRate
    this.channels = data.length
    this.frames = data[0].length
  }

  async read(start, count) {
    const from = Math.max(0, start)
    return this.data.map((channel) => {
      const output = new Float32Array(count)
      if (start + count > from) output.set(channel.subarray(from, start + count), from - start)
      return output
    })
  }
}

export function wavHeader({ channels, sampleRate, frames, isFloat }) {
  const bytesPerSample = isFloat ? 4 : 3
  const dataBytes = frames * channels * bytesPerSample
  if (dataBytes > 0xffffffff - 36) throw new Error('The aligned file would be over 4 GB, which WAV cannot hold.')
  const view = new DataView(new ArrayBuffer(44))
  const write = (at, text) => [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  write(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  write(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, isFloat ? FLOAT : PCM, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * channels * bytesPerSample, true)
  view.setUint16(32, channels * bytesPerSample, true)
  view.setUint16(34, bytesPerSample * 8, true)
  write(36, 'data')
  view.setUint32(40, dataBytes, true)
  return view.buffer
}

export function encodeSamples(data, isFloat) {
  const frames = data[0].length
  const channels = data.length
  const bytesPerSample = isFloat ? 4 : 3
  const view = new DataView(new ArrayBuffer(frames * channels * bytesPerSample))
  let at = 0
  for (let i = 0; i < frames; i++) {
    for (let channel = 0; channel < channels; channel++, at += bytesPerSample) {
      if (isFloat) {
        view.setFloat32(at, data[channel][i], true)
      } else {
        const value = Math.max(-0x800000, Math.min(0x7fffff, Math.round(data[channel][i] * 0x800000)))
        view.setUint16(at, value & 0xffff, true)
        view.setInt8(at + 2, value >> 16)
      }
    }
  }
  return view.buffer
}

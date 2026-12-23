import { align } from './align.js'
import { analysisCopy } from './features.js'
import { renderAligned } from './render.js'
import { MemorySource, openWav } from './wav.js'

const tracks = new Map()
let referenceSeconds = 0

async function openSource({ file, decoded }) {
  return decoded ? new MemorySource(decoded.data, decoded.sampleRate) : openWav(file)
}

async function alignAll({ reference, inputs }) {
  tracks.clear()
  const referenceSource = await openSource(reference)
  referenceSeconds = referenceSource.frames / referenceSource.sampleRate
  const referenceCopy = await analysisCopy(referenceSource, (done) => postMessage({ type: 'reading', done }))
  for (const { id, ...input } of inputs) {
    const source = await openSource(input)
    const progress = (done) => postMessage({ type: 'progress', id, done })
    const copy = await analysisCopy(source, (done) => progress(done * 0.4))
    const clock = align(referenceCopy, copy, (done) => progress(0.4 + done * 0.6))
    if (clock) tracks.set(id, { source, clock })
    postMessage({ type: 'aligned', id, clock, trackSeconds: source.frames / source.sampleRate, referenceSeconds })
  }
  postMessage({ type: 'done' })
}

async function render({ id }) {
  const { source, clock } = tracks.get(id)
  const parts = []
  for await (const part of renderAligned(source, clock, referenceSeconds, (done) => postMessage({ type: 'saving', id, done }))) {
    // Blobs can live on disk, so an hour of audio does not pile up in memory.
    parts.push(new Blob([part]))
  }
  postMessage({ type: 'saved', id, blob: new Blob(parts, { type: 'audio/wav' }) })
}

const jobs = { align: alignAll, render }

onmessage = async ({ data }) => {
  try {
    await jobs[data.type](data)
  } catch (error) {
    postMessage({ type: 'failed', id: data.id, message: error.message })
  }
}

import { offsetAt } from './align.js'
import { RATE } from './features.js'
import { drawSlip, formatTime } from './plot.js'
import { openWav } from './wav.js'

const LOOSE_MATCH = 0.01
const DECODE_RATE = 48000

const $ = (id) => document.getElementById(id)
const tracks = new Map()
let reference = null
// The worker keeps the matched tracks for saving. `worker` is only set while it is busy.
let aligner = null
let worker = null
let nextId = 1
let changed = false

const resized = new ResizeObserver((entries) => {
  for (const { target, contentRect } of entries) {
    const track = tracks.get(Number(target.dataset.id))
    if (track?.report && contentRect.width) target.replaceChildren(drawSlip(track.report.clock, track.report.trackSeconds, contentRect.width))
  }
})

function addFiles(kind, files) {
  if (worker || !files.length) return
  if (kind === 'reference') {
    reference = files[0]
    const item = document.createElement('li')
    item.className = 'file-name'
    item.textContent = reference.name
    $('reference-list').replaceChildren(item)
    $('reference-choose').textContent = 'Choose a different recording'
    for (const track of tracks.values()) clearResult(track)
  } else {
    for (const file of files) addTrack(file)
  }
  changed = true
  $('status').textContent = ''
  updateControls()
}

function addTrack(file) {
  const id = nextId++
  const item = $('track-template').content.firstElementChild.cloneNode(true)
  const part = (name) => item.querySelector(name)
  part('.file-name').textContent = file.name
  part('.remove').ariaLabel = `Remove ${file.name}`
  part('.remove').onclick = () => {
    tracks.delete(id)
    item.remove()
    $('track-input').focus()
    updateControls()
  }
  part('.save').onclick = () => save(id)
  part('.plot').dataset.id = id
  resized.observe(part('.plot'))
  tracks.set(id, { file, part, report: null })
  $('track-list').append(item)
}

function clearResult({ part }) {
  part('.result').hidden = true
  part('.problem').hidden = true
  part('progress').hidden = true
}

function updateControls(activity = null) {
  const busy = activity !== null
  $('run').disabled = activity === 'saving' || (!busy && !(changed && reference && tracks.size))
  $('run').textContent = activity === 'aligning' ? 'Stop' : 'Line up tracks'
  $('reference-input').disabled = $('track-input').disabled = busy
  $('track-choose').textContent = tracks.size ? 'Add more tracks' : 'Choose tracks'
  for (const { part } of tracks.values()) {
    part('.remove').disabled = busy
    part('.save').disabled = busy
  }
}

// WAV files are read piece by piece in the worker. Everything else goes through the browser's decoder.
async function prepare(file, sampleRate) {
  if (await openWav(file)) return { file }
  try {
    const audio = await new OfflineAudioContext(1, 1, sampleRate).decodeAudioData(await file.arrayBuffer())
    const data = Array.from({ length: audio.numberOfChannels }, (_, channel) => audio.getChannelData(channel))
    return { decoded: { data, sampleRate } }
  } catch {
    throw new Error(`This browser cannot read ${file.name}. Convert it to WAV and try again.`)
  }
}

function stop() {
  aligner.terminate()
  for (const track of tracks.values()) clearResult(track)
  finish('Stopped')
}

async function run() {
  aligner?.terminate()
  aligner = worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
  const mine = worker
  worker.onmessage = ({ data }) => handlers[data.type](data)
  worker.onerror = () => handlers.failed({ message: 'Something went wrong while reading the files.' })
  for (const track of tracks.values()) {
    clearResult(track)
    track.report = null
  }
  updateControls('aligning')
  $('status').textContent = 'Reading the call'
  try {
    const call = await prepare(reference, RATE)
    const inputs = []
    for (const [id, { file }] of tracks) inputs.push({ id, ...(await prepare(file, DECODE_RATE)) })
    if (worker !== mine) return
    const buffers = [call, ...inputs].flatMap(({ decoded }) => decoded?.data.map((channel) => channel.buffer) ?? [])
    worker.postMessage({ type: 'align', reference: call, inputs }, buffers)
  } catch (error) {
    if (worker === mine) handlers.failed({ message: error.message })
  }
}

function save(id) {
  const { part } = tracks.get(id)
  worker = aligner
  updateControls('saving')
  part('progress').hidden = false
  part('progress').value = 0
  $('status').textContent = `Writing ${tracks.get(id).file.name}`
  worker.postMessage({ type: 'render', id })
}

function finish(message) {
  worker = null
  for (const { part } of tracks.values()) part('progress').hidden = true
  $('status').textContent = message
  updateControls()
}

const handlers = {
  reading({ done }) {
    $('status').textContent = `Reading the call, ${Math.round(done * 100)}%`
  },
  progress({ id, done }) {
    const { part, file } = tracks.get(id)
    part('progress').hidden = false
    part('progress').value = done
    $('status').textContent = `Matching ${file.name}`
  },
  aligned({ id, ...report }) {
    const track = tracks.get(id)
    track.part('progress').hidden = true
    if (report.clock) showResult(track, report)
    else showProblem(track, 'Could not find this voice in the call. Check that both files are from the same conversation.')
  },
  done() {
    changed = false
    const matched = [...tracks.values()].filter((track) => track.report).length
    finish(`${matched} of ${tracks.size} ${tracks.size === 1 ? 'track' : 'tracks'} lined up`)
  },
  saving({ id, done }) {
    tracks.get(id).part('progress').value = done
  },
  saved({ id, blob }) {
    const name = `${tracks.get(id).file.name.replace(/\.[^.]+$/, '')} aligned.wav`
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = name
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 60000)
    finish(`Saved ${name}`)
  },
  failed({ message }) {
    finish(message)
  },
}

function showProblem({ part }, message) {
  part('.problem').textContent = message
  part('.problem').hidden = false
}

function showResult(track, report) {
  track.report = report
  const { part } = track
  const { clock, trackSeconds } = report
  part('.finding').textContent = describeDrift(clock, trackSeconds)
  part('.notes').replaceChildren(...describeDetails(clock).map((text) => {
    const item = document.createElement('li')
    item.textContent = text
    return item
  }))
  part('.result').hidden = false
  if (clock.scatter > LOOSE_MATCH) {
    showProblem(track, `The timing in the call wanders by about ${Math.round(clock.scatter * 1000)} ms, so check this one by ear before you use it.`)
  }
}

function describeDrift({ drift, canSeeDrift, segments }, trackSeconds) {
  const jumps = segments.length - 1
  const jumping = jumps === 1 ? 'jumps once' : `jumps ${jumps} times`
  if (!canSeeDrift) return 'Lined up at the start. The match is too short to measure drift.'
  const slip = Math.abs(drift * trackSeconds * 1000)
  if (slip < 1 && !jumps) return 'Lined up. This track does not drift.'
  if (slip < 1) return `Does not drift, but ${jumping}. The saved file corrects it.`
  const drifting = `Drifts ${slip < 10 ? slip.toFixed(1) : Math.round(slip)} ms by the end`
  return jumps ? `${drifting} and ${jumping}. The saved file corrects both.` : `${drifting}. The saved file corrects it.`
}

function describeDetails(clock) {
  const { offset, drift, canSeeDrift, segments } = clock
  const details = [`Starts ${Math.abs(offset).toFixed(3)} s ${offset < 0 ? 'before' : 'after'} the call.`]
  if (canSeeDrift && Math.abs(drift) >= 1e-7) details.push(`Its clock ran ${Math.abs(drift * 1e6).toFixed(1)} parts per million ${drift < 0 ? 'fast' : 'slow'} against the call.`)
  segments.slice(1).forEach((segment, i) => {
    const change = segment.offset - segments[i].offset
    const at = formatTime(offsetAt(clock, segment.start) + segment.start)
    const length = `${Math.abs(change).toFixed(3)} s`
    details.push(change > 0
      ? `Audio is missing around ${at}. The saved file has ${length} of silence there.`
      : `The call is missing audio around ${at}. The saved file leaves out ${length} there to stay in line.`)
  })
  return details
}

$('form').onsubmit = (event) => {
  event.preventDefault()
  if (worker) stop()
  else run()
}
$('reference-input').onchange = ({ target }) => { addFiles('reference', [...target.files]); target.value = '' }
$('track-input').onchange = ({ target }) => { addFiles('tracks', [...target.files]); target.value = '' }

addEventListener('dragover', (event) => event.preventDefault())
addEventListener('drop', (event) => event.preventDefault())
for (const field of document.querySelectorAll('[data-drop]')) {
  field.ondragover = () => field.classList.add('over')
  field.ondragleave = () => field.classList.remove('over')
  field.ondrop = (event) => {
    field.classList.remove('over')
    addFiles(field.dataset.drop, [...event.dataTransfer.files])
  }
}

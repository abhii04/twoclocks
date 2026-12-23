const tables = new Map()

function tablesFor(size) {
  if (!tables.has(size)) {
    const cos = new Float64Array(size / 2)
    const sin = new Float64Array(size / 2)
    for (let i = 0; i < size / 2; i++) {
      cos[i] = Math.cos((2 * Math.PI * i) / size)
      sin[i] = Math.sin((2 * Math.PI * i) / size)
    }
    const reversed = new Uint32Array(size)
    for (let i = 1; i < size; i++) reversed[i] = (reversed[i >> 1] >> 1) | (i & 1 ? size >> 1 : 0)
    tables.set(size, { cos, sin, reversed })
  }
  return tables.get(size)
}

export function nextPowerOfTwo(n) {
  return 2 ** Math.ceil(Math.log2(n))
}

// In-place radix-2 transform. The array length must be a power of two.
export function fft(re, im) {
  const size = re.length
  const { cos, sin, reversed } = tablesFor(size)
  for (let i = 0; i < size; i++) {
    const j = reversed[i]
    if (j > i) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let half = 1; half < size; half *= 2) {
    const stride = size / (2 * half)
    for (let start = 0; start < size; start += 2 * half) {
      for (let k = 0; k < half; k++) {
        const a = start + k
        const b = a + half
        const c = cos[k * stride]
        const s = sin[k * stride]
        const x = re[b] * c + im[b] * s
        const y = im[b] * c - re[b] * s
        re[b] = re[a] - x
        im[b] = im[a] - y
        re[a] += x
        im[a] += y
      }
    }
  }
}

// Unscaled inverse: swapping the parts turns a forward transform into an inverse one.
export function inverseFft(re, im) {
  fft(im, re)
}

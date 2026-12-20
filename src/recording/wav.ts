/** WAV-Datei (16 Bit, mono) aus Samples bauen. Einfach und überall abspielbar. */
export function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const n = samples.length
  const buf = new ArrayBuffer(44 + n * 2)
  const v = new DataView(buf)
  const str = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i))
  }
  str(0, 'RIFF')
  v.setUint32(4, 36 + n * 2, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  v.setUint32(16, 16, true) // Länge des fmt-Blocks
  v.setUint16(20, 1, true) // PCM
  v.setUint16(22, 1, true) // mono
  v.setUint32(24, sampleRate, true)
  v.setUint32(28, sampleRate * 2, true) // Bytes pro Sekunde
  v.setUint16(32, 2, true) // Bytes pro Sample
  v.setUint16(34, 16, true) // Bits
  str(36, 'data')
  v.setUint32(40, n * 2, true)
  let off = 44
  for (let i = 0; i < n; i++, off += 2) {
    const x = Math.max(-1, Math.min(1, samples[i]))
    v.setInt16(off, x < 0 ? x * 0x8000 : x * 0x7fff, true)
  }
  return new Blob([buf], { type: 'audio/wav' })
}

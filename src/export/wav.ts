/** WAV-Datei (PCM 16 oder 24 Bit) aus mehreren Kanälen bauen. */
export function encodeWavChannels(channels: Float32Array[], sampleRate: number, bits: 16 | 24 = 16): Uint8Array {
  const ch = channels.length
  const n = channels[0]?.length ?? 0
  const bps = bits / 8
  const dataLen = n * ch * bps
  const out = new Uint8Array(44 + dataLen)
  const v = new DataView(out.buffer)
  const str = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i))
  }
  str(0, 'RIFF')
  v.setUint32(4, 36 + dataLen, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, ch, true)
  v.setUint32(24, sampleRate, true)
  v.setUint32(28, sampleRate * ch * bps, true)
  v.setUint16(32, ch * bps, true)
  v.setUint16(34, bits, true)
  str(36, 'data')
  v.setUint32(40, dataLen, true)
  let off = 44
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) {
      const x = Math.max(-1, Math.min(1, channels[c][i]))
      if (bits === 16) {
        v.setInt16(off, x < 0 ? x * 0x8000 : x * 0x7fff, true)
        off += 2
      } else {
        const s = Math.round(x < 0 ? x * 0x800000 : x * 0x7fffff)
        out[off] = s & 0xff
        out[off + 1] = (s >> 8) & 0xff
        out[off + 2] = (s >> 16) & 0xff
        off += 3
      }
    }
  }
  return out
}

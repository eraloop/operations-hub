/**
 * The size of a PNG, JPEG or WebP picture from its first bytes, without decoding it. A phone that decodes a
 * picture of tens of megapixels can run out of memory, so the size is looked at first. Null: not recognised.
 */
export function sniffSize(bytes: Uint8Array): { width: number; height: number } | null {
  const u16 = (at: number) => (bytes[at] << 8) | bytes[at + 1]
  const u16le = (at: number) => bytes[at] | (bytes[at + 1] << 8)
  const u24le = (at: number) => bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16)
  const text = (at: number, length: number) => String.fromCharCode(...bytes.slice(at, at + length))

  // PNG: the signature, then the header chunk with the width and the height as 32-bit numbers.
  if (bytes.length >= 24 && bytes[0] === 0x89 && text(1, 3) === 'PNG') {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    return { width: view.getUint32(16), height: view.getUint32(20) }
  }

  // JPEG: segments one after the other; a start-of-frame segment says the size.
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let at = 2
    while (at + 9 < bytes.length) {
      if (bytes[at] !== 0xff) {
        at += 1
        continue
      }
      const marker = bytes[at + 1]
      if (marker === 0xff) {
        at += 1
        continue
      }
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { height: u16(at + 5), width: u16(at + 7) }
      at += 2 + u16(at + 2)
    }
    return null
  }

  // WebP: three kinds of picture data.
  if (bytes.length >= 30 && text(0, 4) === 'RIFF' && text(8, 4) === 'WEBP') {
    const kind = text(12, 4)
    if (kind === 'VP8X') return { width: 1 + u24le(24), height: 1 + u24le(27) }
    if (kind === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) return { width: u16le(26) & 0x3fff, height: u16le(28) & 0x3fff }
    if (kind === 'VP8L' && bytes[20] === 0x2f) {
      const bits = (bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24)) >>> 0
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
    }
  }
  return null
}

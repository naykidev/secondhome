// Checks an uploaded photo without decoding it: it must be a JPEG and must carry no
// EXIF or XMP block (where phones store GPS location, device and time details).
export type JpegCheck = { ok: true } | { ok: false; reason: string };

const textAt = (bytes: Uint8Array, start: number, text: string) => {
  for (let i = 0; i < text.length; i++) if (bytes[start + i] !== text.charCodeAt(i)) return false;
  return true;
};

export function checkJpeg(bytes: Uint8Array, maxBytes = 5 * 1024 * 1024): JpegCheck {
  if (bytes.length === 0) return { ok: false, reason: 'empty file' };
  if (bytes.length > maxBytes) return { ok: false, reason: 'file too large' };
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return { ok: false, reason: 'not a JPEG' };

  // Walk the header segments up to the start of the image data.
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) return { ok: false, reason: 'corrupt JPEG header' };
    const marker = bytes[i + 1];
    if (marker === 0xff) { i++; continue; } // fill byte
    if (marker === 0xda || marker === 0xd9) return { ok: true }; // start of scan / end of image
    if (marker >= 0xd0 && marker <= 0xd7) { i += 2; continue; } // restart markers have no length
    const length = (bytes[i + 2] << 8) | bytes[i + 3];
    if (length < 2 || i + 2 + length > bytes.length) return { ok: false, reason: 'corrupt JPEG segment' };
    const data = i + 4;
    if (marker === 0xe1 && (textAt(bytes, data, 'Exif\0') || textAt(bytes, data, 'http://ns.adobe.com/'))) {
      return { ok: false, reason: 'photo still contains metadata (EXIF or XMP)' };
    }
    i += 2 + length;
  }
  return { ok: false, reason: 'JPEG has no image data' };
}

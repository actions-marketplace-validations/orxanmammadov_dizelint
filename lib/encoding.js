// Xcode saved .strings files as UTF-16 for many years. All other files are UTF-8.
/** Returns { text, encoding }. A mark at the start of the file stays in the text. Throws a TypeError on invalid bytes. */
export function decode(data, format) {
  const bytes = new Uint8Array(data);
  let encoding = 'utf-8';
  if (format?.startsWith('strings')) {
    if ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] && bytes[1] === 0)) encoding = 'utf-16le';
    else if ((bytes[0] === 0xfe && bytes[1] === 0xff) || (bytes[0] === 0 && bytes[1])) encoding = 'utf-16be';
  }
  return { text: new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(bytes), encoding };
}

/** The bytes of a text, in the encoding its file had. */
export function encode(text, encoding = 'utf-8') {
  if (encoding === 'utf-8') return new TextEncoder().encode(text);
  const view = new DataView(new ArrayBuffer(text.length * 2));
  for (let i = 0; i < text.length; i++) view.setUint16(i * 2, text.charCodeAt(i), encoding === 'utf-16le');
  return new Uint8Array(view.buffer);
}

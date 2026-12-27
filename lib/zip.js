// A ZIP file without compression, for downloading several files at once.
const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function checksum(bytes) {
  let sum = ~0;
  for (const byte of bytes) sum = table[(sum ^ byte) & 255] ^ (sum >>> 8);
  return ~sum >>> 0;
}

/** Files are [path, Uint8Array]. Returns the parts of the ZIP file. */
export function zip(files, date = new Date()) {
  const parts = [], directory = [];
  const time = date.getHours() << 11 | date.getMinutes() << 5 | date.getSeconds() >> 1;
  const day = Math.max(0, date.getFullYear() - 1980) << 9 | (date.getMonth() + 1) << 5 | date.getDate();
  let offset = 0;
  const record = (signature, size, write) => {
    const view = new DataView(new ArrayBuffer(size));
    let at = 0;
    const put = (value, bytes) => { if (bytes === 2) view.setUint16(at, value, true); else view.setUint32(at, value, true); at += bytes; };
    put(signature, 4);
    write(put);
    return new Uint8Array(view.buffer);
  };
  for (const [path, data] of files) {
    const name = new TextEncoder().encode(path), sum = checksum(data), start = offset;
    // 0x800 marks names as UTF-8.
    const common = put => { put(20, 2); put(0x800, 2); put(0, 2); put(time, 2); put(day, 2); put(sum, 4); put(data.length, 4); put(data.length, 4); put(name.length, 2); put(0, 2); };
    const head = record(0x04034b50, 30, common);
    parts.push(head, name, data);
    offset += head.length + name.length + data.length;
    directory.push(record(0x02014b50, 46, put => { put(20, 2); common(put); put(0, 2); put(0, 2); put(0, 2); put(0, 4); put(start, 4); }), name);
  }
  const size = directory.reduce((sum, item) => sum + item.length, 0);
  return [...parts, ...directory, record(0x06054b50, 22, put => { put(0, 2); put(0, 2); put(files.length, 2); put(files.length, 2); put(size, 4); put(offset, 4); put(0, 2); })];
}

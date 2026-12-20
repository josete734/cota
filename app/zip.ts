// Store-only ZIP32 for JPEG datasets. No image bytes leave the browser.
const encoder = new TextEncoder();
const table = Uint32Array.from({ length: 256 }, (_, i) => {
  let n = i;
  for (let j = 0; j < 8; j++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function checksum(bytes: Uint8Array) {
  let n = 0xffffffff;
  for (const byte of bytes) n = table[(n ^ byte) & 255] ^ (n >>> 8);
  return (n ^ 0xffffffff) >>> 0;
}
function header(size: number) {
  const data = new DataView(new ArrayBuffer(size));
  return {
    data,
    short: (p: number, v: number) => data.setUint16(p, v, true),
    long: (p: number, v: number) => data.setUint32(p, v, true),
  };
}
export type Entry = [string, Blob | string];
export async function zip(files: Entry[]) {
  const output: BlobPart[] = [],
    index: BlobPart[] = [];
  let offset = 0,
    directory = 0;
  if (files.length > 65000) throw new Error("Demasiados archivos. Divide el proyecto.");
  for (const [name, content] of files) {
    const filename = encoder.encode(name);
    const bytes =
      typeof content === "string" ? encoder.encode(content) : new Uint8Array(await content.arrayBuffer());
    const crc = checksum(bytes);
    const local = header(30),
      central = header(46);
    local.long(0, 0x04034b50);
    central.long(0, 0x02014b50);
    central.short(4, 20);
    for (const [field, base] of [
      [local, 4],
      [central, 6],
    ] as const) {
      field.short(base, 20);
      field.short(base + 2, 0x800);
      field.short(base + 8, 33);
      field.long(base + 10, crc);
      field.long(base + 14, bytes.length);
      field.long(base + 18, bytes.length);
      field.short(base + 22, filename.length);
    }
    central.long(42, offset);
    output.push(local.data, filename, content);
    index.push(central.data, filename);
    offset += 30 + filename.length + bytes.length;
    directory += 46 + filename.length;
    if (offset + directory > 1_000_000_000)
      throw new Error("Divide el proyecto en paquetes de menos de 1 GB.");
  }
  const end = header(22);
  end.long(0, 0x06054b50);
  end.short(8, files.length);
  end.short(10, files.length);
  end.long(12, directory);
  end.long(16, offset);
  return new Blob([...output, ...index, end.data], { type: "application/zip" });
}
export async function unzip(file: Blob) {
  const invalid = () => new Error("ZIP no compatible o dañado.");
  if (file.size < 22 || file.size > 512 * 1024 * 1024) throw invalid();
  const data = new DataView(await file.arrayBuffer());
  const short = (pos: number) => data.getUint16(pos, true),
    long = (pos: number) => data.getUint32(pos, true);
  const end = file.size - 22;
  if (long(end) !== 0x06054b50 || short(end + 10) > 10000) throw invalid();
  let offset = long(end + 16),
    total = 0;
  const results = new Map<string, Blob>();
  for (let i = 0; i < short(end + 10); i++) {
    if (long(offset) !== 0x02014b50 || short(offset + 8) & 1) throw invalid();
    const local = long(offset + 42),
      method = short(offset + 10);
    if (long(local) !== 0x04034b50 || ![0, 8].includes(method)) throw invalid();
    const size = long(offset + 24),
      packed = long(offset + 20),
      start = local + 30 + short(local + 26) + short(local + 28);
    const name = new TextDecoder().decode(new Uint8Array(data.buffer, offset + 46, short(offset + 28)));
    total += size;
    if (
      total > 512 * 1024 * 1024 ||
      size > 40 * 1024 * 1024 ||
      start + packed > end ||
      results.has(name) ||
      name.startsWith("/") ||
      name.includes("\\") ||
      name.split("/").includes("..")
    )
      throw invalid();
    let blob = file.slice(start, start + packed);
    if (method === 8) {
      const parts: BlobPart[] = [];
      const reader = blob.stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
      let received = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        received += value.length;
        if (received > size) {
          await reader.cancel();
          throw invalid();
        }
        parts.push(value);
      }
      blob = new Blob(parts);
    }
    if (blob.size !== size || checksum(new Uint8Array(await blob.arrayBuffer())) !== long(offset + 16))
      throw invalid();
    if (!name.endsWith("/")) results.set(name, blob);
    offset += 46 + short(offset + 28) + short(offset + 30) + short(offset + 32);
  }
  return results;
}
export function download(data: Blob, filename: string) {
  const url = URL.createObjectURL(data);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
export async function hash(data: Blob) {
  const digest = await crypto.subtle.digest("SHA-256", await data.arrayBuffer());
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, "0")).join("");
}

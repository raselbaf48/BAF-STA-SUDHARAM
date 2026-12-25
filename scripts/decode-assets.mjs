import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// APK, Setup.exe and public PNGs are stored in the repo as base64 text
// chunks (push tooling only accepts text) and decoded into dist/ during
// the Cloudflare Pages build.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = join(root, 'dist');
if (!existsSync(distDir)) { console.error('decode: dist missing'); process.exit(1); }

function readParts(name) {
  const dir = join(root, name);
  if (!existsSync(dir)) return null;
  const parts = readdirSync(dir).filter(f => f.endsWith('.txt')).sort();
  if (!parts.length) return null;
  return Buffer.from(parts.map(f => readFileSync(join(dir, f), 'utf8').trim()).join(''), 'base64');
}
function emit(name, out) {
  const buf = readParts(name);
  if (!buf) { console.log(`decode: ${name} skipped`); return; }
  writeFileSync(join(distDir, out), buf);
  console.log(`decode: ${out} ${buf.length} bytes`);
}
emit('apk-parts', 'BAF-STA-SUDHARAM.apk');
emit('setup-parts', 'BAF-STA-SUDHARAM-Setup.exe');

// asset-parts is a stored (uncompressed) zip of public PNGs; extract entries.
const zip = readParts('asset-parts');
if (zip) {
  let off = 0, count = 0;
  while (off + 30 <= zip.length && zip.readUInt32LE(off) === 0x04034b50) {
    const method = zip.readUInt16LE(off + 8);
    const size = zip.readUInt32LE(off + 18);
    const nameLen = zip.readUInt16LE(off + 26);
    const extraLen = zip.readUInt16LE(off + 28);
    const name = zip.toString('utf8', off + 30, off + 30 + nameLen);
    const start = off + 30 + nameLen + extraLen;
    if (method !== 0) throw new Error(`asset zip entry ${name} not stored`);
    writeFileSync(join(distDir, name), zip.subarray(start, start + size));
    count++; off = start + size;
  }
  console.log(`decode: ${count} public PNGs`);
}

// voice-parts is a stored zip of bundled Voice-3 clips -> dist/voice/*.mp3
const vzip = readParts('voice-parts');
if (vzip) {
  let off = 0, count = 0;
  mkdirSync(join(distDir, 'voice'), { recursive: true });
  while (off + 30 <= vzip.length && vzip.readUInt32LE(off) === 0x04034b50) {
    const method = vzip.readUInt16LE(off + 8);
    const size = vzip.readUInt32LE(off + 18);
    const nameLen = vzip.readUInt16LE(off + 26);
    const extraLen = vzip.readUInt16LE(off + 28);
    const name = vzip.toString('utf8', off + 30, off + 30 + nameLen);
    const start = off + 30 + nameLen + extraLen;
    if (method !== 0) throw new Error(`voice zip entry ${name} not stored`);
    writeFileSync(join(distDir, 'voice', name), vzip.subarray(start, start + size));
    count++; off = start + size;
  }
  console.log(`decode: ${count} voice clips`);
}

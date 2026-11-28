// Generates assets/icon.png (and icon-running.png with --dot), 256x256, no dependencies.
// Logo: gradient squircle with two opposing arrows (the "switch" symbol) and a soft top gloss.
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const S = 256, SS = 4;
const DOT = process.argv.includes('--dot');
const px = Buffer.alloc(S * S * 4);
const c1 = [124, 92, 255], c2 = [25, 195, 255];

function inSquircle(x, y) { // superellipse, n=4.6 → modern app-icon silhouette
  const r = (S - 20) / 2, nx = Math.abs(x - S / 2) / r, ny = Math.abs(y - S / 2) / r;
  return Math.pow(nx, 4.6) + Math.pow(ny, 4.6) <= 1;
}
const inRect = (x, y, x0, y0, x1, y1) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
function inTri(x, y, a, b, c) {
  const s = (p, q, r) => (p[0] - r[0]) * (q[1] - r[1]) - (q[0] - r[0]) * (p[1] - r[1]);
  const p = [x, y], d1 = s(p, a, b), d2 = s(p, b, c), d3 = s(p, c, a);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}
function inArrows(x, y) {
  // top arrow → (pointing right), bottom arrow ← (pointing left)
  if (inRect(x, y, 54, 90, 156, 112)) return true;
  if (inTri(x, y, [142, 64], [142, 138], [206, 101])) return true;
  if (inRect(x, y, 100, 144, 202, 166)) return true;
  if (inTri(x, y, [114, 118], [114, 192], [50, 155])) return true;
  return false;
}

for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
  let R = 0, G = 0, B = 0, A = 0;
  for (let j = 0; j < SS; j++) for (let i = 0; i < SS; i++) {
    const sx = x + (i + .5) / SS, sy = y + (j + .5) / SS;
    if (!inSquircle(sx, sy)) continue;
    let col;
    const d = Math.hypot(sx - 206, sy - 206);
    if (DOT && d < 44) col = d < 33 ? [46, 230, 166] : [255, 255, 255];
    else if (inArrows(sx, sy)) col = [255, 255, 255];
    else {
      const t = (sx + sy) / (2 * S);
      col = c1.map((v, k) => v + (c2[k] - v) * t);
      const gloss = Math.max(0, 1 - sy / (S * 0.55)) * 0.16; // soft light from the top
      col = col.map(v => v + (255 - v) * gloss);
    }
    R += col[0]; G += col[1]; B += col[2]; A++;
  }
  const o = (y * S + x) * 4, n = SS * SS;
  if (A) { px[o] = R / A; px[o + 1] = G / A; px[o + 2] = B / A; px[o + 3] = Math.round(255 * A / n); }
}

const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = b => { let c = 0xffffffff; for (const v of b) c = crcT[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const raw = Buffer.alloc((S * 4 + 1) * S);
for (let y = 0; y < S; y++) { raw[y * (S * 4 + 1)] = 0; px.copy(raw, y * (S * 4 + 1) + 1, y * S * 4, (y + 1) * S * 4); }
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4); ihdr[8] = 8; ihdr[9] = 6;
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
const outName = DOT ? 'icon-running.png' : 'icon.png';
fs.mkdirSync(path.join(__dirname, '../assets'), { recursive: true });
fs.writeFileSync(path.join(__dirname, '../assets', outName), png);
console.log('wrote assets/' + outName);

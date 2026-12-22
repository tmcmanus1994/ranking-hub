import { crc32, deflateSync } from 'node:zlib';

// Home screen icon: three rounded bars on a soft gradient, drawn at 512 x 512.
const S = 512, W = 76, FLOOR = 384;
const BARS = [[104, 236], [218, 132], [332, 292]];
const mix = (a, b, t) => Math.round(a + (b - a) * t);
const inBar = (x, y) => BARS.some(([left, top]) => {
  if (x < left || x >= left + W || y < top || y >= FLOOR) return false;
  const r = 22, dx = Math.max(left + r - x, x - (left + W - r), 0), dy = Math.max(top + r - y, y - (FLOOR - r), 0);
  return dx * dx + dy * dy <= r * r;
});

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

export function GET() {
  const raw = Buffer.alloc(S * (S * 3 + 1));
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const t = (x + y) / (2 * S);
      raw.set(inBar(x, y) ? [255, 255, 255] : [mix(74, 24, t), mix(80, 26, t), mix(98, 34, t)], y * (S * 3 + 1) + 1 + x * 3);
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(S, 0);
  head.writeUInt32BE(S, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
  return new Response(png, { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400, s-maxage=31536000' } });
}

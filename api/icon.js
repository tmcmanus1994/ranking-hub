import { crc32, deflateSync } from 'node:zlib';

// Home screen icon: three slanted bars, one per list, drawn at 512 x 512.
const S = 512;
const BARS = [[88, 236, [255, 255, 255]], [206, 120, [255, 255, 255]], [324, 300, [255, 255, 255]]];
const BG = [196, 18, 47];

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
      const sx = x - (400 - y) * 0.16;
      const bar = BARS.find(([left, top]) => y >= top && y < 400 && sx >= left - 16 && sx < left + 78);
      raw.set(bar ? bar[2] : BG, y * (S * 3 + 1) + 1 + x * 3);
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

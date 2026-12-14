/* global Buffer, URL */
// Generates public/grain.png: a seeded 128x128 white-noise tile with alpha.
// A pre-rendered tile is far cheaper than an SVG feTurbulence filter at runtime.
import { writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";

const size = 128;
let s = 12345;
const rand = () => {
  s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
  return s / 4294967296;
};
const raw = Buffer.alloc(size * (size * 2 + 1));
for (let y = 0; y < size; y++) {
  const row = y * (size * 2 + 1);
  raw[row] = 0;
  for (let x = 0; x < size; x++) {
    raw[row + 1 + x * 2] = 255; // white specks
    raw[row + 2 + x * 2] = Math.floor(rand() * 16); // alpha 0-15: faint, baked in
  }
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(size, 0);
ihdr.writeUInt32BE(size, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 4; // grayscale + alpha
writeFileSync(
  new URL("../public/grain.png", import.meta.url),
  Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]),
);

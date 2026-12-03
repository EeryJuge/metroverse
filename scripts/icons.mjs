import sharp from 'sharp';
import { readFileSync } from 'node:fs';
const svg = readFileSync('public/icon.svg');
await sharp(svg).resize(192, 192).png().toFile('public/icon-192.png');
await sharp(svg).resize(512, 512).png().toFile('public/icon-512.png');
await sharp(svg).resize(180, 180).flatten({ background: '#14161a' }).png().toFile('public/apple-touch-icon.png');
// maskable: full-bleed background with the mark inside the safe zone
const inner = await sharp(svg).resize(360, 360).png().toBuffer();
await sharp({ create: { width: 512, height: 512, channels: 4, background: '#14161a' } })
  .composite([{ input: inner, left: 76, top: 76 }]).png().toFile('public/icon-maskable-512.png');
console.log('icons ok');

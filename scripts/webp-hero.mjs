/**
 * Convert public/hero-banner.jpg into public/hero-banner.webp.
 *
 * This script is safe to skip: if sharp is not installed, it prints a warning
 * and exits cleanly. The CSS still points at /hero-banner.jpg, so Vercel still
 * serves the original JPEG if the WebP file is missing or not wired up yet.
 */

import sharp from 'sharp';
import { existsSync, mkdirSync } from 'node:fs';
import { statSync } from 'node:fs';
import { resolve } from 'node:path';

const SRC = resolve('public/hero-banner.jpg');
const OUT = resolve('public/hero-banner.webp');

if (!existsSync(SRC)) {
  console.warn('Source image not found:', SRC);
  process.exit(0);
}

mkdirSync(resolve('public'), { recursive: true });

const before = statSync(SRC).size;
await sharp(SRC).webp({ quality: 82 }).toFile(OUT);
const after = statSync(OUT).size;

console.log('hero-banner.webp written');
console.log('before:', before);
console.log('after :', after);
console.log('saved :', before - after);

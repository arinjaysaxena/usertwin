import type { Page } from 'playwright';

/** A difference hash samples a 9x8 grayscale thumbnail: 8 rows, 8 left/right comparisons each. */
export const HASH_WIDTH = 9;
export const HASH_HEIGHT = 8;

/** 64-bit difference hash as 16 hex digits. Each bit says whether a pixel is brighter than its right neighbour. */
export function differenceHash(gray: ArrayLike<number>): string {
  if (gray.length !== HASH_WIDTH * HASH_HEIGHT) {
    throw new RangeError(`expected ${String(HASH_WIDTH * HASH_HEIGHT)} grayscale samples, got ${String(gray.length)}`);
  }
  let bits = 0n;
  for (let y = 0; y < HASH_HEIGHT; y++) {
    for (let x = 0; x < HASH_WIDTH - 1; x++) {
      const left = gray[y * HASH_WIDTH + x] ?? 0;
      const right = gray[y * HASH_WIDTH + x + 1] ?? 0;
      bits = (bits << 1n) | (left > right ? 1n : 0n);
    }
  }
  return bits.toString(16).padStart(16, '0');
}

/** Number of differing bits between two hashes from {@link differenceHash}. */
export function hammingDistance(a: string, b: string): number {
  if (a.length !== 16 || b.length !== 16) throw new RangeError('perceptual hashes are 16 hex digits');
  let diff = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let count = 0;
  while (diff > 0n) {
    count += Number(diff & 1n);
    diff >>= 1n;
  }
  return count;
}

/** Runs in the page: decode the PNG and reduce it to a 9x8 grayscale thumbnail. */
async function thumbnailInPage(args: { base64: string; width: number; height: number }): Promise<number[]> {
  const bytes = Uint8Array.from(atob(args.base64), (c) => c.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  const canvas = new OffscreenCanvas(args.width, args.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2d canvas unavailable');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, args.width, args.height);
  bitmap.close();
  const { data } = ctx.getImageData(0, 0, args.width, args.height);
  const gray: number[] = [];
  for (let i = 0; i < data.length; i += 4) {
    gray.push(Math.round(0.299 * (data[i] ?? 0) + 0.587 * (data[i + 1] ?? 0) + 0.114 * (data[i + 2] ?? 0)));
  }
  return gray;
}

/**
 * Perceptual hash of a PNG screenshot. The page's own canvas does the decoding and downscaling, so no
 * image library is needed; the hash itself is computed here and is deterministic for given pixels.
 */
export async function perceptualHash(page: Page, png: Buffer): Promise<string> {
  const gray = await page.evaluate(thumbnailInPage, { base64: png.toString('base64'), width: HASH_WIDTH, height: HASH_HEIGHT });
  return differenceHash(gray);
}

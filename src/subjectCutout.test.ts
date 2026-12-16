import { describe, expect, it } from 'vitest';
import { hardenSubject } from './subjectCutout';

describe('subject cutout', () => {
  it('keeps the frame, drops specks, and fills a hole in the wood', () => {
    const width = 40;
    const height = 30;
    const alpha = new Uint8Array(width * height);
    for (let y = 8; y < 22; y++) {
      for (let x = 6; x < 30; x++) alpha[y * width + x] = 220;
    }
    alpha[14 * width + 16] = 0;
    alpha[14 * width + 17] = 0;
    alpha[2 * width + 2] = 230;
    const mask = hardenSubject(alpha, width, height);
    expect(mask).not.toBeNull();
    const kept = mask as Uint8Array;
    expect(kept[2 * width + 2]).toBe(0);
    expect(kept[14 * width + 16]).toBe(1);
    expect(kept[10 * width + 10]).toBe(1);
    expect(kept[0]).toBe(0);
  });

  it('leaves a photo that is almost all backdrop for the colour fallback', () => {
    const alpha = new Uint8Array(30 * 20);
    alpha[4] = 255;
    expect(hardenSubject(alpha, 30, 20)).toBeNull();
  });
});

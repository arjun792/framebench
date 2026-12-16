import { FRAME_LOOKS, MOUNTS } from './presets';

export type Suggestion = {
  frameId: string;
  frameName: string;
  mountId: string;
  mountName: string;
  mountWidthIn: number;
  reason: string;
};

/**
 * Pair a frame and mount from the picture's own colours.
 * Warm prints lean wood and cream; cool prints lean black and white;
 * dark prints get a light mount so the image can breathe.
 */
export function suggestPairing(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  artWidthIn: number,
  artHeightIn: number,
): Suggestion {
  let r = 0;
  let g = 0;
  let b = 0;
  let sat = 0;
  let n = 0;
  const stepX = Math.max(1, Math.floor(width / 48));
  const stepY = Math.max(1, Math.floor(height / 48));
  for (let y = 0; y < height; y += stepY) {
    for (let x = 0; x < width; x += stepX) {
      const i = (y * width + x) * 4;
      const R = pixels[i] ?? 0;
      const G = pixels[i + 1] ?? 0;
      const B = pixels[i + 2] ?? 0;
      const max = Math.max(R, G, B);
      const min = Math.min(R, G, B);
      sat += max === 0 ? 0 : (max - min) / max;
      r += R;
      g += G;
      b += B;
      n += 1;
    }
  }
  const count = Math.max(1, n);
  const R = r / count;
  const G = g / count;
  const B = b / count;
  const brightness = (R + G + B) / 3 / 255;
  const warmth = (R - B) / 255;
  const saturation = sat / count;

  let frameId = 'black';
  let mountId = 'museum-white';
  let mountWidthIn = 2;
  let reason = 'A black frame and a white mount keep the picture itself in front.';

  if (brightness < 0.28 && saturation < 0.35) {
    frameId = 'gold';
    mountId = 'museum-white';
    mountWidthIn = 2.5;
    reason = 'The picture is dark, so a gold frame and a wide white mount open it up.';
  } else if (warmth > 0.05) {
    frameId = brightness > 0.72 ? 'oak' : 'walnut';
    mountId = 'cream';
    reason = 'The picture is warm, so a wood frame and a cream mount sit with it.';
  } else if (warmth < -0.04) {
    frameId = 'black';
    mountId = 'museum-white';
    reason = 'The picture is cool, so a black frame and a white mount keep it clear.';
  }

  if (saturation > 0.45) {
    mountWidthIn = Math.max(mountWidthIn, 2.5);
    reason += ' Strong colour gets a wider mount.';
  }

  const long = Math.max(artWidthIn, artHeightIn);
  if (Number.isFinite(long) && long >= 20) mountWidthIn = Math.max(mountWidthIn, 2.5);
  if (Number.isFinite(long) && long <= 7) mountWidthIn = Math.min(Math.max(mountWidthIn, 1), 1.5);
  mountWidthIn = Math.min(4, Math.max(0.5, mountWidthIn));

  const frameName = FRAME_LOOKS.find((frame) => frame.id === frameId)?.name ?? 'Frame';
  const mountName = MOUNTS.find((mount) => mount.id === mountId)?.name ?? 'Mount';
  return { frameId, frameName, mountId, mountName, mountWidthIn, reason };
}

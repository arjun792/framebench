import { describe, expect, it } from 'vitest';
import { acceptableImageKey, isDeviceGenerateUrl } from './deviceKey';

describe('phone image key', () => {
  it('accepts only a Google AI Studio key shape', () => {
    const sample = `AIza${'A'.repeat(35)}`;
    expect(acceptableImageKey(sample)).toBe(true);
    expect(acceptableImageKey('')).toBe(false);
    expect(acceptableImageKey('device-keystore')).toBe(false);
    expect(acceptableImageKey('AIza short')).toBe(false);
    expect(acceptableImageKey(`AIza${'A'.repeat(200)}`)).toBe(false);
  });

  it('allows only the image model endpoint', () => {
    expect(
      isDeviceGenerateUrl('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent'),
    ).toBe(true);
    expect(isDeviceGenerateUrl('http://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent')).toBe(
      false,
    );
    expect(isDeviceGenerateUrl('https://example.com/v1beta/models/gemini-2.5-flash-image:generateContent')).toBe(false);
    expect(
      isDeviceGenerateUrl('https://generativelanguage.googleapis.com/v1beta/models/../other:generateContent'),
    ).toBe(false);
    expect(isDeviceGenerateUrl('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent?key=secret')).toBe(
      false,
    );
  });
});

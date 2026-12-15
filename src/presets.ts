import type { Quad } from './types';

export type FrameStyleId = 'walnut' | 'oak' | 'black' | 'white' | 'gold' | 'silver';

export type FrameLook = {
  id: FrameStyleId;
  name: string;
  face: string;
  edge: string;
  highlight: string;
  sight: string;
  grain: boolean;
  speck: boolean;
  seed: number;
  swatch: string;
};

export const FRAME_LOOKS: FrameLook[] = [
  {
    id: 'walnut',
    name: 'Walnut',
    face: '#6d4328',
    edge: '#3a2416',
    highlight: '#a87848',
    sight: '#24160e',
    grain: true,
    speck: false,
    seed: 11,
    swatch: '#6d4328',
  },
  {
    id: 'oak',
    name: 'Oak',
    face: '#c4a36a',
    edge: '#8a7044',
    highlight: '#edd7a6',
    sight: '#6d5734',
    grain: true,
    speck: false,
    seed: 29,
    swatch: '#c4a36a',
  },
  {
    id: 'black',
    name: 'Black',
    face: '#1c1c1c',
    edge: '#070707',
    highlight: '#5a5a5a',
    sight: '#000000',
    grain: false,
    speck: false,
    seed: 3,
    swatch: '#1c1c1c',
  },
  {
    id: 'white',
    name: 'White',
    face: '#f4f1ea',
    edge: '#cfc8bc',
    highlight: '#ffffff',
    sight: '#b7b0a4',
    grain: false,
    speck: false,
    seed: 5,
    swatch: '#e7e1d6',
  },
  {
    id: 'gold',
    name: 'Gold',
    face: '#b6893e',
    edge: '#7a5a22',
    highlight: '#f0d48a',
    sight: '#5c4316',
    grain: false,
    speck: true,
    seed: 41,
    swatch: '#b6893e',
  },
  {
    id: 'silver',
    name: 'Silver',
    face: '#b7b8bc',
    edge: '#6e7074',
    highlight: '#f4f5f6',
    sight: '#5c5e62',
    grain: false,
    speck: true,
    seed: 53,
    swatch: '#b7b8bc',
  },
];

export const MOUNTS: { id: string; name: string; color: string }[] = [
  { id: 'museum-white', name: 'Museum white', color: '#f7f4ee' },
  { id: 'cream', name: 'Cream', color: '#f3e6c8' },
  { id: 'soft-gray', name: 'Soft gray', color: '#d5d1cb' },
  { id: 'charcoal', name: 'Charcoal', color: '#3a3937' },
  { id: 'black-mount', name: 'Black', color: '#1a1a1a' },
  { id: 'navy', name: 'Navy', color: '#1e2a44' },
  { id: 'burgundy', name: 'Burgundy', color: '#6e2430' },
  { id: 'sage', name: 'Sage', color: '#8a9a86' },
];

export const MOUNT_WIDTHS = [0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 4, 5, 6];
export const FRAME_WIDTHS = [0.5, 0.75, 1, 1.5, 2, 2.5, 3];
export const LINER_REVEALS = [0.125, 0.25, 0.375, 0.5];

export const ART_PRESETS: { w: number; h: number }[] = [
  { w: 4, h: 6 },
  { w: 5, h: 7 },
  { w: 8, h: 10 },
  { w: 8.5, h: 11 },
  { w: 11, h: 14 },
  { w: 12, h: 16 },
  { w: 16, h: 20 },
  { w: 18, h: 24 },
  { w: 20, h: 24 },
  { w: 24, h: 36 },
];

export const SAMPLE_PICTURE_ID = 'sample-picture';
export const SAMPLE_FRAME_ID = 'sample-frame-photo';
export const CUSTOM_MOUNT_ID = 'custom';
export const NO_FRAME_ID = 'none';

export const RESERVED_IDS = new Set<string>([
  SAMPLE_PICTURE_ID,
  SAMPLE_FRAME_ID,
  CUSTOM_MOUNT_ID,
  NO_FRAME_ID,
  ...FRAME_LOOKS.map((frame) => frame.id),
  ...MOUNTS.map((mount) => mount.id),
]);

/** Inner opening of the built-in frame photograph, normalized. */
export const SAMPLE_OPENING: Quad = [
  { x: 0.27, y: 0.24 },
  { x: 0.75, y: 0.21 },
  { x: 0.78, y: 0.77 },
  { x: 0.24, y: 0.8 },
];

export const SAMPLE_OUTER: Quad = [
  { x: 0.12, y: 0.1 },
  { x: 0.88, y: 0.07 },
  { x: 0.92, y: 0.9 },
  { x: 0.08, y: 0.93 },
];

export const MAX_LIBRARY = 80;
export const MAX_JOBS = 40;
export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
export const MAX_IMAGE_PIXELS = 40_000_000;
export const MAX_IMAGE_EDGE = 2000;
export const MAX_IMPORT_BYTES = 80 * 1024 * 1024;

export const BENCH = '#e3dbd0';
export const PAPER = '#f4f0e8';

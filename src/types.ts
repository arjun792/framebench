export type Point = { x: number; y: number };
export type Quad = [Point, Point, Point, Point];

export type AssetKind = 'picture' | 'moulding' | 'frame-photo' | 'mount';
export type FitMode = 'contain' | 'cover';

export type StoredAsset = {
  id: string;
  kind: AssetKind;
  name: string;
  blob: Blob;
  width: number;
  height: number;
  createdAt: number;
};

export type DeskSettings = {
  jobName: string;
  jobId: string;
  pictureId: string;
  frameId: string;
  mountId: string;
  customMount: string;
  linerColor: string;
  artWidthIn: number;
  artHeightIn: number;
  mountWidthIn: number;
  linerOn: boolean;
  linerRevealIn: number;
  frameWidthIn: number;
  fit: FitMode;
  glass: boolean;
  opening: Quad | null;
};

export type StoredJob = DeskSettings & {
  id: string;
  updatedAt: number;
};

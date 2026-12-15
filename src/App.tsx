import { useEffect, useMemo, useRef, useState } from 'react';
import { compose, drawGuide } from './compose';
import type { StageLayout } from './compose';
import {
  StorageFullError,
  deleteAsset,
  deleteFinish,
  deleteJob,
  loadAssets,
  loadFinish,
  loadJobs,
  saveAsset,
  saveFinish,
  saveJob,
  storageIsPersistent,
} from './db';
import {
  clearDeviceImageKey,
  deviceHasImageKey,
  eraseOnDevice,
  finishOnDevice,
  isDeviceApp,
  protectDeviceKey,
  saveDeviceImageKey,
} from './deviceKey';
import { postEraseSample, postFrameSample } from './finishClient';
import { applyCorner, aspectMismatch, clampNumber, outsideSize } from './geometry';
import { innerEdgeAtBottom, plainBackdropBox } from './sampleFrame';
import { downloadName, formatCm, formatInches, formatPair } from './format';
import { imageErrorMessage, imageFromBytes, mouldingSamplePng, pixelsFromBlob, pngFromErased, readFrameSample } from './images';
import type { DecodedImage } from './images';
import type { FrameSampleRead } from './images';
import {
  ART_PRESETS,
  CUSTOM_MOUNT_ID,
  FRAME_LOOKS,
  FRAME_WIDTHS,
  LINER_REVEALS,
  MAX_IMPORT_BYTES,
  MAX_JOBS,
  MAX_LIBRARY,
  MOUNTS,
  MOUNT_WIDTHS,
  NO_FRAME_ID,
  SAMPLE_FRAME_ID,
  SAMPLE_PICTURE_ID,
} from './presets';
import { makeSampleFramePhoto, makeSamplePicture } from './samples';
import { newId, sanitizeColor, sanitizeLabel } from './sanitize';
import { DEFAULT_SETTINGS, parseSettings, settingsKey } from './settings';
import { suggestPairing } from './suggest';
import { buildLibraryExport, parseLibraryExport } from './transfer';
import type { AssetKind, DeskSettings, Quad, StoredAsset, StoredJob } from './types';

type StudyMode = 'plain' | 'photo' | 'wrap' | 'unread';

type ModelNote = 'unavailable' | 'failed' | 'built' | 'device' | null;

type FrameStudy = {
  /** What the sample is: a corner wraps, a whole frame is fitted. A generated frame is photo. */
  auto: Exclude<StudyMode, 'plain'>;
  /** The choice on screen. Fit-inside or wrap can override auto until the sample is chosen again. */
  mode: Exclude<StudyMode, 'plain'>;
  texture: ImageBitmap | null;
  /** Straight-on frame made from the moulding sample. The customer picture is not in this bitmap. */
  finished: ImageBitmap | null;
  /** Photo mode shows the generated frame when this is set. */
  useFinished: boolean;
  modelNote: ModelNote;
  quad: Quad | null;
  confidence: number;
  arms: number;
};

const CORNERS = ['Top left', 'Top right', 'Bottom right', 'Bottom left'] as const;

export function App() {
  const [desk, setDesk] = useState<DeskSettings>(DEFAULT_SETTINGS);
  const [assets, setAssets] = useState<StoredAsset[]>([]);
  const [jobs, setJobs] = useState<StoredJob[]>([]);
  const [sample, setSample] = useState<StoredAsset | null>(null);
  const [sampleFrame, setSampleFrame] = useState<StoredAsset | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [status, setStatus] = useState('Pictures stay in this browser. They are not uploaded.');
  const [reason, setReason] = useState('');
  const [confidence, setConfidence] = useState<number | null>(null);
  const [liveQuad, setLiveQuad] = useState<Quad | null>(null);
  const [warpQuad, setWarpQuad] = useState<Quad | null>(null);
  const [layout, setLayout] = useState<StageLayout | null>(null);
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 });
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [deviceApp, setDeviceApp] = useState(false);
  const [deviceKeySaved, setDeviceKeySaved] = useState(false);
  const [deviceKeyDraft, setDeviceKeyDraft] = useState('');
  const [studyTick, setStudyTick] = useState(0);
  const [studyMode, setStudyMode] = useState<StudyMode>('plain');
  const [studyFor, setStudyFor] = useState<string | null>(null);
  const [madeFrame, setMadeFrame] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const baseRef = useRef<HTMLCanvasElement>(null);
  const guideRef = useRef<HTMLCanvasElement>(null);
  const layoutRef = useRef<StageLayout | null>(null);
  const quadRef = useRef<Quad | null>(null);
  const dragRef = useRef<number | null>(null);
  const detectToken = useRef(0);
  const urls = useRef(new Map<string, string>());
  const bitmaps = useRef(new Map<string, ImageBitmap>());
  const studies = useRef(new Map<string, FrameStudy>());
  const deskRef = useRef(desk);
  deskRef.current = desk;
  const pictureInput = useRef<HTMLInputElement>(null);
  const mountInput = useRef<HTMLInputElement>(null);
  const importInput = useRef<HTMLInputElement>(null);

  const pictures = useMemo(() => {
    const stored = assets.filter((asset) => asset.kind === 'picture').sort((a, b) => b.createdAt - a.createdAt);
    return sample ? [...stored, sample] : stored;
  }, [assets, sample]);

  const frames = useMemo(() => {
    const stored = assets
      .filter((asset) => asset.kind === 'moulding' || asset.kind === 'frame-photo')
      .sort((a, b) => b.createdAt - a.createdAt);
    return sampleFrame ? [...stored, sampleFrame] : stored;
  }, [assets, sampleFrame]);

  const mounts = useMemo(
    () => assets.filter((asset) => asset.kind === 'mount').sort((a, b) => b.createdAt - a.createdAt),
    [assets],
  );

  const picture = pictures.find((item) => item.id === desk.pictureId) ?? sample;
  const framePhoto =
    frames.find((item) => item.id === desk.frameId && item.kind === 'frame-photo') ?? null;
  const moulding = frames.find((item) => item.id === desk.frameId && item.kind === 'moulding') ?? null;
  const frameStyle = FRAME_LOOKS.find((item) => item.id === desk.frameId) ?? null;
  const mountAsset = mounts.find((item) => item.id === desk.mountId) ?? null;
  const mountSwatch = MOUNTS.find((item) => item.id === desk.mountId);
  const mountColor = mountAsset
    ? '#f3e6c8'
    : mountSwatch
      ? mountSwatch.color
      : sanitizeColor(desk.customMount, DEFAULT_SETTINGS.customMount);

  const uploadedFrame = framePhoto ?? moulding;
  const photoMode =
    studyMode === 'photo' && studyFor === uploadedFrame?.id && (uploadedFrame?.kind === 'frame-photo' || madeFrame);
  const wrapMode = studyMode === 'wrap' && studyFor === uploadedFrame?.id;
  const frameInches =
    desk.frameId === NO_FRAME_ID || photoMode || (studyMode === 'unread' && studyFor === uploadedFrame?.id)
      ? 0
      : desk.frameWidthIn;
  const outside = outsideSize(desk.artWidthIn, desk.artHeightIn, desk.mountWidthIn, frameInches);
  const mismatch = picture?.width && picture.height
    ? aspectMismatch(picture.width, picture.height, desk.artWidthIn, desk.artHeightIn)
    : false;

  useEffect(() => {
    if (!isDeviceApp()) return;
    setDeviceApp(true);
    void deviceHasImageKey().then(setDeviceKeySaved);
  }, []);

  useEffect(() => {
    layoutRef.current = layout;
  }, [layout]);

  useEffect(() => {
    const urlsNow = urls.current;
    const bitmapsNow = bitmaps.current;
    const studiesNow = studies.current;
    return () => {
      for (const url of urlsNow.values()) URL.revokeObjectURL(url);
      urlsNow.clear();
      for (const bitmap of bitmapsNow.values()) bitmap.close();
      bitmapsNow.clear();
      for (const study of studiesNow.values()) {
        study.texture?.close();
        study.finished?.close();
      }
      studiesNow.clear();
    };
  }, []);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      const rect = el.getBoundingClientRect();
      setStageSize({ w: rect.width, h: rect.height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let cancel = false;
    void (async () => {
      const [storedAssets, storedJobs, samplePicture, samplePhoto] = await Promise.all([
        loadAssets().catch(() => [] as StoredAsset[]),
        loadJobs().catch(() => [] as StoredJob[]),
        makeSamplePicture(),
        makeSampleFramePhoto(),
      ]);
      if (cancel) return;
      setAssets(storedAssets);
      setJobs(storedJobs.sort((a, b) => b.updatedAt - a.updatedAt));
      setSample(samplePicture);
      setSampleFrame(samplePhoto);
      let next = DEFAULT_SETTINGS;
      try {
        const raw = localStorage.getItem(settingsKey());
        if (raw) next = parseSettings(raw) ?? DEFAULT_SETTINGS;
      } catch {
        next = DEFAULT_SETTINGS;
      }
      const knownPicture =
        next.pictureId === SAMPLE_PICTURE_ID || storedAssets.some((asset) => asset.id === next.pictureId);
      if (!knownPicture) next = { ...next, pictureId: SAMPLE_PICTURE_ID };
      setDesk(next);
      quadRef.current = next.opening;
      setLiveQuad(next.opening);
      setWarpQuad(next.opening);
      setHydrated(true);
      if (!storageIsPersistent()) {
        setStatus('This browser will keep pictures only until you close the tab.');
      }
      const selected =
        (next.frameId === samplePhoto.id ? samplePhoto : null) ??
        storedAssets.find(
          (asset) => asset.id === next.frameId && (asset.kind === 'frame-photo' || asset.kind === 'moulding'),
        );
      if (selected) void studyFrame(selected, undefined, { width: next.artWidthIn, height: next.artHeightIn });
    })();
    return () => {
      cancel = true;
    };
    // The library is loaded once. Later edits go through the handlers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(settingsKey(), JSON.stringify({ ...desk, opening: warpQuad }));
    } catch {
      /* Storage can be blocked. The preview still works. */
    }
  }, [desk, hydrated, warpQuad]);

  useEffect(() => {
    const canvas = baseRef.current;
    if (!canvas || stageSize.w < 20 || stageSize.h < 20) return;
    if (desk.pictureId === SAMPLE_PICTURE_ID && !sample) return;
    if (uploadedFrame && !studies.current.has(uploadedFrame.id)) return;
    let cancel = false;
    void (async () => {
      try {
        const request = await buildRequest(canvas, stageSize.w, stageSize.h, Math.min(2, window.devicePixelRatio || 1));
        if (cancel) return;
        setLayout(compose(request));
      } catch {
        if (!cancel) setStatus('The preview could not be drawn.');
      }
    })();
    return () => {
      cancel = true;
    };
  }, [desk, warpQuad, stageSize, picture, framePhoto, moulding, frameStyle, mountAsset, sample, assets, studyTick, uploadedFrame]);

  useEffect(() => {
    if (!guideRef.current || !layout) return;
    drawGuide(guideRef.current, layout, photoMode ? liveQuad : null);
  }, [layout, liveQuad, photoMode]);

  function urlFor(asset: StoredAsset): string {
    const existing = urls.current.get(asset.id);
    if (existing) return existing;
    const url = URL.createObjectURL(asset.blob);
    urls.current.set(asset.id, url);
    return url;
  }

  async function bitmapFor(asset: StoredAsset): Promise<ImageBitmap> {
    const existing = bitmaps.current.get(asset.id);
    if (existing) return existing;
    const bitmap = await createImageBitmap(asset.blob);
    bitmaps.current.set(asset.id, bitmap);
    return bitmap;
  }

  async function buildRequest(
    canvas: HTMLCanvasElement,
    cssWidth: number,
    cssHeight: number,
    dpr: number,
  ) {
    const art = picture ? await bitmapFor(picture) : null;
    const mountImage = mountAsset ? await bitmapFor(mountAsset) : null;
    const study = uploadedFrame ? studies.current.get(uploadedFrame.id) : undefined;
    const asPhoto = study?.mode === 'photo';
    const photo =
      asPhoto && study?.useFinished && study.finished
        ? study.finished
        : asPhoto && framePhoto
          ? await bitmapFor(framePhoto)
          : null;
    const mouldingImage =
      study?.mode === 'wrap' && study.texture
        ? study.texture
        : !uploadedFrame && moulding
          ? await bitmapFor(moulding)
          : null;
    return {
      canvas,
      cssWidth,
      cssHeight,
      dpr,
      art,
      artWidthIn: desk.artWidthIn,
      artHeightIn: desk.artHeightIn,
      fit: desk.fit,
      mountColor,
      mountImage,
      mountWidthIn: desk.mountWidthIn,
      linerOn: desk.linerOn,
      linerColor: desk.linerColor,
      linerRevealIn: desk.linerRevealIn,
      frameWidthIn: desk.frameWidthIn,
      frameStyle: uploadedFrame ? null : frameStyle,
      moulding: mouldingImage,
      framePhoto: photo,
      opening: asPhoto ? warpQuad : null,
      glass: desk.glass,
    };
  }

  function patch(partial: Partial<DeskSettings>) {
    setDesk((current) => ({ ...current, ...partial }));
  }

  function setBoth(quad: Quad | null) {
    quadRef.current = quad;
    setLiveQuad(quad);
    setWarpQuad(quad);
  }

  function applyStudy(asset: StoredAsset, study: FrameStudy, bump: boolean) {
    setStudyMode(study.mode);
    setStudyFor(asset.id);
    setMadeFrame(study.useFinished);
    if (study.mode === 'photo') {
      setBoth(study.quad ?? defaultOpening());
      setConfidence(study.confidence);
      if (study.useFinished) {
        setStatus(
          'A finished frame was made from your sample. The moulding is continuous and the corners are closed. The picture stayed on this device. Drag a corner if it does not meet the inner edge.',
        );
      } else if (study.modelNote === 'unavailable') {
        setStatus('A finished frame needs a Gemini image key. The picture is fitted into this photo for now.');
      } else if (study.modelNote === 'failed') {
        setStatus('The model could not finish this sample. The picture is fitted into this photo for now.');
      } else {
        setStatus(
          study.confidence >= 0.45
            ? 'Opening found. Drag a corner if it sits off the inner edge.'
            : 'Drag the four corners onto the inside edge of the frame.',
        );
      }
    } else if (study.mode === 'wrap') {
      setBoth(null);
      setConfidence(null);
      const widen = bump && study.arms > 0 && deskRef.current.frameWidthIn < 1.5;
      const face = widen ? 2 : deskRef.current.frameWidthIn;
      if (widen) {
        setDesk((current) => ({
          ...current,
          frameId: asset.id,
          frameWidthIn: current.frameWidthIn < 1.5 ? 2 : current.frameWidthIn,
        }));
      }
      const width = formatInches(face);
      if (study.modelNote === 'built') {
        setStatus(
          `The frame is a continuous length of your sample, mitred at the corners. The frame face is ${width}.`,
        );
      } else if (study.modelNote === 'unavailable') {
        setStatus(
          `This sample is mitred on this device until a Gemini image key is added. The frame face is ${width}.`,
        );
      } else if (study.modelNote === 'failed') {
        setStatus(`The model could not finish this sample, so the corners are mitred on this device. The frame face is ${width}.`);
      } else if (study.modelNote === 'device' && study.arms >= 2) {
        setStatus(
          `The background was cleaned on this device. This moulding is mitred around the picture. The frame face is ${width}.`,
        );
      } else if (study.modelNote === 'device') {
        setStatus(`The background was cleaned on this device. This moulding is on the picture. The frame face is ${width}.`);
      } else if (study.arms >= 2) {
        setStatus(
          `Gemini erased the background. This moulding is mitred around the picture. The frame face is ${width}.`,
        );
      } else {
        setStatus(`Gemini erased the background. This moulding is on the picture. The frame face is ${width}.`);
      }
    } else {
      setBoth(null);
      setConfidence(null);
      setStatus('Could not see a frame in that photo. Photograph the moulding so the frame is the main object.');
    }
    setStudyTick((tick) => tick + 1);
  }

  function storeStudy(id: string, study: FrameStudy) {
    const previous = studies.current.get(id);
    if (previous?.texture && previous.texture !== study.texture) previous.texture.close();
    if (previous?.finished && previous.finished !== study.finished) previous.finished.close();
    studies.current.set(id, study);
  }

  function studyFromRead(read: FrameSampleRead, forced?: 'photo' | 'wrap'): FrameStudy {
    const auto: FrameStudy['auto'] =
      read.mode === 'opening'
        ? 'photo'
        : read.texture && (read.mode === 'corner' || read.mode === 'texture')
          ? 'wrap'
          : 'unread';
    const mode: FrameStudy['mode'] =
      forced === 'photo'
        ? 'photo'
        : forced === 'wrap'
          ? read.texture
            ? 'wrap'
            : 'unread'
          : auto;
    if (auto === 'unread' && mode === 'unread') read.texture?.close();
    return {
      auto,
      mode,
      texture: mode === 'unread' && auto === 'unread' ? null : read.texture,
      finished: null,
      useFinished: false,
      modelNote: null,
      quad: read.quad ?? (mode === 'photo' ? defaultOpening() : null),
      confidence: read.confidence,
      arms: read.mode === 'texture' ? 0 : read.arms,
    };
  }

  async function studyFromGenerated(blob: Blob, sampleTexture: ImageBitmap | null, arms: number): Promise<FrameStudy> {
    const prepared = await cropPlainBackdrop(blob);
    const read = await readFrameSample(prepared);
    if (read.mode === 'opening' && read.quad && read.confidence >= 0.45) {
      read.texture?.close();
      const finished = await createImageBitmap(prepared);
      return {
        auto: 'photo',
        mode: 'photo',
        texture: sampleTexture,
        finished,
        useFinished: true,
        modelNote: 'built',
        quad: read.quad,
        confidence: read.confidence,
        arms,
      };
    }
    if (read.texture) {
      let texture = read.texture;
      if (read.mode === 'texture') texture = await bitmapInnerDown(texture);
      return {
        auto: 'wrap',
        mode: 'wrap',
        texture,
        finished: null,
        useFinished: false,
        modelNote: 'built',
        quad: null,
        confidence: read.confidence,
        arms: Math.max(arms, 2),
      };
    }
    const finished = await createImageBitmap(prepared);
    return {
      auto: 'photo',
      mode: 'photo',
      texture: sampleTexture,
      finished,
      useFinished: true,
      modelNote: null,
      quad: read.quad ?? defaultOpening(),
      confidence: read.confidence,
      arms,
    };
  }

  async function cropPlainBackdrop(blob: Blob): Promise<Blob> {
    const bitmap = await createImageBitmap(blob);
    try {
      const scale = Math.min(1, 720 / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(16, Math.round(bitmap.width * scale));
      const height = Math.max(16, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return blob;
      ctx.drawImage(bitmap, 0, 0, width, height);
      const image = ctx.getImageData(0, 0, width, height);
      const box = plainBackdropBox(image.data, width, height);
      if (!box) return blob;
      const pad = 2;
      const x0 = Math.max(0, box.minX - pad) / width;
      const y0 = Math.max(0, box.minY - pad) / height;
      const x1 = Math.min(width, box.maxX + 1 + pad) / width;
      const y1 = Math.min(height, box.maxY + 1 + pad) / height;
      const cropW = Math.max(1, Math.round((x1 - x0) * bitmap.width));
      const cropH = Math.max(1, Math.round((y1 - y0) * bitmap.height));
      const out = document.createElement('canvas');
      out.width = cropW;
      out.height = cropH;
      const outCtx = out.getContext('2d');
      if (!outCtx) return blob;
      outCtx.drawImage(
        bitmap,
        Math.round(x0 * bitmap.width),
        Math.round(y0 * bitmap.height),
        cropW,
        cropH,
        0,
        0,
        cropW,
        cropH,
      );
      const cropped = await new Promise<Blob | null>((resolve) => out.toBlob((result) => resolve(result), 'image/jpeg', 0.92));
      return cropped ?? blob;
    } finally {
      bitmap.close();
    }
  }

  async function bitmapInnerDown(bitmap: ImageBitmap): Promise<ImageBitmap> {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return bitmap;
    ctx.drawImage(bitmap, 0, 0);
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    if (innerEdgeAtBottom(image.data, canvas.width, canvas.height)) return bitmap;
    ctx.setTransform(1, 0, 0, -1, 0, canvas.height);
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    return createImageBitmap(canvas);
  }

  async function studyFrame(
    asset: StoredAsset,
    forced?: 'photo' | 'wrap' | 'model',
    opening?: { width: number; height: number },
    cleanedOnDevice = false,
  ) {
    const token = ++detectToken.current;
    const cached = studies.current.get(asset.id);
    if (cached && !forced) {
      const mode = cached.auto;
      const next =
        cached.mode === mode
          ? cached
          : {
              ...cached,
              mode,
              useFinished: mode === 'photo' && cached.finished !== null,
            };
      if (next !== cached) storeStudy(asset.id, next);
      applyStudy(asset, next, false);
      return;
    }
    if (cached?.texture && forced === 'wrap' && cached.auto !== 'unread') {
      const next = { ...cached, mode: 'wrap' as const, useFinished: false };
      storeStudy(asset.id, next);
      applyStudy(asset, next, true);
      return;
    }
    if (forced === 'photo' && cached && cached.auto !== 'unread' && (cached.quad || cached.finished)) {
      const useFinished = cached.auto === 'photo' && cached.finished !== null;
      const next = { ...cached, mode: 'photo' as const, useFinished };
      storeStudy(asset.id, next);
      applyStudy(asset, next, false);
      return;
    }
    setBusy(true);
    setStatus(forced === 'model' ? 'Making a finished frame from your sample. The picture stays on this device.' : 'Reading the frame sample…');
    try {
      if (forced !== 'model' && asset.id !== SAMPLE_FRAME_ID) {
        const saved = await loadFinish(asset.id);
        if (token !== detectToken.current) return;
        if (saved) {
          try {
            const decoded = await imageFromBytes(new Uint8Array(await saved.blob.arrayBuffer()), 'Finished frame');
            if (token !== detectToken.current) return;
            const study = await studyFromGenerated(decoded.blob, cached?.texture ?? null, cached?.arms ?? 0);
            if (token !== detectToken.current) {
              study.finished?.close();
              if (study.texture && study.texture !== cached?.texture) study.texture.close();
              return;
            }
            storeStudy(asset.id, study);
            applyStudy(asset, study, false);
            return;
          } catch {
            await deleteFinish(asset.id).catch(() => undefined);
          }
        }
      }

      const read = await readFrameSample(asset.blob);
      if (token !== detectToken.current) {
        read.texture?.close();
        return;
      }
      const tryModel = asset.id !== SAMPLE_FRAME_ID && forced === 'model';
      if (tryModel) {
        setStatus('Making a finished frame from your sample. The picture stays on this device.');
        const width = opening?.width ?? deskRef.current.artWidthIn;
        const height = opening?.height ?? deskRef.current.artHeightIn;
        const posted = isDeviceApp()
          ? await finishOnDevice(asset.blob, width, height)
          : await postFrameSample(asset.blob, width, height);
        if (token !== detectToken.current) {
          read.texture?.close();
          return;
        }
        if (posted.ok) {
          try {
            const decoded = await imageFromBytes(posted.bytes, 'Finished frame');
            const study = await studyFromGenerated(
              decoded.blob,
              read.texture,
              read.mode === 'texture' ? 0 : read.arms,
            );
            if (token !== detectToken.current) {
              study.finished?.close();
              if (study.texture && study.texture !== read.texture) study.texture.close();
              read.texture?.close();
              return;
            }
            if (read.texture && read.texture !== study.texture) read.texture.close();
            try {
              await saveFinish({ id: asset.id, blob: decoded.blob, createdAt: Date.now() });
            } catch {
              /* The preview still uses the frame for this visit. */
            }
            storeStudy(asset.id, study);
            applyStudy(asset, study, false);
            return;
          } catch {
            /* The local mitre still frames the sample. */
          }
        }
        const study = studyFromRead(read);
        study.modelNote = posted.ok ? 'failed' : posted.reason === 'unavailable' ? 'unavailable' : 'failed';
        storeStudy(asset.id, study);
        applyStudy(asset, study, study.mode === 'wrap');
        return;
      }
      const study = studyFromRead(read, forced === 'model' ? undefined : forced);
      if (cleanedOnDevice) study.modelNote = 'device';
      storeStudy(asset.id, study);
      applyStudy(asset, study, study.mode === 'wrap');
    } catch {
      if (token !== detectToken.current) return;
      setStatus('Could not read that frame sample.');
    } finally {
      if (token === detectToken.current) setBusy(false);
    }
  }

  function chooseFrame(id: string) {
    setPendingDelete(null);
    setReason('');
    const asset = frames.find(
      (item) => item.id === id && (item.kind === 'frame-photo' || item.kind === 'moulding'),
    );
    patch({ frameId: id });
    if (asset) {
      void studyFrame(asset);
      return;
    }
    detectToken.current += 1;
    setBoth(null);
    setConfidence(null);
    setStudyMode('plain');
    setStudyFor(null);
    setStudyTick((tick) => tick + 1);
  }

  async function erasedMoulding(bytes: Uint8Array, name: string): Promise<{ image: DecodedImage; onDevice: boolean }> {
    const scaled = await imageFromBytes(bytes, name);
    const posted = isDeviceApp() ? await eraseOnDevice(scaled.blob) : await postEraseSample(scaled.blob);
    if (posted.ok) {
      const cut = await pngFromErased(posted.bytes, name);
      if (cut) return { image: cut, onDevice: false };
    }
    const reason = posted.ok ? 'failed' : posted.reason;
    setStatus(
      reason === 'unavailable'
        ? 'Gemini has no image key yet, so the background is being cleaned on this device. The picture stayed here.'
        : reason === 'limited'
          ? 'Gemini is busy, so the background is being cleaned on this device. The picture stayed here.'
          : 'Gemini did not return a cutout, so the background is being cleaned on this device. The picture stayed here.',
    );
    return { image: await mouldingSamplePng(bytes, name), onDevice: true };
  }

  async function addFiles(kind: AssetKind, list: File[]) {
    const incoming = list.filter((file) => file.size > 0).slice(0, 20);
    if (incoming.length === 0) return;
    const room = MAX_LIBRARY - assets.length;
    if (room <= 0) {
      setStatus(`The library holds ${MAX_LIBRARY} uploads. Remove one, then add another.`);
      return;
    }
    const batch = incoming.slice(0, room);
    setBusy(true);
    if (kind === 'moulding' || kind === 'frame-photo') {
      setStatus('Gemini is erasing the background. Only this frame sample is sent. The picture stays on this device.');
    }
    let added = 0;
    let skipped = incoming.length - batch.length;
    let cleanedOnDevice = false;
    const created: StoredAsset[] = [];
    for (const file of batch) {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const prepared =
          kind === 'moulding' || kind === 'frame-photo' ? await erasedMoulding(bytes, file.name) : null;
        const image = prepared ? prepared.image : await imageFromBytes(bytes, file.name);
        if (created.length === 0) cleanedOnDevice = prepared?.onDevice ?? false;
        const asset: StoredAsset = {
          id: newId(),
          kind,
          name: image.name,
          blob: image.blob,
          width: image.width,
          height: image.height,
          createdAt: Date.now(),
        };
        await saveAsset(asset);
        created.push(asset);
        added += 1;
      } catch (error) {
        skipped += 1;
        setStatus(imageErrorMessage(error));
      }
    }
    if (created.length > 0) {
      setAssets((current) => [...created, ...current]);
      const first = created[0];
      if (kind === 'picture') patch({ pictureId: first.id });
      if (kind === 'mount') patch({ mountId: first.id });
      if (kind === 'moulding' || kind === 'frame-photo') {
        patch({ frameId: first.id });
        await studyFrame(first, undefined, undefined, cleanedOnDevice);
      } else if (skipped === 0) {
        setStatus(added === 1 ? `Added ${first.name}.` : `Added ${added} photos.`);
      }
    }
    setBusy(false);
  }

  async function removeAsset(id: string) {
    if (pendingDelete !== id) {
      setPendingDelete(id);
      return;
    }
    setPendingDelete(null);
    try {
      await deleteAsset(id);
    } catch {
      setStatus('Could not remove that sample.');
      return;
    }
    urls.current.get(id) && URL.revokeObjectURL(urls.current.get(id)!);
    urls.current.delete(id);
    bitmaps.current.get(id)?.close();
    bitmaps.current.delete(id);
    const study = studies.current.get(id);
    study?.texture?.close();
    study?.finished?.close();
    studies.current.delete(id);
    if (studyFor === id) {
      setStudyMode('plain');
      setStudyFor(null);
      setMadeFrame(false);
    }
    setAssets((current) => current.filter((asset) => asset.id !== id));
    setDesk((current) => ({
      ...current,
      pictureId: current.pictureId === id ? SAMPLE_PICTURE_ID : current.pictureId,
      frameId: current.frameId === id ? 'walnut' : current.frameId,
      mountId: current.mountId === id ? 'cream' : current.mountId,
    }));
    if (desk.frameId === id) setBoth(null);
    setStatus('Removed from this browser.');
  }

  async function suggest() {
    if (!picture) return;
    setBusy(true);
    try {
      const pixels = await pixelsFromBlob(picture.blob);
      const suggestion = suggestPairing(
        pixels.data,
        pixels.width,
        pixels.height,
        desk.artWidthIn,
        desk.artHeightIn,
      );
      const keepFrame = Boolean(uploadedFrame);
      setDesk((current) => ({
        ...current,
        frameId: keepFrame ? current.frameId : suggestion.frameId,
        mountId: suggestion.mountId,
        mountWidthIn: suggestion.mountWidthIn,
        linerOn: false,
      }));
      if (!keepFrame) {
        detectToken.current += 1;
        setBoth(null);
        setConfidence(null);
        setStudyMode('plain');
        setStudyFor(null);
      }
      setReason(
        keepFrame
          ? `${suggestion.mountName} mount at ${formatInches(suggestion.mountWidthIn)}. The frame sample stays. ${suggestion.reason}`
          : `${suggestion.frameName} frame, ${suggestion.mountName.toLowerCase()} mount at ${formatInches(suggestion.mountWidthIn)}. ${suggestion.reason}`,
      );
    } catch {
      setStatus('Could not read the picture colours.');
    } finally {
      setBusy(false);
    }
  }

  async function saveCurrent() {
    const id = desk.jobId || newId();
    const name = sanitizeLabel(desk.jobName) || 'Untitled job';
    const job: StoredJob = {
      ...desk,
      id,
      jobId: id,
      jobName: name,
      opening: warpQuad,
      updatedAt: Date.now(),
    };
    try {
      if (!desk.jobId && jobs.length >= MAX_JOBS) {
        const oldest = [...jobs].sort((a, b) => a.updatedAt - b.updatedAt)[0];
        if (oldest) await deleteJob(oldest.id);
      }
      await saveJob(job);
      setJobs((current) => [job, ...current.filter((item) => item.id !== id)].slice(0, MAX_JOBS));
      patch({ jobId: id, jobName: name });
      setStatus(`Saved ${name}.`);
    } catch (error) {
      setStatus(
        error instanceof StorageFullError
          ? 'This browser is out of space. Remove a few pictures, then try again.'
          : 'Could not save that job.',
      );
    }
  }

  function openJob(id: string) {
    const job = jobs.find((item) => item.id === id);
    if (!job) return;
    const next = parseSettings(JSON.stringify(job));
    if (!next) return;
    detectToken.current += 1;
    setDesk({ ...next, jobId: job.id, jobName: sanitizeLabel(job.jobName) || next.jobName });
    setBoth(job.opening);
    setConfidence(null);
    setReason('');
    const asset = frames.find(
      (item) => item.id === next.frameId && (item.kind === 'frame-photo' || item.kind === 'moulding'),
    );
    if (asset) {
      void studyFrame(asset);
    } else {
      setStudyMode('plain');
      setStudyFor(null);
    }
    setStatus(`Opened ${sanitizeLabel(job.jobName) || 'job'}.`);
  }

  async function removeJob() {
    if (!desk.jobId) return;
    if (pendingDelete !== `job:${desk.jobId}`) {
      setPendingDelete(`job:${desk.jobId}`);
      return;
    }
    const id = desk.jobId;
    setPendingDelete(null);
    try {
      await deleteJob(id);
    } catch {
      setStatus('Could not delete that job.');
      return;
    }
    setJobs((current) => current.filter((job) => job.id !== id));
    patch({ jobId: '', jobName: '' });
    setStatus('Job deleted. The picture and frame stay on the bench.');
  }

  async function download() {
    const canvas = document.createElement('canvas');
    let css = { w: 1200, h: 900 };
    if (framePhoto) {
      const long = Math.max(framePhoto.width, framePhoto.height);
      const scale = Math.min(1, 1600 / long);
      css = { w: framePhoto.width * scale, h: framePhoto.height * scale };
    } else {
      const long = Math.max(outside.w, outside.h);
      const ppi = 1500 / long;
      css = { w: outside.w * ppi + 120, h: outside.h * ppi + 120 };
    }
    const request = await buildRequest(canvas, css.w, css.h, 1);
    compose(request);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) {
      setStatus('Could not prepare the download.');
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = downloadName(desk.jobName);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  async function exportLibrary() {
    setBusy(true);
    try {
      const payload = await Promise.all(
        assets.map(async (asset) => ({
          id: asset.id,
          kind: asset.kind,
          name: asset.name,
          bytes: new Uint8Array(await asset.blob.arrayBuffer()),
        })),
      );
      const json = buildLibraryExport(payload, jobs);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'frame-desk-library.json';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      setStatus('Library downloaded. It contains your pictures, so keep the file private.');
    } catch {
      setStatus('Could not export the library.');
    } finally {
      setBusy(false);
    }
  }

  async function importLibrary(file: File) {
    if (file.size > MAX_IMPORT_BYTES) {
      setStatus('That library file is too large.');
      return;
    }
    setBusy(true);
    try {
      const text = await file.text();
      const parsed = parseLibraryExport(text);
      if ('error' in parsed) {
        setStatus(parsed.error);
        return;
      }
      let added = 0;
      for (const item of parsed.assets) {
        if (assets.length + added >= MAX_LIBRARY) break;
        try {
          const image = await imageFromBytes(item.bytes, item.name);
          const asset: StoredAsset = {
            id: item.id || newId(),
            kind: item.kind,
            name: image.name,
            blob: image.blob,
            width: image.width,
            height: image.height,
            createdAt: Date.now(),
          };
          await saveAsset(asset);
          setAssets((current) => [asset, ...current.filter((existing) => existing.id !== asset.id)]);
          added += 1;
        } catch {
          /* Skip a bad image and keep going. */
        }
      }
      for (const job of parsed.jobs) {
        const id = job.id || newId();
        const next = { ...job, id, jobId: id };
        await saveJob(next);
        setJobs((current) => [next, ...current.filter((existing) => existing.id !== id)].slice(0, MAX_JOBS));
      }
      setStatus(
        added === 0 && parsed.jobs.length === 0
          ? 'Nothing in that file could be imported.'
          : `Imported ${added} photo${added === 1 ? '' : 's'}.`,
      );
    } catch {
      setStatus('Could not import that file.');
    } finally {
      setBusy(false);
    }
  }

  function pointerToQuad(event: React.PointerEvent) {
    const current = layoutRef.current;
    const stage = stageRef.current;
    if (!current || !stage || current.photoW < 1) return null;
    const rect = stage.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left - current.photoX) / current.photoW,
      y: (event.clientY - rect.top - current.photoY) / current.photoH,
    };
  }

  function moveCorner(index: number, x: number, y: number, commit: boolean) {
    const prev = quadRef.current ?? defaultOpening();
    const next = applyCorner(prev, index, x, y);
    quadRef.current = next;
    setLiveQuad(next);
    if (commit) setWarpQuad(next);
  }

  const presetIndex = ART_PRESETS.findIndex(
    (item) => Math.abs(item.w - desk.artWidthIn) < 0.01 && Math.abs(item.h - desk.artHeightIn) < 0.01,
  );

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <p className="wordmark">Frame Desk</p>
          <p className="tagline">Picture, mount, and frame, to scale.</p>
        </div>
        <label className="job-name">
          <span>Job</span>
          <input
            value={desk.jobName}
            maxLength={80}
            placeholder="Customer or job"
            onChange={(event) => patch({ jobName: sanitizeLabel(event.target.value) })}
          />
        </label>
        <div className="top-actions">
          <label className="job-pick">
            <span className="visually-hidden">Saved jobs</span>
            <select value={desk.jobId} onChange={(event) => openJob(event.target.value)}>
              <option value="">Saved jobs</option>
              {jobs.map((job) => (
                <option key={job.id} value={job.id}>
                  {job.jobName || 'Untitled job'}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="ghost" onClick={() => patch({ jobId: '', jobName: '' })}>
            New job
          </button>
          <button type="button" className="ghost" onClick={() => void saveCurrent()}>
            Save job
          </button>
          <button type="button" className="ghost" onClick={() => window.print()}>
            Print
          </button>
          <button type="button" className="primary" onClick={() => void download()}>
            Download
          </button>
        </div>
      </header>

      <div className="workspace">
        <aside className="library">
          <section
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              void addFiles('picture', [...event.dataTransfer.files]);
            }}
          >
            <h2>Pictures</h2>
            <p className="hint">The print the customer brought in. Drop it here.</p>
            <div className="tiles">
              <button type="button" className="tile add" onClick={() => pictureInput.current?.click()}>
                <span className="thumb add-thumb">Add</span>
                <span className="tile-name">Pictures</span>
              </button>
              {pictures.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={item.id === picture?.id ? 'tile selected' : 'tile'}
                  onClick={() => {
                    setPendingDelete(null);
                    patch({ pictureId: item.id });
                  }}
                >
                  <span className="thumb">
                    <img src={urlFor(item)} alt="" />
                  </span>
                  <span className="tile-name">{item.name}</span>
                </button>
              ))}
            </div>
          </section>

          <section>
            <h2>Frames</h2>
            <p className="hint">
              Photograph a corner, or just a glimpse, of a frame. Gemini erases the background first, then that moulding is mitred around the picture. The picture stays on this device. Photograph a whole frame, straight on, and the picture is fitted into the opening.
            </p>
            <div className="button-row">
              <label className="primary file-button">
                Photograph a frame
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={(event) => {
                    const files = [...(event.target.files ?? [])];
                    event.target.value = '';
                    if (files.length > 0) void addFiles('frame-photo', files);
                  }}
                />
              </label>
              <label className="ghost file-button">
                Upload frame photo
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                  onChange={(event) => {
                    const files = [...(event.target.files ?? [])];
                    event.target.value = '';
                    if (files.length > 0) void addFiles('frame-photo', files);
                  }}
                />
              </label>
              <label className="ghost file-button">
                Add moulding
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                  onChange={(event) => {
                    const files = [...(event.target.files ?? [])];
                    event.target.value = '';
                    if (files.length > 0) void addFiles('moulding', files);
                  }}
                />
              </label>
            </div>
            <p className="status">{status}</p>
            <div className="tiles">
              {frames.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={item.id === desk.frameId ? 'tile selected' : 'tile'}
                  onClick={() => chooseFrame(item.id)}
                >
                  <span className="thumb">
                    <img src={urlFor(item)} alt="" />
                  </span>
                  <span className="tile-name">{item.name}</span>
                </button>
              ))}
              {FRAME_LOOKS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={item.id === desk.frameId ? 'tile selected' : 'tile'}
                  onClick={() => chooseFrame(item.id)}
                >
                  <span className="thumb">
                    <span className="mini-frame" style={{ borderColor: item.swatch, backgroundColor: item.swatch }}>
                      <span className="mini-opening" />
                    </span>
                  </span>
                  <span className="tile-name">{item.name}</span>
                </button>
              ))}
              <button
                type="button"
                className={desk.frameId === NO_FRAME_ID ? 'tile selected' : 'tile'}
                onClick={() => chooseFrame(NO_FRAME_ID)}
              >
                <span className="thumb">
                  <span className="mini-none">No frame</span>
                </span>
                <span className="tile-name">Mount only</span>
              </button>
            </div>
          </section>

          <section>
            <h2>Mounts</h2>
            <p className="hint">The border between the picture and the frame. Add as many boards as you stock.</p>
            <div className="tiles">
              <button type="button" className="tile add" onClick={() => mountInput.current?.click()}>
                <span className="thumb add-thumb">Add</span>
                <span className="tile-name">Mount</span>
              </button>
              {mounts.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={item.id === desk.mountId ? 'tile selected' : 'tile'}
                  onClick={() => patch({ mountId: item.id })}
                >
                  <span className="thumb">
                    <img src={urlFor(item)} alt="" />
                  </span>
                  <span className="tile-name">{item.name}</span>
                </button>
              ))}
              {MOUNTS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={item.id === desk.mountId ? 'tile selected' : 'tile'}
                  onClick={() => patch({ mountId: item.id })}
                >
                  <span className="thumb" style={{ backgroundColor: item.color }} />
                  <span className="tile-name">{item.name}</span>
                </button>
              ))}
              <label className={desk.mountId === CUSTOM_MOUNT_ID ? 'tile selected' : 'tile'}>
                <span className="thumb" style={{ backgroundColor: sanitizeColor(desk.customMount, '#f3e6c8') }}>
                  <input
                    type="color"
                    value={sanitizeColor(desk.customMount, '#f3e6c8')}
                    aria-label="Custom mount colour"
                    onChange={(event) => {
                      const color = sanitizeColor(event.target.value, desk.customMount);
                      patch({ customMount: color, mountId: CUSTOM_MOUNT_ID });
                    }}
                  />
                </span>
                <span className="tile-name">Custom</span>
              </label>
            </div>
          </section>

          {picture && picture.id !== SAMPLE_PICTURE_ID && (
            <button type="button" className="text-button" onClick={() => void removeAsset(picture.id)}>
              {pendingDelete === picture.id ? 'Confirm remove picture' : 'Remove picture'}
            </button>
          )}
          {desk.frameId !== NO_FRAME_ID && !frameStyle && desk.frameId !== SAMPLE_FRAME_ID && (
            <button type="button" className="text-button" onClick={() => void removeAsset(desk.frameId)}>
              {pendingDelete === desk.frameId ? 'Confirm remove frame' : 'Remove frame'}
            </button>
          )}
          {mountAsset && (
            <button type="button" className="text-button" onClick={() => void removeAsset(mountAsset.id)}>
              {pendingDelete === mountAsset.id ? 'Confirm remove mount' : 'Remove mount'}
            </button>
          )}

          <div className="library-footer">
            <button type="button" className="text-button" onClick={() => void exportLibrary()} disabled={busy}>
              Export library
            </button>
            <button type="button" className="text-button" onClick={() => importInput.current?.click()} disabled={busy}>
              Import library
            </button>
            <p className="hint">Customer pictures stay in this browser on this device.</p>
          </div>
        </aside>

        <div className="stage-column">
          <div
            className="stage"
            ref={stageRef}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              void addFiles('picture', [...event.dataTransfer.files]);
            }}
          >
            <canvas ref={baseRef} data-testid="preview" aria-label="Framed preview" />
            <canvas ref={guideRef} className="guide-canvas" />
            {photoMode && layout && liveQuad && layout.photoW > 0 &&
              liveQuad.map((point, index) => (
                <button
                  key={CORNERS[index]}
                  type="button"
                  className="handle"
                  style={{
                    left: layout.photoX + point.x * layout.photoW,
                    top: layout.photoY + point.y * layout.photoH,
                  }}
                  aria-label={CORNERS[index]}
                  onPointerDown={(event) => {
                    event.preventDefault();
                    event.currentTarget.setPointerCapture(event.pointerId);
                    dragRef.current = index;
                  }}
                  onPointerMove={(event) => {
                    if (dragRef.current !== index) return;
                    const next = pointerToQuad(event);
                    if (!next) return;
                    moveCorner(index, next.x, next.y, false);
                  }}
                  onPointerUp={(event) => {
                    if (dragRef.current !== index) return;
                    dragRef.current = null;
                    const next = pointerToQuad(event);
                    if (next) moveCorner(index, next.x, next.y, true);
                    else setWarpQuad(quadRef.current);
                  }}
                  onKeyDown={(event) => {
                    const step = event.shiftKey ? 0.02 : 0.005;
                    const key = event.key;
                    const move =
                      key === 'ArrowLeft'
                        ? [-step, 0]
                        : key === 'ArrowRight'
                          ? [step, 0]
                          : key === 'ArrowUp'
                            ? [0, -step]
                            : key === 'ArrowDown'
                              ? [0, step]
                              : null;
                    if (!move || !quadRef.current) return;
                    event.preventDefault();
                    const current = quadRef.current[index];
                    moveCorner(index, current.x + move[0], current.y + move[1], true);
                  }}
                />
              ))}
          </div>
          <div className="readout">
            {photoMode ? (
              <div>
                <p className="outside-label">Fitted into the frame photo</p>
                <strong data-testid="outside-size">
                  {formatPair(desk.artWidthIn, desk.artHeightIn)}
                </strong>
                <p className="outside-detail">
                  Picture {formatPair(desk.artWidthIn, desk.artHeightIn)} in · mount {formatInches(desk.mountWidthIn)} each side
                </p>
              </div>
            ) : (
              <div>
                <p className="outside-label">Outside size</p>
                <strong data-testid="outside-size">{formatPair(outside.w, outside.h)}</strong>
                <p className="outside-detail">
                  {formatPair(outside.w, outside.h)} in · {formatCm(outside.w)} × {formatCm(outside.h)} cm
                </p>
                <p className="outside-detail">
                  {formatPair(desk.artWidthIn, desk.artHeightIn)} picture · {formatInches(desk.mountWidthIn)} mount ·{' '}
                  {frameInches === 0 ? 'no frame' : `${formatInches(frameInches)} frame`}
                  {wrapMode ? ' · framed with your sample' : ''}
                </p>
              </div>
            )}
          </div>
        </div>

        <aside className="controls">
          {deviceApp ? (
            <section>
              <h2>This phone</h2>
              <p className="hint">
                The app file you share has no image key. Save a Google AI Studio key here to make a finished frame. It stays in this phone&apos;s secure storage.
              </p>
              <label className="field">
                <span>Image key</span>
                <input
                  type="password"
                  value={deviceKeyDraft}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  maxLength={128}
                  placeholder={deviceKeySaved ? 'A key is saved on this phone' : 'Paste the key from AI Studio'}
                  onFocus={() => void protectDeviceKey(true)}
                  onBlur={() => void protectDeviceKey(false)}
                  onChange={(event) => setDeviceKeyDraft(event.target.value)}
                />
              </label>
              <div className="button-row">
                <button
                  type="button"
                  className="primary"
                  onClick={() => {
                    const draft = deviceKeyDraft;
                    setDeviceKeyDraft('');
                    void saveDeviceImageKey(draft).then((saved) => {
                      setDeviceKeySaved(saved);
                      setStatus(
                        saved
                          ? 'The image key is saved on this phone. It is not in the app file.'
                          : 'That image key was not saved. Use the key from Google AI Studio.',
                      );
                    });
                  }}
                >
                  Save key on this phone
                </button>
                {deviceKeySaved ? (
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => {
                      void clearDeviceImageKey().then(() => {
                        setDeviceKeySaved(false);
                        setDeviceKeyDraft('');
                        setStatus('The image key was removed from this phone.');
                      });
                    }}
                  >
                    Remove key
                  </button>
                ) : null}
              </div>
            </section>
          ) : null}
          <section>
            <h2>Picture size</h2>
            <p className="hint">The opening you will cut, in inches. Not the camera pixel size.</p>
            <label className="field">
              <span>Common sizes</span>
              <select
                value={presetIndex >= 0 ? String(presetIndex) : ''}
                onChange={(event) => {
                  const index = Number(event.target.value);
                  const preset = ART_PRESETS[index];
                  if (!preset) return;
                  patch({ artWidthIn: preset.w, artHeightIn: preset.h });
                }}
              >
                <option value="">Custom</option>
                {ART_PRESETS.map((item, index) => (
                  <option key={`${item.w}x${item.h}`} value={index}>
                    {formatPair(item.w, item.h)}
                  </option>
                ))}
              </select>
            </label>
            <div className="size-row">
              <label className="field">
                <span>Width</span>
                <input
                  type="number"
                  min={1}
                  max={80}
                  step={0.125}
                  value={desk.artWidthIn}
                  onChange={(event) =>
                    patch({ artWidthIn: clampNumber(event.target.valueAsNumber, 1, 80, desk.artWidthIn) })
                  }
                />
              </label>
              <button
                type="button"
                className="ghost swap"
                onClick={() => patch({ artWidthIn: desk.artHeightIn, artHeightIn: desk.artWidthIn })}
              >
                Swap
              </button>
              <label className="field">
                <span>Height</span>
                <input
                  type="number"
                  min={1}
                  max={80}
                  step={0.125}
                  value={desk.artHeightIn}
                  onChange={(event) =>
                    patch({ artHeightIn: clampNumber(event.target.valueAsNumber, 1, 80, desk.artHeightIn) })
                  }
                />
              </label>
            </div>
            <div className="segment" role="group" aria-label="How the picture sits in the opening">
              <button type="button" aria-pressed={desk.fit === 'contain'} onClick={() => patch({ fit: 'contain' })}>
                Whole picture
              </button>
              <button type="button" aria-pressed={desk.fit === 'cover'} onClick={() => patch({ fit: 'cover' })}>
                Crop to size
              </button>
            </div>
            {mismatch && desk.fit === 'contain' && (
              <p className="hint">This picture’s shape does not match the size. Change the size, or use Crop to size.</p>
            )}
            {mismatch && desk.fit === 'cover' && (
              <p className="hint">Crop to size cuts the picture so it fills the opening.</p>
            )}
          </section>

          <section>
            <h2>Mount width</h2>
            <p className="hint">Each side, in inches. 1½ is one and a half. Type any other width, such as 1.2.</p>
            <div className="chips">
              {MOUNT_WIDTHS.map((width) => (
                <button
                  key={width}
                  type="button"
                  className={Math.abs(desk.mountWidthIn - width) < 0.01 ? 'chip selected' : 'chip'}
                  onClick={() => setMountWidth(width)}
                >
                  {formatInches(width)}
                </button>
              ))}
            </div>
            <label className="field inline">
              <span>Custom</span>
              <input
                type="number"
                min={0}
                max={8}
                step={0.125}
                value={desk.mountWidthIn}
                onChange={(event) => setMountWidth(event.target.valueAsNumber)}
              />
              <span>{formatInches(desk.mountWidthIn)} each side</span>
            </label>
            <button
              type="button"
              className="ghost"
              aria-pressed={desk.linerOn}
              disabled={desk.mountWidthIn < 0.5}
              onClick={() => patch({ linerOn: !desk.linerOn })}
            >
              {desk.linerOn ? 'Liner on' : 'Add a liner'}
            </button>
            {desk.linerOn && (
              <div className="liner">
                <p className="hint">The liner sits inside the mount. It does not change the outside size.</p>
                <div className="chips">
                  {LINER_REVEALS.map((width) => (
                    <button
                      key={width}
                      type="button"
                      className={Math.abs(desk.linerRevealIn - width) < 0.01 ? 'chip selected' : 'chip'}
                      onClick={() => patch({ linerRevealIn: width })}
                    >
                      {formatInches(width)}
                    </button>
                  ))}
                </div>
                <label className="field inline">
                  <span>Liner colour</span>
                  <input
                    type="color"
                    value={sanitizeColor(desk.linerColor, '#2a2a2a')}
                    aria-label="Liner colour"
                    onChange={(event) =>
                      patch({ linerColor: sanitizeColor(event.target.value, desk.linerColor) })
                    }
                  />
                </label>
              </div>
            )}
          </section>

          {!photoMode && desk.frameId !== NO_FRAME_ID && (
            <section>
              <h2>Frame face</h2>
              <p className="hint">
                {wrapMode
                  ? 'The width of this sample, in inches. Each side is added to the outside size.'
                  : 'The width of the moulding, in inches.'}
              </p>
              <div className="chips">
                {FRAME_WIDTHS.map((width) => (
                  <button
                    key={width}
                    type="button"
                    className={Math.abs(desk.frameWidthIn - width) < 0.01 ? 'chip selected' : 'chip'}
                    onClick={() => patch({ frameWidthIn: width })}
                  >
                    {formatInches(width)}
                  </button>
                ))}
              </div>
              <label className="field inline">
                <span>Custom</span>
                <input
                  type="number"
                  min={0.25}
                  max={6}
                  step={0.125}
                  value={desk.frameWidthIn}
                  onChange={(event) =>
                    patch({ frameWidthIn: clampNumber(event.target.valueAsNumber, 0.25, 6, desk.frameWidthIn) })
                  }
                />
              </label>
              {wrapMode && uploadedFrame && (
                <button
                  type="button"
                  className="ghost"
                  disabled={busy}
                  onClick={() => void studyFrame(uploadedFrame, 'model')}
                >
                  Make a finished frame
                </button>
              )}
              {wrapMode && uploadedFrame && (
                <button
                  type="button"
                  className="ghost"
                  disabled={busy}
                  onClick={() => void studyFrame(uploadedFrame, 'photo')}
                >
                  Fit inside the opening instead
                </button>
              )}
            </section>
          )}

          {photoMode && (
            <section>
              <h2>Frame photo</h2>
              <p className="hint">
                {madeFrame
                  ? 'A finished frame was made from the sample. The picture was not sent. Drag a corner if it does not meet the inner edge.'
                  : confidence !== null && confidence < 0.45
                    ? 'The opening is uncertain. Drag the corners onto the inner edge.'
                    : 'Drag a corner if the picture does not meet the inner edge.'}
              </p>
              {madeFrame && uploadedFrame && (
                <button
                  type="button"
                  className="ghost"
                  disabled={busy}
                  onClick={() => void studyFrame(uploadedFrame, 'model')}
                >
                  Make the frame again
                </button>
              )}
              <button
                type="button"
                className="ghost"
                disabled={busy || !uploadedFrame}
                onClick={() => uploadedFrame && void studyFrame(uploadedFrame, 'photo')}
              >
                Find the opening again
              </button>
              {uploadedFrame && (
                <button
                  type="button"
                  className="ghost"
                  disabled={busy}
                  onClick={() => void studyFrame(uploadedFrame, 'wrap')}
                >
                  Wrap this sample around the picture
                </button>
              )}
            </section>
          )}

          <section>
            <h2>Pairing</h2>
            <button type="button" className="primary" disabled={busy || !picture} onClick={() => void suggest()}>
              Suggest a fit
            </button>
            <p className="hint">Chosen on this device from the picture’s colours. Nothing is sent away.</p>
            {reason && <p className="reason">{reason}</p>}
            <button
              type="button"
              className="ghost"
              aria-pressed={desk.glass}
              onClick={() => patch({ glass: !desk.glass })}
            >
              {desk.glass ? 'Glass on' : 'Glass off'}
            </button>
          </section>

          {desk.jobId && (
            <button type="button" className="text-button" onClick={() => void removeJob()}>
              {pendingDelete === `job:${desk.jobId}` ? 'Confirm delete job' : 'Delete job'}
            </button>
          )}
          <p className="status" role="status">
            {status}
          </p>
        </aside>
      </div>

      <input
        ref={pictureInput}
        className="visually-hidden"
        type="file"
        accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
        multiple
        tabIndex={-1}
        onChange={(event) => {
          void addFiles('picture', [...(event.target.files ?? [])]);
          event.target.value = '';
        }}
      />
      <input
        ref={mountInput}
        className="visually-hidden"
        type="file"
        accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
        multiple
        tabIndex={-1}
        onChange={(event) => {
          void addFiles('mount', [...(event.target.files ?? [])]);
          event.target.value = '';
        }}
      />
      <input
        ref={importInput}
        className="visually-hidden"
        type="file"
        accept="application/json,.json"
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void importLibrary(file);
          event.target.value = '';
        }}
      />
    </div>
  );

  function setMountWidth(value: number) {
    setDesk((current) => {
      const mountWidthIn = clampNumber(value, 0, 8, current.mountWidthIn);
      return {
        ...current,
        mountWidthIn,
        linerOn: mountWidthIn < 0.5 ? false : current.linerOn,
        linerRevealIn: Math.min(current.linerRevealIn, Math.max(0.125, mountWidthIn - 0.125)),
      };
    });
  }
}

function defaultOpening(): Quad {
  return [
    { x: 0.16, y: 0.16 },
    { x: 0.84, y: 0.16 },
    { x: 0.84, y: 0.84 },
    { x: 0.16, y: 0.84 },
  ];
}

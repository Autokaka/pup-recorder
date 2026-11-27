// Created by Autokaka (qq1909698494@gmail.com) on 2026/06/02.

type Vec4 = [number, number, number, number];

interface Box {
  width: number;
  height: number;
}

interface FitInput {
  srcW: number;
  srcH: number;
  dstW: number;
  dstH: number;
  fit: string;
}

// Paint-relevant cascade, mirrored wholesale; visibility stays ours and fit/position are applied by the draw (fitRect).
const MIRROR_PROPS = [
  "display",
  "padding",
  "background",
  "borderRadius",
  "borderTopLeftRadius",
  "borderTopRightRadius",
  "borderBottomLeftRadius",
  "borderBottomRightRadius",
  "borderWidth",
  "borderStyle",
  "borderColor",
  "transform",
  "translate",
  "scale",
  "rotate",
  "transformOrigin",
  "filter",
  "clipPath",
  "boxShadow",
  "opacity",
  "mixBlendMode",
  "mask",
  "zIndex",
] as const;

interface PosToken {
  kind: "frac" | "len";
  value: number;
}

type PosPair = [PosToken, PosToken];

const CENTERED: PosPair = [
  { kind: "frac", value: 0.5 },
  { kind: "frac", value: 0.5 },
];

interface Pose {
  /** Element content box in CSS px: the one space fitRect works in, and the canvas backing maps onto it. */
  box: Box;
  pos: PosPair;
  posRaw: string;
  fit: string;
}

const poses = new WeakMap<HTMLCanvasElement, Pose>();
// The page's own inline visibility, saved before the overlay hides the element so detach can hand it back.
const inlineVisibility = new WeakMap<HTMLCanvasElement, string>();

function cssCase(s: string): string {
  return s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
}

function px(raw: string): number {
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : 0;
}

function posToken(word: string, axis: "x" | "y"): PosToken | undefined {
  if (word === "center") {
    return { kind: "frac", value: 0.5 };
  }
  if (axis === "x" ? word === "left" || word === "right" : word === "top" || word === "bottom") {
    return { kind: "frac", value: word === "left" || word === "top" ? 0 : 1 };
  }
  const n = Number.parseFloat(word);
  if (!Number.isFinite(n)) {
    return undefined;
  }
  if (word.endsWith("%")) {
    return { kind: "frac", value: n / 100 };
  }
  return word.endsWith("px") ? { kind: "len", value: n } : undefined;
}

function parsePosition(raw: string): PosPair {
  const words = raw.trim().split(/\s+/).filter(Boolean);
  const a = words[0] ?? "";
  const b = words[1];
  if (!b) {
    return [posToken(a, "x") ?? CENTERED[0], CENTERED[1]];
  }
  const swapped = a === "top" || a === "bottom" || ((b === "top" || b === "bottom") && a !== "left" && a !== "right");
  const [x, y] = swapped ? [b, a] : [a, b];
  return [posToken(x, "x") ?? CENTERED[0], posToken(y, "y") ?? CENTERED[1]];
}

// Percent tokens resolve against the free space; length tokens sit that far from the content box start.
function posOffset(t: PosToken, box: number, obj: number): number {
  return t.kind === "frac" ? (box - obj) * t.value : t.value;
}

// Track the overlay to the element's live box via CSS only (backing stays at decode res, so a zoom never wipes frames); returns whether the draw inputs changed, so the caller repaints instead of letting CSS stretch a stale bitmap.
export function syncOverlay(video: HTMLVideoElement, cv: HTMLCanvasElement): boolean {
  const cs = window.getComputedStyle(video);
  // offset* resolve against the nearest positioned ancestor; the canvas must sit in that same box to inherit the element's clip.
  const parent = video.parentNode;
  if (parent instanceof HTMLElement && window.getComputedStyle(parent).position === "static") {
    parent.style.position = "relative";
  }
  cv.style.position = "absolute";
  // offset* are pre-transform coords from offsetParent's padding edge = the abs containing-block origin; map direct.
  cv.style.left = `${video.offsetLeft}px`;
  cv.style.top = `${video.offsetTop}px`;
  cv.style.width = `${video.offsetWidth}px`;
  cv.style.height = `${video.offsetHeight}px`;
  // offset* is a border-box measure, so the overlay takes the same box model regardless of the page's.
  cv.style.boxSizing = "border-box";
  const box: Box = {
    width: Math.max(0, video.clientWidth - px(cs.paddingLeft) - px(cs.paddingRight)),
    height: Math.max(0, video.clientHeight - px(cs.paddingTop) - px(cs.paddingBottom)),
  };
  const posRaw = cs.getPropertyValue("object-position");
  const fit = cs.objectFit || "fill";
  const prev = poses.get(cv);
  poses.set(cv, { box, posRaw, fit, pos: prev && prev.posRaw === posRaw ? prev.pos : parsePosition(posRaw) });
  for (const p of MIRROR_PROPS) {
    const v = cs.getPropertyValue(cssCase(p));
    if (v) {
      cv.style.setProperty(cssCase(p), v);
    }
  }
  if (!prev) {
    return true;
  }
  return prev.box.width !== box.width || prev.box.height !== box.height || prev.posRaw !== posRaw || prev.fit !== fit;
}

// On-screen (post-transform) pixel size of a video element (drives the initial decode size).
export function shownPixels(video: HTMLVideoElement): Box {
  const vr = video.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  return {
    width: Math.max(1, Math.round(vr.width * dpr)),
    height: Math.max(1, Math.round(vr.height * dpr)),
  };
}

export function setupCanvas(video: HTMLVideoElement, snap: OffscreenCanvas | undefined): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.dataset["pupVideoOverlay"] = "1";
  cv.style.pointerEvents = "none";
  inlineVisibility.set(cv, video.style.visibility);
  video.style.visibility = "hidden";
  video.muted = true;
  const parent = video.parentNode || document.body;
  parent.insertBefore(cv, video.nextSibling);
  syncOverlay(video, cv);
  if (snap) {
    try {
      // Size the backing to the snapshot first, or the bridge frame paints squashed until the first draw.
      cv.width = snap.width;
      cv.height = snap.height;
      cv.getContext("2d")!.drawImage(snap, 0, 0);
    } catch {
      // A snapshot from a closed bitmap throws; the first real frame paints over it anyway.
    }
  }
  return cv;
}

// Device pixels the current box + fit demand per source pixel; > 1 means the decode is being upscaled on screen.
export function overlayScale(cv: HTMLCanvasElement, srcW: number, srcH: number): number {
  const pose = poses.get(cv);
  if (!pose || pose.box.width <= 0 || pose.box.height <= 0) {
    return 0;
  }
  const r = fitRect({ srcW, srcH, dstW: pose.box.width, dstH: pose.box.height, fit: pose.fit });
  const dpr = window.devicePixelRatio || 1;
  return Math.max((r[2] * dpr) / srcW, (r[3] * dpr) / srcH);
}

// Backing-store rect for a decoded frame: fit inside the element's content box, then scale into the backing.
export function backingRect(bm: ImageBitmap, cv: HTMLCanvasElement): Vec4 {
  const pose = poses.get(cv);
  const boxW = pose && pose.box.width > 0 ? pose.box.width : cv.width;
  const boxH = pose && pose.box.height > 0 ? pose.box.height : cv.height;
  const [posX, posY] = pose?.pos ?? CENTERED;
  const fit = pose?.fit ?? "fill";
  const r = fitRect({ srcW: bm.width, srcH: bm.height, dstW: boxW, dstH: boxH, fit });
  const kx = cv.width / boxW;
  const ky = cv.height / boxH;
  return [posOffset(posX, boxW, r[2]) * kx, posOffset(posY, boxH, r[3]) * ky, r[2] * kx, r[3] * ky];
}

// Draw rect for the bitmap within the canvas per objectFit.
function fitRect(f: FitInput): Vec4 {
  const { srcW, srcH, dstW, dstH, fit } = f;
  if (fit === "none") {
    return [(dstW - srcW) / 2, (dstH - srcH) / 2, srcW, srcH];
  }
  if (fit === "fill") {
    return [0, 0, dstW, dstH];
  }
  const contain = Math.min(dstW / srcW, dstH / srcH);
  // scale-down never enlarges, so it caps the contain scale at 1.
  const k =
    fit === "cover" ? Math.max(dstW / srcW, dstH / srcH) : fit === "scale-down" ? Math.min(1, contain) : contain;
  const w = srcW * k;
  const h = srcH * k;
  return [(dstW - w) / 2, (dstH - h) / 2, w, h];
}

// Drops the overlay and gives the element its own painting back.
export function releaseCanvas(video: HTMLVideoElement, cv: HTMLCanvasElement): void {
  cv.remove();
  poses.delete(cv);
  video.style.visibility = inlineVisibility.get(cv) ?? "";
  inlineVisibility.delete(cv);
}

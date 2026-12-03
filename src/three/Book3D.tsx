import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type {
  BookEntry,
  BookPage,
  FlipbookCoverStyle,
  FlipbookDirection,
  PageHighlightBox,
  PdfLinkAnnotation,
  ReadingTheme,
} from '../types/book';
import {
  createHeadbandTexture,
  createLinenBumpMap,
  createPageBlockEdgeTexture,
  createPaperSurfaceMaps,
  PageTexturePool,
  quantizeZoomScale,
  THEME_PALETTES,
  type PageTextureOptions,
} from './pageTexture';

const REST_FOV = 22;
const ANGLED_BASE_MAGNIFICATION = 1.23;
const PAGE_W = 2.08;
const PAGE_H = 2.94;
const COVER_OVERHANG = 0.056;
const COVER_W = PAGE_W + COVER_OVERHANG;
const COVER_H = PAGE_H + COVER_OVERHANG * 2;
const BOARD_T = 0.036;
const SPINE_GAP = 0.012;
const STACK_MAX_T = 0.2;
const FLIP_DURATION_SEC = 0.8;
const RIFFLE_SHEET_DURATION_SEC = 0.42;
const MAX_RIFFLE_SHEETS = 5;
const TURN_ELEVATION = 0;
const HOVER_PEEL_AMOUNT = 0.13;

export const DEFAULT_ZOOM = 1;
export const MIN_ZOOM = DEFAULT_ZOOM;
export const MAX_ZOOM = 2.2;

export type CornerOrigin = 'bottom-right' | 'top-right' | 'bottom-left' | 'top-left';

export interface Book3DProps {
  book: BookEntry;
  pages: readonly BookPage[];
  pdfDocument?: PDFDocumentProxy;
  currentSpread: number;
  totalSpreads: number;
  theme: ReadingTheme;
  fontScale?: number;
  cameraView?: 'desk' | 'angled';
  coverStyle?: FlipbookCoverStyle;
  displayMode?: 'double' | 'single';
  direction?: FlipbookDirection;
  pageAspectRatio?: number;
  zoomLevel?: number;
  zoomNonce?: number;
  pageHighlights?: ReadonlyMap<number, readonly PageHighlightBox[]>;
  isClosedCover: boolean;
  isFullView?: boolean;
  isViewLocked: boolean;
  resetCameraNonce: number;
  jumpNonce?: number;
  onFlipNext: () => void;
  onFlipPrev: () => void;
  onOpenFromCover: () => void;
  onCloseToCover?: () => void;
  onMagnifyChange?: (magnified: boolean) => void;
  onLiveZoomChange?: (zoomFactor: number) => void;
  onNavigateToPage?: (pageNumber: number) => void;
  onHoverLinkChange?: (link: PdfLinkAnnotation | null) => void;
}

interface FlipState {
  active: boolean;
  direction: 'forward' | 'backward';
  cornerOrigin: CornerOrigin;
  progress: number;
  elapsed: number;
  duration: number;
  sheetCount: number;
  fromSpread: number;
  toSpread: number;
  initialProgressOffset: number;
}

interface InteractivePeelState {
  mode: 'idle' | 'hover' | 'drag' | 'snap-back';
  side: 'left' | 'right';
  cornerOrigin: CornerOrigin;
  fromSpread: number;
  toSpread: number;
  currentProgress: number;
  targetProgress: number;
}

interface DragTracking {
  active: boolean;
  side: 'left' | 'right';
  cornerOrigin: CornerOrigin;
  startClientX: number;
  startClientY: number;
  lastClientX: number;
  movedPx: number;
  fromSpread: number;
  toSpread: number;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function createSoftDeskShadowTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, w, h);
    // Layered soft ambient contact + directional drop shadow centered on canvas
    for (const [padX, padY, blur, alpha] of [
      [88, 72, 42, 0.22],
      [76, 62, 20, 0.18],
      [68, 56, 8, 0.14],
    ] as const) {
      ctx.save();
      ctx.filter = `blur(${blur}px)`;
      ctx.fillStyle = `rgba(10, 12, 16, ${alpha})`;
      ctx.fillRect(padX, padY, w - padX * 2, h - padY * 2);
      ctx.restore();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function spineAnchorY(leftH: number, rightH: number, isClosedCover: boolean): number {
  if (isClosedCover) return rightH;
  return Math.max(leftH, rightH);
}

function pageProfileY(distFromSpine: number, spineY: number, edgeY: number): number {
  if (Math.abs(spineY - edgeY) < 0.0001) {
    return edgeY;
  }
  const blend = 1 - Math.exp(-distFromSpine * 6.4);
  const archBump =
    (1 - Math.exp(-distFromSpine * 10.5)) * (1 - Math.pow(distFromSpine, 1.35)) * 0.008;
  return THREE.MathUtils.lerp(spineY, edgeY, blend) + archBump;
}

function createSculptedRestingPageGeometry(side: 'left' | 'right'): {
  geo: THREE.BufferGeometry;
  baseU: Float32Array;
  baseZ: Float32Array;
} {
  const segX = 48;
  const segZ = 12;
  const geo = new THREE.PlaneGeometry(PAGE_W, PAGE_H, segX, segZ);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const baseU = new Float32Array(pos.count);
  const baseZ = new Float32Array(pos.count);
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const u = (pos.getX(i) + PAGE_W / 2) / PAGE_W;
    baseU[i] = u;
    baseZ[i] = pos.getZ(i);
    const worldX = side === 'right' ? u * PAGE_W : (u - 1) * PAGE_W;
    pos.setX(i, worldX);
    colors[i * 3] = 1;
    colors[i * 3 + 1] = 1;
    colors[i * 3 + 2] = 1;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return { geo, baseU, baseZ };
}

function updateRestingPageLiftShadow(
  geo: THREE.BufferGeometry,
  baseU: Float32Array,
  baseZ: Float32Array,
  side: 'left' | 'right',
  active: boolean,
  progress: number,
  cornerOrigin: CornerOrigin
): void {
  const colorAttr = geo.attributes.color as THREE.BufferAttribute | undefined;
  if (!colorAttr) return;
  const arr = colorAttr.array as Float32Array;

  if (!active || progress <= 0.002 || progress >= 0.998) {
    let changed = false;
    for (let i = 0; i < colorAttr.count; i++) {
      const idx = i * 3;
      if (arr[idx] !== 1 || arr[idx + 1] !== 1 || arr[idx + 2] !== 1) {
        arr[idx] = 1;
        arr[idx + 1] = 1;
        arr[idx + 2] = 1;
        changed = true;
      }
    }
    if (changed) colorAttr.needsUpdate = true;
    return;
  }

  const t = THREE.MathUtils.clamp(progress, 0, 1);
  const isFromLeft = cornerOrigin === 'bottom-left' || cornerOrigin === 'top-left';
  const isBottomCorner = cornerOrigin === 'bottom-right' || cornerOrigin === 'bottom-left';
  const p = isFromLeft ? 1 - t : t;
  const pSweep = Math.min(1, p / 0.96);
  const foldFrac = 1 - Math.pow(pSweep, 0.92);
  const liftEnv = Math.sin(Math.PI * t);
  const sweepDir = isFromLeft ? -1 : 1;
  const isSourceSide = (side === 'right' && !isFromLeft) || (side === 'left' && isFromLeft);
  const shadowSpan = 0.28 + 0.44 * liftEnv;

  for (let i = 0; i < colorAttr.count; i++) {
    const u = baseU[i] ?? 0;
    const distFromSpine = side === 'right' ? u : 1 - u;
    const z0 = baseZ[i] ?? 0;
    const zNorm = THREE.MathUtils.clamp(z0 / (PAGE_H * 0.5), -1, 1);
    const cornerFocus =
      pSweep < 0.35
        ? THREE.MathUtils.lerp(
          isBottomCorner
            ? THREE.MathUtils.smoothstep(zNorm, -0.35, 1)
            : THREE.MathUtils.smoothstep(-zNorm, -0.35, 1),
          1,
          THREE.MathUtils.smoothstep(pSweep, 0.05, 0.35)
        )
        : 1;

    let shade = 1;
    if (isSourceSide) {
      // Shadow falls just behind the advancing crease onto the exposed underlying page
      const distFromFold = distFromSpine - foldFrac;
      if (distFromFold > -0.08 && distFromFold < shadowSpan) {
        const band =
          distFromFold < 0
            ? THREE.MathUtils.smoothstep(distFromFold, -0.08, 0)
            : 1 - THREE.MathUtils.smoothstep(distFromFold, 0, shadowSpan);
        const depth = (0.12 + 0.22 * liftEnv) * band * cornerFocus;
        shade = 1 - depth;
      }
    } else {
      // As sheet arches across the spine (pSweep > 0.3), cast soft falling shadow onto destination page
      const landingReach = THREE.MathUtils.clamp((pSweep - 0.28) / 0.72, 0, 1);
      if (landingReach > 0 && distFromSpine < landingReach + 0.22) {
        const band = 1 - THREE.MathUtils.smoothstep(distFromSpine, Math.max(0, landingReach - 0.38), landingReach + 0.22);
        const depth = 0.24 * liftEnv * THREE.MathUtils.smoothstep(pSweep, 0.28, 0.6) * band;
        shade = 1 - depth;
      }
    }

    const warmR = THREE.MathUtils.clamp(shade, 0.62, 1);
    const warmG = THREE.MathUtils.clamp(shade * 0.992 + (1 - shade) * 0.004, 0.61, 1);
    const warmB = THREE.MathUtils.clamp(shade * 0.985 + (1 - shade) * 0.008, 0.6, 1);
    const idx = i * 3;
    arr[idx] = warmR;
    arr[idx + 1] = warmG;
    arr[idx + 2] = warmB;
  }
  void sweepDir;
  colorAttr.needsUpdate = true;
}

function updateSculptedRestingPageGeometry(
  geo: THREE.BufferGeometry,
  baseU: Float32Array,
  side: 'left' | 'right',
  spineY: number,
  edgeY: number
): void {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const u = baseU[i] ?? 0;
    const dist = side === 'right' ? u : 1 - u;
    pos.setY(i, pageProfileY(dist, spineY, edgeY));
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
}

function createSculptedPageBlockGeometry(side: 'left' | 'right'): THREE.BufferGeometry {
  const segX = 32;
  const foreSteps = 3;
  // Front wall (segX+1)*2 + Back wall (segX+1)*2 + Fore-edge (foreSteps+1)*2
  const vertexCount = (segX + 1) * 4 + (foreSteps + 1) * 2;
  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices: number[] = [];

  const frontStart = 0;
  for (let i = 0; i < segX; i++) {
    const b0 = frontStart + i * 2;
    const t0 = b0 + 1;
    const b1 = b0 + 2;
    const t1 = b0 + 3;
    if (side === 'right') {
      indices.push(b0, b1, t0, t0, b1, t1);
    } else {
      indices.push(b0, t0, b1, t0, t1, b1);
    }
  }

  const backStart = (segX + 1) * 2;
  for (let i = 0; i < segX; i++) {
    const b0 = backStart + i * 2;
    const t0 = b0 + 1;
    const b1 = b0 + 2;
    const t1 = b0 + 3;
    if (side === 'right') {
      indices.push(b0, t0, b1, t0, t1, b1);
    } else {
      indices.push(b0, b1, t0, t0, b1, t1);
    }
  }

  const foreStart = (segX + 1) * 4;
  for (let k = 0; k < foreSteps; k++) {
    const a = foreStart + k * 2; // -halfZ
    const b = a + 1; // +halfZ
    const c = a + 2; // next -halfZ
    const d = a + 3; // next +halfZ
    if (side === 'right') {
      indices.push(a, b, c, b, d, c);
    } else {
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

function updateSculptedPageBlockGeometry(
  geo: THREE.BufferGeometry,
  side: 'left' | 'right',
  topY: number,
  stackH: number,
  splayW: number
): void {
  const segX = 32;
  const foreSteps = 3;
  const halfZ = PAGE_H / 2;
  const dir = side === 'right' ? 1 : -1;
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const yBot = Math.max(0, topY - stackH);
  const yTopClamped = Math.max(yBot + 0.002, topY - 0.0005);

  // Front (+Z) & Back (-Z) side walls
  for (const [wallIdx, z] of [
    [0, halfZ],
    [1, -halfZ],
  ] as const) {
    const base = wallIdx * (segX + 1) * 2;
    for (let i = 0; i <= segX; i++) {
      const dist = i / segX;
      const xTop = dir * dist * PAGE_W;
      const xBot = dir * (dist * PAGE_W + Math.pow(dist, 4) * splayW);
      const vTop = Math.max(0.3, (yTopClamped - yBot) * 6.0);

      pos.setXYZ(base + i * 2, xBot, yBot, z);
      uv.setXY(base + i * 2, dist, 0);
      pos.setXYZ(base + i * 2 + 1, xTop, yTopClamped, z);
      uv.setXY(base + i * 2 + 1, dist, vTop);
    }
  }

  // Outer stepped fore-edge wall facing outward
  const foreStart = (segX + 1) * 4;
  const stepProfile: Array<[number, number]> = [
    [0.0, 1.0],
    [0.34, 0.72],
    [0.7, 0.36],
    [1.0, 0.0],
  ];
  const foreUvRepeat = Math.max(0.4, (yTopClamped - yBot) * 6.5);
  for (let k = 0; k <= foreSteps; k++) {
    const [sx, sy] = stepProfile[k]!;
    const x = dir * (PAGE_W + sx * splayW);
    const y = yBot + sy * (yTopClamped - yBot);
    const vCoord = sy * foreUvRepeat;
    pos.setXYZ(foreStart + k * 2, x, y, -halfZ);
    uv.setXY(foreStart + k * 2, 0, vCoord);
    pos.setXYZ(foreStart + k * 2 + 1, x, y, halfZ);
    uv.setXY(foreStart + k * 2 + 1, 1, vCoord);
  }

  pos.needsUpdate = true;
  uv.needsUpdate = true;
  geo.computeVertexNormals();
}

function createOuterCoverOverlayGeometry(variant: 'front' | 'back'): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const y = -BOARD_T - 0.0015;
  const halfH = (COVER_H - 0.01) / 2;

  let tl: [number, number, number];
  let tr: [number, number, number];
  let bl: [number, number, number];
  let br: [number, number, number];

  if (variant === 'front') {
    const spineEdgeX = -SPINE_GAP;
    const outerEdgeX = -COVER_W - SPINE_GAP;
    tl = [spineEdgeX, y, -halfH];
    tr = [outerEdgeX, y, -halfH];
    bl = [spineEdgeX, y, halfH];
    br = [outerEdgeX, y, halfH];
  } else {
    const outerEdgeX = COVER_W + SPINE_GAP;
    const spineEdgeX = SPINE_GAP;
    tl = [outerEdgeX, y, -halfH];
    tr = [spineEdgeX, y, -halfH];
    bl = [outerEdgeX, y, halfH];
    br = [spineEdgeX, y, halfH];
  }

  const positions = new Float32Array([
    ...tl,
    ...bl,
    ...tr,
    ...tr,
    ...bl,
    ...br,
  ]);

  const normals = new Float32Array([
    0, -1, 0,
    0, -1, 0,
    0, -1, 0,
    0, -1, 0,
    0, -1, 0,
    0, -1, 0,
  ]);

  const uvs = new Float32Array([
    0, 1,
    0, 0,
    1, 1,
    1, 1,
    0, 0,
    1, 0,
  ]);

  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geo;
}

function createSilkRibbonGeometry(): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.004, 0.012, PAGE_H * 0.455),
    new THREE.Vector3(0.008, 0.016, PAGE_H * 0.498),
    new THREE.Vector3(0.018, 0.012, COVER_H * 0.5 + 0.006),
    new THREE.Vector3(0.042, -0.012, COVER_H * 0.5 + 0.042),
    new THREE.Vector3(0.095, -BOARD_T + 0.005, PAGE_H * 0.61),
    new THREE.Vector3(0.155, -BOARD_T + 0.004, PAGE_H * 0.68),
  ]);

  const segments = 28;
  const halfW = 0.028;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const p = curve.getPoint(t);
    const tangent = curve.getTangent(t).normalize();
    const side = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), tangent).normalize();
    if (side.lengthSq() < 0.01) side.set(1, 0, 0);

    const taper = i === segments ? 0.55 : 1;
    const left = p.clone().addScaledVector(side, -halfW * taper);
    const right = p.clone().addScaledVector(side, halfW * taper);

    positions.push(left.x, left.y, left.z);
    uvs.push(0, t);
    positions.push(right.x, right.y, right.z);
    uvs.push(1, t);

    if (i < segments) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function reverseTriangleWinding(geo: THREE.BufferGeometry): void {
  const idxAttr = geo.getIndex();
  if (!idxAttr) return;
  const arr = idxAttr.array;
  for (let i = 0; i < idxAttr.count; i += 3) {
    const tmp = arr[i + 1]!;
    arr[i + 1] = arr[i + 2]!;
    arr[i + 2] = tmp;
  }
  idxAttr.needsUpdate = true;
}

function createFlippingGeometryPair(
  segX = 72,
  segZ = 28,
  side: 'right' | 'left' = 'right'
): {
  frontGeo: THREE.BufferGeometry;
  backGeo: THREE.BufferGeometry;
  baseU: Float32Array;
  baseZ: Float32Array;
} {
  const frontGeo = new THREE.PlaneGeometry(PAGE_W, PAGE_H, segX, segZ);
  frontGeo.rotateX(-Math.PI / 2);

  const backGeo = new THREE.PlaneGeometry(PAGE_W, PAGE_H, segX, segZ);
  backGeo.rotateX(-Math.PI / 2);

  const frontUv = frontGeo.attributes.uv as THREE.BufferAttribute;
  const backUv = backGeo.attributes.uv as THREE.BufferAttribute;
  if (side === 'left') {
    for (let i = 0; i < frontUv.count; i++) {
      frontUv.setX(i, 1 - frontUv.getX(i));
    }
    frontUv.needsUpdate = true;
    reverseTriangleWinding(frontGeo);
    reverseTriangleWinding(backGeo);
  } else {
    for (let i = 0; i < backUv.count; i++) {
      backUv.setX(i, 1 - backUv.getX(i));
    }
    backUv.needsUpdate = true;
  }

  const dirSign = side === 'left' ? -1 : 1;
  const pos = frontGeo.attributes.position as THREE.BufferAttribute;
  const baseU = new Float32Array(pos.count);
  const baseZ = new Float32Array(pos.count);
  const frontColors = new Float32Array(pos.count * 3);
  const backColors = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    const u = (pos.getX(i) + PAGE_W / 2) / PAGE_W;
    baseU[i] = u;
    baseZ[i] = pos.getZ(i);
    pos.setX(i, dirSign * u * PAGE_W);
    (backGeo.attributes.position as THREE.BufferAttribute).setX(i, dirSign * u * PAGE_W);
    const cIdx = i * 3;
    frontColors[cIdx] = 1;
    frontColors[cIdx + 1] = 1;
    frontColors[cIdx + 2] = 1;
    backColors[cIdx] = 1;
    backColors[cIdx + 1] = 1;
    backColors[cIdx + 2] = 1;
  }

  frontGeo.setAttribute('color', new THREE.BufferAttribute(frontColors, 3));
  backGeo.setAttribute('color', new THREE.BufferAttribute(backColors, 3));
  frontGeo.computeVertexNormals();
  backGeo.computeVertexNormals();
  return { frontGeo, backGeo, baseU, baseZ };
}

/**
 * Isometric traveling cylindrical corner-peel deformation:
 * - Preserves true sheet dimensions (zero stretching or vertical ballooning).
 * - Unpeeled vertices remain anchored at the active stack's exact resting arch + TURN_ELEVATION
 *   so underlying pages never bleed through during hover curls or drags.
 * - Both forward (right-to-left) and backward (left-to-right) turns mirror cleanly from all 4 corners.
 */
function deformFlippingPair(
  frontGeo: THREE.BufferGeometry,
  backGeo: THREE.BufferGeometry,
  baseU: Float32Array,
  baseZ: Float32Array,
  progress: number,
  stackTopRightY: number,
  stackTopLeftY: number,
  spineY: number,
  cornerOrigin: CornerOrigin = 'bottom-right',
  layerOffsetY = 0
): void {
  const frontPos = frontGeo.attributes.position as THREE.BufferAttribute;
  const backPos = backGeo.attributes.position as THREE.BufferAttribute;

  const t = THREE.MathUtils.clamp(progress, 0, 1);
  const isFromLeft = cornerOrigin === 'bottom-left' || cornerOrigin === 'top-left';
  const isBottomCorner = cornerOrigin === 'bottom-right' || cornerOrigin === 'bottom-left';
  // Normalized travel p in [0, 1] starting from the grabbed side
  const p = isFromLeft ? 1 - t : t;
  const dirSign = isFromLeft ? -1 : 1;

  const pSweep = Math.min(1, p / 0.96);
  // Step 5: Ramp sheet thickness and safe lift smoothly over progress 0..0.05 so nothing pops on grab
  const liftRamp = THREE.MathUtils.smoothstep(pSweep, 0, 0.05);
  const sheetHalfThickness = 0.002 * liftRamp;

  const zSign = isBottomCorner ? 1 : -1;
  // Gentle diagonal dog-ear lead during initial peel, leveling cleanly to straight sweep by mid-turn
  const alpha = 0.22 * Math.pow(Math.max(0, 1 - pSweep / 0.65), 1.5);
  const cosA = Math.cos(alpha);
  const sinA = Math.sin(alpha);
  const nx = dirSign * cosA;
  const nz = zSign * sinA;
  const restFloorY = Math.max(stackTopRightY, stackTopLeftY, spineY);
  const minSafeY = restFloorY + layerOffsetY + 0.004 * liftRamp;

  // Fold sweep distance settles cleanly by 96% progress so turning leaves never stall as a left sliver
  const sCornerNow = PAGE_W * cosA + PAGE_H * 0.5 * sinA;
  const foldDist = sCornerNow * (1 - Math.pow(pSweep, 0.92));

  // Sleek low-profile cylindrical lip paired with a full-sheet spine-hinged arch (eliminates bulbous bumps)
  const curlRadius = 0.065 * Math.sin(Math.PI * pSweep);
  const curlArcLen = Math.PI * curlRadius;
  const drapeWeight = THREE.MathUtils.smoothstep(pSweep, 0.32, 0.95);
  const maxDrapeLen = PAGE_W * 0.85;

  // Centerline vertex pass
  for (let i = 0; i < frontPos.count; i++) {
    const u = baseU[i] ?? 0;
    const z0 = baseZ[i] ?? 0;
    const x0 = u * PAGE_W;
    const startX = dirSign * x0;

    // Projection along outward fold normal
    const proj = x0 * cosA + z0 * nz;
    const s = proj - foldDist;

    let px = startX;
    let pz = z0;
    let curlLiftY = 0;
    let stackBlend = 0;

    if (s > 0) {
      const foldOriginX = startX - s * nx;
      const foldOriginZ = z0 - s * nz;
      let alongN: number;

      if (curlArcLen > 0.0005 && s < curlArcLen) {
        const theta = s / curlRadius;
        alongN = curlRadius * Math.sin(theta);
        curlLiftY = curlRadius * (1 - Math.cos(theta));
        stackBlend = (s / curlArcLen) * 0.4 * drapeWeight;
      } else {
        const sRem = s - curlArcLen;
        alongN = -sRem;
        const drapeRatio = THREE.MathUtils.clamp(sRem / maxDrapeLen, 0, 1);
        const drapeFactor = 1 - drapeWeight * (0.5 - 0.5 * Math.cos(Math.PI * drapeRatio));
        curlLiftY = 2 * curlRadius * drapeFactor;
        stackBlend = THREE.MathUtils.lerp(0.4, 1, drapeRatio) * drapeWeight;
      }

      px = foldOriginX + alongN * nx;
      pz = THREE.MathUtils.clamp(foldOriginZ + alongN * nz, -PAGE_H * 0.515, PAGE_H * 0.515);
    }

    const startSurfaceY = pageProfileY(u, spineY, restFloorY);
    const localU = THREE.MathUtils.clamp(Math.abs(px) / PAGE_W, 0, 1);
    const destSurfaceY = pageProfileY(localU, spineY, restFloorY);

    let py: number;
    if (s <= 0 || p <= 0.0001) {
      py = Math.max(minSafeY, startSurfaceY + layerOffsetY);
    } else if (p >= 0.9999) {
      py = Math.max(minSafeY, destSurfaceY + layerOffsetY);
    } else {
      const liftBlend = THREE.MathUtils.smoothstep(s, 0, Math.max(0.08, curlArcLen + 0.14));
      const hingeArc =
        0.14 *
        Math.sin(Math.PI * pSweep) *
        Math.sin(Math.PI * localU) *
        liftBlend *
        (1 - drapeWeight * 0.65);
      const rawY =
        THREE.MathUtils.lerp(startSurfaceY, destSurfaceY, stackBlend) +
        curlLiftY +
        hingeArc +
        TURN_ELEVATION * liftRamp +
        layerOffsetY;

      py = Math.max(rawY, minSafeY);
    }

    frontPos.setXYZ(i, px, py, pz);
  }

  frontPos.needsUpdate = true;
  frontGeo.computeVertexNormals();

  // Separate front & back faces smoothly along normals only once curl lifts (liftRamp > 0),
  // keeping flat uncurled progress = 0 flush at Z = 0.
  const frontNorm = frontGeo.attributes.normal as THREE.BufferAttribute;
  const backNorm = backGeo.attributes.normal as THREE.BufferAttribute;
  const frontColorAttr = frontGeo.attributes.color as THREE.BufferAttribute | undefined;
  const backColorAttr = backGeo.attributes.color as THREE.BufferAttribute | undefined;
  const curlArch = Math.sin(Math.PI * pSweep);
  const creaseSpan = Math.max(0.14, curlArcLen + 0.24);
  const vertexMinFloorY = restFloorY + layerOffsetY + 0.003 * liftRamp;

  for (let i = 0; i < frontPos.count; i++) {
    const px = frontPos.getX(i);
    const py = frontPos.getY(i);
    const pz = frontPos.getZ(i);
    const nrmX = frontNorm.getX(i);
    const nrmY = frontNorm.getY(i);
    const nrmZ = frontNorm.getZ(i);
    const uCur = baseU[i] ?? 0;
    const zCur = baseZ[i] ?? 0;
    const sCur = uCur * PAGE_W * cosA + zCur * nz - foldDist;
    const localThickness =
      p > 0.0001 && p < 0.9999 && sCur > 0
        ? sheetHalfThickness * THREE.MathUtils.smoothstep(sCur, 0, 0.04)
        : sheetHalfThickness;

    frontPos.setXYZ(
      i,
      px + nrmX * localThickness,
      Math.max(vertexMinFloorY, py + nrmY * localThickness),
      pz + nrmZ * localThickness
    );
    backPos.setXYZ(
      i,
      px - nrmX * localThickness,
      Math.max(vertexMinFloorY, py - nrmY * localThickness),
      pz - nrmZ * localThickness
    );
    backNorm.setXYZ(i, nrmX, nrmY, nrmZ);

    if (frontColorAttr && backColorAttr) {
      let frontShade = 1;
      let backShade = 1;
      if (p > 0.0001 && p < 0.9999 && sCur > 0) {
        const creaseProx = 1 - THREE.MathUtils.smoothstep(sCur, 0, creaseSpan);
        const wingProx =
          1 - THREE.MathUtils.smoothstep(sCur, creaseSpan, creaseSpan + maxDrapeLen * 0.75);
        // Underside curl gradient: deep ambient fold inside the rolling lip, lightening across the wing
        backShade = 1 - curlArch * (0.08 * wingProx + 0.22 * creaseProx);
        frontShade = 1 - curlArch * 0.06 * creaseProx * (1 - drapeWeight * 0.5);
      }
      frontColorAttr.setXYZ(i, frontShade, frontShade, frontShade);
      backColorAttr.setXYZ(
        i,
        backShade,
        backShade * 0.994 + (1 - backShade) * 0.004,
        backShade * 0.986 + (1 - backShade) * 0.008
      );
    }
  }

  frontPos.needsUpdate = true;
  backPos.needsUpdate = true;
  backNorm.needsUpdate = true;
  if (frontColorAttr) frontColorAttr.needsUpdate = true;
  if (backColorAttr) backColorAttr.needsUpdate = true;
}

function getSpreadSides(
  spread: number,
  displayMode: 'double' | 'single',
  direction: FlipbookDirection
): { leftIdx: number; rightIdx: number } {
  if (displayMode === 'single') {
    return { leftIdx: -1, rightIdx: spread };
  }
  if (direction === 'rtl') {
    return spread <= 0
      ? { leftIdx: 0, rightIdx: -1 }
      : { leftIdx: spread * 2, rightIdx: spread * 2 - 1 };
  }
  return { leftIdx: spread * 2 - 1, rightIdx: spread * 2 };
}

function computeTurningIndices(
  fromSpread: number,
  toSpread: number,
  physicalDirection: 'forward' | 'backward',
  displayMode: 'double' | 'single',
  direction: FlipbookDirection
): {
  staticLeftIdx: number;
  staticRightIdx: number;
  flipFrontIdx: number;
  flipBackIdx: number;
} {
  const fromSides = getSpreadSides(fromSpread, displayMode, direction);
  const toSides = getSpreadSides(toSpread, displayMode, direction);

  if (physicalDirection === 'forward') {
    return {
      staticLeftIdx: fromSides.leftIdx,
      staticRightIdx: toSides.rightIdx,
      flipFrontIdx: fromSides.rightIdx,
      flipBackIdx: displayMode === 'single' ? -1 : toSides.leftIdx,
    };
  }
  return {
    staticLeftIdx: toSides.leftIdx,
    staticRightIdx: fromSides.rightIdx,
    flipFrontIdx: displayMode === 'single' ? fromSides.rightIdx : fromSides.leftIdx,
    flipBackIdx: toSides.rightIdx,
  };
}

interface FlipDebugSnapshot {
  direction: 'forward' | 'backward';
  t: number;
  progress: number;
  restWorldZ: number;
  frontMinX: number;
  frontMaxX: number;
  frontMinZ: number;
  frontMaxZ: number;
  backMinX: number;
  backMaxX: number;
  backMinZ: number;
  backMaxZ: number;
  staticLeftPage: string;
  staticRightPage: string;
  sheetFrontPage: string;
  sheetBackPage: string;
  staticLeftVisible: boolean;
  staticRightVisible: boolean;
  sheetFrontVisible: boolean;
  sheetBackVisible: boolean;
  staticLeftOrder: number;
  staticRightOrder: number;
  sheetFrontOrder: number;
  sheetBackOrder: number;
}

interface SharpnessDebugSnapshot {
  windowDpr: number;
  rendererDpr: number;
  drawingBufferW: number;
  drawingBufferH: number;
  canvasCssW: number;
  canvasCssH: number;
  leftTexW: number;
  leftTexH: number;
  rightTexW: number;
  rightTexH: number;
  meshCssW: number;
  meshCssH: number;
  meshDeviceW: number;
  meshDeviceH: number;
  ratioX: number;
  ratioY: number;
  zoom: number;
}

interface BookSceneProps extends Book3DProps {
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
  onHoverCursorChange?: (pointerCursor: boolean) => void;
  prefersReducedMotion?: boolean;
  contextRestoredNonce?: number;
  debugFlip?: { dir: 'forward' | 'backward'; t: number } | null;
  onDebugFlipSnapshot?: (snap: FlipDebugSnapshot | null) => void;
  debugSharpness?: boolean;
  onDebugSharpnessSnapshot?: (snap: SharpnessDebugSnapshot | null) => void;
  domOverlayRef?: React.RefObject<HTMLDivElement | null>;
  domLeftCanvasRef?: React.RefObject<HTMLCanvasElement | null>;
  domRightCanvasRef?: React.RefObject<HTMLCanvasElement | null>;
  domSpineCreaseRef?: React.RefObject<HTMLDivElement | null>;
}

function getCameraVectors(
  cameraView: 'desk' | 'angled',
  isClosedCover: boolean,
  dist: number,
  isSinglePage = false,
  pageCssW = 480
): { pos: THREE.Vector3; target: THREE.Vector3 } {
  const targetX = isClosedCover || isSinglePage ? pageCssW / 2 : 0;
  const verticalOffset = cameraView === 'desk' ? 0 : -0.42;
  return {
    pos: new THREE.Vector3(targetX, dist * verticalOffset, dist * Math.sqrt(1 - verticalOffset ** 2)),
    target: new THREE.Vector3(targetX, 0, 0),
  };
}

function BookScene({
  book,
  pages,
  pdfDocument,
  currentSpread,
  totalSpreads,
  theme,
  fontScale = 1,
  cameraView = 'desk',
  coverStyle = 'hardcover',
  displayMode = 'double',
  direction = 'ltr',
  pageAspectRatio,
  zoomLevel = DEFAULT_ZOOM,
  zoomNonce = 0,
  pageHighlights,
  isClosedCover,
  isFullView = false,
  isViewLocked,
  resetCameraNonce,
  jumpNonce = 0,
  onFlipNext,
  onFlipPrev,
  onOpenFromCover,
  onMagnifyChange,
  onLiveZoomChange,
  onNavigateToPage,
  onHoverLinkChange,
  onHoverCursorChange,
  controlsRef,
  prefersReducedMotion = false,
  contextRestoredNonce = 0,
  debugFlip = null,
  onDebugFlipSnapshot,
  debugSharpness = false,
  onDebugSharpnessSnapshot,
  domOverlayRef,
  domLeftCanvasRef,
  domRightCanvasRef,
  domSpineCreaseRef,
}: BookSceneProps) {
  const { camera, size, gl } = useThree();
  const baseAspect = PAGE_W / PAGE_H;
  const clampedPageAspect = THREE.MathUtils.clamp(pageAspectRatio ?? baseAspect, 0.48, 1.75);
  const isSinglePage = displayMode === 'single';
  const isRtl = direction === 'rtl';
  const isPaperDesk = theme === 'paper' && cameraView === 'desk' && !isClosedCover;
  const isSoftcover = coverStyle === 'softcover' && !isPaperDesk;
  const activeBoardT = isSoftcover ? 0.015 : BOARD_T;
  const activeCoverW = isSoftcover ? PAGE_W + 0.008 : COVER_W;
  const activeCoverH = isSoftcover ? PAGE_H + 0.014 : COVER_H;
  const rawDeviceDpr =
    typeof window !== 'undefined' ? Math.max(1, Math.min(2.5, window.devicePixelRatio || 1)) : 1;
  const { pageCssW, pageCssH, worldScaleX, worldScaleY } = useMemo(() => {
    const availW = Math.max(240, size.width - (isFullView ? 32 : 124));
    const availH = Math.max(260, size.height - (isFullView ? 16 : 24));
    const maxW = isClosedCover || isSinglePage ? availW - 12 : (availW - 16) * 0.5;
    const maxH = availH - 8;
    const rawH = Math.min(maxH, maxW / clampedPageAspect);
    const snapEvenDev = (cssPx: number) =>
      Math.max(120, (2 * Math.round((cssPx * rawDeviceDpr) / 2)) / rawDeviceDpr);
    const h = Math.max(200, snapEvenDev(rawH));
    const w = Math.max(140, snapEvenDev(h * clampedPageAspect));
    return {
      pageCssW: w,
      pageCssH: h,
      worldScaleX: w / PAGE_W,
      worldScaleY: h / PAGE_H,
    };
  }, [size.width, size.height, clampedPageAspect, isClosedCover, isSinglePage, isFullView, rawDeviceDpr]);

  const bufW = gl.domElement.width || Math.round(size.width * rawDeviceDpr);
  const bufH = gl.domElement.height || Math.round(size.height * rawDeviceDpr);
  const dprX = bufW / Math.max(1, size.width);
  const dprY = bufH / Math.max(1, size.height);
  const originSnapX = (Math.round(bufW * 0.5) - bufW * 0.5) / dprX;
  const originSnapY = -(Math.round(bufH * 0.5) - bufH * 0.5) / dprY;
  // Compensate fractional CSS canvas height truncation in gl.domElement so 1 world X unit = exact 1/rawDeviceDpr dev px
  const worldScaleXAligned = worldScaleX * (dprY / Math.max(0.1, dprX));

  const effectiveZoom = THREE.MathUtils.clamp(zoomLevel, MIN_ZOOM, MAX_ZOOM);

  const rootGroupRef = useRef<THREE.Group>(null);
  const frontBoardGroupRef = useRef<THREE.Group>(null);
  const leftPageMeshRef = useRef<THREE.Mesh>(null);
  const rightPageMeshRef = useRef<THREE.Mesh>(null);
  const leftStackMeshRef = useRef<THREE.Mesh>(null);
  const turningGroupRef = useRef<THREE.Group>(null);
  const flipFrontMeshRef = useRef<THREE.Mesh | null>(null);
  const flipBackMeshRef = useRef<THREE.Mesh | null>(null);
  const staticLeftMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const staticRightMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const flipFrontMatRefs = useRef<Array<THREE.MeshBasicMaterial | null>>([]);
  const flipBackMatRefs = useRef<Array<THREE.MeshBasicMaterial | null>>([]);
  const lastDebugSigRef = useRef<string>('');
  const debugVecScratch = useMemo(() => new THREE.Vector3(), []);
  const instrTimerRef = useRef<number | null>(null);

  const captureCornerInstr = useMemo(
    () => (label: string) => {
      const cam = camera as THREE.PerspectiveCamera;
      const controls = controlsRef.current;
      const rect = gl.domElement.getBoundingClientRect();
      const bufW = gl.domElement.width;
      const bufH = gl.domElement.height;
      rootGroupRef.current?.updateMatrixWorld(true);
      const worldPos = new THREE.Vector3();
      const worldScale = new THREE.Vector3();
      rootGroupRef.current?.getWorldPosition(worldPos);
      rootGroupRef.current?.getWorldScale(worldScale);

      const measureMeshDevPx = (mesh: THREE.Mesh | null) => {
        if (!mesh) return null;
        mesh.updateMatrixWorld(true);
        const posAttr = mesh.geometry.attributes.position as THREE.BufferAttribute | undefined;
        if (!posAttr) return null;
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        let minWZ = Infinity;
        let maxWZ = Infinity;
        const v = new THREE.Vector3();
        for (let i = 0; i < posAttr.count; i++) {
          v.set(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
          v.applyMatrix4(mesh.matrixWorld);
          if (v.z < minWZ) minWZ = v.z;
          if (v.z > maxWZ) maxWZ = v.z;
          v.project(cam);
          const sxDev = (v.x * 0.5 + 0.5) * bufW;
          const syDev = (-v.y * 0.5 + 0.5) * bufH;
          if (sxDev < minX) minX = sxDev;
          if (sxDev > maxX) maxX = sxDev;
          if (syDev < minY) minY = syDev;
          if (syDev > maxY) maxY = syDev;
        }
        const mat = mesh.material as THREE.Material | undefined;
        return {
          visible: mesh.visible,
          matVisible: mat ? mat.visible : true,
          xMinDev: Number(minX.toFixed(3)),
          xMaxDev: Number(maxX.toFixed(3)),
          yMinDev: Number(minY.toFixed(3)),
          yMaxDev: Number(maxY.toFixed(3)),
          wDev: Number((maxX - minX).toFixed(3)),
          hDev: Number((maxY - minY).toFixed(3)),
          minWorldZ: Number(minWZ.toFixed(4)),
          maxWorldZ: Number(maxWZ.toFixed(4)),
        };
      };

      const dprX = bufW / Math.max(1, rect.width);
      const dprY = bufH / Math.max(1, rect.height);
      const toDevRect = (el: HTMLElement | null | undefined) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          display: getComputedStyle(el).display,
          xMinDev: Number(((r.left - rect.left) * dprX).toFixed(3)),
          yMinDev: Number(((r.top - rect.top) * dprY).toFixed(3)),
          wDev: Number((r.width * dprX).toFixed(3)),
          hDev: Number((r.height * dprY).toFixed(3)),
        };
      };

      const snap = {
        label,
        ts: Number(performance.now().toFixed(2)),
        camera: {
          position: [
            Number(cam.position.x.toFixed(4)),
            Number(cam.position.y.toFixed(4)),
            Number(cam.position.z.toFixed(4)),
          ],
          quaternion: [
            Number(cam.quaternion.x.toFixed(6)),
            Number(cam.quaternion.y.toFixed(6)),
            Number(cam.quaternion.z.toFixed(6)),
            Number(cam.quaternion.w.toFixed(6)),
          ],
          fov: cam.fov,
          zoom: cam.zoom,
        },
        orbit: {
          enabled: controls ? controls.enabled : null,
          azimuthRad: controls ? Number(controls.getAzimuthalAngle().toFixed(6)) : null,
          polarRad: controls ? Number(controls.getPolarAngle().toFixed(6)) : null,
        },
        canvasRect: {
          left: Number(rect.left.toFixed(2)),
          top: Number(rect.top.toFixed(2)),
          width: Number(rect.width.toFixed(2)),
          height: Number(rect.height.toFixed(2)),
          bufW,
          bufH,
          dpr: gl.getPixelRatio(),
        },
        bookGroupWorld: {
          position: [
            Number(worldPos.x.toFixed(4)),
            Number(worldPos.y.toFixed(4)),
            Number(worldPos.z.toFixed(4)),
          ],
          scale: [
            Number(worldScale.x.toFixed(4)),
            Number(worldScale.y.toFixed(4)),
            Number(worldScale.z.toFixed(4)),
          ],
        },
        peelMode: peelRef.current.mode,
        peelProgress: Number(peelRef.current.currentProgress.toFixed(4)),
        meshes: {
          leftPage: measureMeshDevPx(leftPageMeshRef.current),
          rightPage: measureMeshDevPx(rightPageMeshRef.current),
          flipFront: measureMeshDevPx(flipFrontMeshRef.current),
        },
        domOverlay: {
          parentVis: domOverlayRef?.current ? getComputedStyle(domOverlayRef.current).visibility : null,
          left: toDevRect(domLeftCanvasRef?.current),
          right: toDevRect(domRightCanvasRef?.current),
        },
      };

      console.info('[Voluma CornerInstr]', JSON.stringify(snap));
      const win = window as unknown as { __volumaCornerLogs?: unknown[] };
      if (!Array.isArray(win.__volumaCornerLogs)) win.__volumaCornerLogs = [];
      win.__volumaCornerLogs.push(snap);
      return snap;
    },
    [camera, controlsRef, gl, domOverlayRef, domLeftCanvasRef, domRightCanvasRef]
  );

  useEffect(() => {
    const win = window as unknown as { __volumaCaptureInstr?: (label: string) => unknown };
    win.__volumaCaptureInstr = captureCornerInstr;
    return () => {
      delete win.__volumaCaptureInstr;
      if (instrTimerRef.current !== null) {
        window.clearTimeout(instrTimerRef.current);
        instrTimerRef.current = null;
      }
    };
  }, [captureCornerInstr]);

  const pointerDownPos = useRef<{ x: number; y: number } | null>(null);
  const clickTimerRef = useRef<number | null>(null);
  const magnifiedSideRef = useRef<'left' | 'right' | null>(null);
  const [isMagnified, setIsMagnified] = useState(false);
  const isViewLockedRef = useRef(isViewLocked);
  isViewLockedRef.current = isViewLocked;
  const suppressNextClickRef = useRef(false);
  const pdfLinksCacheRef = useRef<Map<number, readonly PdfLinkAnnotation[]>>(new Map());
  const lastHoverLinkKeyRef = useRef<string | null>(null);
  const [quantizedZoom, setQuantizedZoom] = useState<number>(() => quantizeZoomScale(effectiveZoom));
  const quantizedZoomRef = useRef(quantizedZoom);
  quantizedZoomRef.current = quantizedZoom;
  const zoomDebounceTimerRef = useRef<number | null>(null);

  const scheduleQuantizedZoomUpdate = useMemo(
    () => (rawZoomFactor: number) => {
      const nextQ = quantizeZoomScale(rawZoomFactor);
      if (nextQ === quantizedZoomRef.current) {
        if (zoomDebounceTimerRef.current !== null) {
          window.clearTimeout(zoomDebounceTimerRef.current);
          zoomDebounceTimerRef.current = null;
        }
        return;
      }
      if (zoomDebounceTimerRef.current !== null) {
        window.clearTimeout(zoomDebounceTimerRef.current);
      }
      zoomDebounceTimerRef.current = window.setTimeout(() => {
        zoomDebounceTimerRef.current = null;
        setQuantizedZoom((prev) => (prev === nextQ ? prev : nextQ));
      }, 120);
    },
    []
  );

  useEffect(() => {
    scheduleQuantizedZoomUpdate(isMagnified ? Math.max(effectiveZoom, 1.75) : effectiveZoom);
  }, [effectiveZoom, isMagnified, scheduleQuantizedZoomUpdate]);

  useEffect(() => {
    return () => {
      if (zoomDebounceTimerRef.current !== null) {
        window.clearTimeout(zoomDebounceTimerRef.current);
        zoomDebounceTimerRef.current = null;
      }
    };
  }, []);

  const deviceDpr =
    typeof window !== 'undefined' ? Math.max(1, Math.min(2.5, window.devicePixelRatio || 1)) : 1;
  const activeZoomScale = isMagnified ? Math.max(quantizedZoom, 1.75) : quantizedZoom;

  const textureRenderOptions = useMemo(
    () => ({
      dpr: deviceDpr,
      zoom: activeZoomScale,
      pageCssWidth: pageCssW,
      pageAspectRatio: pageCssW / Math.max(1, pageCssH),
    }),
    [deviceDpr, activeZoomScale, pageCssW, pageCssH]
  );

  const getTextureOptionsForPage = (
    pageIndex: number,
    side: 'left' | 'right',
    syncFull = false
  ): PageTextureOptions => ({
    ...textureRenderOptions,
    highlights: pageIndex >= 0 ? pageHighlights?.get(pageIndex + 1) : undefined,
    gutterSide: isSinglePage ? 'none' : side,
    syncFull,
  });

  useEffect(() => {
    pdfLinksCacheRef.current.clear();
    lastHoverLinkKeyRef.current = null;
    onHoverLinkChange?.(null);
  }, [pdfDocument, onHoverLinkChange]);

  const peelRef = useRef<InteractivePeelState>({
    mode: 'idle',
    side: 'right',
    cornerOrigin: 'bottom-right',
    fromSpread: currentSpread,
    toSpread: currentSpread,
    currentProgress: 0,
    targetProgress: 0,
  });

  const dragRef = useRef<DragTracking>({
    active: false,
    side: 'right',
    cornerOrigin: 'bottom-right',
    startClientX: 0,
    startClientY: 0,
    lastClientX: 0,
    movedPx: 0,
    fromSpread: 0,
    toSpread: 0,
  });

  const preferredCornerRef = useRef<CornerOrigin>('bottom-right');
  const capturedPointerIdRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (clickTimerRef.current !== null) {
        window.clearTimeout(clickTimerRef.current);
      }
    };
  }, []);

  const maxAnisotropy = useMemo(() => gl.capabilities.getMaxAnisotropy(), [gl]);
  const maxTextureSize = useMemo(() => gl.capabilities.maxTextureSize || 4096, [gl]);
  const [textureTick, setTextureTick] = useState(0);
  const leftFadeStartRef = useRef<number | null>(null);
  const rightFadeStartRef = useRef<number | null>(null);

  const texturePool = useMemo(
    () =>
      new PageTexturePool(book, {
        pdfDocument,
        maxAnisotropy,
        maxTextureSize,
        onTextureUpdated: (evt) => {
          if (evt?.type === 'upgrade') {
            const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
            if (evt.side === 'left') {
              leftFadeStartRef.current = now;
            } else if (evt.side === 'right') {
              rightFadeStartRef.current = now;
            }
          }
          setTextureTick((v) => v + 1);
        },
      }),
    [book, maxAnisotropy, maxTextureSize]
  );

  useEffect(() => {
    texturePool.setPdfDocument(pdfDocument);
    setTextureTick((v) => v + 1);
  }, [texturePool, pdfDocument]);

  useEffect(() => {
    return () => {
      texturePool.disposeAll();
    };
  }, [texturePool]);

  const coverBaseColor = texturePool.getCoverColor();
  const edgeTexture = useMemo(
    () => createPageBlockEdgeTexture(theme, maxAnisotropy),
    [theme, maxAnisotropy]
  );
  const deskShadowTex = useMemo(() => createSoftDeskShadowTexture(), []);
  const paperMaps = useMemo(() => createPaperSurfaceMaps(maxAnisotropy), [maxAnisotropy]);
  const linenBumpMap = useMemo(() => createLinenBumpMap(maxAnisotropy), [maxAnisotropy]);
  const headbandTexture = useMemo(
    () => createHeadbandTexture(coverBaseColor, maxAnisotropy),
    [coverBaseColor, maxAnisotropy]
  );

  useEffect(() => {
    return () => {
      edgeTexture.dispose();
      deskShadowTex.dispose();
    };
  }, [edgeTexture, deskShadowTex]);

  useEffect(() => {
    return () => {
      paperMaps.bumpMap.dispose();
      paperMaps.roughnessMap.dispose();
      linenBumpMap.dispose();
    };
  }, [paperMaps, linenBumpMap]);

  useEffect(() => {
    return () => headbandTexture.dispose();
  }, [headbandTexture]);

  const leftRestingPair = useMemo(() => createSculptedRestingPageGeometry('left'), []);
  const rightRestingPair = useMemo(() => createSculptedRestingPageGeometry('right'), []);
  const leftBlockGeo = useMemo(() => createSculptedPageBlockGeometry('left'), []);
  const rightBlockGeo = useMemo(() => createSculptedPageBlockGeometry('right'), []);
  const ribbonGeo = useMemo(() => createSilkRibbonGeometry(), []);
  const frontCoverOverlayGeo = useMemo(() => createOuterCoverOverlayGeometry('front'), []);
  const backCoverOverlayGeo = useMemo(() => createOuterCoverOverlayGeometry('back'), []);
  const rightFlipGeoPairs = useMemo(
    () => [
      createFlippingGeometryPair(72, 28, 'right'),
      ...Array.from({ length: MAX_RIFFLE_SHEETS - 1 }, () =>
        createFlippingGeometryPair(48, 20, 'right')
      ),
    ],
    []
  );
  const leftFlipGeoPairs = useMemo(
    () => [
      createFlippingGeometryPair(72, 28, 'left'),
      ...Array.from({ length: MAX_RIFFLE_SHEETS - 1 }, () =>
        createFlippingGeometryPair(48, 20, 'left')
      ),
    ],
    []
  );

  useEffect(() => {
    return () => {
      leftRestingPair.geo.dispose();
      rightRestingPair.geo.dispose();
      leftBlockGeo.dispose();
      rightBlockGeo.dispose();
      ribbonGeo.dispose();
      frontCoverOverlayGeo.dispose();
      backCoverOverlayGeo.dispose();
      rightFlipGeoPairs.forEach((pair) => {
        pair.frontGeo.dispose();
        pair.backGeo.dispose();
      });
      leftFlipGeoPairs.forEach((pair) => {
        pair.frontGeo.dispose();
        pair.backGeo.dispose();
      });
    };
  }, [
    leftRestingPair,
    rightRestingPair,
    leftBlockGeo,
    rightBlockGeo,
    ribbonGeo,
    frontCoverOverlayGeo,
    backCoverOverlayGeo,
    rightFlipGeoPairs,
    leftFlipGeoPairs,
  ]);

  const frustumHeightPerUnit = 2 * Math.tan(THREE.MathUtils.degToRad(REST_FOV / 2));
  const projectionDistance = size.height / frustumHeightPerUnit;
  // Leave room around the boards within the stage, which already reserves space for the toolbar.
  const deskFitDistance = Math.max(
    projectionDistance,
    (activeCoverH * worldScaleY) / (0.88 * frustumHeightPerUnit)
  );
  const angledFitDistance =
    (projectionDistance * (isClosedCover ? 1.44 : 1.32)) / ANGLED_BASE_MAGNIFICATION;
  const baseCameraDist = Math.max(120 * MAX_ZOOM, cameraView === 'desk' ? deskFitDistance : angledFitDistance);
  const targetCameraDist = baseCameraDist / effectiveZoom;

  const desiredCamPosRef = useRef(new THREE.Vector3(0, 0, 2200));
  const desiredTargetRef = useRef(new THREE.Vector3(0, 0, 0));
  const isCameraLerpingRef = useRef(false);
  const isOrbitingRef = useRef(false);
  const domLeftLastRef = useRef<{ tex: THREE.Texture | null; ver: number }>({ tex: null, ver: -1 });
  const domRightLastRef = useRef<{ tex: THREE.Texture | null; ver: number }>({ tex: null, ver: -1 });
  const prevImmediateCamKeyRef = useRef('');
  const prevZoomNonceRef = useRef(zoomNonce);
  const lastReportedZoomPctRef = useRef(Math.round(effectiveZoom * 100));
  const onLiveZoomChangeRef = useRef(onLiveZoomChange);
  onLiveZoomChangeRef.current = onLiveZoomChange;

  useLayoutEffect(() => {
    magnifiedSideRef.current = null;
    setIsMagnified(false);
    onMagnifyChange?.(false);
    if (isViewLockedRef.current) return;
    const cam = camera as THREE.PerspectiveCamera;
    cam.fov = REST_FOV;
    cam.near = Math.max(60, baseCameraDist * 0.15);
    cam.far = Math.max(8000, baseCameraDist * 3.5);
    cam.updateProjectionMatrix();

    const { pos: nextPos, target: nextTarget } = getCameraVectors(
      cameraView,
      isClosedCover,
      targetCameraDist,
      isSinglePage,
      pageCssW
    );

    const resizeOrResetKey = `${size.width}x${size.height}:${resetCameraNonce}:${book.id}:${clampedPageAspect.toFixed(3)}:${isClosedCover}:${isSinglePage}:${cameraView}`;
    const isManualZoomStep = zoomNonce !== prevZoomNonceRef.current;
    prevZoomNonceRef.current = zoomNonce;
    const shouldSnap = prevImmediateCamKeyRef.current !== resizeOrResetKey && !isManualZoomStep;
    prevImmediateCamKeyRef.current = resizeOrResetKey;

    desiredCamPosRef.current.copy(nextPos);
    desiredTargetRef.current.copy(nextTarget);

    if (shouldSnap) {
      isCameraLerpingRef.current = false;
      cam.position.copy(nextPos);
      cam.updateProjectionMatrix();
      if (controlsRef.current) {
        controlsRef.current.target.copy(nextTarget);
        controlsRef.current.update();
      } else {
        cam.lookAt(nextTarget);
      }
    } else {
      isCameraLerpingRef.current = true;
    }
  }, [
    camera,
    baseCameraDist,
    targetCameraDist,
    size.width,
    size.height,
    resetCameraNonce,
    zoomNonce,
    isClosedCover,
    isSinglePage,
    pageCssW,
    clampedPageAspect,
    cameraView,
    book.id,
    controlsRef,
    onMagnifyChange,
  ]);

  const clampCameraTarget = useMemo(
    () => () => {
      const controls = controlsRef.current;
      if (!controls) return;
      const prevX = controls.target.x;
      const prevY = controls.target.y;
      const prevZ = controls.target.z;
      const maxPanX = pageCssW * 1.15;
      const maxPanY = pageCssH * 0.65;
      const clampedX = THREE.MathUtils.clamp(prevX, -maxPanX, maxPanX);
      const clampedY = THREE.MathUtils.clamp(prevY, -maxPanY, maxPanY);
      const clampedZ = THREE.MathUtils.clamp(prevZ, -80, 80);
      const dx = clampedX - prevX;
      const dy = clampedY - prevY;
      const dz = clampedZ - prevZ;
      if (dx !== 0 || dy !== 0 || dz !== 0) {
        controls.target.set(clampedX, clampedY, clampedZ);
        camera.position.x += dx;
        camera.position.y += dy;
        camera.position.z += dz;
      }
    },
    [camera, controlsRef, pageCssW, pageCssH]
  );

  const reportLiveZoom = () => {
    const controls = controlsRef.current;
    const dist = controls ? camera.position.distanceTo(controls.target) : targetCameraDist;
    const liveFactor = THREE.MathUtils.clamp(baseCameraDist / dist, MIN_ZOOM, MAX_ZOOM);
    const pct = Math.round(liveFactor * 100);
    if (lastReportedZoomPctRef.current !== pct) {
      lastReportedZoomPctRef.current = pct;
      onLiveZoomChangeRef.current?.(pct / 100);
      scheduleQuantizedZoomUpdate(isMagnified ? Math.max(liveFactor, 1.75) : liveFactor);
    }
  };

  const handleOrbitControlsChange = () => {
    clampCameraTarget();
    reportLiveZoom();

    // Smooth ~180ms contrast settle fade when upgrading from 0.5x preview to full-res texture
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (leftFadeStartRef.current !== null && staticLeftMatRef.current) {
      const ft = Math.min(1, (nowMs - leftFadeStartRef.current) / 180);
      const c = THREE.MathUtils.lerp(0.9, 1.0, easeOutCubic(ft));
      staticLeftMatRef.current.color.setRGB(c, c, c);
      if (ft >= 1) leftFadeStartRef.current = null;
    } else if (staticLeftMatRef.current && staticLeftMatRef.current.color.r < 0.999) {
      staticLeftMatRef.current.color.setRGB(1, 1, 1);
    }

    if (rightFadeStartRef.current !== null && staticRightMatRef.current) {
      const ft = Math.min(1, (nowMs - rightFadeStartRef.current) / 180);
      const c = THREE.MathUtils.lerp(0.9, 1.0, easeOutCubic(ft));
      staticRightMatRef.current.color.setRGB(c, c, c);
      if (ft >= 1) rightFadeStartRef.current = null;
    } else if (staticRightMatRef.current && staticRightMatRef.current.color.r < 0.999) {
      staticRightMatRef.current.color.setRGB(1, 1, 1);
    }
  };

  const orbitMouseButtons = useMemo(
    () => ({
      LEFT: THREE.MOUSE.PAN,
      MIDDLE: THREE.MOUSE.PAN,
      RIGHT: THREE.MOUSE.PAN,
    }),
    []
  );

  const orbitTouches = useMemo(
    () => ({
      ONE: THREE.TOUCH.PAN,
      TWO: THREE.TOUCH.DOLLY_PAN,
    }),
    []
  );

  useEffect(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    controls.mouseButtons = orbitMouseButtons;
    controls.touches = orbitTouches;
  }, [controlsRef, orbitMouseButtons, orbitTouches]);

  useEffect(() => {
    const screenUp = new THREE.Vector3();
    const handleVerticalPan = (event: KeyboardEvent) => {
      if (isViewLocked) return;
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement ||
        event.target instanceof HTMLSelectElement
      ) {
        return;
      }
      const controls = controlsRef.current;
      if (!controls) return;

      event.preventDefault();
      isCameraLerpingRef.current = false;
      const direction = event.key === 'ArrowUp' ? 1 : -1;
      const dist = camera.position.distanceTo(controls.target);
      const step = Math.max(36, dist * 0.055);
      screenUp.set(0, 1, 0).applyQuaternion(camera.quaternion).normalize();

      camera.position.addScaledVector(screenUp, direction * step);
      controls.target.addScaledVector(screenUp, direction * step);
      clampCameraTarget();
      controls.update();
    };

    window.addEventListener('keydown', handleVerticalPan);
    return () => window.removeEventListener('keydown', handleVerticalPan);
  }, [isViewLocked, camera, controlsRef, clampCameraTarget]);

  const entranceRef = useRef(0);
  const coverAngleRef = useRef(isClosedCover ? Math.PI : 0);

  useEffect(() => {
    entranceRef.current = 0;
    coverAngleRef.current = isClosedCover ? Math.PI : 0;
  }, [book.id]);

  const settledSpreadRef = useRef(currentSpread);
  const desiredSpreadRef = useRef(currentSpread);
  desiredSpreadRef.current = currentSpread;

  const flipRef = useRef<FlipState>({
    active: false,
    direction: 'forward',
    cornerOrigin: 'bottom-right',
    progress: 0,
    elapsed: 0,
    duration: FLIP_DURATION_SEC,
    sheetCount: 1,
    fromSpread: currentSpread,
    toSpread: currentSpread,
    initialProgressOffset: 0,
  });

  const [renderFlipState, setRenderFlipState] = useState<{
    active: boolean;
    settledSpread: number;
    fromSpread: number;
    toSpread: number;
    direction: 'forward' | 'backward';
    sheetCount: number;
  }>({
    active: false,
    settledSpread: currentSpread,
    fromSpread: currentSpread,
    toSpread: currentSpread,
    direction: 'forward',
    sheetCount: 1,
  });

  const [renderPeelState, setRenderPeelState] = useState<{
    active: boolean;
    side: 'left' | 'right';
    fromSpread: number;
    toSpread: number;
  }>({
    active: false,
    side: 'right',
    fromSpread: currentSpread,
    toSpread: currentSpread,
  });

  const getStackHeights = (spread: number) => {
    const ratio = totalSpreads > 1 ? spread / (totalSpreads - 1) : 0;
    const maxT = isPaperDesk ? 0.16 : isSoftcover ? 0.14 : STACK_MAX_T;
    const minT = isPaperDesk ? 0.03 : isSoftcover ? 0.02 : 0.034;
    const leftH =
      isSinglePage || spread === 0 ? 0.004 : Math.max(minT, maxT * (0.1 + 0.9 * ratio));
    const rightH =
      spread >= totalSpreads - 1 ? minT : Math.max(minT, maxT * (0.1 + 0.9 * (1 - ratio)));
    return { leftH, rightH };
  };

  const applyRiffleFrame = (
    elapsed: number,
    duration: number,
    sheetCount: number,
    direction: 'forward' | 'backward',
    cornerOrigin: CornerOrigin,
    startRightH: number,
    endLeftH: number,
    initialProgressOffset = 0
  ) => {
    const safeDur = Math.max(0.001, duration);
    const activeSpineY = spineAnchorY(endLeftH, startRightH, false);
    const activePairs = direction === 'backward' ? leftFlipGeoPairs : rightFlipGeoPairs;
    if (sheetCount <= 1) {
      const linearT = THREE.MathUtils.clamp(elapsed / safeDur, 0, 1);
      const t = easeInOutCubic(linearT);
      const localProgress =
        direction === 'forward'
          ? THREE.MathUtils.lerp(initialProgressOffset, 1, t)
          : THREE.MathUtils.lerp(initialProgressOffset > 0 ? initialProgressOffset : 1, 0, t);
      const pair = activePairs[0]!;
      deformFlippingPair(
        pair.frontGeo,
        pair.backGeo,
        pair.baseU,
        pair.baseZ,
        localProgress,
        startRightH,
        endLeftH,
        activeSpineY,
        cornerOrigin,
        0
      );
      return localProgress;
    }

    const sheetDur = Math.min(RIFFLE_SHEET_DURATION_SEC, safeDur * 0.68);
    const stagger = (safeDur - sheetDur) / Math.max(1, sheetCount - 1);

    for (let k = 0; k < sheetCount; k++) {
      const pair = activePairs[k];
      if (!pair) continue;
      const rawT = easeInOutCubic(THREE.MathUtils.clamp((elapsed - k * stagger) / sheetDur, 0, 1));
      const localProgress = direction === 'forward' ? rawT : 1 - rawT;
      const fromToRatio = direction === 'forward' ? localProgress : 1 - localProgress;
      const layerOffsetY = THREE.MathUtils.lerp(
        (sheetCount - 1 - k) * 0.0045,
        k * 0.0045,
        fromToRatio
      );
      deformFlippingPair(
        pair.frontGeo,
        pair.backGeo,
        pair.baseU,
        pair.baseZ,
        localProgress,
        startRightH,
        endLeftH,
        activeSpineY,
        cornerOrigin,
        layerOffsetY
      );
    }

    const overallT = THREE.MathUtils.clamp(elapsed / safeDur, 0, 1);
    return direction === 'forward' ? overallT : 1 - overallT;
  };

  const prevJumpNonceRef = useRef(jumpNonce);

  useEffect(() => {
    texturePool.prewarmSpread(
      pages,
      currentSpread,
      theme,
      fontScale,
      displayMode,
      pageHighlights,
      { ...textureRenderOptions, syncFull: false }
    );
    if (renderFlipState.active || renderPeelState.active) {
      return;
    }
    texturePool.pruneOutsideSpreadWindow(
      currentSpread,
      theme,
      fontScale,
      displayMode,
      pageHighlights,
      textureRenderOptions,
      2
    );

    // Lazily cache clickable link boxes for the currently settled PDF pages
    if (pdfDocument) {
      const sides = getSpreadSides(currentSpread, displayMode, direction);
      const visibleIndices = [sides.leftIdx, sides.rightIdx];
      for (const idx of visibleIndices) {
        const page = idx >= 0 ? pages[idx] : undefined;
        const pdfNum = page?.pdfPageNumber;
        if (pdfNum && !pdfLinksCacheRef.current.has(pdfNum)) {
          void import('../services/pdfLoader')
            .then(({ extractPdfPageLinks }) => extractPdfPageLinks(pdfDocument, pdfNum))
            .then((links) => {
              pdfLinksCacheRef.current.set(pdfNum, links);
            })
            .catch(() => {
              pdfLinksCacheRef.current.set(pdfNum, []);
            });
        }
      }
    }

    // Schedule idle pre-rendering of spread +/- 1 and spread +/- 2 so flips land on sharp pages
    const neighborOffsets = activeZoomScale > 1.25 ? [1, -1] : [1, -1, 2, -2];
    const queue = neighborOffsets
      .map((offset) => currentSpread + offset)
      .filter((s) => s >= 0 && s < totalSpreads);
    let cancelled = false;
    let idleId: number | null = null;
    let timerId: number | null = null;

    const processNext = () => {
      if (cancelled || flipRef.current.active) return;
      const nextSpread = queue.shift();
      if (nextSpread === undefined) return;
      texturePool.prewarmSpread(
        pages,
        nextSpread,
        theme,
        fontScale,
        displayMode,
        pageHighlights,
        { ...textureRenderOptions, syncFull: true }
      );
      if (queue.length > 0) {
        scheduleNext();
      }
    };

    const scheduleNext = () => {
      if (cancelled) return;
      if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(() => processNext(), { timeout: 600 });
      } else {
        timerId = window.setTimeout(processNext, 85);
      }
    };

    scheduleNext();

    return () => {
      cancelled = true;
      if (idleId !== null && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleId);
      }
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [
    texturePool,
    pdfDocument,
    pages,
    currentSpread,
    totalSpreads,
    theme,
    fontScale,
    displayMode,
    direction,
    pageHighlights,
    textureRenderOptions,
    renderFlipState.active,
    renderPeelState.active,
  ]);

  useLayoutEffect(() => {
    const applyImmediateSwap = (targetSpread: number) => {
      flipRef.current.active = false;
      peelRef.current.mode = 'idle';
      peelRef.current.currentProgress = 0;
      peelRef.current.targetProgress = 0;
      settledSpreadRef.current = targetSpread;
      if (turningGroupRef.current) {
        turningGroupRef.current.visible = false;
      }
      updateRestingPageLiftShadow(
        leftRestingPair.geo,
        leftRestingPair.baseU,
        leftRestingPair.baseZ,
        'left',
        false,
        0,
        'bottom-right'
      );
      updateRestingPageLiftShadow(
        rightRestingPair.geo,
        rightRestingPair.baseU,
        rightRestingPair.baseZ,
        'right',
        false,
        0,
        'bottom-right'
      );
      texturePool.prewarmSpread(
        pages,
        targetSpread,
        theme,
        fontScale,
        displayMode,
        pageHighlights,
        { ...textureRenderOptions, syncFull: false }
      );
      setRenderPeelState((prev) => (prev.active ? { ...prev, active: false } : prev));
      setRenderFlipState({
        active: false,
        settledSpread: targetSpread,
        fromSpread: targetSpread,
        toSpread: targetSpread,
        direction: 'forward',
        sheetCount: 1,
      });
    };

    const startFlipAnimation = (from: number, to: number, isJump: boolean) => {
      if (prefersReducedMotion) {
        applyImmediateSwap(to);
        return;
      }
      const delta = Math.abs(to - from);
      const physicalDirection: 'forward' | 'backward' =
        isRtl && !isSinglePage
          ? to > from
            ? 'backward'
            : 'forward'
          : to > from
            ? 'forward'
            : 'backward';
      const sheetCount =
        !isJump || delta <= 1
          ? 1
          : Math.min(MAX_RIFFLE_SHEETS, Math.max(3, Math.round(Math.log2(delta) + 1.5)));

      // Pick up smoothly from any active hover or corner drag progress
      const activePeel = peelRef.current;
      const hasLivePeel =
        !isJump &&
        sheetCount === 1 &&
        activePeel.mode !== 'idle' &&
        activePeel.fromSpread === from &&
        activePeel.toSpread === to;

      const initialOffset = hasLivePeel
        ? activePeel.currentProgress
        : physicalDirection === 'forward'
          ? 0
          : 1;
      const cornerOrigin: CornerOrigin = hasLivePeel
        ? activePeel.cornerOrigin
        : preferredCornerRef.current.startsWith(
          physicalDirection === 'forward' ? 'bottom-right' : 'bottom-left'
        ) ||
          preferredCornerRef.current.startsWith(
            physicalDirection === 'forward' ? 'top-right' : 'top-left'
          )
          ? preferredCornerRef.current
          : physicalDirection === 'forward'
            ? 'bottom-right'
            : 'bottom-left';

      // Clear interactive peel state cleanly before handoff to flip
      peelRef.current.mode = 'idle';
      peelRef.current.currentProgress = 0;
      peelRef.current.targetProgress = 0;
      setRenderPeelState((prev) => (prev.active ? { ...prev, active: false } : prev));

      const remainingDist =
        sheetCount > 1
          ? 1
          : physicalDirection === 'forward'
            ? Math.max(0.18, 1 - initialOffset)
            : Math.max(0.18, initialOffset);
      const duration =
        sheetCount === 1
          ? FLIP_DURATION_SEC * remainingDist
          : 0.48 + (sheetCount - 3) * 0.08;

      const { leftH: fromLeftH, rightH: fromRightH } = getStackHeights(from);
      const { leftH: toLeftH, rightH: toRightH } = getStackHeights(to);
      const startRightH = Math.max(fromRightH, toRightH);
      const endLeftH = Math.max(fromLeftH, toLeftH);

      texturePool.prewarmSpread(pages, from, theme, fontScale, displayMode, pageHighlights, {
        ...textureRenderOptions,
        syncFull: false,
      });
      texturePool.prewarmSpread(pages, to, theme, fontScale, displayMode, pageHighlights, {
        ...textureRenderOptions,
        syncFull: false,
      });

      const initialProgress = applyRiffleFrame(
        0,
        duration,
        sheetCount,
        physicalDirection,
        cornerOrigin,
        startRightH,
        endLeftH,
        initialOffset
      );

      flipRef.current = {
        active: true,
        direction: physicalDirection,
        cornerOrigin,
        progress: initialProgress,
        elapsed: 0,
        duration,
        sheetCount,
        fromSpread: from,
        toSpread: to,
        initialProgressOffset: initialOffset,
      };
      setRenderFlipState({
        active: true,
        settledSpread: from,
        fromSpread: from,
        toSpread: to,
        direction: physicalDirection,
        sheetCount,
      });
    };

    const isExplicitJump = jumpNonce !== prevJumpNonceRef.current;
    prevJumpNonceRef.current = jumpNonce;

    if (isExplicitJump) {
      const from = flipRef.current.active
        ? flipRef.current.toSpread
        : settledSpreadRef.current;

      if (from === currentSpread || isClosedCover || prefersReducedMotion) {
        applyImmediateSwap(currentSpread);
        return;
      }

      startFlipAnimation(from, currentSpread, true);
      return;
    }

    if (prefersReducedMotion) {
      if (flipRef.current.active || settledSpreadRef.current !== currentSpread) {
        applyImmediateSwap(currentSpread);
      }
      return;
    }

    if (flipRef.current.active) {
      // Support reversing a single-leaf flip smoothly in mid-air if user flips back before completion
      if (flipRef.current.sheetCount === 1 && currentSpread === flipRef.current.fromSpread) {
        const reversedDir: 'forward' | 'backward' =
          flipRef.current.direction === 'forward' ? 'backward' : 'forward';
        const remaining =
          reversedDir === 'forward'
            ? Math.max(0.18, 1 - flipRef.current.progress)
            : Math.max(0.18, flipRef.current.progress);
        const newFrom = flipRef.current.toSpread;
        const newTo = flipRef.current.fromSpread;
        flipRef.current = {
          active: true,
          direction: reversedDir,
          cornerOrigin: flipRef.current.cornerOrigin,
          progress: flipRef.current.progress,
          elapsed: 0,
          duration: FLIP_DURATION_SEC * remaining,
          sheetCount: 1,
          fromSpread: newFrom,
          toSpread: newTo,
          initialProgressOffset: flipRef.current.progress,
        };
        setRenderFlipState((prev) => ({
          ...prev,
          active: true,
          fromSpread: newFrom,
          toSpread: newTo,
          direction: reversedDir,
          sheetCount: 1,
        }));
      }
      return;
    }

    const from = settledSpreadRef.current;
    if (currentSpread === from) return;

    const delta = Math.abs(currentSpread - from);
    if (delta === 1 && !isClosedCover) {
      startFlipAnimation(from, currentSpread, false);
    } else {
      flipRef.current.active = false;
      settledSpreadRef.current = currentSpread;
      setRenderFlipState({
        active: false,
        settledSpread: currentSpread,
        fromSpread: currentSpread,
        toSpread: currentSpread,
        direction: 'forward',
        sheetCount: 1,
      });
    }
  }, [
    currentSpread,
    jumpNonce,
    isClosedCover,
    pages,
    theme,
    fontScale,
    displayMode,
    isRtl,
    isSinglePage,
    pageHighlights,
    textureRenderOptions,
    texturePool,
    rightFlipGeoPairs,
    leftFlipGeoPairs,
    totalSpreads,
    prefersReducedMotion,
    leftRestingPair,
    rightRestingPair,
  ]);

  // Global window pointer handlers for smooth corner drag-to-turn
  useEffect(() => {
    const handleWindowPointerMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag.active) return;

      const deltaX = event.clientX - drag.startClientX;
      const distMoved = Math.hypot(
        event.clientX - drag.startClientX,
        event.clientY - drag.startClientY
      );
      drag.movedPx = Math.max(drag.movedPx, distMoved);
      drag.lastClientX = event.clientX;

      const bookScreenW = Math.max(220, size.width * 0.42);
      if (drag.side === 'right') {
        const rawT = THREE.MathUtils.clamp(-deltaX / bookScreenW, 0.04, 0.985);
        peelRef.current.targetProgress = rawT;
      } else {
        const rawTLeft = THREE.MathUtils.clamp(deltaX / bookScreenW, 0.04, 0.985);
        peelRef.current.targetProgress = 1 - rawTLeft;
      }
    };

    const handleWindowPointerUp = () => {
      if (capturedPointerIdRef.current !== null) {
        try {
          if (gl.domElement.hasPointerCapture(capturedPointerIdRef.current)) {
            gl.domElement.releasePointerCapture(capturedPointerIdRef.current);
          }
        } catch { }
        capturedPointerIdRef.current = null;
      }
      const drag = dragRef.current;
      if (!drag.active) return;
      captureCornerInstr('pointerup');
      drag.active = false;

      if (controlsRef.current && !isViewLockedRef.current && !flipRef.current.active) {
        controlsRef.current.enabled = true;
      }

      if (drag.movedPx < 12) {
        // Click gesture — leave corner click handlers to trigger
        peelRef.current.mode = 'hover';
        return;
      }

      suppressNextClickRef.current = true;
      window.setTimeout(() => {
        suppressNextClickRef.current = false;
      }, 60);

      const peel = peelRef.current;
      const progressNow = peel.currentProgress;

      if (drag.side === 'right' && progressNow >= 0.28) {
        preferredCornerRef.current = drag.cornerOrigin;
        if (drag.toSpread > drag.fromSpread) {
          onFlipNext();
        } else {
          onFlipPrev();
        }
      } else if (drag.side === 'left' && 1 - progressNow >= 0.28) {
        preferredCornerRef.current = drag.cornerOrigin;
        if (drag.toSpread > drag.fromSpread) {
          onFlipNext();
        } else {
          onFlipPrev();
        }
      } else {
        // Snap gently back flat
        peel.mode = 'snap-back';
        peel.targetProgress = drag.side === 'right' ? 0 : 1;
      }
    };

    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);
    window.addEventListener('pointercancel', handleWindowPointerUp);
    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
      window.removeEventListener('pointercancel', handleWindowPointerUp);
    };
  }, [controlsRef, gl, size.width, onFlipNext, onFlipPrev, captureCornerInstr]);

  const isTurningVisible = Boolean(debugFlip) || renderFlipState.active || renderPeelState.active;

  // Compute exact 3-layer spread indices + riffle leaf textures
  const activeSpread = renderFlipState.settledSpread;
  const baseSides = getSpreadSides(activeSpread, displayMode, direction);
  let staticLeftIdx = baseSides.leftIdx;
  let staticRightIdx = baseSides.rightIdx;
  let flipFrontIdx = baseSides.rightIdx;
  let flipBackIdx = baseSides.leftIdx;

  if (debugFlip) {
    const debugFrom = currentSpread;
    const debugTo =
      debugFlip.dir === 'forward'
        ? Math.min(totalSpreads - 1, currentSpread + 1)
        : Math.max(0, currentSpread - 1);
    const actualDir: 'forward' | 'backward' =
      debugTo === debugFrom
        ? debugFlip.dir
        : debugTo > debugFrom
          ? isRtl && !isSinglePage
            ? 'backward'
            : 'forward'
          : isRtl && !isSinglePage
            ? 'forward'
            : 'backward';
    const turnIndices = computeTurningIndices(
      debugFrom,
      debugTo,
      actualDir,
      displayMode,
      direction
    );
    staticLeftIdx = turnIndices.staticLeftIdx;
    staticRightIdx = turnIndices.staticRightIdx;
    flipFrontIdx = turnIndices.flipFrontIdx;
    flipBackIdx = turnIndices.flipBackIdx;
  } else if (renderFlipState.active) {
    const turnIndices = computeTurningIndices(
      renderFlipState.fromSpread,
      renderFlipState.toSpread,
      renderFlipState.direction,
      displayMode,
      direction
    );
    staticLeftIdx = turnIndices.staticLeftIdx;
    staticRightIdx = turnIndices.staticRightIdx;
    flipFrontIdx = turnIndices.flipFrontIdx;
    flipBackIdx = turnIndices.flipBackIdx;
  } else if (renderPeelState.active) {
    const peelPhysicalDir: 'forward' | 'backward' =
      renderPeelState.side === 'right' ? 'forward' : 'backward';
    const turnIndices = computeTurningIndices(
      renderPeelState.fromSpread,
      renderPeelState.toSpread,
      peelPhysicalDir,
      displayMode,
      direction
    );
    staticLeftIdx = turnIndices.staticLeftIdx;
    staticRightIdx = turnIndices.staticRightIdx;
    flipFrontIdx = turnIndices.flipFrontIdx;
    flipBackIdx = turnIndices.flipBackIdx;
  }

  const staticLeftTex = texturePool.getPageTexture(
    pages,
    staticLeftIdx,
    'left',
    theme,
    fontScale,
    getTextureOptionsForPage(staticLeftIdx, 'left')
  );
  const staticRightTex = texturePool.getPageTexture(
    pages,
    staticRightIdx,
    'right',
    theme,
    fontScale,
    getTextureOptionsForPage(staticRightIdx, 'right')
  );
  const blankLeftTex = texturePool.getBlankSpreadPageTexture(theme, 'left');
  const blankRightTex = texturePool.getBlankSpreadPageTexture(theme, 'right');

  const activeTurnDir: 'forward' | 'backward' = debugFlip
    ? debugFlip.dir
    : renderFlipState.active
      ? renderFlipState.direction
      : renderPeelState.active
        ? renderPeelState.side === 'left'
          ? 'backward'
          : 'forward'
        : 'forward';
  const activeFlipGeoPairs =
    activeTurnDir === 'backward' ? leftFlipGeoPairs : rightFlipGeoPairs;

  const riffleSheetTextures = useMemo(() => {
    const count = !debugFlip && renderFlipState.active ? renderFlipState.sheetCount : 1;
    if (!debugFlip && !renderFlipState.active && !renderPeelState.active) {
      return [{ front: staticRightTex, back: staticLeftTex }];
    }
    const frontGutterSide: 'left' | 'right' = activeTurnDir === 'backward' ? 'left' : 'right';
    const backGutterSide: 'left' | 'right' = activeTurnDir === 'backward' ? 'right' : 'left';
    const startFrontTex = texturePool.getPageTexture(
      pages,
      flipFrontIdx,
      frontGutterSide,
      theme,
      fontScale,
      getTextureOptionsForPage(flipFrontIdx, frontGutterSide)
    );
    const destBackTex = texturePool.getPageTexture(
      pages,
      flipBackIdx,
      backGutterSide,
      theme,
      fontScale,
      getTextureOptionsForPage(flipBackIdx, backGutterSide)
    );
    if (count <= 1) {
      return [{ front: startFrontTex, back: destBackTex }];
    }
    return Array.from({ length: count }, (_, idx) => {
      const fillFrontBlank = frontGutterSide === 'left' ? blankLeftTex : blankRightTex;
      const fillBackBlank = backGutterSide === 'left' ? blankLeftTex : blankRightTex;
      return {
        front: idx === 0 ? startFrontTex : fillFrontBlank,
        back: idx === count - 1 ? destBackTex : fillBackBlank,
      };
    });
  }, [
    textureTick,
    debugFlip,
    activeTurnDir,
    renderFlipState.active,
    renderFlipState.sheetCount,
    renderPeelState.active,
    staticRightTex,
    staticLeftTex,
    texturePool,
    pages,
    flipFrontIdx,
    flipBackIdx,
    theme,
    fontScale,
    textureRenderOptions,
    pageHighlights,
    isSinglePage,
    blankRightTex,
    blankLeftTex,
  ]);

  const { leftH: leftStackH, rightH: rightStackH } = getStackHeights(
    renderFlipState.active ? renderFlipState.toSpread : activeSpread
  );

  useFrame((_, rawDelta) => {
    const delta = Math.min(rawDelta, 0.05);

    const activeSurfaceLocalY = spineAnchorY(leftStackH, rightStackH, isClosedCover);
    if (cameraView === 'desk' || prefersReducedMotion || debugFlip) {
      entranceRef.current = 1;
    } else if (entranceRef.current < 1) {
      entranceRef.current = Math.min(1, entranceRef.current + delta / 0.55);
    }
    const e = easeOutCubic(entranceRef.current);
    if (rootGroupRef.current) {
      const scale = THREE.MathUtils.lerp(0.86, 1.0, e);
      rootGroupRef.current.scale.set(
        scale * worldScaleXAligned,
        scale * worldScaleY,
        scale * worldScaleY
      );
      const restZ = -activeSurfaceLocalY * worldScaleY;
      rootGroupRef.current.position.set(
        originSnapX,
        originSnapY,
        THREE.MathUtils.lerp(restZ - 60, restZ, e)
      );
      rootGroupRef.current.rotation.set(
        Math.PI / 2,
        0,
        prefersReducedMotion ? 0 : THREE.MathUtils.lerp(-0.025, 0, e)
      );
    }

    if (isCameraLerpingRef.current && !isViewLockedRef.current) {
      const cam = camera as THREE.PerspectiveCamera;
      const lerpAlpha = 1 - Math.exp(-delta * 8.0);
      cam.position.lerp(desiredCamPosRef.current, lerpAlpha);
      if (controlsRef.current) {
        controlsRef.current.target.lerp(desiredTargetRef.current, lerpAlpha);
        controlsRef.current.update();
      }
      if (cam.position.distanceTo(desiredCamPosRef.current) < 0.5) {
        cam.position.copy(desiredCamPosRef.current);
        if (controlsRef.current) {
          controlsRef.current.target.copy(desiredTargetRef.current);
          controlsRef.current.update();
        }
        isCameraLerpingRef.current = false;
      }
    }
    reportLiveZoom();

    // Smooth ~180ms contrast settle fade when upgrading from 0.5x preview to full-res texture
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (leftFadeStartRef.current !== null && staticLeftMatRef.current) {
      const ft = Math.min(1, (nowMs - leftFadeStartRef.current) / 180);
      const c = THREE.MathUtils.lerp(0.9, 1.0, easeOutCubic(ft));
      staticLeftMatRef.current.color.setRGB(c, c, c);
      if (ft >= 1) leftFadeStartRef.current = null;
    } else if (staticLeftMatRef.current && staticLeftMatRef.current.color.r < 0.999) {
      staticLeftMatRef.current.color.setRGB(1, 1, 1);
    }

    if (rightFadeStartRef.current !== null && staticRightMatRef.current) {
      const ft = Math.min(1, (nowMs - rightFadeStartRef.current) / 180);
      const c = THREE.MathUtils.lerp(0.9, 1.0, easeOutCubic(ft));
      staticRightMatRef.current.color.setRGB(c, c, c);
      if (ft >= 1) rightFadeStartRef.current = null;
    } else if (staticRightMatRef.current && staticRightMatRef.current.color.r < 0.999) {
      staticRightMatRef.current.color.setRGB(1, 1, 1);
    }

    const targetCoverAngle = isClosedCover ? Math.PI : 0;
    if (prefersReducedMotion) {
      coverAngleRef.current = targetCoverAngle;
    } else {
      coverAngleRef.current = THREE.MathUtils.lerp(
        coverAngleRef.current,
        targetCoverAngle,
        1 - Math.exp(-delta * 9.0)
      );
      if (Math.abs(targetCoverAngle - coverAngleRef.current) < 0.002) {
        coverAngleRef.current = targetCoverAngle;
      }
    }
    if (frontBoardGroupRef.current) {
      frontBoardGroupRef.current.rotation.z = -coverAngleRef.current;
      const liftY = (coverAngleRef.current / Math.PI) * (rightStackH + 0.012);
      frontBoardGroupRef.current.position.y = liftY;
    }

    const leftVisible = !isClosedCover && !isSinglePage && coverAngleRef.current < Math.PI * 0.52;
    const rightVisible = coverAngleRef.current < Math.PI - 0.02;
    const frameLeftPageVisible = leftVisible;
    const frameRightPageVisible = rightVisible;
    if (leftStackMeshRef.current) {
      leftStackMeshRef.current.visible =
        leftVisible &&
        (renderFlipState.active ? renderFlipState.fromSpread > 0 : activeSpread > 0);
    }

    const flip = flipRef.current;
    // Keep orbit controls locked during active flips, drags, or peels so camera stays at rest pose
    if (controlsRef.current) {
      const shouldLockOrbit =
        isViewLockedRef.current ||
        flip.active ||
        dragRef.current.active ||
        peelRef.current.mode !== 'idle';
      if (controlsRef.current.enabled === shouldLockOrbit) {
        controlsRef.current.enabled = !shouldLockOrbit;
      }
    }
    if (debugFlip && !isClosedCover) {
      const pair =
        debugFlip.dir === 'backward' ? leftFlipGeoPairs[0]! : rightFlipGeoPairs[0]!;
      const dbgTo =
        debugFlip.dir === 'forward'
          ? Math.min(totalSpreads - 1, currentSpread + 1)
          : Math.max(0, currentSpread - 1);
      const { leftH: fromLeftH, rightH: fromRightH } = getStackHeights(currentSpread);
      const { leftH: toLeftH, rightH: toRightH } = getStackHeights(dbgTo);
      const startRightH = Math.max(fromRightH, toRightH);
      const endLeftH = Math.max(fromLeftH, toLeftH);
      const corner: CornerOrigin = debugFlip.dir === 'forward' ? 'bottom-right' : 'bottom-left';
      const dbgProgress = debugFlip.dir === 'forward' ? debugFlip.t : 1 - debugFlip.t;
      if (turningGroupRef.current) {
        turningGroupRef.current.visible = true;
      }
      deformFlippingPair(
        pair.frontGeo,
        pair.backGeo,
        pair.baseU,
        pair.baseZ,
        dbgProgress,
        startRightH,
        endLeftH,
        spineAnchorY(endLeftH, startRightH, false),
        corner,
        0
      );
    } else if (flip.active) {
      if (turningGroupRef.current) {
        turningGroupRef.current.visible = true;
      }
      const hasQueuedStep = desiredSpreadRef.current !== flip.toSpread && flip.sheetCount === 1;
      const speedMultiplier = hasQueuedStep ? 1.85 : 1.0;
      flip.elapsed = Math.min(flip.duration, flip.elapsed + delta * speedMultiplier);

      const { leftH: fromLeftH, rightH: fromRightH } = getStackHeights(flip.fromSpread);
      const { leftH: toLeftH, rightH: toRightH } = getStackHeights(flip.toSpread);
      const startRightH = Math.max(fromRightH, toRightH);
      const endLeftH = Math.max(fromLeftH, toLeftH);

      flip.progress = applyRiffleFrame(
        flip.elapsed,
        flip.duration,
        flip.sheetCount,
        flip.direction,
        flip.cornerOrigin,
        startRightH,
        endLeftH,
        flip.initialProgressOffset
      );

      updateRestingPageLiftShadow(
        leftRestingPair.geo,
        leftRestingPair.baseU,
        leftRestingPair.baseZ,
        'left',
        true,
        flip.progress,
        flip.cornerOrigin
      );
      updateRestingPageLiftShadow(
        rightRestingPair.geo,
        rightRestingPair.baseU,
        rightRestingPair.baseZ,
        'right',
        true,
        flip.progress,
        flip.cornerOrigin
      );

      if (flip.elapsed >= flip.duration) {
        const completedTo = flip.toSpread;
        const completedDir = flip.direction;
        flip.active = false;
        settledSpreadRef.current = completedTo;

        const settledSides = getSpreadSides(completedTo, displayMode, direction);
        if (completedDir === 'forward' && staticLeftMatRef.current) {
          staticLeftMatRef.current.map = texturePool.getPageTexture(
            pages,
            settledSides.leftIdx,
            'left',
            theme,
            fontScale,
            getTextureOptionsForPage(settledSides.leftIdx, 'left')
          );
          staticLeftMatRef.current.needsUpdate = true;
        } else if (completedDir === 'backward' && staticRightMatRef.current) {
          staticRightMatRef.current.map = texturePool.getPageTexture(
            pages,
            settledSides.rightIdx,
            'right',
            theme,
            fontScale,
            getTextureOptionsForPage(settledSides.rightIdx, 'right')
          );
          staticRightMatRef.current.needsUpdate = true;
        }

        const desired = desiredSpreadRef.current;
        if (desired !== completedTo && Math.abs(desired - completedTo) === 1 && !isClosedCover) {
          const nextDir: 'forward' | 'backward' =
            isRtl && !isSinglePage
              ? desired > completedTo
                ? 'backward'
                : 'forward'
              : desired > completedTo
                ? 'forward'
                : 'backward';
          const nextCorner: CornerOrigin = nextDir === 'forward' ? 'bottom-right' : 'bottom-left';
          const nextStacks = getStackHeights(desired);
          const curStacks = getStackHeights(completedTo);
          const qIndices = computeTurningIndices(
            completedTo,
            desired,
            nextDir,
            displayMode,
            direction
          );
          if (staticLeftMatRef.current) {
            staticLeftMatRef.current.map = texturePool.getPageTexture(
              pages,
              qIndices.staticLeftIdx,
              'left',
              theme,
              fontScale,
              getTextureOptionsForPage(qIndices.staticLeftIdx, 'left')
            );
            staticLeftMatRef.current.needsUpdate = true;
          }
          if (staticRightMatRef.current) {
            staticRightMatRef.current.map = texturePool.getPageTexture(
              pages,
              qIndices.staticRightIdx,
              'right',
              theme,
              fontScale,
              getTextureOptionsForPage(qIndices.staticRightIdx, 'right')
            );
            staticRightMatRef.current.needsUpdate = true;
          }
          if (flipFrontMatRefs.current[0]) {
            const nextFrontGutter: 'left' | 'right' = nextDir === 'backward' ? 'left' : 'right';
            flipFrontMatRefs.current[0].map = texturePool.getPageTexture(
              pages,
              qIndices.flipFrontIdx,
              nextFrontGutter,
              theme,
              fontScale,
              getTextureOptionsForPage(qIndices.flipFrontIdx, nextFrontGutter)
            );
            flipFrontMatRefs.current[0].needsUpdate = true;
          }
          if (flipBackMatRefs.current[0]) {
            const nextBackGutter: 'left' | 'right' = nextDir === 'backward' ? 'right' : 'left';
            flipBackMatRefs.current[0].map = texturePool.getPageTexture(
              pages,
              qIndices.flipBackIdx,
              nextBackGutter,
              theme,
              fontScale,
              getTextureOptionsForPage(qIndices.flipBackIdx, nextBackGutter)
            );
            flipBackMatRefs.current[0].needsUpdate = true;
          }
          const nextInitProgress = applyRiffleFrame(
            0,
            FLIP_DURATION_SEC,
            1,
            nextDir,
            nextCorner,
            Math.max(curStacks.rightH, nextStacks.rightH),
            Math.max(curStacks.leftH, nextStacks.leftH),
            nextDir === 'forward' ? 0 : 1
          );
          flipRef.current = {
            active: true,
            direction: nextDir,
            cornerOrigin: nextCorner,
            progress: nextInitProgress,
            elapsed: 0,
            duration: FLIP_DURATION_SEC,
            sheetCount: 1,
            fromSpread: completedTo,
            toSpread: desired,
            initialProgressOffset: nextDir === 'forward' ? 0 : 1,
          };
          setRenderFlipState({
            active: true,
            settledSpread: completedTo,
            fromSpread: completedTo,
            toSpread: desired,
            direction: nextDir,
            sheetCount: 1,
          });
        } else {
          if (turningGroupRef.current) {
            turningGroupRef.current.visible = false;
          }
          updateRestingPageLiftShadow(
            leftRestingPair.geo,
            leftRestingPair.baseU,
            leftRestingPair.baseZ,
            'left',
            false,
            0,
            'bottom-right'
          );
          updateRestingPageLiftShadow(
            rightRestingPair.geo,
            rightRestingPair.baseU,
            rightRestingPair.baseZ,
            'right',
            false,
            0,
            'bottom-right'
          );
          if (desired !== completedTo) {
            settledSpreadRef.current = desired;
          }
          setRenderFlipState({
            active: false,
            settledSpread: settledSpreadRef.current,
            fromSpread: settledSpreadRef.current,
            toSpread: settledSpreadRef.current,
            direction: 'forward',
            sheetCount: 1,
          });
        }
      }
    } else if (peelRef.current.mode !== 'idle' && !isClosedCover) {
      const peel = peelRef.current;
      const smooth = 1 - Math.exp(-delta * (peel.mode === 'drag' ? 18 : 11));
      peel.currentProgress = THREE.MathUtils.lerp(peel.currentProgress, peel.targetProgress, smooth);

      if (turningGroupRef.current) {
        turningGroupRef.current.visible = true;
      }

      const { leftH: fromLeftH, rightH: fromRightH } = getStackHeights(peel.fromSpread);
      const { leftH: toLeftH, rightH: toRightH } = getStackHeights(peel.toSpread);
      const maxPeelRightH = Math.max(fromRightH, toRightH);
      const maxPeelLeftH = Math.max(fromLeftH, toLeftH);
      const pair = peel.side === 'left' ? leftFlipGeoPairs[0]! : rightFlipGeoPairs[0]!;
      deformFlippingPair(
        pair.frontGeo,
        pair.backGeo,
        pair.baseU,
        pair.baseZ,
        peel.currentProgress,
        maxPeelRightH,
        maxPeelLeftH,
        spineAnchorY(maxPeelLeftH, maxPeelRightH, false),
        peel.cornerOrigin,
        0
      );
      updateRestingPageLiftShadow(
        leftRestingPair.geo,
        leftRestingPair.baseU,
        leftRestingPair.baseZ,
        'left',
        true,
        peel.currentProgress,
        peel.cornerOrigin
      );
      updateRestingPageLiftShadow(
        rightRestingPair.geo,
        rightRestingPair.baseU,
        rightRestingPair.baseZ,
        'right',
        true,
        peel.currentProgress,
        peel.cornerOrigin
      );

      // Snap-back settle check
      const restProg = peel.side === 'right' ? 0 : 1;
      if (peel.mode === 'snap-back' && Math.abs(peel.currentProgress - restProg) < 0.005) {
        peel.mode = 'idle';
        peel.currentProgress = restProg;
        if (turningGroupRef.current) {
          turningGroupRef.current.visible = false;
        }
        updateRestingPageLiftShadow(
          leftRestingPair.geo,
          leftRestingPair.baseU,
          leftRestingPair.baseZ,
          'left',
          false,
          0,
          'bottom-right'
        );
        updateRestingPageLiftShadow(
          rightRestingPair.geo,
          rightRestingPair.baseU,
          rightRestingPair.baseZ,
          'right',
          false,
          0,
          'bottom-right'
        );
        // Synchronously restore static page textures to current settled spread
        const cur = settledSpreadRef.current;
        const curSides = getSpreadSides(cur, displayMode, direction);
        if (staticLeftMatRef.current) {
          staticLeftMatRef.current.map = texturePool.getPageTexture(
            pages,
            curSides.leftIdx,
            'left',
            theme,
            fontScale,
            getTextureOptionsForPage(curSides.leftIdx, 'left')
          );
          staticLeftMatRef.current.needsUpdate = true;
        }
        if (staticRightMatRef.current) {
          staticRightMatRef.current.map = texturePool.getPageTexture(
            pages,
            curSides.rightIdx,
            'right',
            theme,
            fontScale,
            getTextureOptionsForPage(curSides.rightIdx, 'right')
          );
          staticRightMatRef.current.needsUpdate = true;
        }
        setRenderPeelState((prev) => (prev.active ? { ...prev, active: false } : prev));
      } else {
        // Prewarm stacks subtly aligned during drag
        void fromLeftH;
        void toRightH;
      }
    }

    if (leftPageMeshRef.current) {
      leftPageMeshRef.current.visible = frameLeftPageVisible;
    }
    if (rightPageMeshRef.current) {
      rightPageMeshRef.current.visible = frameRightPageVisible;
    }

    // B4: When book is settled flat at rest (no flip, no drag/peel, no orbit tilt),
    // display native HTML <canvas> elements aligned pixel-for-pixel over WebGL pages.
    const camNow = camera as THREE.PerspectiveCamera;
    const tgtNow = controlsRef.current?.target ?? desiredTargetRef.current;
    const isCameraFlat =
      cameraView === 'desk' &&
      !isOrbitingRef.current &&
      camNow.position.z > 10 &&
      Math.abs(camNow.position.x - tgtNow.x) < 1.2 &&
      Math.abs(camNow.position.y - tgtNow.y) < 1.2;
    const isCoverSettledOpen = !isClosedCover && Math.abs(coverAngleRef.current) < 0.004;
    const isBookSettled =
      !debugFlip &&
      !isClosedCover &&
      isCoverSettledOpen &&
      !flip.active &&
      peelRef.current.mode === 'idle' &&
      !renderFlipState.active &&
      !renderPeelState.active &&
      entranceRef.current >= 0.999 &&
      isCameraFlat;

    const overlayEl = domOverlayRef?.current;
    const leftDomCanvas = domLeftCanvasRef?.current;
    const rightDomCanvas = domRightCanvasRef?.current;
    const spineCreaseEl = domSpineCreaseRef?.current;

    const syncDomCanvas = (
      domCanvas: HTMLCanvasElement | null | undefined,
      tex: THREE.CanvasTexture | undefined,
      lastRef: React.MutableRefObject<{ tex: THREE.Texture | null; ver: number }>
    ): boolean => {
      if (!domCanvas || !tex) return false;
      const src = tex.image as HTMLCanvasElement | undefined;
      if (!src || typeof src.width !== 'number' || src.width <= 0 || src.height <= 0) {
        return false;
      }
      const ver = tex.version;
      if (lastRef.current.tex !== tex || lastRef.current.ver !== ver) {
        if (domCanvas.width !== src.width || domCanvas.height !== src.height) {
          domCanvas.width = src.width;
          domCanvas.height = src.height;
        }
        const ctx = domCanvas.getContext('2d');
        if (!ctx) return false;
        ctx.clearRect(0, 0, domCanvas.width, domCanvas.height);
        ctx.drawImage(src, 0, 0);
        lastRef.current.tex = tex;
        lastRef.current.ver = ver;
      }
      return true;
    };

    const canShowDomLeft = isSinglePage || syncDomCanvas(leftDomCanvas, staticLeftTex, domLeftLastRef);
    const canShowDomRight = syncDomCanvas(rightDomCanvas, staticRightTex, domRightLastRef);
    const keepLeftDomDuringRightPeel =
      !isSinglePage &&
      !debugFlip &&
      isCoverSettledOpen &&
      !flip.active &&
      !renderFlipState.active &&
      entranceRef.current >= 0.999 &&
      isCameraFlat &&
      peelRef.current.mode !== 'idle' &&
      peelRef.current.side === 'right' &&
      peelRef.current.currentProgress < 0.16;
    const keepRightDomDuringLeftPeel =
      !debugFlip &&
      !isClosedCover &&
      !flip.active &&
      !renderFlipState.active &&
      entranceRef.current >= 0.999 &&
      isCameraFlat &&
      peelRef.current.mode !== 'idle' &&
      peelRef.current.side === 'left' &&
      peelRef.current.currentProgress > 0.84;

    const showLeftDom = Boolean(
      overlayEl &&
      leftDomCanvas &&
      canShowDomLeft &&
      !isSinglePage &&
      (isBookSettled || keepLeftDomDuringRightPeel)
    );
    const showRightDom = Boolean(
      overlayEl && rightDomCanvas && canShowDomRight && (isBookSettled || keepRightDomDuringLeftPeel)
    );

    if ((showLeftDom || showRightDom) && overlayEl && leftDomCanvas && rightDomCanvas) {
      const camScale = projectionDistance / Math.max(10, camNow.position.z);
      const snapDev = (cssVal: number) => Math.round(cssVal * rawDeviceDpr) / rawDeviceDpr;
      const leftEdge = snapDev(size.width * 0.5 + (-pageCssW - camNow.position.x) * camScale);
      const midX = snapDev(size.width * 0.5 + (0 - camNow.position.x) * camScale);
      const rightEnd = snapDev(size.width * 0.5 + (pageCssW - camNow.position.x) * camScale);
      const topEdge = snapDev(size.height * 0.5 - (pageCssH * 0.5 - camNow.position.y) * camScale);
      const botEdge = snapDev(size.height * 0.5 - (-pageCssH * 0.5 - camNow.position.y) * camScale);
      const hCss = Math.max(1, botEdge - topEdge);

      if (!showLeftDom) {
        leftDomCanvas.style.display = 'none';
      } else {
        leftDomCanvas.style.display = 'block';
        leftDomCanvas.style.left = `${leftEdge}px`;
        leftDomCanvas.style.top = `${topEdge}px`;
        leftDomCanvas.style.width = `${Math.max(1, midX - leftEdge)}px`;
        leftDomCanvas.style.height = `${hCss}px`;
        leftDomCanvas.style.opacity =
          staticLeftMatRef.current ? String(staticLeftMatRef.current.color.r) : '1';
      }

      if (!showRightDom) {
        rightDomCanvas.style.display = 'none';
      } else {
        rightDomCanvas.style.display = 'block';
        rightDomCanvas.style.left = `${midX}px`;
        rightDomCanvas.style.top = `${topEdge}px`;
        rightDomCanvas.style.width = `${Math.max(1, rightEnd - midX)}px`;
        rightDomCanvas.style.height = `${hCss}px`;
        rightDomCanvas.style.opacity =
          staticRightMatRef.current ? String(staticRightMatRef.current.color.r) : '1';
      }

      if (spineCreaseEl) {
        if (isSinglePage || !isBookSettled) {
          spineCreaseEl.style.display = 'none';
        } else {
          const creaseW = Math.max(4, Math.round(6 * Math.min(2, camScale)));
          spineCreaseEl.style.display = 'block';
          spineCreaseEl.style.left = `${midX - creaseW * 0.5}px`;
          spineCreaseEl.style.top = `${topEdge}px`;
          spineCreaseEl.style.width = `${creaseW}px`;
          spineCreaseEl.style.height = `${hCss}px`;
          spineCreaseEl.style.background =
            theme === 'night'
              ? 'linear-gradient(90deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.22) 35%, rgba(0,0,0,0.48) 50%, rgba(0,0,0,0.22) 65%, rgba(0,0,0,0) 100%)'
              : theme === 'sepia'
                ? 'linear-gradient(90deg, rgba(60,38,16,0) 0%, rgba(60,38,16,0.11) 35%, rgba(60,38,16,0.30) 50%, rgba(60,38,16,0.11) 65%, rgba(60,38,16,0) 100%)'
                : 'linear-gradient(90deg, rgba(15,23,42,0) 0%, rgba(15,23,42,0.10) 35%, rgba(15,23,42,0.28) 50%, rgba(15,23,42,0.10) 65%, rgba(15,23,42,0) 100%)';
        }
      }

      overlayEl.style.visibility = 'visible';
      if (staticLeftMatRef.current) staticLeftMatRef.current.visible = !showLeftDom;
      if (staticRightMatRef.current) staticRightMatRef.current.visible = !showRightDom;
    } else {
      if (overlayEl) {
        overlayEl.style.visibility = 'hidden';
      }
      if (staticLeftMatRef.current) staticLeftMatRef.current.visible = true;
      if (staticRightMatRef.current) staticRightMatRef.current.visible = true;
    }

    if (debugFlip && onDebugFlipSnapshot) {
      rootGroupRef.current?.updateMatrixWorld(true);
      const frontMesh = flipFrontMeshRef.current;
      const backMesh = flipBackMeshRef.current;
      const measureGeoWorldBounds = (mesh: THREE.Mesh | null, geo: THREE.BufferGeometry) => {
        let minX = Infinity;
        let maxX = -Infinity;
        let minZ = Infinity;
        let maxZ = -Infinity;
        const pos = geo.attributes.position as THREE.BufferAttribute;
        const mat = mesh?.matrixWorld ?? rootGroupRef.current?.matrixWorld;
        for (let i = 0; i < pos.count; i++) {
          debugVecScratch.set(pos.getX(i), pos.getY(i), pos.getZ(i));
          if (mat) debugVecScratch.applyMatrix4(mat);
          if (debugVecScratch.x < minX) minX = debugVecScratch.x;
          if (debugVecScratch.x > maxX) maxX = debugVecScratch.x;
          if (debugVecScratch.z < minZ) minZ = debugVecScratch.z;
          if (debugVecScratch.z > maxZ) maxZ = debugVecScratch.z;
        }
        return { minX, maxX, minZ, maxZ };
      };
      const pair =
        debugFlip.dir === 'backward' ? leftFlipGeoPairs[0]! : rightFlipGeoPairs[0]!;
      const fb = measureGeoWorldBounds(frontMesh, pair.frontGeo);
      const bb = measureGeoWorldBounds(backMesh, pair.backGeo);
      const restLeftMat = leftPageMeshRef.current?.matrixWorld ?? rootGroupRef.current?.matrixWorld;
      const restPosAttr = rightRestingPair.geo.attributes.position as THREE.BufferAttribute;
      debugVecScratch.set(restPosAttr.getX(0), restPosAttr.getY(0), restPosAttr.getZ(0));
      if (restLeftMat) debugVecScratch.applyMatrix4(restLeftMat);
      const restWorldZ = debugVecScratch.z;
      const sig = `${debugFlip.dir}:${debugFlip.t.toFixed(3)}:${staticLeftIdx}:${staticRightIdx}:${flipFrontIdx}:${flipBackIdx}:${frameLeftPageVisible}:${frameRightPageVisible}:${fb.minZ.toFixed(2)}:${bb.minZ.toFixed(2)}`;
      if (lastDebugSigRef.current !== sig) {
        lastDebugSigRef.current = sig;
        const fmtPg = (idx: number) => (idx < 0 ? 'Cover/End' : String(pages[idx]?.pageNumber ?? idx + 1));
        const snap: FlipDebugSnapshot = {
          direction: debugFlip.dir,
          t: debugFlip.t,
          progress: debugFlip.dir === 'forward' ? debugFlip.t : 1 - debugFlip.t,
          restWorldZ: Number(restWorldZ.toFixed(3)),
          frontMinX: Number(fb.minX.toFixed(1)),
          frontMaxX: Number(fb.maxX.toFixed(1)),
          frontMinZ: Number(fb.minZ.toFixed(3)),
          frontMaxZ: Number(fb.maxZ.toFixed(3)),
          backMinX: Number(bb.minX.toFixed(1)),
          backMaxX: Number(bb.maxX.toFixed(1)),
          backMinZ: Number(bb.minZ.toFixed(3)),
          backMaxZ: Number(bb.maxZ.toFixed(3)),
          staticLeftPage: fmtPg(staticLeftIdx),
          staticRightPage: fmtPg(staticRightIdx),
          sheetFrontPage: fmtPg(flipFrontIdx),
          sheetBackPage: fmtPg(flipBackIdx),
          staticLeftVisible: frameLeftPageVisible,
          staticRightVisible: frameRightPageVisible,
          sheetFrontVisible: Boolean(frontMesh?.visible ?? true),
          sheetBackVisible: Boolean(backMesh?.visible ?? true),
          staticLeftOrder: leftPageMeshRef.current?.renderOrder ?? 0,
          staticRightOrder: rightPageMeshRef.current?.renderOrder ?? 0,
          sheetFrontOrder: frontMesh?.renderOrder ?? 2,
          sheetBackOrder: backMesh?.renderOrder ?? 2,
        };
        console.info('[Voluma debugFlip]', snap);
        onDebugFlipSnapshot(snap);
      }
    }

    if (debugSharpness && onDebugSharpnessSnapshot) {
      const rendererDpr = gl.getPixelRatio();
      const windowDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
      const drawingBufferW = gl.domElement.width;
      const drawingBufferH = gl.domElement.height;
      const lImg = staticLeftTex?.image as { width?: number; height?: number } | undefined;
      const rImg = staticRightTex?.image as { width?: number; height?: number } | undefined;
      const leftTexW = lImg?.width ?? 0;
      const leftTexH = lImg?.height ?? 0;
      const rightTexW = rImg?.width ?? 0;
      const rightTexH = rImg?.height ?? 0;
      const meshDeviceW = Math.round(pageCssW * rendererDpr);
      const meshDeviceH = Math.round(pageCssH * rendererDpr);
      const refTexW = rightTexW || leftTexW;
      const refTexH = rightTexH || leftTexH;
      const ratioX = meshDeviceW > 0 ? Number((refTexW / meshDeviceW).toFixed(3)) : 0;
      const ratioY = meshDeviceH > 0 ? Number((refTexH / meshDeviceH).toFixed(3)) : 0;
      const sharpSig = `${rendererDpr}:${drawingBufferW}x${drawingBufferH}:${leftTexW}x${leftTexH}:${rightTexW}x${rightTexH}:${pageCssW}x${pageCssH}:${effectiveZoom.toFixed(2)}`;
      if (lastDebugSigRef.current !== sharpSig) {
        lastDebugSigRef.current = sharpSig;
        const sSnap: SharpnessDebugSnapshot = {
          windowDpr,
          rendererDpr,
          drawingBufferW,
          drawingBufferH,
          canvasCssW: size.width,
          canvasCssH: size.height,
          leftTexW,
          leftTexH,
          rightTexW,
          rightTexH,
          meshCssW: pageCssW,
          meshCssH: pageCssH,
          meshDeviceW,
          meshDeviceH,
          ratioX,
          ratioY,
          zoom: effectiveZoom,
        };
        console.info('[Voluma debugSharpness]', sSnap);
        onDebugSharpnessSnapshot(sSnap);
      }
    }
  });

  const frontOuterCoverTex = texturePool.getOuterCoverTexture('front');
  const backOuterCoverTex = texturePool.getOuterCoverTexture('back');
  const spineTex = texturePool.getSpineTexture();

  useEffect(() => {
    if (contextRestoredNonce <= 0) return;
    for (const tex of [frontOuterCoverTex, backOuterCoverTex, spineTex, staticLeftTex, staticRightTex]) {
      if (tex) tex.needsUpdate = true;
    }
    if (staticLeftMatRef.current) staticLeftMatRef.current.needsUpdate = true;
    if (staticRightMatRef.current) staticRightMatRef.current.needsUpdate = true;
    texturePool.prewarmSpread(pages, currentSpread, theme, fontScale, displayMode, pageHighlights, {
      ...textureRenderOptions,
      syncFull: false,
    });
  }, [
    contextRestoredNonce,
    frontOuterCoverTex,
    backOuterCoverTex,
    spineTex,
    staticLeftTex,
    staticRightTex,
    texturePool,
    pages,
    currentSpread,
    theme,
    fontScale,
    displayMode,
    pageHighlights,
    textureRenderOptions,
  ]);

  const getTurnDeltaForSide = (side: 'left' | 'right'): 1 | -1 | 0 => {
    const cur = settledSpreadRef.current;
    if (isSinglePage) {
      if (side !== 'right') return 0;
      const delta = isRtl ? -1 : 1;
      return cur + delta >= 0 && cur + delta < totalSpreads ? delta : 0;
    }
    const delta = isRtl ? (side === 'left' ? 1 : -1) : side === 'right' ? 1 : -1;
    return cur + delta >= 0 && cur + delta < totalSpreads ? delta : 0;
  };

  const hitTestPdfLink = (
    pageIndex: number,
    uv?: THREE.Vector2
  ): PdfLinkAnnotation | null => {
    if (!uv || pageIndex < 0) return null;
    const page = pages[pageIndex];
    const pdfNum = page?.pdfPageNumber;
    if (!pdfNum) return null;
    const links = pdfLinksCacheRef.current.get(pdfNum);
    if (!links || links.length === 0) return null;
    const nx = uv.x;
    const ny = 1 - uv.y;
    for (const link of links) {
      if (
        nx >= link.x &&
        nx <= link.x + link.w &&
        ny >= link.y &&
        ny <= link.y + link.h
      ) {
        return link;
      }
    }
    return null;
  };

  const reportHoveredLink = (link: PdfLinkAnnotation | null) => {
    const nextKey = link ? `${link.x.toFixed(4)}:${link.y.toFixed(4)}:${link.kind}` : null;
    if (lastHoverLinkKeyRef.current !== nextKey) {
      lastHoverLinkKeyRef.current = nextKey;
      onHoverLinkChange?.(link);
    }
  };

  const activateHoverPeel = (side: 'left' | 'right', cornerOrigin: CornerOrigin) => {
    if (prefersReducedMotion || isClosedCover || flipRef.current.active || dragRef.current.active) {
      return;
    }
    if (magnifiedSideRef.current) return;

    const delta = getTurnDeltaForSide(side);
    if (delta === 0) return;

    const cur = settledSpreadRef.current;
    const fromSpread = cur;
    const toSpread = cur + delta;
    preferredCornerRef.current = cornerOrigin;

    const peel = peelRef.current;
    const targetProg = side === 'right' ? HOVER_PEEL_AMOUNT : 1 - HOVER_PEEL_AMOUNT;
    const needsSetup =
      peel.mode === 'idle' || peel.side !== side || peel.fromSpread !== fromSpread;

    if (needsSetup) {
      peel.currentProgress = side === 'right' ? 0 : 1;
      texturePool.prewarmSpread(
        pages,
        fromSpread,
        theme,
        fontScale,
        displayMode,
        pageHighlights,
        { ...textureRenderOptions, syncFull: false }
      );
      texturePool.prewarmSpread(
        pages,
        toSpread,
        theme,
        fontScale,
        displayMode,
        pageHighlights,
        { ...textureRenderOptions, syncFull: false }
      );
      const { leftH: fromLeftH, rightH: fromRightH } = getStackHeights(fromSpread);
      const { leftH: toLeftH, rightH: toRightH } = getStackHeights(toSpread);
      const maxPeelRightH = Math.max(fromRightH, toRightH);
      const maxPeelLeftH = Math.max(fromLeftH, toLeftH);
      const pair = side === 'left' ? leftFlipGeoPairs[0]! : rightFlipGeoPairs[0]!;
      deformFlippingPair(
        pair.frontGeo,
        pair.backGeo,
        pair.baseU,
        pair.baseZ,
        peel.currentProgress,
        maxPeelRightH,
        maxPeelLeftH,
        spineAnchorY(maxPeelLeftH, maxPeelRightH, false),
        cornerOrigin,
        0
      );
    }
    peel.mode = 'hover';
    peel.side = side;
    peel.cornerOrigin = cornerOrigin;
    peel.fromSpread = fromSpread;
    peel.toSpread = toSpread;
    peel.targetProgress = targetProg;

    setRenderPeelState({
      active: true,
      side,
      fromSpread,
      toSpread,
    });
  };

  const clearHoverPeel = () => {
    onHoverCursorChange?.(false);
    reportHoveredLink(null);
    if (dragRef.current.active || flipRef.current.active) return;
    const peel = peelRef.current;
    if (peel.mode === 'hover') {
      peel.mode = 'snap-back';
      peel.targetProgress = peel.side === 'right' ? 0 : 1;
    }
  };

  const handlePagePointerMove = (side: 'left' | 'right', e: ThreeEvent<PointerEvent>) => {
    if (isClosedCover || flipRef.current.active || dragRef.current.active) return;

    const hoveredPageIdx = side === 'left' ? staticLeftIdx : staticRightIdx;
    const hoveredLink = hitTestPdfLink(hoveredPageIdx, e.uv);
    reportHoveredLink(hoveredLink);
    if (hoveredLink) {
      onHoverCursorChange?.(true);
      if (peelRef.current.mode === 'hover') {
        peelRef.current.mode = 'snap-back';
        peelRef.current.targetProgress = peelRef.current.side === 'right' ? 0 : 1;
      }
      return;
    }

    const uFromSpine =
      side === 'right'
        ? THREE.MathUtils.clamp(e.point.x / pageCssW, 0, 1)
        : THREE.MathUtils.clamp(-e.point.x / pageCssW, 0, 1);

    const canTurn = getTurnDeltaForSide(side) !== 0;

    const cornerOrigin: CornerOrigin =
      side === 'right'
        ? e.point.y <= 0
          ? 'bottom-right'
          : 'top-right'
        : e.point.y <= 0
          ? 'bottom-left'
          : 'top-left';

    preferredCornerRef.current = cornerOrigin;

    if (canTurn && uFromSpine >= 0.76) {
      onHoverCursorChange?.(true);
      activateHoverPeel(side, cornerOrigin);
    } else {
      onHoverCursorChange?.(false);
      if (peelRef.current.mode === 'hover') {
        peelRef.current.mode = 'snap-back';
        peelRef.current.targetProgress = peelRef.current.side === 'right' ? 0 : 1;
      }
    }
  };

  const handlePagePointerDown = (side: 'left' | 'right', e: ThreeEvent<PointerEvent>) => {
    pointerDownPos.current = { x: e.clientX, y: e.clientY };
    if (isClosedCover || flipRef.current.active) return;

    const clickedPageIdx = side === 'left' ? staticLeftIdx : staticRightIdx;
    if (hitTestPdfLink(clickedPageIdx, e.uv)) return;

    const uFromSpine =
      side === 'right'
        ? THREE.MathUtils.clamp(e.point.x / pageCssW, 0, 1)
        : THREE.MathUtils.clamp(-e.point.x / pageCssW, 0, 1);

    const delta = getTurnDeltaForSide(side);

    // Grabbing outer 32% margin/corner with primary button (without Pan modifiers) initiates corner-peel drag
    const isPlainPrimaryPointer =
      e.button === 0 && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey;
    if (delta !== 0 && uFromSpine >= 0.68 && isPlainPrimaryPointer && !magnifiedSideRef.current) {
      e.stopPropagation();
      const cornerOrigin: CornerOrigin =
        side === 'right'
          ? e.point.y <= 0
            ? 'bottom-right'
            : 'top-right'
          : e.point.y <= 0
            ? 'bottom-left'
            : 'top-left';

      const cur = settledSpreadRef.current;
      const fromSpread = cur;
      const toSpread = cur + delta;

      captureCornerInstr('before_pointerdown');
      if (peelRef.current.mode === 'idle') {
        const restProg = side === 'right' ? 0 : 1;
        peelRef.current.side = side;
        peelRef.current.cornerOrigin = cornerOrigin;
        peelRef.current.fromSpread = fromSpread;
        peelRef.current.toSpread = toSpread;
        peelRef.current.currentProgress = restProg;
        peelRef.current.targetProgress = restProg;
        texturePool.prewarmSpread(pages, fromSpread, theme, fontScale, displayMode, pageHighlights, {
          ...textureRenderOptions,
          syncFull: false,
        });
        texturePool.prewarmSpread(pages, toSpread, theme, fontScale, displayMode, pageHighlights, {
          ...textureRenderOptions,
          syncFull: false,
        });
        const { leftH: fromLeftH, rightH: fromRightH } = getStackHeights(fromSpread);
        const { leftH: toLeftH, rightH: toRightH } = getStackHeights(toSpread);
        const maxPeelRightH = Math.max(fromRightH, toRightH);
        const maxPeelLeftH = Math.max(fromLeftH, toLeftH);
        const pair = side === 'left' ? leftFlipGeoPairs[0]! : rightFlipGeoPairs[0]!;
        deformFlippingPair(
          pair.frontGeo,
          pair.backGeo,
          pair.baseU,
          pair.baseZ,
          restProg,
          maxPeelRightH,
          maxPeelLeftH,
          spineAnchorY(maxPeelLeftH, maxPeelRightH, false),
          cornerOrigin,
          0
        );
        setRenderPeelState({
          active: true,
          side,
          fromSpread,
          toSpread,
        });
      }
      peelRef.current.mode = 'drag';
      dragRef.current = {
        active: true,
        side,
        cornerOrigin,
        startClientX: e.clientX,
        startClientY: e.clientY,
        lastClientX: e.clientX,
        movedPx: 0,
        fromSpread,
        toSpread,
      };
      if (controlsRef.current) {
        controlsRef.current.enabled = false;
      }
      try {
        gl.domElement.setPointerCapture(e.pointerId);
        capturedPointerIdRef.current = e.pointerId;
      } catch { }
      requestAnimationFrame(() => {
        captureCornerInstr('pointerdown');
      });
      if (instrTimerRef.current !== null) {
        window.clearTimeout(instrTimerRef.current);
      }
      instrTimerRef.current = window.setTimeout(() => {
        instrTimerRef.current = null;
        captureCornerInstr('+100ms');
      }, 100);
    }
  };

  const handlePointerDownCover = (e: ThreeEvent<PointerEvent>) => {
    pointerDownPos.current = { x: e.clientX, y: e.clientY };
  };

  const isClickGesture = (e: ThreeEvent<PointerEvent>): boolean => {
    if (
      suppressNextClickRef.current ||
      !pointerDownPos.current ||
      e.button !== 0 ||
      e.shiftKey ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey
    ) {
      return false;
    }
    const dx = e.clientX - pointerDownPos.current.x;
    const dy = e.clientY - pointerDownPos.current.y;
    return Math.hypot(dx, dy) < 12;
  };

  const triggerPdfLinkIfHit = (pageIndex: number, uv?: THREE.Vector2): boolean => {
    const link = hitTestPdfLink(pageIndex, uv);
    if (!link) return false;
    if (link.targetPage) {
      onNavigateToPage?.(link.targetPage);
      return true;
    }
    if (link.url && typeof window !== 'undefined') {
      window.open(link.url, '_blank', 'noopener,noreferrer');
      return true;
    }
    return false;
  };

  const handleLeftPageClick = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (!isClickGesture(e)) return;
    if (isClosedCover) {
      onOpenFromCover();
      return;
    }
    if (triggerPdfLinkIfHit(staticLeftIdx, e.uv)) return;
    preferredCornerRef.current = e.point.y <= 0 ? 'bottom-left' : 'top-left';
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
    const triggerTurn = () => (isRtl ? onFlipNext() : onFlipPrev());
    const uFromSpine = THREE.MathUtils.clamp(-e.point.x / pageCssW, 0, 1);
    if (uFromSpine >= 0.55) {
      triggerTurn();
      return;
    }
    clickTimerRef.current = window.setTimeout(() => {
      clickTimerRef.current = null;
      triggerTurn();
    }, 120);
  };

  const handleRightPageClick = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (!isClickGesture(e)) return;
    if (isClosedCover) {
      onOpenFromCover();
      return;
    }
    if (triggerPdfLinkIfHit(staticRightIdx, e.uv)) return;
    preferredCornerRef.current = e.point.y <= 0 ? 'bottom-right' : 'top-right';
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
    const uFromLeft = e.uv
      ? e.uv.x
      : THREE.MathUtils.clamp(e.point.x / pageCssW, 0, 1);
    const triggerTurn = () => {
      if (isSinglePage) {
        const wantsPrev = isRtl ? uFromLeft >= 0.72 : uFromLeft <= 0.28;
        if (wantsPrev) {
          onFlipPrev();
        } else {
          onFlipNext();
        }
        return;
      }
      if (isRtl) {
        onFlipPrev();
      } else {
        onFlipNext();
      }
    };
    if (uFromLeft >= 0.55) {
      triggerTurn();
      return;
    }
    clickTimerRef.current = window.setTimeout(() => {
      clickTimerRef.current = null;
      triggerTurn();
    }, 120);
  };

  const handlePageDoubleClick = (side: 'left' | 'right', e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
    if (isClosedCover || isViewLockedRef.current) return;

    if (magnifiedSideRef.current === side) {
      magnifiedSideRef.current = null;
      setIsMagnified(false);
      onMagnifyChange?.(false);
      const { pos, target } = getCameraVectors(
        cameraView,
        false,
        targetCameraDist,
        isSinglePage,
        pageCssW
      );
      desiredCamPosRef.current.copy(pos);
      desiredTargetRef.current.copy(target);
      isCameraLerpingRef.current = true;
      return;
    }

    magnifiedSideRef.current = side;
    setIsMagnified(true);
    onMagnifyChange?.(true);
    const focusX = side === 'left' ? -pageCssW / 2 : pageCssW / 2;
    desiredCamPosRef.current.set(focusX, 0, baseCameraDist / 1.85);
    desiredTargetRef.current.set(focusX, 0, 0);
    isCameraLerpingRef.current = true;
  };

  const handleClosedCoverClick = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (isClosedCover && isClickGesture(e)) {
      onOpenFromCover();
    }
  };

  const palette = THEME_PALETTES[theme];
  const boardEdgeColor = coverBaseColor;

  const frontBoardMaterials = useMemo(() => {
    const edgeMat = new THREE.MeshStandardMaterial({
      color: boardEdgeColor,
      bumpMap: isPaperDesk ? undefined : linenBumpMap,
      bumpScale: isPaperDesk ? 0 : 0.01,
      roughness: 0.85,
      metalness: 0.04,
      envMapIntensity: 0.15,
    });
    return [edgeMat, edgeMat, edgeMat, edgeMat, edgeMat, edgeMat];
  }, [boardEdgeColor, linenBumpMap, isPaperDesk]);

  const backBoardMaterials = useMemo(() => {
    const edgeMat = new THREE.MeshStandardMaterial({
      color: boardEdgeColor,
      bumpMap: isPaperDesk ? undefined : linenBumpMap,
      bumpScale: isPaperDesk ? 0 : 0.01,
      roughness: 0.85,
      metalness: 0.04,
      envMapIntensity: 0.15,
    });
    return [edgeMat, edgeMat, edgeMat, edgeMat, edgeMat, edgeMat];
  }, [boardEdgeColor, linenBumpMap, isPaperDesk]);

  const stackBlockMaterials = useMemo(() => {
    const sideMat = new THREE.MeshStandardMaterial({
      map: edgeTexture,
      bumpMap: paperMaps.bumpMap,
      bumpScale: 0.0024,
      roughnessMap: paperMaps.roughnessMap,
      roughness: 0.94,
      metalness: 0.0,
      envMapIntensity: 0.14,
      toneMapped: false,
    });
    const hiddenTopMat = new THREE.MeshBasicMaterial({ visible: false });
    return [sideMat, sideMat, hiddenTopMat, sideMat, sideMat, sideMat];
  }, [edgeTexture, paperMaps.bumpMap, paperMaps.roughnessMap]);

  useEffect(() => {
    return () => {
      frontBoardMaterials.forEach((m) => m.dispose());
      backBoardMaterials.forEach((m) => m.dispose());
    };
  }, [frontBoardMaterials, backBoardMaterials]);

  useEffect(() => {
    return () => {
      stackBlockMaterials[0]?.dispose();
      stackBlockMaterials[2]?.dispose();
    };
  }, [stackBlockMaterials]);

  const lightConfig =
    theme === 'night'
      ? {
        sky: '#b8c1d1',
        ground: '#262422',
        hemiInt: 2.15,
        keyColor: '#ffe9cb',
        keyInt: 0.65,
        fillInt: 0.45,
        spotColor: '#FFE5B4',
      }
      : theme === 'sepia'
        ? {
          sky: '#fbf1de',
          ground: '#4d3b2b',
          hemiInt: 2.42,
          keyColor: '#fff1d6',
          keyInt: 0.48,
          fillInt: 0.42,
          spotColor: '#FFE4B8',
        }
        : {
          sky: '#ffffff',
          ground: '#f8f9fb',
          hemiInt: 2.58,
          keyColor: '#ffffff',
          keyInt: 0.34,
          fillInt: 0.48,
          spotColor: '#FFFFFF',
        };

  const activeSpineY = spineAnchorY(leftStackH, rightStackH, isClosedCover);
  const leftSplayW = Math.min(0.008, 0.003 + leftStackH * 0.035);
  const rightSplayW = isClosedCover ? 0 : Math.min(0.008, 0.003 + rightStackH * 0.035);

  useLayoutEffect(() => {
    updateSculptedRestingPageGeometry(
      leftRestingPair.geo,
      leftRestingPair.baseU,
      'left',
      activeSpineY,
      activeSpineY
    );
    updateSculptedRestingPageGeometry(
      rightRestingPair.geo,
      rightRestingPair.baseU,
      'right',
      activeSpineY,
      activeSpineY
    );
    updateSculptedPageBlockGeometry(
      leftBlockGeo,
      'left',
      activeSpineY,
      leftStackH,
      leftSplayW
    );
    updateSculptedPageBlockGeometry(
      rightBlockGeo,
      'right',
      activeSpineY,
      rightStackH,
      rightSplayW
    );
  }, [
    leftRestingPair,
    rightRestingPair,
    leftBlockGeo,
    rightBlockGeo,
    activeSpineY,
    leftStackH,
    rightStackH,
    leftSplayW,
    rightSplayW,
  ]);

  const activeBookW = isClosedCover || isSinglePage ? pageCssW + 24 : pageCssW * 2 + 32;
  const activeBookH = pageCssH + 30;
  const shadowPlaneZ = -(activeSpineY + activeBoardT) * worldScaleY - 2;

  return (
    <>
      <hemisphereLight args={[lightConfig.sky, lightConfig.ground, lightConfig.hemiInt]} />
      <directionalLight
        position={[-pageCssW * 0.75, pageCssH * 0.75, Math.max(800, baseCameraDist * 0.8)]}
        intensity={lightConfig.keyInt}
        color={lightConfig.keyColor}
      />
      <directionalLight
        position={[pageCssW * 0.6, -pageCssH * 0.3, Math.max(600, baseCameraDist * 0.6)]}
        intensity={lightConfig.fillInt}
        color={lightConfig.spotColor}
      />

      <mesh
        renderOrder={1}
        position={[
          (isClosedCover || isSinglePage ? pageCssW / 2 : 0) + pageCssW * 0.012,
          -Math.max(12, pageCssH * 0.035),
          shadowPlaneZ,
        ]}
      >
        <planeGeometry args={[activeBookW * 1.22, activeBookH * 1.22]} />
        <meshBasicMaterial
          map={deskShadowTex}
          transparent
          opacity={theme === 'night' ? 0.74 : theme === 'sepia' ? 0.56 : 0.46}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>

      <group
        ref={rootGroupRef}
        position={[originSnapX, originSnapY, -activeSpineY * worldScaleY]}
        rotation={[Math.PI / 2, 0, 0]}
        scale={[worldScaleXAligned, worldScaleY, worldScaleY]}
      >
        {/* Hinged Front Hardcover / Softcover Board */}
        <group
          ref={frontBoardGroupRef}
          position={[0, 0, 0]}
          visible={isClosedCover || !isSinglePage}
        >
          <mesh
            position={[-(activeCoverW / 2) - SPINE_GAP, -activeBoardT / 2, 0]}
            castShadow
            receiveShadow
            material={frontBoardMaterials}
            onPointerDown={handlePointerDownCover}
            onPointerEnter={() => {
              if (isClosedCover) onHoverCursorChange?.(true);
            }}
            onPointerLeave={() => {
              if (isClosedCover) onHoverCursorChange?.(false);
            }}
            onClick={handleClosedCoverClick}
          >
            <boxGeometry args={[activeCoverW, activeBoardT, activeCoverH]} />
          </mesh>

          <mesh
            geometry={frontCoverOverlayGeo}
            position={[0, BOARD_T - activeBoardT, 0]}
            scale={[activeCoverW / COVER_W, 1, activeCoverH / COVER_H]}
            onPointerDown={handlePointerDownCover}
            onPointerEnter={() => {
              if (isClosedCover) onHoverCursorChange?.(true);
            }}
            onPointerLeave={() => {
              if (isClosedCover) onHoverCursorChange?.(false);
            }}
            onClick={handleClosedCoverClick}
          >
            <meshStandardMaterial
              map={frontOuterCoverTex}
              bumpMap={isSoftcover ? undefined : linenBumpMap}
              bumpScale={isSoftcover ? 0 : 0.006}
              roughness={isSoftcover ? 0.52 : 0.78}
              metalness={0.03}
            />
          </mesh>

          {!isSinglePage && (
            <mesh
              ref={leftStackMeshRef}
              geometry={leftBlockGeo}
              castShadow
              receiveShadow
              material={stackBlockMaterials[0]}
            />
          )}

          {!isSinglePage && (
            <mesh
              ref={leftPageMeshRef}
              renderOrder={0}
              geometry={leftRestingPair.geo}
              position={[0, 0, 0]}
              onPointerMove={(e) => handlePagePointerMove('left', e)}
              onPointerLeave={clearHoverPeel}
              onPointerDown={(e) => handlePagePointerDown('left', e)}
              onClick={handleLeftPageClick}
              onDoubleClick={(e) => handlePageDoubleClick('left', e)}
            >
              <meshBasicMaterial
                ref={staticLeftMatRef}
                map={staticLeftTex}
                depthWrite
                toneMapped={false}
                color="#ffffff"
              />
            </mesh>
          )}
        </group>

        {/* Stationary Back Hardcover / Softcover Board */}
        <mesh
          position={[activeCoverW / 2 + SPINE_GAP, -activeBoardT / 2, 0]}
          castShadow
          receiveShadow
          material={backBoardMaterials}
        >
          <boxGeometry args={[activeCoverW, activeBoardT, activeCoverH]} />
        </mesh>

        <mesh
          geometry={backCoverOverlayGeo}
          position={[0, BOARD_T - activeBoardT, 0]}
          scale={[activeCoverW / COVER_W, 1, activeCoverH / COVER_H]}
        >
          <meshStandardMaterial
            map={backOuterCoverTex}
            bumpMap={isSoftcover ? undefined : linenBumpMap}
            bumpScale={isSoftcover ? 0 : 0.008}
            roughness={isSoftcover ? 0.54 : 0.82}
            metalness={0.04}
          />
        </mesh>

        {/* Spine */}
        {isClosedCover ? (
          <mesh
            position={[SPINE_GAP - activeBoardT * 0.55, rightStackH / 2, 0]}
            rotation={[0, 0, Math.PI / 2]}
            castShadow
            receiveShadow
          >
            <boxGeometry args={[rightStackH + activeBoardT * 2 + 0.02, activeBoardT * 1.15, activeCoverH]} />
            <meshStandardMaterial
              map={spineTex}
              bumpMap={isSoftcover ? undefined : linenBumpMap}
              bumpScale={isSoftcover ? 0 : 0.01}
              roughness={isSoftcover ? 0.52 : 0.82}
              metalness={0.05}
            />
          </mesh>
        ) : (
          <mesh position={[0, -activeBoardT / 2, 0]} castShadow receiveShadow>
            <boxGeometry
              args={[isSinglePage ? SPINE_GAP * 1.4 : SPINE_GAP * 2.2, activeBoardT * 0.96, activeCoverH]}
            />
            <meshStandardMaterial
              color={coverBaseColor}
              bumpMap={isPaperDesk || isSoftcover ? undefined : linenBumpMap}
              bumpScale={isPaperDesk || isSoftcover ? 0 : 0.01}
              roughness={isSoftcover ? 0.55 : 0.85}
              metalness={0.04}
            />
          </mesh>
        )}

        {!isClosedCover && !isPaperDesk && (
          <mesh position={[0, Math.max(0.002, activeSpineY - 0.002) / 2, 0]} receiveShadow>
            <boxGeometry args={[0.022, Math.max(0.002, activeSpineY - 0.002), PAGE_H - 0.02]} />
            <meshStandardMaterial color={palette.paperEdge} roughness={0.95} metalness={0.0} />
          </mesh>
        )}

        {/* Center Spine Binding Backing (seated just beneath page plane so gutter stays a soft gradient) */}
        {!isClosedCover && (
          <mesh renderOrder={-1} position={[0, Math.max(0.001, activeSpineY - 0.004) / 2, 0]}>
            <boxGeometry
              args={[
                0.008,
                Math.max(0.002, activeSpineY - 0.004),
                PAGE_H - 0.012,
              ]}
            />
            <meshBasicMaterial
              color={theme === 'night' ? '#0C0B0A' : theme === 'sepia' ? '#8F7350' : '#B8BDC4'}
              transparent
              opacity={theme === 'night' ? 0.55 : 0.34}
              toneMapped={false}
            />
          </mesh>
        )}

        {!isClosedCover && !isPaperDesk && (
          <>
            <mesh position={[0, -BOARD_T * 0.28, -PAGE_H / 2 - 0.006]}>
              <boxGeometry args={[0.09, 0.018, 0.012]} />
              <meshStandardMaterial map={headbandTexture} roughness={0.88} metalness={0.02} />
            </mesh>
            <mesh position={[0, -BOARD_T * 0.28, PAGE_H / 2 + 0.006]}>
              <boxGeometry args={[0.09, 0.018, 0.012]} />
              <meshStandardMaterial map={headbandTexture} roughness={0.88} metalness={0.02} />
            </mesh>
            <mesh geometry={ribbonGeo} castShadow receiveShadow>
              <meshStandardMaterial
                color="#9C3E1D"
                roughness={0.38}
                metalness={0.1}
                side={THREE.DoubleSide}
              />
            </mesh>
          </>
        )}

        {/* Right sculpted stacked paper block */}
        <mesh
          geometry={rightBlockGeo}
          castShadow
          receiveShadow
          material={stackBlockMaterials[0]}
        />

        {/* Layer 2: Static Right Open Page */}
        <mesh
          ref={rightPageMeshRef}
          renderOrder={0}
          geometry={rightRestingPair.geo}
          position={[0, 0, 0]}
          onPointerMove={(e) => handlePagePointerMove('right', e)}
          onPointerLeave={clearHoverPeel}
          onPointerDown={(e) => handlePagePointerDown('right', e)}
          onClick={handleRightPageClick}
          onDoubleClick={(e) => handlePageDoubleClick('right', e)}
        >
          <meshBasicMaterial
            ref={staticRightMatRef}
            map={staticRightTex}
            depthWrite
            toneMapped={false}
            color="#ffffff"
          />
        </mesh>

        {/* Layer 3: Active Diagonal Corner-Peel / Hover Curl / Multi-Leaf Turning Sheets */}
        {isTurningVisible && !isClosedCover && (
          <group ref={turningGroupRef} position={[0, 0, 0]}>
            {riffleSheetTextures.map((texPair, idx) => {
              const pair = activeFlipGeoPairs[idx];
              if (!pair) return null;
              const sheetZOffsetLocal =
                idx === 0 ? 0 : (0.04 * idx) / Math.max(100, worldScaleY);
              return (
                <group key={idx} position={[0, sheetZOffsetLocal, 0]}>
                  <mesh
                    ref={(el) => {
                      if (idx === 0) flipFrontMeshRef.current = el;
                    }}
                    geometry={pair.frontGeo}
                    renderOrder={10 + idx * 2}
                  >
                    <meshBasicMaterial
                      ref={(el) => {
                        flipFrontMatRefs.current[idx] = el;
                      }}
                      map={texPair.front}
                      vertexColors
                      depthTest={false}
                      depthWrite={false}
                      toneMapped={false}
                      side={THREE.FrontSide}
                    />
                  </mesh>
                  <mesh
                    ref={(el) => {
                      if (idx === 0) flipBackMeshRef.current = el;
                    }}
                    geometry={pair.backGeo}
                    renderOrder={10 + idx * 2 + 1}
                  >
                    <meshBasicMaterial
                      ref={(el) => {
                        flipBackMatRefs.current[idx] = el;
                      }}
                      map={texPair.back}
                      vertexColors
                      depthTest={false}
                      depthWrite={false}
                      toneMapped={false}
                      side={THREE.BackSide}
                    />
                  </mesh>
                </group>
              );
            })}
          </group>
        )}
      </group>

      <OrbitControls
        ref={controlsRef}
        enabled={!isViewLocked}
        enableRotate={false}
        enableZoom={!isViewLocked}
        enablePan={!isViewLocked}
        mouseButtons={orbitMouseButtons}
        touches={orbitTouches}
        screenSpacePanning
        panSpeed={1.05}
        enableDamping
        dampingFactor={0.08}
        minDistance={baseCameraDist / MAX_ZOOM}
        maxDistance={baseCameraDist / MIN_ZOOM}
        onStart={() => {
          isCameraLerpingRef.current = false;
          isOrbitingRef.current = true;
        }}
        onEnd={() => {
          isOrbitingRef.current = false;
        }}
        onChange={handleOrbitControlsChange}
      />
    </>
  );
}

export const Book3D = memo(function Book3D(props: Book3DProps) {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const domOverlayRef = useRef<HTMLDivElement | null>(null);
  const domLeftCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const domRightCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const domSpineCreaseRef = useRef<HTMLDivElement | null>(null);
  const [isCornerCursor, setIsCornerCursor] = useState(false);
  const [webglContextLost, setWebglContextLost] = useState(false);
  const [contextRestoredNonce, setContextRestoredNonce] = useState(0);
  const [canvasRetryKey, setCanvasRetryKey] = useState(0);
  const canvasCleanupRef = useRef<(() => void) | null>(null);
  const [debugFlipSnapshot, setDebugFlipSnapshot] = useState<FlipDebugSnapshot | null>(null);
  const [debugSharpnessSnapshot, setDebugSharpnessSnapshot] = useState<SharpnessDebugSnapshot | null>(null);

  const debugFlip = useMemo(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    if (params.get('debugFlip') !== '1') return null;
    const rawDir = params.get('flipDir');
    const dir: 'forward' | 'backward' = rawDir === 'back' || rawDir === 'backward' ? 'backward' : 'forward';
    const parsedT = Number(params.get('flipT') ?? '0.35');
    const t = Number.isFinite(parsedT) ? Math.max(0, Math.min(1, parsedT)) : 0.35;
    return { dir, t };
  }, [props.currentSpread]);

  const debugSharpness = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('debugSharpness') === '1';
  }, []);

  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (event: MediaQueryListEvent) => setPrefersReducedMotion(event.matches);
    setPrefersReducedMotion(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    return () => {
      canvasCleanupRef.current?.();
      canvasCleanupRef.current = null;
    };
  }, []);

  const maxDpr =
    typeof window !== 'undefined' ? Math.min(Math.max(window.devicePixelRatio || 2, 1), 2.5) : 2;

  const outerStageRef = useRef<HTMLDivElement | null>(null);
  const [stageSizeCss, setStageSizeCss] = useState<{ w: number; h: number } | null>(null);

  useLayoutEffect(() => {
    const el = outerStageRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = Math.max(1, Math.min(2.5, window.devicePixelRatio || 1));
      const snapEvenFloor = (cssPx: number) =>
        Math.max(120, (2 * Math.floor((cssPx * dpr) / 2)) / dpr);
      const w = snapEvenFloor(rect.width);
      const h = snapEvenFloor(rect.height);
      setStageSizeCss((prev) => (prev && prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  const cursorClass = isCornerCursor
    ? 'cursor-pointer'
    : props.isViewLocked
      ? 'cursor-default'
      : 'cursor-grab active:cursor-grabbing';

  return (
    <div
      ref={outerStageRef}
      className={`relative flex h-full w-full items-start justify-start overflow-hidden touch-none select-none ${cursorClass}`}
      style={{ touchAction: 'none' }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div
        className="relative"
        style={
          stageSizeCss
            ? { width: `${stageSizeCss.w}px`, height: `${stageSizeCss.h}px` }
            : { width: '100%', height: '100%' }
        }
      >
        <Canvas
          key={canvasRetryKey}
          dpr={[1, maxDpr]}
          camera={{
            fov: REST_FOV,
            near: 10,
            far: 20000,
            position: [0, 0, 2200],
          }}
          gl={{
            alpha: true,
            antialias: true,
            toneMapping: THREE.NoToneMapping,
            powerPreference: 'high-performance',
          }}
          onCreated={({ gl }) => {
            canvasCleanupRef.current?.();
            const canvas = gl.domElement;
            const handleContextLost = (event: Event) => {
              event.preventDefault();
              setWebglContextLost(true);
            };
            const handleContextRestored = () => {
              setWebglContextLost(false);
              setContextRestoredNonce((n) => n + 1);
            };
            canvas.addEventListener('webglcontextlost', handleContextLost);
            canvas.addEventListener('webglcontextrestored', handleContextRestored);
            canvasCleanupRef.current = () => {
              canvas.removeEventListener('webglcontextlost', handleContextLost);
              canvas.removeEventListener('webglcontextrestored', handleContextRestored);
            };
          }}
        >
          <BookScene
            {...props}
            controlsRef={controlsRef}
            onHoverCursorChange={setIsCornerCursor}
            prefersReducedMotion={prefersReducedMotion}
            contextRestoredNonce={contextRestoredNonce}
            debugFlip={debugFlip}
            onDebugFlipSnapshot={setDebugFlipSnapshot}
            debugSharpness={debugSharpness}
            onDebugSharpnessSnapshot={setDebugSharpnessSnapshot}
            domOverlayRef={domOverlayRef}
            domLeftCanvasRef={domLeftCanvasRef}
            domRightCanvasRef={domRightCanvasRef}
            domSpineCreaseRef={domSpineCreaseRef}
          />
        </Canvas>

        {/* Aligned DOM Resting Canvas Layer (visible only when book is flat & settled) */}
        <div
          ref={domOverlayRef}
          className="pointer-events-none absolute inset-0 overflow-hidden"
          style={{ visibility: 'hidden' }}
        >
          <canvas
            ref={domLeftCanvasRef}
            className="pointer-events-none absolute block"
          />
          <canvas
            ref={domRightCanvasRef}
            className="pointer-events-none absolute block"
          />
          <div
            ref={domSpineCreaseRef}
            className="pointer-events-none absolute"
          />
        </div>
      </div>

      {debugSharpness && debugSharpnessSnapshot && (
        <div
          id="voluma-debug-sharpness"
          className="pointer-events-none fixed right-3 top-3 z-50 rounded-lg border border-sky-400/50 bg-black/85 px-3 py-2 font-mono text-[11px] leading-snug text-sky-100 shadow-xl"
        >
          <div>
            dpr win=<b>{debugSharpnessSnapshot.windowDpr}</b> r3f=<b>{debugSharpnessSnapshot.rendererDpr}</b> zoom=<b>{debugSharpnessSnapshot.zoom}</b>
          </div>
          <div>
            drawBuf=<b>{debugSharpnessSnapshot.drawingBufferW}x{debugSharpnessSnapshot.drawingBufferH}</b> css={debugSharpnessSnapshot.canvasCssW}x{debugSharpnessSnapshot.canvasCssH}
          </div>
          <div>
            tex L=<b>{debugSharpnessSnapshot.leftTexW}x{debugSharpnessSnapshot.leftTexH}</b> R=<b>{debugSharpnessSnapshot.rightTexW}x{debugSharpnessSnapshot.rightTexH}</b>
          </div>
          <div>
            mesh css={debugSharpnessSnapshot.meshCssW}x{debugSharpnessSnapshot.meshCssH} dev=<b>{debugSharpnessSnapshot.meshDeviceW}x{debugSharpnessSnapshot.meshDeviceH}</b> ratio=<b>{debugSharpnessSnapshot.ratioX}/{debugSharpnessSnapshot.ratioY}</b>
          </div>
        </div>
      )}

      {debugFlip && debugFlipSnapshot && (
        <div
          id="voluma-debug-flip"
          className="pointer-events-none fixed left-3 top-3 z-50 rounded-lg border border-amber-400/50 bg-black/85 px-3 py-2 font-mono text-[11px] leading-snug text-amber-100 shadow-xl"
        >
          <div>
            dir=<b>{debugFlipSnapshot.direction}</b> t=<b>{debugFlipSnapshot.t}</b> prog=
            <b>{debugFlipSnapshot.progress.toFixed(2)}</b> restZ=<b>{debugFlipSnapshot.restWorldZ}</b>
          </div>
          <div>
            front X=[{debugFlipSnapshot.frontMinX}, {debugFlipSnapshot.frontMaxX}] Z=[
            {debugFlipSnapshot.frontMinZ}, {debugFlipSnapshot.frontMaxZ}]
          </div>
          <div>
            back  X=[{debugFlipSnapshot.backMinX}, {debugFlipSnapshot.backMaxX}] Z=[
            {debugFlipSnapshot.backMinZ}, {debugFlipSnapshot.backMaxZ}]
          </div>
          <div>
            pages: L={debugFlipSnapshot.staticLeftPage}({debugFlipSnapshot.staticLeftVisible ? 'V' : 'H'},o{debugFlipSnapshot.staticLeftOrder})
            {' '}R={debugFlipSnapshot.staticRightPage}({debugFlipSnapshot.staticRightVisible ? 'V' : 'H'},o{debugFlipSnapshot.staticRightOrder})
            {' '}SF={debugFlipSnapshot.sheetFrontPage}({debugFlipSnapshot.sheetFrontVisible ? 'V' : 'H'},o{debugFlipSnapshot.sheetFrontOrder})
            {' '}SB={debugFlipSnapshot.sheetBackPage}({debugFlipSnapshot.sheetBackVisible ? 'V' : 'H'},o{debugFlipSnapshot.sheetBackOrder})
          </div>
        </div>
      )}

      {webglContextLost && (
        <div
          role="status"
          aria-live="polite"
          className="absolute inset-0 z-20 flex items-center justify-center bg-black/55 backdrop-blur-sm"
        >
          <div className="mx-4 max-w-sm rounded-2xl border border-white/15 bg-neutral-900/95 px-6 py-5 text-center text-white shadow-2xl">
            <p className="text-sm font-semibold">3D Graphics Context Paused</p>
            <p className="mt-1 text-xs text-white/70">
              Your browser reclaimed GPU memory. Restoring the book view automatically, or reload the
              3D engine below.
            </p>
            <button
              type="button"
              onClick={() => {
                setWebglContextLost(false);
                setCanvasRetryKey((k) => k + 1);
              }}
              className="mt-4 inline-flex items-center justify-center rounded-lg bg-white px-3.5 py-1.5 text-xs font-medium text-neutral-900 transition hover:bg-neutral-200"
            >
              Reload 3D View
            </button>
          </div>
        </div>
      )}
    </div>
  );
});

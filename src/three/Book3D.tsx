import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { ContactShadows, OrbitControls } from '@react-three/drei';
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

const PAGE_W = 2.08;
const PAGE_H = 2.94;
const COVER_OVERHANG = 0.072;
const COVER_W = PAGE_W + COVER_OVERHANG;
const COVER_H = PAGE_H + COVER_OVERHANG * 2;
const BOARD_T = 0.044;
const SPINE_GAP = 0.012;
const SPINE_W = 0.28;
const STACK_MAX_T = 0.24;
const FLIP_DURATION_SEC = 0.8;
const RIFFLE_SHEET_DURATION_SEC = 0.42;
const MAX_RIFFLE_SHEETS = 5;
const TURN_ELEVATION = 0.014;
const HOVER_PEEL_AMOUNT = 0.13;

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

function spineAnchorY(leftH: number, rightH: number, isClosedCover: boolean): number {
  if (isClosedCover) return rightH;
  return Math.min(leftH, rightH) * 0.28 + 0.016;
}

function pageProfileY(distFromSpine: number, spineY: number, edgeY: number): number {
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
  spineY: number,
  edgeY: number,
  splayW: number
): void {
  const segX = 32;
  const foreSteps = 3;
  const halfZ = PAGE_H / 2;
  const dir = side === 'right' ? 1 : -1;
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;

  // Front (+Z) & Back (-Z) curved walls matching resting page arch
  for (const [wallIdx, z] of [
    [0, halfZ],
    [1, -halfZ],
  ] as const) {
    const base = wallIdx * (segX + 1) * 2;
    for (let i = 0; i <= segX; i++) {
      const dist = i / segX;
      const xTop = dir * dist * PAGE_W;
      const xBot = dir * (dist * PAGE_W + Math.pow(dist, 4) * splayW);
      const yTop = Math.max(0.002, pageProfileY(dist, spineY, edgeY) - 0.0005);
      const vTop = Math.max(0.3, yTop * 4.5);

      pos.setXYZ(base + i * 2, xBot, 0, z);
      uv.setXY(base + i * 2, dist, 0);
      pos.setXYZ(base + i * 2 + 1, xTop, yTop, z);
      uv.setXY(base + i * 2 + 1, dist, vTop);
    }
  }

  // Outer stepped fore-edge wall facing outward + slightly upward
  const foreStart = (segX + 1) * 4;
  const stepProfile: Array<[number, number]> = [
    [0.0, 1.0],
    [0.34, 0.72],
    [0.7, 0.36],
    [1.0, 0.0],
  ];
  const foreUvRepeat = Math.max(0.4, edgeY * 5.2);
  for (let k = 0; k <= foreSteps; k++) {
    const [sx, sy] = stepProfile[k]!;
    const x = dir * (PAGE_W + sx * splayW);
    const y = Math.max(0, sy * (edgeY - 0.0005));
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

function createFlippingGeometryPair(segX = 72, segZ = 28): {
  frontGeo: THREE.BufferGeometry;
  backGeo: THREE.BufferGeometry;
  baseU: Float32Array;
  baseZ: Float32Array;
} {
  const frontGeo = new THREE.PlaneGeometry(PAGE_W, PAGE_H, segX, segZ);
  frontGeo.rotateX(-Math.PI / 2);

  const backGeo = new THREE.PlaneGeometry(PAGE_W, PAGE_H, segX, segZ);
  backGeo.rotateX(-Math.PI / 2);

  const backUv = backGeo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < backUv.count; i++) {
    backUv.setX(i, 1 - backUv.getX(i));
  }
  backUv.needsUpdate = true;

  const pos = frontGeo.attributes.position as THREE.BufferAttribute;
  const baseU = new Float32Array(pos.count);
  const baseZ = new Float32Array(pos.count);
  const frontColors = new Float32Array(pos.count * 3);
  const backColors = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    const u = (pos.getX(i) + PAGE_W / 2) / PAGE_W;
    baseU[i] = u;
    baseZ[i] = pos.getZ(i);
    pos.setX(i, u * PAGE_W);
    (backGeo.attributes.position as THREE.BufferAttribute).setX(i, u * PAGE_W);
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
  const sheetHalfThickness = 0.0012;

  // Normalized travel p in [0, 1] starting from the grabbed side
  const p = isFromLeft ? 1 - t : t;
  const dirSign = isFromLeft ? -1 : 1;
  const startBaseY = isFromLeft ? stackTopLeftY : stackTopRightY;
  const endBaseY = isFromLeft ? stackTopRightY : stackTopLeftY;

  const zSign = isBottomCorner ? 1 : -1;
  // Gentle diagonal dog-ear lead during initial peel, leveling cleanly to straight sweep by mid-turn
  const pSweep = Math.min(1, p / 0.96);
  const alpha = 0.22 * Math.pow(Math.max(0, 1 - pSweep / 0.65), 1.5);
  const cosA = Math.cos(alpha);
  const sinA = Math.sin(alpha);
  const nx = dirSign * cosA;
  const nz = zSign * sinA;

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

    const startSurfaceY = pageProfileY(u, spineY, startBaseY);
    const localU = THREE.MathUtils.clamp(Math.abs(px) / PAGE_W, 0, 1);
    const destSurfaceY = pageProfileY(localU, spineY, endBaseY);

    let py: number;
    if (s <= 0 || p <= 0.0001) {
      py = startSurfaceY + TURN_ELEVATION + layerOffsetY;
    } else if (p >= 0.9999) {
      py = destSurfaceY + TURN_ELEVATION + layerOffsetY;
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
        TURN_ELEVATION +
        layerOffsetY;

      // Continuous floor across spine: left and right profiles meet seamlessly at spineY
      const floorEdgeY = px >= 0 ? stackTopRightY : stackTopLeftY;
      const floorY = pageProfileY(localU, spineY, floorEdgeY);
      py = Math.max(rawY, floorY + TURN_ELEVATION * 0.85 + layerOffsetY);
    }

    frontPos.setXYZ(i, px, py, pz);
  }

  frontPos.needsUpdate = true;
  frontGeo.computeVertexNormals();

  // Separate front & back faces along normals; backGeo keeps +frontNorm because Three.js BackSide flips gl_FrontFacing normals in the shader
  const frontNorm = frontGeo.attributes.normal as THREE.BufferAttribute;
  const backNorm = backGeo.attributes.normal as THREE.BufferAttribute;
  const frontColorAttr = frontGeo.attributes.color as THREE.BufferAttribute | undefined;
  const backColorAttr = backGeo.attributes.color as THREE.BufferAttribute | undefined;
  const curlArch = Math.sin(Math.PI * pSweep);
  const creaseSpan = Math.max(0.14, curlArcLen + 0.24);

  for (let i = 0; i < frontPos.count; i++) {
    const px = frontPos.getX(i);
    const py = frontPos.getY(i);
    const pz = frontPos.getZ(i);
    const nrmX = frontNorm.getX(i);
    const nrmY = frontNorm.getY(i);
    const nrmZ = frontNorm.getZ(i);

    frontPos.setXYZ(
      i,
      px + nrmX * sheetHalfThickness,
      py + nrmY * sheetHalfThickness,
      pz + nrmZ * sheetHalfThickness
    );
    backPos.setXYZ(
      i,
      px - nrmX * sheetHalfThickness,
      py - nrmY * sheetHalfThickness,
      pz - nrmZ * sheetHalfThickness
    );
    backNorm.setXYZ(i, nrmX, nrmY, nrmZ);

    if (frontColorAttr && backColorAttr) {
      let frontShade = 1;
      let backShade = 1;
      if (p > 0.0001 && p < 0.9999) {
        const u = baseU[i] ?? 0;
        const z0 = baseZ[i] ?? 0;
        const s = u * PAGE_W * cosA + z0 * nz - foldDist;
        if (s > 0) {
          const creaseProx = 1 - THREE.MathUtils.smoothstep(s, 0, creaseSpan);
          const wingProx =
            1 - THREE.MathUtils.smoothstep(s, creaseSpan, creaseSpan + maxDrapeLen * 0.75);
          // Underside curl gradient: deep ambient fold inside the rolling lip, lightening across the wing
          backShade = 1 - curlArch * (0.08 * wingProx + 0.22 * creaseProx);
          frontShade = 1 - curlArch * 0.06 * creaseProx * (1 - drapeWeight * 0.5);
        }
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
    flipFrontIdx: toSides.rightIdx,
    flipBackIdx: displayMode === 'single' ? -1 : fromSides.leftIdx,
  };
}

interface BookSceneProps extends Book3DProps {
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
  onHoverCursorChange?: (pointerCursor: boolean) => void;
  prefersReducedMotion?: boolean;
  contextRestoredNonce?: number;
}

const DESK_CAM_POS = [0, 8.2, 0.06] as const;
const ANGLED_CAM_POS = [0, 6.4, 3.8] as const;

function getCameraVectors(
  cameraView: 'desk' | 'angled',
  isClosedCover: boolean,
  distanceScale: number,
  isSinglePage = false,
  aspectScaleX = 1
): { pos: THREE.Vector3; target: THREE.Vector3 } {
  const targetX = isClosedCover || isSinglePage ? 1.02 * aspectScaleX : 0;
  if (cameraView === 'desk') {
    return {
      pos: new THREE.Vector3(
        targetX,
        DESK_CAM_POS[1] * distanceScale,
        DESK_CAM_POS[2] * distanceScale
      ),
      target: new THREE.Vector3(targetX, 0.04, 0),
    };
  }
  return {
    pos: new THREE.Vector3(
      targetX,
      ANGLED_CAM_POS[1] * distanceScale,
      ANGLED_CAM_POS[2] * distanceScale
    ),
    target: new THREE.Vector3(targetX, 0.05, 0),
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
  zoomLevel = 1,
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
}: BookSceneProps) {
  const { camera, size, gl } = useThree();
  const baseAspect = PAGE_W / PAGE_H;
  const clampedPageAspect = THREE.MathUtils.clamp(pageAspectRatio ?? baseAspect, 0.48, 1.75);
  const aspectScaleX = clampedPageAspect / baseAspect;
  const isSinglePage = displayMode === 'single';
  const isRtl = direction === 'rtl';
  const isPaperDesk = theme === 'paper' && cameraView === 'desk' && !isClosedCover;
  const isSoftcover = coverStyle === 'softcover' && !isPaperDesk;
  const activeBoardT = isSoftcover ? 0.015 : BOARD_T;
  const activeCoverW = isSoftcover ? PAGE_W + 0.008 : COVER_W;
  const activeCoverH = isSoftcover ? PAGE_H + 0.014 : COVER_H;
  const effectiveZoom = THREE.MathUtils.clamp(zoomLevel, 0.75, 2.5);

  const rootGroupRef = useRef<THREE.Group>(null);
  const frontBoardGroupRef = useRef<THREE.Group>(null);
  const leftPageMeshRef = useRef<THREE.Mesh>(null);
  const leftStackMeshRef = useRef<THREE.Mesh>(null);
  const turningGroupRef = useRef<THREE.Group>(null);
  const staticLeftMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const staticRightMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const flipFrontMatRefs = useRef<Array<THREE.MeshStandardMaterial | null>>([]);
  const flipBackMatRefs = useRef<Array<THREE.MeshStandardMaterial | null>>([]);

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
      }, 240);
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
      pageAspectRatio: clampedPageAspect,
    }),
    [deviceDpr, activeZoomScale, clampedPageAspect]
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

  useEffect(() => {
    return () => {
      if (clickTimerRef.current !== null) {
        window.clearTimeout(clickTimerRef.current);
      }
    };
  }, []);

  const maxAnisotropy = useMemo(() => gl.capabilities.getMaxAnisotropy(), [gl]);
  const maxTextureSize = useMemo(() => gl.capabilities.maxTextureSize || 4096, [gl]);
  const [, setTextureTick] = useState(0);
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
  const paperMaps = useMemo(() => createPaperSurfaceMaps(maxAnisotropy), [maxAnisotropy]);
  const linenBumpMap = useMemo(() => createLinenBumpMap(maxAnisotropy), [maxAnisotropy]);
  const headbandTexture = useMemo(
    () => createHeadbandTexture(coverBaseColor, maxAnisotropy),
    [coverBaseColor, maxAnisotropy]
  );

  useEffect(() => {
    return () => edgeTexture.dispose();
  }, [edgeTexture]);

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
  const flipGeoPairs = useMemo(
    () => [
      createFlippingGeometryPair(72, 28),
      ...Array.from({ length: MAX_RIFFLE_SHEETS - 1 }, () =>
        createFlippingGeometryPair(48, 20)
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
      flipGeoPairs.forEach((pair) => {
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
    flipGeoPairs,
  ]);

  const { baseCameraDist, targetCameraDist } = useMemo(() => {
    const aspect = size.width / Math.max(1, size.height);
    const fovDeg = (camera as THREE.PerspectiveCamera).fov || 26;
    const vTan = Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5));
    const hTan = vTan * Math.max(0.35, aspect);
    const halfBookW = (isClosedCover || isSinglePage ? 1.12 : 2.18) * aspectScaleX;
    const halfBookH = 1.54;
    let baseDist: number;
    if (isFullView && !isClosedCover) {
      const fullW = (halfBookW * 1.02) / hTan;
      const fullH = (halfBookH * 1.05) / vTan;
      baseDist = Math.max(4.5, fullW, fullH);
    } else {
      const widthMargin = cameraView === 'desk' ? 1.04 : 1.08;
      const heightMargin = cameraView === 'desk' ? 1.05 : 1.1;
      const neededW = (halfBookW * widthMargin) / hTan;
      const neededH = (halfBookH * heightMargin) / vTan;
      baseDist = Math.max(4.5, neededW, neededH);
    }
    const clampedBase = Math.max(2.3, baseDist);
    return {
      baseCameraDist: clampedBase,
      targetCameraDist: Math.max(2.3, clampedBase / effectiveZoom),
    };
  }, [
    camera,
    size.width,
    size.height,
    isClosedCover,
    isSinglePage,
    aspectScaleX,
    isFullView,
    cameraView,
    effectiveZoom,
  ]);

  const desiredCamPosRef = useRef(
    new THREE.Vector3(DESK_CAM_POS[0], DESK_CAM_POS[1], DESK_CAM_POS[2])
  );
  const desiredTargetRef = useRef(new THREE.Vector3(0, 0.04, 0));
  const isCameraLerpingRef = useRef(false);
  const prevImmediateCamKeyRef = useRef('');
  const prevZoomNonceRef = useRef(zoomNonce);
  const lastReportedZoomPctRef = useRef(Math.round(effectiveZoom * 100));
  const onLiveZoomChangeRef = useRef(onLiveZoomChange);
  onLiveZoomChangeRef.current = onLiveZoomChange;

  useEffect(() => {
    magnifiedSideRef.current = null;
    setIsMagnified(false);
    onMagnifyChange?.(false);
    if (isViewLockedRef.current) return;
    const cam = camera as THREE.PerspectiveCamera;
    const baseDist =
      cameraView === 'desk'
        ? Math.hypot(DESK_CAM_POS[1], DESK_CAM_POS[2])
        : Math.hypot(ANGLED_CAM_POS[1], ANGLED_CAM_POS[2]);
    const distanceScale = targetCameraDist / baseDist;
    const { pos: nextPos, target: nextTarget } = getCameraVectors(
      cameraView,
      isClosedCover,
      distanceScale,
      isSinglePage,
      aspectScaleX
    );

    const resizeOrResetKey = `${size.width}x${size.height}:${resetCameraNonce}:${book.id}:${aspectScaleX.toFixed(3)}`;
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
      }
    } else {
      isCameraLerpingRef.current = true;
    }
  }, [
    camera,
    targetCameraDist,
    size.width,
    size.height,
    resetCameraNonce,
    zoomNonce,
    isClosedCover,
    isSinglePage,
    aspectScaleX,
    cameraView,
    book.id,
    controlsRef,
    onMagnifyChange,
  ]);

  useEffect(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    const handleStart = () => {
      isCameraLerpingRef.current = false;
    };
    controls.addEventListener('start', handleStart);
    return () => {
      controls.removeEventListener('start', handleStart);
    };
  }, [controlsRef]);

  const clampCameraTarget = useMemo(
    () => () => {
      const controls = controlsRef.current;
      if (!controls) return;
      const prevX = controls.target.x;
      const prevY = controls.target.y;
      const prevZ = controls.target.z;
      const maxPanX = 2.35 * aspectScaleX;
      const clampedX = THREE.MathUtils.clamp(prevX, -maxPanX, maxPanX);
      const clampedY = THREE.MathUtils.clamp(prevY, -1.55, 1.55);
      const clampedZ = THREE.MathUtils.clamp(prevZ, -2.05, 2.05);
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
    [camera, controlsRef, aspectScaleX]
  );

  const reportLiveZoom = () => {
    const controls = controlsRef.current;
    const dist = controls ? camera.position.distanceTo(controls.target) : targetCameraDist;
    const liveFactor = THREE.MathUtils.clamp(baseCameraDist / Math.max(0.1, dist), 1, 2.2);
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

  const [isSpacePanning, setIsSpacePanning] = useState(false);

  useEffect(() => {
    const isTypingTarget = (target: EventTarget | null) =>
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.code === 'Space' && !isTypingTarget(event.target)) {
        event.preventDefault();
        setIsSpacePanning(true);
      }
    };
    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') {
        setIsSpacePanning(false);
      }
    };
    const handleBlur = () => setIsSpacePanning(false);

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, []);

  const orbitMouseButtons = useMemo(
    () => ({
      LEFT: isSpacePanning ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.PAN,
      RIGHT: THREE.MOUSE.PAN,
    }),
    [isSpacePanning]
  );

  const orbitTouches = useMemo(
    () => ({
      ONE: THREE.TOUCH.ROTATE,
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
      const step = Math.max(0.16, dist * 0.085);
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
    const maxT = isPaperDesk ? 0.102 : isSoftcover ? 0.16 : STACK_MAX_T;
    const minT = isPaperDesk ? 0.022 : isSoftcover ? 0.018 : 0.036;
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
    if (sheetCount <= 1) {
      const linearT = THREE.MathUtils.clamp(elapsed / safeDur, 0, 1);
      const t = easeInOutCubic(linearT);
      const localProgress =
        direction === 'forward'
          ? THREE.MathUtils.lerp(initialProgressOffset, 1, t)
          : THREE.MathUtils.lerp(initialProgressOffset > 0 ? initialProgressOffset : 1, 0, t);
      const pair = flipGeoPairs[0]!;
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
      const pair = flipGeoPairs[k];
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
    flipGeoPairs,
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
        const rawT = THREE.MathUtils.clamp(-deltaX / bookScreenW, 0.04, 0.94);
        peelRef.current.targetProgress = rawT;
      } else {
        const rawTLeft = THREE.MathUtils.clamp(deltaX / bookScreenW, 0.04, 0.94);
        peelRef.current.targetProgress = 1 - rawTLeft;
      }
    };

    const handleWindowPointerUp = () => {
      const drag = dragRef.current;
      if (!drag.active) return;
      drag.active = false;

      if (controlsRef.current && !isViewLockedRef.current) {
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
  }, [controlsRef, size.width, onFlipNext, onFlipPrev]);

  const isTurningVisible = renderFlipState.active || renderPeelState.active;

  // Compute exact 3-layer spread indices + riffle leaf textures
  const activeSpread = renderFlipState.settledSpread;
  const baseSides = getSpreadSides(activeSpread, displayMode, direction);
  let staticLeftIdx = baseSides.leftIdx;
  let staticRightIdx = baseSides.rightIdx;
  let flipFrontIdx = baseSides.rightIdx;
  let flipBackIdx = baseSides.leftIdx;

  if (renderFlipState.active) {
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

  const riffleSheetTextures = useMemo(() => {
    const count = renderFlipState.active ? renderFlipState.sheetCount : 1;
    if (!renderFlipState.active && !renderPeelState.active) {
      return [{ front: staticRightTex, back: staticLeftTex }];
    }
    const startRightTex = texturePool.getPageTexture(
      pages,
      flipFrontIdx,
      'right',
      theme,
      fontScale,
      getTextureOptionsForPage(flipFrontIdx, 'right')
    );
    const destLeftTex = texturePool.getPageTexture(
      pages,
      flipBackIdx,
      'left',
      theme,
      fontScale,
      getTextureOptionsForPage(flipBackIdx, 'left')
    );
    if (count <= 1) {
      return [{ front: startRightTex, back: destLeftTex }];
    }
    return Array.from({ length: count }, (_, idx) => {
      if (renderFlipState.direction === 'forward') {
        return {
          front: idx === 0 ? startRightTex : blankRightTex,
          back: idx === count - 1 ? destLeftTex : blankLeftTex,
        };
      }
      return {
        front: idx === count - 1 ? startRightTex : blankRightTex,
        back: idx === 0 ? destLeftTex : blankLeftTex,
      };
    });
  }, [
    renderFlipState.active,
    renderFlipState.sheetCount,
    renderFlipState.direction,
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

    if (prefersReducedMotion && entranceRef.current < 1) {
      entranceRef.current = 1;
    } else if (entranceRef.current < 1) {
      entranceRef.current = Math.min(1, entranceRef.current + delta / 0.65);
    }
    const e = easeOutCubic(entranceRef.current);
    if (rootGroupRef.current) {
      const scale = THREE.MathUtils.lerp(0.55, 1.0, e);
      rootGroupRef.current.scale.set(scale * aspectScaleX, scale, scale);
      rootGroupRef.current.position.y = THREE.MathUtils.lerp(-0.22, 0.06, e);
      rootGroupRef.current.rotation.z = THREE.MathUtils.lerp(-0.06, 0, e);
    }

    if (isCameraLerpingRef.current && !isViewLockedRef.current) {
      const cam = camera as THREE.PerspectiveCamera;
      const lerpAlpha = 1 - Math.exp(-delta * 6.5);
      cam.position.lerp(desiredCamPosRef.current, lerpAlpha);
      if (controlsRef.current) {
        controlsRef.current.target.lerp(desiredTargetRef.current, lerpAlpha);
        controlsRef.current.update();
      }
      if (cam.position.distanceTo(desiredCamPosRef.current) < 0.01) {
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

    const leftVisible = !isClosedCover && coverAngleRef.current < Math.PI * 0.52;
    if (leftPageMeshRef.current) {
      leftPageMeshRef.current.visible = leftVisible;
    }
    if (leftStackMeshRef.current) {
      leftStackMeshRef.current.visible =
        leftVisible &&
        (renderFlipState.active ? renderFlipState.fromSpread > 0 : activeSpread > 0);
    }

    const flip = flipRef.current;
    if (flip.active) {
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
            flipFrontMatRefs.current[0].map = texturePool.getPageTexture(
              pages,
              qIndices.flipFrontIdx,
              'right',
              theme,
              fontScale,
              getTextureOptionsForPage(qIndices.flipFrontIdx, 'right')
            );
            flipFrontMatRefs.current[0].needsUpdate = true;
          }
          if (flipBackMatRefs.current[0]) {
            flipBackMatRefs.current[0].map = texturePool.getPageTexture(
              pages,
              qIndices.flipBackIdx,
              'left',
              theme,
              fontScale,
              getTextureOptionsForPage(qIndices.flipBackIdx, 'left')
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
      const pair = flipGeoPairs[0]!;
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
      const pair = flipGeoPairs[0]!;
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

    const scaledPageW = PAGE_W * aspectScaleX;
    const uFromSpine =
      side === 'right'
        ? THREE.MathUtils.clamp(e.point.x / scaledPageW, 0, 1)
        : THREE.MathUtils.clamp(-e.point.x / scaledPageW, 0, 1);

    const canTurn = getTurnDeltaForSide(side) !== 0;

    const cornerOrigin: CornerOrigin =
      side === 'right'
        ? e.point.z >= 0
          ? 'bottom-right'
          : 'top-right'
        : e.point.z >= 0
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

    const scaledPageW = PAGE_W * aspectScaleX;
    const uFromSpine =
      side === 'right'
        ? THREE.MathUtils.clamp(e.point.x / scaledPageW, 0, 1)
        : THREE.MathUtils.clamp(-e.point.x / scaledPageW, 0, 1);

    const delta = getTurnDeltaForSide(side);

    // Grabbing outer 32% margin/corner with primary button (without Pan modifiers) initiates corner-peel drag
    const isPlainPrimaryPointer =
      e.button === 0 && !isSpacePanning && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey;
    if (delta !== 0 && uFromSpine >= 0.68 && isPlainPrimaryPointer && !magnifiedSideRef.current) {
      e.stopPropagation();
      const cornerOrigin: CornerOrigin =
        side === 'right'
          ? e.point.z >= 0
            ? 'bottom-right'
            : 'top-right'
          : e.point.z >= 0
            ? 'bottom-left'
            : 'top-left';

      const cur = settledSpreadRef.current;
      const fromSpread = cur;
      const toSpread = cur + delta;

      activateHoverPeel(side, cornerOrigin);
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
    }
  };

  const handlePointerDownCover = (e: ThreeEvent<PointerEvent>) => {
    pointerDownPos.current = { x: e.clientX, y: e.clientY };
  };

  const isClickGesture = (e: ThreeEvent<PointerEvent>): boolean => {
    if (
      suppressNextClickRef.current ||
      !pointerDownPos.current ||
      isSpacePanning ||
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
    preferredCornerRef.current = e.point.z >= 0 ? 'bottom-left' : 'top-left';
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
    const triggerTurn = () => (isRtl ? onFlipNext() : onFlipPrev());
    const uFromSpine = THREE.MathUtils.clamp(-e.point.x / (PAGE_W * aspectScaleX), 0, 1);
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
    preferredCornerRef.current = e.point.z >= 0 ? 'bottom-right' : 'top-right';
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
    const uFromLeft = e.uv
      ? e.uv.x
      : THREE.MathUtils.clamp(e.point.x / (PAGE_W * aspectScaleX), 0, 1);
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
      const baseDist =
        cameraView === 'desk'
          ? Math.hypot(DESK_CAM_POS[1], DESK_CAM_POS[2])
          : Math.hypot(ANGLED_CAM_POS[1], ANGLED_CAM_POS[2]);
      const distanceScale = targetCameraDist / baseDist;
      const { pos, target } = getCameraVectors(
        cameraView,
        false,
        distanceScale,
        isSinglePage,
        aspectScaleX
      );
      desiredCamPosRef.current.copy(pos);
      desiredTargetRef.current.copy(target);
      isCameraLerpingRef.current = true;
      return;
    }

    magnifiedSideRef.current = side;
    setIsMagnified(true);
    onMagnifyChange?.(true);
    const focusX = (side === 'left' ? -1.04 : 1.04) * aspectScaleX;
    desiredCamPosRef.current.set(focusX, 3.65, 1.15);
    desiredTargetRef.current.set(focusX, 0.06, 0.02);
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
      leftStackH
    );
    updateSculptedRestingPageGeometry(
      rightRestingPair.geo,
      rightRestingPair.baseU,
      'right',
      activeSpineY,
      rightStackH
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

  return (
    <>
      <hemisphereLight args={[lightConfig.sky, lightConfig.ground, lightConfig.hemiInt]} />
      <directionalLight
        position={[1.2, 9.6, 1.8]}
        intensity={lightConfig.keyInt}
        color={lightConfig.keyColor}
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-left={-3.4}
        shadow-camera-right={3.4}
        shadow-camera-top={3.2}
        shadow-camera-bottom={-3.2}
        shadow-camera-near={1}
        shadow-camera-far={18}
        shadow-bias={-0.00015}
        shadow-normalBias={0.012}
      />
      <directionalLight
        position={[-2.2, 7.4, -1.2]}
        intensity={lightConfig.fillInt}
        color={lightConfig.spotColor}
      />

      <group ref={rootGroupRef} position={[0, 0.06, 0]}>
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

          {!isClosedCover && !isSinglePage && (
            <mesh
              ref={leftStackMeshRef}
              geometry={leftBlockGeo}
              castShadow
              receiveShadow
              material={stackBlockMaterials[0]}
            />
          )}

          {!isClosedCover && !isSinglePage && (
            <mesh
              ref={leftPageMeshRef}
              geometry={leftRestingPair.geo}
              position={[0, 0, 0]}
              receiveShadow
              onPointerMove={(e) => handlePagePointerMove('left', e)}
              onPointerLeave={clearHoverPeel}
              onPointerDown={(e) => handlePagePointerDown('left', e)}
              onClick={handleLeftPageClick}
              onDoubleClick={(e) => handlePageDoubleClick('left', e)}
            >
              <meshStandardMaterial
                ref={staticLeftMatRef}
                map={staticLeftTex}
                bumpMap={isPaperDesk ? undefined : paperMaps.bumpMap}
                bumpScale={isPaperDesk ? 0 : 0.0014}
                roughness={0.93}
                metalness={0.0}
                envMapIntensity={0.14}
                vertexColors
                toneMapped={false}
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
          <mesh position={[0, -activeBoardT * 0.94, 0]} castShadow receiveShadow>
            <boxGeometry args={[isSinglePage ? SPINE_W * 0.4 : SPINE_W, activeBoardT * 0.45, activeCoverH]} />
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

        {/* Flush Center Spine Seam Strip */}
        {!isClosedCover && (
          <mesh position={[0, isPaperDesk ? activeSpineY + 0.0005 : activeSpineY / 2, 0]}>
            <boxGeometry
              args={[
                0.005,
                isPaperDesk ? 0.0012 : Math.max(0.002, activeSpineY - 0.001),
                PAGE_H - 0.012,
              ]}
            />
            <meshBasicMaterial
              color={theme === 'night' ? '#0C0B0A' : theme === 'sepia' ? '#8F7350' : '#A8ADB5'}
              transparent
              opacity={theme === 'night' ? 0.78 : 0.52}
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
        {!isClosedCover && (
          <mesh
            geometry={rightRestingPair.geo}
            position={[0, 0, 0]}
            receiveShadow
            onPointerMove={(e) => handlePagePointerMove('right', e)}
            onPointerLeave={clearHoverPeel}
            onPointerDown={(e) => handlePagePointerDown('right', e)}
            onClick={handleRightPageClick}
            onDoubleClick={(e) => handlePageDoubleClick('right', e)}
          >
            <meshStandardMaterial
              ref={staticRightMatRef}
              map={staticRightTex}
              bumpMap={isPaperDesk ? undefined : paperMaps.bumpMap}
              bumpScale={isPaperDesk ? 0 : 0.0014}
              roughness={0.93}
              metalness={0.0}
              envMapIntensity={0.14}
              vertexColors
              toneMapped={false}
            />
          </mesh>
        )}

        {/* Layer 3: Active Diagonal Corner-Peel / Hover Curl / Multi-Leaf Turning Sheets */}
        {isTurningVisible && !isClosedCover && (
          <group ref={turningGroupRef} position={[0, 0, 0]}>
            {riffleSheetTextures.map((texPair, idx) => {
              const pair = flipGeoPairs[idx];
              if (!pair) return null;
              return (
                <group key={idx}>
                  <mesh geometry={pair.frontGeo} castShadow={renderFlipState.active}>
                    <meshStandardMaterial
                      ref={(el) => {
                        flipFrontMatRefs.current[idx] = el;
                      }}
                      map={texPair.front}
                      bumpMap={isPaperDesk ? undefined : paperMaps.bumpMap}
                      bumpScale={isPaperDesk ? 0 : 0.0014}
                      roughness={0.93}
                      metalness={0.0}
                      envMapIntensity={0.14}
                      vertexColors
                      toneMapped={false}
                      side={THREE.FrontSide}
                    />
                  </mesh>
                  <mesh geometry={pair.backGeo} castShadow={renderFlipState.active}>
                    <meshStandardMaterial
                      ref={(el) => {
                        flipBackMatRefs.current[idx] = el;
                      }}
                      map={texPair.back}
                      bumpMap={isPaperDesk ? undefined : paperMaps.bumpMap}
                      bumpScale={isPaperDesk ? 0 : 0.0014}
                      roughness={0.93}
                      metalness={0.0}
                      envMapIntensity={0.14}
                      vertexColors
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

      <ContactShadows
        key={`${isClosedCover ? 'closed' : 'open'}:${isPaperDesk ? 'desk' : 'book'}:${isSinglePage ? 'single' : 'double'}`}
        frames={1}
        resolution={512}
        position={[0, -activeBoardT - 0.002, 0]}
        opacity={theme === 'night' ? 0.65 : theme === 'sepia' ? 0.48 : 0.42}
        scale={isPaperDesk ? 6.4 : 10}
        blur={isPaperDesk ? 1.25 : 1.8}
        far={1.8}
      />

      <OrbitControls
        ref={controlsRef}
        enabled={!isViewLocked}
        enableRotate={!isViewLocked}
        enableZoom={!isViewLocked}
        enablePan={!isViewLocked}
        mouseButtons={orbitMouseButtons}
        touches={orbitTouches}
        screenSpacePanning
        panSpeed={1.05}
        enableDamping
        dampingFactor={0.07}
        minDistance={Math.max(1.0, baseCameraDist / 2.2)}
        maxDistance={baseCameraDist}
        minPolarAngle={0.06}
        maxPolarAngle={isClosedCover ? Math.PI * 0.88 : Math.PI * 0.36}
        minAzimuthAngle={isClosedCover ? -Infinity : -Math.PI * 0.4}
        maxAzimuthAngle={isClosedCover ? Infinity : Math.PI * 0.4}
        onChange={handleOrbitControlsChange}
      />
    </>
  );
}

export const Book3D = memo(function Book3D(props: Book3DProps) {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const [isCornerCursor, setIsCornerCursor] = useState(false);
  const [webglContextLost, setWebglContextLost] = useState(false);
  const [contextRestoredNonce, setContextRestoredNonce] = useState(0);
  const [canvasRetryKey, setCanvasRetryKey] = useState(0);
  const canvasCleanupRef = useRef<(() => void) | null>(null);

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

  const cursorClass = isCornerCursor
    ? 'cursor-pointer'
    : props.isViewLocked
      ? 'cursor-default'
      : 'cursor-grab active:cursor-grabbing';

  return (
    <div
      className={`relative h-full w-full touch-none select-none ${cursorClass}`}
      style={{ touchAction: 'none' }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <Canvas
        key={canvasRetryKey}
        shadows
        dpr={[1, maxDpr]}
        camera={{
          fov: 26,
          near: 0.1,
          far: 55,
          position:
            props.cameraView === 'angled'
              ? [ANGLED_CAM_POS[0], ANGLED_CAM_POS[1], ANGLED_CAM_POS[2]]
              : [DESK_CAM_POS[0], DESK_CAM_POS[1], DESK_CAM_POS[2]],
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
        />
      </Canvas>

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

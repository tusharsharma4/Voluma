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
  createPageBlockEdgeMaps,
  createPaperSurfaceMaps,
  PageTexturePool,
  quantizeZoomScale,
  THEME_PALETTES,
  type PageTextureOptions,
} from './pageTexture';

const REST_FOV = 22;
const ANGLED_BASE_MAGNIFICATION = 1.23;
const FULL_VIEW_TRANSITION_SECONDS = 0.3;
const FULL_VIEW_VERTICAL_OFFSET = 16;
const FULL_VIEW_BOTTOM_CLEARANCE = 64;
const PAGE_W = 2.08;
const PAGE_H = 2.94;
const COVER_OVERHANG = 0.056;
const COVER_W = PAGE_W + COVER_OVERHANG;
const COVER_H = PAGE_H + COVER_OVERHANG * 2;
const BOARD_T = 0.036;
const SPINE_GAP = 0.012;
const FLIP_DURATION_SEC = 1.00;
const FLIP_STAGGER_SEC = 0.10;
const RIFFLE_SHEET_DURATION_SEC = 0.42;
const MAX_RIFFLE_SHEETS = 5;
const HOVER_PEEL_AMOUNT = 0.145;
const TURNING_PAGE_CLEARANCE = 0.0015;

export const DEFAULT_ZOOM = 1;
export const MIN_ZOOM = DEFAULT_ZOOM;
export const MAX_ZOOM = 2.2;
const PAGE_DOUBLE_TAP_MS = 500;
const PAGE_DOUBLE_TAP_RADIUS = 24;
const PAGE_MAGNIFICATION = 1.85;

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
  onTurnSound?: (availableSeconds?: number) => void;
  onOpenFromCover: () => void;
  onCloseToCover?: () => void;
  onMagnifyChange?: (magnified: boolean) => void;
  onLiveZoomChange?: (zoomFactor: number) => void;
  onNavigateToPage?: (pageNumber: number) => void;
  onHoverLinkChange?: (link: PdfLinkAnnotation | null) => void;
}

interface FlipSheet {
  toSpread: number;
  start: number;
  duration: number;
  initialProgress: number;
  cornerOrigin: CornerOrigin;
}

interface FlipState {
  active: boolean;
  direction: 'forward' | 'backward';
  progress: number;
  elapsed: number;
  sheets: readonly FlipSheet[];
  fromSpread: number;
  toSpread: number;
  isJump: boolean;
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
  startProgress: number;
  travelCss: number;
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

function samplePaperTexture(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <map_fragment>',
    `
      #ifdef USE_MAP
        ivec2 pageSize = textureSize(map, 0);
        vec2 pagePixel = vMapUv * vec2(pageSize);
        float footprint = max(length(dFdx(pagePixel)), length(dFdy(pagePixel)));
        float mipWeight = smoothstep(1.5, 2.25, footprint);
        vec4 filtered = texture2D(map, vMapUv);
        if (mipWeight < 1.0) {
          // Reconstruct the full-resolution ink with perceptual interpolation,
          // keeping normal mip filtering where a turned page is foreshortened.
          ivec2 base = ivec2(floor(pagePixel - 0.5));
          ivec2 edge = pageSize - 1;
          vec2 fraction = fract(pagePixel - 0.5);
          vec4 a = sRGBTransferOETF(texelFetch(map, clamp(base, ivec2(0), edge), 0));
          vec4 b = sRGBTransferOETF(texelFetch(map, clamp(base + ivec2(1, 0), ivec2(0), edge), 0));
          vec4 c = sRGBTransferOETF(texelFetch(map, clamp(base + ivec2(0, 1), ivec2(0), edge), 0));
          vec4 d = sRGBTransferOETF(texelFetch(map, clamp(base + ivec2(1), ivec2(0), edge), 0));
          vec4 canvasSample = mix(mix(a, b, fraction.x), mix(c, d, fraction.x), fraction.y);
          filtered = mix(sRGBTransferEOTF(canvasSample), filtered, mipWeight);
        }
        diffuseColor *= filtered;
      #endif
    `
  );
}

function createSoftDeskShadowTexture(contact: boolean): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, w, h);
    // Bring the contact shadow to the book's outline, with a wider falloff underneath.
    const layers = contact
      ? [[44, 43, 18, 0.16], [46, 46, 7, 0.26], [48, 47, 2.5, 0.36]]
      : [[44, 43, 27, 0.17], [46, 46, 11, 0.24], [48, 47, 4, 0.28]];
    for (const [padX, padY, blur, alpha] of layers) {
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
  const blend = 1 - Math.exp(-distFromSpine * 6.4);
  const archBump =
    (1 - Math.exp(-distFromSpine * 10.5)) * (1 - Math.pow(distFromSpine, 1.35)) * 0.018;
  const gutterDip = 0.009 * Math.exp(-distFromSpine * 32);
  return THREE.MathUtils.lerp(spineY, edgeY, blend) + archBump - gutterDip;
}

function createBeveledBoardGeometry(
  width: number,
  height: number,
  thickness: number,
  wideBevel: boolean
): THREE.ExtrudeGeometry {
  const bevelThickness = Math.min(0.009, thickness * 0.24);
  const bevelSize = wideBevel ? 0.021 : bevelThickness;
  const halfWidth = width / 2 - bevelSize;
  const halfHeight = height / 2 - bevelSize;
  const outline = new THREE.Shape();
  outline.moveTo(-halfWidth, -halfHeight);
  outline.lineTo(halfWidth, -halfHeight);
  outline.lineTo(halfWidth, halfHeight);
  outline.lineTo(-halfWidth, halfHeight);
  outline.closePath();
  const depth = thickness - bevelThickness * 2;
  const geometry = new THREE.ExtrudeGeometry(outline, {
    depth,
    bevelSize,
    bevelThickness,
    bevelSegments: 2,
  });
  geometry.translate(0, 0, -depth / 2);
  geometry.rotateX(-Math.PI / 2);
  return geometry;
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

function getPaperRoll(progress: number, corner: CornerOrigin) {
  const fromLeft = corner.endsWith('left');
  const cornerSign = corner.startsWith('bottom') ? 1 : -1;
  const turn = THREE.MathUtils.clamp(fromLeft ? 1 - progress : progress, 0, 1);
  // Keep the curved leaf aloft across the middle of the turn, then let the free edge settle.
  const carry =
    THREE.MathUtils.smoothstep(turn, 0.32, 0.71) *
    (1 - THREE.MathUtils.smoothstep(turn, 0.87, 1));
  const travel = turn - 0.21 * carry;
  const hinge = Math.PI * THREE.MathUtils.smoothstep(travel, 0.3, 1);
  return {
    fromLeft,
    travel,
    hinge,
    bendStart: 1.06 * (1 - THREE.MathUtils.smoothstep(travel, 0, 0.83)),
    bendWidth: THREE.MathUtils.lerp(0.24, 0.40, THREE.MathUtils.smoothstep(travel, 0.12, 0.68)) +
      0.29 * THREE.MathUtils.smoothstep(travel, 0.48, 0.73),
    bendAngle: Math.min(Math.PI - hinge, 2.35 * THREE.MathUtils.smoothstep(travel, 0, 0.19)),
    cornerLead: cornerSign * 0.19 * (1 - THREE.MathUtils.smoothstep(travel, 0.16, 0.49)),
  };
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

  const roll = getPaperRoll(progress, cornerOrigin);
  const liftEnv = Math.sin(Math.PI * roll.travel);
  const isSourceSide = (side === 'left') === roll.fromLeft;
  const shadowSpan = 0.20 + 0.33 * liftEnv;
  const hingeSlope = Math.cos(roll.hinge);

  for (let i = 0; i < colorAttr.count; i++) {
    const u = baseU[i] ?? 0;
    const distFromSpine = side === 'right' ? u : 1 - u;
    const z0 = baseZ[i] ?? 0;
    const bendStart = Math.max(0, roll.bendStart - roll.cornerLead * z0 / (PAGE_H / 2));
    const foldFrac = (bendStart + roll.bendWidth * 0.28) * Math.max(0, hingeSlope);

    let shade = 1;
    if (isSourceSide) {
      // Shadow falls just behind the advancing crease onto the exposed underlying page
      const distFromFold = distFromSpine - foldFrac;
      if (distFromFold > -0.08 && distFromFold < shadowSpan) {
        const band =
          distFromFold < 0
            ? THREE.MathUtils.smoothstep(distFromFold, -0.08, 0)
            : 1 - THREE.MathUtils.smoothstep(distFromFold, 0, shadowSpan);
        const cornerLift = 1 - THREE.MathUtils.smoothstep(bendStart, 0.84, 1);
        const depth = 0.36 * liftEnv * band * cornerLift;
        shade = 1 - depth;
      }
    } else {
      // As sheet arches across the spine (pSweep > 0.3), cast soft falling shadow onto destination page
      const landingReach = THREE.MathUtils.smoothstep(roll.travel, 0.42, 0.94);
      if (landingReach > 0 && distFromSpine < landingReach + 0.22) {
        const band = 1 - THREE.MathUtils.smoothstep(distFromSpine, Math.max(0, landingReach - 0.38), landingReach + 0.22);
        const depth = 0.24 * liftEnv * THREE.MathUtils.smoothstep(roll.travel, 0.42, 0.72) * band;
        shade = 1 - depth;
      }
    }

    const idx = i * 3;
    arr[idx] = shade;
    arr[idx + 1] = shade;
    arr[idx + 2] = shade;
  }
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
  splayW: number,
  deskFlat: boolean
): void {
  const segX = 32;
  const foreSteps = 3;
  const halfZ = PAGE_H / 2;
  const dir = side === 'right' ? 1 : -1;
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const yBot = Math.max(0, topY - stackH);
  const yTopClamped = Math.max(yBot + 0.002, topY - 0.0005);
  const endSplay = splayW * (deskFlat ? 0.56 : 0.85);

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
      const vTop = deskFlat ? 1 : Math.max(0.3, (yTopClamped - yBot) * 6.0);
      // The bound ends of the leaves draw inward at the spine.
      const endFlare = deskFlat ? 0.18 + 0.82 * THREE.MathUtils.smoothstep(dist, 0, 0.085) : 1;

      pos.setXYZ(base + i * 2, xBot, yBot, z + Math.sign(z) * endSplay * endFlare);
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
  const foreUvRepeat = deskFlat ? 1 : Math.max(0.4, (yTopClamped - yBot) * 6.5);
  for (let k = 0; k <= foreSteps; k++) {
    const [sx, sy] = stepProfile[k]!;
    const x = dir * (PAGE_W + sx * splayW);
    const y = yBot + sy * (yTopClamped - yBot);
    const vCoord = sy * foreUvRepeat;
    const edgeZ = halfZ + sx * endSplay;
    pos.setXYZ(foreStart + k * 2, x, y, -edgeZ);
    uv.setXY(foreStart + k * 2, 0, vCoord);
    pos.setXYZ(foreStart + k * 2 + 1, x, y, edgeZ);
    uv.setXY(foreStart + k * 2 + 1, 1, vCoord);
  }

  pos.needsUpdate = true;
  uv.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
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

// Advance a fold from the free edge toward the spine before the page settles.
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

  const roll = getPaperRoll(progress, cornerOrigin);
  const dirSign = roll.fromLeft ? -1 : 1;
  const liftEnv = Math.sin(Math.PI * roll.travel);
  const liftRamp = THREE.MathUtils.smoothstep(roll.travel, 0, 0.08);
  const sheetHalfThickness = 0.0015 * liftRamp;
  const restFloorY = Math.max(stackTopRightY, stackTopLeftY, spineY);
  // The stationary page underneath has different artwork and must stay below the flat leaf.
  const sheetOffsetY = layerOffsetY + TURNING_PAGE_CLEARANCE;
  const minSafeY = restFloorY + sheetOffsetY + 0.003 * liftRamp;
  const hingeX = Math.cos(roll.hinge);
  const hingeY = Math.sin(roll.hinge);
  const tipX = Math.cos(roll.hinge + roll.bendAngle);
  const tipY = Math.sin(roll.hinge + roll.bendAngle);

  for (let i = 0; i < frontPos.count; i++) {
    const u = baseU[i] ?? 0;
    const z = baseZ[i] ?? 0;
    const bendStart = Math.max(0, roll.bendStart - roll.cornerLead * z / (PAGE_H / 2));
    const flatLength = Math.min(u, bendStart);
    const arcLength = Math.min(Math.max(0, u - bendStart), roll.bendWidth);
    const tailLength = u - flatLength - arcLength;
    const halfAngle = roll.bendAngle * arcLength / (roll.bendWidth * 2);

    // Run a constant-curvature bend between the straight portions. The bend
    // moves toward the binding as the turn advances, with no change in arc length.
    const chord = halfAngle > 0.0001 ? arcLength * Math.sin(halfAngle) / halfAngle : arcLength;
    const middleAngle = roll.hinge + halfAngle;
    const x = flatLength * hingeX + chord * Math.cos(middleAngle) + tailLength * tipX;
    const lift = flatLength * hingeY + chord * Math.sin(middleAngle) + tailLength * tipY;
    const surfaceY = pageProfileY(u, spineY, restFloorY);
    const y = Math.max(minSafeY, surfaceY + lift * PAGE_W * 0.9 + sheetOffsetY);
    frontPos.setXYZ(i, dirSign * x * PAGE_W, y, z);
  }

  frontPos.needsUpdate = true;
  frontGeo.computeVertexNormals();

  // Add thickness along the normals as the curl lifts.
  const frontNorm = frontGeo.attributes.normal as THREE.BufferAttribute;
  const backNorm = backGeo.attributes.normal as THREE.BufferAttribute;
  const frontColorAttr = frontGeo.attributes.color as THREE.BufferAttribute | undefined;
  const backColorAttr = backGeo.attributes.color as THREE.BufferAttribute | undefined;
  for (let i = 0; i < frontPos.count; i++) {
    const px = frontPos.getX(i);
    const py = frontPos.getY(i);
    const pz = frontPos.getZ(i);
    const nrmX = frontNorm.getX(i);
    const nrmY = frontNorm.getY(i);
    const nrmZ = frontNorm.getZ(i);
    const raised = THREE.MathUtils.smoothstep(py - minSafeY, 0, 0.035);
    const thickness = sheetHalfThickness * raised;
    frontPos.setXYZ(i, px + nrmX * thickness, Math.max(minSafeY, py + nrmY * thickness), pz + nrmZ * thickness);
    backPos.setXYZ(i, px - nrmX * thickness, Math.max(minSafeY, py - nrmY * thickness), pz - nrmZ * thickness);
    backNorm.setXYZ(i, nrmX, nrmY, nrmZ);

    if (frontColorAttr && backColorAttr) {
      const sideLight = dirSign * nrmX;
      const frontShade = 1 - liftEnv * raised * Math.max(0, sideLight) * 0.14;
      const backShade = 1 - liftEnv * raised * Math.max(0, -sideLight) * 0.18;
      frontColorAttr.setXYZ(i, frontShade, frontShade, frontShade);
      backColorAttr.setXYZ(i, backShade, backShade, backShade);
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
  onTurnSound,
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
}: BookSceneProps) {
  const { camera, size, gl } = useThree();
  const baseAspect = PAGE_W / PAGE_H;
  const clampedPageAspect = THREE.MathUtils.clamp(pageAspectRatio ?? baseAspect, 0.48, 1.75);
  const isSinglePage = displayMode === 'single';
  const isOnePageWide = isClosedCover || isSinglePage;
  const isRtl = direction === 'rtl';
  // Scale from the loaded pages and taper the increase for very long documents.
  const pageStackThickness = 0.018 + 0.72 * (1 - Math.exp(-pages.length / 480));
  const openStackThickness = 0.34 * Math.tanh(pageStackThickness / 0.34);
  const isOpenDesk = cameraView === 'desk' && !isClosedCover;
  const isPaperDesk = theme === 'paper' && isOpenDesk;
  const isSoftcover = coverStyle === 'softcover' && !isPaperDesk;
  const activeBoardT = isSoftcover ? 0.015 : BOARD_T;
  const activeCoverW = (isSoftcover ? PAGE_W + 0.008 : COVER_W) + (isOpenDesk ? 0.037 : 0);
  const activeCoverH = isSoftcover ? PAGE_H + 0.014 : COVER_H;
  const rawDeviceDpr =
    typeof window !== 'undefined' ? Math.max(1, Math.min(2.5, window.devicePixelRatio || 1)) : 1;
  const { pageCssW, pageCssH, worldScaleX, worldScaleY } = useMemo(() => {
    const availW = Math.max(240, size.width - 32);
    const availH = Math.max(260, size.height - 16);
    const maxW = isOnePageWide ? availW - 12 : (availW - 16) * 0.5;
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
  }, [size.width, size.height, clampedPageAspect, isOnePageWide, rawDeviceDpr]);

  const bufW = gl.domElement.width || Math.round(size.width * rawDeviceDpr);
  const bufH = gl.domElement.height || Math.round(size.height * rawDeviceDpr);
  const dprX = bufW / Math.max(1, size.width);
  const dprY = bufH / Math.max(1, size.height);
  const originSnapX = (Math.round(bufW * 0.5) - bufW * 0.5) / dprX;
  const originSnapY = -(Math.round(bufH * 0.5) - bufH * 0.5) / dprY;
  // Compensate fractional CSS canvas height truncation in gl.domElement so 1 world X unit = exact 1/rawDeviceDpr dev px
  const worldScaleXAligned = worldScaleX * (dprY / Math.max(0.1, dprX));

  const effectiveZoom = THREE.MathUtils.clamp(zoomLevel, MIN_ZOOM, MAX_ZOOM);
  const coverOrbitDepth = isClosedCover ? -pageStackThickness * worldScaleY / 2 : 0;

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
  const lastDebugSigRef = useRef<string>('');
  const debugVecScratch = useMemo(() => new THREE.Vector3(), []);
  const instrTimerRef = useRef<number | null>(null);

  const captureCornerInstr = useMemo(
    () => (label: string) => {
      if (!debugSharpness) return;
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
      };

      console.info('[Voluma CornerInstr]', JSON.stringify(snap));
      const win = window as unknown as { __volumaCornerLogs?: unknown[] };
      if (!Array.isArray(win.__volumaCornerLogs)) win.__volumaCornerLogs = [];
      win.__volumaCornerLogs.push(snap);
      return snap;
    },
    [camera, controlsRef, debugSharpness, gl]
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
  const pendingPageTapRef = useRef<{
    timer: number;
    spread: number;
    side: 'left' | 'right';
    x: number;
    y: number;
    isCorner: boolean;
    commit: () => void;
  } | null>(null);
  const beforeMagnifyRef = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 } | null>(null);
  const isViewLockedRef = useRef(isViewLocked);
  isViewLockedRef.current = isViewLocked;
  const suppressNextClickRef = useRef(false);
  const pdfLinksCacheRef = useRef<Map<number, readonly PdfLinkAnnotation[]>>(new Map());
  const lastHoverLinkKeyRef = useRef<string | null>(null);
  const [quantizedZoom, setQuantizedZoom] = useState<number>(() => quantizeZoomScale(effectiveZoom));
  const quantizedZoomRef = useRef(quantizedZoom);
  quantizedZoomRef.current = quantizedZoom;
  const deviceDpr =
    typeof window !== 'undefined' ? Math.max(1, Math.min(2.5, window.devicePixelRatio || 1)) : 1;
  const activeZoomScale = quantizedZoom;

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
    startProgress: 0,
    travelCss: 1,
    lastClientX: 0,
    movedPx: 0,
    fromSpread: 0,
    toSpread: 0,
  });

  const preferredCornerRef = useRef<CornerOrigin>('bottom-right');
  const capturedPointerIdRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      const pending = pendingPageTapRef.current;
      if (pending) {
        window.clearTimeout(pending.timer);
      }
    };
  }, []);

  const maxAnisotropy = useMemo(() => gl.capabilities.getMaxAnisotropy(), [gl]);
  const maxTextureSize = useMemo(() => gl.capabilities.maxTextureSize || 4096, [gl]);
  const [textureTick, setTextureTick] = useState(0);

  const texturePool = useMemo(
    () =>
      new PageTexturePool(book, {
        pdfDocument,
        maxAnisotropy,
        maxTextureSize,
        onTextureUpdated: () => {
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
  const edgeMaps = useMemo(
    () => createPageBlockEdgeMaps(theme, maxAnisotropy, isOpenDesk || isClosedCover),
    [theme, maxAnisotropy, isOpenDesk, isClosedCover]
  );
  const deskShadowTex = useMemo(() => createSoftDeskShadowTexture(isOpenDesk), [isOpenDesk]);
  const paperMaps = useMemo(() => createPaperSurfaceMaps(maxAnisotropy), [maxAnisotropy]);
  const linenBumpMap = useMemo(() => createLinenBumpMap(maxAnisotropy), [maxAnisotropy]);
  const headbandTexture = useMemo(
    () => createHeadbandTexture(coverBaseColor, maxAnisotropy),
    [coverBaseColor, maxAnisotropy]
  );

  useEffect(() => () => {
    edgeMaps.map.dispose();
    edgeMaps.bumpMap.dispose();
  }, [edgeMaps]);
  useEffect(() => () => deskShadowTex.dispose(), [deskShadowTex]);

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

  // Frame the regular reader inside the space above its toolbar using the same canvas.
  const readerPadding = size.width < 1024 ? 104 : 78;
  const readerHeight = Math.max(1, size.height - readerPadding);
  const readerWidth = Math.max(240, size.width - 124);
  const readerPageWidth = isOnePageWide ? readerWidth - 12 : (readerWidth - 16) * 0.5;
  const readerPageHeight = Math.min(
    Math.max(260, readerHeight - 24) - 8,
    readerPageWidth / clampedPageAspect
  );
  const coverHeightRatio = activeCoverH / PAGE_H;
  const readerProjectedHeight = cameraView === 'desk'
    ? Math.min(readerPageHeight, (readerHeight * 0.88) / coverHeightRatio)
    : readerPageHeight * projectionDistance / angledFitDistance;
  const fullProjectedHeight = pageCssH * projectionDistance / baseCameraDist;
  const readerScale = Math.min(1, readerProjectedHeight / fullProjectedHeight);
  const fullViewMaxHeight = Math.max(
    1,
    size.height - 2 * (FULL_VIEW_BOTTOM_CLEARANCE - FULL_VIEW_VERTICAL_OFFSET)
  );
  const fullViewScale = Math.min(1, fullViewMaxHeight / (fullProjectedHeight * coverHeightRatio));
  const fullViewProgressRef = useRef(isFullView ? 1 : 0);

  const desiredCamPosRef = useRef(new THREE.Vector3(0, 0, 2200));
  const desiredTargetRef = useRef(new THREE.Vector3(0, 0, 0));
  const isCameraLerpingRef = useRef(false);
  const prevImmediateCamKeyRef = useRef('');
  const prevClosedCoverRef = useRef(isClosedCover);
  const prevZoomNonceRef = useRef(zoomNonce);
  const lastReportedZoomPctRef = useRef(Math.round(effectiveZoom * 100));
  const onLiveZoomChangeRef = useRef(onLiveZoomChange);
  onLiveZoomChangeRef.current = onLiveZoomChange;

  useLayoutEffect(() => {
    beforeMagnifyRef.current = null;
    onMagnifyChange?.(false);
    const isOpeningCover = prevClosedCoverRef.current && !isClosedCover;
    prevClosedCoverRef.current = isClosedCover;
    if (isViewLockedRef.current && !isOpeningCover) return;
    const cam = camera as THREE.PerspectiveCamera;
    const controls = controlsRef.current;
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
    nextTarget.z = coverOrbitDepth;
    nextPos.z += coverOrbitDepth;

    const resizeOrResetKey = `${size.width}x${size.height}:${resetCameraNonce}:${book.id}:${clampedPageAspect.toFixed(3)}:${isClosedCover}:${isSinglePage}:${cameraView}`;
    const isManualZoomStep = zoomNonce !== prevZoomNonceRef.current;
    if (isClosedCover && isManualZoomStep && controls && prevImmediateCamKeyRef.current === resizeOrResetKey) {
      if (effectiveZoom > MIN_ZOOM) nextTarget.copy(controls.target);
      nextPos.copy(cam.position).sub(controls.target).setLength(targetCameraDist).add(nextTarget);
    }
    prevZoomNonceRef.current = zoomNonce;
    const shouldSnap = isOpeningCover || (prevImmediateCamKeyRef.current !== resizeOrResetKey && !isManualZoomStep);
    prevImmediateCamKeyRef.current = resizeOrResetKey;

    desiredCamPosRef.current.copy(nextPos);
    desiredTargetRef.current.copy(nextTarget);

    if (shouldSnap) {
      isCameraLerpingRef.current = false;
      if (controls) {
        // Clear the momentum from the closed-cover orbit before applying the reading preset.
        const damping = controls.enableDamping;
        controls.enableDamping = false;
        controls.update();
        controls.enableDamping = damping;
      }
      cam.position.copy(nextPos);
      cam.updateProjectionMatrix();
      if (controls) {
        controls.target.copy(nextTarget);
        controls.update();
      } else {
        cam.lookAt(nextTarget);
      }
    } else {
      isCameraLerpingRef.current = true;
    }
  }, [
    camera,
    baseCameraDist,
    coverOrbitDepth,
    effectiveZoom,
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
      const clampedZ = THREE.MathUtils.clamp(prevZ, coverOrbitDepth - 80, coverOrbitDepth + 80);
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
    [camera, controlsRef, pageCssW, pageCssH, coverOrbitDepth]
  );

  const reportLiveZoom = () => {
    const controls = controlsRef.current;
    const dist = controls ? camera.position.distanceTo(controls.target) : targetCameraDist;
    const liveFactor = THREE.MathUtils.clamp(baseCameraDist / dist, MIN_ZOOM, MAX_ZOOM);
    const pct = Math.round(liveFactor * 100);
    if (lastReportedZoomPctRef.current !== pct) {
      lastReportedZoomPctRef.current = pct;
      const reportedZoom = pct / 100;
      onLiveZoomChangeRef.current?.(reportedZoom);
      const textureZoom = quantizeZoomScale(reportedZoom);
      if (textureZoom !== quantizedZoomRef.current) {
        quantizedZoomRef.current = textureZoom;
        setQuantizedZoom(textureZoom);
      }
    }
  };

  const handleOrbitControlsChange = () => {
    clampCameraTarget();
    reportLiveZoom();

  };

  const orbitMouseButtons = useMemo(
    () => ({
      LEFT: isClosedCover ? THREE.MOUSE.ROTATE : THREE.MOUSE.PAN,
      MIDDLE: THREE.MOUSE.PAN,
      RIGHT: THREE.MOUSE.PAN,
    }),
    [isClosedCover]
  );

  const orbitTouches = useMemo(
    () => ({
      ONE: isClosedCover ? THREE.TOUCH.ROTATE : THREE.TOUCH.PAN,
      TWO: THREE.TOUCH.DOLLY_PAN,
    }),
    [isClosedCover]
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
  const lastSoundCoverState = useRef(isClosedCover);

  useEffect(() => {
    entranceRef.current = 0;
    coverAngleRef.current = isClosedCover ? Math.PI : 0;
    lastSoundCoverState.current = isClosedCover;
  }, [book.id]);

  const settledSpreadRef = useRef(currentSpread);
  const desiredSpreadRef = useRef(currentSpread);
  const pendingJumpRef = useRef(false);
  desiredSpreadRef.current = currentSpread;

  const flipRef = useRef<FlipState>({
    active: false,
    direction: 'forward',
    progress: 0,
    elapsed: 0,
    sheets: [],
    fromSpread: currentSpread,
    toSpread: currentSpread,
    isJump: false,
  });

  const [renderFlipState, setRenderFlipState] = useState<{
    active: boolean;
    settledSpread: number;
    fromSpread: number;
    toSpread: number;
    direction: 'forward' | 'backward';
    sheets: readonly FlipSheet[];
  }>({
    active: false,
    settledSpread: currentSpread,
    fromSpread: currentSpread,
    toSpread: currentSpread,
    direction: 'forward',
    sheets: [],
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
    if (isClosedCover) return { leftH: 0, rightH: pageStackThickness };
    if (isSinglePage) return { leftH: 0, rightH: openStackThickness };

    const split = THREE.MathUtils.clamp((spread * 2) / Math.max(1, pages.length), 0, 1);
    const leftFraction = isRtl ? 1 - split : split;
    const minStack = Math.min(0.012, openStackThickness / 2);
    const leftH = minStack + (openStackThickness - 2 * minStack) * leftFraction;
    return { leftH, rightH: openStackThickness - leftH };
  };

  const applyRiffleFrame = (flip: FlipState, startRightH: number, endLeftH: number) => {
    const spineY = spineAnchorY(endLeftH, startRightH, false);
    const forwards = flip.direction === 'forward';
    const activePairs = forwards ? rightFlipGeoPairs : leftFlipGeoPairs;
    let landed = 0;
    let shadowCorner = flip.sheets[0]!.cornerOrigin;

    for (let index = 0; index < flip.sheets.length; index++) {
      const sheet = flip.sheets[index]!;
      const turn = THREE.MathUtils.clamp((flip.elapsed - sheet.start) / sheet.duration, 0, 1);
      const releaseFromPeel = sheet.initialProgress > 0 && sheet.initialProgress < 1;
      const eased = releaseFromPeel ? turn * (2 - turn) : easeInOutCubic(turn);
      const progress = THREE.MathUtils.lerp(sheet.initialProgress, forwards ? 1 : 0, eased);
      const pair = activePairs[index]!;
      deformFlippingPair(
        pair.frontGeo,
        pair.backGeo,
        pair.baseU,
        pair.baseZ,
        progress,
        startRightH,
        endLeftH,
        spineY,
        sheet.cornerOrigin,
        flip.isJump && flip.sheets.length > 1
          ? THREE.MathUtils.lerp(flip.sheets.length - 1 - index, index, eased) * 0.0045
          : 0
      );
      if (index === landed) {
        flip.progress = progress;
        shadowCorner = sheet.cornerOrigin;
        if (turn === 1) landed++;
      }
    }

    return { landed, shadowCorner };
  };

  const prevJumpNonceRef = useRef(jumpNonce);

  useEffect(() => {
    if (renderFlipState.active || renderPeelState.active) {
      return;
    }
    texturePool.prewarmSpread(
      pages,
      currentSpread,
      theme,
      fontScale,
      displayMode,
      pageHighlights,
      { ...textureRenderOptions, syncFull: false }
    );
    texturePool.pruneOutsideSpreadWindow(
      currentSpread,
      theme,
      fontScale,
      displayMode,
      pageHighlights,
      textureRenderOptions,
      2
    );

    const { leftIdx, rightIdx } = getSpreadSides(currentSpread, displayMode, direction);
    if (activeZoomScale > DEFAULT_ZOOM) {
      // Prepare the fit texture even if this spread was first opened zoomed in.
      for (const [idx, side] of [[leftIdx, 'left'], [rightIdx, 'right']] as const) {
        if (idx < 0) continue;
        texturePool.getPageTexture(pages, idx, side, theme, fontScale, {
          ...textureRenderOptions,
          zoom: DEFAULT_ZOOM,
          highlights: pageHighlights?.get(idx + 1),
          gutterSide: isSinglePage ? 'none' : side,
        });
      }
    }

    // Lazily cache clickable link boxes for the currently settled PDF pages
    if (pdfDocument) {
      const visibleIndices = [leftIdx, rightIdx];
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

    // Give the visible textures priority while the zoom moves across tiers.
    const neighborWarmup = window.setTimeout(scheduleNext, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(neighborWarmup);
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

  const getFlipCorner = (direction: FlipState['direction']): CornerOrigin => {
    const side = direction === 'forward' ? 'right' : 'left';
    return preferredCornerRef.current.endsWith(side) ? preferredCornerRef.current : `bottom-${side}`;
  };

  const showFlip = (flip: FlipState) => {
    setRenderFlipState({
      active: true,
      settledSpread: flip.fromSpread,
      fromSpread: flip.fromSpread,
      toSpread: flip.toSpread,
      direction: flip.direction,
      sheets: flip.sheets,
    });
  };

  const extendFlip = (flip: FlipState, target: number): boolean => {
    const step = Math.sign(flip.toSpread - flip.fromSpread);
    const count = Math.min(MAX_RIFFLE_SHEETS - flip.sheets.length, (target - flip.toSpread) * step);
    if (flip.isJump || count <= 0) return false;

    const tail = flip.sheets[flip.sheets.length - 1]!;
    const start = Math.max(flip.elapsed, tail.start + FLIP_STAGGER_SEC);
    const cornerOrigin = getFlipCorner(flip.direction);
    const sheets = Array.from({ length: count }, (_, index): FlipSheet => ({
      toSpread: flip.toSpread + (index + 1) * step,
      start: start + index * FLIP_STAGGER_SEC,
      duration: FLIP_DURATION_SEC,
      initialProgress: flip.direction === 'forward' ? 0 : 1,
      cornerOrigin,
    }));
    flip.sheets = [...flip.sheets, ...sheets];
    flip.toSpread = sheets[sheets.length - 1]!.toSpread;
    return true;
  };

  const startFlipAnimation = (from: number, to: number, isJump: boolean) => {
    pendingJumpRef.current = false;
    const delta = Math.abs(to - from);
    const physicalDirection: 'forward' | 'backward' =
      isRtl && !isSinglePage
        ? to > from
          ? 'backward'
          : 'forward'
        : to > from
          ? 'forward'
          : 'backward';
    const sheetCount = Math.min(MAX_RIFFLE_SHEETS, delta);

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
      : getFlipCorner(physicalDirection);

    // Clear interactive peel state cleanly before handoff to flip
    peelRef.current.mode = 'idle';
    peelRef.current.currentProgress = 0;
    peelRef.current.targetProgress = 0;
    setRenderPeelState((prev) => (prev.active ? { ...prev, active: false } : prev));

    const remainingDist = Math.max(0.18, physicalDirection === 'forward' ? 1 - initialOffset : initialOffset);
    const jumpDuration = 0.42 + Math.max(0, sheetCount - 2) * 0.065;
    const riffleDuration = Math.min(RIFFLE_SHEET_DURATION_SEC, jumpDuration * 0.68);
    const useJumpRiffle = isJump && sheetCount > 1;
    const destination = isJump ? to : from + Math.sign(to - from) * sheetCount;
    const stagger = useJumpRiffle ? (jumpDuration - riffleDuration) / (sheetCount - 1) : FLIP_STAGGER_SEC;
    const sheets = Array.from({ length: sheetCount }, (_, index): FlipSheet => ({
      toSpread: Math.round(THREE.MathUtils.lerp(from, destination, (index + 1) / sheetCount)),
      start: index * stagger,
      duration: useJumpRiffle ? riffleDuration : FLIP_DURATION_SEC * (index === 0 ? remainingDist : 1),
      initialProgress: index === 0 ? initialOffset : physicalDirection === 'forward' ? 0 : 1,
      cornerOrigin,
    }));

    texturePool.prewarmSpread(pages, from, theme, fontScale, displayMode, pageHighlights, {
      ...textureRenderOptions,
      syncFull: false,
    });
    texturePool.prewarmSpread(pages, destination, theme, fontScale, displayMode, pageHighlights, {
      ...textureRenderOptions,
      syncFull: false,
    });

    flipRef.current = {
      active: true,
      direction: physicalDirection,
      progress: initialOffset,
      elapsed: 0,
      sheets,
      fromSpread: from,
      toSpread: destination,
      isJump,
    };
    showFlip(flipRef.current);
  };

  useLayoutEffect(() => {
    const applyImmediateSwap = (targetSpread: number) => {
      pendingJumpRef.current = false;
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
        sheets: [],
      });
    };

    const isExplicitJump = jumpNonce !== prevJumpNonceRef.current;
    prevJumpNonceRef.current = jumpNonce;

    if (isClosedCover || prefersReducedMotion) {
      if (flipRef.current.active || settledSpreadRef.current !== currentSpread) {
        if (!isClosedCover && settledSpreadRef.current !== currentSpread) onTurnSound?.();
        applyImmediateSwap(currentSpread);
      }
      return;
    }

    const flip = flipRef.current;
    if (flip.active) {
      if (isExplicitJump) pendingJumpRef.current = true;
      // Support reversing a single-leaf flip smoothly in mid-air if user flips back before completion
      if (
        !pendingJumpRef.current &&
        flip.sheets.length === 1 &&
        currentSpread === flip.fromSpread
      ) {
        const reversedDir: 'forward' | 'backward' =
          flip.direction === 'forward' ? 'backward' : 'forward';
        const remaining =
          reversedDir === 'forward'
            ? Math.max(0.18, 1 - flip.progress)
            : Math.max(0.18, flip.progress);
        flipRef.current = {
          active: true,
          direction: reversedDir,
          progress: flip.progress,
          elapsed: 0,
          sheets: [{
            toSpread: flip.fromSpread,
            start: 0,
            duration: FLIP_DURATION_SEC * remaining,
            initialProgress: flip.progress,
            cornerOrigin: flip.sheets[0]!.cornerOrigin,
          }],
          fromSpread: flip.toSpread,
          toSpread: flip.fromSpread,
          isJump: false,
        };
        showFlip(flipRef.current);
      } else if (!pendingJumpRef.current && extendFlip(flip, currentSpread)) {
        showFlip(flip);
      }
      return;
    }

    const from = settledSpreadRef.current;
    if (currentSpread !== from) {
      startFlipAnimation(from, currentSpread, isExplicitJump);
    } else if (isExplicitJump && peelRef.current.mode !== 'idle') {
      applyImmediateSwap(currentSpread);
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
    totalSpreads,
    prefersReducedMotion,
    onTurnSound,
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

      const fromRight = drag.side === 'right';
      const forwardDistance = fromRight ? -deltaX : deltaX;
      const progress = THREE.MathUtils.clamp(drag.startProgress + forwardDistance / drag.travelCss, 0, 0.995);
      peelRef.current.targetProgress = fromRight ? progress : 1 - progress;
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
  }, [controlsRef, gl, onFlipNext, onFlipPrev, captureCornerInstr]);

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
    if (!debugFlip && !renderFlipState.active && !renderPeelState.active) {
      return [{ front: staticRightTex, back: staticLeftTex }];
    }
    const frontGutterSide: 'left' | 'right' = activeTurnDir === 'backward' ? 'left' : 'right';
    const backGutterSide: 'left' | 'right' = activeTurnDir === 'backward' ? 'right' : 'left';
    const getSheetTextures = (frontIdx: number, backIdx: number) => ({
      front: texturePool.getPageTexture(
        pages,
        frontIdx,
        frontGutterSide,
        theme,
        fontScale,
        getTextureOptionsForPage(frontIdx, frontGutterSide)
      ),
      back: texturePool.getPageTexture(
        pages,
        backIdx,
        backGutterSide,
        theme,
        fontScale,
        getTextureOptionsForPage(backIdx, backGutterSide)
      ),
    });
    if (debugFlip || !renderFlipState.active) {
      return [getSheetTextures(flipFrontIdx, flipBackIdx)];
    }

    const { fromSpread, sheets } = renderFlipState;
    return sheets.map((sheet, index) => {
      const { flipFrontIdx: front, flipBackIdx: back } = computeTurningIndices(
        sheets[index - 1]?.toSpread ?? fromSpread,
        sheet.toSpread,
        activeTurnDir,
        displayMode,
        direction
      );
      return getSheetTextures(front, back);
    });
  }, [
    textureTick,
    debugFlip,
    activeTurnDir,
    renderFlipState.active,
    renderFlipState.fromSpread,
    renderFlipState.sheets,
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
    displayMode,
    direction,
  ]);

  const { leftH: leftStackH, rightH: rightStackH } = getStackHeights(
    renderFlipState.active ? renderFlipState.toSpread : activeSpread
  );

  useFrame((_, rawDelta) => {
    const delta = Math.min(rawDelta, 0.05);
    const camNow = camera as THREE.PerspectiveCamera;
    const fullViewTarget = isFullView ? 1 : 0;
    const viewStep = delta / FULL_VIEW_TRANSITION_SECONDS;
    const previousViewProgress = fullViewProgressRef.current;
    const viewProgress = prefersReducedMotion
      ? fullViewTarget
      : THREE.MathUtils.clamp(fullViewTarget, previousViewProgress - viewStep, previousViewProgress + viewStep);
    fullViewProgressRef.current = viewProgress;
    const viewEase = easeInOutCubic(viewProgress);
    const viewZoom = THREE.MathUtils.lerp(readerScale, fullViewScale, viewEase);
    const viewOffset = THREE.MathUtils.lerp(readerPadding / 2 - 8, FULL_VIEW_VERTICAL_OFFSET, viewEase);
    if (
      camNow.zoom !== viewZoom ||
      camNow.view?.offsetY !== viewOffset ||
      camNow.view.fullWidth !== size.width ||
      camNow.view.fullHeight !== size.height
    ) {
      camNow.zoom = viewZoom;
      camNow.setViewOffset(size.width, size.height, 0, viewOffset, size.width, size.height);
    }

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
      const lerpAlpha = 1 - Math.exp(-delta * 8.0);
      camNow.position.lerp(desiredCamPosRef.current, lerpAlpha);
      if (controlsRef.current) {
        controlsRef.current.target.lerp(desiredTargetRef.current, lerpAlpha);
        controlsRef.current.update();
      }
      if (camNow.position.distanceTo(desiredCamPosRef.current) < 0.5) {
        camNow.position.copy(desiredCamPosRef.current);
        if (controlsRef.current) {
          controlsRef.current.target.copy(desiredTargetRef.current);
          controlsRef.current.update();
        }
        isCameraLerpingRef.current = false;
      }
    }
    reportLiveZoom();

    const targetCoverAngle = isClosedCover ? Math.PI : 0;
    if (lastSoundCoverState.current !== isClosedCover) {
      lastSoundCoverState.current = isClosedCover;
      onTurnSound?.();
    }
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
      const liftY = (coverAngleRef.current / Math.PI) * Math.max(0, rightStackH - 0.0005);
      frontBoardGroupRef.current.position.y = liftY;
    }

    const leftVisible = !isClosedCover && !isSinglePage && coverAngleRef.current < Math.PI * 0.52;
    const rightVisible = coverAngleRef.current < Math.PI - 0.02;
    const frameLeftPageVisible = leftVisible;
    const frameRightPageVisible = rightVisible;
    if (leftStackMeshRef.current) {
      leftStackMeshRef.current.visible =
        leftVisible &&
        (isRtl || (renderFlipState.active ? renderFlipState.fromSpread > 0 : activeSpread > 0));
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
    } else if (
      flip.active &&
      renderFlipState.active &&
      renderFlipState.sheets === flip.sheets
    ) {
      if (turningGroupRef.current) {
        turningGroupRef.current.visible = true;
      }
      if (flip.elapsed === 0 && delta > 0) {
        const lastSheet = flip.sheets[flip.sheets.length - 1]!;
        onTurnSound?.(lastSheet.start + lastSheet.duration);
      }
      flip.elapsed += delta;

      const { leftH: fromLeftH, rightH: fromRightH } = getStackHeights(flip.fromSpread);
      const { leftH: toLeftH, rightH: toRightH } = getStackHeights(flip.toSpread);
      const startRightH = Math.max(fromRightH, toRightH);
      const endLeftH = Math.max(fromLeftH, toLeftH);

      const { landed, shadowCorner } = applyRiffleFrame(flip, startRightH, endLeftH);

      updateRestingPageLiftShadow(
        leftRestingPair.geo,
        leftRestingPair.baseU,
        leftRestingPair.baseZ,
        'left',
        true,
        flip.progress,
        shadowCorner
      );
      updateRestingPageLiftShadow(
        rightRestingPair.geo,
        rightRestingPair.baseU,
        rightRestingPair.baseZ,
        'right',
        true,
        flip.progress,
        shadowCorner
      );

      if (!flip.isJump && landed > 0 && landed < flip.sheets.length) {
        // Reuse slots from landed leaves while the remaining leaves keep their start times.
        flip.fromSpread = flip.sheets[landed - 1]!.toSpread;
        settledSpreadRef.current = flip.fromSpread;
        flip.sheets = flip.sheets.slice(landed);
        if (!pendingJumpRef.current) extendFlip(flip, desiredSpreadRef.current);
        showFlip(flip);
      } else if (landed === flip.sheets.length) {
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
        if (desired !== completedTo && !isClosedCover) {
          // Keep the finished sheet in place until React commits the next set of sheets.
          startFlipAnimation(completedTo, desired, pendingJumpRef.current);
        } else {
          pendingJumpRef.current = false;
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
          setRenderFlipState({
            active: false,
            settledSpread: completedTo,
            fromSpread: completedTo,
            toSpread: completedTo,
            direction: 'forward',
            sheets: [],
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
    if (beforeMagnifyRef.current) return;

    const delta = getTurnDeltaForSide(side);
    if (delta === 0) return;

    const cur = settledSpreadRef.current;
    const fromSpread = cur;
    const toSpread = cur + delta;
    preferredCornerRef.current = cornerOrigin;

    const peel = peelRef.current;
    const targetProg = side === 'right' ? HOVER_PEEL_AMOUNT : 1 - HOVER_PEEL_AMOUNT;
    const needsSetup =
      peel.mode === 'idle' ||
      peel.side !== side ||
      peel.fromSpread !== fromSpread ||
      peel.toSpread !== toSpread;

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

    if (needsSetup) {
      setRenderPeelState({
        active: true,
        side,
        fromSpread,
        toSpread,
      });
    }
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

    const nearCorner = e.uv && Math.abs(e.uv.y - 0.5) >= 0.24;
    if (canTurn && nearCorner && uFromSpine >= 0.76) {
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

    const isPlainPrimaryPointer =
      e.button === 0 && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey;
    const pending = pendingPageTapRef.current;
    if (isPlainPrimaryPointer && pending && pending.side === side &&
      pending.spread === settledSpreadRef.current &&
      Math.hypot(pending.x - e.clientX, pending.y - e.clientY) <= PAGE_DOUBLE_TAP_RADIUS) {
      // The second tap has started. Let it finish before committing a page turn.
      window.clearTimeout(pending.timer);
      pending.timer = window.setTimeout(() => {
        pendingPageTapRef.current = null;
      }, PAGE_DOUBLE_TAP_MS * 2);
    }

    const clickedPageIdx = side === 'left' ? staticLeftIdx : staticRightIdx;
    if (hitTestPdfLink(clickedPageIdx, e.uv)) return;

    const uFromSpine =
      side === 'right'
        ? THREE.MathUtils.clamp(e.point.x / pageCssW, 0, 1)
        : THREE.MathUtils.clamp(-e.point.x / pageCssW, 0, 1);

    const delta = getTurnDeltaForSide(side);

    // Grabbing outer 32% margin/corner with primary button (without Pan modifiers) initiates corner-peel drag
    if (delta !== 0 && uFromSpine >= 0.68 && isPlainPrimaryPointer && !beforeMagnifyRef.current) {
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
      if (
        peelRef.current.mode === 'idle' ||
        peelRef.current.side !== side ||
        peelRef.current.fromSpread !== fromSpread ||
        peelRef.current.toSpread !== toSpread
      ) {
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
      peelRef.current.cornerOrigin = cornerOrigin;
      // Hold the current curl until the pointer moves instead of pulling it farther in.
      peelRef.current.targetProgress = peelRef.current.currentProgress;
      peelRef.current.mode = 'drag';
      const perspectiveCamera = camera as THREE.PerspectiveCamera;
      const pageScreenW = pageCssW * projectionDistance * perspectiveCamera.zoom /
        Math.max(1, perspectiveCamera.position.z - e.point.z);
      dragRef.current = {
        active: true,
        side,
        cornerOrigin,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startProgress: side === 'right' ? peelRef.current.currentProgress : 1 - peelRef.current.currentProgress,
        travelCss: Math.max(100, pageScreenW * 1.65),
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

  const isClickGesture = (e: ThreeEvent<MouseEvent>): boolean => {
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

  const handlePageClick = (side: 'left' | 'right', e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (!isClickGesture(e) || isViewLockedRef.current) return;
    if (isClosedCover) {
      onOpenFromCover();
      return;
    }

    const spread = settledSpreadRef.current;
    const { clientX: x, clientY: y } = e;
    const pageIndex = side === 'left' ? baseSides.leftIdx : baseSides.rightIdx;
    const uv = e.uv?.clone();
    const uFromLeft = uv?.x ?? THREE.MathUtils.clamp(e.point.x / pageCssW, 0, 1);
    const nearOuterEdge = side === 'left' ? uFromLeft <= 0.32 : uFromLeft >= 0.68;
    const isCorner = Boolean(uv && nearOuterEdge && Math.abs(uv.y - 0.5) >= 0.24);
    const corner: CornerOrigin = e.point.y <= 0 ? `bottom-${side}` : `top-${side}`;
    const commit = () => {
      if (settledSpreadRef.current !== spread || isViewLockedRef.current) return;
      if (triggerPdfLinkIfHit(pageIndex, uv)) return;
      preferredCornerRef.current = corner;
      if (isSinglePage) {
        const wantsPrev = isRtl ? uFromLeft >= 0.72 : uFromLeft <= 0.28;
        if (wantsPrev) onFlipPrev();
        else onFlipNext();
      } else if ((side === 'right') !== isRtl) {
        onFlipNext();
      } else {
        onFlipPrev();
      }
    };

    const pending = pendingPageTapRef.current;
    if (pending) {
      window.clearTimeout(pending.timer);
      pendingPageTapRef.current = null;
    }
    // Corner clicks during a turn immediately launch another leaf. When idle,
    // two taps at the same spot still belong to the zoom gesture.
    if (isCorner && flipRef.current.active) {
      commit();
      return;
    }
    if (pending?.spread === spread && pending.side === side) {
      if (Math.hypot(pending.x - x, pending.y - y) <= PAGE_DOUBLE_TAP_RADIUS) {
        togglePageMagnification(e.point);
        return;
      }
      if (pending.isCorner && isCorner) {
        pending.commit();
        commit();
        return;
      }
    }

    const timer = window.setTimeout(() => {
      pendingPageTapRef.current = null;
      commit();
    }, PAGE_DOUBLE_TAP_MS);
    pendingPageTapRef.current = { timer, spread, side, x, y, isCorner, commit };
  };

  const togglePageMagnification = (point: THREE.Vector3) => {
    clearHoverPeel();
    const beforeMagnify = beforeMagnifyRef.current;
    if (beforeMagnify) {
      beforeMagnifyRef.current = null;
      onMagnifyChange?.(false);
      desiredCamPosRef.current.copy(beforeMagnify.pos);
      desiredTargetRef.current.copy(beforeMagnify.target);
    } else {
      const pos = camera.position.clone();
      const target = controlsRef.current?.target.clone() ?? desiredTargetRef.current.clone();
      beforeMagnifyRef.current = { pos, target };
      // Keep the tapped point on screen so the same spot can toggle zoom back out.
      const scale = (baseCameraDist / PAGE_MAGNIFICATION) / pos.distanceTo(target);
      desiredCamPosRef.current.copy(point).lerp(pos, scale);
      desiredTargetRef.current.copy(point).lerp(target, scale);
      onMagnifyChange?.(true);
    }
    isCameraLerpingRef.current = true;
  };

  const handleClosedCoverClick = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (isClosedCover && isClickGesture(e)) {
      onOpenFromCover();
    }
  };

  const palette = THEME_PALETTES[theme];
  const boardGeometry = useMemo(
    () => createBeveledBoardGeometry(activeCoverW, activeCoverH, activeBoardT, isOpenDesk),
    [activeCoverW, activeCoverH, activeBoardT, isOpenDesk]
  );
  useEffect(() => () => boardGeometry.dispose(), [boardGeometry]);

  const boardMaterials = useMemo(() => {
    const face = new THREE.MeshStandardMaterial({
      color: coverBaseColor,
      bumpMap: linenBumpMap,
      bumpScale: isOpenDesk ? 0.005 : 0.01,
      roughness: 0.85,
      metalness: 0.04,
      envMapIntensity: 0.15,
    });
    const bevel = face.clone();
    if (isOpenDesk) bevel.color.multiplyScalar(0.86);
    return [face, bevel];
  }, [coverBaseColor, linenBumpMap, isOpenDesk]);

  const stackBlockMaterials = useMemo(() => {
    const sideMat = new THREE.MeshStandardMaterial({
      map: edgeMaps.map,
      bumpMap: edgeMaps.bumpMap,
      bumpScale: 0.0012,
      roughnessMap: paperMaps.roughnessMap,
      roughness: 0.92,
      metalness: 0.0,
      envMapIntensity: 0.14,
      toneMapped: false,
    });
    const hiddenTopMat = new THREE.MeshBasicMaterial({ visible: false });
    return [sideMat, sideMat, hiddenTopMat, sideMat, sideMat, sideMat];
  }, [edgeMaps, paperMaps.roughnessMap]);

  useEffect(() => {
    return () => boardMaterials.forEach((m) => m.dispose());
  }, [boardMaterials]);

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
  // From directly overhead, the outer leaves need room to show beyond the top sheet.
  const getSplayWidth = (height: number) =>
    isOpenDesk ? Math.min(0.092, 0.038 + height * 0.36) : Math.min(0.02, 0.007 + height * 0.07);
  const leftSplayW = getSplayWidth(leftStackH);
  const rightSplayW = isClosedCover ? 0 : getSplayWidth(rightStackH);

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
      leftSplayW,
      isOpenDesk || isClosedCover
    );
    updateSculptedPageBlockGeometry(
      rightBlockGeo,
      'right',
      activeSpineY,
      rightStackH,
      rightSplayW,
      isOpenDesk || isClosedCover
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
    isOpenDesk,
    isClosedCover,
  ]);

  const boardCount = isOnePageWide ? 1 : 2;
  const activeBookW = isOpenDesk
    ? (activeCoverW + SPINE_GAP) * boardCount * worldScaleXAligned
    : isOnePageWide ? pageCssW + 24 : pageCssW * 2 + 32;
  const activeBookH = isOpenDesk ? activeCoverH * worldScaleY : pageCssH + 30;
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
          (isOnePageWide ? pageCssW / 2 : 0) + pageCssW * (isOpenDesk ? 0.004 : 0.012),
          isOpenDesk ? -pageCssH * 0.007 : -Math.max(8, pageCssH * 0.019),
          shadowPlaneZ,
        ]}
      >
        <planeGeometry args={[activeBookW * 1.22, activeBookH * 1.22]} />
        <meshBasicMaterial
          map={deskShadowTex}
          transparent
          opacity={theme === 'night' ? 0.74 : theme === 'sepia' || isOpenDesk ? 0.56 : 0.46}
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
            material={boardMaterials}
            geometry={boardGeometry}
            onPointerDown={handlePointerDownCover}
            onPointerEnter={() => {
              if (isClosedCover) onHoverCursorChange?.(true);
            }}
            onPointerLeave={() => {
              if (isClosedCover) onHoverCursorChange?.(false);
            }}
            onClick={handleClosedCoverClick}
          >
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
              onClick={(e) => handlePageClick('left', e)}
            >
              <meshBasicMaterial
                ref={staticLeftMatRef}
                map={staticLeftTex}
                onBeforeCompile={samplePaperTexture}
                vertexColors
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
          material={boardMaterials}
          geometry={boardGeometry}
        />

        <mesh
          geometry={backCoverOverlayGeo}
          position={[0, BOARD_T - activeBoardT, 0]}
          scale={[activeCoverW / COVER_W, 1, activeCoverH / COVER_H]}
        >
          <meshBasicMaterial
            map={backOuterCoverTex}
            toneMapped={false}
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
            <boxGeometry args={[rightStackH + activeBoardT * 2 + 0.004, activeBoardT * 1.15, activeCoverH]} />
            <meshBasicMaterial
              map={spineTex}
              toneMapped={false}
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
          onClick={(e) => handlePageClick('right', e)}
        >
          <meshBasicMaterial
            ref={staticRightMatRef}
            map={staticRightTex}
            onBeforeCompile={samplePaperTexture}
            vertexColors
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
              return (
                <group key={idx}>
                  <mesh
                    ref={(el) => {
                      if (idx === 0) flipFrontMeshRef.current = el;
                    }}
                    geometry={pair.frontGeo}
                    renderOrder={10 + riffleSheetTextures.length - 1 - idx}
                  >
                    <meshBasicMaterial
                      map={texPair.front}
                      onBeforeCompile={samplePaperTexture}
                      vertexColors
                      polygonOffset
                      polygonOffsetFactor={-1}
                      polygonOffsetUnits={-1}
                      toneMapped={false}
                      side={THREE.FrontSide}
                    />
                  </mesh>
                  <mesh
                    ref={(el) => {
                      if (idx === 0) flipBackMeshRef.current = el;
                    }}
                    geometry={pair.backGeo}
                    renderOrder={10 + riffleSheetTextures.length + idx}
                  >
                    <meshBasicMaterial
                      map={texPair.back}
                      onBeforeCompile={samplePaperTexture}
                      vertexColors
                      polygonOffset
                      polygonOffsetFactor={-1}
                      polygonOffsetUnits={-1}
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
        enableRotate={isClosedCover && !isViewLocked}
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
        minPolarAngle={isClosedCover ? 0.1 : 0}
        maxPolarAngle={isClosedCover ? Math.PI * 0.9 : Math.PI}
        onStart={() => {
          isCameraLerpingRef.current = false;
        }}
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

  const outerStageRef = useRef<HTMLDivElement | null>(null);
  const [stageSizeCss, setStageSizeCss] = useState<{ w: number; h: number; maxDpr: number } | null>(null);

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
      // Limit fill and antialiasing cost without changing page-texture resolution.
      const pixelBudgetDpr = Math.sqrt(3_600_000 / (w * h));
      const densityLimit = window.matchMedia('(pointer: coarse)').matches ? 1.75 : 2.5;
      const maxDpr = Math.max(1, Math.floor(Math.min(pixelBudgetDpr, densityLimit) * 4) / 4);
      setStageSizeCss((prev) => (
        prev && prev.w === w && prev.h === h && prev.maxDpr === maxDpr ? prev : { w, h, maxDpr }
      ));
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
          dpr={[1, stageSizeCss?.maxDpr ?? 1.75]}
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
          />
        </Canvas>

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

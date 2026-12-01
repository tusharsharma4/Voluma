import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { ContactShadows, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { BookEntry, BookPage, ReadingTheme } from '../types/book';
import {
  createHeadbandTexture,
  createLinenBumpMap,
  createPageBlockEdgeTexture,
  createPaperSurfaceMaps,
  PageTexturePool,
  THEME_PALETTES,
} from './pageTexture';

const PAGE_W = 2.08;
const PAGE_H = 2.94;
const COVER_OVERHANG = 0.052;
const COVER_W = PAGE_W + COVER_OVERHANG;
const COVER_H = PAGE_H + COVER_OVERHANG * 2;
const BOARD_T = 0.044;
const SPINE_GAP = 0.012;
const SPINE_W = 0.28;
const STACK_MAX_T = 0.145;
const FLIP_DURATION_SEC = 0.5;
const RIFFLE_SHEET_DURATION_SEC = 0.34;
const MAX_RIFFLE_SHEETS = 5;
const TURN_ELEVATION = 0.012;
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
  isClosedCover: boolean;
  isFullView?: boolean;
  isViewLocked: boolean;
  interactionMode: 'orbit' | 'pan';
  resetCameraNonce: number;
  jumpNonce?: number;
  onFlipNext: () => void;
  onFlipPrev: () => void;
  onOpenFromCover: () => void;
  onCloseToCover?: () => void;
  onMagnifyChange?: (magnified: boolean) => void;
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

function easeInOutSine(t: number): number {
  return 0.5 - 0.5 * Math.cos(Math.PI * t);
}

function restingArchY(distFromSpine: number): number {
  const rise = 1 - Math.exp(-distFromSpine * 11.0);
  const taper = 1 - Math.pow(distFromSpine, 1.35);
  return rise * taper * 0.0055;
}

function createForeEdgeSkirtGeometry(side: 'left' | 'right'): THREE.BufferGeometry {
  const halfZ = PAGE_H / 2;
  const xDir = side === 'right' ? 1 : -1;
  const steps: Array<[number, number]> = [
    [0.0, 1.0],
    [0.36, 0.72],
    [0.72, 0.38],
    [1.0, 0.0],
  ];

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < steps.length - 1; i++) {
    const [x0, y0] = steps[i]!;
    const [x1, y1] = steps[i + 1]!;
    const base = positions.length / 3;

    positions.push(
      x0 * xDir, y0, -halfZ,
      x0 * xDir, y0, halfZ,
      x1 * xDir, y1, halfZ,
      x1 * xDir, y1, -halfZ
    );
    uvs.push(
      0, (1 - y0) * 1.4,
      1, (1 - y0) * 1.4,
      1, (1 - y1) * 1.4,
      0, (1 - y1) * 1.4
    );

    if (side === 'right') {
      indices.push(base, base + 1, base + 3, base + 1, base + 2, base + 3);
    } else {
      indices.push(base, base + 3, base + 1, base + 3, base + 2, base + 1);
    }
  }

  const capBase = positions.length / 3;
  positions.push(
    0, 0, -halfZ,
    0, 1, -halfZ,
    xDir, 0, -halfZ,
    0, 0, halfZ,
    0, 1, halfZ,
    xDir, 0, halfZ
  );
  uvs.push(0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0);
  if (side === 'right') {
    indices.push(capBase, capBase + 1, capBase + 2);
    indices.push(capBase + 3, capBase + 5, capBase + 4);
  } else {
    indices.push(capBase, capBase + 2, capBase + 1);
    indices.push(capBase + 3, capBase + 4, capBase + 5);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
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

function createCurvedRestingPageGeometry(side: 'left' | 'right'): THREE.BufferGeometry {
  const segX = 32;
  const segZ = 2;
  const geo = new THREE.PlaneGeometry(PAGE_W, PAGE_H, segX, segZ);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const localX = pos.getX(i);
    const u = (localX + PAGE_W / 2) / PAGE_W;
    const distFromSpine = side === 'right' ? u : 1 - u;

    const worldX = side === 'right' ? u * PAGE_W : (u - 1) * PAGE_W;
    pos.setX(i, worldX);
    pos.setY(i, restingArchY(distFromSpine));
  }

  geo.computeVertexNormals();
  return geo;
}

function createPageArchFillGeometry(side: 'left' | 'right'): THREE.BufferGeometry {
  const segX = 32;
  const halfZ = PAGE_H / 2;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (const zSign of [-1, 1]) {
    const z = zSign * halfZ;
    const baseVertex = positions.length / 3;
    for (let i = 0; i <= segX; i++) {
      const dist = i / segX;
      const x = side === 'right' ? dist * PAGE_W : -dist * PAGE_W;
      const yTop = restingArchY(dist);
      positions.push(x, 0, z);
      uvs.push(dist, 0);
      positions.push(x, yTop, z);
      uvs.push(dist, yTop * 4);
    }

    for (let i = 0; i < segX; i++) {
      const a = baseVertex + i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      const flipWinding = (side === 'right' && zSign < 0) || (side === 'left' && zSign > 0);
      if (flipWinding) {
        indices.push(a, c, b, b, c, d);
      } else {
        indices.push(a, b, c, b, d, c);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createSilkRibbonGeometry(): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.032, PAGE_H * 0.44),
    new THREE.Vector3(0.015, 0.014, PAGE_H * 0.505),
    new THREE.Vector3(0.055, -0.024, PAGE_H * 0.545),
    new THREE.Vector3(0.115, -BOARD_T + 0.005, PAGE_H * 0.615),
    new THREE.Vector3(0.185, -BOARD_T + 0.004, PAGE_H * 0.695),
  ]);

  const segments = 24;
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

function createFlippingGeometryPair(segX = 28, segZ = 28): {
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

  for (let i = 0; i < pos.count; i++) {
    const u = (pos.getX(i) + PAGE_W / 2) / PAGE_W;
    baseU[i] = u;
    baseZ[i] = pos.getZ(i);
    pos.setX(i, u * PAGE_W);
    (backGeo.attributes.position as THREE.BufferAttribute).setX(i, u * PAGE_W);
  }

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
  // Diagonal dog-ear tilt during initial corner peel, leveling cleanly to straight cylindrical sweep by mid-turn
  const pSweep = Math.min(1, p / 0.96);
  const alpha = 0.36 * Math.pow(Math.max(0, 1 - pSweep / 0.62), 1.65);
  const cosA = Math.cos(alpha);
  const sinA = Math.sin(alpha);
  const nx = dirSign * cosA;
  const nz = zSign * sinA;

  // Fold sweep distance settles cleanly by 96% progress so turning leaves never stall as a left sliver
  const sCornerNow = PAGE_W * cosA + PAGE_H * 0.5 * sinA;
  const foldDist = sCornerNow * (1 - Math.pow(pSweep, 0.92));

  // Compact cylindrical paper curl radius so turning leaves stay smoothly inside the viewport
  const curlRadius = 0.21 * Math.sin(Math.PI * pSweep);
  const curlArcLen = Math.PI * curlRadius;
  const drapeWeight = THREE.MathUtils.smoothstep(pSweep, 0.4, 0.95);
  const maxDrapeLen = PAGE_W * 0.82;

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
        stackBlend = (s / curlArcLen) * 0.45 * drapeWeight;
      } else {
        const sRem = s - curlArcLen;
        alongN = -sRem;
        const drapeRatio = THREE.MathUtils.clamp(sRem / maxDrapeLen, 0, 1);
        const drapeFactor = 1 - drapeWeight * (0.5 - 0.5 * Math.cos(Math.PI * drapeRatio));
        curlLiftY = 2 * curlRadius * drapeFactor;
        stackBlend = THREE.MathUtils.lerp(0.45, 1, drapeRatio) * drapeWeight;
      }

      px = foldOriginX + alongN * nx;
      pz = THREE.MathUtils.clamp(foldOriginZ + alongN * nz, -PAGE_H * 0.515, PAGE_H * 0.515);
    }

    const startArch = restingArchY(u);
    const localU = THREE.MathUtils.clamp(Math.abs(px) / PAGE_W, 0, 1);
    const destArch = restingArchY(localU);

    let py: number;
    if (s <= 0 || p <= 0.0001) {
      py = startBaseY + startArch + TURN_ELEVATION + layerOffsetY;
    } else if (p >= 0.9999) {
      py = endBaseY + startArch + TURN_ELEVATION + layerOffsetY;
    } else {
      const targetBase = THREE.MathUtils.lerp(startBaseY, endBaseY, stackBlend);
      const targetArch = THREE.MathUtils.lerp(startArch, destArch, stackBlend);
      const rawY = targetBase + targetArch + curlLiftY + TURN_ELEVATION + layerOffsetY;

      // Only guard lifted/peeling vertices against whichever stack half they are currently above
      const onStartSide = isFromLeft ? px <= 0 : px >= 0;
      const floorBase = onStartSide
        ? Math.max(startBaseY, endBaseY * THREE.MathUtils.smoothstep(stackBlend, 0.35, 0.85))
        : endBaseY;
      const minSafeY = floorBase + destArch + TURN_ELEVATION * 0.8 + layerOffsetY;
      py = Math.max(rawY, minSafeY);
    }

    frontPos.setXYZ(i, px, py, pz);
  }

  frontPos.needsUpdate = true;
  frontGeo.computeVertexNormals();

  // Separate front & back faces along normals; backGeo keeps +frontNorm because Three.js BackSide flips gl_FrontFacing normals in the shader
  const frontNorm = frontGeo.attributes.normal as THREE.BufferAttribute;
  const backNorm = backGeo.attributes.normal as THREE.BufferAttribute;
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
  }

  frontPos.needsUpdate = true;
  backPos.needsUpdate = true;
  backNorm.needsUpdate = true;
}

interface BookSceneProps extends Book3DProps {
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
  onHoverCursorChange?: (pointerCursor: boolean) => void;
}

const DESK_CAM_POS = [0, 8.2, 0.06] as const;
const ANGLED_CAM_POS = [0, 6.4, 3.8] as const;

function getCameraVectors(
  cameraView: 'desk' | 'angled',
  isClosedCover: boolean,
  distanceScale: number
): { pos: THREE.Vector3; target: THREE.Vector3 } {
  const targetX = isClosedCover ? 1.02 : 0;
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
  isClosedCover,
  isFullView = false,
  isViewLocked,
  interactionMode,
  resetCameraNonce,
  jumpNonce = 0,
  onFlipNext,
  onFlipPrev,
  onOpenFromCover,
  onMagnifyChange,
  onHoverCursorChange,
  controlsRef,
}: BookSceneProps) {
  const { camera, size, gl } = useThree();
  const rootGroupRef = useRef<THREE.Group>(null);
  const frontBoardGroupRef = useRef<THREE.Group>(null);
  const leftPageMeshRef = useRef<THREE.Mesh>(null);
  const leftStackMeshRef = useRef<THREE.Group>(null);
  const leftArchFillMeshRef = useRef<THREE.Mesh>(null);
  const turningGroupRef = useRef<THREE.Group>(null);
  const staticLeftMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const staticRightMatRef = useRef<THREE.MeshStandardMaterial>(null);
  const flipFrontMatRefs = useRef<Array<THREE.MeshStandardMaterial | null>>([]);
  const flipBackMatRefs = useRef<Array<THREE.MeshStandardMaterial | null>>([]);

  const pointerDownPos = useRef<{ x: number; y: number } | null>(null);
  const clickTimerRef = useRef<number | null>(null);
  const magnifiedSideRef = useRef<'left' | 'right' | null>(null);
  const isViewLockedRef = useRef(isViewLocked);
  isViewLockedRef.current = isViewLocked;
  const suppressNextClickRef = useRef(false);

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

  const texturePool = useMemo(
    () =>
      new PageTexturePool(book, {
        pdfDocument,
        maxAnisotropy,
        maxTextureSize,
        onTextureUpdated: () => setTextureTick((v) => v + 1),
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

  const edgeTexture = useMemo(
    () => createPageBlockEdgeTexture(theme, maxAnisotropy),
    [theme, maxAnisotropy]
  );
  const paperMaps = useMemo(() => createPaperSurfaceMaps(maxAnisotropy), [maxAnisotropy]);
  const linenBumpMap = useMemo(() => createLinenBumpMap(maxAnisotropy), [maxAnisotropy]);
  const headbandTexture = useMemo(
    () => createHeadbandTexture(book.accentColor, maxAnisotropy),
    [book.accentColor, maxAnisotropy]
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

  const leftRestingGeo = useMemo(() => createCurvedRestingPageGeometry('left'), []);
  const rightRestingGeo = useMemo(() => createCurvedRestingPageGeometry('right'), []);
  const leftArchFillGeo = useMemo(() => createPageArchFillGeometry('left'), []);
  const rightArchFillGeo = useMemo(() => createPageArchFillGeometry('right'), []);
  const leftForeEdgeGeo = useMemo(() => createForeEdgeSkirtGeometry('left'), []);
  const rightForeEdgeGeo = useMemo(() => createForeEdgeSkirtGeometry('right'), []);
  const ribbonGeo = useMemo(() => createSilkRibbonGeometry(), []);
  const frontCoverOverlayGeo = useMemo(() => createOuterCoverOverlayGeometry('front'), []);
  const backCoverOverlayGeo = useMemo(() => createOuterCoverOverlayGeometry('back'), []);
  const flipGeoPairs = useMemo(
    () => [
      createFlippingGeometryPair(26, 20),
      ...Array.from({ length: MAX_RIFFLE_SHEETS - 1 }, () =>
        createFlippingGeometryPair(18, 12)
      ),
    ],
    []
  );

  useEffect(() => {
    return () => {
      leftRestingGeo.dispose();
      rightRestingGeo.dispose();
      leftArchFillGeo.dispose();
      rightArchFillGeo.dispose();
      leftForeEdgeGeo.dispose();
      rightForeEdgeGeo.dispose();
      ribbonGeo.dispose();
      frontCoverOverlayGeo.dispose();
      backCoverOverlayGeo.dispose();
      flipGeoPairs.forEach((pair) => {
        pair.frontGeo.dispose();
        pair.backGeo.dispose();
      });
    };
  }, [
    leftRestingGeo,
    rightRestingGeo,
    leftArchFillGeo,
    rightArchFillGeo,
    leftForeEdgeGeo,
    rightForeEdgeGeo,
    ribbonGeo,
    frontCoverOverlayGeo,
    backCoverOverlayGeo,
    flipGeoPairs,
  ]);

  const targetCameraDist = useMemo(() => {
    const aspect = size.width / Math.max(1, size.height);
    const fovDeg = (camera as THREE.PerspectiveCamera).fov || 26;
    const vTan = Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5));
    const hTan = vTan * Math.max(0.35, aspect);
    const halfBookW = isClosedCover ? 1.12 : 2.18;
    const halfBookH = 1.54;
    if (isFullView && !isClosedCover) {
      const fullW = (halfBookW * 1.02) / hTan;
      const fullH = (halfBookH * 1.05) / vTan;
      return Math.max(4.5, fullW, fullH);
    }
    const widthMargin = cameraView === 'desk' ? 1.04 : 1.08;
    const heightMargin = cameraView === 'desk' ? 1.05 : 1.1;
    const neededW = (halfBookW * widthMargin) / hTan;
    const neededH = (halfBookH * heightMargin) / vTan;
    return Math.max(4.5, neededW, neededH);
  }, [camera, size.width, size.height, isClosedCover, isFullView, cameraView]);

  const desiredCamPosRef = useRef(
    new THREE.Vector3(DESK_CAM_POS[0], DESK_CAM_POS[1], DESK_CAM_POS[2])
  );
  const desiredTargetRef = useRef(new THREE.Vector3(0, 0.04, 0));
  const isCameraLerpingRef = useRef(false);
  const prevImmediateCamKeyRef = useRef('');

  useEffect(() => {
    magnifiedSideRef.current = null;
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
      distanceScale
    );

    const resizeOrResetKey = `${size.width}x${size.height}:${resetCameraNonce}:${book.id}`;
    const shouldSnap = prevImmediateCamKeyRef.current !== resizeOrResetKey;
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
    isClosedCover,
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
      const clampedX = THREE.MathUtils.clamp(prevX, -2.35, 2.35);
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
    [camera, controlsRef]
  );

  useEffect(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    if (interactionMode === 'pan') {
      controls.mouseButtons = {
        LEFT: THREE.MOUSE.PAN,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: THREE.MOUSE.ROTATE,
      };
      controls.touches = {
        ONE: THREE.TOUCH.PAN,
        TWO: THREE.TOUCH.DOLLY_ROTATE,
      };
    } else {
      controls.mouseButtons = {
        LEFT: THREE.MOUSE.ROTATE,
        MIDDLE: THREE.MOUSE.PAN,
        RIGHT: THREE.MOUSE.PAN,
      };
      controls.touches = {
        ONE: THREE.TOUCH.ROTATE,
        TWO: THREE.TOUCH.DOLLY_PAN,
      };
    }
  }, [interactionMode, controlsRef]);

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

  const isPaperDesk = theme === 'paper' && cameraView === 'desk' && !isClosedCover;

  const getStackHeights = (spread: number) => {
    const ratio = totalSpreads > 1 ? spread / (totalSpreads - 1) : 0;
    const maxT = isPaperDesk ? 0.115 : STACK_MAX_T;
    const minT = isPaperDesk ? 0.01 : 0.016;
    const leftH =
      spread === 0 ? 0.004 : Math.max(minT, maxT * (0.08 + 0.92 * ratio));
    const rightH =
      spread >= totalSpreads - 1 ? minT : Math.max(minT, maxT * (0.08 + 0.92 * (1 - ratio)));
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
    if (sheetCount <= 1) {
      const linearT = THREE.MathUtils.clamp(elapsed / safeDur, 0, 1);
      const t = easeInOutSine(linearT);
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
      const rawT = easeInOutSine(THREE.MathUtils.clamp((elapsed - k * stagger) / sheetDur, 0, 1));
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
        cornerOrigin,
        layerOffsetY
      );
    }

    const overallT = THREE.MathUtils.clamp(elapsed / safeDur, 0, 1);
    return direction === 'forward' ? overallT : 1 - overallT;
  };

  const prevJumpNonceRef = useRef(jumpNonce);

  useEffect(() => {
    texturePool.prewarmSpread(pages, currentSpread, theme, fontScale);
    if (renderFlipState.active || renderPeelState.active) {
      return;
    }
    texturePool.pruneOutsideSpreadWindow(currentSpread, theme, fontScale);
    const timer = window.setTimeout(() => {
      if (flipRef.current.active) return;
      if (currentSpread + 1 < totalSpreads) {
        texturePool.prewarmSpread(pages, currentSpread + 1, theme, fontScale);
      }
      if (currentSpread - 1 >= 0) {
        texturePool.prewarmSpread(pages, currentSpread - 1, theme, fontScale);
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [
    texturePool,
    pages,
    currentSpread,
    totalSpreads,
    theme,
    fontScale,
    renderFlipState.active,
    renderPeelState.active,
  ]);

  useLayoutEffect(() => {
    const startFlipAnimation = (from: number, to: number, isJump: boolean) => {
      const delta = Math.abs(to - from);
      const direction: 'forward' | 'backward' = to > from ? 'forward' : 'backward';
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
        ((direction === 'forward' && activePeel.side === 'right' && activePeel.fromSpread === from) ||
          (direction === 'backward' && activePeel.side === 'left' && activePeel.toSpread === from));

      const initialOffset = hasLivePeel
        ? activePeel.currentProgress
        : direction === 'forward'
          ? 0
          : 1;
      const cornerOrigin: CornerOrigin = hasLivePeel
        ? activePeel.cornerOrigin
        : preferredCornerRef.current.startsWith(direction === 'forward' ? 'bottom-right' : 'bottom-left') ||
            preferredCornerRef.current.startsWith(direction === 'forward' ? 'top-right' : 'top-left')
          ? preferredCornerRef.current
          : direction === 'forward'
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
          : direction === 'forward'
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

      texturePool.prewarmSpread(pages, from, theme, fontScale);
      texturePool.prewarmSpread(pages, to, theme, fontScale);

      const initialProgress = applyRiffleFrame(
        0,
        duration,
        sheetCount,
        direction,
        cornerOrigin,
        startRightH,
        endLeftH,
        initialOffset
      );

      flipRef.current = {
        active: true,
        direction,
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
        direction,
        sheetCount,
      });
    };

    const isExplicitJump = jumpNonce !== prevJumpNonceRef.current;
    prevJumpNonceRef.current = jumpNonce;

    if (isExplicitJump) {
      const from = flipRef.current.active
        ? flipRef.current.toSpread
        : settledSpreadRef.current;

      if (from === currentSpread || isClosedCover) {
        flipRef.current.active = false;
        settledSpreadRef.current = currentSpread;
        if (turningGroupRef.current) {
          turningGroupRef.current.visible = false;
        }
        texturePool.prewarmSpread(pages, currentSpread, theme, fontScale);
        setRenderFlipState({
          active: false,
          settledSpread: currentSpread,
          fromSpread: currentSpread,
          toSpread: currentSpread,
          direction: 'forward',
          sheetCount: 1,
        });
        return;
      }

      startFlipAnimation(from, currentSpread, true);
      return;
    }

    if (flipRef.current.active) {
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
    texturePool,
    flipGeoPairs,
    totalSpreads,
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
        onFlipNext();
      } else if (drag.side === 'left' && 1 - progressNow >= 0.28) {
        preferredCornerRef.current = drag.cornerOrigin;
        onFlipPrev();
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
  let staticLeftIdx = activeSpread * 2 - 1;
  let staticRightIdx = activeSpread * 2;
  let flipFrontIdx = activeSpread * 2;
  let flipBackIdx = activeSpread * 2 - 1;

  if (renderFlipState.active) {
    if (renderFlipState.direction === 'forward') {
      staticLeftIdx = renderFlipState.fromSpread * 2 - 1;
      staticRightIdx = renderFlipState.toSpread * 2;
      flipFrontIdx = renderFlipState.fromSpread * 2;
      flipBackIdx = renderFlipState.toSpread * 2 - 1;
    } else {
      staticLeftIdx = renderFlipState.toSpread * 2 - 1;
      staticRightIdx = renderFlipState.fromSpread * 2;
      flipFrontIdx = renderFlipState.toSpread * 2;
      flipBackIdx = renderFlipState.fromSpread * 2 - 1;
    }
  } else if (renderPeelState.active) {
    if (renderPeelState.side === 'right') {
      staticLeftIdx = renderPeelState.fromSpread * 2 - 1;
      staticRightIdx = renderPeelState.toSpread * 2;
      flipFrontIdx = renderPeelState.fromSpread * 2;
      flipBackIdx = renderPeelState.toSpread * 2 - 1;
    } else {
      staticLeftIdx = renderPeelState.fromSpread * 2 - 1;
      staticRightIdx = renderPeelState.toSpread * 2;
      flipFrontIdx = renderPeelState.fromSpread * 2;
      flipBackIdx = renderPeelState.toSpread * 2 - 1;
    }
  }

  const staticLeftTex = texturePool.getPageTexture(pages, staticLeftIdx, 'left', theme, fontScale);
  const staticRightTex = texturePool.getPageTexture(pages, staticRightIdx, 'right', theme, fontScale);
  const blankLeftTex = texturePool.getBlankSpreadPageTexture(theme, 'left');
  const blankRightTex = texturePool.getBlankSpreadPageTexture(theme, 'right');

  const riffleSheetTextures = useMemo(() => {
    const count = renderFlipState.active ? renderFlipState.sheetCount : 1;
    if (!renderFlipState.active && !renderPeelState.active) {
      return [{ front: staticRightTex, back: staticLeftTex }];
    }
    const startRightTex = texturePool.getPageTexture(pages, flipFrontIdx, 'right', theme, fontScale);
    const destLeftTex = texturePool.getPageTexture(pages, flipBackIdx, 'left', theme, fontScale);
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
    blankRightTex,
    blankLeftTex,
  ]);

  const { leftH: leftStackH, rightH: rightStackH } = getStackHeights(
    renderFlipState.active ? renderFlipState.toSpread : activeSpread
  );

  useFrame((_, rawDelta) => {
    const delta = Math.min(rawDelta, 0.05);

    if (entranceRef.current < 1) {
      entranceRef.current = Math.min(1, entranceRef.current + delta / 0.65);
    }
    const e = easeOutCubic(entranceRef.current);
    if (rootGroupRef.current) {
      const scale = THREE.MathUtils.lerp(0.55, 1.0, e);
      rootGroupRef.current.scale.setScalar(scale);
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

    const targetCoverAngle = isClosedCover ? Math.PI : 0;
    coverAngleRef.current = THREE.MathUtils.lerp(
      coverAngleRef.current,
      targetCoverAngle,
      1 - Math.exp(-delta * 9.0)
    );
    if (Math.abs(targetCoverAngle - coverAngleRef.current) < 0.002) {
      coverAngleRef.current = targetCoverAngle;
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
    if (leftArchFillMeshRef.current) {
      leftArchFillMeshRef.current.visible = leftVisible;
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

      if (flip.elapsed >= flip.duration) {
        const completedTo = flip.toSpread;
        const completedDir = flip.direction;
        flip.active = false;
        settledSpreadRef.current = completedTo;

        if (completedDir === 'forward' && staticLeftMatRef.current) {
          staticLeftMatRef.current.map = texturePool.getPageTexture(
            pages,
            completedTo * 2 - 1,
            'left',
            theme,
            fontScale
          );
          staticLeftMatRef.current.needsUpdate = true;
        } else if (completedDir === 'backward' && staticRightMatRef.current) {
          staticRightMatRef.current.map = texturePool.getPageTexture(
            pages,
            completedTo * 2,
            'right',
            theme,
            fontScale
          );
          staticRightMatRef.current.needsUpdate = true;
        }

        const desired = desiredSpreadRef.current;
        if (desired !== completedTo && Math.abs(desired - completedTo) === 1 && !isClosedCover) {
          const nextDir = desired > completedTo ? 'forward' : 'backward';
          const nextCorner: CornerOrigin = nextDir === 'forward' ? 'bottom-right' : 'bottom-left';
          const nextStacks = getStackHeights(desired);
          const curStacks = getStackHeights(completedTo);
          const qStaticLeftIdx = nextDir === 'forward' ? completedTo * 2 - 1 : desired * 2 - 1;
          const qStaticRightIdx = nextDir === 'forward' ? desired * 2 : completedTo * 2;
          const qFlipFrontIdx = nextDir === 'forward' ? completedTo * 2 : desired * 2;
          const qFlipBackIdx = nextDir === 'forward' ? desired * 2 - 1 : completedTo * 2 - 1;
          if (staticLeftMatRef.current) {
            staticLeftMatRef.current.map = texturePool.getPageTexture(
              pages,
              qStaticLeftIdx,
              'left',
              theme,
              fontScale
            );
            staticLeftMatRef.current.needsUpdate = true;
          }
          if (staticRightMatRef.current) {
            staticRightMatRef.current.map = texturePool.getPageTexture(
              pages,
              qStaticRightIdx,
              'right',
              theme,
              fontScale
            );
            staticRightMatRef.current.needsUpdate = true;
          }
          if (flipFrontMatRefs.current[0]) {
            flipFrontMatRefs.current[0].map = texturePool.getPageTexture(
              pages,
              qFlipFrontIdx,
              'right',
              theme,
              fontScale
            );
            flipFrontMatRefs.current[0].needsUpdate = true;
          }
          if (flipBackMatRefs.current[0]) {
            flipBackMatRefs.current[0].map = texturePool.getPageTexture(
              pages,
              qFlipBackIdx,
              'left',
              theme,
              fontScale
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
      const pair = flipGeoPairs[0]!;
      deformFlippingPair(
        pair.frontGeo,
        pair.backGeo,
        pair.baseU,
        pair.baseZ,
        peel.currentProgress,
        Math.max(fromRightH, toRightH),
        Math.max(fromLeftH, toLeftH),
        peel.cornerOrigin,
        0
      );

      // Snap-back settle check
      const restProg = peel.side === 'right' ? 0 : 1;
      if (peel.mode === 'snap-back' && Math.abs(peel.currentProgress - restProg) < 0.005) {
        peel.mode = 'idle';
        peel.currentProgress = restProg;
        if (turningGroupRef.current) {
          turningGroupRef.current.visible = false;
        }
        // Synchronously restore static page textures to current settled spread
        const cur = settledSpreadRef.current;
        if (staticLeftMatRef.current) {
          staticLeftMatRef.current.map = texturePool.getPageTexture(
            pages,
            cur * 2 - 1,
            'left',
            theme,
            fontScale
          );
          staticLeftMatRef.current.needsUpdate = true;
        }
        if (staticRightMatRef.current) {
          staticRightMatRef.current.map = texturePool.getPageTexture(
            pages,
            cur * 2,
            'right',
            theme,
            fontScale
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
  const endpaperTex = texturePool.getEndpaperTexture(theme);

  const activateHoverPeel = (side: 'left' | 'right', cornerOrigin: CornerOrigin) => {
    if (isClosedCover || flipRef.current.active || dragRef.current.active) return;
    if (magnifiedSideRef.current) return;

    const cur = settledSpreadRef.current;
    if (side === 'right' && cur >= totalSpreads - 1) return;
    if (side === 'left' && cur <= 0) return;

    const fromSpread = side === 'right' ? cur : cur - 1;
    const toSpread = side === 'right' ? cur + 1 : cur;
    preferredCornerRef.current = cornerOrigin;

    const peel = peelRef.current;
    const targetProg = side === 'right' ? HOVER_PEEL_AMOUNT : 1 - HOVER_PEEL_AMOUNT;
    const needsSetup =
      peel.mode === 'idle' || peel.side !== side || peel.fromSpread !== fromSpread;

    if (needsSetup) {
      peel.currentProgress = side === 'right' ? 0 : 1;
      texturePool.prewarmSpread(pages, fromSpread, theme, fontScale);
      texturePool.prewarmSpread(pages, toSpread, theme, fontScale);
      const { leftH: fromLeftH, rightH: fromRightH } = getStackHeights(fromSpread);
      const { leftH: toLeftH, rightH: toRightH } = getStackHeights(toSpread);
      const pair = flipGeoPairs[0]!;
      deformFlippingPair(
        pair.frontGeo,
        pair.backGeo,
        pair.baseU,
        pair.baseZ,
        peel.currentProgress,
        Math.max(fromRightH, toRightH),
        Math.max(fromLeftH, toLeftH),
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
    if (dragRef.current.active || flipRef.current.active) return;
    const peel = peelRef.current;
    if (peel.mode === 'hover') {
      peel.mode = 'snap-back';
      peel.targetProgress = peel.side === 'right' ? 0 : 1;
    }
  };

  const handlePagePointerMove = (side: 'left' | 'right', e: ThreeEvent<PointerEvent>) => {
    if (isClosedCover || flipRef.current.active || dragRef.current.active) return;
    const uFromSpine =
      side === 'right'
        ? THREE.MathUtils.clamp(e.point.x / PAGE_W, 0, 1)
        : THREE.MathUtils.clamp(-e.point.x / PAGE_W, 0, 1);

    const canTurn =
      (side === 'right' && settledSpreadRef.current < totalSpreads - 1) ||
      (side === 'left' && settledSpreadRef.current > 0);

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

    const uFromSpine =
      side === 'right'
        ? THREE.MathUtils.clamp(e.point.x / PAGE_W, 0, 1)
        : THREE.MathUtils.clamp(-e.point.x / PAGE_W, 0, 1);

    const canTurn =
      (side === 'right' && settledSpreadRef.current < totalSpreads - 1) ||
      (side === 'left' && settledSpreadRef.current > 0);

    // Grabbing outer 32% margin/corner initiates interactive corner-peel drag
    if (canTurn && uFromSpine >= 0.68 && interactionMode === 'orbit' && !magnifiedSideRef.current) {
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
      const fromSpread = side === 'right' ? cur : cur - 1;
      const toSpread = side === 'right' ? cur + 1 : cur;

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
    if (suppressNextClickRef.current || !pointerDownPos.current) return false;
    const dx = e.clientX - pointerDownPos.current.x;
    const dy = e.clientY - pointerDownPos.current.y;
    return Math.hypot(dx, dy) < 12;
  };

  const handleLeftPageClick = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (!isClickGesture(e)) return;
    if (isClosedCover) {
      onOpenFromCover();
      return;
    }
    preferredCornerRef.current = e.point.z >= 0 ? 'bottom-left' : 'top-left';
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
    const uFromSpine = THREE.MathUtils.clamp(-e.point.x / PAGE_W, 0, 1);
    if (uFromSpine >= 0.55) {
      onFlipPrev();
      return;
    }
    clickTimerRef.current = window.setTimeout(() => {
      clickTimerRef.current = null;
      onFlipPrev();
    }, 120);
  };

  const handleRightPageClick = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (!isClickGesture(e)) return;
    if (isClosedCover) {
      onOpenFromCover();
      return;
    }
    preferredCornerRef.current = e.point.z >= 0 ? 'bottom-right' : 'top-right';
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
    const uFromSpine = THREE.MathUtils.clamp(e.point.x / PAGE_W, 0, 1);
    if (uFromSpine >= 0.55) {
      onFlipNext();
      return;
    }
    clickTimerRef.current = window.setTimeout(() => {
      clickTimerRef.current = null;
      onFlipNext();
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
      onMagnifyChange?.(false);
      const baseDist =
        cameraView === 'desk'
          ? Math.hypot(DESK_CAM_POS[1], DESK_CAM_POS[2])
          : Math.hypot(ANGLED_CAM_POS[1], ANGLED_CAM_POS[2]);
      const distanceScale = targetCameraDist / baseDist;
      const { pos, target } = getCameraVectors(cameraView, false, distanceScale);
      desiredCamPosRef.current.copy(pos);
      desiredTargetRef.current.copy(target);
      isCameraLerpingRef.current = true;
      return;
    }

    magnifiedSideRef.current = side;
    onMagnifyChange?.(true);
    const focusX = side === 'left' ? -1.04 : 1.04;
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
  const boardEdgeColor = isPaperDesk ? '#8F9297' : book.accentColor;

  const frontBoardMaterials = useMemo(() => {
    const edgeMat = new THREE.MeshStandardMaterial({
      color: boardEdgeColor,
      bumpMap: isPaperDesk ? undefined : linenBumpMap,
      bumpScale: isPaperDesk ? 0 : 0.01,
      roughness: 0.85,
      metalness: 0.04,
      envMapIntensity: 0.15,
    });
    const innerEndpaperMat = isPaperDesk
      ? edgeMat
      : new THREE.MeshStandardMaterial({
          map: endpaperTex,
          bumpMap: paperMaps.bumpMap,
          bumpScale: 0.003,
          roughness: 0.92,
          metalness: 0.0,
          envMapIntensity: 0.15,
          toneMapped: false,
        });
    return [edgeMat, edgeMat, innerEndpaperMat, edgeMat, edgeMat, edgeMat];
  }, [boardEdgeColor, endpaperTex, linenBumpMap, paperMaps.bumpMap, isPaperDesk]);

  const backBoardMaterials = useMemo(() => {
    const edgeMat = new THREE.MeshStandardMaterial({
      color: boardEdgeColor,
      bumpMap: isPaperDesk ? undefined : linenBumpMap,
      bumpScale: isPaperDesk ? 0 : 0.01,
      roughness: 0.85,
      metalness: 0.04,
      envMapIntensity: 0.15,
    });
    const innerMat = isPaperDesk
      ? edgeMat
      : new THREE.MeshStandardMaterial({
          color: palette.paperEdge,
          bumpMap: paperMaps.bumpMap,
          bumpScale: 0.003,
          roughness: 0.92,
          metalness: 0.0,
          envMapIntensity: 0.15,
          toneMapped: false,
        });
    return [edgeMat, edgeMat, innerMat, edgeMat, edgeMat, edgeMat];
  }, [boardEdgeColor, palette.paperEdge, linenBumpMap, paperMaps.bumpMap, isPaperDesk]);

  const stackBlockMaterials = useMemo(() => {
    const sideMat = new THREE.MeshStandardMaterial({
      map: edgeTexture,
      roughness: 0.92,
      metalness: 0.0,
      envMapIntensity: 0.15,
      toneMapped: false,
    });
    const hiddenTopMat = new THREE.MeshBasicMaterial({ visible: false });
    return [sideMat, sideMat, hiddenTopMat, sideMat, sideMat, sideMat];
  }, [edgeTexture]);

  const stackLedgeMaterials = useMemo(() => {
    const edgeMat = new THREE.MeshStandardMaterial({
      color: palette.paperEdge,
      roughness: 0.97,
      metalness: 0.0,
    });
    const hiddenTopMat = new THREE.MeshBasicMaterial({ visible: false });
    return [edgeMat, edgeMat, hiddenTopMat, edgeMat, edgeMat, edgeMat];
  }, [palette.paperEdge]);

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

  useEffect(() => {
    return () => {
      stackLedgeMaterials[0]?.dispose();
      stackLedgeMaterials[2]?.dispose();
    };
  }, [stackLedgeMaterials]);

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

  const gutterBridgeH = Math.max(0.004, Math.min(leftStackH, rightStackH));
  const gutterCreaseTop = Math.max(leftStackH, rightStackH) + 0.0008;
  const leftSplayW = Math.min(0.023, 0.004 + leftStackH * 0.16);
  const rightSplayW = isClosedCover ? 0 : Math.min(0.023, 0.004 + rightStackH * 0.16);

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
        {/* Hinged Front Hardcover Board */}
        <group ref={frontBoardGroupRef} position={[0, 0, 0]}>
          <mesh
            position={[-(COVER_W / 2) - SPINE_GAP, -BOARD_T / 2, 0]}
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
            <boxGeometry args={[COVER_W, BOARD_T, COVER_H]} />
          </mesh>

          <mesh
            geometry={frontCoverOverlayGeo}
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
              bumpMap={linenBumpMap}
              bumpScale={0.006}
              roughness={0.78}
              metalness={0.03}
            />
          </mesh>

          {!isClosedCover && (
            <group ref={leftStackMeshRef} visible>
              <mesh
                position={[-(PAGE_W / 2), Math.max(0.002, leftStackH - 0.004) / 2, 0]}
                castShadow
                receiveShadow
                material={stackBlockMaterials}
              >
                <boxGeometry args={[PAGE_W, Math.max(0.004, leftStackH - 0.004), PAGE_H]} />
              </mesh>
              <mesh
                geometry={leftForeEdgeGeo}
                position={[-PAGE_W, 0, 0]}
                scale={[leftSplayW, Math.max(0.004, leftStackH - 0.003), 1]}
                castShadow
                receiveShadow
                material={stackBlockMaterials[0]}
              />
              {!isPaperDesk && (
                <>
                  <mesh
                    position={[-(PAGE_W / 2) - 0.004, Math.max(0.002, leftStackH - 0.006), 0]}
                    material={stackLedgeMaterials}
                  >
                    <boxGeometry args={[PAGE_W + 0.008, 0.003, PAGE_H + 0.004]} />
                  </mesh>
                  <mesh
                    position={[-(PAGE_W / 2) - 0.008, Math.max(0.001, leftStackH - 0.011), 0]}
                    material={stackLedgeMaterials}
                  >
                    <boxGeometry args={[PAGE_W + 0.016, 0.003, PAGE_H + 0.008]} />
                  </mesh>
                </>
              )}
            </group>
          )}

          {!isClosedCover && (
            <mesh
              ref={leftArchFillMeshRef}
              geometry={leftArchFillGeo}
              position={[0, leftStackH, 0]}
              receiveShadow
            >
              <meshStandardMaterial
                map={edgeTexture}
                roughness={0.94}
                metalness={0.0}
                envMapIntensity={0.15}
                toneMapped={false}
                side={THREE.DoubleSide}
              />
            </mesh>
          )}

          {!isClosedCover && (
            <mesh
              ref={leftPageMeshRef}
              geometry={leftRestingGeo}
              position={[0, leftStackH, 0]}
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
                roughness={0.92}
                metalness={0.0}
                envMapIntensity={0.15}
                toneMapped={false}
              />
            </mesh>
          )}
        </group>

        {/* Stationary Back Hardcover Board */}
        <mesh
          position={[COVER_W / 2 + SPINE_GAP, -BOARD_T / 2, 0]}
          castShadow
          receiveShadow
          material={backBoardMaterials}
        >
          <boxGeometry args={[COVER_W, BOARD_T, COVER_H]} />
        </mesh>

        <mesh geometry={backCoverOverlayGeo}>
          <meshStandardMaterial
            map={backOuterCoverTex}
            bumpMap={linenBumpMap}
            bumpScale={0.008}
            roughness={0.82}
            metalness={0.04}
          />
        </mesh>

        {/* Spine */}
        {isClosedCover ? (
          <mesh
            position={[SPINE_GAP - BOARD_T * 0.55, rightStackH / 2, 0]}
            rotation={[0, 0, Math.PI / 2]}
            castShadow
            receiveShadow
          >
            <boxGeometry args={[rightStackH + BOARD_T * 2 + 0.02, BOARD_T * 1.15, COVER_H]} />
            <meshStandardMaterial
              map={spineTex}
              bumpMap={linenBumpMap}
              bumpScale={0.01}
              roughness={0.82}
              metalness={0.05}
            />
          </mesh>
        ) : (
          <mesh position={[0, -BOARD_T * 0.94, 0]} castShadow receiveShadow>
            <boxGeometry args={[SPINE_W, BOARD_T * 0.45, COVER_H]} />
            <meshStandardMaterial
              color={isPaperDesk ? '#6E7279' : book.accentColor}
              bumpMap={isPaperDesk ? undefined : linenBumpMap}
              bumpScale={isPaperDesk ? 0 : 0.01}
              roughness={0.85}
              metalness={0.04}
            />
          </mesh>
        )}

        {!isClosedCover && !isPaperDesk && (
          <mesh position={[0, (gutterBridgeH - 0.006) / 2 - 0.003, 0]} receiveShadow>
            <boxGeometry args={[0.028, Math.max(0.002, gutterBridgeH - 0.006), PAGE_H - 0.02]} />
            <meshStandardMaterial color={palette.paperEdge} roughness={0.95} metalness={0.0} />
          </mesh>
        )}

        {!isClosedCover && isPaperDesk && (
          <>
            <mesh position={[0, 0.002, -COVER_H / 2 + 0.014]}>
              <boxGeometry args={[0.048, 0.016, 0.026]} />
              <meshStandardMaterial color="#4D5157" roughness={0.85} metalness={0.05} />
            </mesh>
            <mesh position={[0, 0.002, COVER_H / 2 - 0.014]}>
              <boxGeometry args={[0.048, 0.016, 0.026]} />
              <meshStandardMaterial color="#4D5157" roughness={0.85} metalness={0.05} />
            </mesh>
          </>
        )}

        {/* Crisp Physical Center Spine Binding Partition Seam */}
        {!isClosedCover && (
          <mesh position={[0, gutterCreaseTop / 2, 0]}>
            <boxGeometry args={[0.007, Math.max(0.002, gutterCreaseTop), PAGE_H - 0.004]} />
            <meshBasicMaterial
              color={theme === 'night' ? '#0C0B0A' : theme === 'sepia' ? '#8F7350' : '#A8ADB5'}
              transparent
              opacity={theme === 'night' ? 0.8 : 0.55}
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

        {/* Right stacked paper block */}
        <mesh
          position={[PAGE_W / 2, Math.max(0.002, rightStackH - 0.004) / 2, 0]}
          castShadow
          receiveShadow
          material={stackBlockMaterials}
        >
          <boxGeometry args={[PAGE_W, Math.max(0.004, rightStackH - 0.004), PAGE_H]} />
        </mesh>
        {!isClosedCover && (
          <mesh
            geometry={rightForeEdgeGeo}
            position={[PAGE_W, 0, 0]}
            scale={[rightSplayW, Math.max(0.004, rightStackH - 0.003), 1]}
            castShadow
            receiveShadow
            material={stackBlockMaterials[0]}
          />
        )}
        {!isClosedCover && !isPaperDesk && (
          <>
            <mesh
              position={[PAGE_W / 2 + 0.004, Math.max(0.002, rightStackH - 0.006), 0]}
              material={stackLedgeMaterials}
            >
              <boxGeometry args={[PAGE_W + 0.008, 0.003, PAGE_H + 0.004]} />
            </mesh>
            <mesh
              position={[PAGE_W / 2 + 0.008, Math.max(0.001, rightStackH - 0.011), 0]}
              material={stackLedgeMaterials}
            >
              <boxGeometry args={[PAGE_W + 0.016, 0.003, PAGE_H + 0.008]} />
            </mesh>
          </>
        )}
        {!isClosedCover && (
          <mesh geometry={rightArchFillGeo} position={[0, rightStackH, 0]} receiveShadow>
            <meshStandardMaterial
              map={edgeTexture}
              roughness={0.94}
              metalness={0.0}
              envMapIntensity={0.15}
              toneMapped={false}
              side={THREE.DoubleSide}
            />
          </mesh>
        )}

        {/* Layer 2: Static Right Open Page */}
        {!isClosedCover && (
          <mesh
            geometry={rightRestingGeo}
            position={[0, rightStackH, 0]}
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
              roughness={0.92}
              metalness={0.0}
              envMapIntensity={0.15}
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
                      roughness={0.92}
                      metalness={0.0}
                      envMapIntensity={0.15}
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
                      roughness={0.92}
                      metalness={0.0}
                      envMapIntensity={0.15}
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
        key={`${isClosedCover ? 'closed' : 'open'}:${isPaperDesk ? 'desk' : 'book'}`}
        frames={1}
        resolution={512}
        position={[0, -BOARD_T - 0.002, 0]}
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
        screenSpacePanning
        panSpeed={0.95}
        enableDamping
        dampingFactor={0.07}
        minDistance={1.9}
        maxDistance={Math.max(11.5, targetCameraDist * 1.65)}
        minPolarAngle={0.06}
        maxPolarAngle={isClosedCover ? Math.PI * 0.88 : Math.PI * 0.36}
        minAzimuthAngle={isClosedCover ? -Infinity : -Math.PI * 0.4}
        maxAzimuthAngle={isClosedCover ? Infinity : Math.PI * 0.4}
        onChange={clampCameraTarget}
      />
    </>
  );
}

export function Book3D(props: Book3DProps) {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const [isCornerCursor, setIsCornerCursor] = useState(false);

  const maxDpr =
    typeof window !== 'undefined' ? Math.min(Math.max(window.devicePixelRatio || 2, 1), 2.5) : 2;

  const cursorClass = isCornerCursor
    ? 'cursor-pointer'
    : props.isViewLocked
      ? 'cursor-default'
      : 'cursor-grab active:cursor-grabbing';

  return (
    <div
      className={`h-full w-full touch-none select-none ${cursorClass}`}
      style={{ touchAction: 'none' }}
    >
      <Canvas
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
      >
        <BookScene
          {...props}
          controlsRef={controlsRef}
          onHoverCursorChange={setIsCornerCursor}
        />
      </Canvas>
    </div>
  );
}

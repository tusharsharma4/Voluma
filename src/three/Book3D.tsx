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
const COVER_OVERHANG = 0.06;
const COVER_W = PAGE_W + COVER_OVERHANG;
const COVER_H = PAGE_H + COVER_OVERHANG * 2;
const BOARD_T = 0.055;
const SPINE_W = 0.28;
const STACK_MAX_T = 0.2;
const FLIP_DURATION_SEC = 0.5;
const RIFFLE_SHEET_DURATION_SEC = 0.36;
const MAX_RIFFLE_SHEETS = 5;
const TURN_ELEVATION = 0.012;

interface Book3DProps {
  book: BookEntry;
  pages: readonly BookPage[];
  pdfDocument?: PDFDocumentProxy;
  currentSpread: number;
  totalSpreads: number;
  theme: ReadingTheme;
  fontScale?: number;
  isClosedCover: boolean;
  isFullView?: boolean;
  isViewLocked: boolean;
  interactionMode: 'orbit' | 'pan';
  resetCameraNonce: number;
  jumpNonce?: number;
  onFlipNext: () => void;
  onFlipPrev: () => void;
  onOpenFromCover: () => void;
  onMagnifyChange?: (magnified: boolean) => void;
}

interface FlipState {
  active: boolean;
  direction: 'forward' | 'backward';
  progress: number;
  elapsed: number;
  duration: number;
  sheetCount: number;
  fromSpread: number;
  toSpread: number;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function easeInOutQuad(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

function restingArchY(distFromSpine: number): number {
  const rise = 1 - Math.exp(-distFromSpine * 7.5);
  const taper = 1 - Math.pow(distFromSpine, 1.35);
  return rise * taper * 0.048;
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
    const spineEdgeX = -0.02;
    const outerEdgeX = -COVER_W - 0.02;
    tl = [spineEdgeX, y, -halfH];
    tr = [outerEdgeX, y, -halfH];
    bl = [spineEdgeX, y, halfH];
    br = [outerEdgeX, y, halfH];
  } else {
    const outerEdgeX = COVER_W + 0.02;
    const spineEdgeX = 0.02;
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

/**
 * Fills the head and tail arch space under the curved top page so stacked sheet
 * layers meet the curved resting page seamlessly without any gap.
 */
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

function createFlippingGeometryPair(segX = 32, segZ = 3): {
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

function deformFlippingPair(
  frontGeo: THREE.BufferGeometry,
  backGeo: THREE.BufferGeometry,
  baseU: Float32Array,
  baseZ: Float32Array,
  progress: number,
  stackTopRightY: number,
  stackTopLeftY: number,
  layerOffsetY = 0
): void {
  const frontPos = frontGeo.attributes.position as THREE.BufferAttribute;
  const backPos = backGeo.attributes.position as THREE.BufferAttribute;

  const eased = easeInOutQuad(progress);
  const theta = eased * Math.PI;
  const sinFlip = Math.sin(eased * Math.PI);
  const baseY = THREE.MathUtils.lerp(stackTopRightY, stackTopLeftY, eased);
  const sheetHalfThickness = 0.0015;

  for (let i = 0; i < frontPos.count; i++) {
    const u = baseU[i] ?? 0;
    const z = baseZ[i] ?? 0;
    const r = u * PAGE_W;

    const curlLag = sinFlip * 0.42 * (u * u);
    const angle = Math.max(0.015 * sinFlip, Math.min(Math.PI - 0.015 * sinFlip, theta - curlLag));

    const archLift = sinFlip * Math.sin(u * Math.PI) * 0.24;
    // Preserve exact resting page curvature near t=0 and t=1 with +TURN_ELEVATION clearance so it never intersects stacks
    const restingCurve = (1 - sinFlip) * restingArchY(u);
    const nx = -Math.sin(angle);
    const ny = Math.cos(angle);

    const px = r * Math.cos(angle) + nx * archLift;
    const py =
      baseY + r * Math.sin(angle) + ny * archLift + restingCurve + TURN_ELEVATION + layerOffsetY;
    const pz = z + sinFlip * 0.022 * Math.sin(u * Math.PI) * (z / (PAGE_H * 0.5));

    frontPos.setXYZ(i, px + nx * sheetHalfThickness, py + ny * sheetHalfThickness, pz);
    backPos.setXYZ(i, px - nx * sheetHalfThickness, py - ny * sheetHalfThickness, pz);
  }

  frontPos.needsUpdate = true;
  backPos.needsUpdate = true;
  frontGeo.computeVertexNormals();
  backGeo.computeVertexNormals();
}

interface BookSceneProps extends Book3DProps {
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
}

function BookScene({
  book,
  pages,
  pdfDocument,
  currentSpread,
  totalSpreads,
  theme,
  fontScale = 1,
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

  useEffect(() => {
    return () => {
      if (clickTimerRef.current !== null) {
        window.clearTimeout(clickTimerRef.current);
      }
    };
  }, []);

  const maxAnisotropy = useMemo(() => gl.capabilities.getMaxAnisotropy(), [gl]);
  const [, setTextureTick] = useState(0);

  const texturePool = useMemo(
    () =>
      new PageTexturePool(book, {
        pdfDocument,
        maxAnisotropy,
        onTextureUpdated: () => setTextureTick((v) => v + 1),
      }),
    [book, maxAnisotropy]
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
  const ribbonGeo = useMemo(() => createSilkRibbonGeometry(), []);
  const frontCoverOverlayGeo = useMemo(() => createOuterCoverOverlayGeometry('front'), []);
  const backCoverOverlayGeo = useMemo(() => createOuterCoverOverlayGeometry('back'), []);
  const flipGeoPairs = useMemo(
    () => Array.from({ length: MAX_RIFFLE_SHEETS }, () => createFlippingGeometryPair(30, 2)),
    []
  );

  useEffect(() => {
    return () => {
      leftRestingGeo.dispose();
      rightRestingGeo.dispose();
      leftArchFillGeo.dispose();
      rightArchFillGeo.dispose();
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
    ribbonGeo,
    frontCoverOverlayGeo,
    backCoverOverlayGeo,
    flipGeoPairs,
  ]);

  const targetCameraDist = useMemo(() => {
    const aspect = size.width / Math.max(1, size.height);
    const fovDeg = (camera as THREE.PerspectiveCamera).fov || 34;
    const vTan = Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5));
    const hTan = vTan * Math.max(0.35, aspect);
    const halfBookW = isClosedCover ? 1.22 : 2.34;
    const halfBookH = 1.72;
    const baseDist = Math.hypot(5.15, 3.85);
    if (isFullView && !isClosedCover) {
      const fullW = (halfBookW * 1.03) / hTan;
      const fullH = (halfBookH * 1.04) / vTan;
      return Math.max(baseDist * 0.78, fullW, fullH);
    }
    const neededW = (halfBookW * 1.12) / hTan;
    const neededH = (halfBookH * 1.16) / vTan;
    return Math.max(baseDist, neededW, neededH);
  }, [camera, size.width, size.height, isClosedCover, isFullView]);

  const desiredCamPosRef = useRef(new THREE.Vector3(0, 5.15, 3.85));
  const desiredTargetRef = useRef(new THREE.Vector3(0, 0.05, 0));
  const isCameraLerpingRef = useRef(false);
  const prevImmediateCamKeyRef = useRef('');

  // Balanced camera framing (smooth lerp when Full View toggles; immediate on resize/reset)
  useEffect(() => {
    magnifiedSideRef.current = null;
    onMagnifyChange?.(false);
    if (isViewLockedRef.current) return;
    const cam = camera as THREE.PerspectiveCamera;
    const baseDist = Math.hypot(5.15, 3.85);
    const distanceScale = targetCameraDist / baseDist;
    const targetX = isClosedCover ? 1.02 : 0;
    const nextPos = new THREE.Vector3(
      targetX,
      5.15 * distanceScale,
      3.85 * distanceScale
    );
    const nextTarget = new THREE.Vector3(targetX, 0.05, 0);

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
    book.id,
    controlsRef,
    onMagnifyChange,
  ]);

  // Cancel camera lerp immediately if user grabs OrbitControls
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

  // Keep camera target clamped inside book bounds so panning up/down never loses the pages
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

  // Sync OrbitControls mouse/touch mappings immediately when interactionMode toggles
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

  // Allow ArrowUp / ArrowDown vertical screen-space panning when zoomed in (disabled while locked)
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
  const coverAngleRef = useRef(Math.PI);

  useEffect(() => {
    entranceRef.current = 0;
    coverAngleRef.current = Math.PI;
  }, [book.id]);

  // Strict 3-layer flip state + rapid-click queue
  const settledSpreadRef = useRef(currentSpread);
  const desiredSpreadRef = useRef(currentSpread);
  desiredSpreadRef.current = currentSpread;

  const flipRef = useRef<FlipState>({
    active: false,
    direction: 'forward',
    progress: 0,
    elapsed: 0,
    duration: FLIP_DURATION_SEC,
    sheetCount: 1,
    fromSpread: currentSpread,
    toSpread: currentSpread,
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

  const getStackHeights = (spread: number) => {
    const ratio = totalSpreads > 1 ? spread / (totalSpreads - 1) : 0;
    const leftH =
      spread === 0 ? 0.004 : Math.max(0.022, STACK_MAX_T * (0.12 + 0.88 * ratio));
    const rightH = Math.max(0.022, STACK_MAX_T * (0.12 + 0.88 * (1 - ratio)));
    return { leftH, rightH };
  };

  const applyRiffleFrame = (
    elapsed: number,
    duration: number,
    sheetCount: number,
    direction: 'forward' | 'backward',
    startRightH: number,
    endLeftH: number
  ) => {
    const safeDur = Math.max(0.001, duration);
    if (sheetCount <= 1) {
      const t = THREE.MathUtils.clamp(elapsed / safeDur, 0, 1);
      const localProgress = direction === 'forward' ? t : 1 - t;
      const pair = flipGeoPairs[0]!;
      deformFlippingPair(
        pair.frontGeo,
        pair.backGeo,
        pair.baseU,
        pair.baseZ,
        localProgress,
        startRightH,
        endLeftH,
        0
      );
      return localProgress;
    }

    const sheetDur = Math.min(RIFFLE_SHEET_DURATION_SEC, safeDur * 0.68);
    const stagger = (safeDur - sheetDur) / Math.max(1, sheetCount - 1);

    for (let k = 0; k < sheetCount; k++) {
      const pair = flipGeoPairs[k];
      if (!pair) continue;
      const rawT = THREE.MathUtils.clamp((elapsed - k * stagger) / sheetDur, 0, 1);
      const localProgress = direction === 'forward' ? rawT : 1 - rawT;
      const eased = easeInOutQuad(localProgress);
      const fromToRatio = direction === 'forward' ? eased : 1 - eased;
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
        layerOffsetY
      );
    }

    const overallT = THREE.MathUtils.clamp(elapsed / safeDur, 0, 1);
    return direction === 'forward' ? overallT : 1 - overallT;
  };

  const prevJumpNonceRef = useRef(jumpNonce);

  // Pre-warm neighboring spreads and prune old textures only after any active flip settles
  useEffect(() => {
    texturePool.prewarmSpread(pages, currentSpread, theme, fontScale);
    if (currentSpread + 1 < totalSpreads) {
      texturePool.prewarmSpread(pages, currentSpread + 1, theme, fontScale);
    }
    if (currentSpread - 1 >= 0) {
      texturePool.prewarmSpread(pages, currentSpread - 1, theme, fontScale);
    }
    if (!renderFlipState.active) {
      texturePool.pruneOutsideSpreadWindow(currentSpread, theme, fontScale);
    }
  }, [texturePool, pages, currentSpread, totalSpreads, theme, fontScale, renderFlipState.active]);

  useLayoutEffect(() => {
    const startFlipAnimation = (from: number, to: number, isJump: boolean) => {
      const delta = Math.abs(to - from);
      const direction: 'forward' | 'backward' = to > from ? 'forward' : 'backward';
      const sheetCount =
        !isJump || delta <= 1
          ? 1
          : Math.min(MAX_RIFFLE_SHEETS, Math.max(3, Math.round(Math.log2(delta) + 1.5)));
      const duration =
        sheetCount === 1 ? FLIP_DURATION_SEC : 0.48 + (sheetCount - 3) * 0.08;

      const { leftH: fromLeftH, rightH: fromRightH } = getStackHeights(from);
      const { leftH: toLeftH, rightH: toRightH } = getStackHeights(to);
      const startRightH = direction === 'forward' ? fromRightH : toRightH;
      const endLeftH = direction === 'forward' ? toLeftH : fromLeftH;

      // Only prewarm starting and target spread textures (never intermediate pages)
      texturePool.prewarmSpread(pages, from, theme, fontScale);
      texturePool.prewarmSpread(pages, to, theme, fontScale);

      const initialProgress = applyRiffleFrame(
        0,
        duration,
        sheetCount,
        direction,
        startRightH,
        endLeftH
      );

      flipRef.current = {
        active: true,
        direction,
        progress: initialProgress,
        elapsed: 0,
        duration,
        sheetCount,
        fromSpread: from,
        toSpread: to,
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
      // An animation is already running; let it complete cleanly before advancing to desiredSpreadRef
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
  }, [currentSpread, jumpNonce, isClosedCover, pages, theme, fontScale, texturePool, flipGeoPairs, totalSpreads]);

  // Compute exact 3-layer spread indices + riffle leaf textures
  const activeSpread = renderFlipState.settledSpread;
  let staticLeftIdx = activeSpread * 2 - 1;
  let staticRightIdx = activeSpread * 2;
  let flipFrontIdx = activeSpread * 2;
  let flipBackIdx = activeSpread * 2 - 1;

  if (renderFlipState.active) {
    if (renderFlipState.direction === 'forward') {
      // Forward (Right -> Left): Static Left holds currentLeft, Static Right shows destRight
      staticLeftIdx = renderFlipState.fromSpread * 2 - 1;
      staticRightIdx = renderFlipState.toSpread * 2;
      flipFrontIdx = renderFlipState.fromSpread * 2;
      flipBackIdx = renderFlipState.toSpread * 2 - 1;
    } else {
      // Backward (Left -> Right): Static Left shows destLeft, Static Right holds currentRight
      staticLeftIdx = renderFlipState.toSpread * 2 - 1;
      staticRightIdx = renderFlipState.fromSpread * 2;
      flipFrontIdx = renderFlipState.toSpread * 2;
      flipBackIdx = renderFlipState.fromSpread * 2 - 1;
    }
  }

  const staticLeftTex = texturePool.getPageTexture(pages, staticLeftIdx, 'left', theme, fontScale);
  const staticRightTex = texturePool.getPageTexture(pages, staticRightIdx, 'right', theme, fontScale);
  const blankLeftTex = texturePool.getBlankSpreadPageTexture(theme, 'left');
  const blankRightTex = texturePool.getBlankSpreadPageTexture(theme, 'right');

  const riffleSheetTextures = useMemo(() => {
    const count = renderFlipState.sheetCount;
    if (!renderFlipState.active) {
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
      entranceRef.current = Math.min(1, entranceRef.current + delta / 0.8);
    }
    const e = easeOutCubic(entranceRef.current);
    if (rootGroupRef.current) {
      const scale = THREE.MathUtils.lerp(0.28, 1.0, e);
      rootGroupRef.current.scale.setScalar(scale);
      rootGroupRef.current.position.y = THREE.MathUtils.lerp(-0.35, 0.06, e);
      rootGroupRef.current.rotation.z = THREE.MathUtils.lerp(-0.14, 0, e);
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

    const targetCoverAngle = isClosedCover || entranceRef.current < 0.3 ? Math.PI : 0;
    coverAngleRef.current = THREE.MathUtils.lerp(
      coverAngleRef.current,
      targetCoverAngle,
      1 - Math.exp(-delta * 8.5)
    );
    if (Math.abs(targetCoverAngle - coverAngleRef.current) < 0.002) {
      coverAngleRef.current = targetCoverAngle;
    }
    if (frontBoardGroupRef.current) {
      frontBoardGroupRef.current.rotation.z = -coverAngleRef.current;
      const liftY = (coverAngleRef.current / Math.PI) * (rightStackH + 0.01);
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
      const startRightH = flip.direction === 'forward' ? fromRightH : toRightH;
      const endLeftH = flip.direction === 'forward' ? toLeftH : fromLeftH;

      flip.progress = applyRiffleFrame(
        flip.elapsed,
        flip.duration,
        flip.sheetCount,
        flip.direction,
        startRightH,
        endLeftH
      );

      if (flip.elapsed >= flip.duration) {
        const completedTo = flip.toSpread;
        const completedDir = flip.direction;
        flip.active = false;
        settledSpreadRef.current = completedTo;

        // Immediately sync the newly covered resting page in the exact same WebGL frame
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
            nextDir === 'forward' ? curStacks.rightH : nextStacks.rightH,
            nextDir === 'forward' ? nextStacks.leftH : curStacks.leftH
          );
          flipRef.current = {
            active: true,
            direction: nextDir,
            progress: nextInitProgress,
            elapsed: 0,
            duration: FLIP_DURATION_SEC,
            sheetCount: 1,
            fromSpread: completedTo,
            toSpread: desired,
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
    }
  });

  const frontOuterCoverTex = texturePool.getOuterCoverTexture('front');
  const backOuterCoverTex = texturePool.getOuterCoverTexture('back');
  const spineTex = texturePool.getSpineTexture();
  const endpaperTex = texturePool.getEndpaperTexture(theme);

  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    pointerDownPos.current = { x: e.clientX, y: e.clientY };
  };

  const isClickGesture = (e: ThreeEvent<PointerEvent>): boolean => {
    if (!pointerDownPos.current) return false;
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
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current);
    }
    clickTimerRef.current = window.setTimeout(() => {
      clickTimerRef.current = null;
      onFlipPrev();
    }, 210);
  };

  const handleRightPageClick = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (!isClickGesture(e)) return;
    if (isClosedCover) {
      onOpenFromCover();
      return;
    }
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current);
    }
    clickTimerRef.current = window.setTimeout(() => {
      clickTimerRef.current = null;
      onFlipNext();
    }, 210);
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
      const baseDist = Math.hypot(5.15, 3.85);
      const distanceScale = targetCameraDist / baseDist;
      desiredCamPosRef.current.set(0, 5.15 * distanceScale, 3.85 * distanceScale);
      desiredTargetRef.current.set(0, 0.05, 0);
      isCameraLerpingRef.current = true;
      return;
    }

    magnifiedSideRef.current = side;
    onMagnifyChange?.(true);
    const focusX = side === 'left' ? -1.04 : 1.04;
    desiredCamPosRef.current.set(focusX, 2.55, 1.55);
    desiredTargetRef.current.set(focusX, 0.08, 0.02);
    isCameraLerpingRef.current = true;
  };

  const handleClosedCoverClick = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (isClosedCover && isClickGesture(e)) {
      onOpenFromCover();
    }
  };

  const palette = THEME_PALETTES[theme];
  const boardEdgeColor = book.accentColor;

  const frontBoardMaterials = useMemo(() => {
    const edgeMat = new THREE.MeshStandardMaterial({
      color: boardEdgeColor,
      bumpMap: linenBumpMap,
      bumpScale: 0.01,
      roughness: 0.85,
      metalness: 0.04,
    });
    const innerEndpaperMat = new THREE.MeshStandardMaterial({
      map: endpaperTex,
      bumpMap: paperMaps.bumpMap,
      bumpScale: 0.003,
      roughness: 0.92,
      metalness: 0.0,
    });
    return [edgeMat, edgeMat, innerEndpaperMat, edgeMat, edgeMat, edgeMat];
  }, [boardEdgeColor, endpaperTex, linenBumpMap, paperMaps.bumpMap]);

  const backBoardMaterials = useMemo(() => {
    const edgeMat = new THREE.MeshStandardMaterial({
      color: boardEdgeColor,
      bumpMap: linenBumpMap,
      bumpScale: 0.01,
      roughness: 0.85,
      metalness: 0.04,
    });
    const innerMat = new THREE.MeshStandardMaterial({
      color: palette.paperEdge,
      bumpMap: paperMaps.bumpMap,
      bumpScale: 0.003,
      roughness: 0.92,
      metalness: 0.0,
    });
    return [edgeMat, edgeMat, innerMat, edgeMat, edgeMat, edgeMat];
  }, [boardEdgeColor, palette.paperEdge, linenBumpMap, paperMaps.bumpMap]);

  const stackBlockMaterials = useMemo(() => {
    const sideMat = new THREE.MeshStandardMaterial({
      map: edgeTexture,
      roughness: 0.96,
      metalness: 0.0,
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
          sky: '#9ba3b4',
          ground: '#12100e',
          hemiInt: 0.42,
          keyColor: '#ffe7c4',
          keyInt: 1.0,
          spotInt: 2.15,
          spotColor: '#FFE5B4',
        }
      : theme === 'sepia'
        ? {
            sky: '#f8e6c6',
            ground: '#2d2116',
            hemiInt: 0.72,
            keyColor: '#ffefd0',
            keyInt: 1.25,
            spotInt: 1.85,
            spotColor: '#FFE4B8',
          }
        : {
            sky: '#faf6ef',
            ground: '#242220',
            hemiInt: 0.78,
            keyColor: '#fffaf0',
            keyInt: 1.3,
            spotInt: 1.75,
            spotColor: '#FFF5E0',
          };

  const gutterBridgeH = Math.max(0.004, Math.min(leftStackH, rightStackH));

  return (
    <>
      <hemisphereLight args={[lightConfig.sky, lightConfig.ground, lightConfig.hemiInt]} />
      <directionalLight
        position={[4, 7, 5]}
        intensity={lightConfig.keyInt}
        color={lightConfig.keyColor}
        castShadow
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
        shadow-bias={-0.0004}
      />
      <pointLight position={[-3.4, 3.6, -2.5]} intensity={0.42} color="#E8DEC8" />
      <spotLight
        position={[0, 6.2, 2.4]}
        angle={0.56}
        penumbra={0.82}
        intensity={lightConfig.spotInt}
        color={lightConfig.spotColor}
        castShadow
      />

      <group ref={rootGroupRef} position={[0, 0.06, 0]}>
        {/* Hinged Front Hardcover Board */}
        <group ref={frontBoardGroupRef} position={[0, 0, 0]}>
          <mesh
            position={[-(COVER_W / 2) - 0.02, -BOARD_T / 2, 0]}
            castShadow
            receiveShadow
            material={frontBoardMaterials}
            onPointerDown={handlePointerDown}
            onClick={handleClosedCoverClick}
          >
            <boxGeometry args={[COVER_W, BOARD_T, COVER_H]} />
          </mesh>

          <mesh
            geometry={frontCoverOverlayGeo}
            onPointerDown={handlePointerDown}
            onClick={handleClosedCoverClick}
          >
            <meshStandardMaterial
              map={frontOuterCoverTex}
              bumpMap={linenBumpMap}
              bumpScale={0.01}
              roughness={0.85}
              metalness={0.04}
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
            </group>
          )}

          {/* Left curved head/tail arch filler + Static Left Open Page inside hinged front board frame */}
          {!isClosedCover && (
            <mesh
              ref={leftArchFillMeshRef}
              geometry={leftArchFillGeo}
              position={[0, leftStackH, 0]}
              receiveShadow
            >
              <meshStandardMaterial
                map={edgeTexture}
                roughness={0.96}
                metalness={0.0}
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
              onPointerDown={handlePointerDown}
              onClick={handleLeftPageClick}
              onDoubleClick={(e) => handlePageDoubleClick('left', e)}
            >
              <meshStandardMaterial
                ref={staticLeftMatRef}
                map={staticLeftTex}
                bumpMap={paperMaps.bumpMap}
                bumpScale={0.002}
                roughnessMap={paperMaps.roughnessMap}
                roughness={0.98}
                metalness={0.0}
              />
            </mesh>
          )}
        </group>

        {/* Stationary Back Hardcover Board */}
        <mesh
          position={[COVER_W / 2 + 0.02, -BOARD_T / 2, 0]}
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
            bumpScale={0.01}
            roughness={0.85}
            metalness={0.04}
          />
        </mesh>

        {/* Spine sits strictly BELOW boards when open so it never clips through pages */}
        {isClosedCover ? (
          <mesh
            position={[0.02 - BOARD_T * 0.55, rightStackH / 2, 0]}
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
              color={book.accentColor}
              bumpMap={linenBumpMap}
              bumpScale={0.01}
              roughness={0.85}
              metalness={0.04}
            />
          </mesh>
        )}

        {/* Paper-toned inner gutter bridge underneath the meeting seam */}
        {!isClosedCover && (
          <mesh position={[0, gutterBridgeH / 2 - 0.002, 0]} receiveShadow>
            <boxGeometry args={[0.06, gutterBridgeH, PAGE_H - 0.01]} />
            <meshStandardMaterial color={palette.paperEdge} roughness={0.95} metalness={0.0} />
          </mesh>
        )}

        {/* Woven Headband & Tailband at top and bottom of the spine crease */}
        {!isClosedCover && (
          <>
            <mesh position={[0, 0.012, -PAGE_H / 2 + 0.008]} castShadow>
              <boxGeometry args={[0.14, 0.028, 0.026]} />
              <meshStandardMaterial map={headbandTexture} roughness={0.88} metalness={0.02} />
            </mesh>
            <mesh position={[0, 0.012, PAGE_H / 2 - 0.008]} castShadow>
              <boxGeometry args={[0.14, 0.028, 0.026]} />
              <meshStandardMaterial map={headbandTexture} roughness={0.88} metalness={0.02} />
            </mesh>
            {/* Subtle silk ribbon bookmark emerging from bottom center of the spine */}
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

        {/* Right stacked paper block + crisp stepped sheet ledges + arch filler */}
        <mesh
          position={[PAGE_W / 2, Math.max(0.002, rightStackH - 0.004) / 2, 0]}
          castShadow
          receiveShadow
          material={stackBlockMaterials}
        >
          <boxGeometry args={[PAGE_W, Math.max(0.004, rightStackH - 0.004), PAGE_H]} />
        </mesh>
        {!isClosedCover && (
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
              roughness={0.96}
              metalness={0.0}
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
            onPointerDown={handlePointerDown}
            onClick={handleRightPageClick}
            onDoubleClick={(e) => handlePageDoubleClick('right', e)}
          >
            <meshStandardMaterial
              ref={staticRightMatRef}
              map={staticRightTex}
              bumpMap={paperMaps.bumpMap}
              bumpScale={0.002}
              roughnessMap={paperMaps.roughnessMap}
              roughness={0.98}
              metalness={0.0}
            />
          </mesh>
        )}

        {/* Layer 3: Active Turning / Riffle Sheets (strictly elevated + polygonOffset to eliminate Z-fighting) */}
        {renderFlipState.active && !isClosedCover && (
          <group ref={turningGroupRef} position={[0, 0, 0]}>
            {riffleSheetTextures.map((texPair, idx) => {
              const pair = flipGeoPairs[idx];
              if (!pair) return null;
              return (
                <group key={idx}>
                  <mesh geometry={pair.frontGeo} castShadow receiveShadow>
                    <meshStandardMaterial
                      ref={(el) => {
                        flipFrontMatRefs.current[idx] = el;
                      }}
                      map={texPair.front}
                      bumpMap={paperMaps.bumpMap}
                      bumpScale={0.002}
                      roughnessMap={paperMaps.roughnessMap}
                      roughness={0.98}
                      metalness={0.0}
                      polygonOffset
                      polygonOffsetFactor={-1 - idx}
                      polygonOffsetUnits={-1 - idx}
                      side={THREE.FrontSide}
                    />
                  </mesh>
                  <mesh geometry={pair.backGeo} castShadow receiveShadow>
                    <meshStandardMaterial
                      ref={(el) => {
                        flipBackMatRefs.current[idx] = el;
                      }}
                      map={texPair.back}
                      bumpMap={paperMaps.bumpMap}
                      bumpScale={0.002}
                      roughnessMap={paperMaps.roughnessMap}
                      roughness={0.98}
                      metalness={0.0}
                      polygonOffset
                      polygonOffsetFactor={-1 - idx}
                      polygonOffsetUnits={-1 - idx}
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
        position={[0, -BOARD_T - 0.004, 0]}
        opacity={theme === 'night' ? 0.72 : 0.62}
        scale={11.5}
        blur={2.1}
        far={4.2}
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
        minPolarAngle={0.14}
        maxPolarAngle={isClosedCover ? Math.PI * 0.88 : Math.PI * 0.46}
        minAzimuthAngle={isClosedCover ? -Infinity : -Math.PI * 0.4}
        maxAzimuthAngle={isClosedCover ? Infinity : Math.PI * 0.4}
        onChange={clampCameraTarget}
      />
    </>
  );
}

export function Book3D(props: Book3DProps) {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const backdropGradient =
    props.theme === 'night'
      ? 'radial-gradient(circle at 50% 48%, #181718 0%, #0D0C0C 64%, #060606 100%)'
      : props.theme === 'sepia'
        ? 'radial-gradient(circle at 50% 48%, #362A1F 0%, #211912 60%, #130E09 100%)'
        : 'radial-gradient(circle at 50% 48%, #2E2B29 0%, #1C1B1C 58%, #111010 100%)';

  const cursorClass = props.isViewLocked
    ? 'cursor-default'
    : 'cursor-grab active:cursor-grabbing';

  return (
    <div
      className={`h-full w-full touch-none select-none ${cursorClass}`}
      style={{ background: backdropGradient, touchAction: 'none' }}
    >
      <Canvas
        shadows
        dpr={[1, 2]}
        camera={{ fov: 34, near: 0.1, far: 45, position: [0, 5.15, 3.85] }}
        gl={{ alpha: true, antialias: true, powerPreference: 'high-performance' }}
      >
        <BookScene {...props} controlsRef={controlsRef} />
      </Canvas>
    </div>
  );
}

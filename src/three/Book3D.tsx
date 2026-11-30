import { useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { ContactShadows, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { BookEntry, BookPage, ReadingTheme } from '../types/book';
import {
  createPageBlockEdgeTexture,
  PageTexturePool,
  THEME_PALETTES,
} from './pageTexture';

const PAGE_W = 2.08;
const PAGE_H = 2.94;
const COVER_W = 2.2;
const COVER_H = 3.1;
const BOARD_T = 0.055;
const SPINE_W = 0.28;
const STACK_MAX_T = 0.2;
const FLIP_DURATION_SEC = 0.52;

interface Book3DProps {
  book: BookEntry;
  pages: readonly BookPage[];
  pdfDocument?: PDFDocumentProxy;
  currentSpread: number;
  totalSpreads: number;
  theme: ReadingTheme;
  isClosedCover: boolean;
  isViewLocked: boolean;
  interactionMode: 'orbit' | 'pan';
  resetCameraNonce: number;
  onFlipNext: () => void;
  onFlipPrev: () => void;
  onOpenFromCover: () => void;
}

interface FlipState {
  active: boolean;
  direction: 'forward' | 'backward';
  progress: number;
  fromSpread: number;
  toSpread: number;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function easeInOutQuad(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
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
  const segX = 28;
  const segZ = 2;
  const geo = new THREE.PlaneGeometry(PAGE_W, PAGE_H, segX, segZ);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const localX = pos.getX(i);
    const u = (localX + PAGE_W / 2) / PAGE_W;
    const distFromSpine = side === 'right' ? u : 1 - u;

    // Pages meet cleanly at x = 0 with a natural upward arch out of the binding crease
    const worldX = side === 'right' ? u * PAGE_W : (u - 1) * PAGE_W;
    const gutterArch = Math.sin(Math.pow(distFromSpine, 0.72) * Math.PI) * 0.058;

    pos.setX(i, worldX);
    pos.setY(i, 0.004 + gutterArch);
  }

  geo.computeVertexNormals();
  return geo;
}

function createFlippingGeometryPair(): {
  frontGeo: THREE.BufferGeometry;
  backGeo: THREE.BufferGeometry;
  baseU: Float32Array;
  baseZ: Float32Array;
} {
  const segX = 36;
  const segZ = 4;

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
  stackTopLeftY: number
): void {
  const frontPos = frontGeo.attributes.position as THREE.BufferAttribute;
  const backPos = backGeo.attributes.position as THREE.BufferAttribute;

  const eased = easeInOutQuad(progress);
  const theta = eased * Math.PI;
  const sinFlip = Math.sin(eased * Math.PI);
  const baseY = THREE.MathUtils.lerp(stackTopRightY, stackTopLeftY, eased);
  const offset = 0.0015;

  for (let i = 0; i < frontPos.count; i++) {
    const u = baseU[i] ?? 0;
    const z = baseZ[i] ?? 0;
    const r = u * PAGE_W;

    const curlLag = sinFlip * 0.42 * (u * u);
    const angle = Math.max(0.015 * sinFlip, Math.min(Math.PI - 0.015 * sinFlip, theta - curlLag));

    const archLift = sinFlip * Math.sin(u * Math.PI) * 0.24;
    const nx = -Math.sin(angle);
    const ny = Math.cos(angle);

    const px = r * Math.cos(angle) + nx * archLift;
    const py = baseY + r * Math.sin(angle) + ny * archLift;
    const pz = z + sinFlip * 0.022 * Math.sin(u * Math.PI) * (z / (PAGE_H * 0.5));

    frontPos.setXYZ(i, px + nx * offset, py + ny * offset, pz);
    backPos.setXYZ(i, px - nx * offset, py - ny * offset, pz);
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
  isClosedCover,
  isViewLocked,
  interactionMode,
  resetCameraNonce,
  onFlipNext,
  onFlipPrev,
  onOpenFromCover,
  controlsRef,
}: BookSceneProps) {
  const { camera, size, gl } = useThree();
  const rootGroupRef = useRef<THREE.Group>(null);
  const frontBoardGroupRef = useRef<THREE.Group>(null);
  const leftPageMeshRef = useRef<THREE.Mesh>(null);
  const leftStackMeshRef = useRef<THREE.Mesh>(null);
  const pointerDownPos = useRef<{ x: number; y: number } | null>(null);
  const isViewLockedRef = useRef(isViewLocked);
  isViewLockedRef.current = isViewLocked;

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

  useEffect(() => {
    texturePool.pruneOutsideSpreadWindow(currentSpread, theme);
  }, [texturePool, currentSpread, theme]);

  const edgeTexture = useMemo(
    () => createPageBlockEdgeTexture(theme, maxAnisotropy),
    [theme, maxAnisotropy]
  );
  useEffect(() => {
    return () => edgeTexture.dispose();
  }, [edgeTexture]);

  const leftRestingGeo = useMemo(() => createCurvedRestingPageGeometry('left'), []);
  const rightRestingGeo = useMemo(() => createCurvedRestingPageGeometry('right'), []);
  const frontCoverOverlayGeo = useMemo(() => createOuterCoverOverlayGeometry('front'), []);
  const backCoverOverlayGeo = useMemo(() => createOuterCoverOverlayGeometry('back'), []);
  const flipGeoPair = useMemo(() => createFlippingGeometryPair(), []);

  useEffect(() => {
    return () => {
      leftRestingGeo.dispose();
      rightRestingGeo.dispose();
      frontCoverOverlayGeo.dispose();
      backCoverOverlayGeo.dispose();
      flipGeoPair.frontGeo.dispose();
      flipGeoPair.backGeo.dispose();
    };
  }, [
    leftRestingGeo,
    rightRestingGeo,
    frontCoverOverlayGeo,
    backCoverOverlayGeo,
    flipGeoPair,
  ]);

  const targetCameraDist = useMemo(() => {
    const aspect = size.width / Math.max(1, size.height);
    const fovDeg = (camera as THREE.PerspectiveCamera).fov || 34;
    const vTan = Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5));
    const hTan = vTan * Math.max(0.35, aspect);
    const halfBookW = isClosedCover ? 1.25 : 2.38;
    const halfBookH = 1.75;
    const baseDist = Math.hypot(5.15, 3.85);
    const neededW = (halfBookW * 1.12) / hTan;
    const neededH = (halfBookH * 1.16) / vTan;
    return Math.max(baseDist, neededW, neededH);
  }, [camera, size.width, size.height, isClosedCover]);

  // Balanced camera framing ensuring full open book + margins sit inside viewport
  useEffect(() => {
    if (isViewLockedRef.current) return;
    const cam = camera as THREE.PerspectiveCamera;
    const baseDist = Math.hypot(5.15, 3.85);
    const distanceScale = targetCameraDist / baseDist;
    const targetX = isClosedCover ? 1.02 : 0;
    cam.position.set(targetX, 5.15 * distanceScale, 3.85 * distanceScale);
    cam.updateProjectionMatrix();
    if (controlsRef.current) {
      controlsRef.current.target.set(targetX, 0.05, 0);
      controlsRef.current.update();
    }
  }, [camera, targetCameraDist, resetCameraNonce, isClosedCover, controlsRef]);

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

  const committedSpreadRef = useRef(currentSpread);
  const flipRef = useRef<FlipState>({
    active: false,
    direction: 'forward',
    progress: 0,
    fromSpread: currentSpread,
    toSpread: currentSpread,
  });

  const [renderFlipState, setRenderFlipState] = useState<{
    active: boolean;
    fromSpread: number;
    toSpread: number;
    direction: 'forward' | 'backward';
  }>({
    active: false,
    fromSpread: currentSpread,
    toSpread: currentSpread,
    direction: 'forward',
  });

  useEffect(() => {
    const prev = committedSpreadRef.current;
    if (currentSpread === prev) return;

    const delta = Math.abs(currentSpread - prev);
    if (delta === 1 && !isClosedCover) {
      const direction = currentSpread > prev ? 'forward' : 'backward';
      flipRef.current = {
        active: true,
        direction,
        progress: direction === 'forward' ? 0.02 : 0.98,
        fromSpread: prev,
        toSpread: currentSpread,
      };
      setRenderFlipState({
        active: true,
        fromSpread: prev,
        toSpread: currentSpread,
        direction,
      });
    } else {
      flipRef.current.active = false;
      setRenderFlipState({
        active: false,
        fromSpread: currentSpread,
        toSpread: currentSpread,
        direction: 'forward',
      });
    }
    committedSpreadRef.current = currentSpread;
  }, [currentSpread, isClosedCover]);

  const readRatio = totalSpreads > 1 ? currentSpread / (totalSpreads - 1) : 0;
  const leftStackH =
    currentSpread === 0 ? 0.004 : Math.max(0.022, STACK_MAX_T * (0.12 + 0.88 * readRatio));
  const rightStackH = Math.max(0.022, STACK_MAX_T * (0.12 + 0.88 * (1 - readRatio)));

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

    const targetCoverAngle = isClosedCover || entranceRef.current < 0.3 ? Math.PI : 0;
    coverAngleRef.current = THREE.MathUtils.lerp(
      coverAngleRef.current,
      targetCoverAngle,
      1 - Math.exp(-delta * 8.5)
    );
    if (frontBoardGroupRef.current) {
      frontBoardGroupRef.current.rotation.z = -coverAngleRef.current;
      const liftY = (coverAngleRef.current / Math.PI) * (rightStackH + 0.01);
      frontBoardGroupRef.current.position.y = liftY;
    }

    const leftVisible = !isClosedCover && coverAngleRef.current < Math.PI * 0.52;
    if (leftPageMeshRef.current) {
      leftPageMeshRef.current.visible = leftVisible;
    }
    if (leftStackMeshRef.current) {
      leftStackMeshRef.current.visible = leftVisible && currentSpread > 0;
    }

    const flip = flipRef.current;
    if (flip.active) {
      const step = delta / FLIP_DURATION_SEC;
      if (flip.direction === 'forward') {
        flip.progress = Math.min(1, flip.progress + step);
        deformFlippingPair(
          flipGeoPair.frontGeo,
          flipGeoPair.backGeo,
          flipGeoPair.baseU,
          flipGeoPair.baseZ,
          flip.progress,
          rightStackH + 0.012,
          leftStackH + 0.012
        );
        if (flip.progress >= 1) {
          flip.active = false;
          setRenderFlipState((s) => ({ ...s, active: false }));
        }
      } else {
        flip.progress = Math.max(0, flip.progress - step);
        deformFlippingPair(
          flipGeoPair.frontGeo,
          flipGeoPair.backGeo,
          flipGeoPair.baseU,
          flipGeoPair.baseZ,
          flip.progress,
          rightStackH + 0.012,
          leftStackH + 0.012
        );
        if (flip.progress <= 0) {
          flip.active = false;
          setRenderFlipState((s) => ({ ...s, active: false }));
        }
      }
    }
  });

  const activeSpread = currentSpread;
  let staticLeftIdx = activeSpread * 2 - 1;
  let staticRightIdx = activeSpread * 2;
  let flipFrontIdx = 0;
  let flipBackIdx = 0;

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
  }

  const staticLeftTex = texturePool.getPageTexture(pages, staticLeftIdx, 'left', theme);
  const staticRightTex = texturePool.getPageTexture(pages, staticRightIdx, 'right', theme);
  const flipFrontTex = renderFlipState.active
    ? texturePool.getPageTexture(pages, flipFrontIdx, 'right', theme)
    : staticRightTex;
  const flipBackTex = renderFlipState.active
    ? texturePool.getPageTexture(pages, flipBackIdx, 'left', theme)
    : staticLeftTex;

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
    onFlipPrev();
  };

  const handleRightPageClick = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (!isClickGesture(e)) return;
    if (isClosedCover) {
      onOpenFromCover();
      return;
    }
    onFlipNext();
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
      roughness: 0.72,
      metalness: 0.08,
    });
    const innerEndpaperMat = new THREE.MeshStandardMaterial({
      map: endpaperTex,
      roughness: 0.9,
      metalness: 0.01,
    });
    return [edgeMat, edgeMat, innerEndpaperMat, edgeMat, edgeMat, edgeMat];
  }, [boardEdgeColor, endpaperTex]);

  const backBoardMaterials = useMemo(() => {
    const edgeMat = new THREE.MeshStandardMaterial({
      color: boardEdgeColor,
      roughness: 0.72,
      metalness: 0.08,
    });
    const innerMat = new THREE.MeshStandardMaterial({
      color: palette.paperEdge,
      roughness: 0.9,
    });
    return [edgeMat, edgeMat, innerMat, edgeMat, edgeMat, edgeMat];
  }, [boardEdgeColor, palette.paperEdge]);

  useEffect(() => {
    return () => {
      frontBoardMaterials.forEach((m) => m.dispose());
      backBoardMaterials.forEach((m) => m.dispose());
    };
  }, [frontBoardMaterials, backBoardMaterials]);

  const lightConfig =
    theme === 'night'
      ? { ambient: 0.32, keyColor: '#d8dee8', keyInt: 0.8, fillColor: '#d9774a', fillInt: 0.45 }
      : theme === 'sepia'
        ? { ambient: 0.72, keyColor: '#fff1d0', keyInt: 1.38, fillColor: '#fde68a', fillInt: 0.5 }
        : { ambient: 0.8, keyColor: '#fffdf9', keyInt: 1.45, fillColor: '#fef3c7', fillInt: 0.52 };

  const gutterBridgeH = Math.max(0.004, Math.min(leftStackH, rightStackH));

  return (
    <>
      <ambientLight intensity={lightConfig.ambient} />
      <directionalLight
        position={[3.4, 6.8, 3.2]}
        intensity={lightConfig.keyInt}
        color={lightConfig.keyColor}
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-bias={-0.0004}
      />
      <pointLight position={[-3.2, 3.6, -2.4]} intensity={lightConfig.fillInt} color={lightConfig.fillColor} />
      {theme === 'night' && (
        <spotLight
          position={[0, 5.4, 2.0]}
          angle={0.6}
          penumbra={0.78}
          intensity={2.4}
          color="#FFE6B8"
          castShadow
        />
      )}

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
            <meshStandardMaterial map={frontOuterCoverTex} roughness={0.6} metalness={0.12} />
          </mesh>

          {!isClosedCover && currentSpread > 0 && (
            <mesh
              ref={leftStackMeshRef}
              position={[-(PAGE_W / 2), leftStackH / 2, 0]}
              castShadow
              receiveShadow
            >
              <boxGeometry args={[PAGE_W, leftStackH, PAGE_H]} />
              <meshStandardMaterial map={edgeTexture} roughness={0.92} />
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
          <meshStandardMaterial map={backOuterCoverTex} roughness={0.6} metalness={0.12} />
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
            <meshStandardMaterial map={spineTex} roughness={0.58} metalness={0.16} />
          </mesh>
        ) : (
          <mesh position={[0, -BOARD_T * 0.94, 0]} castShadow receiveShadow>
            <boxGeometry args={[SPINE_W, BOARD_T * 0.45, COVER_H]} />
            <meshStandardMaterial color={book.accentColor} roughness={0.72} metalness={0.08} />
          </mesh>
        )}

        {/* Paper-toned inner gutter bridge underneath the meeting seam */}
        {!isClosedCover && (
          <mesh position={[0, gutterBridgeH / 2 - 0.002, 0]} receiveShadow>
            <boxGeometry args={[0.06, gutterBridgeH, PAGE_H - 0.01]} />
            <meshStandardMaterial color={palette.paperEdge} roughness={0.95} />
          </mesh>
        )}

        {/* Right stacked paper block */}
        <mesh position={[PAGE_W / 2, rightStackH / 2, 0]} castShadow receiveShadow>
          <boxGeometry args={[PAGE_W, rightStackH, PAGE_H]} />
          <meshStandardMaterial map={edgeTexture} roughness={0.92} />
        </mesh>

        {/* Resting Left Open Page (meets seamlessly at x = 0) */}
        {!isClosedCover && (
          <mesh
            ref={leftPageMeshRef}
            geometry={leftRestingGeo}
            position={[0, leftStackH, 0]}
            receiveShadow
            onPointerDown={handlePointerDown}
            onClick={handleLeftPageClick}
          >
            <meshStandardMaterial map={staticLeftTex} roughness={0.88} metalness={0.01} />
          </mesh>
        )}

        {/* Resting Right Open Page (meets seamlessly at x = 0) */}
        {!isClosedCover && (
          <mesh
            geometry={rightRestingGeo}
            position={[0, rightStackH, 0]}
            receiveShadow
            onPointerDown={handlePointerDown}
            onClick={handleRightPageClick}
          >
            <meshStandardMaterial map={staticRightTex} roughness={0.88} metalness={0.01} />
          </mesh>
        )}

        {/* Curved Turning Page */}
        {renderFlipState.active && !isClosedCover && (
          <group position={[0, 0.012, 0]}>
            <mesh geometry={flipGeoPair.frontGeo} castShadow receiveShadow>
              <meshStandardMaterial
                map={flipFrontTex}
                roughness={0.86}
                metalness={0.01}
                side={THREE.FrontSide}
              />
            </mesh>
            <mesh geometry={flipGeoPair.backGeo} castShadow receiveShadow>
              <meshStandardMaterial
                map={flipBackTex}
                roughness={0.86}
                metalness={0.01}
                side={THREE.BackSide}
              />
            </mesh>
          </group>
        )}
      </group>

      <ContactShadows
        position={[0, -0.04, 0]}
        opacity={theme === 'night' ? 0.65 : 0.42}
        scale={11}
        blur={2.0}
        far={4}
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
      ? 'radial-gradient(circle at 50% 48%, #1B1917 0%, #0E0D0C 100%)'
      : props.theme === 'sepia'
        ? 'radial-gradient(circle at 50% 48%, #D2C1A8 0%, #B8A284 100%)'
        : 'radial-gradient(circle at 50% 48%, #DDD6CA 0%, #C5BCB0 100%)';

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

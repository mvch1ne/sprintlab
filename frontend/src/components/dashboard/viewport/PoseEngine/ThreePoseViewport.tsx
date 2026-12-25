// ─── Three.js WebGL 3D Biomechanics Studio Viewport ──────────────────────────
// Lazy-loaded Ralph Mann-inspired sculpted, articulated 3D athletic mannequin
// on a scrolling virtual athletics track with PBR lighting, soft cast shadows,
// 3D ground-contact ripples, CoM plumb line + motion ribbon, and full OrbitControls
// (360° drag orbit, smooth mouse-wheel zoom, right-drag pan, and camera presets).
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Keypoint } from './usePoseLandmarker';
import type { GroundContactEvent } from '../../useSprintMetrics';
import type { ComTrailPoint } from './poseRenderers';
import { liftPoseTo3D, type CameraPresetKey, type Vec3 } from '@/lib/pose3d';
import {
  createInitialCanvas3DState,
  renderCanvas3DFrame,
  applyCanvas3DPreset,
} from './canvas3dFallback';

export interface ThreeCameraHandle {
  setPreset: (preset: CameraPresetKey) => void;
  zoomBy: (factor: number) => void;
  reset: () => void;
}

interface Props {
  keypoints: Keypoint[];
  sprintDirection: 'ltr' | 'rtl';
  flipH: boolean;
  currentFrame: number;
  groundContacts: GroundContactEvent[];
  comTrail?: ComTrailPoint[];
  updatePoseRef?: React.MutableRefObject<((kp: Keypoint[]) => void) | null>;
  cameraCommandRef?: React.MutableRefObject<ThreeCameraHandle | null>;
}

const UP = new THREE.Vector3(0, 1, 0);
const TARGET_CENTER = new THREE.Vector3(0, 1.32, 0);
const MIN_CAM_DIST = 1.6;
const MAX_CAM_DIST = 14.0;

const THREE_PRESET_POS: Record<CameraPresetKey, [number, number, number]> = {
  side: [0, 1.65, 5.4],
  chase: [-3.15, 2.35, 4.35],
  front: [3.25, 2.25, 4.25],
  top: [-0.45, 6.2, 2.1],
};

// Build a smooth LatheGeometry normalized along Y ∈ [0, 1] from (t, radius) control pairs
function createLimbLathe(
  profile: ReadonlyArray<readonly [number, number]>,
  segments = 20,
): THREE.LatheGeometry {
  const pts = profile.map(([t, r]) => new THREE.Vector2(Math.max(0.002, r), t));
  const geo = new THREE.LatheGeometry(pts, segments);
  geo.computeVertexNormals();
  return geo;
}

// Procedural high-contrast athletics track lane texture (scrolls smoothly along U)
function createTrackTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  // Dark charcoal synthetic track base
  ctx.fillStyle = '#0c1220';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle running lane highlight band in the center
  ctx.fillStyle = 'rgba(56, 189, 248, 0.055)';
  ctx.fillRect(0, 160, 512, 192);

  // Subtle fine synthetic track grain lines
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
  ctx.lineWidth = 1;
  for (let y = 0; y < 512; y += 32) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(512, y);
    ctx.stroke();
  }

  // Main lane boundary lines (sky-tinted white)
  ctx.fillStyle = 'rgba(56, 189, 248, 0.42)';
  ctx.fillRect(0, 158, 512, 4);
  ctx.fillRect(0, 350, 512, 4);

  // Outer secondary lane lines
  ctx.fillStyle = 'rgba(148, 163, 184, 0.18)';
  ctx.fillRect(0, 48, 512, 2);
  ctx.fillRect(0, 462, 512, 2);

  // Transverse distance tick marks (every 1 torso-unit)
  ctx.fillStyle = 'rgba(226, 232, 240, 0.24)';
  ctx.fillRect(0, 0, 3, 512);
  ctx.fillStyle = 'rgba(226, 232, 240, 0.10)';
  ctx.fillRect(256, 158, 2, 196);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 4);
  tex.anisotropy = 8;
  return tex;
}

function speedToRGB(v: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, v / 11));
  if (t < 0.35) return [0.22, 0.74, 0.97]; // sky
  if (t < 0.65) return [0.20, 0.83, 0.60]; // emerald
  if (t < 0.85) return [0.98, 0.80, 0.08]; // gold
  return [0.98, 0.57, 0.24]; // orange
}

export default function ThreePoseViewport({
  keypoints,
  sprintDirection,
  flipH,
  currentFrame,
  groundContacts,
  comTrail,
  updatePoseRef,
  cameraCommandRef,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [rendererMode, setRendererMode] = useState<'webgl' | 'canvas'>('webgl');

  const latestRef = useRef({
    sprintDirection,
    flipH,
    currentFrame,
    groundContacts,
    comTrail,
  });
  useEffect(() => {
    latestRef.current = {
      sprintDirection,
      flipH,
      currentFrame,
      groundContacts,
      comTrail,
    };
  }, [sprintDirection, flipH, currentFrame, groundContacts, comTrail]);

  const currentKpRef = useRef<Keypoint[]>(keypoints);
  const applyPoseFnRef = useRef<((kp: Keypoint[]) => void) | null>(null);

  // ── WebGL Three.js Studio Effect (when rendererMode === 'webgl') ─────────
  useEffect(() => {
    if (rendererMode !== 'webgl') return;
    const container = containerRef.current;
    if (!container) return;

    // Safely probe WebGL with powerPreference: 'default' (avoids hybrid-GPU
    // D3D11 adapter-switch crashes in Electron on Windows laptops).
    const canvasEl = document.createElement('canvas');
    const glCtx =
      canvasEl.getContext('webgl2', {
        antialias: true,
        alpha: false,
        powerPreference: 'default',
        failIfMajorPerformanceCaveat: false,
      }) ??
      canvasEl.getContext('webgl', {
        antialias: true,
        alpha: false,
        powerPreference: 'default',
        failIfMajorPerformanceCaveat: false,
      }) ??
      canvasEl.getContext('webgl', {
        antialias: false,
        alpha: false,
        failIfMajorPerformanceCaveat: false,
      });

    if (!glCtx) {
      queueMicrotask(() => setRendererMode('canvas'));
      return;
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas: canvasEl,
        context: glCtx as WebGLRenderingContext,
        antialias: true,
        powerPreference: 'default',
      });
    } catch {
      queueMicrotask(() => setRendererMode('canvas'));
      return;
    }

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setRendererMode('canvas');
    };
    canvasEl.addEventListener('webglcontextlost', onContextLost);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth || 640, container.clientHeight || 400);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    // ── Scene, Atmosphere & Studio 3-Point Lighting ─────────────────────────
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x070b14);
    scene.fog = new THREE.FogExp2(0x070b14, 0.075);

    const camera = new THREE.PerspectiveCamera(
      40,
      (container.clientWidth || 640) / Math.max(1, container.clientHeight || 400),
      0.1,
      60,
    );
    camera.position.set(...THREE_PRESET_POS.chase);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(TARGET_CENTER);
    controls.enableDamping = true;
    controls.dampingFactor = 0.1;
    controls.rotateSpeed = 0.85;
    controls.enableZoom = true;
    controls.zoomSpeed = 2.2;
    controls.enablePan = true;
    controls.minDistance = MIN_CAM_DIST;
    controls.maxDistance = MAX_CAM_DIST;
    controls.maxPolarAngle = Math.PI * 0.492; // stay above track floor
    controls.update();

    const hemiLight = new THREE.HemisphereLight(0xcbe8ff, 0x1e293b, 0.95);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.85);
    keyLight.position.set(3.8, 7.5, 4.8);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(512, 512);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 20;
    keyLight.shadow.camera.left = -3.5;
    keyLight.shadow.camera.right = 3.5;
    keyLight.shadow.camera.top = 3.5;
    keyLight.shadow.camera.bottom = -3.5;
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.05);
    rimLight.position.set(-4.5, 4.0, -4.8);
    scene.add(rimLight);

    const fillLight = new THREE.DirectionalLight(0xfb923c, 0.35);
    fillLight.position.set(2.0, 1.5, -4.0);
    scene.add(fillLight);

    // ── Scrolling 3D Athletics Track Plane ──────────────────────────────────
    const trackTex = createTrackTexture();
    const trackGeo = new THREE.PlaneGeometry(24, 10);
    const trackMat = new THREE.MeshStandardMaterial({
      map: trackTex,
      roughness: 0.85,
      metalness: 0.08,
    });
    const trackMesh = new THREE.Mesh(trackGeo, trackMat);
    trackMesh.rotation.x = -Math.PI / 2;
    trackMesh.receiveShadow = true;
    scene.add(trackMesh);

    // ── Ralph Mann-Inspired Sculpted Biomechanics Athlete Materials ─────────
    const matLeft = new THREE.MeshStandardMaterial({
      color: 0x34d399,
      roughness: 0.34,
      metalness: 0.14,
    });
    const matRight = new THREE.MeshStandardMaterial({
      color: 0xfb923c,
      roughness: 0.34,
      metalness: 0.14,
    });
    const matTorso = new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      roughness: 0.36,
      metalness: 0.22,
    });
    const matCeramic = new THREE.MeshStandardMaterial({
      color: 0xdbe4ee,
      roughness: 0.32,
      metalness: 0.16,
    });
    const matJoint = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.26,
      metalness: 0.55,
    });
    const matVisor = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.18,
      metalness: 0.75,
    });
    const matCom = new THREE.MeshStandardMaterial({
      color: 0xa78bfa,
      emissive: 0x7c3aed,
      emissiveIntensity: 0.85,
      roughness: 0.2,
    });

    // ── Sculpted Anatomical Geometries (normalized Y ∈ [0, 1]) ──────────────
    const geoThigh = createLimbLathe([
      [0.0, 0.01],
      [0.04, 0.115],
      [0.18, 0.142],
      [0.45, 0.132],
      [0.78, 0.102],
      [0.95, 0.082],
      [1.0, 0.01],
    ]);
    const geoShin = createLimbLathe([
      [0.0, 0.01],
      [0.05, 0.082],
      [0.24, 0.098], // athletic gastrocnemius calf bulge
      [0.48, 0.084],
      [0.78, 0.056],
      [0.95, 0.048],
      [1.0, 0.01],
    ]);
    const geoUpperArm = createLimbLathe([
      [0.0, 0.01],
      [0.08, 0.088],
      [0.32, 0.092], // deltoid/bicep contour
      [0.72, 0.072],
      [0.94, 0.060],
      [1.0, 0.01],
    ]);
    const geoForearm = createLimbLathe([
      [0.0, 0.01],
      [0.08, 0.062],
      [0.30, 0.068],
      [0.78, 0.046],
      [0.95, 0.040],
      [1.0, 0.01],
    ]);
    const geoTorso = createLimbLathe(
      [
        [0.0, 0.01],
        [0.06, 0.19], // pelvis base
        [0.24, 0.175], // narrow athletic waist
        [0.52, 0.205], // lower ribcage
        [0.78, 0.245], // broad chest / lats
        [0.94, 0.21], // trapezius slope
        [1.0, 0.01],
      ],
      24,
    );
    const geoNeck = createLimbLathe([
      [0.0, 0.01],
      [0.08, 0.078],
      [0.5, 0.068],
      [0.92, 0.072],
      [1.0, 0.01],
    ]);
    const geoJoint = new THREE.SphereGeometry(1, 18, 14);
    const geoFoot = createLimbLathe([
      [0.0, 0.01],
      [0.06, 0.068], // heel cup
      [0.35, 0.062], // arch
      [0.75, 0.066], // forefoot ball
      [0.95, 0.042], // spike toe box
      [1.0, 0.008],
    ]);

    const athleteGroup = new THREE.Group();
    scene.add(athleteGroup);

    const makeMesh = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = true;
      m.receiveShadow = true;
      athleteGroup.add(m);
      return m;
    };

    // Limb & torso meshes
    const meshes = {
      torso: makeMesh(geoTorso, matTorso),
      neck: makeMesh(geoNeck, matCeramic),
      lThigh: makeMesh(geoThigh, matLeft),
      lShin: makeMesh(geoShin, matLeft),
      lFoot: makeMesh(geoFoot, matLeft),
      rThigh: makeMesh(geoThigh, matRight),
      rShin: makeMesh(geoShin, matRight),
      rFoot: makeMesh(geoFoot, matRight),
      lUpperArm: makeMesh(geoUpperArm, matCeramic),
      lForearm: makeMesh(geoForearm, matCeramic),
      rUpperArm: makeMesh(geoUpperArm, matCeramic),
      rForearm: makeMesh(geoForearm, matCeramic),
    };

    // Sculpted Head group (cranium ellipsoid + subtle dark visor facing +X)
    const headGroup = new THREE.Group();
    const craniumGeo = new THREE.SphereGeometry(0.165, 22, 18);
    const cranium = new THREE.Mesh(craniumGeo, matCeramic);
    cranium.scale.set(1.06, 1.18, 0.92);
    cranium.castShadow = true;
    headGroup.add(cranium);

    const visorGeo = new THREE.CylinderGeometry(
      0.162,
      0.156,
      0.065,
      18,
      1,
      true,
      -Math.PI * 0.32,
      Math.PI * 0.64,
    );
    const visor = new THREE.Mesh(visorGeo, matVisor);
    visor.rotation.y = Math.PI / 2; // face +X sprint direction
    visor.position.set(0.015, 0.025, 0);
    headGroup.add(visor);
    athleteGroup.add(headGroup);

    // Articulated ball joints
    const jointDefs: Array<[number, number, THREE.Material]> = [
      [5, 0.095, matTorso], // L shoulder
      [6, 0.095, matTorso], // R shoulder
      [7, 0.068, matJoint], // L elbow
      [8, 0.068, matJoint], // R elbow
      [9, 0.056, matCeramic], // L hand
      [10, 0.056, matCeramic], // R hand
      [11, 0.105, matLeft], // L hip
      [12, 0.105, matRight], // R hip
      [13, 0.088, matLeft], // L knee
      [14, 0.088, matRight], // R knee
      [15, 0.060, matJoint], // L ankle
      [16, 0.060, matJoint], // R ankle
    ];
    const jointMeshes = new Map<number, { mesh: THREE.Mesh; radius: number }>();
    for (const [idx, radius, mat] of jointDefs) {
      const m = makeMesh(geoJoint, mat);
      m.scale.setScalar(radius);
      jointMeshes.set(idx, { mesh: m, radius });
    }

    // ── In-Scene Biomechanics Visuals: CoM Sphere, Plumb Line, Ripples, Trail ─
    const comSphere = new THREE.Mesh(geoJoint, matCom);
    comSphere.scale.setScalar(0.065);
    scene.add(comSphere);

    const plumbGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 1, 0),
    ]);
    const plumbMat = new THREE.LineDashedMaterial({
      color: 0xa78bfa,
      dashSize: 0.06,
      gapSize: 0.04,
      transparent: true,
      opacity: 0.7,
    });
    const plumbLine = new THREE.Line(plumbGeo, plumbMat);
    scene.add(plumbLine);

    const makeRipple = (color: number) => {
      const grp = new THREE.Group();
      const innerGeo = new THREE.RingGeometry(0.16, 0.21, 32);
      const outerGeo = new THREE.RingGeometry(0.28, 0.31, 32);
      const innerMat = new THREE.MeshBasicMaterial({
        color,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85,
      });
      const outerMat = new THREE.MeshBasicMaterial({
        color,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.35,
      });
      const m1 = new THREE.Mesh(innerGeo, innerMat);
      const m2 = new THREE.Mesh(outerGeo, outerMat);
      m1.rotation.x = -Math.PI / 2;
      m2.rotation.x = -Math.PI / 2;
      grp.add(m1, m2);
      grp.visible = false;
      scene.add(grp);
      return { grp, innerGeo, outerGeo, innerMat, outerMat };
    };
    const leftRipple = makeRipple(0x4ade80);
    const rightRipple = makeRipple(0xfb923c);

    // 3D velocity-colored CoM motion ribbon
    const MAX_TRAIL = 42;
    const trailPos = new Float32Array(MAX_TRAIL * 3);
    const trailCol = new Float32Array(MAX_TRAIL * 3);
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
    trailGeo.setAttribute('color', new THREE.BufferAttribute(trailCol, 3));
    trailGeo.setDrawRange(0, 0);
    const trailMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
    });
    const trailLine = new THREE.Line(trailGeo, trailMat);
    scene.add(trailLine);

    // Scratch vectors (zero per-frame allocations)
    const vA = new THREE.Vector3();
    const vB = new THREE.Vector3();
    const vDir = new THREE.Vector3();
    const qRot = new THREE.Quaternion();

    const orientLimb = (
      mesh: THREE.Mesh,
      a: Vec3 | undefined | null,
      b: Vec3 | undefined | null,
      scaleX = 1,
      scaleZ = 1,
    ) => {
      if (!a || !b) {
        mesh.visible = false;
        return;
      }
      vA.set(a.x, a.y, a.z);
      vB.set(b.x, b.y, b.z);
      vDir.subVectors(vB, vA);
      const len = vDir.length();
      if (len < 0.02) {
        mesh.visible = false;
        return;
      }
      mesh.visible = true;
      mesh.position.copy(vA);
      vDir.divideScalar(len);
      qRot.setFromUnitVectors(UP, vDir);
      mesh.quaternion.copy(qRot);
      mesh.scale.set(scaleX, len, scaleZ);
    };

    const applyPose = (kp: Keypoint[]) => {
      currentKpRef.current = kp;
      const st = latestRef.current;
      const forwardSign: 1 | -1 =
        (st.sprintDirection === 'ltr' ? 1 : -1) * (st.flipH ? -1 : 1) >= 0
          ? 1
          : -1;

      const lifted = liftPoseTo3D(kp, forwardSign, 0.35);
      if (!lifted) {
        athleteGroup.visible = false;
        comSphere.visible = false;
        plumbLine.visible = false;
        leftRipple.grp.visible = false;
        rightRipple.grp.visible = false;
        renderer.render(scene, camera);
        return;
      }
      athleteGroup.visible = true;

      // Scroll virtual track smoothly with athlete's real horizontal progress
      trackTex.offset.x =
        (((lifted.originX * forwardSign) / lifted.scalePx) * (16 / 24)) % 1;

      const j = lifted.joints;

      // Torso (elliptical cross-section wider laterally in Z than front-to-back in X)
      orientLimb(meshes.torso, lifted.hipMid, lifted.shoMid, 0.82, 1.38);
      orientLimb(meshes.neck, lifted.shoMid, lifted.neck, 1, 1);

      // Head
      if (lifted.headCenter) {
        headGroup.visible = true;
        headGroup.position.set(
          lifted.headCenter.x,
          lifted.headCenter.y,
          lifted.headCenter.z,
        );
        if (lifted.shoMid && lifted.hipMid) {
          const lean = Math.atan2(
            lifted.shoMid.x - lifted.hipMid.x,
            Math.max(0.1, lifted.shoMid.y - lifted.hipMid.y),
          );
          headGroup.rotation.set(0, 0, -lean * 0.45);
        }
      } else {
        headGroup.visible = false;
      }

      // Legs & sprint spikes
      orientLimb(meshes.lThigh, j.get(11), j.get(13), 1, 1);
      orientLimb(meshes.lShin, j.get(13), j.get(15), 1, 1);
      orientLimb(meshes.lFoot, j.get(19) ?? j.get(15), j.get(17), 0.9, 0.85);

      orientLimb(meshes.rThigh, j.get(12), j.get(14), 1, 1);
      orientLimb(meshes.rShin, j.get(14), j.get(16), 1, 1);
      orientLimb(meshes.rFoot, j.get(22) ?? j.get(16), j.get(20), 0.9, 0.85);

      // Arms
      orientLimb(meshes.lUpperArm, j.get(5), j.get(7), 1, 1);
      orientLimb(meshes.lForearm, j.get(7), j.get(9), 1, 1);
      orientLimb(meshes.rUpperArm, j.get(6), j.get(8), 1, 1);
      orientLimb(meshes.rForearm, j.get(8), j.get(10), 1, 1);

      // Articulated joint spheres
      for (const [idx, { mesh }] of jointMeshes) {
        const pt = j.get(idx);
        if (pt) {
          mesh.visible = true;
          mesh.position.set(pt.x, pt.y, pt.z);
        } else {
          mesh.visible = false;
        }
      }

      // CoM sphere + vertical plumb line
      if (lifted.com) {
        comSphere.visible = true;
        comSphere.position.set(lifted.com.x, lifted.com.y, lifted.com.z);
        plumbLine.visible = true;
        const posArr = plumbGeo.attributes.position as THREE.BufferAttribute;
        posArr.setXYZ(0, lifted.com.x, lifted.com.y, lifted.com.z);
        posArr.setXYZ(1, lifted.com.x, 0.006, lifted.com.z);
        posArr.needsUpdate = true;
        plumbLine.computeLineDistances();
      } else {
        comSphere.visible = false;
        plumbLine.visible = false;
      }

      // Active ground-contact ripple rings on virtual track surface
      const updateRipple = (
        foot: 'left' | 'right',
        ripple: typeof leftRipple,
      ) => {
        const active = st.groundContacts.some(
          (c) =>
            c.foot === foot &&
            st.currentFrame >= c.contactFrame &&
            st.currentFrame <= c.liftFrame,
        );
        const fPt =
          j.get(foot === 'left' ? 17 : 20) ?? j.get(foot === 'left' ? 15 : 16);
        if (active && fPt) {
          ripple.grp.visible = true;
          ripple.grp.position.set(fPt.x, 0.008, fPt.z);
        } else {
          ripple.grp.visible = false;
        }
      };
      updateRipple('left', leftRipple);
      updateRipple('right', rightRipple);

      // 3D CoM velocity-colored trajectory ribbon
      const trail = st.comTrail;
      if (trail && trail.length > 2) {
        const startF = Math.max(0, st.currentFrame - (MAX_TRAIL - 1));
        const endF = Math.min(trail.length - 1, st.currentFrame);
        let count = 0;
        for (let i = startF; i <= endF && count < MAX_TRAIL; i++) {
          const p = trail[i];
          if (p.x == null || p.y == null) continue;
          const wx = ((p.x - lifted.originX) * forwardSign) / lifted.scalePx;
          const wy = Math.max(0.05, (lifted.originY - p.y) / lifted.scalePx);
          trailPos[count * 3] = wx;
          trailPos[count * 3 + 1] = wy;
          trailPos[count * 3 + 2] = 0;
          const [r, g, b] = speedToRGB(p.speed ?? 6);
          trailCol[count * 3] = r;
          trailCol[count * 3 + 1] = g;
          trailCol[count * 3 + 2] = b;
          count++;
        }
        trailGeo.setDrawRange(0, count);
        (trailGeo.attributes.position as THREE.BufferAttribute).needsUpdate =
          true;
        (trailGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
      } else {
        trailGeo.setDrawRange(0, 0);
      }

      renderer.render(scene, camera);
    };

    applyPoseFnRef.current = applyPose;
    if (updatePoseRef) updatePoseRef.current = applyPose;

    // Camera command API (presets, zoom in/out, reset)
    const setPreset = (preset: CameraPresetKey) => {
      const [px, py, pz] = THREE_PRESET_POS[preset];
      camera.position.set(px, py, pz);
      controls.target.copy(TARGET_CENTER);
      controls.update();
      renderer.render(scene, camera);
    };
    const zoomBy = (factor: number) => {
      const offset = camera.position.clone().sub(controls.target);
      const nextLen = Math.max(
        MIN_CAM_DIST,
        Math.min(MAX_CAM_DIST, offset.length() * factor),
      );
      offset.setLength(nextLen);
      camera.position.copy(controls.target).add(offset);
      controls.update();
      renderer.render(scene, camera);
    };
    const reset = () => setPreset('chase');

    if (cameraCommandRef) {
      cameraCommandRef.current = { setPreset, zoomBy, reset };
    }

    // Smooth damped OrbitControls loop while interacting
    let rafId = 0;
    const tick = () => {
      rafId = requestAnimationFrame(tick);
      if (controls.update()) {
        renderer.render(scene, camera);
      }
    };
    rafId = requestAnimationFrame(tick);

    const ro = new ResizeObserver(() => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (!w || !h) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      renderer.render(scene, camera);
    });
    ro.observe(container);

    // Initial render
    applyPose(currentKpRef.current);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      canvasEl.removeEventListener('webglcontextlost', onContextLost);
      if (updatePoseRef) updatePoseRef.current = null;
      if (cameraCommandRef) cameraCommandRef.current = null;
      applyPoseFnRef.current = null;
      controls.dispose();

      // Dispose all GPU resources cleanly
      for (const geo of [
        trackGeo,
        geoThigh,
        geoShin,
        geoUpperArm,
        geoForearm,
        geoTorso,
        geoNeck,
        geoJoint,
        geoFoot,
        craniumGeo,
        visorGeo,
        plumbGeo,
        leftRipple.innerGeo,
        leftRipple.outerGeo,
        rightRipple.innerGeo,
        rightRipple.outerGeo,
        trailGeo,
      ]) {
        geo.dispose();
      }
      for (const mat of [
        trackMat,
        matLeft,
        matRight,
        matTorso,
        matCeramic,
        matJoint,
        matVisor,
        matCom,
        plumbMat,
        leftRipple.innerMat,
        leftRipple.outerMat,
        rightRipple.innerMat,
        rightRipple.outerMat,
        trailMat,
      ]) {
        mat.dispose();
      }
      trackTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [rendererMode, updatePoseRef, cameraCommandRef]);

  // ── Seamless Canvas2D 3D Fallback Effect (when WebGL is unavailable/lost) ─
  useEffect(() => {
    if (rendererMode !== 'canvas') return;
    const container = containerRef.current;
    if (!container) return;

    const canvas = document.createElement('canvas');
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    container.appendChild(canvas);

    const state = createInitialCanvas3DState();
    let targetDist = state.camera.distance;
    let zoomRaf = 0;
    let dragMode: 'none' | 'orbit' | 'pan' = 'none';
    let startX = 0;
    let startY = 0;
    let startYaw = 0;
    let startPitch = 0;
    let startPanX = 0;
    let startPanY = 0;

    const draw = (kp: Keypoint[]) => {
      currentKpRef.current = kp;
      const st = latestRef.current;
      const forwardSign: 1 | -1 =
        (st.sprintDirection === 'ltr' ? 1 : -1) * (st.flipH ? -1 : 1) >= 0
          ? 1
          : -1;
      renderCanvas3DFrame({
        canvas,
        kp,
        forwardSign,
        currentFrame: st.currentFrame,
        groundContacts: st.groundContacts,
        comTrail: st.comTrail,
        state,
      });
    };

    const kickSmoothZoom = () => {
      if (zoomRaf) return;
      const step = () => {
        const diff = targetDist - state.camera.distance;
        if (Math.abs(diff) < 0.008) {
          state.camera.distance = targetDist;
          zoomRaf = 0;
          draw(currentKpRef.current);
          return;
        }
        state.camera.distance += diff * 0.24;
        draw(currentKpRef.current);
        zoomRaf = requestAnimationFrame(step);
      };
      zoomRaf = requestAnimationFrame(step);
    };

    applyPoseFnRef.current = draw;
    if (updatePoseRef) updatePoseRef.current = draw;

    if (cameraCommandRef) {
      cameraCommandRef.current = {
        setPreset: (preset) => {
          applyCanvas3DPreset(state, preset);
          targetDist = state.camera.distance;
          draw(currentKpRef.current);
        },
        zoomBy: (factor) => {
          targetDist = Math.max(
            MIN_CAM_DIST,
            Math.min(MAX_CAM_DIST, targetDist * factor),
          );
          kickSmoothZoom();
        },
        reset: () => {
          applyCanvas3DPreset(state, 'chase');
          targetDist = state.camera.distance;
          draw(currentKpRef.current);
        },
      };
    }

    const onMouseDown = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      dragMode = e.button === 2 || e.shiftKey ? 'pan' : 'orbit';
      startX = e.clientX;
      startY = e.clientY;
      startYaw = state.camera.yaw;
      startPitch = state.camera.pitch;
      startPanX = state.panX;
      startPanY = state.panY;
    };
    const onMouseMove = (e: MouseEvent) => {
      if (dragMode === 'none') return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (dragMode === 'orbit') {
        state.camera.yaw = startYaw + dx * 0.009;
        state.camera.pitch = Math.max(-0.2, Math.min(1.35, startPitch + dy * 0.007));
      } else {
        state.panX = startPanX + dx;
        state.panY = startPanY + dy;
      }
      draw(currentKpRef.current);
    };
    const onMouseUp = () => {
      dragMode = 'none';
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const clampedDelta = Math.max(-240, Math.min(240, e.deltaY));
      const factor = Math.exp(clampedDelta * 0.0022);
      targetDist = Math.max(
        MIN_CAM_DIST,
        Math.min(MAX_CAM_DIST, targetDist * factor),
      );
      kickSmoothZoom();
    };
    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    canvas.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', onContextMenu);

    const ro = new ResizeObserver(() => draw(currentKpRef.current));
    ro.observe(container);

    draw(currentKpRef.current);

    return () => {
      if (zoomRaf) cancelAnimationFrame(zoomRaf);
      ro.disconnect();
      canvas.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('contextmenu', onContextMenu);
      if (updatePoseRef) updatePoseRef.current = null;
      if (cameraCommandRef) cameraCommandRef.current = null;
      applyPoseFnRef.current = null;
      if (canvas.parentNode === container) container.removeChild(canvas);
    };
  }, [rendererMode, updatePoseRef, cameraCommandRef]);

  // Re-apply pose when React props update (frame scrub, direction, flip, contacts)
  useEffect(() => {
    applyPoseFnRef.current?.(keypoints);
  }, [
    keypoints,
    sprintDirection,
    flipH,
    currentFrame,
    groundContacts,
    comTrail,
    rendererMode,
  ]);

  return (
    <div className="absolute inset-0 w-full h-full select-none">
      <div
        ref={containerRef}
        className="absolute inset-0 w-full h-full cursor-grab active:cursor-grabbing"
      />
      <div className="absolute bottom-3 right-3 px-1.5 py-0.5 rounded-sm bg-zinc-950/75 border border-zinc-800 text-[9px] font-mono uppercase tracking-wider text-zinc-400 pointer-events-none">
        {rendererMode === 'webgl' ? 'WebGL 3D' : 'Canvas 3D'}
      </div>
    </div>
  );
}

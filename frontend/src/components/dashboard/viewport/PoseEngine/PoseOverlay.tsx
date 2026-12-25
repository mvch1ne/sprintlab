// ─── Pose Overlay Canvas ──────────────────────────────────────────────────────
import { useEffect, useRef, useCallback } from 'react';
import type { Keypoint } from './usePoseLandmarker';
import type { GroundContactEvent } from '../../useSprintMetrics';
import type { CoMEvent } from '../../VideoContext';
import { LANDMARKS, CONNECTIONS, REGION_COLORS } from './poseConfig';
import { computeSegmentalCoM } from '../../sprintMath';
import {
  videoNormToScreen,
  screenToVideoNorm,
  type ViewportTransform,
} from '@/lib/viewportCoords';

export type ViewMode = 'video' | 'skeleton' | 'body' | 'neon' | 'grad' | 'analytics' | 'bio';

export interface ManualContact {
  id: string;
  foot: 'left' | 'right';
  contactFrame: number;
  liftFrame?: number; // optional override; computed from fps when absent
  contactSite: { x: number; y: number }; // inference-frame pixel coords
}

export interface SprintMarker {
  frame: number;
  site: { x: number; y: number }; // inference-frame pixel coords
}

interface Props {
  keypoints: Keypoint[];
  frameWidth: number;
  frameHeight: number;
  videoNatWidth: number;
  videoNatHeight: number;
  visibilityMap: Record<number, boolean>;
  showLabels: boolean;
  viewMode?: ViewMode;
  // Imperative ref — assign to allow rAF loop to call draw() directly
  // without going through React state (eliminates pose lag at non-1x speeds)
  drawRef?: React.MutableRefObject<((kp: Keypoint[]) => void) | null>;
  groundContacts?: GroundContactEvent[];
  // Annotation mode
  annotateMode?: 'off' | 'left' | 'right' | 'start' | 'finish';
  currentFrame?: number;
  onAddContact?: (c: ManualContact) => void;
  onMoveContact?: (id: string, site: { x: number; y: number }) => void;
  onDeleteContact?: (id: string) => void;
  // Sprint start/finish markers
  sprintStart?: SprintMarker | null;
  sprintFinish?: SprintMarker | null;
  onSetMarker?: (type: 'start' | 'finish', frame: number, site: { x: number; y: number }) => void;
  onClearMarker?: (type: 'start' | 'finish') => void;
  // Centre of mass
  showCoM?: boolean;
  comEvents?: CoMEvent[];
  showCoMEvents?: boolean;
  flipH?: boolean;
  transform?: ViewportTransform;
}

const SCORE_THRESHOLD = 0.43;
const DOT_RADIUS = 4;
const LINE_WIDTH = 1.5;
const DEFAULT_TRANSFORM: ViewportTransform = { scale: 1, x: 0, y: 0 };

export const PoseOverlay = ({
  keypoints,
  frameWidth,
  frameHeight,
  videoNatWidth,
  videoNatHeight,
  visibilityMap,
  showLabels,
  viewMode = 'video',
  drawRef,
  groundContacts = [],
  annotateMode = 'off',
  currentFrame = 0,
  onAddContact,
  onMoveContact,
  onDeleteContact,
  sprintStart = null,
  sprintFinish = null,
  onSetMarker,
  onClearMarker,
  showCoM = false,
  comEvents = [],
  showCoMEvents = true,
  flipH = false,
  transform = DEFAULT_TRANSFORM,
}: Props) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mousePosRef = useRef<{ x: number; y: number } | null>(null);

  // Single consolidated ref for latest non-keypoint props so imperative draw
  // and mouse handlers never go stale without 17 separate ref/effect pairs.
  const latestRef = useRef({
    frameWidth,
    frameHeight,
    videoNatWidth,
    videoNatHeight,
    visibilityMap,
    showLabels,
    viewMode,
    groundContacts,
    annotateMode,
    currentFrame,
    onAddContact,
    onMoveContact,
    onDeleteContact,
    sprintStart,
    sprintFinish,
    onSetMarker,
    onClearMarker,
    showCoM,
    comEvents,
    showCoMEvents,
    flipH,
    transform,
  });

  useEffect(() => {
    latestRef.current = {
      frameWidth,
      frameHeight,
      videoNatWidth,
      videoNatHeight,
      visibilityMap,
      showLabels,
      viewMode,
      groundContacts,
      annotateMode,
      currentFrame,
      onAddContact,
      onMoveContact,
      onDeleteContact,
      sprintStart,
      sprintFinish,
      onSetMarker,
      onClearMarker,
      showCoM,
      comEvents,
      showCoMEvents,
      flipH,
      transform,
    };
  }, [
    frameWidth,
    frameHeight,
    videoNatWidth,
    videoNatHeight,
    visibilityMap,
    showLabels,
    viewMode,
    groundContacts,
    annotateMode,
    currentFrame,
    onAddContact,
    onMoveContact,
    onDeleteContact,
    sprintStart,
    sprintFinish,
    onSetMarker,
    onClearMarker,
    showCoM,
    comEvents,
    showCoMEvents,
    flipH,
    transform,
  ]);

  // Annotation interaction state
  const draggingRef = useRef<{ id: string; offsetX: number; offsetY: number } | null>(null);
  const tempDragRef = useRef<{ id: string; site: { x: number; y: number } } | null>(null);
  const pendingAddRef = useRef<{ x: number; y: number } | null>(null);

  // Convert inference-frame pixel coords -> canvas screen coords
  const infToCanvas = useCallback((p: { x: number; y: number }, cw: number, ch: number) => {
    const s = latestRef.current;
    return videoNormToScreen(
      { x: p.x / s.frameWidth, y: p.y / s.frameHeight },
      cw,
      ch,
      s.videoNatWidth,
      s.videoNatHeight,
      s.transform,
      s.flipH,
    );
  }, []);

  // Convert canvas screen coords -> inference-frame pixel coords
  const canvasToInf = useCallback((mx: number, my: number, cw: number, ch: number) => {
    const s = latestRef.current;
    const norm = screenToVideoNorm(
      mx,
      my,
      cw,
      ch,
      s.videoNatWidth,
      s.videoNatHeight,
      s.transform,
      s.flipH,
      false,
    );
    return { x: norm.x * s.frameWidth, y: norm.y * s.frameHeight };
  }, []);

  // Keep latest drawn keypoints in a ref so resize/visibility/hover redraws
  // always use the exact frame currently synced with VideoLayer.
  const currentKpRef = useRef<Keypoint[] | null>(null);

  // ── Core imperative draw — accepts keypoints directly ────────────────────
  const drawKp = useCallback((kp: Keypoint[]) => {
    currentKpRef.current = kp;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d')!;

    const cw = canvas.offsetWidth;
    const ch = canvas.offsetHeight;
    if (!cw || !ch) return;
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    ctx.clearRect(0, 0, cw, ch);

    const st = latestRef.current;
    const fw = st.frameWidth;
    const fh = st.frameHeight;
    if (!kp.length || !fw || !fh) return;

    const toCanvas = (p: { x: number; y: number }) => infToCanvas(p, cw, ch);
    const vm = st.visibilityMap;
    const lmMap = new Map(LANDMARKS.map((l) => [l.index, l]));

    const isVisible = (idx: number) => {
      if (!vm[idx]) return false;
      const p = kp[idx];
      return !!p && p.score >= SCORE_THRESHOLD;
    };

    const curVM = st.viewMode;
    if (curVM === 'body' || curVM === 'neon' || curVM === 'grad' || curVM === 'analytics' || curVM === 'bio') {
      // ── Body-type modes ─────────────────────────────────────────────────────
      const get = (idx: number) =>
        isVisible(idx) ? toCanvas(kp[idx]) : null;

      const lSho = get(5),  rSho = get(6);
      const lElb = get(7),  rElb = get(8);
      const lWri = get(9),  rWri = get(10);
      const lHip = get(11), rHip = get(12);
      const lKne = get(13), rKne = get(14);
      const lAnk = get(15), rAnk = get(16);
      const lToe = get(17), rToe = get(20);
      const lHeel = get(19), rHeel = get(22);
      const nose  = get(0);

      const shoMid = lSho && rSho
        ? { x: (lSho.x + rSho.x) / 2, y: (lSho.y + rSho.y) / 2 }
        : null;
      const hipMid = lHip && rHip
        ? { x: (lHip.x + rHip.x) / 2, y: (lHip.y + rHip.y) / 2 }
        : null;

      type Pt = { x: number; y: number } | null;

      if (curVM === 'analytics') {
        // ── Analytics: CONNECTIONS-based, drawn over video, Kinovea-style ────
        const leftIdx  = new Set([5,7,9,11,13,15,17,19,23,25,27,29,31]);
        const rightIdx = new Set([6,8,10,12,14,16,20,22,24,26,28,30,32]);
        for (const [a, b] of CONNECTIONS) {
          if (!isVisible(a) || !isVisible(b)) continue;
          const pa = toCanvas(kp[a]);
          const pb = toCanvas(kp[b]);
          const isL = leftIdx.has(a) && leftIdx.has(b);
          const isR = rightIdx.has(a) && rightIdx.has(b);
          ctx.beginPath();
          ctx.moveTo(pa.x, pa.y);
          ctx.lineTo(pb.x, pb.y);
          ctx.strokeStyle = isL ? '#3b82f6' : isR ? '#ef4444' : 'rgba(255,255,255,0.85)';
          ctx.lineWidth = 2.5;
          ctx.stroke();
        }
        for (const lmDef of LANDMARKS) {
          if (!isVisible(lmDef.index)) continue;
          const { x, y } = toCanvas(kp[lmDef.index]);
          const isL = leftIdx.has(lmDef.index);
          const isR = rightIdx.has(lmDef.index);
          ctx.beginPath();
          ctx.arc(x, y, 5, 0, Math.PI * 2);
          ctx.fillStyle = isL ? '#3b82f6' : isR ? '#ef4444' : '#ffffff';
          ctx.fill();
          ctx.strokeStyle = 'rgba(0,0,0,0.5)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      } else {
        // ── Segment-based: body / neon / grad / bio ────────────────────────
        // Flat filled ellipse segment helper
        const seg = (pa: Pt, pb: Pt, hw: number, fill: string, strokeCol: string, sw: number) => {
          if (!pa || !pb) return;
          const dx = pb.x - pa.x, dy = pb.y - pa.y;
          const len = Math.hypot(dx, dy);
          if (len < 2) return;
          ctx.save();
          ctx.translate((pa.x + pb.x) / 2, (pa.y + pb.y) / 2);
          ctx.rotate(Math.atan2(dy, dx));
          ctx.beginPath();
          ctx.ellipse(0, 0, len / 2 + hw * 0.35, hw, 0, 0, Math.PI * 2);
          ctx.fillStyle = fill;
          ctx.fill();
          ctx.strokeStyle = strokeCol;
          ctx.lineWidth = sw;
          ctx.stroke();
          ctx.restore();
        };

        // Neon glow segment — two-pass: outer glow + bright inner core
        const segNeon = (pa: Pt, pb: Pt, hw: number, color: string) => {
          if (!pa || !pb) return;
          const dx = pb.x - pa.x, dy = pb.y - pa.y;
          const len = Math.hypot(dx, dy);
          if (len < 2) return;
          ctx.save();
          ctx.translate((pa.x + pb.x) / 2, (pa.y + pb.y) / 2);
          ctx.rotate(Math.atan2(dy, dx));
          ctx.shadowColor = color;
          ctx.shadowBlur = 22;
          ctx.beginPath();
          ctx.ellipse(0, 0, len / 2 + hw * 0.35, hw, 0, 0, Math.PI * 2);
          ctx.fillStyle = color + 'bb';
          ctx.fill();
          ctx.shadowBlur = 8;
          ctx.beginPath();
          ctx.ellipse(0, 0, (len / 2 + hw * 0.35) * 0.6, hw * 0.4, 0, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffffaa';
          ctx.fill();
          ctx.restore();
        };

        // Cylindrical gradient — perpendicular gradient (y-axis in local space after rotation)
        const segGrad = (pa: Pt, pb: Pt, hw: number, color: string, highlight: string) => {
          if (!pa || !pb) return;
          const dx = pb.x - pa.x, dy = pb.y - pa.y;
          const len = Math.hypot(dx, dy);
          if (len < 2) return;
          ctx.save();
          ctx.translate((pa.x + pb.x) / 2, (pa.y + pb.y) / 2);
          ctx.rotate(Math.atan2(dy, dx));
          const grd = ctx.createLinearGradient(0, -hw, 0, hw);
          grd.addColorStop(0,    color + '55');
          grd.addColorStop(0.3,  color);
          grd.addColorStop(0.48, highlight);
          grd.addColorStop(0.52, highlight);
          grd.addColorStop(0.7,  color);
          grd.addColorStop(1,    color + '55');
          ctx.beginPath();
          ctx.ellipse(0, 0, len / 2 + hw * 0.35, hw, 0, 0, Math.PI * 2);
          ctx.fillStyle = grd;
          ctx.fill();
          ctx.strokeStyle = 'rgba(0,0,0,0.4)';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.restore();
        };

        if (curVM === 'body') {
          // ── Body: flat ellipses, blue / green / cyan ─────────────────────
          const bC = '#3b82f6', lC = '#10b981', rC = '#06b6d4';
          const S = 'rgba(0,0,0,0.75)', sw = 1.5;
          seg(rHip, rKne,    8,  rC, S, sw); seg(rKne, rAnk,   6, rC, S, sw);
          seg(rHeel, rToe,   3,  rC, S, sw); seg(rSho, rElb,   6, bC, S, sw);
          seg(rElb, rWri,    5,  bC, S, sw); seg(lSho, rSho,   5, bC, S, sw);
          seg(lHip, rHip,    5,  bC, S, sw); seg(shoMid, hipMid, 11, bC, S, sw);
          seg(lHip, lKne,    8,  lC, S, sw); seg(lKne, lAnk,   6, lC, S, sw);
          seg(lHeel, lToe,   3,  lC, S, sw); seg(lSho, lElb,   6, bC, S, sw);
          seg(lElb, lWri,    5,  bC, S, sw);
          for (const wri of [lWri, rWri]) {
            if (!wri) continue;
            ctx.beginPath(); ctx.arc(wri.x, wri.y, 4, 0, Math.PI * 2);
            ctx.fillStyle = bC; ctx.fill();
            ctx.strokeStyle = S; ctx.lineWidth = sw; ctx.stroke();
          }
          if (nose) {
            ctx.beginPath(); ctx.arc(nose.x, nose.y, 11, 0, Math.PI * 2);
            ctx.fillStyle = bC; ctx.fill();
            ctx.strokeStyle = S; ctx.lineWidth = sw; ctx.stroke();
          }

        } else if (curVM === 'neon') {
          // ── Neon glow: electric cyan body / lime left / magenta right ─────
          const bC = '#00e5ff', lC = '#b2ff00', rC = '#ff00e5';
          segNeon(rHip, rKne,    8,  rC); segNeon(rKne, rAnk,   6, rC);
          segNeon(rHeel, rToe,   3,  rC); segNeon(rSho, rElb,   6, bC);
          segNeon(rElb, rWri,    5,  bC); segNeon(lSho, rSho,   5, bC);
          segNeon(lHip, rHip,    5,  bC); segNeon(shoMid, hipMid, 11, bC);
          segNeon(lHip, lKne,    8,  lC); segNeon(lKne, lAnk,   6, lC);
          segNeon(lHeel, lToe,   3,  lC); segNeon(lSho, lElb,   6, bC);
          segNeon(lElb, lWri,    5,  bC);
          for (const wri of [lWri, rWri]) {
            if (!wri) continue;
            ctx.save();
            ctx.shadowColor = bC; ctx.shadowBlur = 18;
            ctx.beginPath(); ctx.arc(wri.x, wri.y, 4, 0, Math.PI * 2);
            ctx.fillStyle = bC + 'bb'; ctx.fill();
            ctx.restore();
          }
          if (nose) {
            ctx.save();
            ctx.shadowColor = bC; ctx.shadowBlur = 22;
            ctx.beginPath(); ctx.arc(nose.x, nose.y, 11, 0, Math.PI * 2);
            ctx.fillStyle = bC + 'bb'; ctx.fill();
            ctx.shadowBlur = 8;
            ctx.beginPath(); ctx.arc(nose.x, nose.y, 5, 0, Math.PI * 2);
            ctx.fillStyle = '#ffffff88'; ctx.fill();
            ctx.restore();
          }

        } else if (curVM === 'grad') {
          // ── Gradient cylinders: perpendicular gradient for 3D sheen ───────
          const bC = '#3b82f6', bH = '#93c5fd';
          const lC = '#10b981', lH = '#6ee7b7';
          const rC = '#06b6d4', rH = '#67e8f9';
          segGrad(rHip, rKne,    8,  rC, rH); segGrad(rKne, rAnk,   6, rC, rH);
          segGrad(rHeel, rToe,   3,  rC, rH); segGrad(rSho, rElb,   6, bC, bH);
          segGrad(rElb, rWri,    5,  bC, bH); segGrad(lSho, rSho,   5, bC, bH);
          segGrad(lHip, rHip,    5,  bC, bH); segGrad(shoMid, hipMid, 11, bC, bH);
          segGrad(lHip, lKne,    8,  lC, lH); segGrad(lKne, lAnk,   6, lC, lH);
          segGrad(lHeel, lToe,   3,  lC, lH); segGrad(lSho, lElb,   6, bC, bH);
          segGrad(lElb, lWri,    5,  bC, bH);
          for (const wri of [lWri, rWri]) {
            if (!wri) continue;
            ctx.beginPath(); ctx.arc(wri.x, wri.y, 4, 0, Math.PI * 2);
            ctx.fillStyle = bH; ctx.fill();
            ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 1; ctx.stroke();
          }
          if (nose) {
            ctx.save();
            ctx.translate(nose.x, nose.y);
            const grd = ctx.createRadialGradient(-4, -4, 1, 0, 0, 11);
            grd.addColorStop(0, bH); grd.addColorStop(1, bC + '88');
            ctx.beginPath(); ctx.arc(0, 0, 11, 0, Math.PI * 2);
            ctx.fillStyle = grd; ctx.fill();
            ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 1; ctx.stroke();
            ctx.restore();
          }

        } else {
          // ── Bio: bold thick outlines, amber left / sky right / white body ─
          const bC = '#f1f5f9', lC = '#f59e0b', rC = '#38bdf8';
          const S = 'rgba(0,0,0,0.85)', sw = 2.5, sc = 1.15;
          seg(rHip, rKne,    Math.round(8*sc),  rC, S, sw); seg(rKne, rAnk,   Math.round(6*sc), rC, S, sw);
          seg(rHeel, rToe,   Math.round(3*sc),  rC, S, sw); seg(rSho, rElb,   Math.round(6*sc), bC, S, sw);
          seg(rElb, rWri,    Math.round(5*sc),  bC, S, sw); seg(lSho, rSho,   Math.round(5*sc), bC, S, sw);
          seg(lHip, rHip,    Math.round(5*sc),  bC, S, sw); seg(shoMid, hipMid, Math.round(11*sc), bC, S, sw);
          seg(lHip, lKne,    Math.round(8*sc),  lC, S, sw); seg(lKne, lAnk,   Math.round(6*sc), lC, S, sw);
          seg(lHeel, lToe,   Math.round(3*sc),  lC, S, sw); seg(lSho, lElb,   Math.round(6*sc), bC, S, sw);
          seg(lElb, lWri,    Math.round(5*sc),  bC, S, sw);
          for (const wri of [lWri, rWri]) {
            if (!wri) continue;
            ctx.beginPath(); ctx.arc(wri.x, wri.y, 5, 0, Math.PI * 2);
            ctx.fillStyle = bC; ctx.fill();
            ctx.strokeStyle = S; ctx.lineWidth = sw; ctx.stroke();
          }
          if (nose) {
            ctx.beginPath(); ctx.arc(nose.x, nose.y, Math.round(11*sc), 0, Math.PI * 2);
            ctx.fillStyle = bC; ctx.fill();
            ctx.strokeStyle = S; ctx.lineWidth = sw; ctx.stroke();
          }
        }
      }
    } else {
      // ── Standard skeleton mode ──────────────────────────────────────────────
      for (const [a, b] of CONNECTIONS) {
        if (!isVisible(a) || !isVisible(b)) continue;
        const pa = toCanvas(kp[a]);
        const pb = toCanvas(kp[b]);
        const rA = lmMap.get(a)?.region ?? 'upper';
        const rB = lmMap.get(b)?.region ?? 'upper';
        const color = REGION_COLORS[rA === rB ? rA : rB];
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.strokeStyle = color;
        ctx.lineWidth = LINE_WIDTH;
        ctx.stroke();
      }

      for (const lmDef of LANDMARKS) {
        if (!isVisible(lmDef.index)) continue;
        const { x, y } = toCanvas(kp[lmDef.index]);
        const color = REGION_COLORS[lmDef.region];
        ctx.beginPath();
        ctx.arc(x, y, DOT_RADIUS, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.6)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    // ── Ground contacts + annotation ────────────────────────────────────────
    const contacts = st.groundContacts;
    const annotate = st.annotateMode;
    if ((contacts.length > 0 || annotate !== 'off') && fw && fh) {
      const toC = toCanvas;

      // Effective positions (drag overrides stored site)
      const tempDrag = tempDragRef.current;
      const effSite = (c: GroundContactEvent) =>
        tempDrag && c.id && tempDrag.id === c.id ? tempDrag.site : c.contactSite;

      const mx = mousePosRef.current?.x ?? -9999;
      const my = mousePosRef.current?.y ?? -9999;
      const HOVER_R = 16;

      // Step brackets between consecutive contacts
      if (contacts.length > 1) {
        const drawStepPair = (
          a: GroundContactEvent,
          b: GroundContactEvent,
          color: string,
          labelColor: string,
        ) => {
          const pa = toC(effSite(a));
          const pb = toC(effSite(b));
          const groundY = Math.max(pa.y, pb.y) + 18;
          ctx.save();
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.2;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(pa.x, groundY);
          ctx.lineTo(pb.x, groundY);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.moveTo(pa.x, groundY - 4); ctx.lineTo(pa.x, groundY + 4);
          ctx.moveTo(pb.x, groundY - 4); ctx.lineTo(pb.x, groundY + 4);
          ctx.stroke();
          if (b.stepLength !== null) {
            const mid = (pa.x + pb.x) / 2;
            ctx.font = '9px "DM Mono", monospace';
            ctx.fillStyle = labelColor;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'bottom';
            ctx.fillText(`${b.stepLength.toFixed(2)}m`, mid, groundY - 5);
          }
          ctx.restore();
        };
        for (let i = 1; i < contacts.length; i++) {
          const a = contacts[i - 1];
          const b = contacts[i];
          if (b.stepLength !== null) {
            const col = b.foot === 'left' ? '#10b981' : '#06b6d4';
            drawStepPair(a, b, col + '99', col);
          }
        }
      }

      // ── Contact nodes ─────────────────────────────────────────────────────
      // Hover detection: × delete button (all contacts in annotate mode)
      let hoveredDeleteId: string | null = null;
      if (annotate !== 'off') {
        for (const c of contacts) {
          if (!c.id) continue;
          const { x: cnx, y: cny } = toC(effSite(c));
          if (Math.hypot((cnx + 9) - mx, (cny - 9) - my) < 8) {
            hoveredDeleteId = c.id;
            break;
          }
        }
      }
      // Hover detection: contact node (not on a delete button)
      let hoveredContact: GroundContactEvent | null = null;
      if (!hoveredDeleteId) {
        for (const c of contacts) {
          const { x: cnx, y: cny } = toC(effSite(c));
          if (Math.hypot(cnx - mx, cny - my) < HOVER_R) {
            hoveredContact = c;
            break;
          }
        }
      }

      // Draw nodes
      contacts.forEach((c, idx) => {
        const { x: cnx, y: cny } = toC(effSite(c));
        const isHov = hoveredContact === c;
        const r = isHov ? 7 : 5;
        const ncol = c.foot === 'left' ? '#10b981' : '#06b6d4';

        // Circle
        ctx.beginPath();
        ctx.arc(cnx, cny, r, 0, Math.PI * 2);
        ctx.fillStyle = isHov ? ncol : ncol + '99';
        ctx.fill();
        if (c.isManual && annotate !== 'off') ctx.setLineDash([2, 2]);
        ctx.strokeStyle = isHov ? 'rgba(255,255,255,0.9)' : 'rgba(0,0,0,0.55)';
        ctx.lineWidth = isHov ? 2 : 1.5;
        ctx.stroke();
        ctx.setLineDash([]);

        // Sequential number
        ctx.font = `bold ${r <= 5 ? 7 : 8}px "DM Mono", monospace`;
        ctx.fillStyle = 'rgba(255,255,255,0.95)';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(idx + 1), cnx, cny);

        // × delete button (all contacts in annotate mode)
        if (c.id && annotate !== 'off') {
          const bx = cnx + r + 2;
          const by = cny - r - 2;
          const isDelHov = hoveredDeleteId === c.id;
          ctx.beginPath();
          ctx.arc(bx, by, 5, 0, Math.PI * 2);
          ctx.fillStyle = isDelHov ? '#ef4444' : 'rgba(239,68,68,0.75)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(0,0,0,0.4)';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.font = 'bold 7px sans-serif';
          ctx.fillStyle = 'white';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('×', bx, by);
        }
      });

      // Tooltip
      if (hoveredContact) {
        const hc = hoveredContact;
        const { x: cnx, y: cny } = toC(effSite(hc));
        const tcol = hc.foot === 'left' ? '#10b981' : '#06b6d4';
        const contactIdx = contacts.indexOf(hc) + 1;
        const lines: string[] = [
          `#${contactIdx} — ${hc.foot === 'left' ? 'Left' : 'Right'} foot${hc.isManual ? ' (manual)' : ''}`,
          `GCT (stance): ${(hc.contactTime * 1000).toFixed(0)} ms`,
          hc.flightTime != null && hc.flightTime > 0.005
            ? `Flight (aerial): ${(hc.flightTime * 1000).toFixed(0)} ms${hc.stepTime != null ? ` · Step T: ${(hc.stepTime * 1000).toFixed(0)} ms` : ''}`
            : 'Flight (aerial): —',
          ...(hc.swingTime != null
            ? [
                `Swing (leg off-ground): ${(hc.swingTime * 1000).toFixed(0)} ms${hc.strideTime != null ? ` · Stride T: ${(hc.strideTime * 1000).toFixed(0)} ms` : ''}`,
              ]
            : []),
          hc.stepLength != null
            ? `Step: ${hc.stepLength.toFixed(2)} m${hc.stepFrequency != null ? ` · Freq: ${hc.stepFrequency.toFixed(2)} Hz` : ''}`
            : 'Step: — (calibrate first)',
          `Frame: ${hc.contactFrame}–${hc.liftFrame}`,
        ];
        ctx.font = '10px "DM Mono", monospace';
        const lineH = 15;
        const pad = { x: 9, y: 6 };
        const maxW = Math.max(...lines.map((l) => ctx.measureText(l).width));
        const bw = maxW + pad.x * 2;
        const bh = lines.length * lineH + pad.y * 2;
        let tx = cnx + 14;
        let ty = cny - bh / 2;
        if (tx + bw > cw - 4) tx = cnx - bw - 14;
        if (ty < 4) ty = 4;
        if (ty + bh > ch - 4) ty = ch - bh - 4;
        ctx.fillStyle = 'rgba(9,9,11,0.92)';
        ctx.fillRect(tx, ty, bw, bh);
        ctx.strokeStyle = tcol;
        ctx.lineWidth = 1;
        ctx.strokeRect(tx, ty, bw, bh);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        lines.forEach((line, i) => {
          ctx.fillStyle = i === 0 ? tcol : '#d4d4d8';
          ctx.fillText(line, tx + pad.x, ty + pad.y + i * lineH);
        });
      }
    }

    // ── Sprint start / finish markers ──────────────────────────────────────
    const markerDefs: Array<{ marker: SprintMarker | null; type: 'start' | 'finish'; color: string; label: string }> = [
      { marker: st.sprintStart, type: 'start', color: '#22d3ee', label: 'START' },
      { marker: st.sprintFinish, type: 'finish', color: '#f97316', label: 'FINISH' },
    ];
    for (const { marker, color, label } of markerDefs) {
      if (!marker || !fw || !fh) continue;
      const mx2 = toCanvas(marker.site).x;
      // Vertical dashed line spanning canvas height
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(mx2, 0);
      ctx.lineTo(mx2, ch);
      ctx.stroke();
      ctx.setLineDash([]);
      // Label badge at top
      ctx.font = 'bold 9px "DM Mono", monospace';
      const tw2 = ctx.measureText(label).width;
      const bw2 = tw2 + 10;
      const bh2 = 14;
      const bx2 = mx2 - bw2 / 2;
      const by2 = 6;
      ctx.fillStyle = color;
      ctx.fillRect(bx2, by2, bw2, bh2);
      ctx.fillStyle = '#000';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, mx2, by2 + bh2 / 2);
      // Frame label
      ctx.font = '8px "DM Mono", monospace';
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(`f${marker.frame}`, mx2, by2 + bh2 + 2);
      // × delete button (top-right of label badge, always in annotate mode OR when marker exists)
      const delR = 5;
      const delBx = bx2 + bw2 + delR + 2;
      const delBy = by2 + bh2 / 2;
      const annotate2 = st.annotateMode;
      const isDelHov2 = annotate2 !== 'off' && Math.hypot(delBx - (mousePosRef.current?.x ?? -9999), delBy - (mousePosRef.current?.y ?? -9999)) < 8;
      ctx.beginPath();
      ctx.arc(delBx, delBy, delR, 0, Math.PI * 2);
      ctx.fillStyle = isDelHov2 ? '#ef4444' : 'rgba(239,68,68,0.75)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.4)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.font = 'bold 7px sans-serif';
      ctx.fillStyle = 'white';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('×', delBx, delBy);
      ctx.restore();
    }

    // ── Centre of mass marker (live, current frame — segmental CoM) ─────────
    if (st.showCoM && fw && fh) {
      const comPt = computeSegmentalCoM(kp, 0.35);
      if (comPt) {
        const { x: cx, y: cy } = toCanvas(comPt);
        const r = 6;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(Math.PI / 4);
        ctx.beginPath();
        ctx.rect(-r, -r, r * 2, r * 2);
        ctx.fillStyle = '#a78bfa';
        ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.6)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();
        ctx.font = 'bold 7px "DM Mono", monospace';
        ctx.fillStyle = '#a78bfa';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText('CoM', cx, cy + r + 3);
      }
    }

    // ── CoM event markers ───────────────────────────────────────────────────
    if (st.showCoMEvents && fw && fh) {
      const events = st.comEvents;
      events.forEach((evt, i) => {
        const { x: ex, y: ey } = toCanvas(evt.comSite);
        const color = '#a78bfa';
        // Vertical dashed line
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.globalAlpha = 0.7;
        ctx.beginPath();
        ctx.moveTo(ex, 0);
        ctx.lineTo(ex, ch);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
        // Diamond at CoM site
        const dr = 5;
        ctx.translate(ex, ey);
        ctx.rotate(Math.PI / 4);
        ctx.beginPath();
        ctx.rect(-dr, -dr, dr * 2, dr * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.5)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
        // Label badge
        const label = `E${i + 1}`;
        ctx.font = 'bold 8px "DM Mono", monospace';
        const lw = ctx.measureText(label).width;
        const bw = lw + 6;
        const bh = 12;
        const bx = ex - bw / 2;
        const by = 22;
        ctx.fillStyle = color;
        ctx.fillRect(bx, by, bw, bh);
        ctx.fillStyle = '#000';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, ex, by + bh / 2);
        // Frame number
        ctx.font = '7px "DM Mono", monospace';
        ctx.fillStyle = color;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(`f${evt.frame}`, ex, by + bh + 2);
      });
    }

    if (st.showLabels && mousePosRef.current) {
      const { x: mx, y: my } = mousePosRef.current;
      let closest: {
        dist: number;
        label: string;
        x: number;
        y: number;
      } | null = null;
      for (const lmDef of LANDMARKS) {
        if (!isVisible(lmDef.index)) continue;
        const { x, y } = toCanvas(kp[lmDef.index]);
        const dist = Math.hypot(x - mx, y - my);
        if (dist < 24 && (!closest || dist < closest.dist)) {
          closest = { dist, label: lmDef.name, x, y };
        }
      }
      if (closest) {
        const pad = { x: 6, y: 3 };
        ctx.font = '11px "DM Mono", monospace';
        const tw = ctx.measureText(closest.label).width;
        const bx = closest.x + 12;
        const by = closest.y - 8;
        ctx.fillStyle = 'rgba(9,9,11,0.88)';
        ctx.fillRect(bx - pad.x, by - pad.y, tw + pad.x * 2, 16 + pad.y * 2);
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1;
        ctx.strokeRect(bx - pad.x, by - pad.y, tw + pad.x * 2, 16 + pad.y * 2);
        ctx.fillStyle = '#38bdf8';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(closest.label, bx, by + 8);
      }
    }
  }, [infToCanvas]); // stable — reads everything from refs

  // ── Expose imperative draw to parent via drawRef ─────────────────────────
  useEffect(() => {
    if (drawRef) drawRef.current = drawKp;
    return () => {
      if (drawRef) drawRef.current = null;
    };
  }, [drawRef, drawKp]);

  useEffect(() => {
    if (currentKpRef.current === keypoints) return;
    drawKp(keypoints);
  }, [keypoints, drawKp]);

  // Redraw when any display-affecting prop changes
  useEffect(() => {
    if (currentKpRef.current) drawKp(currentKpRef.current);
  }, [
    visibilityMap,
    showLabels,
    viewMode,
    groundContacts,
    annotateMode,
    sprintStart,
    sprintFinish,
    showCoM,
    comEvents,
    showCoMEvents,
    flipH,
    transform,
    drawKp,
  ]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ro = new ResizeObserver(() => {
      if (currentKpRef.current) drawKp(currentKpRef.current);
    });
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [drawKp]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    mousePosRef.current = { x: mx, y: my };

    if (draggingRef.current) {
      const { id, offsetX, offsetY } = draggingRef.current;
      tempDragRef.current = {
        id,
        site: canvasToInf(mx - offsetX, my - offsetY, rect.width, rect.height),
      };
    }
    if (currentKpRef.current) drawKp(currentKpRef.current);
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const st = latestRef.current;
    if (st.annotateMode === 'off') return;
    e.stopPropagation(); // prevent viewport pan
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const cw = rect.width;
    const ch = rect.height;
    const contacts = st.groundContacts;

    // Check × delete buttons for sprint markers
    const markerEntries: Array<{ marker: SprintMarker | null; type: 'start' | 'finish'; label: string }> = [
      { marker: st.sprintStart, type: 'start', label: 'START' },
      { marker: st.sprintFinish, type: 'finish', label: 'FINISH' },
    ];
    for (const { marker, type, label } of markerEntries) {
      if (!marker) continue;
      const mx2 = infToCanvas(marker.site, cw, ch).x;
      const ctx2 = canvas.getContext('2d')!;
      ctx2.font = 'bold 9px "DM Mono", monospace';
      const tw2 = ctx2.measureText(label).width;
      const bw2 = tw2 + 10;
      const bh2 = 14;
      const bx2 = mx2 - bw2 / 2;
      const by2 = 6;
      const delR = 5;
      const delBx = bx2 + bw2 + delR + 2;
      const delBy = by2 + bh2 / 2;
      if (Math.hypot(delBx - mx, delBy - my) < 8) {
        st.onClearMarker?.(type);
        return;
      }
    }

    // Check × delete buttons for contacts
    for (const c of contacts) {
      if (!c.id) continue;
      const s = tempDragRef.current?.id === c.id ? tempDragRef.current!.site : c.contactSite;
      const { x: cnx, y: cny } = infToCanvas(s, cw, ch);
      const r = 5;
      const bx = cnx + r + 2;
      const by = cny - r - 2;
      if (Math.hypot(bx - mx, by - my) < 8) {
        st.onDeleteContact?.(c.id);
        return;
      }
    }

    // Check if clicking on a draggable manual contact
    for (const c of contacts) {
      if (!c.isManual || !c.id) continue;
      const { x: cnx, y: cny } = infToCanvas(c.contactSite, cw, ch);
      if (Math.hypot(cnx - mx, cny - my) < 12) {
        draggingRef.current = { id: c.id, offsetX: mx - cnx, offsetY: my - cny };
        return;
      }
    }

    // Otherwise mark for pending add on mouseup
    pendingAddRef.current = { x: mx, y: my };
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const st = latestRef.current;
    if (st.annotateMode === 'off') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    if (draggingRef.current) {
      const id = draggingRef.current.id;
      const site =
        tempDragRef.current?.site ??
        canvasToInf(
          mx - draggingRef.current.offsetX,
          my - draggingRef.current.offsetY,
          rect.width,
          rect.height,
        );
      st.onMoveContact?.(id, site);
      draggingRef.current = null;
      tempDragRef.current = null;
      if (currentKpRef.current) drawKp(currentKpRef.current);
      return;
    }

    if (pendingAddRef.current) {
      const pa = pendingAddRef.current;
      pendingAddRef.current = null;
      if (Math.hypot(mx - pa.x, my - pa.y) < 8) {
        // Click (not drag) — add contact or set marker at this position
        const { x: ix, y: iy } = canvasToInf(mx, my, rect.width, rect.height);
        if (ix >= 0 && iy >= 0 && ix <= st.frameWidth && iy <= st.frameHeight) {
          const mode = st.annotateMode;
          if (mode === 'start' || mode === 'finish') {
            st.onSetMarker?.(mode, st.currentFrame, { x: ix, y: iy });
          } else if (mode === 'left' || mode === 'right') {
            st.onAddContact?.({
              id: crypto.randomUUID(),
              foot: mode,
              contactFrame: st.currentFrame,
              contactSite: { x: ix, y: iy },
            });
          }
        }
      }
    }
  };

  const handleMouseLeave = () => {
    mousePosRef.current = null;
    // If dragging and mouse leaves, cancel drag
    if (draggingRef.current) {
      draggingRef.current = null;
      tempDragRef.current = null;
    }
    pendingAddRef.current = null;
    if (currentKpRef.current) drawKp(currentKpRef.current);
  };

  return (
    <canvas
      ref={canvasRef}
      className="absolute inset-0 w-full h-full pointer-events-auto"
      style={{ cursor: annotateMode !== 'off' ? (annotateMode === 'start' || annotateMode === 'finish' ? 'cell' : 'crosshair') : 'default' }}
      onMouseMove={handleMouseMove}
      onMouseDown={handleMouseDown}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseLeave}
    />
  );
};

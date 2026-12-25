// ─── Pose Overlay Canvas ──────────────────────────────────────────────────────
import { useEffect, useRef, useCallback } from 'react';
import type { Keypoint } from './usePoseLandmarker';
import type { GroundContactEvent } from '../../useSprintMetrics';
import type { CoMEvent } from '../../VideoContext';
import { LANDMARKS } from './poseConfig';
import { computeSegmentalCoM } from '../../sprintMath';
import {
  videoNormToScreen,
  screenToVideoNorm,
  type ViewportTransform,
} from '@/lib/viewportCoords';
import { CAMERA_PRESETS, type Camera3D } from '@/lib/pose3d';
import {
  renderVideoMode,
  renderMannequinMode,
  renderAnalyticsMode,
  renderHoloMode,
  render3DMode,
  drawRoundedPill,
  roundedRectPath,
  PALETTE,
  type ViewMode,
  type ComTrailPoint,
} from './poseRenderers';

export type { ViewMode, ComTrailPoint };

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
  onSetMarker?: (
    type: 'start' | 'finish',
    frame: number,
    site: { x: number; y: number },
  ) => void;
  onClearMarker?: (type: 'start' | 'finish') => void;
  // Centre of mass & motion trail
  showCoM?: boolean;
  comEvents?: CoMEvent[];
  showCoMEvents?: boolean;
  comTrail?: ComTrailPoint[];
  // Direction & viewport transform
  sprintDirection?: 'ltr' | 'rtl';
  flipH?: boolean;
  transform?: ViewportTransform;
  // Interactive 3D orbit camera (used in '3d' mode)
  camera3D?: Camera3D;
  onCamera3DChange?: (cam: Camera3D) => void;
}

const SCORE_THRESHOLD = 0.43;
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
  comTrail,
  sprintDirection = 'ltr',
  flipH = false,
  transform = DEFAULT_TRANSFORM,
  camera3D = CAMERA_PRESETS.chase,
  onCamera3DChange,
}: Props) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mousePosRef = useRef<{ x: number; y: number } | null>(null);
  const camRef = useRef<Camera3D>(camera3D);
  const orbitDragRef = useRef<{
    startX: number;
    startY: number;
    startYaw: number;
    startPitch: number;
  } | null>(null);

  useEffect(() => {
    camRef.current = camera3D;
  }, [camera3D]);

  // Single consolidated ref for latest non-keypoint props so imperative draw
  // and mouse handlers never go stale without separate ref/effect pairs.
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
    comTrail,
    sprintDirection,
    flipH,
    transform,
    onCamera3DChange,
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
      comTrail,
      sprintDirection,
      flipH,
      transform,
      onCamera3DChange,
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
    comTrail,
    sprintDirection,
    flipH,
    transform,
    onCamera3DChange,
  ]);

  // Annotation interaction state
  const draggingRef = useRef<{
    id: string;
    offsetX: number;
    offsetY: number;
  } | null>(null);
  const tempDragRef = useRef<{
    id: string;
    site: { x: number; y: number };
  } | null>(null);
  const pendingAddRef = useRef<{ x: number; y: number } | null>(null);

  // Convert inference-frame pixel coords -> canvas screen coords
  const infToCanvas = useCallback(
    (p: { x: number; y: number }, cw: number, ch: number) => {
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
    },
    [],
  );

  // Convert canvas screen coords -> inference-frame pixel coords
  const canvasToInf = useCallback(
    (mx: number, my: number, cw: number, ch: number) => {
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
    },
    [],
  );

  const currentKpRef = useRef<Keypoint[] | null>(null);

  // ── Core imperative draw — accepts keypoints directly ────────────────────
  const drawKp = useCallback(
    (kp: Keypoint[]) => {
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

      const isVisible = (idx: number) => {
        if (!vm[idx]) return false;
        const p = kp[idx];
        return !!p && p.score >= SCORE_THRESHOLD;
      };

      const forwardSign: 1 | -1 =
        (st.sprintDirection === 'ltr' ? 1 : -1) * (st.flipH ? -1 : 1) >= 0
          ? 1
          : -1;

      const rc = {
        ctx,
        cw,
        ch,
        kp,
        toCanvas,
        isVisible,
        forwardSign,
        currentFrame: st.currentFrame,
        groundContacts: st.groundContacts,
        comTrail: st.comTrail,
      };

      // 1. Primary pose / 3D renderer
      const curVM = st.viewMode;
      if (curVM === '3d') {
        render3DMode(rc, camRef.current);
        // 3D mode has its own virtual track space — skip 2D video-space annotations
        return;
      } else if (curVM === 'mannequin') {
        renderMannequinMode(rc);
      } else if (curVM === 'analytics') {
        renderAnalyticsMode(rc);
      } else if (curVM === 'holo') {
        renderHoloMode(rc);
      } else {
        renderVideoMode(rc);
      }

      // 2. Ground contacts + step brackets (2D video-aligned modes)
      const contacts = st.groundContacts;
      const annotate = st.annotateMode;
      if ((contacts.length > 0 || annotate !== 'off') && fw && fh) {
        const toC = toCanvas;
        const tempDrag = tempDragRef.current;
        const effSite = (c: GroundContactEvent) =>
          tempDrag && c.id && tempDrag.id === c.id ? tempDrag.site : c.contactSite;

        const mx = mousePosRef.current?.x ?? -9999;
        const my = mousePosRef.current?.y ?? -9999;
        const HOVER_R = 16;

        // Forward-attributed step brackets: bracket i -> i+1 displays contacts[i].stepLength
        if (contacts.length > 1) {
          for (let i = 0; i < contacts.length - 1; i++) {
            const a = contacts[i];
            const b = contacts[i + 1];
            if (b.missedContralateral || a.stepLength === null) continue;
            const pa = toC(effSite(a));
            const pb = toC(effSite(b));
            const groundY = Math.max(pa.y, pb.y) + 20;
            const col = a.foot === 'left' ? PALETTE.left.base : PALETTE.right.base;

            ctx.save();
            ctx.strokeStyle = col + 'aa';
            ctx.lineWidth = 1.4;
            ctx.setLineDash([4, 3]);
            ctx.beginPath();
            ctx.moveTo(pa.x, groundY);
            ctx.lineTo(pb.x, groundY);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.moveTo(pa.x, groundY - 4);
            ctx.lineTo(pa.x, groundY + 4);
            ctx.moveTo(pb.x, groundY - 4);
            ctx.lineTo(pb.x, groundY + 4);
            ctx.stroke();
            ctx.restore();

            const mid = (pa.x + pb.x) / 2;
            drawRoundedPill(
              ctx,
              mid,
              groundY - 11,
              `${a.stepLength.toFixed(2)}m`,
              col + '88',
              col,
              'rgba(9,9,11,0.84)',
              '600 9px "DM Mono", monospace',
            );
          }
        }

        // Hover detection: delete button
        let hoveredDeleteId: string | null = null;
        if (annotate !== 'off') {
          for (const c of contacts) {
            if (!c.id) continue;
            const { x: cnx, y: cny } = toC(effSite(c));
            if (Math.hypot(cnx + 9 - mx, cny - 9 - my) < 8) {
              hoveredDeleteId = c.id;
              break;
            }
          }
        }

        // Hover detection: contact node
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

        // Draw contact target markers (Left = Emerald, Right = Warm Orange)
        contacts.forEach((c, idx) => {
          const { x: cnx, y: cny } = toC(effSite(c));
          const isHov = hoveredContact === c;
          const isActiveNow =
            st.currentFrame >= c.contactFrame && st.currentFrame <= c.liftFrame;
          const r = isHov ? 8 : isActiveNow ? 7 : 5.5;
          const ncol = c.foot === 'left' ? PALETTE.left.base : PALETTE.right.base;

          ctx.save();
          if (isActiveNow || isHov) {
            ctx.beginPath();
            ctx.arc(cnx, cny, r + 4, 0, Math.PI * 2);
            ctx.strokeStyle = ncol + '88';
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }
          ctx.beginPath();
          ctx.arc(cnx, cny, r, 0, Math.PI * 2);
          ctx.fillStyle = isHov || isActiveNow ? ncol : ncol + 'cc';
          ctx.fill();
          if (c.isManual && annotate !== 'off') ctx.setLineDash([2, 2]);
          ctx.strokeStyle = isHov ? '#ffffff' : 'rgba(9,9,11,0.85)';
          ctx.lineWidth = isHov ? 2 : 1.5;
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.font = `bold ${r <= 5.5 ? 7.5 : 8.5}px "DM Mono", monospace`;
          ctx.fillStyle = '#09090b';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(idx + 1), cnx, cny + 0.5);
          ctx.restore();

          if (c.id && annotate !== 'off') {
            const bx = cnx + r + 2;
            const by = cny - r - 2;
            const isDelHov = hoveredDeleteId === c.id;
            ctx.save();
            ctx.beginPath();
            ctx.arc(bx, by, 5, 0, Math.PI * 2);
            ctx.fillStyle = isDelHov ? '#ef4444' : 'rgba(239,68,68,0.82)';
            ctx.fill();
            ctx.strokeStyle = 'rgba(0,0,0,0.45)';
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.font = 'bold 7px sans-serif';
            ctx.fillStyle = 'white';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('×', bx, by);
            ctx.restore();
          }
        });

        // Frosted dark-glass contact tooltip
        if (hoveredContact) {
          const hc = hoveredContact;
          const { x: cnx, y: cny } = toC(effSite(hc));
          const tcol = hc.foot === 'left' ? PALETTE.left.base : PALETTE.right.base;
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
          ctx.save();
          ctx.font = '10px "DM Mono", monospace';
          const lineH = 15;
          const pad = { x: 10, y: 7 };
          const maxW = Math.max(...lines.map((l) => ctx.measureText(l).width));
          const bw = maxW + pad.x * 2;
          const bh = lines.length * lineH + pad.y * 2;
          let tx = cnx + 16;
          let ty = cny - bh / 2;
          if (tx + bw > cw - 6) tx = cnx - bw - 16;
          if (ty < 6) ty = 6;
          if (ty + bh > ch - 6) ty = ch - bh - 6;

          roundedRectPath(ctx, tx, ty, bw, bh, 6);
          ctx.fillStyle = 'rgba(9, 9, 11, 0.94)';
          ctx.fill();
          ctx.strokeStyle = tcol + 'bb';
          ctx.lineWidth = 1.2;
          ctx.stroke();

          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          lines.forEach((line, i) => {
            ctx.fillStyle = i === 0 ? tcol : '#e4e4e7';
            ctx.fillText(line, tx + pad.x, ty + pad.y + i * lineH);
          });
          ctx.restore();
        }
      }

      // 3. Sprint START / FINISH laser gates
      const markerDefs: Array<{
        marker: SprintMarker | null;
        type: 'start' | 'finish';
        color: string;
        label: string;
      }> = [
        { marker: st.sprintStart, type: 'start', color: '#22d3ee', label: 'START' },
        { marker: st.sprintFinish, type: 'finish', color: '#f97316', label: 'FINISH' },
      ];
      for (const { marker, color, label } of markerDefs) {
        if (!marker || !fw || !fh) continue;
        const mx2 = toCanvas(marker.site).x;

        ctx.save();
        // Soft luminous vertical laser band
        const beam = ctx.createLinearGradient(mx2 - 8, 0, mx2 + 8, 0);
        beam.addColorStop(0, color + '00');
        beam.addColorStop(0.5, color + '28');
        beam.addColorStop(1, color + '00');
        ctx.fillStyle = beam;
        ctx.fillRect(mx2 - 8, 0, 16, ch);

        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(mx2, 0);
        ctx.lineTo(mx2, ch);
        ctx.stroke();
        ctx.setLineDash([]);

        // Rounded header pill badge
        ctx.font = 'bold 9px "DM Mono", monospace';
        const tw2 = ctx.measureText(label).width;
        const bw2 = tw2 + 12;
        const bh2 = 16;
        const bx2 = mx2 - bw2 / 2;
        const by2 = 6;
        roundedRectPath(ctx, bx2, by2, bw2, bh2, 4);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.fillStyle = '#09090b';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, mx2, by2 + bh2 / 2 + 0.5);

        ctx.font = '8px "DM Mono", monospace';
        ctx.fillStyle = color;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(`f${marker.frame}`, mx2, by2 + bh2 + 2);

        const delR = 5;
        const delBx = bx2 + bw2 + delR + 3;
        const delBy = by2 + bh2 / 2;
        const isDelHov2 =
          st.annotateMode !== 'off' &&
          Math.hypot(
            delBx - (mousePosRef.current?.x ?? -9999),
            delBy - (mousePosRef.current?.y ?? -9999),
          ) < 8;
        ctx.beginPath();
        ctx.arc(delBx, delBy, delR, 0, Math.PI * 2);
        ctx.fillStyle = isDelHov2 ? '#ef4444' : 'rgba(239,68,68,0.82)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.45)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.font = 'bold 7px sans-serif';
        ctx.fillStyle = 'white';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('×', delBx, delBy);
        ctx.restore();
      }

      // 4. Live Centre of Mass reticle (segmental CoM)
      if (st.showCoM && fw && fh) {
        const comPt = computeSegmentalCoM(kp, 0.35);
        if (comPt) {
          const { x: cx, y: cy } = toCanvas(comPt);
          const r = 7;
          ctx.save();
          // Outer soft glow ring
          ctx.beginPath();
          ctx.arc(cx, cy, r + 3, 0, Math.PI * 2);
          ctx.strokeStyle = PALETTE.com.base + '77';
          ctx.lineWidth = 1.5;
          ctx.stroke();
          // Crosshair ticks
          ctx.strokeStyle = PALETTE.com.hi;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(cx - r - 4, cy);
          ctx.lineTo(cx - 3, cy);
          ctx.moveTo(cx + 3, cy);
          ctx.lineTo(cx + r + 4, cy);
          ctx.moveTo(cx, cy - r - 4);
          ctx.lineTo(cx, cy - 3);
          ctx.moveTo(cx, cy + 3);
          ctx.lineTo(cx, cy + r + 4);
          ctx.stroke();
          // Inner rotated diamond
          ctx.translate(cx, cy);
          ctx.rotate(Math.PI / 4);
          ctx.beginPath();
          ctx.rect(-3.5, -3.5, 7, 7);
          ctx.fillStyle = PALETTE.com.base;
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.restore();

          drawRoundedPill(
            ctx,
            cx,
            cy + r + 13,
            'CoM',
            PALETTE.com.base + '88',
            PALETTE.com.hi,
            'rgba(9,9,11,0.82)',
            '600 8px "DM Mono", monospace',
          );
        }
      }

      // 5. CoM event markers
      if (st.showCoMEvents && fw && fh) {
        const events = st.comEvents;
        events.forEach((evt, i) => {
          const { x: ex, y: ey } = toCanvas(evt.comSite);
          const color = PALETTE.com.base;
          ctx.save();
          ctx.strokeStyle = color;
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 4]);
          ctx.globalAlpha = 0.65;
          ctx.beginPath();
          ctx.moveTo(ex, 0);
          ctx.lineTo(ex, ch);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;

          const dr = 5;
          ctx.translate(ex, ey);
          ctx.rotate(Math.PI / 4);
          ctx.beginPath();
          ctx.rect(-dr, -dr, dr * 2, dr * 2);
          ctx.fillStyle = color;
          ctx.fill();
          ctx.strokeStyle = 'rgba(0,0,0,0.55)';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.restore();

          drawRoundedPill(
            ctx,
            ex,
            28,
            `E${i + 1}`,
            color,
            '#09090b',
            color,
            'bold 8px "DM Mono", monospace',
          );
          ctx.save();
          ctx.font = '7.5px "DM Mono", monospace';
          ctx.fillStyle = color;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillText(`f${evt.frame}`, ex, 38);
          ctx.restore();
        });
      }

      // 6. Landmark hover pill
      if (st.showLabels && mousePosRef.current) {
        const { x: mx, y: my } = mousePosRef.current;
        let closest: { dist: number; label: string; x: number; y: number } | null =
          null;
        for (const lmDef of LANDMARKS) {
          if (!isVisible(lmDef.index)) continue;
          const { x, y } = toCanvas(kp[lmDef.index]);
          const dist = Math.hypot(x - mx, y - my);
          if (dist < 24 && (!closest || dist < closest.dist)) {
            closest = { dist, label: lmDef.name, x, y };
          }
        }
        if (closest) {
          drawRoundedPill(
            ctx,
            closest.x,
            closest.y - 16,
            closest.label,
            PALETTE.core.base + 'cc',
            PALETTE.core.hi,
            'rgba(9,9,11,0.9)',
            '500 10px "DM Mono", monospace',
          );
        }
      }
    },
    [infToCanvas],
  );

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
    comTrail,
    sprintDirection,
    flipH,
    transform,
    camera3D,
    currentFrame,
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

    if (orbitDragRef.current) {
      const d = orbitDragRef.current;
      const dx = mx - d.startX;
      const dy = my - d.startY;
      const nextCam: Camera3D = {
        ...camRef.current,
        yaw: d.startYaw + dx * 0.009,
        pitch: Math.max(-0.25, Math.min(1.35, d.startPitch + dy * 0.007)),
      };
      camRef.current = nextCam;
      if (currentKpRef.current) drawKp(currentKpRef.current);
      return;
    }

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
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    // 3D interactive orbit drag
    if (st.viewMode === '3d' && st.annotateMode === 'off') {
      e.stopPropagation();
      orbitDragRef.current = {
        startX: mx,
        startY: my,
        startYaw: camRef.current.yaw,
        startPitch: camRef.current.pitch,
      };
      return;
    }

    if (st.annotateMode === 'off') return;
    e.stopPropagation(); // prevent viewport pan
    const cw = rect.width;
    const ch = rect.height;
    const contacts = st.groundContacts;

    // Check × delete buttons for sprint markers
    const markerEntries: Array<{
      marker: SprintMarker | null;
      type: 'start' | 'finish';
      label: string;
    }> = [
      { marker: st.sprintStart, type: 'start', label: 'START' },
      { marker: st.sprintFinish, type: 'finish', label: 'FINISH' },
    ];
    for (const { marker, type, label } of markerEntries) {
      if (!marker) continue;
      const mx2 = infToCanvas(marker.site, cw, ch).x;
      const ctx2 = canvas.getContext('2d')!;
      ctx2.font = 'bold 9px "DM Mono", monospace';
      const tw2 = ctx2.measureText(label).width;
      const bw2 = tw2 + 12;
      const bh2 = 16;
      const bx2 = mx2 - bw2 / 2;
      const by2 = 6;
      const delR = 5;
      const delBx = bx2 + bw2 + delR + 3;
      const delBy = by2 + bh2 / 2;
      if (Math.hypot(delBx - mx, delBy - my) < 8) {
        st.onClearMarker?.(type);
        return;
      }
    }

    // Check × delete buttons for contacts
    for (const c of contacts) {
      if (!c.id) continue;
      const s =
        tempDragRef.current?.id === c.id
          ? tempDragRef.current!.site
          : c.contactSite;
      const { x: cnx, y: cny } = infToCanvas(s, cw, ch);
      const r = 5.5;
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
        draggingRef.current = {
          id: c.id,
          offsetX: mx - cnx,
          offsetY: my - cny,
        };
        return;
      }
    }

    pendingAddRef.current = { x: mx, y: my };
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const st = latestRef.current;

    if (orbitDragRef.current) {
      orbitDragRef.current = null;
      st.onCamera3DChange?.({ ...camRef.current });
      return;
    }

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

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const st = latestRef.current;
    if (st.viewMode !== '3d') return;
    e.stopPropagation();
    const nextDist = Math.max(
      1.8,
      Math.min(6.5, camRef.current.distance + e.deltaY * 0.0025),
    );
    camRef.current = { ...camRef.current, distance: nextDist };
    if (currentKpRef.current) drawKp(currentKpRef.current);
    st.onCamera3DChange?.({ ...camRef.current });
  };

  const handleMouseLeave = () => {
    mousePosRef.current = null;
    if (orbitDragRef.current) {
      orbitDragRef.current = null;
      latestRef.current.onCamera3DChange?.({ ...camRef.current });
    }
    if (draggingRef.current) {
      draggingRef.current = null;
      tempDragRef.current = null;
    }
    pendingAddRef.current = null;
    if (currentKpRef.current) drawKp(currentKpRef.current);
  };

  const cursor =
    annotateMode !== 'off'
      ? annotateMode === 'start' || annotateMode === 'finish'
        ? 'cell'
        : 'crosshair'
      : viewMode === '3d'
        ? 'grab'
        : 'default';

  return (
    <canvas
      ref={canvasRef}
      className="absolute inset-0 w-full h-full pointer-events-auto"
      style={{ cursor }}
      onMouseMove={handleMouseMove}
      onMouseDown={handleMouseDown}
      onMouseUp={handleMouseUp}
      onWheel={handleWheel}
      onMouseLeave={handleMouseLeave}
    />
  );
};

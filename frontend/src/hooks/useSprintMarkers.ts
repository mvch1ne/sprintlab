import { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import type { ManualContact, SprintMarker } from '../components/dashboard/viewport/PoseEngine/PoseOverlay';
import {
  recomputeStepMetrics,
  type GroundContactEvent,
  type ScaleOps,
  type SprintMetrics,
} from '../components/dashboard/useSprintMetrics';
import type { CalibrationData } from '../components/dashboard/viewport/CalibrationAndMeasurements/CalibrationOverlay';

export type { ManualContact, SprintMarker };

/**
 * Manages sprint markers, manual ground contacts, deleted contacts,
 * annotate mode, and the merged contacts list.
 */
export function useSprintMarkers(opts: {
  metrics: SprintMetrics | null;
  fps: number;
  calibration: CalibrationData | null;
  poseFrameW: number;
  sprintStart: SprintMarker | null;
  com?: { frame: number; x: number | null; y: number | null }[];
  flipH?: boolean;
}) {
  const { metrics, fps, calibration, poseFrameW, sprintStart, com, flipH = false } = opts;

  const [manualContacts, setManualContacts] = useState<ManualContact[]>([]);
  const [deletedContactIds, setDeletedContactIds] = useState<Set<string>>(new Set());
  const [annotateMode, setAnnotateMode] = useState<
    'off' | 'left' | 'right' | 'start' | 'finish'
  >('off');

  const manualContactsRef = useRef(manualContacts);
  const mergedContactsRef = useRef<GroundContactEvent[]>([]);

  useEffect(() => {
    manualContactsRef.current = manualContacts;
  }, [manualContacts]);

  // Merged contacts (auto-detected + manually placed)
  const mergedContacts = useMemo<GroundContactEvent[]>(() => {
    const autoEvents = (metrics?.groundContacts ?? []).filter(
      (c) => !c.id || !deletedContactIds.has(c.id),
    );
    if (
      manualContacts.length === 0 &&
      deletedContactIds.size === 0 &&
      sprintStart === null
    ) {
      return autoEvents;
    }

    const scaleOps: ScaleOps =
      calibration && poseFrameW > 0
        ? {
            h: (dx: number) =>
              ((Math.abs(dx) / poseFrameW) * calibration.aspectRatio) /
              calibration.pixelsPerMeter,
            hSigned: (dx: number) =>
              ((dx / poseFrameW) * calibration.aspectRatio) /
              calibration.pixelsPerMeter,
            xy: (dx: number, dy: number) =>
              ((Math.hypot(dx, dy) / poseFrameW) * calibration.aspectRatio) /
              calibration.pixelsPerMeter,
          }
        : null;

    const contactDurationFrames = Math.max(1, Math.round(0.08 * fps));
    const manualEvents: GroundContactEvent[] = manualContacts.map((m) => {
      const lift = m.liftFrame ?? m.contactFrame + contactDurationFrames;
      const comPt = com?.[m.contactFrame];
      const hasCom = comPt != null && comPt.x !== null && comPt.y !== null;
      const comAtContact = hasCom
        ? { x: comPt.x!, y: comPt.y! }
        : { x: 0, y: 0 };
      const comDistance: number | null =
        hasCom && scaleOps
          ? scaleOps.hSigned((m.contactSite.x - comPt.x!) * (flipH ? -1 : 1))
          : null;
      return {
        id: m.id,
        isManual: true,
        foot: m.foot,
        contactFrame: m.contactFrame,
        liftFrame: lift,
        contactTime: (lift - m.contactFrame) / fps,
        flightTimeBefore: 0,
        contactSite: m.contactSite,
        comAtContact,
        comDistance,
        stepLength: null,
        stepFrequency: null,
      };
    });

    return recomputeStepMetrics(
      [...autoEvents, ...manualEvents],
      fps,
      scaleOps,
      sprintStart?.site.x ?? null,
      metrics?.comSeries?.xNormalized,
    );
  }, [metrics, manualContacts, deletedContactIds, fps, calibration, poseFrameW, sprintStart, com, flipH]);

  useEffect(() => {
    mergedContactsRef.current = mergedContacts;
  }, [mergedContacts]);

  // Metrics with merged contacts
  const metricsWithMerged = useMemo(() => {
    if (!metrics) return null;
    if (
      manualContacts.length === 0 &&
      deletedContactIds.size === 0 &&
      sprintStart === null
    ) {
      return metrics;
    }
    const gc = mergedContacts;
    const _avg = (arr: number[]) =>
      arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
    return {
      ...metrics,
      groundContacts: gc,
      avgContactTime: _avg(gc.map((c) => c.contactTime)),
      avgFlightTime: _avg(gc.map((c) => c.flightTimeBefore).filter((t) => t > 0)),
      avgStepLength: (() => {
        const sl = gc.flatMap((c) => (c.stepLength !== null ? [c.stepLength] : []));
        return sl.length ? _avg(sl) : null;
      })(),
      avgStepFreq: (() => {
        const sf = gc.flatMap((c) => (c.stepFrequency !== null ? [c.stepFrequency] : []));
        return sf.length ? _avg(sf) : null;
      })(),
      avgComDistance: (() => {
        const cd = gc.flatMap((c) => (c.comDistance !== null ? [c.comDistance] : []));
        return cd.length ? _avg(cd) : null;
      })(),
    };
  }, [metrics, manualContacts.length, deletedContactIds.size, sprintStart, mergedContacts]);

  // Stable delete handler
  const deleteContact = useCallback((id: string) => {
    if (manualContactsRef.current.some((m) => m.id === id)) {
      setManualContacts((prev) => prev.filter((m) => m.id !== id));
    } else {
      setDeletedContactIds((prev) => new Set([...prev, id]));
    }
  }, []);

  // Stable edit handler
  const editContact = useCallback(
    (id: string, contactFrame: number, liftFrame: number) => {
      if (manualContactsRef.current.some((m) => m.id === id)) {
        setManualContacts((prev) =>
          prev.map((m) => (m.id === id ? { ...m, contactFrame, liftFrame } : m)),
        );
      } else {
        const existing = mergedContactsRef.current.find((c) => c.id === id);
        if (!existing) return;
        setDeletedContactIds((prev) => new Set([...prev, id]));
        setManualContacts((prev) => [
          ...prev,
          {
            id: crypto.randomUUID(),
            foot: existing.foot,
            contactFrame,
            liftFrame,
            contactSite: existing.contactSite,
          },
        ]);
      }
    },
    [],
  );

  const addContact = useCallback((c: ManualContact) => {
    setManualContacts((prev) => [...prev, c]);
  }, []);

  const moveContact = useCallback((id: string, site: { x: number; y: number }) => {
    setManualContacts((prev) =>
      prev.map((m) => (m.id === id ? { ...m, contactSite: site } : m)),
    );
  }, []);

  const clearManualContacts = useCallback(() => {
    setManualContacts([]);
  }, []);

  const toggleAnnotateMode = useCallback(() => {
    setAnnotateMode((m) => (m !== 'off' ? 'off' : 'left'));
  }, []);

  const reset = useCallback(() => {
    setManualContacts([]);
    setDeletedContactIds(new Set());
    setAnnotateMode('off');
  }, []);

  return {
    manualContacts,
    deletedContactIds,
    annotateMode,
    setAnnotateMode,
    mergedContacts,
    metricsWithMerged,
    deleteContact,
    editContact,
    addContact,
    moveContact,
    clearManualContacts,
    toggleAnnotateMode,
    reset,
  };
}

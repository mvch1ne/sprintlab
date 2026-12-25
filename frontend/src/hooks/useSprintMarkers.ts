import { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import type { ManualContact, SprintMarker } from '../components/dashboard/viewport/PoseEngine/PoseOverlay';
import {
  buildScaleOps,
  recomputeStepMetrics,
  type GroundContactEvent,
  type SprintMetrics,
} from '../components/dashboard/useSprintMetrics';
import { asymmetryIndex, validateSprintMetrics } from '../components/dashboard/sprintMath';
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
  poseFrameH?: number;
  sprintStart: SprintMarker | null;
  com?: { frame: number; x: number | null; y: number | null }[];
  flipH?: boolean;
  sprintDirection?: 'ltr' | 'rtl';
}) {
  const {
    metrics,
    fps,
    calibration,
    poseFrameW,
    poseFrameH = poseFrameW,
    sprintStart,
    com,
    flipH = false,
    sprintDirection = 'ltr',
  } = opts;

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

    const scaleOps = buildScaleOps(calibration, poseFrameW, poseFrameH, {
      perspective: metrics?.activePerspective ?? null,
      groundTiltDeg: metrics?.groundTiltDeg ?? 0,
      scaleFusion: metrics?.scaleFusion ?? null,
    });
    const forwardSign = (sprintDirection === 'ltr' ? 1 : -1) * (flipH ? -1 : 1);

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
          ? scaleOps.posMeters
            ? (scaleOps.posMeters(m.contactSite) - scaleOps.posMeters(comAtContact)) *
              forwardSign
            : scaleOps.hSigned((m.contactSite.x - comPt.x!) * forwardSign)
          : null;
      return {
        id: m.id,
        isManual: true,
        foot: m.foot,
        contactFrame: m.contactFrame,
        liftFrame: lift,
        contactTime: (lift - m.contactFrame) / fps,
        flightTime: null,
        flightTimeBefore: 0,
        stepTime: null,
        swingTime: null,
        strideTime: null,
        contactSite: m.contactSite,
        comAtContact,
        comDistance,
        stepLength: null,
        stepFrequency: null,
        stepVelocity: null,
        stanceRatio: null,
      };
    });

    return recomputeStepMetrics(
      [...autoEvents, ...manualEvents],
      fps,
      scaleOps,
      sprintStart?.site.x ?? null,
      metrics?.comSeries?.xNormalized,
    );
  }, [
    metrics,
    manualContacts,
    deletedContactIds,
    fps,
    calibration,
    poseFrameW,
    poseFrameH,
    sprintStart,
    com,
    flipH,
    sprintDirection,
  ]);

  useEffect(() => {
    mergedContactsRef.current = mergedContacts;
  }, [mergedContacts]);

  // Metrics with merged contacts (recomputing averages, asymmetry, and sanity warnings)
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
    const sideAvg = (arr: number[]) => (arr.length ? _avg(arr) : null);

    const nonTrunc = gc.filter((c) => !c.truncated);
    const gctSrc = nonTrunc.length > 0 ? nonTrunc : gc;

    const lC = gc.filter((c) => c.foot === 'left');
    const rC = gc.filter((c) => c.foot === 'right');
    const lGct = (lC.filter((c) => !c.truncated).length > 0
      ? lC.filter((c) => !c.truncated)
      : lC
    ).map((c) => c.contactTime);
    const rGct = (rC.filter((c) => !c.truncated).length > 0
      ? rC.filter((c) => !c.truncated)
      : rC
    ).map((c) => c.contactTime);

    const asymmetry = {
      ...metrics.asymmetry,
      gct: asymmetryIndex(sideAvg(lGct), sideAvg(rGct)),
      flight: asymmetryIndex(
        sideAvg(lC.flatMap((c) => (c.flightTime != null && c.flightTime > 0 ? [c.flightTime] : []))),
        sideAvg(rC.flatMap((c) => (c.flightTime != null && c.flightTime > 0 ? [c.flightTime] : []))),
      ),
      swing: asymmetryIndex(
        sideAvg(lC.flatMap((c) => (c.swingTime != null && c.swingTime > 0 ? [c.swingTime] : []))),
        sideAvg(rC.flatMap((c) => (c.swingTime != null && c.swingTime > 0 ? [c.swingTime] : []))),
      ),
      stepTime: asymmetryIndex(
        sideAvg(lC.flatMap((c) => (c.stepTime != null && c.stepTime > 0 ? [c.stepTime] : []))),
        sideAvg(rC.flatMap((c) => (c.stepTime != null && c.stepTime > 0 ? [c.stepTime] : []))),
      ),
      stepLength: asymmetryIndex(
        sideAvg(lC.flatMap((c) => (c.stepLength !== null ? [c.stepLength] : []))),
        sideAvg(rC.flatMap((c) => (c.stepLength !== null ? [c.stepLength] : []))),
      ),
      contactLength: asymmetryIndex(
        sideAvg(lC.flatMap((c) => (c.contactLength != null ? [c.contactLength] : []))),
        sideAvg(rC.flatMap((c) => (c.contactLength != null ? [c.contactLength] : []))),
      ),
    };

    const sanityWarnings = validateSprintMetrics({
      contacts: gc,
      comSpeed: metrics.comSeries.speed,
      fps,
      calibrated: !!calibration,
    });

    const flightTimes = gc.flatMap((c) =>
      c.flightTime != null && c.flightTime > 0 ? [c.flightTime] : [],
    );
    const stepTimes = gc.flatMap((c) =>
      c.stepTime != null && c.stepTime > 0 ? [c.stepTime] : [],
    );
    const swingTimes = gc.flatMap((c) =>
      c.swingTime != null && c.swingTime > 0 ? [c.swingTime] : [],
    );
    const strideTimes = gc.flatMap((c) =>
      c.strideTime != null && c.strideTime > 0 ? [c.strideTime] : [],
    );
    const dutyFactors = gc.flatMap((c) =>
      !c.truncated && c.dutyFactor != null ? [c.dutyFactor] : [],
    );

    return {
      ...metrics,
      groundContacts: gc,
      asymmetry,
      sanityWarnings,
      avgContactTime: _avg(gctSrc.map((c) => c.contactTime)),
      avgFlightTime: _avg(flightTimes),
      avgStepTime: stepTimes.length ? _avg(stepTimes) : null,
      avgSwingTime: swingTimes.length ? _avg(swingTimes) : null,
      avgStrideTime: strideTimes.length ? _avg(strideTimes) : null,
      avgDutyFactor: dutyFactors.length ? _avg(dutyFactors) : null,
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
  }, [
    metrics,
    manualContacts.length,
    deletedContactIds.size,
    sprintStart,
    mergedContacts,
    fps,
    calibration,
  ]);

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

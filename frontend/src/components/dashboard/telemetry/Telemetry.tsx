// ─── Telemetry Panel ──────────────────────────────────────────────────────────
// Reads all state from VideoContext and PoseContext — no props needed.
import { useState } from 'react';
import { BookOpen, ExternalLink } from 'lucide-react';
import { useVideoContext, useCurrentFrame } from '../VideoContext';
import { usePose } from '../PoseContext';
import { SectionHead } from './SectionHead';
import { JointRow } from './JointRow';
import { ContactsTab } from './ContactsTab';
import { CoMTab } from './CoMTab';
import { BIOMECHANICS_DOC_URL } from './metricCatalog';

// ── Tabs ───────────────────────────────────────────────────────────────────────
type Tab = 'steps' | 'lower' | 'upper' | 'com';

const TABS: { key: Tab; label: string }[] = [
  { key: 'steps', label: 'Steps' },
  { key: 'lower', label: 'Lower' },
  { key: 'upper', label: 'Upper' },
  { key: 'com', label: 'CoM' },
];

// ── Main component ─────────────────────────────────────────────────────────────
export const Telemetry = () => {
  const currentFrame = useCurrentFrame();
  const {
    fps,
    calibration,
    metrics,
    deleteContact,
    editContact,
    comEvents,
    showCoMEvents,
    sprintStart,
    sprintFinish,
    sprintMode,
    sprintDirection,
    confirmedSprintStart,
    reactionTime,
    reactionTimeEnabled,
    setReactionTime,
    setReactionTimeEnabled,
    seekToFrame,
  } = useVideoContext();
  const { status } = usePose();
  const [tab, setTab] = useState<Tab>('steps');

  // Empty / loading state
  if (status !== 'ready' || !metrics) {
    const isUncalibrated = status === 'ready' && !calibration;
    const msg = isUncalibrated
      ? 'Calibrate to unlock telemetry'
      : status === 'idle'
        ? 'Enable pose analysis to compute metrics'
        : status === 'loading'
          ? 'Analysing video…'
          : status === 'error'
            ? 'Pose error — check backend'
            : 'Waiting for metrics…';
    return (
      <div className="h-full flex flex-col items-center justify-center gap-2 px-4 text-center">
        {status === 'loading' && (
          <div className="w-4 h-4 border border-zinc-600 border-t-sky-400 rounded-full animate-spin" />
        )}
        <span
          className={`text-xs uppercase tracking-widest font-mono ${isUncalibrated ? 'text-amber-500' : 'text-zinc-500'}`}
        >
          {msg}
        </span>
        {isUncalibrated && (
          <span className="text-xs text-zinc-600 font-mono">
            Use the calibration tool in the control panel
          </span>
        )}
      </div>
    );
  }

  const cal = calibration !== null;
  const f = currentFrame;
  const seek = seekToFrame ?? undefined;

  // Left = green, Right = amber — consistent throughout
  const LC = '#4ade80',
    RC = '#fb923c';

  return (
    <div className="flex flex-col h-full bg-white dark:bg-zinc-950 text-zinc-700 dark:text-zinc-300">
      {/* Tab bar */}
      <div className="flex shrink-0 border-b border-zinc-200 dark:border-zinc-800">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`flex-1 py-1.5 text-xs uppercase tracking-widest transition-colors cursor-pointer
              border-r border-zinc-200 dark:border-zinc-800 last:border-r-0
              ${
                tab === t.key
                  ? 'text-sky-500 bg-zinc-50 dark:bg-zinc-900'
                  : 'text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300'
              }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto min-h-0 overscroll-contain scrollbar-thin">
        {/* ── Steps ───────────────────────────────────────────────────── */}
        {tab === 'steps' && (
          <ContactsTab
            contacts={metrics.groundContacts}
            calibrated={cal}
            frontSideRatio={metrics.frontSideRatio}
            armRom={metrics.armRom}
            asymmetry={metrics.asymmetry}
            sanityWarnings={metrics.sanityWarnings}
            onDelete={deleteContact}
            onEdit={editContact}
          />
        )}

        {/* ── CoM ─────────────────────────────────────────────────────── */}
        {tab === 'com' && (
          <CoMTab
            comSeries={metrics.comSeries}
            com={metrics.com}
            contacts={metrics.groundContacts}
            frame={f}
            fps={fps}
            comEvents={showCoMEvents ? comEvents : []}
            sprintStart={sprintStart}
            sprintFinish={sprintFinish}
            sprintMode={sprintMode}
            sprintDirection={sprintDirection}
            confirmedSprintStart={confirmedSprintStart}
            reactionTime={reactionTime}
            reactionTimeEnabled={reactionTimeEnabled}
            setReactionTime={setReactionTime}
            setReactionTimeEnabled={setReactionTimeEnabled}
            onSeekToFrame={seek}
          />
        )}

        {/* ── Lower body ──────────────────────────────────────────────── */}
        {tab === 'lower' && (
          <>
            <SectionHead label="Hip (interior)" color={LC} metricKey="hipAngle" />
            <JointRow
              label="Left hip"
              series={metrics.leftHip}
              frame={f}
              color={LC}
              metricKey="hipAngle"
              onSeekToFrame={seek}
            />
            <JointRow
              label="Right hip"
              series={metrics.rightHip}
              frame={f}
              color={RC}
              metricKey="hipAngle"
              onSeekToFrame={seek}
            />

            <SectionHead label="Knee (interior)" color={LC} metricKey="kneeAngle" />
            <JointRow
              label="Left knee"
              series={metrics.leftKnee}
              frame={f}
              color={LC}
              metricKey="kneeAngle"
              onSeekToFrame={seek}
            />
            <JointRow
              label="Right knee"
              series={metrics.rightKnee}
              frame={f}
              color={RC}
              metricKey="kneeAngle"
              onSeekToFrame={seek}
            />

            <SectionHead label="Ankle (interior)" color={LC} metricKey="ankleAngle" />
            <JointRow
              label="Left ankle"
              series={metrics.leftAnkle}
              frame={f}
              color={LC}
              metricKey="ankleAngle"
              onSeekToFrame={seek}
            />
            <JointRow
              label="Right ankle"
              series={metrics.rightAnkle}
              frame={f}
              color={RC}
              metricKey="ankleAngle"
              onSeekToFrame={seek}
            />

            <SectionHead label="Segment angles" color={LC} metricKey="thighAngle" />
            <JointRow
              label="Left thigh (+ = front-side)"
              series={metrics.leftThigh}
              frame={f}
              color={LC}
              metricKey="thighAngle"
              onSeekToFrame={seek}
            />
            <JointRow
              label="Right thigh (+ = front-side)"
              series={metrics.rightThigh}
              frame={f}
              color={RC}
              metricKey="thighAngle"
              onSeekToFrame={seek}
            />
            <JointRow
              label="Left shin (90°=vertical)"
              series={metrics.leftShin}
              frame={f}
              color={LC}
              metricKey="shinAngle"
              onSeekToFrame={seek}
            />
            <JointRow
              label="Right shin (90°=vertical)"
              series={metrics.rightShin}
              frame={f}
              color={RC}
              metricKey="shinAngle"
              onSeekToFrame={seek}
            />
          </>
        )}

        {/* ── Upper body ──────────────────────────────────────────────── */}
        {tab === 'upper' && (
          <>
            <SectionHead label="Shoulder (interior)" color="#38bdf8" metricKey="shoulderAngle" />
            <JointRow
              label="Left shoulder"
              series={metrics.leftShoulder}
              frame={f}
              color={LC}
              metricKey="shoulderAngle"
              onSeekToFrame={seek}
            />
            <JointRow
              label="Right shoulder"
              series={metrics.rightShoulder}
              frame={f}
              color={RC}
              metricKey="shoulderAngle"
              onSeekToFrame={seek}
            />

            <SectionHead label="Elbow (interior)" color="#38bdf8" metricKey="elbowAngle" />
            <JointRow
              label="Left elbow"
              series={metrics.leftElbow}
              frame={f}
              color={LC}
              metricKey="elbowAngle"
              onSeekToFrame={seek}
            />
            <JointRow
              label="Right elbow"
              series={metrics.rightElbow}
              frame={f}
              color={RC}
              metricKey="elbowAngle"
              onSeekToFrame={seek}
            />

            {(metrics.leftWrist.angle.some((v) => v !== 0) ||
              metrics.rightWrist.angle.some((v) => v !== 0)) && (
              <>
                <SectionHead label="Wrist (interior)" color="#38bdf8" metricKey="wristAngle" />
                <JointRow
                  label="Left wrist"
                  series={metrics.leftWrist}
                  frame={f}
                  color={LC}
                  metricKey="wristAngle"
                  onSeekToFrame={seek}
                />
                <JointRow
                  label="Right wrist"
                  series={metrics.rightWrist}
                  frame={f}
                  color={RC}
                  metricKey="wristAngle"
                  onSeekToFrame={seek}
                />
              </>
            )}

            <SectionHead label="Trunk" color="#fb923c" metricKey="torsoIncline" />
            <JointRow
              label="Torso inclination (90°=upright)"
              series={metrics.torso}
              frame={f}
              color="#fb923c"
              metricKey="torsoIncline"
              onSeekToFrame={seek}
            />
          </>
        )}
      </div>

      {/* Persistent Biomechanics & Optimization Guide link */}
      <div className="shrink-0 border-t border-zinc-200 dark:border-zinc-800 px-3 py-1.5 bg-zinc-50 dark:bg-zinc-900/60 flex items-center justify-between text-[10px] font-mono">
        <span className="text-zinc-400 dark:text-zinc-500">
          Hover any metric for formula &amp; norms
        </span>
        <a
          href={BIOMECHANICS_DOC_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 hover:underline shrink-0"
        >
          <BookOpen size={11} />
          <span>Biomechanics Guide</span>
          <ExternalLink size={9} />
        </a>
      </div>
    </div>
  );
};

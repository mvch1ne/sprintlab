import { Trash2, Ruler, X, Eye, EyeOff } from 'lucide-react';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';

import type { Measurement } from './MeasurementOverlay';
import type { CalibrationData } from './CalibrationOverlay';
import type {
  PerspectiveCalibration,
  HeightCrossCheck,
  ScaleFusionResult,
} from '../../sprintMath';

interface Props {
  measurements: Measurement[];
  calibration?: CalibrationData | null;
  activePerspective?: PerspectiveCalibration | null;
  heightCrossCheck?: HeightCrossCheck | null;
  scaleFusion?: ScaleFusionResult | null;
  showCalibration?: boolean;
  onToggleShowCalibration?: () => void;
  onRecalibrate?: () => void;
  onDelete: (id: string) => void;
  onDeleteAll: () => void;
  onToggleVisible: (id: string) => void;
  onToggleAllVisible: () => void;
  onToggleSectionVisible: (type: 'distance' | 'angle') => void;
  onDeleteSection: (type: 'distance' | 'angle') => void;
  onClose: () => void;
}

function SectionHeader({
  label,
  icon,
  count,
  allVisible,
  onToggleAll,
  onDeleteAll,
}: {
  label: string;
  icon: React.ReactNode;
  count: number;
  allVisible: boolean;
  onToggleAll: () => void;
  onDeleteAll: () => void;
}) {
  return (
    <div className="flex items-center px-3 py-1 gap-2 bg-zinc-100 dark:bg-zinc-900 border-b border-zinc-300 dark:border-zinc-700">
      <span className="text-[10px] shrink-0">{icon}</span>
      <span className="text-[10px] uppercase tracking-widest text-zinc-500 flex-1">
        {label}
      </span>
      {count > 0 && (
        <span className="text-[9px] tabular-nums text-zinc-500">({count})</span>
      )}
      {count > 0 && (
        <>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                onClick={onToggleAll}
                className="text-zinc-500 hover:text-zinc-200 transition-colors cursor-pointer"
              >
                {allVisible ? <Eye size={10} /> : <EyeOff size={10} />}
              </button>
            </TooltipTrigger>
            <TooltipContent>
              {allVisible ? 'Hide all' : 'Show all'}
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                onClick={onDeleteAll}
                className="text-zinc-500 hover:text-red-400 transition-colors cursor-pointer"
              >
                <Trash2 size={10} />
              </button>
            </TooltipTrigger>
            <TooltipContent>Clear section</TooltipContent>
          </Tooltip>
        </>
      )}
    </div>
  );
}

function MeasurementRow({
  m,
  index,
  onToggleVisible,
  onDelete,
}: {
  m: Measurement;
  index: number;
  onToggleVisible: () => void;
  onDelete: () => void;
}) {
  return (
    <div
      className={`flex items-center px-3 py-1.5 gap-2 group hover:bg-zinc-50 dark:hover:bg-zinc-900 transition-colors ${!m.visible ? 'opacity-40' : ''}`}
    >
      <span className="text-[10px] tabular-nums text-zinc-400 dark:text-zinc-600 w-4 shrink-0">
        {String(index + 1).padStart(2, '0')}
      </span>

      {m.type === 'distance' && m.meters !== undefined ? (
        <span className="text-xs text-sky-600 dark:text-sky-300 tabular-nums font-mono flex-1">
          {m.meters.toFixed(3)}
          <span className="text-[9px] text-zinc-500 ml-1">m</span>
          <span className="text-[9px] text-zinc-500 ml-2">
            {(m.meters * 100).toFixed(1)}cm
          </span>
        </span>
      ) : (
        <span className="text-xs text-violet-400 tabular-nums font-mono flex-1">
          {m.degrees?.toFixed(1)}
          <span className="text-[9px] text-zinc-500 ml-1">°</span>
        </span>
      )}

      <button
        onClick={onToggleVisible}
        className="opacity-0 group-hover:opacity-100 transition-opacity text-zinc-400 hover:text-zinc-200 cursor-pointer shrink-0"
      >
        {m.visible ? <Eye size={11} /> : <EyeOff size={11} />}
      </button>
      <button
        onClick={onDelete}
        className="opacity-0 group-hover:opacity-100 transition-opacity text-zinc-400 hover:text-red-400 cursor-pointer shrink-0"
      >
        <Trash2 size={11} />
      </button>
    </div>
  );
}

export const MeasurementPanel = ({
  measurements,
  calibration = null,
  activePerspective = null,
  heightCrossCheck = null,
  scaleFusion = null,
  showCalibration = false,
  onToggleShowCalibration,
  onRecalibrate,
  onDelete,
  onDeleteAll,
  onToggleVisible,
  onToggleAllVisible,
  onToggleSectionVisible,
  onDeleteSection,
  onClose,
}: Props) => {
  const distances = measurements.filter((m) => m.type === 'distance');
  const angles = measurements.filter((m) => m.type === 'angle');

  const allDistVisible =
    distances.length > 0 && distances.every((m) => m.visible);
  const allAngVisible = angles.length > 0 && angles.every((m) => m.visible);

  return (
    <TooltipProvider delayDuration={400}>
      <div
        className="flex flex-col h-full bg-white dark:bg-zinc-950"
        onWheel={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="h-5 shrink-0 border-b border-zinc-400 dark:border-zinc-600 flex items-center px-3 gap-2">
          <div className="w-1.5 h-1.5 rounded-full bg-sky-500" />
          <span className="text-[10px] uppercase tracking-[0.2em] text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
            Measurements
          </span>
          {measurements.length > 0 && (
            <span className="text-[9px] tabular-nums text-zinc-500">
              ({measurements.length})
            </span>
          )}
          <div className="ml-auto flex items-center gap-2">
            {measurements.length > 0 && (
              <>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      onClick={onToggleAllVisible}
                      className="text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
                    >
                      {measurements.every((m) => m.visible) ? (
                        <Eye size={10} />
                      ) : (
                        <EyeOff size={10} />
                      )}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>Toggle all visibility</TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      onClick={onDeleteAll}
                      className="text-zinc-400 hover:text-red-400 transition-colors cursor-pointer"
                    >
                      <Trash2 size={10} />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>Clear all</TooltipContent>
                </Tooltip>
              </>
            )}
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  onClick={onClose}
                  className="text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
                >
                  <X size={10} />
                </button>
              </TooltipTrigger>
              <TooltipContent>Close panel</TooltipContent>
            </Tooltip>
          </div>
        </div>

        {/* Lists */}
        <div className="flex-1 overflow-y-auto scrollbar-thin">
          {/* Calibration reference visibility & redo */}
          {calibration && (
            <div className="border-b border-zinc-300 dark:border-zinc-700">
              <div className="flex items-center px-3 py-1 gap-2 bg-zinc-100 dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800">
                <Ruler size={10} className="text-amber-400 shrink-0" />
                <span className="text-[10px] uppercase tracking-widest text-zinc-500 flex-1">
                  Calibration
                </span>
                {onToggleShowCalibration && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        onClick={onToggleShowCalibration}
                        className={`transition-colors cursor-pointer ${
                          showCalibration
                            ? 'text-sky-400 hover:text-sky-300'
                            : 'text-zinc-500 hover:text-zinc-200'
                        }`}
                      >
                        {showCalibration ? <Eye size={10} /> : <EyeOff size={10} />}
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>
                      {showCalibration
                        ? 'Hide calibration line'
                        : 'Show calibration line'}
                    </TooltipContent>
                  </Tooltip>
                )}
              </div>
              <div className="flex items-center px-3 py-1.5 gap-2 text-[10px] font-mono">
                <span className="text-zinc-600 dark:text-zinc-300 tabular-nums flex-1">
                  {calibration.polyCalibration
                    ? `Lens · ${calibration.realMeters}m (${calibration.polyCalibration.markers.length} pts)`
                    : calibration.method === 'height-pose'
                      ? `Height (Est.) · ${calibration.realMeters}m`
                      : `2-Point · ${calibration.realMeters}m`}
                </span>
                {onRecalibrate && (
                  <button
                    type="button"
                    onClick={onRecalibrate}
                    className="px-1.5 py-0.5 text-[9px] uppercase tracking-wider rounded-sm border border-zinc-300 dark:border-zinc-700 text-zinc-500 hover:text-sky-400 hover:border-sky-500/50 transition-colors cursor-pointer"
                  >
                    Redo
                  </button>
                )}
              </div>
              {(activePerspective?.significant || heightCrossCheck || scaleFusion) && (
                <div className="flex flex-wrap items-center gap-1.5 px-3 pb-1.5 text-[9px] font-mono">
                  {scaleFusion?.status === 'fused' && (
                    <span
                      className="px-1.5 py-0.5 rounded-sm bg-sky-500/10 border border-sky-500/30 text-sky-500 dark:text-sky-400"
                      title={`Precision-fused: ${Math.round(scaleFusion.coneWeight * 100)}% cones / ${Math.round(scaleFusion.heightWeight * 100)}% athlete height`}
                    >
                      Fused {Math.round(scaleFusion.coneWeight * 100)}/
                      {Math.round(scaleFusion.heightWeight * 100)}
                    </span>
                  )}
                  {scaleFusion?.status === 'mismatch-held' && (
                    <span
                      className="px-1.5 py-0.5 rounded-sm bg-red-500/10 border border-red-500/30 text-red-500 dark:text-red-400"
                      title="Cone distance and athlete height diverge >12%; fusion paused"
                    >
                      Fusion paused
                    </span>
                  )}
                  {activePerspective?.significant && (
                    <span className="px-1.5 py-0.5 rounded-sm bg-emerald-500/10 border border-emerald-500/30 text-emerald-500 dark:text-emerald-400">
                      Yaw ~{activePerspective.depthChangePct.toFixed(0)}%
                    </span>
                  )}
                  {heightCrossCheck && (
                    <span
                      className={`px-1.5 py-0.5 rounded-sm border ${
                        heightCrossCheck.status === 'good'
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500 dark:text-emerald-400'
                          : heightCrossCheck.status === 'check'
                            ? 'bg-amber-500/10 border-amber-500/30 text-amber-500 dark:text-amber-400'
                            : 'bg-red-500/10 border-red-500/30 text-red-500 dark:text-red-400'
                      }`}
                      title={`Implied athlete height ${heightCrossCheck.inferredHeightM.toFixed(2)}m vs ${heightCrossCheck.enteredHeightM.toFixed(2)}m`}
                    >
                      H {heightCrossCheck.inferredHeightM.toFixed(2)}m (
                      {heightCrossCheck.diffPct >= 0 ? '+' : ''}
                      {heightCrossCheck.diffPct.toFixed(0)}%)
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          {measurements.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full gap-2 opacity-40">
              <Ruler size={14} className="text-zinc-500" />
              <span className="text-[9px] uppercase tracking-widest text-zinc-500">
                No measurements
              </span>
            </div>
          ) : (
            <>
              {/* Distances section */}
              <SectionHeader
                label="Distances"
                icon={<span className="text-sky-500">⟷</span>}
                count={distances.length}
                allVisible={allDistVisible}
                onToggleAll={() => onToggleSectionVisible('distance')}
                onDeleteAll={() => onDeleteSection('distance')}
              />
              {distances.length === 0 ? (
                <div className="px-3 py-2 text-[9px] text-zinc-600 italic">
                  None yet
                </div>
              ) : (
                <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
                  {distances.map((m, i) => (
                    <MeasurementRow
                      key={m.id}
                      m={m}
                      index={i}
                      onToggleVisible={() => onToggleVisible(m.id)}
                      onDelete={() => onDelete(m.id)}
                    />
                  ))}
                </div>
              )}

              {/* Angles section */}
              <SectionHeader
                label="Angles"
                icon={<span className="text-violet-400">∠</span>}
                count={angles.length}
                allVisible={allAngVisible}
                onToggleAll={() => onToggleSectionVisible('angle')}
                onDeleteAll={() => onDeleteSection('angle')}
              />
              {angles.length === 0 ? (
                <div className="px-3 py-2 text-[9px] text-zinc-600 italic">
                  None yet
                </div>
              ) : (
                <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
                  {angles.map((m, i) => (
                    <MeasurementRow
                      key={m.id}
                      m={m}
                      index={i}
                      onToggleVisible={() => onToggleVisible(m.id)}
                      onDelete={() => onDelete(m.id)}
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </TooltipProvider>
  );
};

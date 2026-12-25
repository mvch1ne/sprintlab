import { X, Eye, EyeOff, Cpu } from 'lucide-react';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { LANDMARKS, REGION_COLORS } from './poseConfig';
import type { LandmarkDef } from './poseConfig';
import {
  formatDeviceBadge,
  type BackendInfo,
  type PosePreset,
} from './usePoseLandmarker';

interface Props {
  visibilityMap: Record<number, boolean>;
  onToggleLandmark: (index: number) => void;
  onToggleRegion: (region: LandmarkDef['region']) => void;
  onClose: () => void;
  preset?: PosePreset;
  onChangePreset?: (p: PosePreset) => void;
  backendInfo?: BackendInfo | null;
}

const REGIONS: { key: LandmarkDef['region']; label: string }[] = [
  { key: 'face', label: 'Face' },
  { key: 'upper', label: 'Upper' },
  { key: 'core', label: 'Core' },
  { key: 'lower', label: 'Lower' },
];

const PRESET_OPTIONS: {
  key: PosePreset;
  label: string;
  hint: string;
}[] = [
  { key: 'fast', label: 'Fast', hint: 'RTMPose-M · 23 kpts (body+feet)' },
  { key: 'accurate', label: 'Accurate', hint: 'RTMPose-X · 23 kpts (high-res)' },
  { key: 'wholebody', label: 'Whole', hint: 'RTMW-L 2D · 133 kpts (+hands)' },
];

export const PosePanel = ({
  visibilityMap,
  onToggleLandmark,
  onToggleRegion,
  onClose,
  preset = 'accurate',
  onChangePreset,
  backendInfo = null,
}: Props) => {
  const deviceBadge = formatDeviceBadge(backendInfo);

  return (
    <TooltipProvider delayDuration={400}>
      <div
        className="flex flex-col h-full bg-white dark:bg-zinc-950 text-zinc-700 dark:text-zinc-300 select-none"
        onWheel={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="h-5 shrink-0 border-b border-zinc-400 dark:border-zinc-600 flex items-center px-3 gap-2">
          <div className="w-1.5 h-1.5 rounded-full bg-violet-400" />
          <span className="text-[9px] uppercase tracking-[0.2em] whitespace-nowrap">
            Pose Landmarks
          </span>
          <div className="ml-auto flex items-center gap-2">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  onClick={onClose}
                  className="text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
                >
                  <X size={10} />
                </button>
              </TooltipTrigger>
              <TooltipContent>Close</TooltipContent>
            </Tooltip>
          </div>
        </div>

        {/* Engine preset & hardware accelerator */}
        {onChangePreset && (
          <div className="px-2.5 py-1.5 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/60 flex flex-col gap-1.5 shrink-0">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[8px] uppercase tracking-widest text-zinc-500">
                Pose Model
              </span>
              {deviceBadge && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm bg-emerald-500/10 border border-emerald-500/30 text-[8px] font-mono text-emerald-600 dark:text-emerald-400">
                  <Cpu size={8} />
                  {deviceBadge}
                </span>
              )}
            </div>
            <div className="grid grid-cols-3 border border-zinc-300 dark:border-zinc-700 rounded-sm overflow-hidden">
              {PRESET_OPTIONS.map((opt) => (
                <Tooltip key={opt.key}>
                  <TooltipTrigger asChild>
                    <button
                      onClick={() => onChangePreset(opt.key)}
                      className={`py-0.5 text-[8px] uppercase tracking-wider font-mono border-r border-zinc-300 dark:border-zinc-700 last:border-r-0 transition-colors cursor-pointer ${
                        preset === opt.key
                          ? 'bg-zinc-800 dark:bg-zinc-200 text-zinc-100 dark:text-zinc-900 font-semibold'
                          : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>{opt.hint}</TooltipContent>
                </Tooltip>
              ))}
            </div>
          </div>
        )}

        {/* Landmark list grouped by region */}
        <div className="flex-1 overflow-y-auto scrollbar-thin">
          {REGIONS.map(({ key, label }) => {
            const regionLandmarks = LANDMARKS.filter((l) => l.region === key);
            const allOn = regionLandmarks.every((l) => visibilityMap[l.index]);
            const color = REGION_COLORS[key];
            return (
              <div key={key}>
                {/* Region header */}
                <div className="flex items-center gap-2 px-3 py-1 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 sticky top-0">
                  <div
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: color }}
                  />
                  <span
                    className="text-[9px] uppercase tracking-widest flex-1"
                    style={{ color }}
                  >
                    {label}
                  </span>
                  <button
                    onClick={() => onToggleRegion(key)}
                    className="text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
                  >
                    {allOn ? <Eye size={9} /> : <EyeOff size={9} />}
                  </button>
                </div>

                {/* Individual landmarks */}
                {regionLandmarks.map((lm) => {
                  const visible = visibilityMap[lm.index];
                  return (
                    <button
                      key={lm.index}
                      onClick={() => onToggleLandmark(lm.index)}
                      className={`w-full flex items-center gap-2 px-4 py-1 text-left hover:bg-zinc-50 dark:hover:bg-zinc-900 transition-colors cursor-pointer ${visible ? '' : 'opacity-40'}`}
                    >
                      <div
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: visible ? color : undefined }}
                      />
                      <span className="text-[9px] flex-1 font-mono">
                        {lm.name}
                      </span>
                      <span className="text-[8px] tabular-nums text-zinc-500">
                        {String(lm.index).padStart(2, '0')}
                      </span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </TooltipProvider>
  );
};

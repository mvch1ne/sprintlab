import { ScanLine, Settings2 } from 'lucide-react';
import { IconBtn } from './shared';
import {
  formatDeviceBadge,
  type BackendInfo,
  type LandmarkerStatus,
} from '../PoseEngine/usePoseLandmarker';

interface PoseControlsProps {
  poseEnabled: boolean;
  onTogglePose: () => void;
  poseStatus: LandmarkerStatus;
  backendReachable?: boolean;
  backendInfo?: BackendInfo | null;
  showPosePanel: boolean;
  onTogglePosePanel: () => void;
  disabled?: boolean;
}

export function PoseControls({
  poseEnabled,
  onTogglePose,
  poseStatus,
  backendReachable = false,
  backendInfo = null,
  showPosePanel,
  onTogglePosePanel,
}: PoseControlsProps) {
  const deviceBadge = formatDeviceBadge(backendInfo);
  const backendTitle = backendReachable
    ? deviceBadge
      ? `Backend ready (${deviceBadge})`
      : 'Backend ready'
    : 'Backend unreachable';

  return (
    <>
      <div className="relative">
        <IconBtn
          onClick={onTogglePose}
          tooltip={
            poseStatus === 'loading'
              ? 'Loading pose model\u2026'
              : poseStatus === 'error'
                ? 'Pose model failed to load'
                : poseEnabled
                  ? 'Disable pose detection'
                  : 'Enable pose detection'
          }
          active={poseEnabled}
        >
          {poseStatus === 'loading' ? (
            <span className="text-[10px] animate-pulse">…</span>
          ) : (
            <ScanLine size={14} />
          )}
        </IconBtn>
        {/* Backend reachability dot */}
        <span
          className={`absolute top-0 right-0 w-1.5 h-1.5 rounded-full border border-zinc-900 ${
            backendReachable ? 'bg-emerald-400' : 'bg-zinc-600'
          }`}
          title={backendTitle}
        />
      </div>

      <IconBtn
        onClick={onTogglePosePanel}
        tooltip={
          showPosePanel ? 'Hide pose & landmark config' : 'Configure pose & landmarks'
        }
        active={showPosePanel}
        disabled={!poseEnabled}
      >
        <Settings2 size={14} />
      </IconBtn>
    </>
  );
}

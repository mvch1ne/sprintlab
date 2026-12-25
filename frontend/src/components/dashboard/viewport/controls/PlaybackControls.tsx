import { useCallback, useEffect, useRef } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  ChevronFirst,
  ChevronLast,
  Gauge,
} from 'lucide-react';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { IconBtn } from './shared';

const SPEED_OPTIONS = [0.0625, 0.125, 0.25, 0.5, 1, 1.5, 2, 4];
const SPEED_LABELS: Record<number, string> = {
  0.0625: '1/16\u00d7',
  0.125: '1/8\u00d7',
  0.25: '1/4\u00d7',
  0.5: '1/2\u00d7',
};
const speedLabel = (s: number) => SPEED_LABELS[s] ?? `${s}\u00d7`;

const HOLD_DELAY_MS = 150;
const HOLD_SCRUB_FPS = 18;

interface PlaybackControlsProps {
  currentFrame: number;
  totalFrames: number;
  isPlaying: boolean;
  setIsPlaying: (v: boolean | ((p: boolean) => boolean)) => void;
  videoEnded: boolean;
  playbackRate: number;
  setPlaybackRate: (v: number) => void;
  onSeekToFrame: (frame: number) => void;
  disabled?: boolean;
}

export function PlaybackControls({
  currentFrame,
  totalFrames,
  isPlaying,
  setIsPlaying,
  videoEnded,
  playbackRate,
  setPlaybackRate,
  onSeekToFrame,
}: PlaybackControlsProps) {
  const frameRef = useRef(currentFrame);
  const totalRef = useRef(totalFrames);
  const seekRef = useRef(onSeekToFrame);
  const setPlayingRef = useRef(setIsPlaying);

  useEffect(() => {
    frameRef.current = currentFrame;
    totalRef.current = totalFrames;
    seekRef.current = onSeekToFrame;
    setPlayingRef.current = setIsPlaying;
  }, [currentFrame, totalFrames, onSeekToFrame, setIsPlaying]);

  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrubRafRef = useRef<number | null>(null);
  const didHoldScrubRef = useRef(false);

  const stopHold = useCallback(() => {
    if (holdTimerRef.current !== null) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (scrubRafRef.current !== null) {
      cancelAnimationFrame(scrubRafRef.current);
      scrubRafRef.current = null;
    }
  }, []);

  useEffect(() => stopHold, [stopHold]);

  const startHold = useCallback(
    (dir: -1 | 1) => {
      stopHold();
      didHoldScrubRef.current = false;
      setPlayingRef.current(false);

      holdTimerRef.current = setTimeout(() => {
        holdTimerRef.current = null;
        didHoldScrubRef.current = true;
        let lastNow = performance.now();
        let accum = 0;
        const loop = (now: number) => {
          const dt = Math.min(0.1, Math.max(0, (now - lastNow) / 1000));
          lastNow = now;
          accum += dt * HOLD_SCRUB_FPS;
          const steps = Math.floor(accum);
          if (steps > 0) {
            accum -= steps;
            const maxF = Math.max(0, totalRef.current - 1);
            const next = Math.max(
              0,
              Math.min(maxF, frameRef.current + dir * steps),
            );
            if (next !== frameRef.current) {
              frameRef.current = next;
              seekRef.current(next);
            }
          }
          scrubRafRef.current = requestAnimationFrame(loop);
        };
        scrubRafRef.current = requestAnimationFrame(loop);
      }, HOLD_DELAY_MS);
    },
    [stopHold],
  );

  const stepForward = useCallback(() => {
    if (didHoldScrubRef.current) {
      didHoldScrubRef.current = false;
      return;
    }
    setIsPlaying(false);
    onSeekToFrame(Math.min(currentFrame + 1, totalFrames - 1));
  }, [currentFrame, totalFrames, onSeekToFrame, setIsPlaying]);

  const stepBack = useCallback(() => {
    if (didHoldScrubRef.current) {
      didHoldScrubRef.current = false;
      return;
    }
    setIsPlaying(false);
    onSeekToFrame(Math.max(currentFrame - 1, 0));
  }, [currentFrame, onSeekToFrame, setIsPlaying]);

  const jumpToStart = () => {
    setIsPlaying(false);
    onSeekToFrame(0);
  };
  const jumpToEnd = () => {
    setIsPlaying(false);
    onSeekToFrame(totalFrames - 1);
  };

  return (
    <>
      <IconBtn onClick={jumpToStart} tooltip="Jump to start">
        <ChevronFirst size={14} />
      </IconBtn>
      <IconBtn
        onClick={stepBack}
        onPointerDown={() => startHold(-1)}
        onPointerUp={stopHold}
        onPointerLeave={stopHold}
        onPointerCancel={stopHold}
        tooltip="Step back (\u2190, hold to scrub)"
        disabled={currentFrame === 0}
      >
        <SkipBack size={14} />
      </IconBtn>

      <Tooltip>
        <TooltipTrigger asChild>
          <button
            onClick={() => {
              if (videoEnded) {
                onSeekToFrame(0);
                setIsPlaying(true);
              } else setIsPlaying((p) => !p);
            }}
            className={`flex items-center justify-center w-9 h-9 rounded-sm border transition-all duration-150 cursor-pointer active:scale-90
              ${
                isPlaying
                  ? 'bg-sky-500 border-sky-400 text-white shadow-[0_0_12px_rgba(14,165,233,0.4)] dark:bg-sky-600 dark:border-sky-500'
                  : 'bg-zinc-100 border-zinc-400 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 hover:border-zinc-500 dark:bg-zinc-950 dark:border-zinc-600 dark:hover:bg-zinc-800'
              }`}
          >
            {isPlaying ? <Pause size={16} /> : <Play size={16} />}
          </button>
        </TooltipTrigger>
        <TooltipContent>
          {isPlaying ? 'Pause (Space)' : 'Play (Space)'}
        </TooltipContent>
      </Tooltip>

      <IconBtn
        onClick={stepForward}
        onPointerDown={() => startHold(1)}
        onPointerUp={stopHold}
        onPointerLeave={stopHold}
        onPointerCancel={stopHold}
        tooltip="Step forward (\u2192, hold to scrub)"
        disabled={currentFrame === totalFrames - 1}
      >
        <SkipForward size={14} />
      </IconBtn>
      <IconBtn onClick={jumpToEnd} tooltip="Jump to end">
        <ChevronLast size={14} />
      </IconBtn>

      <div className="h-6 w-px bg-zinc-300 dark:bg-zinc-600 mx-1" />

      <Select
        value={String(playbackRate)}
        onValueChange={(v) => setPlaybackRate(Number(v))}
      >
        <SelectTrigger className="h-7 text-xs px-2 bg-zinc-50 border-zinc-400 text-zinc-700 dark:text-zinc-300 hover:border-zinc-500 dark:bg-zinc-950 dark:border-zinc-600 dark:hover:border-zinc-500 cursor-pointer">
          <Gauge size={12} className="shrink-0" />
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {SPEED_OPTIONS.map((s) => (
            <SelectItem key={s} value={String(s)} className="text-xs">
              {speedLabel(s)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}

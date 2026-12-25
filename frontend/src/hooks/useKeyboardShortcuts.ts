// ─── Global Keyboard Shortcuts ──────────────────────────────────────────────
// Listens for key events and dispatches to CommandContext / UIContext.
// Uses a smooth rAF hold-to-scrub loop for ArrowLeft / ArrowRight instead of
// choppy OS key-repeat. Ignores events when an input/textarea/select is focused.
import { useEffect } from 'react';
import { useCommands } from '../components/dashboard/CommandContext';
import { useUI, STAGES } from '../components/dashboard/UIContext';

const HOLD_DELAY_MS = 150;
const HOLD_SCRUB_FPS = 18;

export function useKeyboardShortcuts(onTogglePalette: () => void) {
  const cmds = useCommands();
  const { setStage, hasVideo } = useUI();

  useEffect(() => {
    let heldKey: 'ArrowLeft' | 'ArrowRight' | null = null;
    let holdTimer: ReturnType<typeof setTimeout> | null = null;
    let scrubRaf: number | null = null;

    const stopHold = () => {
      heldKey = null;
      if (holdTimer !== null) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
      if (scrubRaf !== null) {
        cancelAnimationFrame(scrubRaf);
        scrubRaf = null;
      }
    };

    const startHoldScrub = (key: 'ArrowLeft' | 'ArrowRight') => {
      stopHold();
      heldKey = key;
      const cmdId = key === 'ArrowRight' ? 'step-forward' : 'step-back';
      holdTimer = setTimeout(() => {
        holdTimer = null;
        if (heldKey !== key) return;
        let lastNow = performance.now();
        let accum = 0;
        const loop = (now: number) => {
          if (heldKey !== key) return;
          const dt = Math.min(0.1, Math.max(0, (now - lastNow) / 1000));
          lastNow = now;
          accum += dt * HOLD_SCRUB_FPS;
          const steps = Math.floor(accum);
          if (steps > 0) {
            accum -= steps;
            for (let s = 0; s < steps; s++) cmds.execute(cmdId);
          }
          scrubRaf = requestAnimationFrame(loop);
        };
        scrubRaf = requestAnimationFrame(loop);
      }, HOLD_DELAY_MS);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      // Skip when typing in inputs
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if ((e.target as HTMLElement)?.isContentEditable) return;

      // Ctrl+K / Cmd+K → command palette
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        onTogglePalette();
        return;
      }

      // Don't intercept modified keys (except shift for some)
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      switch (e.key) {
        case ' ':
          e.preventDefault();
          cmds.execute('toggle-play');
          break;
        case 'ArrowRight':
        case 'ArrowLeft': {
          e.preventDefault();
          if (e.repeat) return; // handled smoothly by rAF hold-to-scrub
          const isRight = e.key === 'ArrowRight';
          if (e.shiftKey) {
            cmds.execute(isRight ? 'jump-forward-10' : 'jump-back-10');
          } else {
            cmds.execute(isRight ? 'step-forward' : 'step-back');
            startHoldScrub(e.key);
          }
          break;
        }
        case 'Home':
          e.preventDefault();
          cmds.execute('jump-start');
          break;
        case 'End':
          e.preventDefault();
          cmds.execute('jump-end');
          break;
        case '[':
          cmds.execute('speed-down');
          break;
        case ']':
          cmds.execute('speed-up');
          break;
        case 'c':
        case 'C':
          cmds.execute('start-calibration');
          break;
        case 'p':
        case 'P':
          cmds.execute('toggle-pose');
          break;
        case 't':
        case 'T':
          cmds.execute('toggle-telemetry');
          break;
        case '1':
        case '2':
        case '3':
        case '4':
        case '5': {
          const idx = parseInt(e.key, 10) - 1;
          const s = STAGES[idx];
          if (s && (s === 'import' || hasVideo)) setStage(s);
          break;
        }
        default:
          break;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === heldKey) stopHold();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', stopHold);
    return () => {
      stopHold();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', stopHold);
    };
  }, [cmds, setStage, hasVideo, onTogglePalette]);
}

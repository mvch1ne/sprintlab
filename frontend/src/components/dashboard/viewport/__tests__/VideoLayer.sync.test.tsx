import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, act } from '@testing-library/react';
import { VideoLayer } from '../VideoLayer';
import type { Keypoint } from '../PoseEngine/usePoseLandmarker';
import type { VideoFrameBuffer } from '@/lib/frameBuffer';

function makeVideoMock(el: HTMLVideoElement, opts?: { asyncSeek?: boolean; duration?: number }) {
  const asyncSeek = opts?.asyncSeek ?? true;
  const duration = opts?.duration ?? 3.0;
  let currentTime = 0;
  let seeking = false;
  let readyState = 0;
  const setTimes: number[] = [];

  Object.defineProperty(el, 'duration', { configurable: true, get: () => duration });
  Object.defineProperty(el, 'videoWidth', { configurable: true, get: () => 640 });
  Object.defineProperty(el, 'videoHeight', { configurable: true, get: () => 360 });
  Object.defineProperty(el, 'readyState', {
    configurable: true,
    get: () => readyState,
    set: (v: number) => {
      readyState = v;
    },
  });
  Object.defineProperty(el, 'seeking', {
    configurable: true,
    get: () => seeking,
  });
  Object.defineProperty(el, 'currentTime', {
    configurable: true,
    get: () => currentTime,
    set: (v: number) => {
      const clamped = Math.max(0, Math.min(v, duration));
      setTimes.push(clamped);
      if (Math.abs(clamped - currentTime) > 1e-6 && asyncSeek) {
        currentTime = clamped;
        seeking = true;
      } else {
        currentTime = clamped;
        seeking = false;
      }
    },
  });

  el.load = vi.fn();
  el.pause = vi.fn();
  el.play = vi.fn().mockResolvedValue(undefined);

  return {
    setTimes,
    fireMeta: () => {
      readyState = 4;
      el.dispatchEvent(new Event('loadedmetadata'));
    },
    fireSeeked: () => {
      seeking = false;
      el.dispatchEvent(new Event('seeked'));
    },
  };
}

describe('VideoLayer seek coalescing & overlay sync', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: vi.fn(),
      clearRect: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
  });

  it('coalesces rapid seeks without cancelling in-flight decode and emits keypoints for decoded frame only', () => {
    const emittedFrames: number[] = [];
    const renderedFrames: number[] = [];
    const getKeypoints = (frame: number): Keypoint[] => [{ x: frame, y: 0, score: 1 }];
    const onKeypoints = (kp: Keypoint[]) => emittedFrames.push(kp[0].x);
    const onRenderedFrame = (f: number) => renderedFrames.push(f);

    const { container, rerender } = render(
      <VideoLayer
        src="blob:test"
        fps={30}
        totalFrames={90}
        currentFrame={0}
        playbackRate={1}
        isPlaying={false}
        skeletonOnly={false}
        onFrameChange={vi.fn()}
        onRenderedFrame={onRenderedFrame}
        onEnded={vi.fn()}
        onReady={vi.fn()}
        getKeypoints={getKeypoints}
        onKeypoints={onKeypoints}
      />,
    );

    const video = container.querySelector('video')!;
    const mock = makeVideoMock(video, { asyncSeek: true, duration: 3.0 });

    // Metadata loads -> seeks to frame 0
    act(() => mock.fireMeta());
    act(() => mock.fireSeeked());
    expect(emittedFrames).toEqual([0]);
    expect(renderedFrames).toEqual([0]);
    mock.setTimes.length = 0;

    // Simulate holding Right arrow: rapid frame increments 1 -> 2 -> 3 -> 4 -> 5 while frame 1 is decoding
    rerender(
      <VideoLayer
        src="blob:test"
        fps={30}
        totalFrames={90}
        currentFrame={1}
        playbackRate={1}
        isPlaying={false}
        skeletonOnly={false}
        onFrameChange={vi.fn()}
        onRenderedFrame={onRenderedFrame}
        onEnded={vi.fn()}
        onReady={vi.fn()}
        getKeypoints={getKeypoints}
        onKeypoints={onKeypoints}
      />,
    );
    for (const f of [2, 3, 4, 5]) {
      rerender(
        <VideoLayer
          src="blob:test"
          fps={30}
          totalFrames={90}
          currentFrame={f}
          playbackRate={1}
          isPlaying={false}
          skeletonOnly={false}
          onFrameChange={vi.fn()}
          onRenderedFrame={onRenderedFrame}
          onEnded={vi.fn()}
          onReady={vi.fn()}
          getKeypoints={getKeypoints}
          onKeypoints={onKeypoints}
        />,
      );
    }

    // Only frame 1 seek should have been issued (frames 2..5 coalesced without cancelling frame 1)
    expect(mock.setTimes).toHaveLength(1);
    expect(mock.setTimes[0]).toBeCloseTo(1.5 / 30, 5);
    // Overlay has NOT jumped ahead to frame 5 yet!
    expect(emittedFrames).toEqual([0]);
    expect(renderedFrames).toEqual([0]);

    // Frame 1 finishes decoding -> emits frame 1 (NOT frame 5!) and immediately starts seeking to frame 5
    act(() => mock.fireSeeked());
    expect(emittedFrames).toEqual([0, 1]);
    expect(renderedFrames).toEqual([0, 1]);
    expect(mock.setTimes).toHaveLength(2);
    expect(mock.setTimes[1]).toBeCloseTo(5.5 / 30, 5);

    // Frame 5 finishes decoding -> emits frame 5 and stops
    act(() => mock.fireSeeked());
    expect(emittedFrames).toEqual([0, 1, 5]);
    expect(renderedFrames).toEqual([0, 1, 5]);
    expect(mock.setTimes).toHaveLength(2);
  });

  it('does not deadlock when a browser resolves a clamped/no-op seek synchronously', () => {
    const renderedFrames: number[] = [];
    const { container, rerender } = render(
      <VideoLayer
        src="blob:test-sync"
        fps={30}
        totalFrames={30}
        currentFrame={0}
        playbackRate={1}
        isPlaying={false}
        skeletonOnly={false}
        onFrameChange={vi.fn()}
        onRenderedFrame={(f) => renderedFrames.push(f)}
        onEnded={vi.fn()}
        onReady={vi.fn()}
      />,
    );

    const video = container.querySelector('video')!;
    const mock = makeVideoMock(video, { asyncSeek: false, duration: 1.0 });

    act(() => mock.fireMeta());
    expect(renderedFrames).toEqual([0]);

    // Seek to last frame (synchronous, seeking === false) -> must commit and remain unlocked
    rerender(
      <VideoLayer
        src="blob:test-sync"
        fps={30}
        totalFrames={30}
        currentFrame={29}
        playbackRate={1}
        isPlaying={false}
        skeletonOnly={false}
        onFrameChange={vi.fn()}
        onRenderedFrame={(f) => renderedFrames.push(f)}
        onEnded={vi.fn()}
        onReady={vi.fn()}
      />,
    );
    expect(renderedFrames).toEqual([0, 29]);

    // Subsequent seek back to frame 10 must work (not deadlocked)
    rerender(
      <VideoLayer
        src="blob:test-sync"
        fps={30}
        totalFrames={30}
        currentFrame={10}
        playbackRate={1}
        isPlaying={false}
        skeletonOnly={false}
        onFrameChange={vi.fn()}
        onRenderedFrame={(f) => renderedFrames.push(f)}
        onEnded={vi.fn()}
        onReady={vi.fn()}
      />,
    );
    expect(renderedFrames).toEqual([0, 29, 10]);
  });

  it('renders synchronously in lockstep with FrameBuffer on rapid stepping without touching <video>.currentTime', () => {
    const drawImageSpy = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: drawImageSpy,
      clearRect: vi.fn(),
    } as unknown as CanvasRenderingContext2D);

    const fakeBitmaps = Array.from({ length: 30 }, (_, i) => ({
      width: 640,
      height: 360,
      id: i,
      close: vi.fn(),
    }));
    const fakeBuffer = {
      totalFrames: 30,
      width: 640,
      height: 360,
      fps: 30,
      getBitmapSync: (f: number) => fakeBitmaps[f] as unknown as ImageBitmap,
      getBitmap: async (f: number) => fakeBitmaps[f] as unknown as ImageBitmap,
      prefetchAround: vi.fn(),
      dispose: vi.fn(),
    } as unknown as VideoFrameBuffer;

    const emittedFrames: number[] = [];
    const renderedFrames: number[] = [];
    const getKeypoints = (frame: number): Keypoint[] => [{ x: frame, y: 0, score: 1 }];

    const { container, rerender } = render(
      <VideoLayer
        src="blob:fb-test"
        fps={30}
        totalFrames={30}
        currentFrame={0}
        playbackRate={1}
        isPlaying={false}
        skeletonOnly={false}
        frameBuffer={fakeBuffer}
        onFrameChange={vi.fn()}
        onRenderedFrame={(f) => renderedFrames.push(f)}
        onEnded={vi.fn()}
        onReady={vi.fn()}
        getKeypoints={getKeypoints}
        onKeypoints={(kp) => emittedFrames.push(kp[0].x)}
      />,
    );

    const video = container.querySelector('video')!;
    const mock = makeVideoMock(video, { asyncSeek: true, duration: 1.0 });
    mock.setTimes.length = 0;
    emittedFrames.length = 0;
    renderedFrames.length = 0;
    drawImageSpy.mockClear();

    // Rapid forward + backward stepping (simulating holding → then ←)
    for (const f of [1, 2, 3, 4, 3, 2, 1]) {
      rerender(
        <VideoLayer
          src="blob:fb-test"
          fps={30}
          totalFrames={30}
          currentFrame={f}
          playbackRate={1}
          isPlaying={false}
          skeletonOnly={false}
          frameBuffer={fakeBuffer}
          onFrameChange={vi.fn()}
          onRenderedFrame={(fr) => renderedFrames.push(fr)}
          onEnded={vi.fn()}
          onReady={vi.fn()}
          getKeypoints={getKeypoints}
          onKeypoints={(kp) => emittedFrames.push(kp[0].x)}
        />,
      );
    }

    // Never touched <video>.currentTime; every step painted bitmap + keypoints in exact lockstep
    expect(mock.setTimes).toHaveLength(0);
    expect(emittedFrames).toEqual([1, 2, 3, 4, 3, 2, 1]);
    expect(renderedFrames).toEqual([1, 2, 3, 4, 3, 2, 1]);
    expect(drawImageSpy).toHaveBeenCalledTimes(7);
  });
});

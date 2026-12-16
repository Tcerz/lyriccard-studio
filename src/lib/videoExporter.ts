import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import { renderFrameToCanvas, RenderSources } from '@/lib/canvasRenderer';
import { LrcLine, StudioState } from '@/types/studio';

export interface ExportProgress {
  percent: number;
  stage: string;
  tier: 'webcodecs' | 'ffmpeg';
}

export interface DetectedGpuInfo {
  highPerf: string | null;
  lowPower: string | null;
}

export function hasWebCodecsSupport(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof VideoEncoder !== 'undefined' &&
    typeof VideoFrame !== 'undefined'
  );
}

function probeWebGlRenderer(powerPreference: 'high-performance' | 'low-power'): string | null {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', { powerPreference }) || canvas.getContext('webgl', { powerPreference });
    if (!gl) return null;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (dbg) {
      const renderer = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL);
      if (typeof renderer === 'string' && renderer.trim()) return renderer.trim();
    }
    const fallback = gl.getParameter(gl.RENDERER);
    return typeof fallback === 'string' ? fallback : null;
  } catch {
    return null;
  }
}

export async function detectAvailableGpus(): Promise<DetectedGpuInfo> {
  if (typeof window === 'undefined') return { highPerf: null, lowPower: null };
  let highPerf = probeWebGlRenderer('high-performance');
  let lowPower = probeWebGlRenderer('low-power');

  try {
    const nav = navigator as unknown as {
      gpu?: {
        requestAdapter: (opts: { powerPreference: string }) => Promise<{
          info?: { description?: string; device?: string; vendor?: string };
        } | null>;
      };
    };
    if (nav.gpu) {
      const [hpAdapter, lpAdapter] = await Promise.all([
        nav.gpu.requestAdapter({ powerPreference: 'high-performance' }),
        nav.gpu.requestAdapter({ powerPreference: 'low-power' }),
      ]);
      const hpName = hpAdapter?.info?.description || hpAdapter?.info?.device;
      const lpName = lpAdapter?.info?.description || lpAdapter?.info?.device;
      if (hpName) highPerf = hpName;
      if (lpName) lowPower = lpName;
    }
  } catch {
    // WebGPU not available; WebGL renderer strings remain
  }

  return { highPerf, lowPower };
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function createExportVideo(url: string): Promise<HTMLVideoElement | null> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.onloadeddata = () => resolve(video);
    video.onerror = () => resolve(null);
    video.src = url;
  });
}

function seekVideo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  return new Promise((resolve) => {
    const target = video.duration > 0 ? timeSec % video.duration : 0;
    if (Math.abs(video.currentTime - target) < 0.015) {
      resolve();
      return;
    }
    const onSeeked = () => {
      video.removeEventListener('seeked', onSeeked);
      resolve();
    };
    video.addEventListener('seeked', onSeeked);
    video.currentTime = target;
  });
}

async function decodeAndSliceAudio(
  audioUrl: string,
  trimStart: number,
  trimEnd: number
): Promise<{
  sampleRate: number;
  numberOfChannels: number;
  planarData: Float32Array;
  totalFrames: number;
} | null> {
  try {
    const res = await fetch(audioUrl);
    const buf = await res.arrayBuffer();
    const audioCtx = new AudioContext();
    const decoded = await audioCtx.decodeAudioData(buf);
    await audioCtx.close();

    const sampleRate = decoded.sampleRate;
    const numberOfChannels = Math.min(2, decoded.numberOfChannels);
    const startSample = Math.max(0, Math.floor(trimStart * sampleRate));
    const endSample = Math.min(decoded.length, Math.floor(trimEnd * sampleRate));
    const totalFrames = Math.max(0, endSample - startSample);
    if (totalFrames === 0) return null;

    const planarData = new Float32Array(totalFrames * numberOfChannels);
    for (let ch = 0; ch < numberOfChannels; ch++) {
      const chData = decoded.getChannelData(ch).subarray(startSample, endSample);
      planarData.set(chData, ch * totalFrames);
    }

    return { sampleRate, numberOfChannels, planarData, totalFrames };
  } catch {
    return null;
  }
}

async function encodeAudioTracks(
  audio: NonNullable<Awaited<ReturnType<typeof decodeAndSliceAudio>>>,
  muxer: Muxer<ArrayBufferTarget>
) {
  if (typeof AudioEncoder === 'undefined') return;
  const encoder = new AudioEncoder({
    output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
    error: (err) => console.error('AudioEncoder error:', err),
  });

  encoder.configure({
    codec: 'mp4a.40.2',
    sampleRate: audio.sampleRate,
    numberOfChannels: audio.numberOfChannels,
    bitrate: 192_000,
  });

  const chunkFrames = 1024;
  for (let offset = 0; offset < audio.totalFrames; offset += chunkFrames) {
    const count = Math.min(chunkFrames, audio.totalFrames - offset);
    const slice = new Float32Array(count * audio.numberOfChannels);
    for (let ch = 0; ch < audio.numberOfChannels; ch++) {
      const srcStart = ch * audio.totalFrames + offset;
      slice.set(audio.planarData.subarray(srcStart, srcStart + count), ch * count);
    }
    const timestampUs = Math.round((offset / audio.sampleRate) * 1_000_000);
    const audioData = new AudioData({
      format: 'f32-planar',
      sampleRate: audio.sampleRate,
      numberOfChannels: audio.numberOfChannels,
      timestamp: timestampUs,
      numberOfFrames: count,
      data: slice,
    });
    encoder.encode(audioData);
    audioData.close();
  }

  await encoder.flush();
  encoder.close();
}

async function exportWithWebCodecs(
  state: StudioState,
  lines: LrcLine[],
  width: number,
  height: number,
  onProgress: (p: ExportProgress) => void,
  signal?: AbortSignal
): Promise<Blob> {
  const gpuLabel =
    state.gpuPreference === 'high-performance'
      ? 'High-Perf GPU'
      : state.gpuPreference === 'low-power'
      ? 'Integrated GPU'
      : 'Auto GPU';

  onProgress({ percent: 2, stage: `Preparing ${gpuLabel} encoder...`, tier: 'webcodecs' });

  // Hint browser to wake the preferred GPU adapter before configuring VideoEncoder
  if (state.gpuPreference === 'high-performance' || state.gpuPreference === 'low-power') {
    probeWebGlRenderer(state.gpuPreference);
  }

  const [coverImage, bgImage, bgVideo] = await Promise.all([
    loadImage(state.coverUrl),
    state.bgType === 'image' && state.bgUrl ? loadImage(state.bgUrl) : Promise.resolve(null),
    state.bgType === 'video' && state.bgUrl ? createExportVideo(state.bgUrl) : Promise.resolve(null),
  ]);

  const sources: RenderSources = { coverImage, bgImage, bgVideo };
  const trimStart = Math.max(0, state.trimStart);
  const trimEnd = Math.max(trimStart + 1, state.trimEnd);
  const duration = trimEnd - trimStart;
  const totalFrames = Math.ceil(duration * state.fps);

  const audio =
    state.audioUrl && typeof AudioEncoder !== 'undefined'
      ? await decodeAndSliceAudio(state.audioUrl, trimStart, trimEnd)
      : null;

  let canEncodeAudio = false;
  if (audio && typeof AudioEncoder !== 'undefined') {
    try {
      const aSup = await AudioEncoder.isConfigSupported({
        codec: 'mp4a.40.2',
        sampleRate: audio.sampleRate,
        numberOfChannels: audio.numberOfChannels,
        bitrate: 192_000,
      });
      canEncodeAudio = Boolean(aSup.supported);
    } catch {
      canEncodeAudio = false;
    }
  }

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: 'avc',
      width,
      height,
    },
    audio:
      audio && canEncodeAudio
        ? {
            codec: 'aac',
            sampleRate: audio.sampleRate,
            numberOfChannels: audio.numberOfChannels,
          }
        : undefined,
    fastStart: 'in-memory',
  });

  let encoderError: Error | null = null;
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  const codecCandidates = ['avc1.64002a', 'avc1.4d002a', 'avc1.42002a', 'avc1.42001f'];
  const hwModes: HardwareAcceleration[] =
    state.gpuPreference === 'auto'
      ? ['no-preference', 'prefer-hardware']
      : ['prefer-hardware', 'no-preference'];

  let configured = false;
  for (const hardwareAcceleration of hwModes) {
    if (configured) break;
    for (const codec of codecCandidates) {
      const config: VideoEncoderConfig = {
        codec,
        width,
        height,
        bitrate: width >= 1080 ? 8_000_000 : 4_500_000,
        framerate: state.fps,
        hardwareAcceleration,
      };
      try {
        const support = await VideoEncoder.isConfigSupported(config);
        if (support.supported) {
          videoEncoder.configure(config);
          configured = true;
          break;
        }
      } catch {
        // Try next candidate
      }
    }
  }

  if (!configured) {
    throw new Error('WebCodecs H.264 configuration is not supported on this device');
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Could not acquire 2D canvas context');

  for (let i = 0; i < totalFrames; i++) {
    if (signal?.aborted) {
      videoEncoder.close();
      throw new DOMException('Export cancelled', 'AbortError');
    }
    if (encoderError) throw encoderError;

    const localTime = i / state.fps;
    const songTime = trimStart + localTime;

    if (bgVideo) {
      await seekVideo(bgVideo, localTime);
    }

    renderFrameToCanvas(ctx, width, height, state, lines, songTime, sources, true);

    const timestampUs = Math.round(localTime * 1_000_000);
    const frame = new VideoFrame(canvas, { timestamp: timestampUs });
    const keyFrame = i % (state.fps * 2) === 0;
    videoEncoder.encode(frame, { keyFrame });
    frame.close();

    if (videoEncoder.encodeQueueSize > 6) {
      await new Promise((r) => setTimeout(r, 4));
    }

    if (i % 5 === 0 || i === totalFrames - 1) {
      onProgress({
        percent: Math.round(5 + (i / totalFrames) * 80),
        stage: `Rendering frame ${i + 1} / ${totalFrames} (${gpuLabel})...`,
        tier: 'webcodecs',
      });
    }
  }

  onProgress({ percent: 88, stage: 'Flushing video & muxing audio...', tier: 'webcodecs' });
  await videoEncoder.flush();
  videoEncoder.close();

  if (audio && canEncodeAudio) {
    await encodeAudioTracks(audio, muxer);
  }

  muxer.finalize();
  onProgress({ percent: 100, stage: 'Complete!', tier: 'webcodecs' });

  return new Blob([target.buffer], { type: 'video/mp4' });
}

function loadExternalScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) {
      resolve();
      return;
    }
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.appendChild(s);
  });
}

async function fetchBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch ${url} (${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}

async function exportWithFFmpeg(
  state: StudioState,
  lines: LrcLine[],
  width: number,
  height: number,
  onProgress: (p: ExportProgress) => void,
  signal?: AbortSignal
): Promise<Blob> {
  onProgress({ percent: 4, stage: 'Loading ffmpeg.wasm engine...', tier: 'ffmpeg' });

  await loadExternalScript('/ffmpeg/ffmpeg.js');

  type FFmpegInstance = {
    load: (cfg: { coreURL: string; wasmURL: string }) => Promise<void>;
    writeFile: (name: string, data: Uint8Array) => Promise<void>;
    exec: (args: string[]) => Promise<number>;
    readFile: (name: string) => Promise<Uint8Array | string>;
    terminate?: () => void;
  };
  const win = window as unknown as {
    FFmpegWASM?: { FFmpeg: new () => FFmpegInstance };
  };

  if (!win.FFmpegWASM?.FFmpeg) {
    throw new Error('Could not initialize ffmpeg.wasm runtime');
  }

  const ffmpeg = new win.FFmpegWASM.FFmpeg();
  // Omit classWorkerURL so ffmpeg.js spawns same-origin /ffmpeg/814.ffmpeg.js
  await ffmpeg.load({
    coreURL: '/ffmpeg/ffmpeg-core.js',
    wasmURL: '/ffmpeg/ffmpeg-core.wasm',
  });

  const [coverImage, bgImage, bgVideo] = await Promise.all([
    loadImage(state.coverUrl),
    state.bgType === 'image' && state.bgUrl ? loadImage(state.bgUrl) : Promise.resolve(null),
    state.bgType === 'video' && state.bgUrl ? createExportVideo(state.bgUrl) : Promise.resolve(null),
  ]);
  const sources: RenderSources = { coverImage, bgImage, bgVideo };

  const trimStart = Math.max(0, state.trimStart);
  const trimEnd = Math.max(trimStart + 1, state.trimEnd);
  const duration = trimEnd - trimStart;
  const totalFrames = Math.ceil(duration * state.fps);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Could not acquire 2D canvas context');

  for (let i = 0; i < totalFrames; i++) {
    if (signal?.aborted) {
      ffmpeg.terminate?.();
      throw new DOMException('Export cancelled', 'AbortError');
    }
    const localTime = i / state.fps;
    const songTime = trimStart + localTime;
    if (bgVideo) await seekVideo(bgVideo, localTime);
    renderFrameToCanvas(ctx, width, height, state, lines, songTime, sources, true);

    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.92));
    if (blob) {
      const buf = new Uint8Array(await blob.arrayBuffer());
      await ffmpeg.writeFile(`frame_${String(i).padStart(5, '0')}.jpg`, buf);
    }

    if (i % 5 === 0 || i === totalFrames - 1) {
      onProgress({
        percent: Math.round(10 + (i / totalFrames) * 65),
        stage: `Rendering frame ${i + 1} / ${totalFrames} (CPU ffmpeg.wasm)...`,
        tier: 'ffmpeg',
      });
    }
  }

  const args = ['-framerate', String(state.fps), '-i', 'frame_%05d.jpg'];

  if (state.audioUrl) {
    await ffmpeg.writeFile('audio_in', await fetchBytes(state.audioUrl));
    args.push('-ss', String(trimStart), '-t', String(duration), '-i', 'audio_in');
  }

  args.push(
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-preset',
    'veryfast',
    ...(state.audioUrl ? ['-c:a', 'aac', '-shortest'] : []),
    'output.mp4'
  );

  onProgress({ percent: 82, stage: 'Encoding MP4 with ffmpeg.wasm...', tier: 'ffmpeg' });
  await ffmpeg.exec(args);

  const outData = await ffmpeg.readFile('output.mp4');
  ffmpeg.terminate?.();
  const bytes =
    outData instanceof Uint8Array ? new Uint8Array(outData) : new TextEncoder().encode(outData);
  onProgress({ percent: 100, stage: 'Complete!', tier: 'ffmpeg' });
  return new Blob([bytes.buffer], { type: 'video/mp4' });
}

export async function exportLyricVideoMp4(
  state: StudioState,
  lines: LrcLine[],
  onProgress: (p: ExportProgress) => void,
  signal?: AbortSignal
): Promise<Blob> {
  const width = state.resolution === '1080p' ? 1080 : 720;
  const height = state.resolution === '1080p' ? 1920 : 1280;

  if (state.gpuPreference !== 'software' && hasWebCodecsSupport()) {
    try {
      return await exportWithWebCodecs(state, lines, width, height, onProgress, signal);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      console.warn('WebCodecs failed, falling back to ffmpeg.wasm:', err);
    }
  }

  return await exportWithFFmpeg(state, lines, width, height, onProgress, signal);
}

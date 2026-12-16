'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Cpu,
  Download,
  Film,
  Image as ImageIcon,
  Layers,
  Music,
  Palette,
  Pause,
  Play,
  RotateCcw,
  Share2,
  Sliders,
  Sparkles,
  Square,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { ColorWheelField } from '@/components/ColorWheelField';
import { renderFrameToCanvas, RenderSources } from '@/lib/canvasRenderer';
import { formatTime, parseEnhancedLrc } from '@/lib/lrcParser';
import {
  detectAvailableGpus,
  DetectedGpuInfo,
  exportLyricVideoMp4,
  ExportProgress,
  hasWebCodecsSupport,
} from '@/lib/videoExporter';
import { GpuPreference, INITIAL_STUDIO_STATE, StudioState } from '@/types/studio';

type MobileTab = 'template' | 'background' | 'details' | 'lyrics' | 'export';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const MOBILE_TABS: { id: MobileTab; label: string; icon: React.ReactNode }[] = [
  { id: 'template', label: 'Template', icon: <Layers className="h-4 w-4" /> },
  { id: 'background', label: 'Background', icon: <ImageIcon className="h-4 w-4" /> },
  { id: 'details', label: 'Details & Style', icon: <Palette className="h-4 w-4" /> },
  { id: 'lyrics', label: 'Lyrics & Audio', icon: <Music className="h-4 w-4" /> },
  { id: 'export', label: 'Export', icon: <Film className="h-4 w-4" /> },
];

export function StudioApp() {
  const [state, setState] = useState<StudioState>(INITIAL_STUDIO_STATE);
  const [activeTab, setActiveTab] = useState<MobileTab>('template');
  const [isPlaying, setIsPlaying] = useState(true);
  const [currentTime, setCurrentTime] = useState(12.5);
  const [webCodecsAvailable, setWebCodecsAvailable] = useState(true);
  const [gpuInfo, setGpuInfo] = useState<DetectedGpuInfo>({ highPerf: null, lowPower: null });
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  // Export state
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const [exportedUrl, setExportedUrl] = useState<string | null>(null);
  const [exportedBlob, setExportedBlob] = useState<Blob | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);

  // Media & Canvas refs
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const bgVideoRef = useRef<HTMLVideoElement | null>(null);
  const coverImgRef = useRef<HTMLImageElement | null>(null);
  const bgImgRef = useRef<HTMLImageElement | null>(null);
  const lastRafRef = useRef<number>(0);

  const lines = useMemo(() => parseEnhancedLrc(state.lrcRaw), [state.lrcRaw]);

  // Register Service Worker & detect device defaults
  useEffect(() => {
    setWebCodecsAvailable(hasWebCodecsSupport());
    detectAvailableGpus().then(setGpuInfo).catch(() => {});

    const isMobile = window.innerWidth < 768;
    if (isMobile) {
      setState((prev) => ({ ...prev, resolution: '720p' }));
    }

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall);
  }, []);

  // Load cover image
  useEffect(() => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      coverImgRef.current = img;
    };
    img.src = state.coverUrl;
  }, [state.coverUrl]);

  // Load background image
  useEffect(() => {
    if (state.bgType === 'image' && state.bgUrl) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        bgImgRef.current = img;
      };
      img.src = state.bgUrl;
    } else {
      bgImgRef.current = null;
    }
  }, [state.bgType, state.bgUrl]);

  // Sync audio playback when audioUrl or isPlaying changes
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !state.audioUrl) return;
    if (isPlaying) {
      if (Math.abs(audio.currentTime - currentTime) > 0.35) {
        audio.currentTime = currentTime;
      }
      audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  }, [isPlaying, state.audioUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sync background video playback
  useEffect(() => {
    const vid = bgVideoRef.current;
    if (!vid || state.bgType !== 'video' || !state.bgUrl) return;
    if (isPlaying) {
      vid.play().catch(() => {});
    } else {
      vid.pause();
    }
  }, [isPlaying, state.bgType, state.bgUrl]);

  // Main animation + canvas render loop
  useEffect(() => {
    let rafId = 0;
    lastRafRef.current = performance.now();

    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - lastRafRef.current) / 1000);
      lastRafRef.current = now;

      let nextTime = currentTime;
      if (isPlaying) {
        const audio = audioRef.current;
        if (state.audioUrl && audio && !audio.paused) {
          nextTime = audio.currentTime;
        } else {
          nextTime = currentTime + dt;
        }
        if (nextTime > state.trimEnd || nextTime < state.trimStart) {
          nextTime = state.trimStart;
          if (state.audioUrl && audio) {
            audio.currentTime = state.trimStart;
          }
        }
        setCurrentTime(nextTime);
      }

      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const sources: RenderSources = {
            coverImage: coverImgRef.current,
            bgImage: bgImgRef.current,
            bgVideo: bgVideoRef.current,
          };
          renderFrameToCanvas(
            ctx,
            canvas.width,
            canvas.height,
            state,
            lines,
            nextTime,
            sources,
            isPlaying
          );
        }
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [currentTime, isPlaying, lines, state]);

  const handleSeek = useCallback(
    (newTime: number) => {
      const clamped = Math.max(state.trimStart, Math.min(state.trimEnd, newTime));
      setCurrentTime(clamped);
      if (audioRef.current && state.audioUrl) {
        audioRef.current.currentTime = clamped;
      }
    },
    [state.audioUrl, state.trimEnd, state.trimStart]
  );

  const handleCoverUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    setState((prev) => ({ ...prev, coverUrl: url }));
  };

  const handleBgUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const isVideo = file.type.startsWith('video/');
    setState((prev) => ({
      ...prev,
      bgType: isVideo ? 'video' : 'image',
      bgUrl: url,
      bgFileName: file.name,
    }));
  };

  const handleAudioUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    const probe = new Audio(url);
    probe.onloadedmetadata = () => {
      const dur = Math.max(10, Math.round(probe.duration));
      setState((prev) => ({
        ...prev,
        audioUrl: url,
        audioFileName: file.name,
        audioDuration: dur,
        trimStart: 0,
        trimEnd: Math.min(30, dur),
      }));
      setCurrentTime(0);
    };
  };

  const handleExport = async () => {
    setExportError(null);
    if (exportedUrl) URL.revokeObjectURL(exportedUrl);
    setExportedUrl(null);
    setExportedBlob(null);
    setIsExporting(true);
    setIsPlaying(false);

    const controller = new AbortController();
    exportAbortRef.current = controller;

    try {
      const blob = await exportLyricVideoMp4(
        state,
        lines,
        (prog) => setExportProgress(prog),
        controller.signal
      );
      const url = URL.createObjectURL(blob);
      setExportedBlob(blob);
      setExportedUrl(url);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setExportError('Export cancelled.');
      } else {
        setExportError(err instanceof Error ? err.message : 'Export failed.');
      }
    } finally {
      setIsExporting(false);
    }
  };

  const handleNativeShare = async () => {
    if (!exportedBlob) return;
    const safeName = (state.title || 'lyriccard').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const file = new File([exportedBlob], `${safeName}-story.mp4`, { type: 'video/mp4' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({
        files: [file],
        title: `${state.title} — LyricCard Studio`,
      });
    }
  };

  // Hidden media elements for live preview
  const hiddenMedia = (
    <div className="hidden">
      {state.audioUrl && <audio ref={audioRef} src={state.audioUrl} preload="auto" />}
      {state.bgType === 'video' && state.bgUrl && (
        <video
          ref={bgVideoRef}
          src={state.bgUrl}
          loop
          muted
          playsInline
          crossOrigin="anonymous"
        />
      )}
    </div>
  );

  const clipDuration = Math.max(1, state.trimEnd - state.trimStart);

  // ==========================================
  // FORM SECTIONS (Shared between Desktop & Mobile Tabs)
  // ==========================================
  const templateSection = (
    <div className="space-y-4">
      <h2 className="text-sm font-semibold text-zinc-200">Choose Layout Template</h2>
      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() =>
            setState((prev) => ({
              ...prev,
              template: 'now-playing',
              badgeText: prev.badgeText === 'Spotify' ? 'SHARE' : prev.badgeText,
            }))
          }
          className={`flex min-h-[104px] flex-col items-start justify-between rounded-xl border p-3.5 text-left transition ${
            state.template === 'now-playing'
              ? 'border-amber-500 bg-amber-500/10 ring-1 ring-amber-500/50'
              : 'border-white/10 bg-[#18191C] hover:border-white/25'
          }`}
        >
          <span className="rounded-md bg-white/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-300">
            Template 1
          </span>
          <div>
            <div className="text-sm font-semibold text-white">Now Playing</div>
            <div className="text-xs text-zinc-400">Full player + lyrics card + scrubber</div>
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            setState((prev) => ({
              ...prev,
              template: 'share-card',
              badgeText: prev.badgeText === 'SHARE' ? 'Spotify' : prev.badgeText,
            }))
          }
          className={`flex min-h-[104px] flex-col items-start justify-between rounded-xl border p-3.5 text-left transition ${
            state.template === 'share-card'
              ? 'border-amber-500 bg-amber-500/10 ring-1 ring-amber-500/50'
              : 'border-white/10 bg-[#18191C] hover:border-white/25'
          }`}
        >
          <span className="rounded-md bg-white/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-300">
            Template 2
          </span>
          <div>
            <div className="text-sm font-semibold text-white">Share Lyrics Card</div>
            <div className="text-xs text-zinc-400">Floating social card over 2-layer BG</div>
          </div>
        </button>
      </div>
    </div>
  );

  const backgroundSection = (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-zinc-200">
          Layer 1: Background Video / Image
        </h2>
        {state.bgType !== 'none' && (
          <button
            type="button"
            onClick={() =>
              setState((prev) => ({ ...prev, bgType: 'none', bgUrl: null, bgFileName: null }))
            }
            className="flex min-h-[36px] items-center gap-1 rounded-lg border border-white/10 px-2.5 text-xs text-zinc-300 hover:bg-white/10"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset Default
          </button>
        )}
      </div>

      <label className="flex min-h-[56px] cursor-pointer items-center justify-between gap-3 rounded-xl border border-dashed border-white/20 bg-[#18191C] px-4 py-3 hover:border-amber-400/60">
        <div className="flex items-center gap-3 overflow-hidden">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/5 text-amber-400">
            {state.bgType === 'video' ? (
              <Video className="h-5 w-5" />
            ) : (
              <Upload className="h-5 w-5" />
            )}
          </div>
          <div className="truncate">
            <div className="truncate text-sm font-medium text-white">
              {state.bgFileName || 'Upload looping video or image'}
            </div>
            <div className="text-xs text-zinc-400">MP4, WebM, JPG, PNG (aspect-fill 9:16)</div>
          </div>
        </div>
        <span className="shrink-0 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-white">
          Browse
        </span>
        <input
          type="file"
          accept="video/*,image/*"
          onChange={handleBgUpload}
          className="hidden"
        />
      </label>

      <ColorWheelField
        label="Layer 2: Color Tint Overlay"
        color={state.bgTintColor}
        onChange={(hex) => setState((prev) => ({ ...prev, bgTintColor: hex }))}
        opacity={state.bgTintOpacity}
        onOpacityChange={(op) => setState((prev) => ({ ...prev, bgTintOpacity: op }))}
        presets={['#121212', '#1E1B4B', '#3B0764', '#451A03', '#064E3B', '#000000']}
      />
    </div>
  );

  const detailsSection = (
    <div className="space-y-4">
      <h2 className="text-sm font-semibold text-zinc-200">Track Metadata & Card Styling</h2>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex min-h-[48px] cursor-pointer items-center gap-3 rounded-xl border border-white/10 bg-[#18191C] p-3 hover:border-white/25 sm:col-span-2">
          <img
            src={state.coverUrl}
            alt="Album cover"
            className="h-12 w-12 rounded-lg object-cover"
          />
          <div className="flex-1">
            <div className="text-sm font-medium text-white">Album Cover Art</div>
            <div className="text-xs text-zinc-400">Tap to upload square image (1:1)</div>
          </div>
          <span className="rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-white">
            Change
          </span>
          <input type="file" accept="image/*" onChange={handleCoverUpload} className="hidden" />
        </label>

        <div>
          <label className="mb-1 block text-xs font-medium text-zinc-400">Song Title</label>
          <input
            type="text"
            value={state.title}
            onChange={(e) => setState((prev) => ({ ...prev, title: e.target.value }))}
            className="min-h-[44px] w-full rounded-xl border border-white/10 bg-[#18191C] px-3.5 text-sm text-white focus:border-amber-500 focus:outline-none"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-zinc-400">Artist Name</label>
          <input
            type="text"
            value={state.artist}
            onChange={(e) => setState((prev) => ({ ...prev, artist: e.target.value }))}
            className="min-h-[44px] w-full rounded-xl border border-white/10 bg-[#18191C] px-3.5 text-sm text-white focus:border-amber-500 focus:outline-none"
          />
        </div>

        <div className="sm:col-span-2">
          <label className="mb-1 block text-xs font-medium text-zinc-400">
            {state.template === 'now-playing'
              ? 'Pill Badge Text (Bottom-Right)'
              : 'Attribution Footer Text'}
          </label>
          <input
            type="text"
            value={state.badgeText}
            onChange={(e) => setState((prev) => ({ ...prev, badgeText: e.target.value }))}
            className="min-h-[44px] w-full rounded-xl border border-white/10 bg-[#18191C] px-3.5 text-sm text-white focus:border-amber-500 focus:outline-none"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        <ColorWheelField
          label="Lyric Card Color"
          color={state.cardColor}
          onChange={(hex) => setState((prev) => ({ ...prev, cardColor: hex }))}
        />
        {state.template === 'now-playing' && (
          <ColorWheelField
            label="Heart / Accent Color"
            color={state.accentColor}
            onChange={(hex) => setState((prev) => ({ ...prev, accentColor: hex }))}
            presets={['#1DB954', '#EF4444', '#EC4899', '#F59E0B', '#3B82F6', '#FFFFFF']}
          />
        )}
      </div>
    </div>
  );

  const lyricsSection = (
    <div className="space-y-4">
      <h2 className="text-sm font-semibold text-zinc-200">Audio Track & Enhanced LRC</h2>

      <label className="flex min-h-[54px] cursor-pointer items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#18191C] px-4 py-3 hover:border-white/25">
        <div className="flex items-center gap-3 overflow-hidden">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
            <Music className="h-5 w-5" />
          </div>
          <div className="truncate">
            <div className="truncate text-sm font-medium text-white">
              {state.audioFileName || 'Upload Audio File (MP3 / WAV / M4A)'}
            </div>
            <div className="text-xs text-zinc-400">
              {state.audioUrl
                ? `Loaded (${formatTime(state.audioDuration)})`
                : 'Optional for preview; muxed into MP4 on export'}
            </div>
          </div>
        </div>
        <span className="shrink-0 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-white">
          Pick Audio
        </span>
        <input type="file" accept="audio/*" onChange={handleAudioUpload} className="hidden" />
      </label>

      <div className="rounded-xl border border-white/10 bg-[#18191C] p-3.5">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
            Snippet Trimmer ({formatTime(clipDuration)} clip)
          </span>
          <span className="font-mono text-xs text-amber-300">
            {formatTime(state.trimStart)} → {formatTime(state.trimEnd)}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-[11px] text-zinc-400">
              Start ({formatTime(state.trimStart)})
            </label>
            <input
              type="range"
              min={0}
              max={Math.max(1, state.trimEnd - 2)}
              value={state.trimStart}
              onChange={(e) => {
                const v = Number(e.target.value);
                setState((prev) => ({ ...prev, trimStart: v }));
                if (currentTime < v) handleSeek(v);
              }}
              className="h-2 w-full cursor-pointer accent-amber-500"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-zinc-400">
              End ({formatTime(state.trimEnd)})
            </label>
            <input
              type="range"
              min={state.trimStart + 2}
              max={state.audioDuration}
              value={state.trimEnd}
              onChange={(e) => {
                const v = Number(e.target.value);
                setState((prev) => ({ ...prev, trimEnd: v }));
                if (currentTime > v) handleSeek(v);
              }}
              className="h-2 w-full cursor-pointer accent-amber-500"
            />
          </div>
        </div>
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <label className="text-xs font-medium text-zinc-300">
            Enhanced LRC (`[mm:ss.xx]` & `&lt;mm:ss.xx&gt;`)
          </label>
          <span className="text-[11px] text-zinc-400">{lines.length} timed lines</span>
        </div>
        <textarea
          rows={7}
          value={state.lrcRaw}
          onChange={(e) => setState((prev) => ({ ...prev, lrcRaw: e.target.value }))}
          spellCheck={false}
          placeholder="[00:10.82] <00:10.82>When <00:11.24>the <00:11.42>sun..."
          className="w-full rounded-xl border border-white/10 bg-[#18191C] p-3 font-mono text-xs leading-relaxed text-zinc-100 focus:border-amber-500 focus:outline-none"
        />
      </div>
    </div>
  );

  const exportSection = (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-zinc-200">Local GPU MP4 Export</h2>
        <span
          className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
            webCodecsAvailable
              ? 'bg-emerald-500/15 text-emerald-300'
              : 'bg-amber-500/15 text-amber-300'
          }`}
        >
          {webCodecsAvailable ? 'Tier 1: WebCodecs GPU' : 'Tier 2: ffmpeg.wasm'}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-xl border border-white/10 bg-[#18191C] p-3">
          <div className="mb-2 text-xs font-medium text-zinc-400">Resolution (9:16)</div>
          <div className="grid grid-cols-2 gap-2">
            {(['720p', '1080p'] as const).map((res) => (
              <button
                key={res}
                type="button"
                onClick={() => setState((prev) => ({ ...prev, resolution: res }))}
                className={`min-h-[44px] rounded-lg text-xs font-semibold transition ${
                  state.resolution === res
                    ? 'bg-amber-500 text-black'
                    : 'bg-white/5 text-zinc-300 hover:bg-white/10'
                }`}
              >
                {res === '1080p' ? '1080p FHD' : '720p HD'}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-white/10 bg-[#18191C] p-3">
          <div className="mb-2 text-xs font-medium text-zinc-400">Frame Rate</div>
          <div className="grid grid-cols-2 gap-2">
            {([30, 60] as const).map((fps) => (
              <button
                key={fps}
                type="button"
                onClick={() => setState((prev) => ({ ...prev, fps }))}
                className={`min-h-[44px] rounded-lg text-xs font-semibold transition ${
                  state.fps === fps
                    ? 'bg-amber-500 text-black'
                    : 'bg-white/5 text-zinc-300 hover:bg-white/10'
                }`}
              >
                {fps} FPS
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-white/10 bg-[#18191C] p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-300">
            <Cpu className="h-3.5 w-3.5 text-amber-400" />
            GPU / Render Engine
          </span>
          {gpuInfo.highPerf && (
            <span className="truncate max-w-[200px] text-[10px] font-mono text-zinc-400" title={gpuInfo.highPerf}>
              {state.gpuPreference === 'low-power' && gpuInfo.lowPower
                ? gpuInfo.lowPower
                : gpuInfo.highPerf}
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          {(
            [
              { id: 'high-performance', label: 'External / High-Perf GPU' },
              { id: 'low-power', label: 'Integrated / iGPU' },
              { id: 'auto', label: 'Auto (Browser)' },
              { id: 'software', label: 'CPU (ffmpeg.wasm)' },
            ] as { id: GpuPreference; label: string }[]
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setState((prev) => ({ ...prev, gpuPreference: opt.id }))}
              className={`min-h-[44px] rounded-lg px-2.5 text-xs font-semibold transition ${
                state.gpuPreference === opt.id
                  ? 'bg-amber-500 text-black'
                  : 'bg-white/5 text-zinc-300 hover:bg-white/10'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <p className="text-[11px] leading-relaxed text-zinc-400">
          Tip: On Windows laptops, if the browser still routes to iGPU, set your browser to{' '}
          <span className="text-zinc-200 font-medium">High performance</span> in{' '}
          <span className="text-zinc-200 font-medium">Windows Settings → Display → Graphics</span>.
        </p>
      </div>

      {!isExporting ? (
        <button
          type="button"
          onClick={handleExport}
          className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-5 text-sm font-bold text-black shadow-lg shadow-amber-500/20 transition hover:bg-amber-400 active:scale-[0.99]"
        >
          <Sparkles className="h-4 w-4" />
          Render & Export MP4 ({formatTime(clipDuration)})
        </button>
      ) : (
        <div className="space-y-2.5 rounded-xl border border-amber-500/30 bg-[#18191C] p-4">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-zinc-200">
              {exportProgress?.stage || 'Rendering...'}
            </span>
            <span className="font-mono font-bold text-amber-400">
              {exportProgress?.percent ?? 0}%
            </span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-zinc-800">
            <div
              className="h-full rounded-full bg-amber-500 transition-all duration-150"
              style={{ width: `${exportProgress?.percent ?? 0}%` }}
            />
          </div>
          <button
            type="button"
            onClick={() => exportAbortRef.current?.abort()}
            className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-lg border border-white/10 text-xs font-semibold text-zinc-300 hover:bg-white/10"
          >
            <X className="h-3.5 w-3.5" /> Cancel Render
          </button>
        </div>
      )}

      {exportError && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-300">
          {exportError}
        </div>
      )}

      {exportedUrl && (
        <div className="flex flex-col gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 sm:flex-row">
          <a
            href={exportedUrl}
            download={`${(state.title || 'lyriccard').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-story.mp4`}
            className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 text-xs font-bold text-black hover:bg-emerald-400"
          >
            <Download className="h-4 w-4" /> Download MP4
          </a>
          {typeof navigator !== 'undefined' && 'share' in navigator && (
            <button
              type="button"
              onClick={handleNativeShare}
              className="flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-emerald-400/40 px-4 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20"
            >
              <Share2 className="h-4 w-4" /> Share to Story
            </button>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-[#0E0F11] text-zinc-100">
      {hiddenMedia}

      {/* Top Studio Header */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-white/10 bg-[#0E0F11]/90 px-4 backdrop-blur-md lg:px-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500 font-bold text-black">
            L
          </div>
          <div>
            <h1 className="text-sm font-bold tracking-tight text-white">LyricCard Studio</h1>
            <p className="hidden text-[11px] text-zinc-400 sm:block">
              9:16 Short Lyric Video Generator • Local GPU MP4
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {installPrompt && (
            <button
              type="button"
              onClick={() => installPrompt.prompt()}
              className="min-h-[36px] rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 text-xs font-semibold text-amber-300 hover:bg-amber-500/25"
            >
              Install App
            </button>
          )}
          <span className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 font-mono text-[11px] text-zinc-300">
            {state.resolution === '1080p' ? '1080×1920' : '720×1280'}
          </span>
        </div>
      </header>

      {/* Main Responsive Layout */}
      <main className="mx-auto flex max-w-[1440px] flex-col md:flex-row">
        {/* LEFT / TOP STICKY 9:16 PREVIEW */}
        <section className="sticky top-14 z-20 flex h-[43vh] w-full shrink-0 flex-col items-center justify-center border-b border-white/10 bg-[#0E0F11] px-4 py-3 md:h-[calc(100vh-3.5rem)] md:w-[40%] md:border-b-0 md:border-r lg:w-[45%] lg:py-6">
          <div className="relative flex h-full max-h-[calc(100%-3.5rem)] items-center justify-center">
            <canvas
              ref={canvasRef}
              width={1080}
              height={1920}
              className="aspect-[9/16] h-full max-h-full w-auto rounded-2xl border border-white/15 bg-black shadow-2xl"
            />
          </div>

          {/* Transport Controls */}
          <div className="mt-2.5 flex w-full max-w-[360px] items-center gap-2.5 rounded-xl border border-white/10 bg-[#18191C] px-3 py-1.5">
            <button
              type="button"
              onClick={() => setIsPlaying((p) => !p)}
              aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-500 text-black hover:bg-amber-400"
            >
              {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                handleSeek(state.trimStart);
              }}
              aria-label="Reset to trim start"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/5 text-zinc-300 hover:bg-white/10"
            >
              <Square className="h-3.5 w-3.5" />
            </button>

            <span className="w-10 font-mono text-[11px] text-zinc-300">
              {formatTime(currentTime)}
            </span>

            <input
              type="range"
              min={state.trimStart}
              max={state.trimEnd}
              step={0.1}
              value={currentTime}
              onChange={(e) => handleSeek(Number(e.target.value))}
              className="h-1.5 flex-1 cursor-pointer accent-amber-500"
            />

            <span className="w-10 text-right font-mono text-[11px] text-zinc-400">
              {formatTime(state.trimEnd)}
            </span>
          </div>
        </section>

        {/* RIGHT / BOTTOM INSPECTOR FORM */}
        <section className="w-full flex-1 md:w-[60%] lg:w-[55%]">
          {/* Mobile Horizontal Category Tabs */}
          <div className="sticky top-[calc(3.5rem+43vh)] z-10 flex gap-1.5 overflow-x-auto border-b border-white/10 bg-[#121316] px-3 py-2 md:hidden">
            {MOBILE_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition ${
                  activeTab === tab.id
                    ? 'bg-amber-500 text-black'
                    : 'bg-white/5 text-zinc-300'
                }`}
              >
                {tab.icon}
                {tab.label}
              </button>
            ))}
          </div>

          {/* Mobile Tabbed Content */}
          <div className="p-4 pb-16 md:hidden">
            {activeTab === 'template' && templateSection}
            {activeTab === 'background' && backgroundSection}
            {activeTab === 'details' && detailsSection}
            {activeTab === 'lyrics' && lyricsSection}
            {activeTab === 'export' && exportSection}
          </div>

          {/* Tablet / Desktop Scrollable Full Studio Inspector */}
          <div className="hidden space-y-6 p-5 lg:p-7 md:block">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">
              <Sliders className="h-3.5 w-3.5 text-amber-400" />
              Studio Inspector
            </div>
            {templateSection}
            <hr className="border-white/10" />
            {backgroundSection}
            <hr className="border-white/10" />
            {detailsSection}
            <hr className="border-white/10" />
            {lyricsSection}
            <hr className="border-white/10" />
            {exportSection}
          </div>
        </section>
      </main>
    </div>
  );
}

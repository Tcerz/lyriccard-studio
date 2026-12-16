export type TemplateId = 'now-playing' | 'share-card';

export interface LrcWord {
  time: number;
  text: string;
}

export interface LrcLine {
  time: number;
  endTime: number;
  text: string;
  words: LrcWord[];
}

export type ResolutionPreset = '1080p' | '720p';
export type FrameRateOption = 30 | 60;
export type GpuPreference = 'high-performance' | 'low-power' | 'auto' | 'software';

export interface StudioState {
  template: TemplateId;
  bgType: 'none' | 'image' | 'video';
  bgUrl: string | null;
  bgFileName: string | null;
  bgTintColor: string;
  bgTintOpacity: number;
  coverUrl: string;
  title: string;
  artist: string;
  cardColor: string;
  accentColor: string;
  badgeText: string;
  lrcRaw: string;
  audioUrl: string | null;
  audioFileName: string | null;
  audioDuration: number;
  trimStart: number;
  trimEnd: number;
  resolution: ResolutionPreset;
  fps: FrameRateOption;
  gpuPreference: GpuPreference;
}

export const DEFAULT_LRC = `[00:10.00] <00:10.00>Yeah
[00:12.40] <00:12.40>I <00:12.75>saw <00:13.10>you <00:13.50>dancing <00:14.15>in <00:14.45>a <00:14.70>crowded <00:15.40>room
[00:16.80] <00:16.80>You <00:17.15>look <00:17.50>so <00:17.90>happy <00:18.50>when <00:18.85>I'm <00:19.20>not <00:19.60>with <00:20.00>you
[00:21.40] <00:21.40>But <00:21.75>then <00:22.10>you <00:22.45>saw <00:22.85>me, <00:23.40>caught <00:23.85>you <00:24.20>by <00:24.60>surprise
[00:25.80] <00:25.80>A <00:26.10>single <00:26.65>teardrop <00:27.30>falling <00:27.85>from <00:28.20>your <00:28.60>eye
[00:30.10] <00:30.10>I <00:30.50>don't <00:30.95>know <00:31.40>why <00:31.90>I <00:32.35>run <00:32.90>away`;

export const INITIAL_STUDIO_STATE: StudioState = {
  template: 'now-playing',
  bgType: 'none',
  bgUrl: null,
  bgFileName: null,
  bgTintColor: '#121212',
  bgTintOpacity: 0.35,
  coverUrl: '/samples/save-your-tears.jpg',
  title: 'Save Your Tears',
  artist: 'The Weeknd',
  cardColor: '#C97B33',
  accentColor: '#1DB954',
  badgeText: 'SHARE',
  lrcRaw: DEFAULT_LRC,
  audioUrl: null,
  audioFileName: null,
  audioDuration: 215,
  trimStart: 10,
  trimEnd: 35,
  resolution: '1080p',
  fps: 30,
  gpuPreference: 'high-performance',
};

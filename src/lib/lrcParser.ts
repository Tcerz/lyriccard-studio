import { LrcLine, LrcWord } from '@/types/studio';

const LINE_TAG_RE = /\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g;
const WORD_TAG_RE = /<(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?>/g;
const META_TAG_RE = /^\[(ar|ti|al|by|offset|length|re|ve):.*\]$/i;

function toSeconds(minStr: string, secStr: string, fracStr?: string): number {
  const mins = parseInt(minStr, 10) || 0;
  const secs = parseInt(secStr, 10) || 0;
  let frac = 0;
  if (fracStr) {
    if (fracStr.length === 1) frac = parseInt(fracStr, 10) / 10;
    else if (fracStr.length === 2) frac = parseInt(fracStr, 10) / 100;
    else frac = parseInt(fracStr.slice(0, 3), 10) / 1000;
  }
  return mins * 60 + secs + frac;
}

/**
 * Parses standard LRC (`[mm:ss.xx]`) and Enhanced LRC (`<mm:ss.xx>`) lyrics.
 * Handles punctuation, apostrophes, and multi-timestamp lines cleanly.
 */
export function parseEnhancedLrc(raw: string): LrcLine[] {
  const lines = raw.split(/\r?\n/);
  const parsed: LrcLine[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || META_TAG_RE.test(trimmed)) continue;

    const lineMatches = [...trimmed.matchAll(LINE_TAG_RE)];
    if (lineMatches.length === 0) continue;

    const content = trimmed.replace(LINE_TAG_RE, '').trim();
    if (!content) continue;

    // Extract inline <mm:ss.xx> word timestamps if present
    const wordMatches = [...content.matchAll(WORD_TAG_RE)];
    const words: LrcWord[] = [];

    if (wordMatches.length > 0) {
      for (let i = 0; i < wordMatches.length; i++) {
        const m = wordMatches[i];
        const wTime = toSeconds(m[1], m[2], m[3]);
        const startIdx = (m.index ?? 0) + m[0].length;
        const endIdx =
          i + 1 < wordMatches.length
            ? (wordMatches[i + 1].index ?? content.length)
            : content.length;
        const wText = content.slice(startIdx, endIdx).trim();
        if (wText) {
          words.push({ time: wTime, text: wText });
        }
      }
    }

    const plainText = content.replace(WORD_TAG_RE, '').replace(/\s+/g, ' ').trim();

    for (const lm of lineMatches) {
      const lTime = toSeconds(lm[1], lm[2], lm[3]);
      parsed.push({
        time: lTime,
        endTime: lTime + 4.5,
        text: plainText,
        words,
      });
    }
  }

  parsed.sort((a, b) => a.time - b.time);

  for (let i = 0; i < parsed.length - 1; i++) {
    parsed[i].endTime = Math.max(parsed[i].time + 0.25, parsed[i + 1].time);
  }

  return parsed;
}

export function formatTime(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

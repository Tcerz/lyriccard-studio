import { formatTime } from '@/lib/lrcParser';
import { LrcLine, StudioState } from '@/types/studio';

export interface RenderSources {
  coverImage: HTMLImageElement | null;
  bgImage: HTMLImageElement | null;
  bgVideo: HTMLVideoElement | null;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    return {
      r: parseInt(clean[0] + clean[0], 16) || 0,
      g: parseInt(clean[1] + clean[1], 16) || 0,
      b: parseInt(clean[2] + clean[2], 16) || 0,
    };
  }
  const num = parseInt(clean.slice(0, 6), 16);
  if (Number.isNaN(num)) return { r: 201, g: 123, b: 51 };
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function isColorLight(hex: string): boolean {
  const { r, g, b } = hexToRgb(hex);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.62;
}

function easeOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - c, 3);
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawCoverFit(
  ctx: CanvasRenderingContext2D,
  source: HTMLImageElement | HTMLVideoElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number
) {
  const sw = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const sh = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  if (!sw || !sh) return;

  const srcRatio = sw / sh;
  const dstRatio = dw / dh;
  let sx = 0;
  let sy = 0;
  let sWidth = sw;
  let sHeight = sh;

  if (srcRatio > dstRatio) {
    sWidth = sh * dstRatio;
    sx = (sw - sWidth) / 2;
  } else {
    sHeight = sw / dstRatio;
    sy = (sh - sHeight) / 2;
  }
  ctx.drawImage(source, sx, sy, sWidth, sHeight, dx, dy, dw, dh);
}

function drawHeart(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  color: string
) {
  ctx.save();
  ctx.translate(cx - size / 2, cy - size / 2);
  const s = size / 24;
  ctx.scale(s, s);
  ctx.beginPath();
  ctx.moveTo(12, 21.35);
  ctx.bezierCurveTo(10.55, 20.03, 2, 12.28, 2, 8.5);
  ctx.bezierCurveTo(2, 5.42, 4.42, 3, 7.5, 3);
  ctx.bezierCurveTo(9.24, 3, 10.91, 3.81, 12, 5.09);
  ctx.bezierCurveTo(13.09, 3.81, 14.76, 3, 16.5, 3);
  ctx.bezierCurveTo(19.58, 3, 22, 5.42, 22, 8.5);
  ctx.bezierCurveTo(22, 12.28, 13.45, 20.03, 12, 21.35);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function drawSpotifyLogo(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  circleColor: string,
  waveColor: string
) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = circleColor;
  ctx.fill();

  ctx.strokeStyle = waveColor;
  ctx.lineCap = 'round';
  ctx.lineWidth = radius * 0.16;

  // 3 curved arcs
  const arcs = [
    { dy: -radius * 0.2, r: radius * 0.85, start: -2.2, end: -0.95 },
    { dy: radius * 0.08, r: radius * 0.72, start: -2.18, end: -0.98 },
    { dy: radius * 0.34, r: radius * 0.58, start: -2.15, end: -1.02 },
  ];
  for (const a of arcs) {
    ctx.beginPath();
    ctx.arc(cx, cy + a.dy + a.r * 0.65, a.r, a.start, a.end);
    ctx.stroke();
  }
  ctx.restore();
}

interface WrappedRow {
  words: { text: string; time: number; width: number }[];
  totalWidth: number;
}

function wrapLineWords(
  ctx: CanvasRenderingContext2D,
  line: LrcLine,
  maxWidth: number
): WrappedRow[] {
  const tokens =
    line.words.length > 0
      ? line.words
      : line.text.split(/\s+/).filter(Boolean).map((t) => ({ time: line.time, text: t }));

  const spaceW = ctx.measureText(' ').width;
  const rows: WrappedRow[] = [];
  let current: WrappedRow = { words: [], totalWidth: 0 };

  for (const tok of tokens) {
    const w = ctx.measureText(tok.text).width;
    const nextW = current.words.length === 0 ? w : current.totalWidth + spaceW + w;
    if (nextW > maxWidth && current.words.length > 0) {
      rows.push(current);
      current = { words: [{ text: tok.text, time: tok.time, width: w }], totalWidth: w };
    } else {
      current.words.push({ text: tok.text, time: tok.time, width: w });
      current.totalWidth = nextW;
    }
  }
  if (current.words.length > 0) rows.push(current);
  return rows;
}

function drawAnimatedLyrics(
  ctx: CanvasRenderingContext2D,
  lines: LrcLine[],
  currentTime: number,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  fontSize: number,
  lineHeight: number,
  paragraphGap: number,
  textColorRgb: { r: number; g: number; b: number },
  fontWeight: number
) {
  if (lines.length === 0) return;

  ctx.save();
  ctx.beginPath();
  ctx.rect(boxX, boxY, boxW, boxH);
  ctx.clip();

  ctx.font = `${fontWeight} ${fontSize}px Inter, -apple-system, BlinkMacSystemFont, sans-serif`;
  ctx.textBaseline = 'middle';

  // Find active line index
  let activeIdx = 0;
  for (let i = 0; i < lines.length; i++) {
    if (currentTime >= lines[i].time) activeIdx = i;
  }

  // Pre-wrap all lines and compute y positions
  const wrappedLines = lines.map((line) => wrapLineWords(ctx, line, boxW));
  const lineHeights = wrappedLines.map((rows) => Math.max(1, rows.length) * lineHeight);

  const lineOffsets: number[] = [];
  let accY = 0;
  for (let i = 0; i < wrappedLines.length; i++) {
    lineOffsets.push(accY);
    accY += lineHeights[i] + paragraphGap;
  }

  // Smooth spring/ease-out scroll towards active line
  const activeLine = lines[activeIdx];
  const prevOffset = activeIdx > 0 ? lineOffsets[activeIdx - 1] : 0;
  const targetOffset = lineOffsets[activeIdx];
  const transitionDuration = 0.42;
  const elapsed = Math.max(0, currentTime - activeLine.time);
  const t = easeOutCubic(Math.min(1, elapsed / transitionDuration));
  const currentOffset = prevOffset + (targetOffset - prevOffset) * t;

  // Keep active line comfortably near upper-middle of lyric viewport
  const anchorY = boxY + lineHeight * 0.75;
  const scrollY = anchorY - currentOffset;
  const spaceW = ctx.measureText(' ').width;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const rows = wrappedLines[i];
    const isPast = i < activeIdx;
    const isActive = i === activeIdx;

    // Fade past/future lines
    let lineAlpha = 0.72;
    if (isPast) lineAlpha = 0.42;
    else if (isActive) lineAlpha = 1.0;

    let rowY = scrollY + lineOffsets[i] + lineHeight / 2;

    for (const row of rows) {
      if (rowY < boxY - lineHeight || rowY > boxY + boxH + lineHeight) {
        rowY += lineHeight;
        continue;
      }

      let cursorX = boxX;
      for (let wIdx = 0; wIdx < row.words.length; wIdx++) {
        const w = row.words[wIdx];
        let wordAlpha = lineAlpha;
        let wordScale = 1.0;

        if (isActive) {
          if (line.words.length > 0) {
            if (currentTime >= w.time) {
              const popElapsed = currentTime - w.time;
              const popProgress = Math.min(1, popElapsed / 0.16);
              wordAlpha = 0.52 + 0.48 * easeOutCubic(popProgress);
              wordScale = popElapsed < 0.25 ? 1 + 0.04 * Math.sin((popElapsed / 0.25) * Math.PI) : 1.0;
            } else {
              wordAlpha = 0.5;
            }
          } else {
            // Line-level fallback: smooth highlight over active line
            const lineProgress = Math.min(1, (currentTime - line.time) / 0.25);
            wordAlpha = 0.65 + 0.35 * easeOutCubic(lineProgress);
          }
        }

        ctx.save();
        ctx.fillStyle = `rgba(${textColorRgb.r}, ${textColorRgb.g}, ${textColorRgb.b}, ${wordAlpha.toFixed(3)})`;
        if (wordScale !== 1.0) {
          const cx = cursorX + w.width / 2;
          const cy = rowY;
          ctx.translate(cx, cy);
          ctx.scale(wordScale, wordScale);
          ctx.fillText(w.text, -w.width / 2, 0);
        } else {
          ctx.fillText(w.text, cursorX, rowY);
        }
        ctx.restore();

        cursorX += w.width + spaceW;
      }
      rowY += lineHeight;
    }
  }

  ctx.restore();
}

export function renderFrameToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  state: StudioState,
  lines: LrcLine[],
  currentTime: number,
  sources: RenderSources,
  isPlaying = true
) {
  const s = width / 1080;
  ctx.save();
  ctx.clearRect(0, 0, width, height);

  // ==========================================
  // Z-INDEX 1: Background Video / Image / Default Gradient
  // ==========================================
  if (state.bgType === 'video' && sources.bgVideo && sources.bgVideo.readyState >= 2) {
    drawCoverFit(ctx, sources.bgVideo, 0, 0, width, height);
  } else if (state.bgType === 'image' && sources.bgImage && sources.bgImage.complete) {
    drawCoverFit(ctx, sources.bgImage, 0, 0, width, height);
  } else {
    if (state.template === 'now-playing') {
      const grad = ctx.createLinearGradient(0, 0, 0, height * 0.75);
      grad.addColorStop(0, '#323436');
      grad.addColorStop(0.55, '#18191B');
      grad.addColorStop(1, '#121212');
      ctx.fillStyle = grad;
    } else {
      ctx.fillStyle = '#121212';
    }
    ctx.fillRect(0, 0, width, height);
  }

  // ==========================================
  // Z-INDEX 2: Color Tint Overlay
  // ==========================================
  if (state.bgTintOpacity > 0) {
    const tint = hexToRgb(state.bgTintColor);
    ctx.fillStyle = `rgba(${tint.r}, ${tint.g}, ${tint.b}, ${state.bgTintOpacity})`;
    ctx.fillRect(0, 0, width, height);
  }

  // ==========================================
  // Z-INDEX 3: Template UI Layer
  // ==========================================
  if (state.template === 'now-playing') {
    // Album Cover (720x720 centered at x=180, y=100)
    const artX = 180 * s;
    const artY = 100 * s;
    const artSize = 720 * s;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.42)';
    ctx.shadowBlur = 44 * s;
    ctx.shadowOffsetY = 20 * s;
    roundRectPath(ctx, artX, artY, artSize, artSize, 22 * s);
    ctx.fillStyle = '#222222';
    ctx.fill();
    ctx.restore();

    ctx.save();
    roundRectPath(ctx, artX, artY, artSize, artSize, 22 * s);
    ctx.clip();
    if (sources.coverImage && sources.coverImage.complete) {
      drawCoverFit(ctx, sources.coverImage, artX, artY, artSize, artSize);
    }
    ctx.restore();

    // Title & Artist
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 ${48 * s}px Inter, -apple-system, sans-serif`;
    ctx.textBaseline = 'top';
    ctx.fillText(state.title || 'Untitled Track', 76 * s, 872 * s, 830 * s);

    ctx.fillStyle = '#B3B3B3';
    ctx.font = `400 ${34 * s}px Inter, -apple-system, sans-serif`;
    ctx.fillText(state.artist || 'Unknown Artist', 76 * s, 938 * s, 830 * s);

    // Heart Icon
    drawHeart(ctx, 972 * s, 916 * s, 54 * s, state.accentColor || '#1DB954');

    // Lyrics Card
    const cardX = 64 * s;
    const cardY = 1020 * s;
    const cardW = 952 * s;
    const cardH = 500 * s;
    ctx.save();
    roundRectPath(ctx, cardX, cardY, cardW, cardH, 28 * s);
    ctx.fillStyle = state.cardColor;
    ctx.fill();
    ctx.restore();

    const lightCard = isColorLight(state.cardColor);
    const cardInk = lightCard ? { r: 18, g: 18, b: 18 } : { r: 255, g: 255, b: 255 };
    const cardInkHex = lightCard ? '#121212' : '#FFFFFF';

    ctx.fillStyle = `rgba(${cardInk.r}, ${cardInk.g}, ${cardInk.b}, 0.78)`;
    ctx.font = `700 ${25 * s}px Inter, -apple-system, sans-serif`;
    ctx.textBaseline = 'top';
    ctx.fillText('LYRICS', cardX + 42 * s, cardY + 36 * s);

    drawAnimatedLyrics(
      ctx,
      lines,
      currentTime,
      cardX + 42 * s,
      cardY + 86 * s,
      cardW - 84 * s,
      305 * s,
      33 * s,
      46 * s,
      18 * s,
      cardInk,
      600
    );

    // Customizable bottom-right pill badge
    const badgeLabel = (state.badgeText || 'SHARE').toUpperCase();
    ctx.font = `700 ${22 * s}px Inter, -apple-system, sans-serif`;
    const badgeTextW = ctx.measureText(badgeLabel).width;
    const pillW = Math.max(185 * s, badgeTextW + 86 * s);
    const pillH = 58 * s;
    const pillX = cardX + cardW - pillW - 36 * s;
    const pillY = cardY + cardH - pillH - 28 * s;

    ctx.save();
    roundRectPath(ctx, pillX, pillY, pillW, pillH, pillH / 2);
    ctx.fillStyle = `rgba(${cardInk.r}, ${cardInk.g}, ${cardInk.b}, 0.08)`;
    ctx.fill();
    ctx.lineWidth = 2.2 * s;
    ctx.strokeStyle = `rgba(${cardInk.r}, ${cardInk.g}, ${cardInk.b}, 0.55)`;
    ctx.stroke();

    // Small share icon
    const ix = pillX + 32 * s;
    const iy = pillY + pillH / 2;
    ctx.strokeStyle = cardInkHex;
    ctx.fillStyle = cardInkHex;
    ctx.lineWidth = 2.4 * s;
    ctx.beginPath();
    ctx.moveTo(ix, iy);
    ctx.lineTo(ix + 13 * s, iy - 8 * s);
    ctx.moveTo(ix, iy);
    ctx.lineTo(ix + 13 * s, iy + 8 * s);
    ctx.stroke();
    for (const [dx, dy] of [
      [0, 0],
      [13 * s, -8 * s],
      [13 * s, 8 * s],
    ]) {
      ctx.beginPath();
      ctx.arc(ix + dx, iy + dy, 3.2 * s, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = cardInkHex;
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeLabel, ix + 26 * s, iy + 1 * s);
    ctx.restore();

    // Progress Bar
    const totalDur = Math.max(1, state.audioDuration || 215);
    const progress = Math.max(0, Math.min(1, currentTime / totalDur));
    const barX = 64 * s;
    const barY = 1568 * s;
    const barW = 952 * s;
    const barH = 8 * s;

    roundRectPath(ctx, barX, barY, barW, barH, 4 * s);
    ctx.fillStyle = '#535353';
    ctx.fill();

    roundRectPath(ctx, barX, barY, Math.max(12 * s, barW * progress), barH, 4 * s);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(barX + barW * progress, barY + barH / 2, 12 * s, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();

    // Timestamps
    ctx.fillStyle = '#B3B3B3';
    ctx.font = `400 ${26 * s}px Inter, -apple-system, sans-serif`;
    ctx.textBaseline = 'top';
    ctx.fillText(formatTime(currentTime), barX, 1594 * s);
    const remStr = `-${formatTime(Math.max(0, totalDur - currentTime))}`;
    const remW = ctx.measureText(remStr).width;
    ctx.fillText(remStr, barX + barW - remW, 1594 * s);

    // Playback Icons
    const cy = 1718 * s;
    // Shuffle
    ctx.strokeStyle = '#B3B3B3';
    ctx.lineWidth = 4 * s;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(86 * s, cy + 12 * s);
    ctx.lineTo(126 * s, cy - 12 * s);
    ctx.moveTo(86 * s, cy - 12 * s);
    ctx.lineTo(100 * s, cy - 4 * s);
    ctx.moveTo(112 * s, cy + 4 * s);
    ctx.lineTo(126 * s, cy + 12 * s);
    ctx.stroke();

    // Previous
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(267 * s, cy - 20 * s, 7 * s, 40 * s);
    ctx.beginPath();
    ctx.moveTo(306 * s, cy - 20 * s);
    ctx.lineTo(275 * s, cy);
    ctx.lineTo(306 * s, cy + 20 * s);
    ctx.closePath();
    ctx.fill();

    // Center Play / Pause Circle
    ctx.beginPath();
    ctx.arc(540 * s, cy, 68 * s, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();

    ctx.fillStyle = '#121212';
    if (isPlaying) {
      roundRectPath(ctx, 519 * s, cy - 24 * s, 13 * s, 48 * s, 3 * s);
      ctx.fill();
      roundRectPath(ctx, 548 * s, cy - 24 * s, 13 * s, 48 * s, 3 * s);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(525 * s, cy - 24 * s);
      ctx.lineTo(568 * s, cy);
      ctx.lineTo(525 * s, cy + 24 * s);
      ctx.closePath();
      ctx.fill();
    }

    // Next
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(806 * s, cy - 20 * s, 7 * s, 40 * s);
    ctx.beginPath();
    ctx.moveTo(774 * s, cy - 20 * s);
    ctx.lineTo(805 * s, cy);
    ctx.lineTo(774 * s, cy + 20 * s);
    ctx.closePath();
    ctx.fill();

    // Repeat
    ctx.strokeStyle = '#B3B3B3';
    ctx.lineWidth = 4 * s;
    roundRectPath(ctx, 954 * s, cy - 12 * s, 40 * s, 24 * s, 10 * s);
    ctx.stroke();

    // Bottom Devices & Queue
    ctx.strokeStyle = '#B3B3B3';
    ctx.lineWidth = 3.2 * s;
    roundRectPath(ctx, 98 * s, 1832 * s, 22 * s, 32 * s, 4 * s);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(954 * s, 1836 * s);
    ctx.lineTo(994 * s, 1836 * s);
    ctx.moveTo(954 * s, 1848 * s);
    ctx.lineTo(994 * s, 1848 * s);
    ctx.moveTo(954 * s, 1860 * s);
    ctx.lineTo(980 * s, 1860 * s);
    ctx.stroke();
  } else {
    // ==========================================
    // TEMPLATE 2: SHARE LYRICS CARD
    // ==========================================
    const cardX = 110 * s;
    const cardY = 340 * s;
    const cardW = 860 * s;
    const cardH = 1200 * s;

    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.48)';
    ctx.shadowBlur = 54 * s;
    ctx.shadowOffsetY = 24 * s;
    roundRectPath(ctx, cardX, cardY, cardW, cardH, 32 * s);
    ctx.fillStyle = state.cardColor;
    ctx.fill();
    ctx.restore();

    // Warm amber #C97B33 has lum ~0.55; dark ink (#121212) matches the Spotify Share Card!
    const useDarkInk = isColorLight(state.cardColor) || state.cardColor.toLowerCase() === '#c97b33';
    const ink = useDarkInk ? { r: 18, g: 18, b: 18 } : { r: 255, g: 255, b: 255 };
    const inkHex = useDarkInk ? '#121212' : '#FFFFFF';
    const subInkHex = useDarkInk ? 'rgba(18,18,18,0.78)' : 'rgba(255,255,255,0.78)';

    // Card Header: Thumbnail + Title + Artist
    const thumbX = cardX + 56 * s;
    const thumbY = cardY + 56 * s;
    const thumbSize = 112 * s;
    ctx.save();
    roundRectPath(ctx, thumbX, thumbY, thumbSize, thumbSize, 12 * s);
    ctx.clip();
    if (sources.coverImage && sources.coverImage.complete) {
      drawCoverFit(ctx, sources.coverImage, thumbX, thumbY, thumbSize, thumbSize);
    } else {
      ctx.fillStyle = '#222222';
      ctx.fillRect(thumbX, thumbY, thumbSize, thumbSize);
    }
    ctx.restore();

    ctx.fillStyle = inkHex;
    ctx.font = `700 ${38 * s}px Inter, -apple-system, sans-serif`;
    ctx.textBaseline = 'top';
    ctx.fillText(state.title || 'Untitled Track', thumbX + 138 * s, thumbY + 10 * s, cardW - 250 * s);

    ctx.fillStyle = subInkHex;
    ctx.font = `400 ${30 * s}px Inter, -apple-system, sans-serif`;
    ctx.fillText(state.artist || 'Unknown Artist', thumbX + 138 * s, thumbY + 60 * s, cardW - 250 * s);

    // Card Body: Animated Lyrics
    drawAnimatedLyrics(
      ctx,
      lines,
      currentTime,
      cardX + 56 * s,
      cardY + 220 * s,
      cardW - 112 * s,
      820 * s,
      42 * s,
      56 * s,
      28 * s,
      ink,
      700
    );

    // Card Footer: Attribution Logo + Text
    const footY = cardY + cardH - 76 * s;
    drawSpotifyLogo(ctx, cardX + 80 * s, footY, 24 * s, inkHex, state.cardColor);
    ctx.fillStyle = inkHex;
    ctx.font = `700 ${34 * s}px Inter, -apple-system, sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.fillText(
      state.badgeText && state.badgeText !== 'SHARE' ? state.badgeText : 'Spotify',
      cardX + 120 * s,
      footY + 2 * s,
      cardW - 176 * s
    );
  }

  ctx.restore();
}

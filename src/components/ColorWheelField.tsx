'use client';

import React, { useMemo } from 'react';
import { Wheel, ShadeSlider, hexToHsva, hsvaToHex } from '@uiw/react-color';

interface ColorWheelFieldProps {
  label: string;
  color: string;
  onChange: (hex: string) => void;
  opacity?: number;
  onOpacityChange?: (opacity: number) => void;
  presets?: string[];
}

export function ColorWheelField({
  label,
  color,
  onChange,
  opacity,
  onOpacityChange,
  presets = ['#C97B33', '#1DB954', '#E1306C', '#1DA1F2', '#7C3AED', '#18181B'],
}: ColorWheelFieldProps) {
  const hsva = useMemo(() => {
    try {
      return hexToHsva(color || '#C97B33');
    } catch {
      return hexToHsva('#C97B33');
    }
  }, [color]);

  return (
    <div className="rounded-xl border border-white/10 bg-[#18191C] p-3.5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-zinc-300">
          {label}
        </span>
        <div className="flex items-center gap-2">
          <span
            className="h-5 w-5 rounded-full border border-white/20"
            style={{ backgroundColor: color }}
          />
          <input
            type="text"
            value={color.toUpperCase()}
            onChange={(e) => {
              const val = e.target.value;
              if (/^#[0-9A-Fa-f]{0,6}$/.test(val)) onChange(val);
            }}
            aria-label={`${label} hex`}
            className="w-20 rounded-md border border-white/10 bg-black/40 px-2 py-1 text-center font-mono text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
          />
        </div>
      </div>

      <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
        <div className="touch-none select-none" style={{ touchAction: 'none' }}>
          <Wheel
            color={hsva}
            width={148}
            height={148}
            onChange={(c) => onChange(hsvaToHex({ ...hsva, ...c.hsva }))}
          />
        </div>

        <div className="flex w-full flex-1 flex-col gap-3">
          <div>
            <div className="mb-1.5 text-[11px] font-medium text-zinc-400">Brightness</div>
            <div className="touch-none select-none" style={{ touchAction: 'none' }}>
              <ShadeSlider
                hsva={hsva}
                onChange={(newShade) => onChange(hsvaToHex({ ...hsva, ...newShade }))}
              />
            </div>
          </div>

          {typeof opacity === 'number' && onOpacityChange && (
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-zinc-400">
                <span>Overlay Opacity</span>
                <span className="font-mono text-zinc-200">{Math.round(opacity * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(opacity * 100)}
                onChange={(e) => onOpacityChange(Number(e.target.value) / 100)}
                className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-700 accent-amber-500"
              />
            </div>
          )}

          <div className="flex flex-wrap gap-1.5 pt-1">
            {presets.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => onChange(p)}
                title={p}
                className={`h-7 w-7 rounded-full border transition-transform active:scale-95 ${
                  color.toLowerCase() === p.toLowerCase()
                    ? 'scale-110 border-white ring-2 ring-amber-400/60'
                    : 'border-white/20'
                }`}
                style={{ backgroundColor: p }}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

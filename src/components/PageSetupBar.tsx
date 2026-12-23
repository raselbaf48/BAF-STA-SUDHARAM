import React from 'react';
import { Sliders, RectangleHorizontal, RectangleVertical } from 'lucide-react';
import { PAPER_SIZE_OPTIONS, PageSetupConfig, PaperSize, PageOrientationType, PageMarginType } from '../utils/pageSetup';
import { CustomSelect } from './CustomPickers';

interface PageSetupBarProps {
  value: PageSetupConfig;
  onChange: (next: PageSetupConfig) => void;
  defaultLabel?: string;
  lockOrientation?: PageOrientationType;
  bare?: boolean;
  showMargin?: boolean;
  fontSize?: number;
  onFontSizeChange?: (size: number) => void;
}

export const PageSetupBar: React.FC<PageSetupBarProps> = ({ value, onChange, defaultLabel, lockOrientation, bare, showMargin, fontSize, onFontSizeChange }) => {
  const handlePaperChange = (paperSize: PaperSize) => {
    onChange({ ...value, paperSize });
  };

  const handleOrientationChange = (orientation: PageOrientationType) => {
    if (lockOrientation && orientation !== lockOrientation) return;
    onChange({ ...value, orientation });
  };

  const effectiveOrientation = lockOrientation || value.orientation;
  const activePaperLabel =
    PAPER_SIZE_OPTIONS.find((p) => p.value === value.paperSize)?.label || 'A4';

  return (
    <div className={`flex flex-wrap items-center justify-between gap-2 print:hidden ${bare ? '' : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl px-4 py-2.5 shadow-xs'}`}>
      <div className="flex items-center space-x-2">
        <Sliders className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
        <span className="text-xs font-black text-slate-900 dark:text-white tracking-wide">
          Page Setup
        </span>
        {defaultLabel && (
          <span className="hidden sm:inline text-[11px] font-medium text-slate-400 dark:text-slate-500">
            ({defaultLabel})
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {/* Paper Size Selector */}
        <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-bold space-x-0.5">
          <span className="px-1.5 text-[11px] font-bold text-slate-500 dark:text-slate-400">Size:</span>
          {PAPER_SIZE_OPTIONS.map((opt) => {
            const active = value.paperSize === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => handlePaperChange(opt.value)}
                className={`px-2 py-0.5 rounded-md transition-all cursor-pointer ${
                  active
                    ? 'bg-emerald-600 text-white shadow-xs font-black'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {/* Orientation Toggle (Portrait / Landscape) */}
        <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-bold space-x-0.5">
          <button
            type="button"
            disabled={Boolean(lockOrientation && lockOrientation !== 'portrait')}
            title={lockOrientation === 'landscape' ? 'Single-day format is fixed to Landscape (1 Page)' : undefined}
            onClick={() => handleOrientationChange('portrait')}
            className={`flex items-center space-x-1 px-2 py-0.5 rounded-md transition-all ${
              lockOrientation && lockOrientation !== 'portrait'
                ? 'opacity-40 cursor-not-allowed text-slate-400'
                : effectiveOrientation === 'portrait'
                ? 'bg-emerald-600 text-white shadow-xs font-black cursor-pointer'
                : 'text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 cursor-pointer'
            }`}
          >
            <RectangleVertical className="w-3.5 h-3.5 shrink-0" />
            <span>Portrait</span>
          </button>
          <button
            type="button"
            disabled={Boolean(lockOrientation && lockOrientation !== 'landscape')}
            onClick={() => handleOrientationChange('landscape')}
            className={`flex items-center space-x-1 px-2 py-0.5 rounded-md transition-all ${
              lockOrientation && lockOrientation !== 'landscape'
                ? 'opacity-40 cursor-not-allowed text-slate-400'
                : effectiveOrientation === 'landscape'
                ? 'bg-emerald-600 text-white shadow-xs font-black cursor-pointer'
                : 'text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700 cursor-pointer'
            }`}
          >
            <RectangleHorizontal className="w-3.5 h-3.5 shrink-0" />
            <span>Landscape</span>
          </button>
        </div>

        {showMargin && (
          <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-bold space-x-0.5">
            <span className="px-1.5 text-[11px] font-bold text-slate-500 dark:text-slate-400">Margin:</span>
            {(['narrow', 'normal'] as PageMarginType[]).map((m) => (
              <button key={m} type="button" onClick={() => onChange({ ...value, margin: m })}
                className={`px-2 py-0.5 rounded-md capitalize cursor-pointer ${(value.margin || 'narrow') === m ? 'bg-emerald-600 text-white shadow-xs font-black' : 'text-slate-700 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-700'}`}>
                {m}
              </button>
            ))}
          </div>
        )}
        {fontSize !== undefined && onFontSizeChange && (
          <label className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-bold">
            <span className="px-1.5 text-slate-500 dark:text-slate-400">Font: Arial</span>
            <CustomSelect value={fontSize} onChange={(e) => onFontSizeChange(Number(e.target.value))}
              className="rounded-md bg-white dark:bg-slate-700 px-1.5 py-0.5 font-black cursor-pointer" aria-label="Print font size">
              {[10, 11, 12, 13, 14].map((n) => <option key={n} value={n}>{n}</option>)}
            </CustomSelect>
          </label>
        )}
      </div>
    </div>
  );
};

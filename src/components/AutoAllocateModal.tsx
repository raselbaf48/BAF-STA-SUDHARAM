import React, { useState } from 'react';
import { X, Sparkles, Calendar, Package, ArrowRight } from 'lucide-react';
import { AllocationMode } from '../utils/dutyDistribution';

interface AutoAllocateModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectMode: (mode: AllocationMode) => void;
  ratioPeriodMode?: 'MONTHLY' | 'WEEKLY';
  weeklyRangeLabel?: string;
  dutyTitle?: string;
  selectedMode?: AllocationMode;
  onReset?: () => void;
}

export const AutoAllocateModal: React.FC<AutoAllocateModalProps> = ({
  isOpen,
  onClose,
  onSelectMode,
  ratioPeriodMode = 'MONTHLY',
  weeklyRangeLabel,
  dutyTitle,
  selectedMode,
  onReset,
}) => {
  const [confirmingMode, setConfirmingMode] = useState<AllocationMode | null>(null);

  if (!isOpen) return null;

  const handleClose = () => {
    setConfirmingMode(null);
    onClose();
  };

  const handleConfirm = () => {
    if (confirmingMode) {
      onSelectMode(confirmingMode);
      setConfirmingMode(null);
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-fadeIn">
        <div 
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl max-w-lg w-full overflow-hidden transform transition-all animate-scaleUp"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-gradient-to-r from-slate-50 to-indigo-50/40 dark:from-slate-800 dark:to-indigo-950/30">
            <div className="flex items-center space-x-2.5">
              <div className="p-2 bg-indigo-600 text-white rounded-xl shadow-xs">
                <Sparkles className="w-5 h-5 text-amber-300" />
              </div>
              <div>
                <h3 className="text-base font-black text-slate-900 dark:text-white">
                  {dutyTitle ? dutyTitle : 'Auto Allocate Daily Duties'}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {dutyTitle ? 'শুধু এই ডিউটি Auto Allocate করুন' : 'Select Allocation Method'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-700/60 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Body / Options: Single / Double / Triple side by side */}
          <div className="p-6">
            <div className="grid grid-cols-3 gap-2.5">
              {([
                { mode: 'SINGLE' as AllocationMode, label: 'Single', hint: 'Gap diye 1 din', Icon: Calendar },
                { mode: 'PACKAGE2' as AllocationMode, label: 'Double', hint: 'Tana 2 din', Icon: Package },
                { mode: 'PACKAGE3' as AllocationMode, label: 'Triple', hint: 'Tana 3 din', Icon: Package },
              ]).map(({ mode, label, hint, Icon }) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setConfirmingMode(mode)}
                  className={`flex flex-col items-center gap-1.5 p-3.5 rounded-xl border-2 transition-all cursor-pointer ${selectedMode === mode ? 'border-indigo-500 bg-indigo-600 text-white shadow-md' : 'border-slate-200 dark:border-slate-700 hover:border-indigo-500 hover:bg-indigo-50/50 dark:hover:bg-indigo-950/30 text-slate-900 dark:text-white'}`}
                >
                  <Icon className={`w-6 h-6 ${selectedMode === mode ? 'text-amber-300' : 'text-indigo-500'}`} />
                  <span className="font-black text-sm">{label}</span>
                  <span className={`text-[10px] font-semibold text-center ${selectedMode === mode ? 'text-indigo-100' : 'text-slate-500 dark:text-slate-400'}`}>{hint}</span>
                  {selectedMode === mode && <span className="text-[10px] font-black uppercase tracking-wide">Selected</span>}
                </button>
              ))}
            </div>
          </div>

          {/* Footer */}
          <div className="px-6 py-3.5 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between">
            {onReset ? (
              <button
                type="button"
                onClick={() => { setConfirmingMode(null); onReset(); }}
                className="px-4 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold transition-colors cursor-pointer text-xs"
              >
                Reset এই ডিউটি
              </button>
            ) : <span />}
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 hover:bg-slate-200 dark:hover:bg-slate-700 font-bold transition-colors cursor-pointer text-xs"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>

      {/* Confirmation Popup Modal */}
      {confirmingMode && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs animate-fadeIn">
          <div 
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl max-w-md w-full overflow-hidden transform transition-all animate-scaleUp"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-gradient-to-r from-amber-50 to-indigo-50/40 dark:from-slate-800 dark:to-indigo-950/30">
              <div className="flex items-center space-x-2.5">
                <div className="p-2 bg-indigo-600 text-white rounded-xl shadow-xs">
                  <Sparkles className="w-5 h-5 text-amber-300" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900 dark:text-white">
                    Confirm Auto Allocation
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    বরাদ্দ নিশ্চিতকরণ
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setConfirmingMode(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-700/60 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Content */}
            <div className="p-6 space-y-4">
              <div className="flex items-center space-x-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                <div className={`p-2.5 rounded-xl ${confirmingMode === 'SINGLE' ? 'bg-emerald-100 text-emerald-600 dark:bg-emerald-900/60 dark:text-emerald-300' : 'bg-purple-100 text-purple-600 dark:bg-purple-900/60 dark:text-purple-300'}`}>
                  {confirmingMode === 'SINGLE' ? <Calendar className="w-5 h-5" /> : <Package className="w-5 h-5" />}
                </div>
                <div>
                  <div className="text-sm font-black text-slate-900 dark:text-white">
                    {confirmingMode === 'SINGLE' ? '01 x Single Duty (Gap System)' : confirmingMode === 'PACKAGE2' ? '02 x Package (টানা ২ দিন)' : '03 x Package (টানা ৩ দিন)'}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {confirmingMode === 'SINGLE' ? 'গ্যাপ দিয়ে দিয়ে আলাদা দিনে বণ্টন' : confirmingMode === 'PACKAGE2' ? 'টানা ২ দিনের Package-এ বণ্টন' : 'টানা ৩ দিনের Package-এ বণ্টন'}
                  </div>
                </div>
              </div>

              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                Are you sure you want to run auto allocation with this method?
              </p>
              <div className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed bg-amber-50 dark:bg-amber-950/30 p-3 rounded-xl border border-amber-200 dark:border-amber-800/60">
                {dutyTitle
                  ? `এটি নিশ্চিত করলে শুধু ${dutyTitle} ডিউটিটাই নির্বাচিত পদ্ধতিতে Auto Allocate হবে, বাকি ডিউটি অপরিবর্তিত থাকবে।`
                  : ratioPeriodMode === 'WEEKLY'
                  ? `এটি নিশ্চিত করলে নির্বাচিত সপ্তাহ (${weeklyRangeLabel || '৭ দিন'}) জুড়ে সকল ফ্লাইটের দৈনিক ডিউটি রেশিও অনুযায়ী স্বয়ংক্রিয়ভাবে বণ্টন করা হবে।`
                  : 'এটি নিশ্চিত করলে নির্বাচিত মাস জুড়ে সকল ফ্লাইটের দৈনিক ডিউটি রেশিও অনুযায়ী স্বয়ংক্রিয়ভাবে পুনর্নির্ধারণ করা হবে।'}
              </div>
            </div>

            {/* Actions */}
            <div className="px-6 py-3.5 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmingMode(null)}
                className="px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                className="px-4 py-2 text-xs font-bold text-white bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 rounded-xl shadow-md transition-all flex items-center space-x-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                <span>Confirm & Allocate</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

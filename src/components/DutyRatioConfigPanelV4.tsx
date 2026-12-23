import { DUTY_TYPE_MAP } from '../data/dutyTypes';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, Settings, Info, Users, ChevronDown, ChevronUp, ChevronLeft, ChevronRight, Calendar, X, Save, Power, PowerOff, Trash, Filter, Plus, Minus, Printer, Edit2, Shield, Cloud, RefreshCw, CheckCircle2, Copy, Check, UploadCloud, RotateCcw } from 'lucide-react';
import { localDb } from '../services/localDatabase';
import { Airman, Rank, FlightName, DutyCategoryCode } from '../types';
import { addCustomDuty, CustomDutyConfig, removeCustomDuty, getCustomDuties, saveCustomDuties } from '../utils/customDuties';
import { getSavedCustomDisposals, saveCustomDisposal, removeSavedCustomDisposal } from '../utils/customDisposalStore';
import { calculateBalancedAutoTargets, calculateExactDutyRatios, roundDutyByRule, isFixedEqualDuty, getTableDayReqForIndex, DEFAULT_MANPOWER } from '../utils/dutyDistribution';
import { pushDutyListToCloud, pullDutyListFromCloud, DutySyncResult } from '../utils/dutyCloudSync';
import { getAirmanJoinDateISO, getAirmanLeftDateISO, normalizeDateToISO, formatShortDate } from '../utils/csvExport';
import { sortAirmenBySeniority } from '../utils/seniority';
import { getActiveOfficeIdentity, doesOfficeHaveFlights } from '../firebase';
import { matchAirmanId } from '../utils/airmanDisposalHelper';
import { getAvailableTrades } from '../utils/tradeList';

const STANDARD_DISPOSALS = [
  '-',
  'Orderly Room',
  'UWO',
  'TDY (Air HQ)',
  'TDY (HSIA)',
  'Att (SAIA)',
  'Bake & Bite',
  'Canteen',
];

const DEFAULT_TOTAL_DUTY = {
  syDuty: 88,
  btfDuty: 22,
  ntfDuty: 40,
  idacMorning: 31,
  idacAfternoon: 31,
  idacNight: 62,
  reception: 31,
  airfieldDuty: 93,
};

import { DutyRatioTable, AllotmentType, getDefaultDutyShortName, saveDutyMatrix } from '../data/officialDutyRatioMatrix';
import { formatRank, formatAirmanName } from '../utils/rankFormatter';
import { CustomSelect } from './CustomPickers';
// Helper function to auto-distribute duty data based on manpower
const autoDistributeTableData = (table: DutyRatioTable, currentManpower: any) => {
    const includesSgt = table.eligibleRanks ? table.eligibleRanks.includes('Sgt') : table.id !== 'security_duty';
    const isCplOnly = !includesSgt;
    const dutyTotal = table.totalRequiredMonth || 0;
    
    const flights = ['Mechanics', 'Avionics', 'GCS', 'Admin'];
    const flightPools: Record<string, number> = {};
    let actualPoolSize = 0;
    
    flights.forEach(fl => {
        let fltCpl = 0, fltSgt = 0;
        if (fl === 'Mechanics') { fltCpl = currentManpower.mechCpl; fltSgt = currentManpower.mechSgt; }
        if (fl === 'Avionics') { fltCpl = currentManpower.aviCpl; fltSgt = currentManpower.aviSgt; }
        if (fl === 'GCS') { fltCpl = currentManpower.gcsCpl; fltSgt = currentManpower.gcsSgt; }
        if (fl === 'Admin') { fltCpl = currentManpower.adminCpl; fltSgt = currentManpower.adminSgt; }
        
        let fltPool = isCplOnly ? fltCpl : (fltCpl + fltSgt);
        if (table.eligibleFlights && !table.eligibleFlights.includes(fl as any)) {
            fltPool = 0;
        }
        flightPools[fl] = fltPool;
        actualPoolSize += fltPool;
    });
    
    const flightQuotas: Record<string, number> = { Mechanics: 0, Avionics: 0, GCS: 0, Admin: 0 };
    
    if (dutyTotal > 0 && actualPoolSize > 0) {
        const exactVals = flights.map(fl => {
            const exact = (flightPools[fl] / actualPoolSize) * dutyTotal;
            return { flight: fl, exact: exact, floor: Math.floor(exact), remainder: exact - Math.floor(exact) };
        });
        
        let allocated = 0;
        exactVals.forEach(item => { flightQuotas[item.flight] = item.floor; allocated += item.floor; });
        let remaining = dutyTotal - allocated;
        
        const sortedForDistribution = [...exactVals]
            .filter(item => flightPools[item.flight] > 0)
            .sort((a, b) => b.remainder - a.remainder);
            
        for (let i = 0; i < remaining && i < sortedForDistribution.length; i++) {
            flightQuotas[sortedForDistribution[i].flight] += 1;
        }
    }
    
    if (!table.data) table.data = { Mechanics: [], Avionics: [], GCS: [], Admin: [] } as any;
    
    // Determine daily slots. If dailyRequirements is present and its sum matches dutyTotal, use it.
    // Otherwise, generate a default dailyRequirements that perfectly spreads dutyTotal.
    let dailyReqs = table.dailyRequirements || new Array(31).fill(0);
    const reqSum = dailyReqs.reduce((a, b) => a + b, 0);
    
    if (reqSum !== dutyTotal || reqSum === 0) {
        dailyReqs = new Array(31).fill(0);
        if (dutyTotal > 0) {
            const step = 31 / dutyTotal;
            let current = 0;
            for (let i = 0; i < dutyTotal; i++) {
                let idx = Math.floor(current);
                if (idx > 30) idx = 30;
                dailyReqs[idx]++;
                current += step;
            }
        }
        table.dailyRequirements = dailyReqs; // Update it so UI shows perfectly
    }
    
    // Create an array of available slots based on dailyReqs
    const availableSlots: number[] = [];
    dailyReqs.forEach((count, dayIdx) => {
        for (let i = 0; i < count; i++) {
            availableSlots.push(dayIdx);
        }
    });
    
    // Sort flights by quota descending to assign the biggest quotas first
    const sortedFlights = flights.map(f => ({ name: f, quota: flightQuotas[f] || 0 })).sort((a, b) => b.quota - a.quota);
    
    const assignedData: Record<string, number[]> = {
        Mechanics: new Array(31).fill(0),
        Avionics: new Array(31).fill(0),
        GCS: new Array(31).fill(0),
        Admin: new Array(31).fill(0)
    };
    
    // Distribute quotas evenly across the available slots
    let slotIdx = 0;
    sortedFlights.forEach(fl => {
        const step = availableSlots.length / fl.quota;
        let current = 0;
        for (let i = 0; i < fl.quota; i++) {
            // Assign to the slot
            const actualSlot = availableSlots[Math.floor(slotIdx + current) % availableSlots.length];
            assignedData[fl.name][actualSlot]++;
            current += step;
        }
        slotIdx += (step / 2); // Offset to avoid overlapping same days too much
    });
    
    table.data = assignedData as any;
    
    return table;
};

export interface DutyRatioConfigPanelProps {
  matrix?: DutyRatioTable[];
  onMatrixChange?: (newMatrix: DutyRatioTable[]) => void;
  activeTab?: 'DUTY_DISTRIBUTION' | 'MANPOWER' | 'DUTY_LIST';
  targetDate?: string;
  onOpenManpowerExport?: () => void;
  disposalsProp?: Record<string, string>;
  onDisposalsChange?: (newDisposals: Record<string, string>) => void;
  onManpowerChange?: (mp: any) => void;
  ratioPeriodMode?: 'MONTHLY' | 'WEEKLY';
  weeklyStartDate?: string;
  weeklyEndDate?: string;
  activeColumns?: Array<{
    key: string;
    dayNum: number;
    dayIdx: number;
    dateStr?: string;
    dateLabel?: string;
    dayShort?: string;
    dayName?: string;
    isOffDay?: boolean;
  }>;
}

export const DutyRatioConfigPanel: React.FC<DutyRatioConfigPanelProps> = ({ activeTab, matrix, onMatrixChange, targetDate, onOpenManpowerExport, disposalsProp, onDisposalsChange, onManpowerChange, ratioPeriodMode = 'MONTHLY', weeklyStartDate, weeklyEndDate, activeColumns }) => {
  const [totalDuty, setTotalDuty] = useState(() => {
    const savedDuty = localStorage.getItem('baf_duty_distribution_total_duty');
    return savedDuty ? JSON.parse(savedDuty) : DEFAULT_TOTAL_DUTY;
  });
  
  const [manpower, setManpower] = useState(() => {
    const savedManpower = localStorage.getItem('baf_duty_distribution_manpower');
    return savedManpower ? JSON.parse(savedManpower) : DEFAULT_MANPOWER;
  });

  const [customFltDist, setCustomFltDist] = useState<Record<string, Record<string, number | undefined>>>(() => {
    const saved = localStorage.getItem('baf_duty_distribution_custom_flt');
    return saved ? JSON.parse(saved) : {};
  });

  const [showExactRatio, setShowExactRatio] = useState(false);
  const [showResetConfirmModal, setShowResetConfirmModal] = useState(false);
  const [recentlyResetDutyId, setRecentlyResetDutyId] = useState<string | null>(null);
  const [dailyReqInputMode, setDailyReqInputMode] = useState<'tap' | 'stepper'>(() => {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem('baf_daily_req_input_mode');
      if (saved === 'stepper' || saved === 'tap') return saved;
    }
    return 'tap';
  });

  const handleDailyReqInputModeChange = (mode: 'tap' | 'stepper') => {
    setDailyReqInputMode(mode);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('baf_daily_req_input_mode', mode);
    }
  };

  const isWeeklyMode = ratioPeriodMode === 'WEEKLY';

  const periodDayIndices = useMemo(() => {
    if (!isWeeklyMode) return undefined;
    if (activeColumns && activeColumns.length > 0) {
      return activeColumns.map(c => c.dayIdx);
    }
    return [0, 1, 2, 3, 4, 5, 6];
  }, [isWeeklyMode, activeColumns]);

  const weekRangeKey = useMemo(() => {
    if (!isWeeklyMode) return '';
    return `${weeklyStartDate || targetDate || 'default'}_${weeklyEndDate || weeklyStartDate || targetDate || 'default'}`;
  }, [isWeeklyMode, weeklyStartDate, weeklyEndDate, targetDate]);

  const periodDateLabel = useMemo(() => {
    if (!isWeeklyMode) return 'Monthly (31 Days)';
    if (activeColumns && activeColumns.length > 0) {
      const first = activeColumns[0];
      const last = activeColumns[activeColumns.length - 1];
      return `Weekly: ${first.dateLabel || formatShortDate(weeklyStartDate)} – ${last.dateLabel || formatShortDate(weeklyEndDate)} (${activeColumns.length} Days)`;
    }
    return `Weekly: ${formatShortDate(weeklyStartDate)} – ${formatShortDate(weeklyEndDate)}`;
  }, [isWeeklyMode, activeColumns, weeklyStartDate, weeklyEndDate]);

  const getPeriodTableTotal = (t: DutyRatioTable): number => {
    if (t.isDisabled) return 0;
    if (isWeeklyMode && periodDayIndices) {
      return periodDayIndices.reduce((sum, dIdx) => sum + getTableDayReqForIndex(t, dIdx), 0);
    }
    return (t.dailyRequirements && t.dailyRequirements.length > 0)
      ? t.dailyRequirements.reduce((sum, v) => sum + (Number(v) || 0), 0)
      : (t.totalRequiredMonth || (t.totalRequiredDaily ? t.totalRequiredDaily * 31 : 0));
  };

  const getManualTarget = (t: DutyRatioTable, fl: string): number | undefined => {
    if (isWeeklyMode && weekRangeKey) {
      return t.weeklyFlightTargets?.[weekRangeKey]?.[fl as FlightName];
    }
    return t.flightTargets?.[fl as keyof typeof t.flightTargets];
  };

  const handleResetSingleDuty = (dutyId: string) => {
    if (onMatrixChange && matrix) {
      const newMatrix = matrix.map((t) => {
        if (t.id === dutyId) {
          const copy = { ...t };
          if (isWeeklyMode && weekRangeKey) {
            if (copy.weeklyFlightTargets) {
              const nextWeekly = { ...copy.weeklyFlightTargets };
              delete nextWeekly[weekRangeKey];
              if (Object.keys(nextWeekly).length > 0) {
                copy.weeklyFlightTargets = nextWeekly;
              } else {
                delete copy.weeklyFlightTargets;
              }
            }
          } else {
            delete copy.flightTargets;
          }
          return copy;
        }
        return t;
      });
      onMatrixChange(newMatrix);
      setRecentlyResetDutyId(dutyId);
      setTimeout(() => {
        setRecentlyResetDutyId(null);
      }, 2000);
    }
  };

  const handleResetAllDuties = () => {
    if (onMatrixChange && matrix) {
      const newMatrix = matrix.map((t) => {
        const copy = { ...t };
        if (isWeeklyMode && weekRangeKey) {
          if (copy.weeklyFlightTargets) {
            const nextWeekly = { ...copy.weeklyFlightTargets };
            delete nextWeekly[weekRangeKey];
            if (Object.keys(nextWeekly).length > 0) {
              copy.weeklyFlightTargets = nextWeekly;
            } else {
              delete copy.weeklyFlightTargets;
            }
          }
        } else {
          delete copy.flightTargets;
        }
        return copy;
      });
      onMatrixChange(newMatrix);
      setShowResetConfirmModal(false);
    }
  };

  const [showNominalRoll, setShowNominalRoll] = useState(false);
  const [nominalRollFlightFilter, setNominalRollFlightFilter] = useState<FlightName | 'All'>('All');
  const [nominalRollRankFilter, setNominalRollRankFilter] = useState<string>('All');
  const [internalDisposals, setInternalDisposals] = useState<Record<string, string>>(() => {
    const master = localStorage.getItem('baf_duty_distribution_disposals_master');
    if (master) {
      try { return JSON.parse(master); } catch(e) {}
    }
    const current = localStorage.getItem('baf_duty_distribution_disposals_' + (targetDate || 'default'));
    if (current) {
      try { return JSON.parse(current); } catch(e) {}
    }
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('baf_duty_distribution_disposals_')) {
        const val = localStorage.getItem(k);
        if (val && val !== '{}') {
          try { return JSON.parse(val); } catch(e) {}
        }
      }
    }
    return {};
  });

  const disposals = disposalsProp !== undefined ? disposalsProp : internalDisposals;
  const setDisposals = (val: Record<string, string>) => {
    setInternalDisposals(val);
    if (onDisposalsChange) onDisposalsChange(val);
  };

  const saveAndSyncDisposals = (updatedDisposals: Record<string, string>) => {
    setDisposals(updatedDisposals);

    const resetPeriodOverrides = (list: DutyRatioTable[]) =>
      list.map(t => {
        if (isWeeklyMode && weekRangeKey) {
          if (!t.weeklyFlightTargets?.[weekRangeKey]) return t;
          const copy = { ...t, weeklyFlightTargets: { ...t.weeklyFlightTargets } };
          delete copy.weeklyFlightTargets[weekRangeKey];
          if (Object.keys(copy.weeklyFlightTargets).length === 0) delete copy.weeklyFlightTargets;
          return copy;
        }
        if (!t.flightTargets) return t;
        const copy = { ...t };
        delete copy.flightTargets;
        return copy;
      });

    // If managed by parent (DutyRatioMatrixViewV2), keep in draft until user clicks Save
    if (onDisposalsChange) {
      if (matrix && onMatrixChange) {
        onMatrixChange(resetPeriodOverrides(matrix));
      }
      return;
    }

    const valStr = JSON.stringify(updatedDisposals);
    localStorage.setItem('baf_duty_distribution_disposals_master', valStr);
    const dateKey = targetDate || 'default';
    const storageKey = 'baf_duty_distribution_disposals_' + dateKey;
    localStorage.setItem(storageKey, valStr);
    const pendingKey = 'baf_pending_disposals_sync_baf_duty_distribution_disposals_master';
    localStorage.setItem(pendingKey, String(Date.now()));
    localDb.syncSettingToCloud('baf_duty_distribution_disposals_master', valStr).then(() => {
      setTimeout(() => {
        localStorage.removeItem(pendingKey);
      }, 5000);
    });
    localDb.syncSettingToCloud(storageKey, valStr);

    if (matrix && onMatrixChange) {
      onMatrixChange(resetPeriodOverrides(matrix));
    }

    window.dispatchEvent(new CustomEvent('baf_duty_ratio_updated'));
  };

  // Keep disposals persistent across date changes (Dt change korleo Manpower Er Disposal change hbe na)
  useEffect(() => {
    const handleSettingsUpdated = () => {
      const pendingKey = 'baf_pending_disposals_sync_baf_duty_distribution_disposals_master';
      const pendingTime = Number(localStorage.getItem(pendingKey) || 0);
      if (Date.now() - pendingTime < 45000) {
        return; // Don't overwrite fresh local edits
      }
      const saved = localStorage.getItem('baf_duty_distribution_disposals_master') || localStorage.getItem('baf_duty_distribution_disposals_' + (targetDate || 'default'));
      if (saved) {
        try {
          setDisposals(JSON.parse(saved));
        } catch(e) {}
      }
    };
    window.addEventListener('baf_settings_updated', handleSettingsUpdated);
    return () => window.removeEventListener('baf_settings_updated', handleSettingsUpdated);
  }, []);

  const [deleteConfirmIdx, setDeleteConfirmIdx] = useState<number | null>(null);
  
  // Edit Duty Modal State
  const [editingDutyIdx, setEditingDutyIdx] = useState<number | null>(null);
  const [editDutySerNo, setEditDutySerNo] = useState<number | ''>('');
  const [editDutyName, setEditDutyName] = useState('');
  const [editDutyShortName, setEditDutyShortName] = useState('');
  const [editDutyFlights, setEditDutyFlights] = useState<FlightName[]>([]);
  const [editDutyRanks, setEditDutyRanks] = useState<Rank[]>([]);
  const [editDutyAllotmentType, setEditDutyAllotmentType] = useState<AllotmentType>('ratio');
  const [editDutyOnParade, setEditDutyOnParade] = useState<boolean>(false);
  const [editDutyDutyOff, setEditDutyDutyOff] = useState<boolean>(true);
  const [editDutyOnPt, setEditDutyOnPt] = useState<boolean>(true);
  
  // New Duty Modal State
  const [isAddingNewDuty, setIsAddingNewDuty] = useState(false);
  const [newDutySerNo, setNewDutySerNo] = useState<number | ''>('');
  const [newDutyName, setNewDutyName] = useState('');
  const [newDutyShortName, setNewDutyShortName] = useState('');
  const [newDutyFlights, setNewDutyFlights] = useState<FlightName[]>(['Mechanics', 'Avionics', 'GCS', 'Admin']);
  const [newDutyRanks, setNewDutyRanks] = useState<Rank[]>(['MWO', 'SWO', 'WO', 'Sgt', 'Cpl', 'LAC', 'AC-1', 'AC-2']);
  const [newDutyAllotmentType, setNewDutyAllotmentType] = useState<AllotmentType>('ratio');
  const [newDutyOnParade, setNewDutyOnParade] = useState<boolean>(false);
  const [newDutyDutyOff, setNewDutyDutyOff] = useState<boolean>(true);
  const [newDutyOnPt, setNewDutyOnPt] = useState<boolean>(true);

  // Cloud Sync State for "All Duty & Daily Quota"
  const [isSyncingCloud, setIsSyncingCloud] = useState<boolean>(false);
  const [cloudSyncMsg, setCloudSyncMsg] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null);
  const [showRlsModal, setShowRlsModal] = useState<boolean>(false);
  const [hasCopiedSql, setHasCopiedSql] = useState<boolean>(false);
  const [lastSyncTime, setLastSyncTime] = useState<string | null>(null);

  const handleCloudSync = async () => {
    setIsSyncingCloud(true);
    setCloudSyncMsg(null);
    try {
      const pullRes = await pullDutyListFromCloud();
      if (pullRes.success) {
        if (pullRes.matrix && onMatrixChange) {
          onMatrixChange(pullRes.matrix);
        }
        setLastSyncTime(new Date().toLocaleTimeString());
        setCloudSyncMsg({ text: pullRes.message || 'Synced successfully!', type: 'success' });
        setTimeout(() => setCloudSyncMsg(null), 4000);
      } else if (pullRes.isRlsBlocked) {
        setShowRlsModal(true);
        setCloudSyncMsg({ text: 'Cloud Table RLS is blocking access', type: 'error' });
      } else {
        setCloudSyncMsg({ text: pullRes.message || 'Cloud sync failed', type: 'error' });
      }
    } catch (err: any) {
      setCloudSyncMsg({ text: err.message || 'Network sync error', type: 'error' });
    } finally {
      setIsSyncingCloud(false);
    }
  };

  const handlePushToCloud = async () => {
    if (!matrix || matrix.length === 0) return;
    setIsSyncingCloud(true);
    setCloudSyncMsg(null);
    try {
      const pushRes = await pushDutyListToCloud(matrix);
      if (pushRes.success) {
        setLastSyncTime(new Date().toLocaleTimeString());
        setCloudSyncMsg({ text: pushRes.message || 'Saved to Cloud!', type: 'success' });
        setTimeout(() => setCloudSyncMsg(null), 4000);
      } else if (pushRes.isRlsBlocked) {
        setShowRlsModal(true);
        setCloudSyncMsg({ text: 'Cloud Table RLS is blocking access', type: 'error' });
      } else {
        setCloudSyncMsg({ text: pushRes.message || 'Cloud push failed', type: 'error' });
      }
    } catch (err: any) {
      setCloudSyncMsg({ text: err.message || 'Network sync error', type: 'error' });
    } finally {
      setIsSyncingCloud(false);
    }
  };

  const [savedCustomList, setSavedCustomList] = useState<string[]>(() => getSavedCustomDisposals());
  const [openDropdownAirmanId, setOpenDropdownAirmanId] = useState<string | null>(null);
  const [dropdownAnchor, setDropdownAnchor] = useState<{
    airmanId: string;
    currentVal: string;
    airmanRank: string;
    airmanName: string;
    airmanGroup: string;
    top: number;
    bottom: number;
    left: number;
    right: number;
    width: number;
    openUp: boolean;
  } | null>(null);
  const [deletingCustomItem, setDeletingCustomItem] = useState<string | null>(null);
  const [customModalAirman, setCustomModalAirman] = useState<{ id: string; name: string; rank: string; flightName: string; currentValue: string } | null>(null);
  const [customInput, setCustomInput] = useState('');
  const [isAddingInlineCustom, setIsAddingInlineCustom] = useState(false);
  const [inlineCustomInput, setInlineCustomInput] = useState('');

  useEffect(() => {
    const handleCustomUpdate = () => {
      setSavedCustomList(getSavedCustomDisposals());
    };
    window.addEventListener('baf_custom_disposals_updated', handleCustomUpdate);
    return () => window.removeEventListener('baf_custom_disposals_updated', handleCustomUpdate);
  }, []);

  useEffect(() => {
    if (!openDropdownAirmanId) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isAddingInlineCustom) {
          setIsAddingInlineCustom(false);
          setInlineCustomInput('');
          return;
        }
        setOpenDropdownAirmanId(null);
        setDropdownAnchor(null);
        setIsAddingInlineCustom(false);
        setInlineCustomInput('');
      }
    };
    const handleScrollOrResize = () => {
      setOpenDropdownAirmanId(null);
      setDropdownAnchor(null);
      setIsAddingInlineCustom(false);
      setInlineCustomInput('');
    };
    window.addEventListener('keydown', handleKey);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [openDropdownAirmanId, isAddingInlineCustom]);

  const handleAddInlineCustomDisposal = () => {
    if (!dropdownAnchor) return;
    const trimmed = inlineCustomInput.trim();
    if (!trimmed) return;

    if (!STANDARD_DISPOSALS.includes(trimmed)) {
      saveCustomDisposal(trimmed, true);
      setSavedCustomList(getSavedCustomDisposals());
    }

    saveAndSyncDisposals({
      ...disposals,
      [dropdownAnchor.airmanId]: trimmed,
    });

    setOpenDropdownAirmanId(null);
    setDropdownAnchor(null);
    setIsAddingInlineCustom(false);
    setInlineCustomInput('');
  };

  const handleSaveCustomDisposal = () => {
    if (!customModalAirman) return;
    const trimmed = customInput.trim();
    const finalVal = trimmed || '-';
    
    if (trimmed && !STANDARD_DISPOSALS.includes(trimmed)) {
      saveCustomDisposal(trimmed, true);
      setSavedCustomList(getSavedCustomDisposals());
    }

    saveAndSyncDisposals({
      ...disposals,
      [customModalAirman.id]: finalVal,
    });

    setCustomModalAirman(null);
    setCustomInput('');
  };

  const handleConfirmDeleteCustomItem = () => {
    if (!deletingCustomItem) return;
    const itemToDelete = deletingCustomItem;
    const updated = removeSavedCustomDisposal(itemToDelete);
    setSavedCustomList(updated);

    // Clean from disposals state for all airmen so it does not persist or re-save
    const next = { ...disposals };
    let changed = false;
    Object.keys(next).forEach(id => {
      if (next[id] && typeof next[id] === 'string' && next[id].trim().toLowerCase() === itemToDelete.trim().toLowerCase()) {
        next[id] = '-';
        changed = true;
      }
    });
    if (changed) {
      saveAndSyncDisposals(next);
    }

    setDeletingCustomItem(null);
  };

  const [settingsTableIdx, setSettingsTableIdx] = useState<number | null>(null);
  const [airmen, setAirmen] = useState<Airman[]>([]);
  useEffect(() => {
    const refreshAirmen = () => {
      const allAirmen = localDb.getAirmen();
      const sgtAndBelow = allAirmen.filter(a => !['MWO', 'SWO', 'WO'].includes(a.rank));
      setAirmen(sortAirmenBySeniority(sgtAndBelow));
    };
    refreshAirmen();
    window.addEventListener('baf_data_updated', refreshAirmen);
    return () => window.removeEventListener('baf_data_updated', refreshAirmen);
  }, []);

  const isAirmanInUnitOnDate = (a: Airman, targetISO: string): boolean => {
    if (!targetISO) return a.active !== false;
    const joinDate = getAirmanJoinDateISO(a);
    const leftDate = getAirmanLeftDateISO(a);
    // 1. If airman joined AFTER targetDate -> not reported to unit yet! Exclude!
    if (joinDate && joinDate > targetISO) {
      return false;
    }
    // 2. If airman left BEFORE targetDate -> already left unit! Exclude!
    if (leftDate && leftDate < targetISO) {
      return false;
    }
    // 3. Inactive without explicit left date
    if (a.active === false && !leftDate) {
      return false;
    }
    return true;
  };

  const effectiveDateStr = (isWeeklyMode && weeklyStartDate) ? weeklyStartDate : targetDate;
  const targetISO = useMemo(() => normalizeDateToISO(effectiveDateStr), [effectiveDateStr]);

  const airmanDefaults = useMemo(() => {
    const map: Record<string, string> = {};
    let gcsTdyCount = 0;
    const assignments = effectiveDateStr ? (localDb.getRoster(effectiveDateStr.substring(0, 7)).assignments || []).filter(a => a.date === effectiveDateStr) : [];

    airmen.forEach(a => {
      if (targetISO && !isAirmanInUnitOnDate(a, targetISO)) return;

      const myAssignments = assignments.filter(assign => matchAirmanId(assign.airmanId, a.id));
      const bake = myAssignments.find(assign => assign.dutyCode === 'BAKE_N_BITE');
      const canteen = myAssignments.find(assign => assign.dutyCode === 'CANTEEN');

      if (bake) {
        map[a.id] = 'Bake & Bite';
      } else if (canteen) {
        map[a.id] = 'Canteen';
      } else if (myAssignments.some(assign => assign.dutyCode === 'TDY')) {
        if (a.flightName === 'GCS' && ['Cpl', 'LAC', 'AC-1', 'AC-2'].includes(a.rank)) {
          if (gcsTdyCount < 1) {
            map[a.id] = 'TDY (Air HQ)';
            gcsTdyCount++;
          } else {
            map[a.id] = '-';
          }
        } else {
          map[a.id] = '-';
        }
      } else if (a.rank === 'Sgt' && (a.trade === 'Sec Asst GD' || (a.trade && a.trade.toLowerCase().includes('sec asst')))) {
        map[a.id] = 'Orderly Room';
      } else if (a.rank === 'Sgt' && (a.trade === 'Admin asst' || a.trade === 'Admin Asst' || (a.trade && a.trade.toLowerCase().includes('admin asst')))) {
        map[a.id] = 'UWO';
      } else {
        map[a.id] = '-';
      }
    });

    return map;
  }, [airmen, effectiveDateStr, targetISO]);

  const officeHasFlights = useMemo(() => doesOfficeHaveFlights(airmen), [airmen]);

  const activeUnitGroups = useMemo<string[]>(() => {
    if (officeHasFlights) return ['Mechanics', 'Avionics', 'GCS', 'Admin'];
    const distinctTrades = Array.from(
      new Set(
        airmen
          .map((a) => String(a.trade || '').trim())
          .filter((tr) => tr && tr !== '-' && tr !== 'N/A')
      )
    );
    return distinctTrades.length > 0 ? distinctTrades : ['General'];
  }, [officeHasFlights, airmen]);

  const filteredAirmen = useMemo(() => {
    const list = airmen.filter(a => {
      // Exclude if not present on targetDate
      if (targetISO && !isAirmanInUnitOnDate(a, targetISO)) {
        return false;
      }
      if (nominalRollFlightFilter !== 'All') {
        const unitKey = officeHasFlights ? a.flightName : String(a.trade || '').trim();
        if (unitKey !== nominalRollFlightFilter) {
          return false;
        }
      }
      if (nominalRollRankFilter === 'All') {
        return true;
      }
      if (nominalRollRankFilter === 'Cpl & Below') {
        return ['Cpl', 'LAC', 'AC-1', 'AC-2'].includes(a.rank);
      }
      return a.rank === nominalRollRankFilter;
    });
    return sortAirmenBySeniority(list);
  }, [airmen, nominalRollFlightFilter, nominalRollRankFilter, targetISO, officeHasFlights]);

  const tradeManpowerMap = useMemo(() => {
    const map: Record<string, { sgt: number; cpl: number }> = {};
    activeUnitGroups.forEach((grp) => {
      map[grp] = { sgt: 0, cpl: 0 };
    });

    airmen.forEach((a) => {
      if (targetISO && !isAirmanInUnitOnDate(a, targetISO)) {
        return;
      }
      let disp = disposals[a.id];
      if (disp === 'Deployment' || disp === 'Deployment (Bake & Bite)' || disp === 'Deployment (Canteen)') {
        disp = undefined;
      }
      if (disp === 'TDY') {
        disp = 'TDY (Air HQ)';
      }
      if (disp === undefined || disp === '') {
        disp = airmanDefaults[a.id];
      }
      if (!disp || disp.trim() === '' || disp.trim() === '-') {
        const isSgt = a.rank === 'Sgt';
        const grp = officeHasFlights ? a.flightName : (String(a.trade || '').trim() || activeUnitGroups[0] || 'General');
        if (!map[grp]) map[grp] = { sgt: 0, cpl: 0 };
        if (isSgt) map[grp].sgt++;
        else map[grp].cpl++;
      }
    });
    return map;
  }, [airmen, disposals, airmanDefaults, targetISO, officeHasFlights, activeUnitGroups]);

  const getEffectiveManpower = () => {
    const counts = {
      mechSgt: 0, mechCpl: 0,
      aviSgt: 0, aviCpl: 0,
      gcsSgt: 0, gcsCpl: 0,
      adminSgt: 0, adminCpl: 0,
    };

    if (officeHasFlights) {
      counts.mechSgt = tradeManpowerMap['Mechanics']?.sgt || 0;
      counts.mechCpl = tradeManpowerMap['Mechanics']?.cpl || 0;
      counts.aviSgt = tradeManpowerMap['Avionics']?.sgt || 0;
      counts.aviCpl = tradeManpowerMap['Avionics']?.cpl || 0;
      counts.gcsSgt = tradeManpowerMap['GCS']?.sgt || 0;
      counts.gcsCpl = tradeManpowerMap['GCS']?.cpl || 0;
      counts.adminSgt = tradeManpowerMap['Admin']?.sgt || 0;
      counts.adminCpl = tradeManpowerMap['Admin']?.cpl || 0;
    } else {
      activeUnitGroups.forEach((grp, idx) => {
        const sgt = tradeManpowerMap[grp]?.sgt || 0;
        const cpl = tradeManpowerMap[grp]?.cpl || 0;
        if (idx === 0) { counts.mechSgt += sgt; counts.mechCpl += cpl; }
        else if (idx === 1) { counts.aviSgt += sgt; counts.aviCpl += cpl; }
        else if (idx === 2) { counts.gcsSgt += sgt; counts.gcsCpl += cpl; }
        else { counts.adminSgt += sgt; counts.adminCpl += cpl; }
      });
    }
    return counts;
  };

  const effManpower = getEffectiveManpower();
  // Override manpower with calculated effManpower so that totalSgt etc uses it!
  const currentManpower = effManpower;
  
  const totalSgt = (Object.values(tradeManpowerMap) as { sgt: number; cpl: number }[]).reduce((sum, item) => sum + item.sgt, 0);
  const totalCpl = (Object.values(tradeManpowerMap) as { sgt: number; cpl: number }[]).reduce((sum, item) => sum + item.cpl, 0);
  const totalSgtAndBelow = totalSgt + totalCpl;

  useEffect(() => {
    if (onManpowerChange) {
      onManpowerChange(currentManpower);
    } else {
      localStorage.setItem('baf_duty_distribution_manpower', JSON.stringify(currentManpower));
      window.dispatchEvent(new CustomEvent('baf_duty_ratio_updated'));
    }
  }, [JSON.stringify(currentManpower)]);

  const [activeDistributionCell, setActiveDistributionCell] = useState<{ tableId: string; flight: string } | null>(null);
  const activeCellRef = useRef<HTMLTableCellElement | null>(null);

  useEffect(() => {
    if (!activeDistributionCell) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (activeCellRef.current && !activeCellRef.current.contains(e.target as Node)) {
        setActiveDistributionCell(null);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
    };
  }, [activeDistributionCell]);

  const handleTargetChange = (tableId: string, fl: string, val: number | undefined) => {
    if (!onMatrixChange || !matrix) return;
    const newMatrix = [...matrix];
    const tIdx = newMatrix.findIndex(x => x.id === tableId);
    if (tIdx >= 0) {
      if (isWeeklyMode && weekRangeKey) {
        const prevWeekly = newMatrix[tIdx].weeklyFlightTargets || {};
        const nextRangeTargets: Partial<Record<FlightName, number>> = { ...(prevWeekly[weekRangeKey] || {}) };
        if (val !== undefined && !isNaN(val)) {
          nextRangeTargets[fl as FlightName] = val;
        } else {
          delete nextRangeTargets[fl as FlightName];
        }
        newMatrix[tIdx] = {
          ...newMatrix[tIdx],
          weeklyFlightTargets: {
            ...prevWeekly,
            [weekRangeKey]: nextRangeTargets,
          },
        };
      } else {
        const newTargets = { ...(newMatrix[tIdx].flightTargets || {}) };
        if (val !== undefined && !isNaN(val)) {
          newTargets[fl as keyof typeof newTargets] = val;
        } else {
          delete newTargets[fl as keyof typeof newTargets];
        }
        newMatrix[tIdx] = { ...newMatrix[tIdx], flightTargets: newTargets };
      }
      onMatrixChange(newMatrix);
    }
  };

  const calculatedMatrixDistributions = useMemo(() => {
    if (!matrix) return {};
    if (officeHasFlights) {
      const exactRatios = calculateExactDutyRatios(matrix, currentManpower, periodDayIndices);
      const result: Record<string, Record<string, { autoVal: number, exactVal: number }>> = {};
      matrix.forEach(t => {
        result[t.id] = {};
        const flights = ['Mechanics', 'Avionics', 'GCS', 'Admin'];
        flights.forEach(fl => {
          const exactVal = exactRatios[t.id]?.[fl as FlightName] ?? 0;
          const autoVal = roundDutyByRule(exactVal);
          result[t.id][fl] = { autoVal, exactVal };
        });
      });
      return result;
    }

    const result: Record<string, Record<string, { autoVal: number; exactVal: number }>> = {};
    matrix.forEach((t) => {
      result[t.id] = {};
      const isSecurity = t.id === 'security_duty';
      const isEqual = isFixedEqualDuty(t);
      const validEligGroups = (t.eligibleFlights || []).filter((g) =>
        activeUnitGroups.includes(String(g))
      );
      const eligGroups = activeUnitGroups.filter(
        (grp) => validEligGroups.length === 0 || validEligGroups.includes(grp as any)
      );
      let poolSize = 0;
      eligGroups.forEach((grp) => {
        const sgt = tradeManpowerMap[grp]?.sgt || 0;
        const cpl = tradeManpowerMap[grp]?.cpl || 0;
        poolSize += isSecurity ? cpl : sgt + cpl;
      });
      const periodTotal = isWeeklyMode && periodDayIndices
        ? periodDayIndices.reduce((sum, dIdx) => sum + getTableDayReqForIndex(t, dIdx), 0)
        : ((t.dailyRequirements && t.dailyRequirements.length > 0)
            ? t.dailyRequirements.reduce((sum, v) => sum + (Number(v) || 0), 0)
            : (t.totalRequiredMonth || (t.totalRequiredDaily ? t.totalRequiredDaily * 31 : 0)));

      activeUnitGroups.forEach((grp) => {
        if (!eligGroups.includes(grp)) {
          result[t.id][grp] = { autoVal: 0, exactVal: 0 };
          return;
        }
        const sgt = tradeManpowerMap[grp]?.sgt || 0;
        const cpl = tradeManpowerMap[grp]?.cpl || 0;
        const grpPool = isSecurity ? cpl : sgt + cpl;
        const exactVal = isEqual
          ? (eligGroups.length > 0 ? periodTotal / eligGroups.length : 0)
          : (poolSize > 0 ? (periodTotal * grpPool) / poolSize : 0);
        const autoVal = roundDutyByRule(exactVal);
        result[t.id][grp] = { autoVal, exactVal };
      });
    });
    return result;
  }, [matrix, JSON.stringify(currentManpower), officeHasFlights, activeUnitGroups, tradeManpowerMap, isWeeklyMode, JSON.stringify(periodDayIndices)]);

  return (
    <div className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 p-4 md:p-8 min-h-max overflow-auto text-sm font-sans relative" style={{ fontFamily: 'Arial, sans-serif' }}>
      
      {/* Main Headers */}
      <div className="text-center mb-6">
        <div className="font-bold underline text-lg">All Duties</div>
        <div className="font-bold underline text-lg">{getActiveOfficeIdentity().officeName}</div>
      </div>

      {/* Conditionally rendered Top Tables Flex */}
      <div className="flex flex-col md:flex-row justify-center gap-12 mb-8">
        
                {(!activeTab || activeTab === 'DUTY_LIST' || activeTab === 'TOTAL_DUTY') && (
          <div className="w-full max-w-2xl mx-auto">
            <div className="flex flex-col sm:flex-row items-center justify-between mb-4 gap-2">
              <div className="flex items-center space-x-2">
                <span className="font-bold underline text-base">DUTY LIST</span>
                {lastSyncTime && (
                  <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-800 flex items-center">
                    <CheckCircle2 className="w-3 h-3 mr-1" /> Cloud Synced
                  </span>
                )}
              </div>
              <div className="flex items-center space-x-2">
                <button
                  onClick={handleCloudSync}
                  disabled={isSyncingCloud}
                  className="px-3 py-1.5 text-xs font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-900/40 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 border border-indigo-200 dark:border-indigo-700 rounded-lg shadow-sm transition-colors flex items-center space-x-1.5 cursor-pointer disabled:opacity-60"
                  title="Sync with Supabase table 'All Duty & Daily Quota'"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncingCloud ? 'animate-spin' : ''}`} />
                  <span>{isSyncingCloud ? 'Syncing...' : 'Cloud Sync'}</span>
                </button>
                <button
                  onClick={() => {
                    const currentMaxSer = (matrix && matrix.length > 0)
                      ? Math.max(...matrix.map(t => Number(t.serNo) || 0), 0)
                      : 0;
                    setNewDutySerNo(currentMaxSer + 1);
                    setNewDutyName('');
                    setNewDutyShortName('');
                    setNewDutyFlights(activeUnitGroups as FlightName[]);
                    setNewDutyRanks(['MWO', 'SWO', 'WO', 'Sgt', 'Cpl', 'LAC', 'AC-1', 'AC-2']);
                    setIsAddingNewDuty(true);
                  }}
                  className="px-3 py-1.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg shadow-sm transition-colors cursor-pointer"
                >
                  + Add New
                </button>
              </div>
            </div>

            {cloudSyncMsg && (
              <div className={`mb-4 p-2.5 rounded-xl text-xs font-medium flex items-center justify-between border ${
                cloudSyncMsg.type === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800'
                  : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border-amber-200 dark:border-amber-800'
              }`}>
                <span>{cloudSyncMsg.text}</span>
                {cloudSyncMsg.type === 'error' && (
                  <button
                    onClick={() => setShowRlsModal(true)}
                    className="ml-2 underline font-bold hover:text-amber-950 dark:hover:text-amber-100 cursor-pointer"
                  >
                    View SQL Fix
                  </button>
                )}
              </div>
            )}

            {/* Box Type Duty List */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
              {matrix && matrix.map((table, idx) => {
                const maxDaily = Math.max(...(table.dailyRequirements || []), table.totalRequiredDaily || 0);
                return (
                  <div key={table.id} className={`relative p-4 rounded-xl border transition-colors ${table.isDisabled ? 'bg-slate-50 border-slate-200 dark:bg-slate-800 dark:border-slate-700 opacity-60' : 'bg-white border-indigo-100 shadow-sm dark:bg-slate-900 dark:border-indigo-900/50'}`}>
                    
                    {/* Action buttons */}
                    <div className="absolute top-2 right-2 flex items-center space-x-1">
                      <button 
                        onClick={() => {
                          if (onMatrixChange) {
                            const newMatrix = [...matrix];
                            newMatrix[idx] = { ...newMatrix[idx], isDisabled: !newMatrix[idx].isDisabled };
                            onMatrixChange(newMatrix);
                          }
                        }}
                        className={`p-1.5 rounded-md transition-colors ${table.isDisabled ? 'text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700' : 'text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-900/30'}`}
                        title={table.isDisabled ? 'Enable Duty' : 'Disable Duty (Temporary)'}
                      >
                        {table.isDisabled ? <PowerOff className="w-4 h-4" /> : <Power className="w-4 h-4" />}
                      </button>
                      <button 
                        onClick={() => {
                          const rawElig = (table.eligibleFlights || []).filter(g => activeUnitGroups.includes(String(g)));
                          const elig = (rawElig.length > 0 ? rawElig : activeUnitGroups) as FlightName[];
                          setEditingDutyIdx(idx);
                          setEditDutyName(table.title);
                          setEditDutyShortName(table.shortName || getDefaultDutyShortName(table));
                          setEditDutySerNo(table.serNo ?? '');
                          setEditDutyFlights(elig);
                          setEditDutyRanks(table.eligibleRanks || (table.title.toLowerCase().includes('security') ? ['Cpl', 'LAC', 'AC-1', 'AC-2'] : ['Sgt', 'Cpl', 'LAC', 'AC-1', 'AC-2']));
                          setEditDutyAllotmentType(elig.length === 1 ? 'equal' : (table.allotmentType || (isFixedEqualDuty(table) ? 'equal' : 'ratio')));
                          setEditDutyOnParade(table.onParadeOnDutyDay ?? false);
                          setEditDutyDutyOff(table.dutyOffNextDay ?? (table.dutyCode === 'RECEPTION' ? false : true));
                          setEditDutyOnPt(table.onPtNextDay ?? true);
                        }}
                        className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                        title="Duty Settings"
                      >
                        <Settings className="w-4 h-4" />
                      </button>
                    </div>

                    {/* Duty Name & Short Name Badge */}
                    <div className="pr-16 mb-3">
                      <div className={`w-full bg-transparent font-bold text-base truncate ${table.isDisabled ? 'text-slate-500 line-through' : 'text-slate-800 dark:text-slate-200'}`}>
                        {table.serNo !== undefined ? `${table.serNo}. ` : ''}{table.title}
                      </div>
                      <div className="mt-1 flex items-center gap-1.5">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-800/70">
                          Short Name: {table.shortName || getDefaultDutyShortName(table)}
                        </span>
                      </div>
                    </div>

                    {/* Daily Req Box */}
                    <div className="flex items-center justify-between bg-slate-50 dark:bg-slate-800/50 p-3 rounded-lg border border-slate-100 dark:border-slate-700/50">
                      <div className="flex flex-col">
                        <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-0.5">Daily Max Req</span>
                        <div className="flex items-baseline space-x-1">
                          <span className={`font-mono text-xl font-black ${table.isDisabled ? 'text-slate-400' : 'text-indigo-600 dark:text-indigo-400'}`}>{maxDaily}</span>
                        </div>
                      </div>
                      
                      <button 
                        onClick={() => setSettingsTableIdx(idx)}
                        className={`p-2 rounded-full transition-colors ${table.isDisabled ? 'text-slate-400 cursor-not-allowed' : 'text-indigo-500 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-900/30 dark:hover:bg-indigo-900/50'}`}
                        disabled={table.isDisabled}
                        title="Configure Daily Requirements"
                      >
                        <Calendar className="w-5 h-5" />
                      </button>
                    </div>

                    <div className="mt-3 flex items-center justify-between px-1">
                      <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                        {ratioPeriodMode === 'WEEKLY' ? 'Weekly Total (7 Days):' : 'Monthly Total:'}
                      </span>
                      {(() => {
                        const isWeeklyMode = ratioPeriodMode === 'WEEKLY';
                        const weeklyDayIndices = isWeeklyMode
                          ? ((activeColumns && activeColumns.length > 0)
                              ? activeColumns.slice(0, 7).map(c => c.dayIdx)
                              : [0, 1, 2, 3, 4, 5, 6])
                          : [];
                        const calculatedTotal = isWeeklyMode
                          ? weeklyDayIndices.reduce((sum, dIdx) => {
                              const explicit = table.dailyRequirements?.[dIdx];
                              if (explicit !== undefined && explicit !== null) return sum + (Number(explicit) || 0);
                              if (table.totalRequiredDaily && (table.totalRequiredDaily * 31 === table.totalRequiredMonth)) {
                                return sum + table.totalRequiredDaily;
                              }
                              return sum + ['Mechanics', 'Avionics', 'GCS', 'Admin'].reduce(
                                (acc, fl) => acc + (table.data?.[fl as FlightName]?.[dIdx] || 0),
                                0
                              );
                            }, 0)
                          : ((table.dailyRequirements && Array.isArray(table.dailyRequirements) && table.dailyRequirements.length > 0)
                              ? table.dailyRequirements.reduce((sum, v) => sum + (Number(v) || 0), 0)
                              : (table.totalRequiredMonth || (table.totalRequiredDaily ? table.totalRequiredDaily * 31 : 0) || ['Mechanics', 'Avionics', 'GCS', 'Admin'].reduce((sum, fl) => sum + (table.data?.[fl as FlightName]?.reduce((s, c) => s + c, 0) || 0), 0)));
                        return (
                          <span className={`text-sm font-bold font-mono ${table.isDisabled ? 'text-slate-400' : 'text-slate-700 dark:text-slate-300'}`}>
                            {calculatedTotal}
                          </span>
                        );
                      })()}
                    </div>

                    <div className="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-xs">
                      <span className="text-slate-500 dark:text-slate-400 font-semibold">Allotment:</span>
                      {table.eligibleFlights && table.eligibleFlights.length === 1 ? (
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                          One From Each Flt (Must)
                        </span>
                      ) : (table.allotmentType === 'equal' || isFixedEqualDuty(table)) ? (
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300 border border-purple-200 dark:border-purple-800">
                          One From Each Flt
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                          As Per Ratio
                        </span>
                      )}
                    </div>

                  </div>
                );
              })}
            </div>

            {/* Modal for Calendar configuration */}
            {settingsTableIdx !== null && matrix && matrix[settingsTableIdx] && (() => {
              const isWeeklyModal = ratioPeriodMode === 'WEEKLY';
              const modalTable = matrix[settingsTableIdx];
              const resolveDayReqForModal = (dayIndex: number): number => {
                const explicit = modalTable?.dailyRequirements?.[dayIndex];
                if (explicit !== undefined && explicit !== null) return Number(explicit) || 0;
                if (modalTable) {
                  if (modalTable.totalRequiredDaily && (modalTable.totalRequiredDaily * 31 === modalTable.totalRequiredMonth)) {
                    return modalTable.totalRequiredDaily;
                  }
                  return ['Mechanics', 'Avionics', 'GCS', 'Admin'].reduce(
                    (acc, fl) => acc + (modalTable.data?.[fl as FlightName]?.[dayIndex] || 0),
                    0
                  );
                }
                return 0;
              };

              const modalDays = isWeeklyModal
                ? ((activeColumns && activeColumns.length > 0)
                    ? activeColumns.slice(0, 7).map((col, i) => ({
                        boxNum: i + 1,
                        dayIdx: col.dayIdx,
                        label: `Day ${i + 1}`,
                        subLabel: col.dateLabel ? `${col.dateLabel}${col.dayShort ? ` (${col.dayShort})` : ''}` : undefined,
                        isOffDay: col.isOffDay
                      }))
                    : Array.from({ length: 7 }, (_, i) => ({
                        boxNum: i + 1,
                        dayIdx: i,
                        label: `Day ${i + 1}`,
                        subLabel: undefined,
                        isOffDay: false
                      })))
                : Array.from({ length: 31 }, (_, i) => ({
                    boxNum: i + 1,
                    dayIdx: i,
                    label: `Day ${i + 1}`,
                    subLabel: undefined,
                    isOffDay: false
                  }));

              const displayedTotal = modalDays.reduce((acc, d) => acc + resolveDayReqForModal(d.dayIdx), 0);

              return (
              <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
                <div className="bg-white dark:bg-slate-900 w-full max-w-4xl rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
                  
                  {/* Modal Header */}
                  <div className="px-5 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap justify-between items-center gap-3 bg-slate-50 dark:bg-slate-800/50">
                    <div>
                      <h3 className="font-bold text-lg text-slate-900 dark:text-white">
                        Configure Daily Requirements {isWeeklyModal ? '(Weekly - 7 Days)' : ''}
                      </h3>
                      <div className="flex items-center space-x-2 mt-0.5">
                        <span className="text-sm font-semibold text-indigo-600 dark:text-indigo-400">{modalTable.title}</span>
                        <span className="text-xs px-2 py-0.5 rounded-md font-bold font-mono bg-indigo-100 dark:bg-indigo-900/50 text-indigo-800 dark:text-indigo-200">
                          Total: {displayedTotal} days
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5 ml-auto">
                      {/* Input Mode Toggle: Tap System vs -/+ System */}
                      <div className="flex items-center bg-slate-200/80 dark:bg-slate-900 p-1 rounded-xl border border-slate-300/80 dark:border-slate-700 shadow-inner">
                        <button
                          type="button"
                          onClick={() => handleDailyReqInputModeChange('tap')}
                          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                            dailyReqInputMode === 'tap'
                              ? 'bg-indigo-600 text-white shadow-sm'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                          }`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${dailyReqInputMode === 'tap' ? 'bg-emerald-300' : 'bg-slate-400 dark:bg-slate-600'}`} />
                          <span>Tap System</span>
                          <span className={`text-[10px] px-1 py-0.2 rounded font-extrabold ${dailyReqInputMode === 'tap' ? 'bg-white/20 text-white' : 'bg-slate-300/60 dark:bg-slate-800 text-slate-500'}`}>
                            {dailyReqInputMode === 'tap' ? 'ON' : 'OFF'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDailyReqInputModeChange('stepper')}
                          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                            dailyReqInputMode === 'stepper'
                              ? 'bg-indigo-600 text-white shadow-sm'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                          }`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${dailyReqInputMode === 'stepper' ? 'bg-emerald-300' : 'bg-slate-400 dark:bg-slate-600'}`} />
                          <span>- / + System</span>
                          <span className={`text-[10px] px-1 py-0.2 rounded font-extrabold ${dailyReqInputMode === 'stepper' ? 'bg-white/20 text-white' : 'bg-slate-300/60 dark:bg-slate-800 text-slate-500'}`}>
                            {dailyReqInputMode === 'stepper' ? 'ON' : 'OFF'}
                          </span>
                        </button>
                      </div>

                      <button 
                        type="button"
                        onClick={() => setSettingsTableIdx(null)}
                        className="p-2 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl transition-colors cursor-pointer"
                      >
                        <X className="w-5 h-5 text-slate-500" />
                      </button>
                    </div>
                  </div>

                  {/* Modal Body */}
                  <div className="p-5 sm:p-6 overflow-y-auto">
                    <div className="bg-indigo-50 dark:bg-indigo-900/20 rounded-xl p-4 sm:p-5 border border-indigo-100 dark:border-indigo-900/50">
                      
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between mb-5 gap-3 pb-4 border-b border-indigo-200/60 dark:border-indigo-800/40">
                        <div>
                           <h4 className="font-bold text-sm text-indigo-900 dark:text-indigo-300 mb-0.5">
                             Set Requirement for All {isWeeklyModal ? '7 Days' : 'Days'}
                           </h4>
                           <p className="text-xs text-indigo-700/80 dark:text-indigo-300/70">
                             {dailyReqInputMode === 'tap'
                               ? 'Tap System ON: Click any day box below to cycle (0 → 1 → 2 → 3 → 0).'
                               : '- / + System ON: Use - and + buttons on each day box to adjust count.'}
                           </p>
                        </div>
                        <div className="flex items-center gap-2 flex-shrink-0">
                          <div className="flex items-center bg-white dark:bg-slate-800 p-1 rounded-lg border border-slate-200 dark:border-slate-700 shadow-sm">
                            <button 
                              type="button"
                              onClick={() => {
                                const input = document.getElementById('panelGlobalReqInput') as HTMLInputElement;
                                let val = parseInt(input.value, 10);
                                if (isNaN(val)) val = 0;
                                if (val > 0) input.value = (val - 1).toString();
                              }}
                              className="w-7 h-7 flex items-center justify-center rounded-md bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-600 dark:text-slate-300 transition-colors"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <input 
                              type="text"
                              readOnly
                              id="panelGlobalReqInput"
                              className="w-10 px-1 py-0.5 text-sm font-bold font-mono text-center bg-transparent border-none focus:outline-none text-slate-800 dark:text-slate-100"
                              defaultValue={modalTable?.totalRequiredDaily || 0}
                            />
                            <button 
                              type="button"
                              onClick={() => {
                                const input = document.getElementById('panelGlobalReqInput') as HTMLInputElement;
                                let val = parseInt(input.value, 10);
                                if (isNaN(val)) val = 0;
                                input.value = (val + 1).toString();
                              }}
                              className="w-7 h-7 flex items-center justify-center rounded-md bg-indigo-100 dark:bg-indigo-900/50 hover:bg-indigo-200 dark:hover:bg-indigo-800 text-indigo-700 dark:text-indigo-300 transition-colors"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <button 
                            type="button"
                            onClick={() => {
                              const val = parseInt((document.getElementById('panelGlobalReqInput') as HTMLInputElement).value, 10);
                              if (isNaN(val)) return;
                              if (onMatrixChange) {
                                const updated = [...matrix];
                                updated[settingsTableIdx] = { ...updated[settingsTableIdx] };
                                if (isWeeklyModal) {
                                  const currentReqs = updated[settingsTableIdx].dailyRequirements
                                    ? [...updated[settingsTableIdx].dailyRequirements!]
                                    : Array.from({ length: 31 }, (_, dIdx) => resolveDayReqForModal(dIdx));
                                  modalDays.forEach(d => {
                                    currentReqs[d.dayIdx] = val;
                                  });
                                  updated[settingsTableIdx].dailyRequirements = currentReqs;
                                  updated[settingsTableIdx].totalRequiredDaily = Math.max(...currentReqs, val);
                                  updated[settingsTableIdx].totalRequiredMonth = currentReqs.reduce((a, b) => a + (Number(b) || 0), 0);
                                } else {
                                  updated[settingsTableIdx].dailyRequirements = new Array(31).fill(val);
                                  updated[settingsTableIdx].totalRequiredDaily = val;
                                  updated[settingsTableIdx].totalRequiredMonth = val * 31;
                                }
                                onMatrixChange(updated);
                              }
                            }}
                            className="px-3.5 py-2 bg-indigo-600 text-white text-xs sm:text-sm font-bold rounded-lg hover:bg-indigo-700 transition-colors shadow-sm whitespace-nowrap"
                          >
                            Apply to All
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-7 gap-2.5 sm:gap-3">
                        {modalDays.map((dayItem) => {
                          const idx = dayItem.dayIdx;
                          const req = resolveDayReqForModal(idx);
                          const updateDayValue = (newValue: number) => {
                            if (!onMatrixChange) return;
                            const updated = [...matrix];
                            updated[settingsTableIdx] = { ...updated[settingsTableIdx] };
                            const currentReqs = updated[settingsTableIdx].dailyRequirements
                              ? [...updated[settingsTableIdx].dailyRequirements!]
                              : Array.from({ length: 31 }, (_, dIdx) => resolveDayReqForModal(dIdx));
                            currentReqs[idx] = Math.max(0, newValue);
                            updated[settingsTableIdx].dailyRequirements = currentReqs;
                            updated[settingsTableIdx].totalRequiredMonth = currentReqs.reduce((a, b) => a + (Number(b) || 0), 0);
                            updated[settingsTableIdx].totalRequiredDaily = Math.max(...currentReqs);
                            onMatrixChange(updated);
                          };

                          const stateStyle =
                            req === 0
                              ? 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700/80 text-slate-400 dark:text-slate-500 hover:border-indigo-400 dark:hover:border-indigo-500/70'
                              : req === 1
                              ? 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-400 dark:border-indigo-500/80 text-indigo-700 dark:text-indigo-200 shadow-indigo-500/10'
                              : req === 2
                              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-400 dark:border-emerald-500/80 text-emerald-700 dark:text-emerald-200 shadow-emerald-500/10'
                              : 'bg-amber-50 dark:bg-amber-950/50 border-amber-400 dark:border-amber-500/80 text-amber-700 dark:text-amber-200 shadow-amber-500/10';

                          const badgeDot =
                            req === 0
                              ? 'bg-slate-300 dark:bg-slate-700'
                              : req === 1
                              ? 'bg-indigo-500'
                              : req === 2
                              ? 'bg-emerald-500'
                              : 'bg-amber-500';

                          if (dailyReqInputMode === 'stepper') {
                            return (
                              <div
                                key={`${dayItem.boxNum}-${dayItem.dayIdx}`}
                                className={`flex flex-col items-center justify-center rounded-xl border-2 py-2 px-1.5 shadow-sm transition-all w-full ${stateStyle}`}
                              >
                                <div className="flex flex-col items-center mb-1.5">
                                  <div className="flex items-center gap-1.5">
                                    <span className={`w-1.5 h-1.5 rounded-full transition-colors ${badgeDot}`} />
                                    <span className="text-[10px] font-bold uppercase tracking-wider opacity-80">
                                      {dayItem.label}
                                    </span>
                                  </div>
                                  {dayItem.subLabel && (
                                    <span className={`text-[9px] font-semibold mt-0.5 ${dayItem.isOffDay ? 'text-rose-500 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'}`}>
                                      {dayItem.subLabel}
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center justify-between w-full gap-1 px-0.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (req > 0) updateDayValue(req - 1);
                                    }}
                                    className="w-7 h-7 flex-shrink-0 flex items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
                                  >
                                    <Minus className="w-3.5 h-3.5" />
                                  </button>
                                  <span className="font-mono font-black text-lg text-slate-800 dark:text-slate-100 text-center select-none flex-1">
                                    {req}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => updateDayValue(req + 1)}
                                    className="w-7 h-7 flex-shrink-0 flex items-center justify-center rounded-lg bg-indigo-100 dark:bg-indigo-900/50 hover:bg-indigo-200 dark:hover:bg-indigo-800 text-indigo-700 dark:text-indigo-300 transition-colors cursor-pointer"
                                  >
                                    <Plus className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            );
                          }

                          return (
                            <button
                              key={`${dayItem.boxNum}-${dayItem.dayIdx}`}
                              type="button"
                              title={`${dayItem.label}: Click to cycle (0 → 1 → 2 → 3 → 0)`}
                              onClick={() => {
                                const nextVal = req >= 3 ? 0 : req + 1;
                                updateDayValue(nextVal);
                              }}
                              className={`group relative flex flex-col items-center justify-center rounded-xl border-2 py-2.5 px-2 shadow-sm transition-all duration-150 cursor-pointer select-none active:scale-95 hover:shadow-md w-full ${stateStyle}`}
                            >
                              <div className="flex flex-col items-center mb-1">
                                <div className="flex items-center gap-1.5">
                                  <span className={`w-1.5 h-1.5 rounded-full transition-colors ${badgeDot}`} />
                                  <span className="text-[10px] font-bold uppercase tracking-wider opacity-80">
                                    {dayItem.label}
                                  </span>
                                </div>
                                {dayItem.subLabel && (
                                  <span className={`text-[9px] font-semibold mt-0.5 ${dayItem.isOffDay ? 'text-rose-500 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'}`}>
                                    {dayItem.subLabel}
                                  </span>
                                )}
                              </div>
                              <span className="font-mono font-black text-2xl leading-none tracking-tight">
                                {req}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                    </div>
                  </div>

                  {/* Modal Footer */}
                  <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 flex justify-between items-center bg-slate-50 dark:bg-slate-800/50">
                    <div className="flex items-center space-x-2">
                      <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                        {isWeeklyModal ? 'Total Weekly Requirement (7 Days):' : 'Total Monthly Requirement:'}
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white font-mono font-black text-sm">
                        {displayedTotal}
                      </span>
                      <span className="text-xs text-slate-500 font-medium">days</span>
                    </div>
                    <button 
                      onClick={() => {
                        if (onMatrixChange && matrix[settingsTableIdx]) {
                          const updated = [...matrix];
                          const cur = { ...updated[settingsTableIdx] };
                          if (cur.dailyRequirements && cur.dailyRequirements.length > 0) {
                            cur.totalRequiredMonth = cur.dailyRequirements.reduce((a, b) => a + (Number(b) || 0), 0);
                            cur.totalRequiredDaily = Math.max(...cur.dailyRequirements);
                            updated[settingsTableIdx] = cur;
                            onMatrixChange(updated);
                          }
                        }
                        setSettingsTableIdx(null);
                      }}
                      className="px-6 py-2 text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 shadow-md rounded-xl transition-colors flex items-center space-x-2"
                    >
                      <Save className="w-4 h-4" />
                      <span>Done</span>
                    </button>
                  </div>

                </div>
              </div>
              );
            })()}

          </div>
        )}

        </div>

        {(!activeTab || activeTab === 'MANPOWER') && (
          <>
          <div className="w-full max-w-4xl mx-auto space-y-6">
            <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800">
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 mb-4">
                <div className="font-bold underline text-center sm:text-left text-slate-800 dark:text-slate-200 text-base">EFFECTIVE MANPOWER</div>
              </div>
              <div className="overflow-x-auto max-w-full mb-6">
                <table className="w-full border-collapse border border-slate-400 dark:border-slate-700 text-center bg-white dark:bg-slate-900 text-sm">
                  <thead className="bg-slate-100 dark:bg-slate-800">
                    <tr>
                      <th className="border border-slate-400 dark:border-slate-700 px-3 py-2 font-bold">{officeHasFlights ? 'Flight' : 'Trade'}</th>
                      <th className="border border-slate-400 dark:border-slate-700 px-3 py-2 font-bold">Sgt</th>
                      <th className="border border-slate-400 dark:border-slate-700 px-3 py-2 font-bold">Cpl & Below</th>
                      <th className="border border-slate-400 dark:border-slate-700 px-3 py-2 font-bold text-indigo-700 dark:text-indigo-400">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeUnitGroups.map(fl => {
                       const sgtCount = tradeManpowerMap[fl]?.sgt || 0;
                       const cplCount = tradeManpowerMap[fl]?.cpl || 0;
                       return (
                        <tr key={fl}>
                          <td className="border border-slate-400 dark:border-slate-700 px-3 py-2 font-semibold text-slate-700 dark:text-slate-300">{fl}</td>
                          <td className="border border-slate-400 dark:border-slate-700 px-3 py-2">{sgtCount}</td>
                          <td className="border border-slate-400 dark:border-slate-700 px-3 py-2">{cplCount}</td>
                          <td className="border border-slate-400 dark:border-slate-700 px-3 py-2 font-bold text-indigo-600 dark:text-indigo-400">{sgtCount + cplCount}</td>
                        </tr>
                       );
                    })}
                    <tr className="bg-slate-50 dark:bg-slate-800/50">
                      <td className="border border-slate-400 dark:border-slate-700 px-3 py-2 font-black">Total</td>
                      <td className="border border-slate-400 dark:border-slate-700 px-3 py-2 font-black">{totalSgt}</td>
                      <td className="border border-slate-400 dark:border-slate-700 px-3 py-2 font-black">{totalCpl}</td>
                      <td className="border border-slate-400 dark:border-slate-700 px-3 py-2 font-black text-indigo-700 dark:text-indigo-400">{totalSgtAndBelow}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
                <button
                  onClick={() => setShowNominalRoll(!showNominalRoll)}
                  className="w-full flex items-center justify-between p-4 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
                >
                  <div className="flex items-center space-x-2 font-bold text-slate-700 dark:text-slate-300">
                    <Users className="w-5 h-5 text-indigo-500" />
                    <span>Nominal Roll</span>
                  </div>
                  {showNominalRoll ? <ChevronUp className="w-5 h-5 text-slate-500" /> : <ChevronDown className="w-5 h-5 text-slate-500" />}
                </button>
                
                {showNominalRoll && (
                  <div className="p-0">
                    {/* Flight / Trade & Rank Filter Bar */}
                    <div className="flex flex-col gap-2.5 px-4 py-2.5 bg-slate-100 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700">
                      {/* Row 1: Flight / Trade Filter & Total Counter */}
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center space-x-2 text-xs">
                          <span className="font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1 min-w-[50px]">
                            <Filter className="w-3.5 h-3.5 text-indigo-500" />
                            {officeHasFlights ? 'Flight:' : 'Trade:'}
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {(['All', ...activeUnitGroups]).map(flt => (
                              <button
                                key={flt}
                                type="button"
                                onClick={() => setNominalRollFlightFilter(flt as any)}
                                className={`px-3 py-1 rounded-md text-xs font-bold transition-all cursor-pointer ${
                                  nominalRollFlightFilter === flt
                                    ? 'bg-indigo-600 text-white shadow-sm ring-1 ring-indigo-500'
                                    : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-600'
                                }`}
                              >
                                {flt}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                          Total: <span className="font-bold text-indigo-600 dark:text-indigo-400">{filteredAirmen.length}</span> Airmen
                        </div>
                      </div>

                      {/* Row 2: Rank Filter (flt er niche) */}
                      <div className="flex items-center space-x-2 text-xs pt-1.5 border-t border-slate-200 dark:border-slate-700/60">
                        <span className="font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1 min-w-[50px]">
                          <Shield className="w-3.5 h-3.5 text-indigo-500" />
                          Rank:
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {(['All', 'Sgt', 'Cpl & Below', 'Cpl', 'LAC', 'AC-1', 'AC-2'] as const).map(rk => (
                            <button
                              key={rk}
                              type="button"
                              onClick={() => setNominalRollRankFilter(rk)}
                              className={`px-3 py-1 rounded-md text-xs font-bold transition-all cursor-pointer ${
                                nominalRollRankFilter === rk
                                  ? 'bg-indigo-600 text-white shadow-sm ring-1 ring-indigo-500'
                                  : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-600'
                              }`}
                            >
                              {rk}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Effective Target Date Indicator */}
                    <div className="px-4 py-2 bg-indigo-50/70 dark:bg-slate-800/80 border-b border-indigo-100 dark:border-slate-700 flex flex-wrap items-center justify-between text-xs">
                      <span className="text-slate-700 dark:text-slate-200 font-semibold flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5 text-indigo-500" />
                        Effective Manpower & Nominal Roll for: <strong className="text-indigo-600 dark:text-indigo-400 font-black">{formatShortDate(effectiveDateStr)}</strong>
                        {isWeeklyMode && (
                          <span className="ml-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300">
                            {periodDateLabel}
                          </span>
                        )}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 italic">
                        (Airmen joining after or posted out before this date are excluded)
                      </span>
                    </div>

                    <div className="overflow-x-auto max-w-full">
                    <table className="w-full min-w-[640px] text-xs border-collapse table-auto">
                      <thead className="bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold">
                        <tr>
                          <th className="px-3 py-2 text-center border-b border-slate-300 dark:border-slate-600 whitespace-nowrap">Ser No</th>
                          <th className="px-3 py-2 text-center border-b border-slate-300 dark:border-slate-600 whitespace-nowrap">Rank</th>
                          <th className="px-3 py-2 text-center border-b border-slate-300 dark:border-slate-600 whitespace-nowrap">Name</th>
                          <th className="px-3 py-2 text-center border-b border-slate-300 dark:border-slate-600 whitespace-nowrap">Trade</th>
                          {officeHasFlights && (
                            <th className="px-3 py-2 text-center border-b border-slate-300 dark:border-slate-600 whitespace-nowrap">Flight</th>
                          )}
                          <th className="px-3 py-2 text-center border-b border-slate-300 dark:border-slate-600 whitespace-nowrap">Posting Dt</th>
                          <th className="px-3 py-2 text-center border-b border-slate-300 dark:border-slate-600 whitespace-nowrap">Disposal</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
                        {filteredAirmen.map((a, idx) => {
                          const defaultDisp = airmanDefaults[a.id] || '-';
                          let currentVal = (disposals[a.id] !== undefined && disposals[a.id] !== '') ? disposals[a.id] : defaultDisp;
                          
                          // Migration for old bad state
                          if (currentVal === 'Deployment' || currentVal === 'Deployment (Bake & Bite)' || currentVal === 'Deployment (Canteen)') {
                             currentVal = defaultDisp;
                          }
                          if (currentVal === 'TDY') {
                             currentVal = 'TDY (Air HQ)';
                          }

                          if (!currentVal || currentVal.trim() === '') {
                             currentVal = '-';
                          }

                          const isCustomVal = currentVal && !STANDARD_DISPOSALS.includes(currentVal);
                          const isEven = idx % 2 === 0;
                          const joinDtISO = getAirmanJoinDateISO(a);

                          return (
                            <tr 
                              key={a.id} 
                              className={`transition-colors hover:bg-indigo-50/50 dark:hover:bg-slate-700/50 ${
                                isEven ? 'bg-white dark:bg-slate-900' : 'bg-slate-50 dark:bg-slate-800/40'
                              }`}
                            >
                              <td className="px-3 py-2 text-center font-medium text-slate-600 dark:text-slate-400 whitespace-nowrap">{idx + 1}</td>
                              <td className="px-3 py-2 text-center font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">{formatAirmanName(a.rank)}</td>
                              <td className="px-3 py-2 text-left font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">{a.name}</td>
                              <td className="px-3 py-2 text-left text-slate-600 dark:text-slate-400 whitespace-nowrap">{a.trade}</td>
                              {officeHasFlights && (
                                <td className="px-3 py-2 text-left text-slate-600 dark:text-slate-400 whitespace-nowrap">{a.flightName}</td>
                              )}
                              <td className="px-3 py-2 text-center text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                {joinDtISO ? (
                                  <span className="px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 font-mono text-[11px] font-semibold">
                                    {formatShortDate(joinDtISO)}
                                  </span>
                                ) : (
                                  <span className="text-slate-400">-</span>
                                )}
                              </td>
                              <td className="px-3 py-2 text-center whitespace-nowrap">
                                <div className="flex items-center justify-center">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (openDropdownAirmanId === a.id) {
                                        setOpenDropdownAirmanId(null);
                                        setDropdownAnchor(null);
                                        setIsAddingInlineCustom(false);
                                        setInlineCustomInput('');
                                        return;
                                      }
                                      const rect = e.currentTarget.getBoundingClientRect();
                                      const spaceBelow = window.innerHeight - rect.bottom;
                                      const openUp = spaceBelow < 340 && rect.top > spaceBelow;
                                      setSavedCustomList(getSavedCustomDisposals());
                                      setIsAddingInlineCustom(false);
                                      setInlineCustomInput('');
                                      setOpenDropdownAirmanId(a.id);
                                      setDropdownAnchor({
                                        airmanId: a.id,
                                        currentVal: currentVal || '-',
                                        airmanRank: a.rank,
                                        airmanName: a.name,
                                        airmanGroup: officeHasFlights ? a.flightName : a.trade,
                                        top: rect.top,
                                        bottom: rect.bottom,
                                        left: rect.left,
                                        right: rect.right,
                                        width: rect.width,
                                        openUp,
                                      });
                                    }}
                                    className={`min-w-[135px] max-w-[175px] px-2.5 py-1 text-xs font-semibold rounded-lg border flex items-center justify-between gap-1.5 cursor-pointer shadow-xs transition-colors ${
                                      isCustomVal
                                        ? 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-400 dark:border-indigo-600 text-indigo-800 dark:text-indigo-200'
                                        : currentVal && currentVal !== '-'
                                        ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200'
                                        : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-600 text-slate-800 dark:text-slate-200 hover:border-indigo-400'
                                    }`}
                                  >
                                    <span className="truncate">{currentVal || '-'}</span>
                                    <ChevronDown className={`w-3.5 h-3.5 shrink-0 text-slate-400 transition-transform ${openDropdownAirmanId === a.id ? 'rotate-180 text-indigo-500' : ''}`} />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    </div>
                  </div>
                )}
              </div>
            </div>

            </div>

                    </>
      )}

      {(!activeTab || activeTab === 'DUTY_DISTRIBUTION') && (
        <>
          {/* DISTRIBUTION AS PER MANPOWER */}
          <div className="mb-8">
            <div className="text-center mb-2">
              <div className="font-bold underline text-sm mb-0.5">DISTRIBUTION AS PER MANPOWER</div>
              <div className="flex items-center justify-center gap-2">
                <span className="underline text-sm">FORMULA</span>
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                  isWeeklyMode
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                    : 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800'
                }`}>
                  {periodDateLabel}
                </span>
              </div>
            </div>
            <div className="overflow-x-auto max-w-full">
            <table className="border-collapse border border-slate-400 dark:border-slate-700 text-center w-full min-w-[900px] text-[13px] bg-white dark:bg-slate-900">
              <thead>
                <tr>
                  {matrix && matrix.filter(t => !t.isDisabled).map(t => (
                    <th key={t.id} className="border border-slate-400 dark:border-slate-700 px-2 py-2 font-bold">{t.title}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr className="text-[10px]">
                  {matrix && matrix.filter(t => !t.isDisabled).map(t => {
                     const isSecurity = t.id === 'security_duty';
                     const isEqual = isFixedEqualDuty(t);
                     return (
                       <td key={t.id} className="border border-slate-400 dark:border-slate-700 px-1 py-1">
                         {isEqual ? (
                           <>
                             Total {t.title} ÷ Total<br/>
                             {officeHasFlights ? 'Eligible Flights' : 'Eligible Trades'}
                           </>
                         ) : (
                           <>
                             Total {t.title} ÷ Total<br/>
                             {(() => {
                               const ranksToUse = t.eligibleRanks || DUTY_TYPE_MAP.get(t.dutyCode as any)?.eligibleRanks;
                               if (ranksToUse && ranksToUse.length > 0) {
                                 const RANK_ORDER = ['MWO', 'SWO', 'WO', 'Sgt', 'Cpl', 'LAC', 'AC-1', 'AC-2'];
                                 const sorted = [...ranksToUse].sort((a, b) => RANK_ORDER.indexOf(a) - RANK_ORDER.indexOf(b));
                                 return sorted[0] + ' & Below';
                               }
                               return isSecurity ? 'Cpl & Below' : 'Sgt & Below';
                             })()}
                           </>
                         )}
                       </td>
                     );
                  })}
                </tr>
                <tr>
                  {matrix && matrix.filter(t => !t.isDisabled).map(t => {
                     const isSecurity = t.id === 'security_duty';
                     const isEqual = isFixedEqualDuty(t);
                     const elig = (officeHasFlights && t.eligibleFlights && t.eligibleFlights.length > 0) ? t.eligibleFlights : activeUnitGroups;
                     let poolSize = 0;
                     activeUnitGroups.forEach(fl => {
                       if (officeHasFlights && t.eligibleFlights && !t.eligibleFlights.includes(fl as any)) return;
                       const fltSgt = tradeManpowerMap[fl]?.sgt || 0;
                       const fltCpl = tradeManpowerMap[fl]?.cpl || 0;
                       poolSize += isSecurity ? fltCpl : (fltCpl + fltSgt);
                     });
                     
                     const periodTableTotal = getPeriodTableTotal(t);
                     const val = isEqual 
                       ? (elig.length > 0 ? (periodTableTotal / elig.length) : 0)
                       : (poolSize > 0 ? (periodTableTotal / poolSize) : 0);
                     return (
                       <td key={t.id} className="border border-slate-400 dark:border-slate-700 px-2 py-1 font-mono" title={`Total for period: ${periodTableTotal}`}>
                         {val.toFixed(2)}
                       </td>
                     );
                  })}
                </tr>
              </tbody>
            </table>
            </div>
          </div>

          {/* DISTRIBUTION AS PER FLIGHT / TRADE */}
          <div className="pb-4">
            <div className="flex flex-col items-center justify-center mb-4 w-full gap-2">
              <div className="flex flex-wrap items-center justify-center gap-2">
                <div className="font-bold underline text-sm text-center">
                  {officeHasFlights ? 'DISTRIBUTION AS PER FLIGHT' : 'DISTRIBUTION AS PER TRADE'}
                </div>
                <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                  isWeeklyMode
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                    : 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800'
                }`}>
                  {periodDateLabel}
                </span>
              </div>
              <div className="flex justify-center items-center gap-2">
                <button 
                  onClick={() => setShowExactRatio(!showExactRatio)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-bold border transition-colors shadow-xs ${showExactRatio ? 'bg-emerald-100 text-emerald-700 border-emerald-300 dark:bg-emerald-900/40 dark:text-emerald-300 dark:border-emerald-700' : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700 dark:hover:bg-slate-700'}`}
                  title="Toggle view of exact mathematical ratio before rounding"
                >
                  <Info className="w-4 h-4" />
                  <span>{showExactRatio ? 'Hide Exact Ratio' : 'View Exact Ratio'}</span>
                </button>
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 text-center max-w-xl">
                দশমিকের পর ৫০ বা তার কম থাকলে আগের পূর্ণ সংখ্যা এবং ৫০ এর বেশি থাকলে পরের পূর্ণ সংখ্যা হবে। মোট ম্যাচ না করলে লাল রঙে দেখাবে (ম্যানুয়ালি পরিবর্তনযোগ্য)।
              </div>
            </div>
            
            <div className="overflow-x-auto max-w-full">
            <table className="border-collapse border border-slate-400 dark:border-slate-700 text-center w-full min-w-[900px] bg-white dark:bg-slate-900 text-sm">
              <thead>
                <tr>
                  <th className="border border-slate-400 dark:border-slate-700 px-2 py-2 font-bold bg-slate-100 dark:bg-slate-800 text-center w-32">
                    {officeHasFlights ? 'DUTY PER FLIGHT' : 'DUTY PER TRADE'}
                  </th>
                  {matrix && matrix.filter(t => !t.isDisabled).map(t => (
                    <th key={t.id} className="border border-slate-400 dark:border-slate-700 px-2 py-2 font-bold bg-slate-100 dark:bg-slate-800">{t.title}</th>
                  ))}
                  <th className="border border-slate-400 dark:border-slate-700 px-3 py-2 font-bold bg-indigo-100 dark:bg-indigo-900/60 text-indigo-900 dark:text-indigo-200 text-center w-28">
                    {isWeeklyMode ? 'WEEKLY TOTAL' : 'TOTAL DUTY'}
                  </th>
                </tr>
              </thead>
              <tbody>
                {activeUnitGroups.map(fl => {
                  let flightTotalDuties = 0;
                  matrix && matrix.filter(t => !t.isDisabled).forEach(t => {
                    if (officeHasFlights && t.eligibleFlights && !t.eligibleFlights.includes(fl as any)) return;
                    const manualVal = getManualTarget(t, fl);
                    const autoVal = calculatedMatrixDistributions[t.id]?.[fl]?.autoVal || 0;
                    flightTotalDuties += (manualVal !== undefined ? manualVal : autoVal);
                  });

                  return (
                    <tr key={fl}>
                      <td className="border border-slate-400 dark:border-slate-700 px-2 py-1 font-bold text-center bg-slate-50 dark:bg-slate-800">
                        {officeHasFlights ? `${fl} FLT` : fl}
                      </td>
                      {matrix && matrix.filter(t => !t.isDisabled).map(t => {
                        const isIneligible = officeHasFlights && t.eligibleFlights && !t.eligibleFlights.includes(fl as any);
                        // Retrieve pre-calculated rule-based values
                        const distribution = calculatedMatrixDistributions[t.id]?.[fl];
                        const exactVal = distribution?.exactVal || 0;
                        const autoVal = distribution?.autoVal || 0;
                        
                        const manualVal = getManualTarget(t, fl);
                        const isOverridden = manualVal !== undefined && manualVal !== autoVal;
                        const currentVal = manualVal !== undefined ? manualVal : autoVal;
                        const isActive = activeDistributionCell?.tableId === t.id && activeDistributionCell?.flight === fl;
                        
                        return (
                          <td 
                            key={t.id} 
                            ref={isActive ? activeCellRef : undefined}
                            onClick={() => {
                              if (isIneligible) return;
                              setActiveDistributionCell({ tableId: t.id, flight: fl });
                            }}
                            className={`border border-slate-400 dark:border-slate-700 px-0 py-0 relative transition-colors ${
                              isIneligible
                                ? ''
                                : isActive
                                ? 'bg-indigo-50 dark:bg-indigo-950/70 ring-2 ring-indigo-500 z-10'
                                : 'hover:bg-slate-100 dark:hover:bg-slate-800/60 cursor-pointer'
                            }`}
                          >
                            {isIneligible ? (
                              <div className="w-full text-center text-slate-400 bg-slate-100 dark:bg-slate-800/50 py-1">N/A</div>
                            ) : isActive ? (
                              <div className="w-full h-full min-h-[30px] flex items-center justify-center px-1 py-0.5 gap-1 select-none" onClick={(e) => e.stopPropagation()}>
                                {showExactRatio && (
                                  <span className="text-slate-500 dark:text-slate-400 text-[10px] whitespace-nowrap mr-0.5">
                                    {exactVal.toFixed(2)} ➤
                                  </span>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleTargetChange(t.id, fl, Math.max(0, currentVal - 1))}
                                  className="w-4 h-5 flex items-center justify-center bg-indigo-50 hover:bg-indigo-200 active:bg-indigo-300 dark:bg-indigo-950/60 dark:hover:bg-indigo-800 text-indigo-700 dark:text-indigo-300 rounded-[3px] border border-indigo-200 dark:border-indigo-800 transition-colors cursor-pointer shrink-0"
                                  title="কমাবে / Decrease (-1)"
                                >
                                  <ChevronLeft className="w-3 h-3 stroke-[2.5]" />
                                </button>
                                <div
                                  className={`min-w-[22px] px-1 py-0.5 text-center font-bold font-mono text-xs rounded border select-none ${
                                    isOverridden
                                      ? 'bg-indigo-100 text-indigo-900 border-indigo-300 dark:bg-indigo-900/60 dark:text-indigo-200 dark:border-indigo-600 font-black ring-1 ring-indigo-400/50'
                                      : 'bg-white text-slate-900 border-slate-300 dark:bg-slate-800 dark:text-slate-100 dark:border-slate-600'
                                  }`}
                                >
                                  {currentVal}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleTargetChange(t.id, fl, currentVal + 1)}
                                  className="w-4 h-5 flex items-center justify-center bg-indigo-50 hover:bg-indigo-200 active:bg-indigo-300 dark:bg-indigo-950/60 dark:hover:bg-indigo-800 text-indigo-700 dark:text-indigo-300 rounded-[3px] border border-indigo-200 dark:border-indigo-800 transition-colors cursor-pointer shrink-0"
                                  title="বাড়াবে / Increase (+1)"
                                >
                                  <ChevronRight className="w-3 h-3 stroke-[2.5]" />
                                </button>
                              </div>
                            ) : showExactRatio ? (
                              <div className="w-full h-full min-h-[30px] flex items-center justify-center text-xs whitespace-nowrap px-1">
                                <span className="text-slate-500 dark:text-slate-400">{exactVal.toFixed(2)}</span>
                                <span className="mx-1 text-slate-300 dark:text-slate-600">➤</span>
                                <span className={isOverridden ? 'text-indigo-700 dark:text-indigo-400 font-bold' : 'text-slate-700 dark:text-slate-300 font-bold'}>
                                  {currentVal}
                                </span>
                              </div>
                            ) : (
                              <div className="w-full h-full min-h-[30px] flex items-center justify-center text-xs px-1">
                                <span className={isOverridden ? 'text-indigo-700 dark:text-indigo-400 font-bold' : 'text-slate-700 dark:text-slate-300 font-bold'}>
                                  {currentVal}
                                </span>
                              </div>
                            )}
                          </td>
                        );
                      })}
                      <td className="border border-slate-400 dark:border-slate-700 px-2 py-1 font-bold text-center bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-800 dark:text-indigo-300 font-mono text-sm">
                        {flightTotalDuties}
                      </td>
                    </tr>
                  );
                })}
                <tr className="font-bold bg-slate-100 dark:bg-slate-800">
                  <td className="border border-slate-400 dark:border-slate-700 px-2 py-1 text-center">TOTAL</td>
                  {matrix && matrix.filter(t => !t.isDisabled).map(t => {
                    let totalVal = 0;
                    activeUnitGroups.forEach(fl => {
                       if (officeHasFlights && t.eligibleFlights && !t.eligibleFlights.includes(fl as any)) return;
                       const manual = getManualTarget(t, fl);
                       if (manual !== undefined) {
                         totalVal += manual;
                       } else {
                         totalVal += calculatedMatrixDistributions[t.id]?.[fl]?.autoVal || 0;
                       }
                    });
                    
                    const periodReq = getPeriodTableTotal(t);
                    const warning = totalVal !== periodReq;
                    return (
                      <td 
                        key={t.id} 
                        className={`border border-slate-400 dark:border-slate-700 px-2 py-1 text-center font-bold transition-colors ${
                          warning 
                            ? 'text-red-600 dark:text-red-400 bg-red-100/60 dark:bg-red-950/50 font-black' 
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                        title={warning ? `Current total: ${totalVal}, Target: ${periodReq}` : `Matched: ${totalVal}`}
                      >
                        {showExactRatio ? `${totalVal}/${periodReq}` : totalVal}
                      </td>
                    );
                  })}
                  <td className={`border border-slate-400 dark:border-slate-700 px-2 py-1 text-center font-black font-mono text-sm ${
                    (() => {
                      let grandTotal = 0;
                      let grandRequired = 0;
                      activeUnitGroups.forEach(fl => {
                        matrix && matrix.filter(t => !t.isDisabled).forEach(t => {
                          if (officeHasFlights && t.eligibleFlights && !t.eligibleFlights.includes(fl as any)) return;
                          const manual = getManualTarget(t, fl);
                          grandTotal += (manual !== undefined ? manual : (calculatedMatrixDistributions[t.id]?.[fl]?.autoVal || 0));
                        });
                      });
                      matrix && matrix.filter(t => !t.isDisabled).forEach(t => {
                        grandRequired += getPeriodTableTotal(t);
                      });
                      return grandTotal !== grandRequired
                        ? 'text-red-600 dark:text-red-400 bg-red-100/80 dark:bg-red-950/60 font-black'
                        : 'bg-indigo-200 dark:bg-indigo-900 text-indigo-950 dark:text-indigo-100';
                    })()
                  }`}>
                    {(() => {
                      let grandTotal = 0;
                      let grandRequired = 0;
                      activeUnitGroups.forEach(fl => {
                        matrix && matrix.filter(t => !t.isDisabled).forEach(t => {
                          if (officeHasFlights && t.eligibleFlights && !t.eligibleFlights.includes(fl as any)) return;
                          const manual = getManualTarget(t, fl);
                          grandTotal += (manual !== undefined ? manual : (calculatedMatrixDistributions[t.id]?.[fl]?.autoVal || 0));
                        });
                      });
                      matrix && matrix.filter(t => !t.isDisabled).forEach(t => {
                        grandRequired += getPeriodTableTotal(t);
                      });
                      return showExactRatio ? `${grandTotal}/${grandRequired}` : grandTotal;
                    })()}
                  </td>
                </tr>
              </tbody>
            </table>
            </div>
            <div className="flex justify-end mt-3">
              <button 
                type="button"
                onClick={() => setShowResetConfirmModal(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors shadow-xs bg-white text-slate-700 border-slate-300 hover:bg-slate-50 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 dark:hover:bg-slate-700 cursor-pointer"
                title="Reset to default auto calculation"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset to Default</span>
              </button>
            </div>
          </div>
        </>
      )}

      {/* Reset to Default Modal - Select Single Active Duty or Reset All */}
      {showResetConfirmModal && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-fadeIn">
          <div 
            className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-xl border border-slate-200 dark:border-slate-800 overflow-hidden transform transition-all animate-scaleUp flex flex-col max-h-[90vh]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-gradient-to-r from-amber-50 to-orange-50/50 dark:from-slate-800 dark:to-amber-950/20 shrink-0">
              <div className="flex items-center space-x-3">
                <div className="p-2 bg-amber-500/15 text-amber-600 dark:text-amber-400 rounded-xl">
                  <RotateCcw className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900 dark:text-white">
                    Reset Duty to Default Quota
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                    যে ডিউটিতে ক্লিক করবেন শুধুমাত্র সেই ডিউটিটি রিসেট হবে
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowResetConfirmModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-700/60 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Instruction Banner */}
            <div className="p-3.5 bg-amber-50/70 dark:bg-amber-950/20 border-b border-amber-100 dark:border-amber-900/40 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2 shrink-0">
              <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                তালিকা থেকে যেকোনো ডিউটিতে ক্লিক করুন—<strong>শুধুমাত্র সেই ডিউটির</strong> ম্যানুয়াল কোটা রিস্টোর হয়ে অটো রেশিওতে ফিরে যাবে।
              </div>
            </div>

            {/* Active Duties Scrollable List */}
            <div className="p-4 overflow-y-auto space-y-2.5 flex-1 divide-y divide-slate-100 dark:divide-slate-800/60">
              {(() => {
                const activeDuties = (matrix || []).filter((t) => !t.isDisabled);
                if (activeDuties.length === 0) {
                  return (
                    <div className="text-center py-8 text-slate-400 text-xs font-semibold">
                      কোনো সক্রিয় ডিউটি পাওয়া যায়নি।
                    </div>
                  );
                }
                return activeDuties.map((t, idx) => {
                  const activeManualMap = (isWeeklyMode && weekRangeKey) ? t.weeklyFlightTargets?.[weekRangeKey] : t.flightTargets;
                  const hasManualTargets = !!activeManualMap && Object.values(activeManualMap).some((v) => v !== undefined && v !== null);
                  const isRecentlyReset = recentlyResetDutyId === t.id;
                  const periodReqTotal = getPeriodTableTotal(t);
                  const isSingleFlt = t.eligibleFlights && t.eligibleFlights.length === 1;

                  return (
                    <div
                      key={t.id}
                      onClick={() => handleResetSingleDuty(t.id)}
                      className={`pt-2.5 first:pt-0 group flex items-center justify-between p-3 rounded-xl border transition-all cursor-pointer ${
                        isRecentlyReset
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700'
                          : hasManualTargets
                          ? 'bg-white dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 hover:border-amber-400 hover:bg-amber-50/40 dark:hover:bg-amber-950/20 shadow-xs'
                          : 'bg-slate-50/60 dark:bg-slate-800/40 border-slate-200/70 dark:border-slate-700/60 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                      title={`Click to reset ${t.title} to default auto quota`}
                    >
                      <div className="flex items-center space-x-3 min-w-0 pr-2">
                        <div className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 font-bold text-xs flex items-center justify-center shrink-0 border border-indigo-200 dark:border-indigo-800">
                          {t.serNo !== undefined ? t.serNo : (idx + 1)}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center space-x-2">
                            <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200 truncate group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
                              {t.title}
                            </h4>
                            {isSingleFlt && (
                              <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 shrink-0">
                                1 Flt (Must Equal)
                              </span>
                            )}
                          </div>
                          <div className="flex items-center space-x-2 mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            <span>Req: <strong className="font-mono text-slate-700 dark:text-slate-300">{periodReqTotal}</strong></span>
                            <span>•</span>
                            <span className="truncate">
                              {(() => {
                                const valid = (t.eligibleFlights || []).filter(g => activeUnitGroups.includes(String(g)));
                                return valid.length > 0 ? valid.join(', ') : (officeHasFlights ? 'All Flights' : 'All Trades');
                              })()}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center space-x-2 shrink-0">
                        {isRecentlyReset ? (
                          <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-900/60 flex items-center space-x-1 animate-fadeIn">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Reset Done!</span>
                          </span>
                        ) : hasManualTargets ? (
                          <div className="flex items-center space-x-2">
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700">
                              Manual Quota
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleResetSingleDuty(t.id);
                              }}
                              className="px-2.5 py-1 rounded-lg text-xs font-bold text-amber-700 dark:text-amber-300 bg-amber-100/70 hover:bg-amber-200/70 dark:bg-amber-950/60 dark:hover:bg-amber-900/60 border border-amber-300 dark:border-amber-700 flex items-center space-x-1 transition-colors cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Reset</span>
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center space-x-2">
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800">
                              Default Auto
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleResetSingleDuty(t.id);
                              }}
                              className="px-2.5 py-1 rounded-lg text-xs font-bold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center space-x-1 transition-colors cursor-pointer"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Reset</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                });
              })()}
            </div>

            {/* Footer */}
            <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-800/60 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2.5 shrink-0">
              <button
                type="button"
                onClick={handleResetAllDuties}
                className="px-3 py-1.5 text-xs font-bold text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/50 rounded-xl transition-colors cursor-pointer flex items-center space-x-1.5"
                title="Reset all manual adjustments for all duties at once"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset All Active Duties</span>
              </button>

              <button
                type="button"
                onClick={() => setShowResetConfirmModal(false)}
                className="px-4 py-2 text-xs font-bold text-white bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 dark:hover:bg-slate-600 rounded-xl transition-colors cursor-pointer shadow-xs"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteConfirmIdx !== null && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-800 rounded-xl shadow-xl w-full max-w-sm p-6 transform transition-all">
            <h3 className="text-lg font-bold text-slate-800 dark:text-slate-200 mb-2">Delete Duty</h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 mb-6">Are you sure you want to delete this duty? This action cannot be undone.</p>
            <div className="flex justify-end gap-3">
              <button onClick={() => setDeleteConfirmIdx(null)} className="px-4 py-2 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg">Cancel</button>
              <button onClick={() => {
                if (onMatrixChange && matrix && deleteConfirmIdx !== null) {
                  const dutyToDelete = matrix[deleteConfirmIdx];
                  if (dutyToDelete) {
                    // Try to remove from custom duties if it's a custom duty
                    removeCustomDuty(dutyToDelete.dutyCode);
                  }
                  const newMatrix = matrix.filter((_, i) => i !== deleteConfirmIdx);
                  newMatrix.sort((a, b) => (Number(a.serNo) || 0) - (Number(b.serNo) || 0));
                  newMatrix.forEach((d, idx) => {
                    d.serNo = idx + 1;
                  });
                  onMatrixChange(newMatrix);
                }
                setDeleteConfirmIdx(null);
              }} className="px-4 py-2 text-sm font-bold text-white bg-red-600 hover:bg-red-700 rounded-lg shadow-sm">Delete</button>
            </div>
          </div>
        </div>
      )}

      {/* Add New Duty Modal */}
      {isAddingNewDuty && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 rounded-2xl w-full max-w-lg shadow-2xl flex flex-col max-h-[90vh]">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex justify-between items-center bg-slate-50 dark:bg-slate-800/50 rounded-t-2xl">
              <h3 className="font-bold text-slate-800 dark:text-slate-200 text-lg">Add New Duty</h3>
              <button onClick={() => setIsAddingNewDuty(false)} className="p-2 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl transition-colors">
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto space-y-5">
              
              <div>
                <label className="block text-sm font-bold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center justify-between">
                  <span>Ser No <span className="text-red-500 font-extrabold">* (Mandatory)</span></span>
                  <span className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">ডিফল্ট: সর্বশেষ নম্বর ({(matrix ? matrix.length : 0) + 1})</span>
                </label>
                <CustomSelect
                  value={newDutySerNo}
                  onChange={e => setNewDutySerNo(Number(e.target.value))}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 text-slate-900 dark:text-slate-100 font-bold cursor-pointer"
                >
                  {Array.from({ length: (matrix ? matrix.length : 0) + 1 }, (_, i) => i + 1).map(num => (
                    <option key={num} value={num}>
                      {num} {num === ((matrix ? matrix.length : 0) + 1) ? '(Last / Default)' : `(Position ${num})`}
                    </option>
                  ))}
                </CustomSelect>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  ডিফল্টভাবে তালিকার সর্বশেষ নম্বর রাখা হয়েছে। অন্য কোনো ক্রমিক দিলে বাকি ডিউটিগুলো ক্রমানুসারে নিচের দিকে শিফট হবে। কোনো ক্রমিক ফাঁকা থাকবে না।
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-sm font-bold text-slate-700 dark:text-slate-300 mb-1.5">Duty Name <span className="text-red-500">*</span></label>
                  <input
                    type="text"
                    value={newDutyName}
                    onChange={e => setNewDutyName(e.target.value)}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 text-slate-900 dark:text-slate-100"
                    placeholder="e.g. Base Security Duty"
                  />
                </div>
                <div className="sm:col-span-1">
                  <label className="block text-sm font-bold text-slate-700 dark:text-slate-300 mb-1.5">Short Name <span className="text-red-500">*</span></label>
                  <input
                    type="text"
                    value={newDutyShortName}
                    onChange={e => setNewDutyShortName(e.target.value)}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 text-slate-900 dark:text-slate-100 font-bold"
                    placeholder="e.g. Sy"
                  />
                </div>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 -mt-3">
                Parade, PT ও Others State-এ এই Short Name দেখানো হবে (Duty On থাকলে <strong>{((newDutyShortName || newDutyName || 'Sy').replace(/\s+(duty|off)$/i, '').trim() || 'Sy')} Duty</strong> এবং Duty Off থাকলে <strong>{((newDutyShortName || newDutyName || 'Sy').replace(/\s+(duty|off)$/i, '').trim() || 'Sy')} Off</strong>)।
              </p>

              <div>
                <label className="block text-sm font-bold text-slate-700 dark:text-slate-300 mb-2">
                  {officeHasFlights ? 'Eligible Flights' : 'Eligible Trades'}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {activeUnitGroups.map(flt => (
                    <label key={flt} className="flex items-center space-x-2 cursor-pointer p-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700">
                      <input 
                        type="checkbox" 
                        checked={newDutyFlights.includes(flt as FlightName)} 
                        onChange={(e) => {
                          const updated = e.target.checked
                            ? [...newDutyFlights, flt as FlightName]
                            : newDutyFlights.filter(f => f !== flt);
                          setNewDutyFlights(updated);
                          if (updated.length === 1) {
                            setNewDutyAllotmentType('equal');
                          }
                        }}
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" 
                      />
                      <span className="text-sm text-slate-700 dark:text-slate-300 font-semibold">{flt}</span>
                    </label>
                  ))}
                </div>
              </div>

              {/* Allotment Type */}
              {newDutyFlights.length === 1 ? (
                <div>
                  <label className="block text-sm font-bold text-slate-700 dark:text-slate-300 mb-2">
                    Allotment Type
                  </label>
                  <div className="p-3 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 flex items-center justify-between">
                    <div>
                      <div className="flex items-center space-x-2">
                        <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                        <span className="text-sm font-bold text-slate-900 dark:text-white">
                          {officeHasFlights ? 'One From Each Flt' : 'One From Each Trade'}
                        </span>
                        <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-amber-200 text-amber-900 dark:bg-amber-800 dark:text-amber-200">
                          Must
                        </span>
                      </div>
                      <p className="text-[11px] text-amber-800 dark:text-amber-300 mt-1 leading-tight">
                        যেহেতু শুধুমাত্র ১টি {officeHasFlights ? 'ফ্লাইট' : 'ট্রেড'} নির্বাচিত ({newDutyFlights[0]}), তাই Allotment Type অবশ্যই <strong>{officeHasFlights ? 'One From Each Flt' : 'One From Each Trade'}</strong> হবে।
                      </p>
                    </div>
                  </div>
                </div>
              ) : newDutyFlights.length >= 2 ? (
                <div>
                  <label className="block text-sm font-bold text-slate-700 dark:text-slate-300 mb-2">
                    Allotment Type
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setNewDutyAllotmentType('ratio')}
                      className={`p-3 rounded-lg border text-left transition-all cursor-pointer ${
                        newDutyAllotmentType === 'ratio'
                          ? 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-500 ring-2 ring-indigo-500'
                          : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <div className="flex items-center space-x-2">
                        <input
                          type="radio"
                          name="newAllotmentType"
                          checked={newDutyAllotmentType === 'ratio'}
                          onChange={() => setNewDutyAllotmentType('ratio')}
                          className="text-indigo-600 focus:ring-indigo-500"
                        />
                        <span className="text-sm font-bold text-slate-800 dark:text-slate-200">As Per Ratio</span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 pl-6 leading-tight">
                        Total duty ÷ Total eligible personnel of {officeHasFlights ? 'flight' : 'trade'}
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setNewDutyAllotmentType('equal')}
                      className={`p-3 rounded-lg border text-left transition-all cursor-pointer ${
                        newDutyAllotmentType === 'equal'
                          ? 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-500 ring-2 ring-indigo-500'
                          : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <div className="flex items-center space-x-2">
                        <input
                          type="radio"
                          name="newAllotmentType"
                          checked={newDutyAllotmentType === 'equal'}
                          onChange={() => setNewDutyAllotmentType('equal')}
                          className="text-indigo-600 focus:ring-indigo-500"
                        />
                        <span className="text-sm font-bold text-slate-800 dark:text-slate-200">
                          {officeHasFlights ? 'One From Each Flt' : 'One From Each Trade'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 pl-6 leading-tight">
                        Total duty ÷ Eligible {officeHasFlights ? 'flights (All flights get same allotment)' : 'trades (All trades get same allotment)'}
                      </p>
                    </button>
                  </div>
                </div>
              ) : null}

              <div>
                <label className="block text-sm font-bold text-slate-700 dark:text-slate-300 mb-2">Eligible Ranks</label>
                <div className="grid grid-cols-4 gap-2">
                  {['MWO', 'SWO', 'WO', 'Sgt', 'Cpl', 'LAC', 'AC-1', 'AC-2'].map(rank => (
                    <label key={rank} className="flex items-center space-x-2 cursor-pointer p-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700">
                      <input 
                        type="checkbox" 
                        checked={newDutyRanks.includes(rank as Rank)} 
                        onChange={(e) => {
                          if (e.target.checked) setNewDutyRanks([...newDutyRanks, rank as Rank]);
                          else setNewDutyRanks(newDutyRanks.filter(r => r !== rank));
                        }}
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" 
                      />
                      <span className="text-xs text-slate-700 dark:text-slate-300 font-bold">{rank}</span>
                    </label>
                  ))}
                </div>
              </div>

              {/* State Rules (Parade & PT) */}
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    State Rules (Parade & PT)
                  </label>
                </div>

                {/* Switch 1: On Parade */}
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 flex items-start justify-between gap-3">
                  <div className="flex-1">
                    <div className="flex items-center space-x-2">
                      <span className="text-sm font-bold text-slate-900 dark:text-white">On Parade</span>
                      {newDutyOnParade ? (
                        <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300">
                          Enabled
                        </span>
                      ) : (
                        <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-400">
                          Off
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-snug">
                      ডিউটির দিন <strong>Parade State</strong> এ <span className="text-emerald-600 dark:text-emerald-400 font-semibold">ON Parade</span> থাকবে, কিন্তু <strong>PT State</strong> এ <span className="text-indigo-600 dark:text-indigo-400 font-semibold">On Duty</span> থাকবে।
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={newDutyOnParade}
                    onClick={() => setNewDutyOnParade(!newDutyOnParade)}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none mt-0.5 ${
                      newDutyOnParade ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                        newDutyOnParade ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {/* Switch 2: Duty Off */}
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 flex flex-col gap-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1">
                      <div className="flex items-center space-x-2">
                        <span className="text-sm font-bold text-slate-900 dark:text-white">Duty Off</span>
                        {newDutyDutyOff ? (
                          <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300">
                            Enabled
                          </span>
                        ) : (
                          <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-400">
                            Off
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-snug">
                        {newDutyDutyOff ? (
                          <>পরের দিন <strong>Parade State</strong> এ <span className="text-amber-600 dark:text-amber-400 font-semibold">Duty Off</span> থাকবে।</>
                        ) : (
                          <>পরের দিন স্বাভাবিক অন প্যারেড থাকবে, কোনো Duty Off প্রযোজ্য হবে না।</>
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={newDutyDutyOff}
                      onClick={() => setNewDutyDutyOff(!newDutyDutyOff)}
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none mt-0.5 ${
                        newDutyDutyOff ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                          newDutyDutyOff ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>

                  {/* Sub-Switch: On PT (Only shown when Duty Off is ON) */}
                  {newDutyDutyOff && (
                    <div className="mt-1 pt-3 border-t border-slate-200 dark:border-slate-700/80 flex items-start justify-between gap-3 pl-2 sm:pl-3 bg-white/60 dark:bg-slate-900/40 p-2.5 rounded-lg border">
                      <div className="flex-1">
                        <div className="flex items-center space-x-2">
                          <span className="text-sm font-bold text-slate-900 dark:text-white">On PT</span>
                          {newDutyOnPt ? (
                            <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300">
                              Enabled
                            </span>
                          ) : (
                            <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-300">
                              Off
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-snug">
                          {newDutyOnPt ? (
                            <>পরের দিন <strong>PT State</strong> এ <span className="text-emerald-600 dark:text-emerald-400 font-semibold">On PT (On Parade)</span> থাকবে।</>
                          ) : (
                            <>পরের দিন <strong>PT State</strong> এ <span className="text-amber-600 dark:text-amber-400 font-semibold">Duty Off</span> দেখাবে।</>
                          )}
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={newDutyOnPt}
                        onClick={() => setNewDutyOnPt(!newDutyOnPt)}
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none mt-0.5 ${
                          newDutyOnPt ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                            newDutyOnPt ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                  )}
                </div>
              </div>

            </div>
            <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex justify-end space-x-3 bg-slate-50 dark:bg-slate-800/50 rounded-b-2xl">
              <button onClick={() => setIsAddingNewDuty(false)} className="px-4 py-2 text-sm font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl transition-colors">
                Cancel
              </button>
              <button 
                onClick={() => {
                  if (!newDutyName.trim()) return;
                  const newCode = 'CUST_' + Date.now().toString();
                  const resolvedShortName = (newDutyShortName.trim() || getDefaultDutyShortName({ title: newDutyName, dutyCode: newCode }))
                    .replace(/\s+(duty|off)$/i, '')
                    .trim() || newDutyName.trim();
                  const newCustomDuty: CustomDutyConfig = {
                    code: newCode as DutyCategoryCode,
                    name: newDutyName,
                    shortName: resolvedShortName,
                    category: 'Special',
                    color: 'bg-indigo-600 text-white',
                    badgeBg: 'bg-indigo-100 dark:bg-indigo-900/40 border border-indigo-300 dark:border-indigo-700',
                    badgeText: 'text-indigo-800 dark:text-indigo-300',
                    isCountedAsDuty: true,
                    description: newDutyName,
                    isCustom: true,
                    eligibleFlights: newDutyFlights,
                    eligibleRanks: newDutyRanks,
                    onParadeOnDutyDay: newDutyOnParade,
                    dutyOffNextDay: newDutyDutyOff,
                    onPtNextDay: newDutyDutyOff ? newDutyOnPt : false
                  };
                  
                  // Add globally
                  addCustomDuty(newCustomDuty);
                  
                  // Add to matrix
                  if (matrix && onMatrixChange) {
                    const sorted = [...matrix].sort((a, b) => (Number(a.serNo) || 0) - (Number(b.serNo) || 0));
                    const nextSer = sorted.length + 1;
                    const reqSer = (newDutySerNo === '' || isNaN(Number(newDutySerNo))) ? nextSer : Math.max(1, Math.min(nextSer, Number(newDutySerNo)));
                    const insertIdx = reqSer - 1;

                    const newDutyEntry: DutyRatioTable = {
                      id: newCode,
                      title: newDutyName,
                      shortName: resolvedShortName,
                      serNo: reqSer,
                      dutyCode: newCode as DutyCategoryCode,
                      totalRequiredMonth: 0,
                      totalRequiredDaily: 0,
                      eligibleFlights: newDutyFlights,
                      eligibleRanks: newDutyRanks,
                      allotmentType: newDutyFlights.length === 1 ? 'equal' : newDutyAllotmentType,
                      onParadeOnDutyDay: newDutyOnParade,
                      dutyOffNextDay: newDutyDutyOff,
                      onPtNextDay: newDutyDutyOff ? newDutyOnPt : false,
                      data: {
                        Mechanics: Array(31).fill(0),
                        Avionics: Array(31).fill(0),
                        GCS: Array(31).fill(0),
                        Admin: Array(31).fill(0),
                      }
                    };

                    sorted.splice(insertIdx, 0, newDutyEntry);
                    // Re-assign contiguous 1..N so kono ser faka thakbe na
                    sorted.forEach((d, idx) => {
                      d.serNo = idx + 1;
                    });

                    saveDutyMatrix(sorted, { targetDate });
                    onMatrixChange(sorted);
                  }
                  
                  setIsAddingNewDuty(false);
                }}
                disabled={!newDutyName.trim()}
                className="px-4 py-2 text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed shadow-md rounded-xl transition-colors"
              >
                Apply
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Duty Modal */}
      {editingDutyIdx !== null && matrix && matrix[editingDutyIdx] && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm">
          <div className="bg-white dark:bg-slate-900 rounded-2xl w-full max-w-lg shadow-2xl flex flex-col max-h-[90vh]">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex justify-between items-center bg-slate-50 dark:bg-slate-800/50 rounded-t-2xl">
              <h3 className="font-bold text-slate-800 dark:text-slate-200 text-lg">Duty Settings</h3>
              <button onClick={() => setEditingDutyIdx(null)} className="p-2 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl transition-colors">
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto space-y-5">
              
              <div>
                <label className="block text-sm font-bold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center justify-between">
                  <span>Ser No <span className="text-red-500 font-extrabold">* (Mandatory)</span></span>
                  <span className="text-xs font-semibold text-indigo-600 dark:text-indigo-400">Total Duties: {matrix ? matrix.length : 1}</span>
                </label>
                <CustomSelect
                  value={editDutySerNo}
                  onChange={e => setEditDutySerNo(Number(e.target.value))}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 text-slate-900 dark:text-slate-100 font-bold cursor-pointer"
                >
                  {matrix && matrix.map((t, i) => (
                    <option key={i + 1} value={i + 1}>
                      {i + 1} {i + 1 === (matrix[editingDutyIdx]?.serNo ?? (editingDutyIdx + 1)) ? '(Current Position)' : `(Move to ${i + 1})`}
                    </option>
                  ))}
                </CustomSelect>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  যেমন: ১ নম্বর পরিবর্তন করে ৩ দিলে ২ এর ডিউটি ১ এ আসবে এবং ৩ এর ডিউটি ২ এ যাবে, বাকি ডিউটি অপরিবর্তিত থাকবে। কোনো ক্রমিক ফাঁকা থাকবে না।
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-sm font-bold text-slate-700 dark:text-slate-300 mb-1.5">Duty Name <span className="text-red-500">*</span></label>
                  <input
                    type="text"
                    value={editDutyName}
                    onChange={e => setEditDutyName(e.target.value)}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 text-slate-900 dark:text-slate-100"
                    placeholder="e.g. Base Security Duty"
                  />
                </div>
                <div className="sm:col-span-1">
                  <label className="block text-sm font-bold text-slate-700 dark:text-slate-300 mb-1.5">Short Name <span className="text-red-500">*</span></label>
                  <input
                    type="text"
                    value={editDutyShortName}
                    onChange={e => setEditDutyShortName(e.target.value)}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 text-slate-900 dark:text-slate-100 font-bold"
                    placeholder="e.g. Sy"
                  />
                </div>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 -mt-3">
                Parade, PT ও Others State-এ এই Short Name দেখানো হবে (Duty On থাকলে <strong>{((editDutyShortName || editDutyName || 'Sy').replace(/\s+(duty|off)$/i, '').trim() || 'Sy')} Duty</strong> এবং Duty Off থাকলে <strong>{((editDutyShortName || editDutyName || 'Sy').replace(/\s+(duty|off)$/i, '').trim() || 'Sy')} Off</strong>)।
              </p>

              <div>
                <label className="block text-sm font-bold text-slate-700 dark:text-slate-300 mb-2">
                  {officeHasFlights ? 'Eligible Flights' : 'Eligible Trades'}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {activeUnitGroups.map(flt => (
                    <label key={flt} className="flex items-center space-x-2 cursor-pointer p-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700">
                      <input 
                        type="checkbox" 
                        checked={editDutyFlights.includes(flt as FlightName)} 
                        onChange={(e) => {
                          const updated = e.target.checked
                            ? [...editDutyFlights, flt as FlightName]
                            : editDutyFlights.filter(f => f !== flt);
                          setEditDutyFlights(updated);
                          if (updated.length === 1) {
                            setEditDutyAllotmentType('equal');
                          }
                        }}
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" 
                      />
                      <span className="text-sm text-slate-700 dark:text-slate-300 font-semibold">{flt}</span>
                    </label>
                  ))}
                </div>
              </div>

              {/* Allotment Type */}
              {editDutyFlights.length === 1 ? (
                <div>
                  <label className="block text-sm font-bold text-slate-700 dark:text-slate-300 mb-2">
                    Allotment Type
                  </label>
                  <div className="p-3 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 flex items-center justify-between">
                    <div>
                      <div className="flex items-center space-x-2">
                        <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                        <span className="text-sm font-bold text-slate-900 dark:text-white">
                          {officeHasFlights ? 'One From Each Flt' : 'One From Each Trade'}
                        </span>
                        <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-amber-200 text-amber-900 dark:bg-amber-800 dark:text-amber-200">
                          Must
                        </span>
                      </div>
                      <p className="text-[11px] text-amber-800 dark:text-amber-300 mt-1 leading-tight">
                        যেহেতু শুধুমাত্র ১টি {officeHasFlights ? 'ফ্লাইট' : 'ট্রেড'} নির্বাচিত ({editDutyFlights[0]}), তাই Allotment Type অবশ্যই <strong>{officeHasFlights ? 'One From Each Flt' : 'One From Each Trade'}</strong> হবে।
                      </p>
                    </div>
                  </div>
                </div>
              ) : editDutyFlights.length >= 2 ? (
                <div>
                  <label className="block text-sm font-bold text-slate-700 dark:text-slate-300 mb-2">
                    Allotment Type
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setEditDutyAllotmentType('ratio')}
                      className={`p-3 rounded-lg border text-left transition-all cursor-pointer ${
                        editDutyAllotmentType === 'ratio'
                          ? 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-500 ring-2 ring-indigo-500'
                          : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <div className="flex items-center space-x-2">
                        <input
                          type="radio"
                          name="editAllotmentType"
                          checked={editDutyAllotmentType === 'ratio'}
                          onChange={() => setEditDutyAllotmentType('ratio')}
                          className="text-indigo-600 focus:ring-indigo-500"
                        />
                        <span className="text-sm font-bold text-slate-800 dark:text-slate-200">As Per Ratio</span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 pl-6 leading-tight">
                        Total duty ÷ Total eligible personnel of {officeHasFlights ? 'flight' : 'trade'}
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setEditDutyAllotmentType('equal')}
                      className={`p-3 rounded-lg border text-left transition-all cursor-pointer ${
                        editDutyAllotmentType === 'equal'
                          ? 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-500 ring-2 ring-indigo-500'
                          : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <div className="flex items-center space-x-2">
                        <input
                          type="radio"
                          name="editAllotmentType"
                          checked={editDutyAllotmentType === 'equal'}
                          onChange={() => setEditDutyAllotmentType('equal')}
                          className="text-indigo-600 focus:ring-indigo-500"
                        />
                        <span className="text-sm font-bold text-slate-800 dark:text-slate-200">
                          {officeHasFlights ? 'One From Each Flt' : 'One From Each Trade'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 pl-6 leading-tight">
                        Total duty ÷ Eligible {officeHasFlights ? 'flights (All flights get same allotment)' : 'trades (All trades get same allotment)'}
                      </p>
                    </button>
                  </div>
                </div>
              ) : null}

              <div>
                <label className="block text-sm font-bold text-slate-700 dark:text-slate-300 mb-2">Eligible Ranks</label>
                <div className="grid grid-cols-4 gap-2">
                  {['MWO', 'SWO', 'WO', 'Sgt', 'Cpl', 'LAC', 'AC-1', 'AC-2'].map(rank => (
                    <label key={rank} className="flex items-center space-x-2 cursor-pointer p-2 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700">
                      <input 
                        type="checkbox" 
                        checked={editDutyRanks.includes(rank as Rank)} 
                        onChange={(e) => {
                          if (e.target.checked) setEditDutyRanks([...editDutyRanks, rank as Rank]);
                          else setEditDutyRanks(editDutyRanks.filter(r => r !== rank));
                        }}
                        className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" 
                      />
                      <span className="text-xs text-slate-700 dark:text-slate-300 font-bold">{rank}</span>
                    </label>
                  ))}
                </div>
              </div>

              {/* State Rules (Parade & PT) */}
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    State Rules (Parade & PT)
                  </label>
                </div>

                {/* Switch 1: On Parade */}
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 flex items-start justify-between gap-3">
                  <div className="flex-1">
                    <div className="flex items-center space-x-2">
                      <span className="text-sm font-bold text-slate-900 dark:text-white">On Parade</span>
                      {editDutyOnParade ? (
                        <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300">
                          Enabled
                        </span>
                      ) : (
                        <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-400">
                          Off
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-snug">
                      ডিউটির দিন <strong>Parade State</strong> এ <span className="text-emerald-600 dark:text-emerald-400 font-semibold">ON Parade</span> থাকবে, কিন্তু <strong>PT State</strong> এ <span className="text-indigo-600 dark:text-indigo-400 font-semibold">On Duty</span> থাকবে।
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={editDutyOnParade}
                    onClick={() => setEditDutyOnParade(!editDutyOnParade)}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none mt-0.5 ${
                      editDutyOnParade ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                        editDutyOnParade ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                {/* Switch 2: Duty Off */}
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 flex flex-col gap-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1">
                      <div className="flex items-center space-x-2">
                        <span className="text-sm font-bold text-slate-900 dark:text-white">Duty Off</span>
                        {editDutyDutyOff ? (
                          <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300">
                            Enabled
                          </span>
                        ) : (
                          <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-400">
                            Off
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-snug">
                        {editDutyDutyOff ? (
                          <>পরের দিন <strong>Parade State</strong> এ <span className="text-amber-600 dark:text-amber-400 font-semibold">Duty Off</span> থাকবে।</>
                        ) : (
                          <>পরের দিন স্বাভাবিক অন প্যারেড থাকবে, কোনো Duty Off প্রযোজ্য হবে না।</>
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={editDutyDutyOff}
                      onClick={() => setEditDutyDutyOff(!editDutyDutyOff)}
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none mt-0.5 ${
                        editDutyDutyOff ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                          editDutyDutyOff ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>

                  {/* Sub-Switch: On PT (Only shown when Duty Off is ON) */}
                  {editDutyDutyOff && (
                    <div className="mt-1 pt-3 border-t border-slate-200 dark:border-slate-700/80 flex items-start justify-between gap-3 pl-2 sm:pl-3 bg-white/60 dark:bg-slate-900/40 p-2.5 rounded-lg border">
                      <div className="flex-1">
                        <div className="flex items-center space-x-2">
                          <span className="text-sm font-bold text-slate-900 dark:text-white">On PT</span>
                          {editDutyOnPt ? (
                            <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300">
                              Enabled
                            </span>
                          ) : (
                            <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-300">
                              Off
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 leading-snug">
                          {editDutyOnPt ? (
                            <>পরের দিন <strong>PT State</strong> এ <span className="text-emerald-600 dark:text-emerald-400 font-semibold">On PT (On Parade)</span> থাকবে।</>
                          ) : (
                            <>পরের দিন <strong>PT State</strong> এ <span className="text-amber-600 dark:text-amber-400 font-semibold">Duty Off</span> দেখাবে।</>
                          )}
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={editDutyOnPt}
                        onClick={() => setEditDutyOnPt(!editDutyOnPt)}
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none mt-0.5 ${
                          editDutyOnPt ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                            editDutyOnPt ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                  )}
                </div>
              </div>

            </div>
            <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex justify-between items-center bg-slate-50 dark:bg-slate-800/50 rounded-b-2xl">
              <button 
                onClick={() => {
                  setDeleteConfirmIdx(editingDutyIdx);
                  setEditingDutyIdx(null);
                }} 
                className="px-4 py-2 text-sm font-bold text-red-600 hover:bg-red-50 dark:hover:bg-red-900/30 rounded-xl transition-colors flex items-center space-x-2"
              >
                <Trash className="w-4 h-4" />
                <span>Delete Duty</span>
              </button>
              
              <div className="flex space-x-3">
                <button onClick={() => setEditingDutyIdx(null)} className="px-4 py-2 text-sm font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl transition-colors">
                  Cancel
                </button>
                <button 
                  onClick={() => {
                    if (!editDutyName.trim()) return;
                    if (editDutySerNo === '' || isNaN(Number(editDutySerNo))) {
                      alert('Ser No is mandatory. Please choose a valid serial number.');
                      return;
                    }
                    if (matrix && editingDutyIdx !== null && onMatrixChange) {
                      const currentTable = matrix[editingDutyIdx];
                      const targetSerNo = Number(editDutySerNo);

                      // Sort current list by serNo to ensure clean 1..N order
                      const sorted = [...matrix].sort((a, b) => (Number(a.serNo) || 0) - (Number(b.serNo) || 0));
                      const fromIndex = sorted.findIndex(t => t.id === currentTable.id);
                      const toIndex = Math.max(0, Math.min(sorted.length - 1, targetSerNo - 1));

                      if (fromIndex !== -1 && fromIndex !== toIndex) {
                        const [moved] = sorted.splice(fromIndex, 1);
                        sorted.splice(toIndex, 0, moved);
                      }

                      const finalAllotmentType: AllotmentType = editDutyFlights.length === 1 ? 'equal' : editDutyAllotmentType;
                      const allotmentTypeChanged = currentTable.allotmentType !== finalAllotmentType;

                      // Update the edited duty's details
                      const targetItem = sorted.find(t => t.id === currentTable.id);
                      if (targetItem) {
                        const cleanedShortName = (editDutyShortName.trim() || getDefaultDutyShortName({ ...targetItem, title: editDutyName, shortName: undefined }))
                          .replace(/\s+(duty|off)$/i, '')
                          .trim();
                        targetItem.title = editDutyName;
                        targetItem.shortName = cleanedShortName || getDefaultDutyShortName(targetItem);
                        targetItem.eligibleFlights = editDutyFlights;
                        targetItem.eligibleRanks = editDutyRanks;
                        targetItem.allotmentType = finalAllotmentType;
                        targetItem.onParadeOnDutyDay = editDutyOnParade;
                        targetItem.dutyOffNextDay = editDutyDutyOff;
                        targetItem.onPtNextDay = editDutyDutyOff ? editDutyOnPt : false;
                        if (allotmentTypeChanged) {
                          delete targetItem.flightTargets;
                        }

                        // Also update custom duties if applicable
                        try {
                          const customDuties = getCustomDuties();
                          const cMatch = customDuties.find(cd => cd.code === targetItem.dutyCode || cd.code === targetItem.id);
                          if (cMatch) {
                            cMatch.name = editDutyName;
                            cMatch.shortName = targetItem.shortName;
                            cMatch.onParadeOnDutyDay = editDutyOnParade;
                            cMatch.dutyOffNextDay = editDutyDutyOff;
                            cMatch.onPtNextDay = editDutyDutyOff ? editDutyOnPt : false;
                            saveCustomDuties(customDuties);
                          }
                        } catch {}
                      }

                      // Re-assign contiguous serNo: 1, 2, ..., N (kono ser faka thakbe na)
                      sorted.forEach((d, idx) => {
                        d.serNo = idx + 1;
                      });

                      saveDutyMatrix(sorted, { targetDate });
                      onMatrixChange(sorted);
                    }
                    setEditingDutyIdx(null);
                  }}
                  disabled={!editDutyName.trim() || editDutySerNo === ''}
                  className="px-4 py-2 text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed shadow-md rounded-xl transition-colors"
                >
                  Save Changes
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Nominal Roll Custom Disposal Portal Dropdown */}
      {openDropdownAirmanId && dropdownAnchor && typeof document !== 'undefined' && createPortal(
        <>
          <div
            className="fixed inset-0 z-[65] bg-transparent"
            onClick={(e) => {
              e.stopPropagation();
              setOpenDropdownAirmanId(null);
              setDropdownAnchor(null);
              setIsAddingInlineCustom(false);
              setInlineCustomInput('');
            }}
          />
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              right: Math.max(8, window.innerWidth - dropdownAnchor.right),
              ...(dropdownAnchor.openUp
                ? { bottom: Math.max(8, window.innerHeight - dropdownAnchor.top + 4) }
                : { top: Math.min(window.innerHeight - 100, dropdownAnchor.bottom + 4) }),
              minWidth: Math.max(isAddingInlineCustom ? 290 : 230, dropdownAnchor.width),
            }}
            className="fixed z-[68] max-w-[320px] bg-white dark:bg-[#131b2e] border border-slate-200 dark:border-slate-700/90 rounded-xl shadow-2xl overflow-hidden flex flex-col animate-fadeIn"
          >
            <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
              {STANDARD_DISPOSALS.map((opt) => {
                const isActiveOpt = dropdownAnchor.currentVal === opt;
                return (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => {
                      saveAndSyncDisposals({ ...disposals, [dropdownAnchor.airmanId]: opt });
                      setOpenDropdownAirmanId(null);
                      setDropdownAnchor(null);
                      setIsAddingInlineCustom(false);
                      setInlineCustomInput('');
                    }}
                    className={`w-full text-left px-3 py-2 text-xs font-semibold flex items-center justify-between transition-colors cursor-pointer ${
                      isActiveOpt
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-700 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <span className="truncate">{opt}</span>
                    {isActiveOpt && <Check className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                );
              })}

              {(() => {
                const customItems = Array.from(
                  new Set([
                    ...savedCustomList.filter((item) => !STANDARD_DISPOSALS.includes(item)),
                    ...(dropdownAnchor.currentVal && !STANDARD_DISPOSALS.includes(dropdownAnchor.currentVal)
                      ? [dropdownAnchor.currentVal]
                      : []),
                  ])
                );
                if (customItems.length === 0) return null;
                return customItems.map((item) => {
                  const isActiveCustom = dropdownAnchor.currentVal === item;
                  return (
                    <div
                      key={`custom-opt-${item}`}
                      className={`flex items-center justify-between gap-2 px-3 py-2 text-xs font-semibold transition-colors ${
                        isActiveCustom
                          ? 'bg-amber-500/15 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300'
                          : 'text-amber-600 dark:text-amber-400 hover:bg-amber-50/70 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => {
                            saveCustomDisposal(item);
                            saveAndSyncDisposals({ ...disposals, [dropdownAnchor.airmanId]: item });
                            setOpenDropdownAirmanId(null);
                            setDropdownAnchor(null);
                            setIsAddingInlineCustom(false);
                            setInlineCustomInput('');
                          }}
                          className="text-left truncate cursor-pointer hover:underline"
                        >
                          {item}
                        </button>
                        <button
                          type="button"
                          title={`Remove ${item}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenDropdownAirmanId(null);
                            setDropdownAnchor(null);
                            setIsAddingInlineCustom(false);
                            setInlineCustomInput('');
                            setDeletingCustomItem(item);
                          }}
                          className="p-0.5 rounded text-slate-400 hover:text-rose-500 dark:text-slate-400 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors shrink-0 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                      {isActiveCustom && <Check className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />}
                    </div>
                  );
                });
              })()}
            </div>

            <div className="border-t border-slate-200 dark:border-slate-700/80 bg-slate-50/80 dark:bg-[#0f1628]">
              {isAddingInlineCustom ? (
                <div className="p-2 flex items-center gap-1.5">
                  <input
                    autoFocus
                    type="text"
                    value={inlineCustomInput}
                    onChange={(e) => setInlineCustomInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddInlineCustomDisposal();
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        setIsAddingInlineCustom(false);
                        setInlineCustomInput('');
                      }
                    }}
                    placeholder="Custom disposal name..."
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-slate-800/90 border border-emerald-500/80 dark:border-emerald-500 rounded-lg text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                  />
                  <button
                    type="button"
                    disabled={!inlineCustomInput.trim()}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleAddInlineCustomDisposal();
                    }}
                    className="px-2.5 py-1.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed text-white rounded-lg shadow-xs transition-colors cursor-pointer shrink-0"
                  >
                    Add
                  </button>
                  <button
                    type="button"
                    title="Cancel"
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsAddingInlineCustom(false);
                      setInlineCustomInput('');
                    }}
                    className="p-1.5 rounded-lg bg-slate-200 dark:bg-slate-700/80 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setInlineCustomInput('');
                    setIsAddingInlineCustom(true);
                  }}
                  className="w-full px-3 py-2 text-xs flex items-center justify-between gap-2 hover:bg-emerald-50/70 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-1.5 font-bold text-emerald-600 dark:text-emerald-400">
                    <Plus className="w-3.5 h-3.5" />
                    <span>Custom</span>
                  </span>
                  <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500">
                    + Add custom disposal
                  </span>
                </button>
              )}
            </div>
          </div>
        </>,
        document.body
      )}

      {/* Custom Disposal (Others) Modal */}
      {customModalAirman && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 animate-fadeIn">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 max-w-sm w-full shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Disposal (Others)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {formatAirmanName(customModalAirman.rank)} {customModalAirman.name} ({customModalAirman.flightName})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCustomModalAirman(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Custom Disposal নাম লিখুন:
              </label>
              <input
                autoFocus
                type="text"
                value={customInput}
                onChange={(e) => setCustomInput(e.target.value)}
                placeholder="যেমন: Hospital, Special Duty, Escort..."
                className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800/80 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 transition-all"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSaveCustomDisposal();
                  }
                }}
              />
            </div>

            {savedCustomList.filter(item => !STANDARD_DISPOSALS.includes(item)).length > 0 && (
              <div>
                <div className="text-[11px] font-semibold text-slate-400 mb-1.5">পূর্বের সংরক্ষিত তালিকা:</div>
                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                  {savedCustomList
                    .filter(item => !STANDARD_DISPOSALS.includes(item))
                    .map(item => (
                      <div
                        key={item}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-xs rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                      >
                        <button
                          type="button"
                          onClick={() => setCustomInput(item)}
                          className="text-slate-700 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-300 font-medium cursor-pointer"
                        >
                          {item}
                        </button>
                        <button
                          type="button"
                          title={`Remove ${item}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeletingCustomItem(item);
                          }}
                          className="text-slate-400 hover:text-red-500 rounded p-0.5 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setCustomModalAirman(null)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
              >
                বাতিল (Cancel)
              </button>
              <button
                type="button"
                onClick={handleSaveCustomDisposal}
                className="px-4 py-1.5 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl shadow-sm transition-colors cursor-pointer"
              >
                সংরক্ষণ করুন (Save)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Custom Disposal Confirmation Modal */}
      {deletingCustomItem && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 animate-fadeIn">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 max-w-sm w-full shadow-2xl space-y-4">
            <div className="flex items-center space-x-3">
              <div className="w-10 h-10 rounded-full bg-red-100 dark:bg-red-950/50 flex items-center justify-center text-red-600 dark:text-red-400 shrink-0">
                <Trash className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  কাস্টম ডিসপোজাল মুছে ফেলতে চান?
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  "{deletingCustomItem}" অপশনটি তালিকা থেকে স্থায়ীভাবে মুছে ফেলা হবে এবং এটি আর ফিরে আসবে না।
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setDeletingCustomItem(null)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
              >
                বাতিল (Cancel)
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteCustomItem}
                className="px-4 py-1.5 text-xs font-bold bg-red-600 hover:bg-red-700 text-white rounded-xl shadow-sm transition-colors cursor-pointer"
              >
                মুছে ফেলুন (Remove)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Supabase RLS Permission Helper Modal */}
      {showRlsModal && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4 animate-fadeIn">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 max-w-lg w-full shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center space-x-2 text-amber-600 dark:text-amber-400">
                <AlertCircle className="w-5 h-5" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Enable Cloud Sync Permission (Supabase RLS)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowRlsModal(false)}
                className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Supabase-এ নতুন তৈরি করা <code className="px-1.5 py-0.5 bg-slate-100 dark:bg-slate-800 rounded font-mono font-bold text-indigo-600 dark:text-indigo-400">&quot;All Duty &amp; Daily Quota&quot;</code> টেবিলে ডিফল্টভাবে Row Level Security (RLS) সক্রিয় থাকায় অ্যাপ থেকে সরাসরি ডেটা সিঙ্ক করা ব্লক হচ্ছে।
            </p>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                নিচের SQL কমান্ডটি Supabase SQL Editor-এ রান করুন:
              </label>
              <div className="relative bg-slate-950 text-slate-100 rounded-xl p-3 font-mono text-xs border border-slate-800 select-all">
                <code>ALTER TABLE &quot;All Duty &amp; Daily Quota&quot; DISABLE ROW LEVEL SECURITY;</code>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText('ALTER TABLE "All Duty & Daily Quota" DISABLE ROW LEVEL SECURITY;');
                    setHasCopiedSql(true);
                    setTimeout(() => setHasCopiedSql(false), 2500);
                  }}
                  className="absolute right-2 top-2 px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-white rounded-lg text-[11px] font-bold flex items-center space-x-1 transition-colors cursor-pointer"
                >
                  {hasCopiedSql ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{hasCopiedSql ? 'Copied!' : 'Copy SQL'}</span>
                </button>
              </div>
            </div>

            <div className="pt-2 flex items-center justify-end space-x-2">
              <button
                type="button"
                onClick={() => setShowRlsModal(false)}
                className="px-4 py-2 text-xs font-bold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
              >
                বন্ধ করুন (Close)
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowRlsModal(false);
                  handleCloudSync();
                }}
                className="px-4 py-2 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl shadow-sm transition-colors cursor-pointer flex items-center space-x-1"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>রান করেছি, পুনরায় সিঙ্ক করুন (Retry Sync)</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

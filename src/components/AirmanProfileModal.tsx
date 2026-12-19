import { DateNavigator } from './DateNavigator';
import React, { useState, useEffect, useMemo } from 'react';
import { Airman, DutyAssignment } from '../types';
import { X, Shield, Phone, MapPin, Award, Calendar, FileText, User, Filter, Printer, Clock, Settings, Trash2, Check, RefreshCw, AlertCircle, ShoppingBag, CreditCard, Mail, Lock, Pencil } from 'lucide-react';
import { DUTY_TYPE_MAP } from '../data/dutyTypes';
import { INITIAL_AIRMEN } from '../data/initialAirmen';
import { isDefault155UasuOffice } from '../firebase';
import { matchAirmanId } from '../utils/airmanDisposalHelper';

const resolveImageUrl = (url?: string | null): string => {
  if (!url || typeof url !== 'string') return '';
  const cleaned = url.trim();
  const driveMatch = cleaned.match(/drive\.google\.com\/(?:file\/d\/([a-zA-Z0-9_-]+)|.*[?&]id=([a-zA-Z0-9_-]+))/);
  if (driveMatch) {
    const fileId = driveMatch[1] || driveMatch[2];
    if (fileId) return `https://lh3.googleusercontent.com/d/${fileId}`;
  }
  return cleaned;
};

const parseTxDateToIso = (dateStr: string): string => {
  if (!dateStr) return '';
  const bengaliDigits = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
  let normalized = dateStr;
  bengaliDigits.forEach((d, i) => {
    normalized = normalized.split(d).join(String(i));
  });
  if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    return normalized;
  }
  const parts = normalized.split(/[\/\-\.]/);
  if (parts.length === 3) {
    if (parts[0].length === 4) {
      return `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`;
    } else {
      const day = parts[0].padStart(2, '0');
      const month = parts[1].padStart(2, '0');
      const year = parts[2].length === 2 ? `20${parts[2]}` : parts[2];
      return `${year}-${month}-${day}`;
    }
  }
  return dateStr;
};

import { formatRank, formatAirmanName } from '../utils/rankFormatter';
interface AirmanProfileModalProps {
  variant?: "nominal" | "biodata";
  airman: Airman;
  onClose: () => void;
  onEditAirman?: (airman: Airman) => void;
  onRemoveAirman?: (airmanId: string) => void;
  role?: string;
  initialTab?: 'profile' | 'history';
  initialCategory?: string;
  historyOnly?: boolean;
  allowEditDelete?: boolean;
  canteenOnly?: boolean;
  initialYear?: number;
}

const presetLocations = ['AIR HQ', 'BAF AKR', 'BAF BSR', 'BAF MTR', 'BAF CXB', 'BAF SMD'];

const DEPLOYMENT_DUTY_CODES = ['ATT', 'BAKE_N_BITE', 'CANTEEN', 'DEPLOYMENT'];

const parseIsoToUtcMs = (dateStr: string): number => {
  const [y, m, d] = (dateStr || '').split('-').map(Number);
  return Date.UTC(y || 1970, (m || 1) - 1, d || 1);
};

const addDaysToIso = (dateStr: string, offsetDays: number): string => {
  const [y, m, d] = (dateStr || '').split('-').map(Number);
  const dt = new Date(Date.UTC(y || 1970, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + offsetDays);
  return dt.toISOString().split('T')[0];
};

const getGroupBucket = (dutyCode?: string): string => {
  if (!dutyCode) return '';
  if (dutyCode === 'LEAVE') return 'LEAVE';
  if (dutyCode === 'TDY') return 'TDY';
  if (DEPLOYMENT_DUTY_CODES.includes(dutyCode)) return 'DEPL';
  return dutyCode;
};

const getBestGroupNote = (group: DutyAssignment[]): string => {
  let best = '';
  for (const item of group) {
    const n = (item?.notes || '').trim();
    if (!n) continue;
    if (!best) {
      best = n;
    } else if (/f-295/i.test(n) && !/f-295/i.test(best)) {
      best = n;
    } else if (n.length > best.length && !/f-295/i.test(best)) {
      best = n;
    }
  }
  return best;
};

export const AirmanProfileModal: React.FC<AirmanProfileModalProps> = ({ airman, onClose, onEditAirman, onRemoveAirman, role, initialTab = 'profile', initialCategory = 'ALL', historyOnly = false, allowEditDelete = false, variant = "nominal", canteenOnly = false, initialYear }) => {
  const normalizedInitialCategory = initialCategory === 'ATT' ? 'DEPL' : initialCategory;
  const canEditRows = Boolean(allowEditDelete) && role !== 'USER';
  const shouldDefaultFullYear = Boolean(
    initialYear ||
    (historyOnly && ['LEAVE', 'TDY', 'DEPL'].includes(normalizedInitialCategory))
  );
  const defaultTargetYear = initialYear || new Date().getFullYear();

  const initialAirman = useMemo(() => {
    if (!isDefault155UasuOffice()) return undefined;
    const cleanBd = (airman.bdNo || '').replace(/^BD\/?/i, '').trim();
    return INITIAL_AIRMEN.find((a) => (a.bdNo || '').replace(/^BD\/?/i, '').trim() === cleanBd);
  }, [airman.bdNo]);

  const effectiveFullName = airman.fullName || initialAirman?.fullName || airman.name;
  const effectiveFlight = airman.flightName || initialAirman?.flightName || 'General';
  const effectiveEmail = (airman as any).email || (airman as any).gmail || initialAirman?.email;

  const [activeTab, setActiveTab] = useState<'history' | 'profile'>(historyOnly ? 'history' : initialTab);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [fromDate, setFromDate] = useState<string>(() => {
    if (shouldDefaultFullYear) {
      return `${defaultTargetYear}-01-01`;
    }
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    return `${y}-${m}-01`;
  });
  const [toDate, setToDate] = useState<string>(() => {
    if (shouldDefaultFullYear) {
      return `${defaultTargetYear}-12-31`;
    }
    const d = new Date();
    const y = d.getFullYear();
    const lastDay = new Date(y, d.getMonth() + 1, 0).getDate();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    return `${y}-${m}-${lastDay}`;
  });
  const [assignments, setAssignments] = useState<DutyAssignment[]>([]);
  const [canteenTransactions, setCanteenTransactions] = useState<any[]>([]);
  const [canteenMemberData, setCanteenMemberData] = useState<any>((airman as any)?.canteenMember || null);
  const [loading, setLoading] = useState<boolean>(false);
  
  const [categoryFilter, setCategoryFilter] = useState<string>(canteenOnly ? 'ALL_CANTEEN' : normalizedInitialCategory);
  
  const [editingGroup, setEditingGroup] = useState<DutyAssignment[] | null>(null);
  const [showDeleteGroupConfirm, setShowDeleteGroupConfirm] = useState<boolean>(false);
  const [editFromDate, setEditFromDate] = useState<string>('');
  const [editToDate, setEditToDate] = useState<string>('');
  const [editNotes, setEditNotes] = useState<string>('');
  const [editTdyDestination, setEditTdyDestination] = useState<string>('');
  const [editTdyCustomDestination, setEditTdyCustomDestination] = useState<string>('');
  const [editTdyRemarks, setEditTdyRemarks] = useState<string>('');

  const [editLeaveType, setEditLeaveType] = useState<string>('Casual');

  const [editIncludeF295, setEditIncludeF295] = useState<boolean>(false);
  const [editF295Option, setEditF295Option] = useState<'2' | '3' | 'custom'>('2');
  const [editF295CustomDays, setEditF295CustomDays] = useState<number>(0);


  const [editDepLocation, setEditDepLocation] = useState<string>('');
  const [editDepCustomLocation, setEditDepCustomLocation] = useState<string>('');
  const [editDepRemarks, setEditDepRemarks] = useState<string>('');

  const presetDeployLocations = ['Canteen', 'Bake & Bite'];
  const [savingEdit, setSavingEdit] = useState<boolean>(false);
  const [deletingGroup, setDeletingGroup] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');
  
  const [refreshKey, setRefreshKey] = useState<number>(0);

  const [editSelectedPresetDays, setEditSelectedPresetDays] = useState<number | null>(null);
  const [editCustomLeaveDays, setEditCustomLeaveDays] = useState<number>(1);
  const [editIsCustomPresetActive, setEditIsCustomPresetActive] = useState<boolean>(false);
  const [editTdyPresetDays, setEditTdyPresetDays] = useState<number | null>(null);
  const [editDepPresetDays, setEditDepPresetDays] = useState<number | null>(null);

  const editLeaveDurationDays = useMemo(() => {
    if (!editFromDate || !editToDate) return 0;
    const diff = Math.round((parseIsoToUtcMs(editToDate) - parseIsoToUtcMs(editFromDate)) / (1000 * 3600 * 24)) + 1;
    return Math.max(0, diff);
  }, [editFromDate, editToDate]);

  useEffect(() => {
    if (editingGroup && editingGroup[0].dutyCode === 'LEAVE') {
      if (editLeaveDurationDays > 10 && editLeaveType === 'Casual') {
        setEditLeaveType('Annual');
      } else if (editLeaveDurationDays <= 10 && !['Sick', 'Recreation', 'Annual', 'Casual'].includes(editLeaveType)) {
        setEditLeaveType('Casual');
      }
    }
  }, [editLeaveDurationDays, editingGroup, editLeaveType]);

  const getEditF295Days = (checked: boolean, opt: string, customVal: number) => {
    return checked ? (opt === '2' ? 2 : opt === '3' ? 3 : customVal) : 0;
  };

  const updateEditToDateWithBase = (baseDays: number, f295Days: number) => {
    if (editFromDate) {
      setEditToDate(addDaysToIso(editFromDate, Math.max(1, baseDays + f295Days) - 1));
    }
  };

  const handleEditPresetToggle = (days: number) => {
    if (editSelectedPresetDays === days) {
      setEditSelectedPresetDays(null);
      setEditToDate(editFromDate);
    } else {
      setEditSelectedPresetDays(days);
      setEditIsCustomPresetActive(false);
      updateEditToDateWithBase(days, getEditF295Days(editIncludeF295, editF295Option, editF295CustomDays));
    }
  };

  const handleEditCustomLeaveDaysChange = (days: number) => {
    setEditCustomLeaveDays(days);
    setEditSelectedPresetDays(null);
    setEditIsCustomPresetActive(true);
    updateEditToDateWithBase(days, getEditF295Days(editIncludeF295, editF295Option, editF295CustomDays));
  };

  const handleEditF295Toggle = (checked: boolean) => {
    setEditIncludeF295(checked);
    let currentCustom = editF295CustomDays;
    if (checked && editF295Option === 'custom' && editF295CustomDays === 0) {
      currentCustom = 1;
      setEditF295CustomDays(1);
    }
    
    if (editSelectedPresetDays !== null) {
      updateEditToDateWithBase(editSelectedPresetDays, getEditF295Days(checked, editF295Option, currentCustom));
    } else if (editIsCustomPresetActive) {
      updateEditToDateWithBase(editCustomLeaveDays, getEditF295Days(checked, editF295Option, currentCustom));
    } else {
      const oldF295 = getEditF295Days(editIncludeF295, editF295Option, editF295CustomDays);
      const base = Math.max(1, editLeaveDurationDays - oldF295);
      updateEditToDateWithBase(base, getEditF295Days(checked, editF295Option, currentCustom));
    }
  };

  const handleEditF295OptionChange = (opt: '2' | '3' | 'custom', customVal?: number) => {
    setEditF295Option(opt);
    let currentCustom = editF295CustomDays;
    if (opt === 'custom') {
      currentCustom = customVal ?? Math.max(1, editF295CustomDays);
      setEditF295CustomDays(currentCustom);
    }
    
    if (editSelectedPresetDays !== null) {
      updateEditToDateWithBase(editSelectedPresetDays, getEditF295Days(editIncludeF295, opt, currentCustom));
    } else if (editIsCustomPresetActive) {
      updateEditToDateWithBase(editCustomLeaveDays, getEditF295Days(editIncludeF295, opt, currentCustom));
    } else {
      const oldF295 = getEditF295Days(editIncludeF295, editF295Option, editF295CustomDays);
      const base = Math.max(1, editLeaveDurationDays - oldF295);
      updateEditToDateWithBase(base, getEditF295Days(editIncludeF295, opt, currentCustom));
    }
  };

  const editModalDaysCalc = useMemo(() => {
    const f295Extra = editIncludeF295 ? (editF295Option === '2' ? 2 : editF295Option === '3' ? 3 : editF295CustomDays) : 0;
    
    if (!editFromDate || !editToDate) return { grossDays: 0, netLeaveDays: 0, f295Days: 0, totalCalendarDays: 0 };
    const gross = Math.max(0, Math.round((parseIsoToUtcMs(editToDate) - parseIsoToUtcMs(editFromDate)) / (1000 * 3600 * 24)) + 1);
    return {
      grossDays: gross,
      netLeaveDays: Math.max(0, gross - f295Extra),
      f295Days: f295Extra,
      totalCalendarDays: gross
    };
  }, [editFromDate, editToDate, editIncludeF295, editF295Option, editF295CustomDays]);

  useEffect(() => {
    const handleUpdate = () => setRefreshKey(k => k + 1);
    window.addEventListener('baf_state_updated', handleUpdate);
    return () => window.removeEventListener('baf_state_updated', handleUpdate);
  }, []);

  // Helper to determine exact leave breakdown type (Annual Leave, Casual Leave, Recreation Leave, Sick Leave)
  const getLeaveBreakdownInfo = (group: DutyAssignment[]) => {
    const first = group[0];
    const spanLength = group.length;
    const isSpanAnnual = spanLength > 7;

    let combinedNotes = '';
    group.forEach((a) => {
      if (a.notes) combinedNotes += ' ' + a.notes;
    });
    const notesLower = combinedNotes.toLowerCase();

    const hasRecreation = notesLower.includes('recreation') || notesLower.includes('(rl)') || notesLower.includes(' rl') || notesLower.includes('rec leave');
    const hasCasual = notesLower.includes('casual') || notesLower.includes('(cl)') || notesLower.includes(' cl');
    const hasAnnual = notesLower.includes('annual') || notesLower.includes('(al)') || notesLower.includes(' al');
    const hasSick = notesLower.includes('sick');

    let leaveType = 'Casual Leave';
    let badgeBg = 'bg-sky-50 dark:bg-sky-950/60';
    let badgeText = 'text-sky-700 dark:text-sky-300';
    let badgeBorder = 'border-sky-300 dark:border-sky-800';

    if (hasSick) {
      leaveType = 'Sick Leave';
      badgeBg = 'bg-rose-50 dark:bg-rose-950/60';
      badgeText = 'text-rose-700 dark:text-rose-300';
      badgeBorder = 'border-rose-300 dark:border-rose-800';
    } else if (hasRecreation) {
      leaveType = 'Recreation Leave';
      badgeBg = 'bg-indigo-50 dark:bg-indigo-950/60';
      badgeText = 'text-indigo-700 dark:text-indigo-300';
      badgeBorder = 'border-indigo-300 dark:border-indigo-800';
    } else if (hasAnnual || isSpanAnnual) {
      leaveType = 'Annual Leave';
      badgeBg = 'bg-amber-50 dark:bg-amber-950/60';
      badgeText = 'text-amber-700 dark:text-amber-300';
      badgeBorder = 'border-amber-300 dark:border-amber-800';
    } else if (hasCasual) {
      leaveType = 'Casual Leave';
      badgeBg = 'bg-sky-50 dark:bg-sky-950/60';
      badgeText = 'text-sky-700 dark:text-sky-300';
      badgeBorder = 'border-sky-300 dark:border-sky-800';
    } else {
      leaveType = spanLength > 7 ? 'Annual Leave' : 'Casual Leave';
      badgeBg = spanLength > 7 ? 'bg-amber-50 dark:bg-amber-950/60' : 'bg-sky-50 dark:bg-sky-950/60';
      badgeText = spanLength > 7 ? 'text-amber-700 dark:text-amber-300' : 'text-sky-700 dark:text-sky-300';
      badgeBorder = spanLength > 7 ? 'border-amber-300 dark:border-amber-800' : 'border-sky-300 dark:border-sky-800';
    }

    const bestNote = getBestGroupNote(group);
    let cleanNote = bestNote
      .replace(/\(F-295:\s*\d+\s*Free Days\)/gi, '')
      .replace(/^(Annual|Casual|Recreation|Sick)?\s*Leave\s*:?\s*/i, '')
      .trim();

    const f295Match = combinedNotes.match(/f-295:\s*(\d+)/i);
    let f295Text = '';
    if (f295Match) {
      f295Text = `(F-295: ${f295Match[1]} Free Days)`;
    }

    return { leaveType, badgeBg, badgeText, badgeBorder, cleanNote, f295Text };
  };

  const handleGroupClick = (group: DutyAssignment[]) => {
    if (!canEditRows || group.length === 0) return;
    setEditingGroup(group);
    setEditFromDate(group[0].date);
    setEditToDate(group[group.length - 1].date);

    // Reset preset toggles so both From & To dates remain visible & editable with pre-filled dates
    setEditSelectedPresetDays(null);
    setEditIsCustomPresetActive(false);
    setEditTdyPresetDays(null);
    setEditDepPresetDays(null);

    const rawNotes = getBestGroupNote(group);
    const combinedNotes = group.map((a) => a.notes || '').join(' ');
    setEditNotes(rawNotes);

    const bucket = getGroupBucket(group[0].dutyCode);

    if (bucket === 'TDY') {
      let dest = 'Custom';
      let customDest = rawNotes;
      let rem = '';
      let matched = false;
      for (const loc of presetLocations) {
        if (rawNotes.toLowerCase().startsWith(loc.toLowerCase())) {
          dest = loc;
          customDest = '';
          const remainder = rawNotes.substring(loc.length).trim();
          rem = remainder.startsWith('-') ? remainder.substring(1).trim() : remainder;
          matched = true;
          break;
        }
      }
      if (!matched && rawNotes.includes('-')) {
        const parts = rawNotes.split('-');
        customDest = parts[0].trim();
        rem = parts.slice(1).join('-').trim();
      }
      setEditTdyDestination(dest);
      setEditTdyCustomDestination(customDest);
      setEditTdyRemarks(rem);
    } else if (bucket === 'LEAVE') {
      const info = getLeaveBreakdownInfo(group);
      let type = 'Casual';
      if (info.leaveType === 'Annual Leave') type = 'Annual';
      else if (info.leaveType === 'Sick Leave') type = 'Sick';
      else if (info.leaveType === 'Recreation Leave') type = 'Recreation';
      setEditLeaveType(type);

      const f295Match = combinedNotes.match(/f-295:\s*(\d+)/i);
      let f295DaysParsed = 0;
      if (f295Match && f295Match[1]) {
        setEditIncludeF295(true);
        const days = parseInt(f295Match[1], 10);
        f295DaysParsed = days;
        if (days === 2) {
          setEditF295Option('2');
        } else if (days === 3) {
          setEditF295Option('3');
        } else {
          setEditF295Option('custom');
          setEditF295CustomDays(days);
        }
      } else {
        setEditIncludeF295(false);
        setEditF295Option('2');
        setEditF295CustomDays(0);
      }
      setEditCustomLeaveDays(Math.max(1, group.length - f295DaysParsed));
    } else if (bucket === 'DEPL') {
      const hasCanteenCode = group.some((a) => a.dutyCode === 'CANTEEN');
      const hasBakeCode = group.some((a) => a.dutyCode === 'BAKE_N_BITE');
      const effectiveRaw = rawNotes || (hasCanteenCode ? 'Canteen' : hasBakeCode ? 'Bake & Bite' : '');

      let dest = 'Custom';
      let customDest = effectiveRaw;
      let rem = '';
      let matched = false;
      for (const loc of presetDeployLocations) {
        if (effectiveRaw.toLowerCase().startsWith(loc.toLowerCase())) {
          dest = loc;
          customDest = '';
          const remainder = effectiveRaw.substring(loc.length).trim();
          rem = remainder.startsWith('-') ? remainder.substring(1).trim() : remainder;
          matched = true;
          break;
        }
      }
      if (!matched && hasCanteenCode && !effectiveRaw) {
        dest = 'Canteen';
        customDest = '';
      } else if (!matched && hasBakeCode && !effectiveRaw) {
        dest = 'Bake & Bite';
        customDest = '';
      } else if (!matched && effectiveRaw.includes('-')) {
        const parts = effectiveRaw.split('-');
        customDest = parts[0].trim();
        rem = parts.slice(1).join('-').trim();
      }
      setEditDepLocation(dest);
      setEditDepCustomLocation(customDest);
      setEditDepRemarks(rem);
    }

    setErrorMsg('');
  };

  const handleSaveEdit = async () => {
    if (!editingGroup || editingGroup.length === 0) return;

    if (!editFromDate || !editToDate || editFromDate > editToDate) {
      setErrorMsg('Please select a valid From Date and To Date.');
      return;
    }

    const bucket = getGroupBucket(editingGroup[0].dutyCode);
    let finalNotes = editNotes;
    let finalDutyCode = editingGroup[0].dutyCode;

    if (bucket === 'TDY') {
      const destToUse = (editTdyDestination === 'Custom' ? editTdyCustomDestination : editTdyDestination).trim();
      if (!destToUse) {
        setErrorMsg('Please select or enter a destination.');
        return;
      }
      finalNotes = destToUse;
      finalDutyCode = 'TDY';
    } else if (bucket === 'LEAVE') {
      // Final notes will be computed after merging overlapping/adjacent leave groups
      finalDutyCode = 'LEAVE';
    } else if (bucket === 'DEPL') {
      const destToUse = (editDepLocation === 'Custom' ? editDepCustomLocation : editDepLocation).trim();
      if (!destToUse) {
        setErrorMsg('Please select or enter a deployment location.');
        return;
      }
      finalNotes = destToUse;
      finalDutyCode =
        destToUse.toLowerCase() === 'canteen'
          ? 'CANTEEN'
          : destToUse.toLowerCase().includes('bake')
          ? 'BAKE_N_BITE'
          : 'DEPLOYMENT';
    }

    setSavingEdit(true);
    setErrorMsg('');
    try {
      const origFrom = editingGroup[0].date;
      const origTo = editingGroup[editingGroup.length - 1].date;
      const editingDateSet = new Set(editingGroup.map((a) => a.date));

      let mergedFrom = editFromDate;
      let mergedTo = editToDate;
      const monthAssignmentsCache = new Map<string, DutyAssignment[]>();

      const getMonthsBetween = (startIso: string, endIso: string): string[] => {
        const resMonths: string[] = [];
        const [sy, sm] = startIso.slice(0, 7).split('-').map(Number);
        const [ey, em] = endIso.slice(0, 7).split('-').map(Number);
        let cy = sy;
        let cm = sm;
        while (cy < ey || (cy === ey && cm <= em)) {
          resMonths.push(`${cy}-${String(cm).padStart(2, '0')}`);
          cm++;
          if (cm > 12) {
            cm = 1;
            cy++;
          }
          if (resMonths.length > 24) break;
        }
        return resMonths;
      };

      const ensureMonthsLoaded = async (startIso: string, endIso: string) => {
        const mList = getMonthsBetween(startIso, endIso);
        const missing = mList.filter((m) => !monthAssignmentsCache.has(m));
        if (missing.length === 0) return;
        await Promise.all(
          missing.map(async (mKey) => {
            try {
              const r = await fetch(`/api/roster?month=${mKey}`);
              if (!r.ok) {
                monthAssignmentsCache.set(mKey, []);
                return;
              }
              const data = await r.json();
              const rawList: DutyAssignment[] = Array.isArray(data?.assignments)
                ? data.assignments
                : Array.isArray(data)
                ? data
                : [];
              const mine = rawList.filter(
                (a) =>
                  a &&
                  a.date &&
                  getGroupBucket(a.dutyCode) === bucket &&
                  (matchAirmanId(a.airmanId, airman.id) || (airman.bdNo ? matchAirmanId(a.airmanId, airman.bdNo) : false))
              );
              monthAssignmentsCache.set(mKey, mine);
            } catch {
              monthAssignmentsCache.set(mKey, []);
            }
          })
        );
      };

      // Find all contiguous/overlapping same-bucket groups (across months if needed) and merge into one unified span
      const absorbedGroups: DutyAssignment[][] = [];
      const absorbedKeys = new Set<string>();
      let expanded = true;
      let guard = 0;
      while (expanded && guard < 10) {
        guard++;
        expanded = false;
        const probeStart = addDaysToIso(mergedFrom, -1);
        const probeEnd = addDaysToIso(mergedTo, 1);
        await ensureMonthsLoaded(probeStart, probeEnd);

        const candidateItems: DutyAssignment[] = [];
        monthAssignmentsCache.forEach((items) => {
          items.forEach((item) => {
            if (!editingDateSet.has(item.date)) {
              candidateItems.push(item);
            }
          });
        });

        const candidateGroups = getGroupedList(candidateItems);
        for (const grp of candidateGroups) {
          if (!grp || grp.length === 0) continue;
          const gStart = grp[0].date;
          const gEnd = grp[grp.length - 1].date;
          const grpKey = `${gStart}_${gEnd}`;
          if (absorbedKeys.has(grpKey)) continue;

          if (gEnd >= probeStart && gStart <= probeEnd) {
            absorbedKeys.add(grpKey);
            absorbedGroups.push(grp);
            if (gStart < mergedFrom) {
              mergedFrom = gStart;
              expanded = true;
            }
            if (gEnd > mergedTo) {
              mergedTo = gEnd;
              expanded = true;
            }
          }
        }
      }

      if (bucket === 'LEAVE') {
        const mergedCalendarDays = Math.max(
          1,
          Math.round((parseIsoToUtcMs(mergedTo) - parseIsoToUtcMs(mergedFrom)) / (1000 * 3600 * 24)) + 1
        );
        const effectiveLeaveType =
          mergedCalendarDays > 10 && editLeaveType === 'Casual' ? 'Annual' : editLeaveType;
        const fullTypeName =
          effectiveLeaveType === 'Casual'
            ? 'Casual Leave'
            : effectiveLeaveType === 'Annual'
            ? 'Annual Leave'
            : effectiveLeaveType === 'Sick'
            ? 'Sick Leave'
            : effectiveLeaveType === 'Recreation'
            ? 'Recreation Leave'
            : 'Leave';
        const f295Extra = editIncludeF295 ? (editF295Option === '2' ? 2 : editF295Option === '3' ? 3 : editF295CustomDays) : 0;
        finalNotes = f295Extra > 0 ? `${fullTypeName} (F-295: ${f295Extra} Free Days)` : fullTypeName;
      }

      const deleteTargetRange = async (fromD: string, toD: string, code: string) => {
        const delRes = await fetch('/api/roster/delete-range', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            airmanId: airman.id,
            fromDate: fromD,
            toDate: toD,
            dutyCode: code,
            disposalScope: 'ALL',
          }),
        });
        if (!delRes.ok) {
          const errJson = await delRes.json().catch(() => ({}));
          throw new Error(errJson?.error || 'Failed to update entry');
        }
      };

      // 1. Delete original edited group
      const distinctCodes: string[] = Array.from(
        new Set(editingGroup.map((a: DutyAssignment) => String(a.dutyCode || '')).filter(Boolean))
      );
      for (const code of distinctCodes) {
        await deleteTargetRange(origFrom, origTo, code);
      }

      // 2. Delete any absorbed adjacent/overlapping groups and clean entire merged span so old notes/F-295 don't remain
      for (const grp of absorbedGroups) {
        const grpCodes: string[] = Array.from(
          new Set(grp.map((a: DutyAssignment) => String(a.dutyCode || '')).filter(Boolean))
        );
        for (const code of grpCodes) {
          await deleteTargetRange(grp[0].date, grp[grp.length - 1].date, code);
        }
      }
      const spanCleanupCodes =
        bucket === 'DEPL'
          ? DEPLOYMENT_DUTY_CODES
          : bucket === 'LEAVE'
          ? ['LEAVE']
          : bucket === 'TDY'
          ? ['TDY']
          : [finalDutyCode];
      for (const code of spanCleanupCodes) {
        await deleteTargetRange(mergedFrom, mergedTo, code);
      }

      // 3. Assign unified merged range
      const res = await fetch('/api/roster/assign-range', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          airmanId: airman.id,
          dutyCode: finalDutyCode,
          idaShift: editingGroup[0].idaShift,
          fromDate: mergedFrom,
          toDate: mergedTo,
          notes: finalNotes,
        }),
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson?.error || 'Failed to update entry');
      }

      if (mergedFrom < fromDate) setFromDate(mergedFrom);
      if (mergedTo > toDate) setToDate(mergedTo);

      setEditingGroup(null);
      setRefreshKey((prev) => prev + 1);
      window.dispatchEvent(new CustomEvent('baf_state_updated'));
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to save edits');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteGroup = async () => {
    if (!editingGroup) return;
    setShowDeleteGroupConfirm(true);
  };

  const confirmDeleteGroup = async () => {
    if (!editingGroup || editingGroup.length === 0) return;
    setShowDeleteGroupConfirm(false);
    setDeletingGroup(true);
    setErrorMsg('');
    try {
      const distinctCodes = Array.from(new Set(editingGroup.map((a) => a.dutyCode).filter(Boolean)));
      for (const code of distinctCodes) {
        const res = await fetch('/api/roster/delete-range', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            airmanId: airman.id,
            fromDate: editingGroup[0].date,
            toDate: editingGroup[editingGroup.length - 1].date,
            dutyCode: code,
            disposalScope: 'ALL',
          }),
        });
        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          throw new Error(errJson?.error || 'Failed to delete entry');
        }
      }

      setEditingGroup(null);
      setRefreshKey((prev) => prev + 1);
      window.dispatchEvent(new CustomEvent('baf_state_updated'));
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to delete');
    } finally {
      setDeletingGroup(false);
    }
  };


  useEffect(() => {
    const fetchHistory = async () => {
      setLoading(true);
      try {
        const [fromY, fromM] = fromDate.slice(0, 7).split('-').map(Number);
        const [toY, toM] = toDate.slice(0, 7).split('-').map(Number);
        const months: string[] = [];

        let curY = fromY;
        let curM = fromM;
        while (curY < toY || (curY === toY && curM <= toM)) {
          months.push(`${curY}-${String(curM).padStart(2, '0')}`);
          curM++;
          if (curM > 12) {
            curM = 1;
            curY++;
          }
          if (months.length > 24) break;
        }

        let all: DutyAssignment[] = [];
        if (months.length > 3) {
          const years: number[] = [];
          for (let y = fromY; y <= toY; y++) {
            years.push(y);
          }
          const yearPromises = years.map((y) =>
            fetch(`/api/roster/year?year=${y}`)
              .then(async (res) => {
                if (!res.ok) return [];
                const data = await res.json();
                if (data && Array.isArray(data.assignments)) return data.assignments as DutyAssignment[];
                if (Array.isArray(data)) return data as DutyAssignment[];
                return [];
              })
              .catch(() => [] as DutyAssignment[])
          );
          const yearResults = await Promise.all(yearPromises);
          all = yearResults.flat();
        } else {
          const promises = months.map((mKey) =>
            fetch(`/api/roster?month=${mKey}`)
              .then(async (res) => {
                if (!res.ok) return [];
                const data = await res.json();
                if (data && Array.isArray(data.assignments)) {
                  return data.assignments as DutyAssignment[];
                }
                if (Array.isArray(data)) {
                  return data as DutyAssignment[];
                }
                return [];
              })
              .catch(() => [] as DutyAssignment[])
          );
          const results = await Promise.all(promises);
          all = results.flat();
        }

        const dedupMap = new Map<string, DutyAssignment>();
        all.forEach((a) => {
          if (!a || !a.date) return;
          const matchesThisAirman =
            matchAirmanId(a.airmanId, airman.id) ||
            (airman.bdNo ? matchAirmanId(a.airmanId, airman.bdNo) : false);
          if (!matchesThisAirman) return;
          if (a.date < fromDate || a.date > toDate) return;
          const k = `${a.date}_${a.dutyCode}_${a.idaShift || ''}_${a.notes || ''}`;
          dedupMap.set(k, a);
        });

        const airmanAss = Array.from(dedupMap.values()).sort((a, b) => a.date.localeCompare(b.date));
        setAssignments(airmanAss);
      } catch (err) {
        console.error('Failed to load airman history:', err);
      } finally {
        setLoading(false);
      }
    };

    fetchHistory();
    
    const handleGlobalUpdate = () => {
      setRefreshKey(prev => prev + 1);
    };
    window.addEventListener('baf_state_updated', handleGlobalUpdate);
    return () => {
      window.removeEventListener('baf_state_updated', handleGlobalUpdate);
    };
  }, [airman.id, airman.bdNo, fromDate, toDate, refreshKey]);

  const getGroupedList = (list: any[]) => {
    if (list.length === 0) return [];

    // Deduplicate same (bucket, date) entries while preserving the richest notes / specific dutyCode
    const byBucketDate = new Map<string, any>();
    for (const item of list) {
      if (!item || !item.date) continue;
      const bucket = getGroupBucket(item.dutyCode);
      const key = `${bucket}__${item.date}`;
      const existing = byBucketDate.get(key);
      if (!existing) {
        byBucketDate.set(key, item);
      } else {
        const existingNotes = (existing.notes || '').trim();
        const currNotes = (item.notes || '').trim();
        const currMoreSpecificDepl =
          bucket === 'DEPL' &&
          existing.dutyCode === 'ATT' &&
          item.dutyCode !== 'ATT';
        const currRicherNote =
          (/f-295/i.test(currNotes) && !/f-295/i.test(existingNotes)) ||
          (currNotes.length > existingNotes.length && !/f-295/i.test(existingNotes));
        if (currMoreSpecificDepl || currRicherNote) {
          byBucketDate.set(key, item);
        }
      }
    }

    // Sort strictly by bucket then date so contiguous periods with zero gap ALWAYS merge into one period
    const sorted = Array.from(byBucketDate.values()).sort((a, b) => {
      const bA = getGroupBucket(a.dutyCode);
      const bB = getGroupBucket(b.dutyCode);
      if (bA !== bB) return bA.localeCompare(bB);
      return a.date.localeCompare(b.date);
    });

    const groups: any[][] = [];
    let currentGroup = [sorted[0]];

    for (let i = 1; i < sorted.length; i++) {
      const current = sorted[i];
      const prev = currentGroup[currentGroup.length - 1];

      const diffDays = Math.round(
        (parseIsoToUtcMs(current.date) - parseIsoToUtcMs(prev.date)) / (1000 * 60 * 60 * 24)
      );

      const isSameBucket = getGroupBucket(current.dutyCode) === getGroupBucket(prev.dutyCode);
      if (isSameBucket && diffDays <= 1) {
        if (diffDays === 1) {
          currentGroup.push(current);
        }
      } else {
        groups.push(currentGroup);
        currentGroup = [current];
      }
    }
    if (currentGroup.length > 0) {
      groups.push(currentGroup);
    }

    groups.sort((a, b) => (a[0]?.date || '').localeCompare(b[0]?.date || ''));
    return groups;
  };

  const countWithF295Deduction = (list: any[], filterFn: any) => {
    let count = 0;
    const groups = getGroupedList(list);
    for (const group of groups) {
      const first = group[0];
      if (filterFn(first)) {
        let groupDays = group.length;
        if (first.dutyCode === 'LEAVE') {
          const combined = group.map((a) => a.notes || '').join(' ');
          const match = combined.match(/f-295:\s*(\d+)/i);
          if (match && match[1]) {
            groupDays = Math.max(0, groupDays - parseInt(match[1], 10));
          }
        }
        count += groupDays;
      }
    }
    return count;
  };

  // Duty counts

  
  
  
  const formatDateRange = (startDate: string, endDate: string) => {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const formatSingle = (dateStr: string) => {
      if (!dateStr) return '';
      const parts = dateStr.split('-');
      const y = parts[0] ? parts[0].slice(-2) : '';
      const d = parseInt(parts[2], 10);
      const m = months[parseInt(parts[1], 10) - 1];
      return `${d < 10 ? '0' + d : d} ${m} ${y}`.trim();
    };
    
    if (startDate === endDate) return formatSingle(startDate);
    return `${formatSingle(startDate)} - ${formatSingle(endDate)}`;
  };

  const filteredList = assignments.filter((a) => {
    if (canteenOnly) {
      return a.dutyCode === 'CANTEEN';
    }
    if (categoryFilter === 'DUTY') return !['LEAVE', 'TDY', 'ATT', 'DUTY_OFF', 'ON_PARADE', 'BAKE_N_BITE', 'CANTEEN', 'DEPLOYMENT'].includes(a.dutyCode);
    if (categoryFilter === 'DEPL' || categoryFilter === 'ATT') return ['ATT', 'BAKE_N_BITE', 'CANTEEN', 'DEPLOYMENT'].includes(a.dutyCode);
    if (categoryFilter === 'LEAVE') return a.dutyCode === 'LEAVE';
    if (categoryFilter === 'TDY') return a.dutyCode === 'TDY';
    if (categoryFilter !== 'ALL') {
      // Allow specific duty code filtering like 'GD', 'IDAC'
      if (categoryFilter === 'IDAC') return a.dutyCode === 'IDAC' || a.dutyCode === 'IDA';
      return a.dutyCode === categoryFilter;
    }
    return true;
  });

  const isGroupedView = categoryFilter === 'ALL' || categoryFilter === 'LEAVE' || categoryFilter === 'TDY' || categoryFilter === 'DEPL' || categoryFilter === 'ATT' || categoryFilter === 'DUTY' || categoryFilter === 'CANTEEN';
  const groupedList = isGroupedView ? getGroupedList(filteredList) : [];

  // Leave breakdown summary totals for the selected period
  const leaveSummary = useMemo(() => {
    let casualDays = 0;
    let annualDays = 0;
    let recreationDays = 0;
    let sickDays = 0;
    let f295Days = 0;
    let totalLeaveDays = 0;

    const leaveOnlyGroups = groupedList.filter((g) => g[0] && g[0].dutyCode === 'LEAVE');
    leaveOnlyGroups.forEach((group) => {
      const info = getLeaveBreakdownInfo(group);
      const spanLength = group.length;

      let spanF295 = 0;
      let combinedNotes = '';
      group.forEach((a) => { if (a.notes) combinedNotes += ' ' + a.notes; });
      const f295Match = combinedNotes.match(/f-295:\s*(\d+)/i);
      if (f295Match && f295Match[1]) {
        spanF295 = parseInt(f295Match[1], 10);
      }
      f295Days += spanF295;

      const netDays = Math.max(0, spanLength - spanF295);

      if (info.leaveType === 'Annual Leave') annualDays += netDays;
      else if (info.leaveType === 'Recreation Leave') recreationDays += netDays;
      else if (info.leaveType === 'Sick Leave') sickDays += netDays;
      else casualDays += netDays;

      totalLeaveDays += netDays;
    });

    return { casualDays, annualDays, recreationDays, sickDays, f295Days, totalLeaveDays };
  }, [groupedList]);

  const canteenHistoryItems = useMemo(() => {
    if (!canteenOnly) return [];
    const items: Array<{
      id: string;
      date: string;
      rawDate: string;
      title: string;
      type: 'PURCHASE' | 'BILL PAYMENT';
      detail: string;
      amountOrDays: string;
      amountNum: number;
      badgeBg: string;
      gateway?: string;
    }> = [];

    canteenTransactions.forEach((tx, idx) => {
      const isPayment = tx.type === 'BILL PAYMENT';

      // Category filtering:
      if (categoryFilter === 'PURCHASES' && isPayment) return;
      if (categoryFilter === 'PAYMENTS' && !isPayment) return;

      const badgeBg = isPayment
        ? 'bg-emerald-100 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
        : 'bg-indigo-100 dark:bg-indigo-950/80 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800';

      items.push({
        id: `tx-${tx.id || idx}`,
        date: tx.date || '-',
        rawDate: tx.rawDate || '',
        title: tx.description || (isPayment ? 'Bill Payment' : 'Canteen Purchase'),
        type: isPayment ? 'BILL PAYMENT' : 'PURCHASE',
        detail: isPayment ? 'Bill Payment' : 'Purchase',
        amountOrDays: `৳${tx.amount}`,
        amountNum: tx.amount,
        badgeBg,
        gateway: tx.gateway
      });
    });

    // Sort descending by date
    return items.sort((a, b) => (b.rawDate || b.date || '').localeCompare(a.rawDate || a.date || ''));
  }, [canteenOnly, categoryFilter, canteenTransactions]);

  const _todayD = new Date();
  const _currY = _todayD.getFullYear();
  const _currM = String(_todayD.getMonth() + 1).padStart(2, '0');
  const _currLastDay = new Date(_currY, _todayD.getMonth() + 1, 0).getDate();
  const isThisMonthActive = fromDate === `${_currY}-${_currM}-01` && toDate === `${_currY}-${_currM}-${_currLastDay}`;
  const _activeFromYear = fromDate.slice(0, 4);
  const isFullYearActive = Boolean(_activeFromYear) && fromDate === `${_activeFromYear}-01-01` && toDate === `${_activeFromYear}-12-31`;
  const isDutyMatrixMode = historyOnly && normalizedInitialCategory && !['ALL', 'DUTY', 'LEAVE', 'TDY', 'DEPL'].includes(normalizedInitialCategory);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 backdrop-blur-xs p-0 sm:p-5">
      <div className="bg-white dark:bg-slate-900 border-0 sm:border border-slate-200 dark:border-slate-800 rounded-none sm:rounded-3xl shadow-2xl max-w-2xl w-full h-full sm:h-auto sm:max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="bg-slate-900 text-white p-5 flex items-start justify-between border-b border-slate-800 shrink-0">
          <div className="flex items-center space-x-3.5">
            <div className="w-12 h-12 rounded-2xl bg-slate-800 border-2 border-indigo-500/50 flex flex-col items-center justify-center shadow-lg shrink-0 text-indigo-400 overflow-hidden">
              {(canteenMemberData?.DP || airman.photoUrl) ? (
                <img 
                  src={resolveImageUrl(canteenMemberData?.DP || airman.photoUrl)} 
                  alt={airman.name}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                  onError={(e) => { e.currentTarget.style.display = 'none'; }}
                />
              ) : (
                <>
                  <Shield className="w-5 h-5 mb-0.5 text-indigo-400" />
                  <span className="text-[8px] font-black text-white text-center leading-none">
                    {formatAirmanName(canteenMemberData?.Rank || airman.rank)}
                  </span>
                </>
              )}
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <span className="text-xs font-mono font-black text-indigo-400 bg-indigo-950 px-2 py-0.5 rounded border border-indigo-800">
                  {canteenMemberData?.['BD No'] || airman.bdNo}
                </span>
                {canteenOnly && (
                  <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-800">
                    Canteen Customer
                  </span>
                )}
              </div>
              <h2 className="text-lg font-black mt-1 text-white">
                {canteenOnly 
                  ? `${canteenMemberData?.Rank || airman.rank} ${canteenMemberData?.Surname || effectiveFullName}` 
                  : `${airman.rank} ${effectiveFullName}`}
              </h2>
              <p className="text-xs text-slate-400 font-semibold">
                {canteenOnly ? (
                  <span className="text-slate-300">
                    Canteen Member • {canteenMemberData?.Contact || canteenMemberData?.['Mobile No'] || airman.mobileNo || 'N/A'}
                  </span>
                ) : (
                  `${effectiveFlight} Flight • ${airman.trade}`
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-2">
            
            {allowEditDelete && onEditAirman && !historyOnly && (role === 'ADMIN' || role === 'SUPER_ADMIN' || role === 'OWNER' || role === 'master_owner') && (
              <button
                onClick={() => { onClose(); onEditAirman(airman); }}
                className="p-2 rounded-xl text-emerald-400 hover:text-white hover:bg-slate-800 transition-colors"
                title="Edit Airman Profile"
              >
                <Settings className="w-4 h-4" />
              </button>
            )}
            
            {allowEditDelete && onRemoveAirman && !historyOnly && (role === 'ADMIN' || role === 'SUPER_ADMIN' || role === 'OWNER' || role === 'master_owner') && (
              <button
                onClick={() => setShowDeleteConfirm(true)}
                className="p-2 rounded-xl text-red-500 hover:text-white hover:bg-red-500/20 transition-colors ml-1"
                title="Remove Airman"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
            
          </div>
        </div>

        {!historyOnly && (
        <div className="flex border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 px-5 pt-3 shrink-0">
          <button
            onClick={() => setActiveTab('profile')}
            className={`pb-2.5 px-4 text-xs font-extrabold border-b-2 transition-all ${
              activeTab === 'profile'
                ? 'border-emerald-600 text-emerald-600 dark:text-emerald-400'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            Profile Details
          </button>
          <button
            onClick={() => setActiveTab('history')}
            className={`pb-2.5 px-4 text-xs font-extrabold border-b-2 transition-all ${
              activeTab === 'history'
                ? 'border-emerald-600 text-emerald-600 dark:text-emerald-400'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            History
          </button>
        </div>
      )}

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {activeTab === 'history' ? (
            <div className="space-y-4">
              {/* Filter Row */}
              <div className="bg-slate-50 dark:bg-slate-800/50 p-3 rounded-2xl border border-slate-200 dark:border-slate-700/80 flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center space-x-1.5 bg-white dark:bg-slate-900 p-1 rounded-xl border border-slate-200 dark:border-slate-700 text-[11px] font-bold">
                    <button
                      onClick={() => {
                        const d = new Date();
                        const y = d.getFullYear();
                        const m = String(d.getMonth() + 1).padStart(2, '0');
                        const lastDay = new Date(y, d.getMonth() + 1, 0).getDate();
                        setFromDate(`${y}-${m}-01`);
                        setToDate(`${y}-${m}-${lastDay}`);
                      }}
                      className={`px-2 py-0.5 rounded ${isThisMonthActive ? 'bg-slate-200 dark:bg-slate-700 text-slate-900 dark:text-white ring-1 ring-slate-300 dark:ring-slate-600' : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
                    >
                      This Month
                    </button>
                    <button
                      onClick={() => {
                        const y = initialYear || Number(fromDate.slice(0, 4)) || new Date().getFullYear();
                        setFromDate(`${y}-01-01`);
                        setToDate(`${y}-12-31`);
                      }}
                      className={`px-2 py-0.5 rounded ${isFullYearActive ? 'bg-slate-200 dark:bg-slate-700 text-slate-900 dark:text-white ring-1 ring-slate-300 dark:ring-slate-600' : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
                    >
                      Full Year
                    </button>
                  </div>

                  <div className="flex items-center space-x-2 text-xs font-bold text-slate-700 dark:text-slate-300">
                    <span className="text-slate-500">From:</span>
                    <DateNavigator
                      
                      value={fromDate}
                      onChange={(e) => setFromDate(e.target.value)}
                      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2 py-1 rounded-lg font-mono text-xs"
                    />
                    <span className="text-slate-500">To:</span>
                    <DateNavigator
                      
                      value={toDate}
                      onChange={(e) => setToDate(e.target.value)}
                      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2 py-1 rounded-lg font-mono text-xs"
                    />
                  </div>
                </div>

                {/* Category toggle */}
                {canteenOnly ? (
                  <div className="flex items-center space-x-1 bg-white dark:bg-slate-900 p-1 rounded-xl border border-slate-200 dark:border-slate-700 text-[11px] font-bold">
                    <button
                      onClick={() => setCategoryFilter('ALL_CANTEEN')}
                      className={`px-3 py-1.5 rounded-lg transition-all ${
                        categoryFilter === 'ALL_CANTEEN'
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      All History
                    </button>
                    <button
                      onClick={() => setCategoryFilter('PURCHASES')}
                      className={`px-3 py-1.5 rounded-lg transition-all ${
                        categoryFilter === 'PURCHASES'
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      Purchase History
                    </button>
                    <button
                      onClick={() => setCategoryFilter('PAYMENTS')}
                      className={`px-3 py-1.5 rounded-lg transition-all ${
                        categoryFilter === 'PAYMENTS'
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      Payment History
                    </button>
                  </div>
                ) : isDutyMatrixMode ? (
                  <div className="text-[12px] font-black text-slate-800 dark:text-white px-3 py-1.5 bg-slate-200 dark:bg-slate-700 rounded-lg">
                    {DUTY_TYPE_MAP.get(normalizedInitialCategory as any)?.name || normalizedInitialCategory}
                  </div>
                ) : historyOnly && ['LEAVE', 'TDY', 'DEPL'].includes(normalizedInitialCategory) ? (
                  <div className="text-[12px] font-black text-emerald-800 dark:text-emerald-200 px-3 py-1.5 bg-emerald-100 dark:bg-emerald-950/70 border border-emerald-200 dark:border-emerald-800/70 rounded-lg">
                    {normalizedInitialCategory === 'DEPL'
                      ? 'Deployment History'
                      : normalizedInitialCategory === 'TDY'
                      ? 'TDY History'
                      : 'Leave History'}
                  </div>
                ) : !historyOnly && (
                  <div className="flex items-center space-x-1 bg-white dark:bg-slate-900 p-1 rounded-xl border border-slate-200 dark:border-slate-700 text-[11px] font-bold">
                    {(() => {
                      const baseCats = ['ALL', 'DUTY', 'LEAVE', 'TDY', 'DEPL'];
                      const hasCanteen = assignments.some(a => a.dutyCode === 'CANTEEN');
                      if (hasCanteen && !baseCats.includes('CANTEEN')) {
                        baseCats.push('CANTEEN');
                      }
                      const cats = baseCats.includes(categoryFilter) ? baseCats : [...baseCats, categoryFilter];
                      return cats.map((cat) => (
                        <button
                          key={cat}
                          onClick={() => setCategoryFilter(cat)}
                          className={`px-2.5 py-1 rounded-lg transition-all ${
                            categoryFilter === cat
                              ? 'bg-emerald-600 text-white'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          {cat}
                        </button>
                      ));
                    })()}
                  </div>
                )}
              </div>
            {/* Assignments Table */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs">
                <div className="flex-1 overflow-y-auto relative">
                {canEditRows && editingGroup ? (
                  <div className="p-4 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm animate-fadeIn">
                    <div className="flex items-center justify-between mb-3.5">
                      <div>
                        <h3 className="font-black text-sm text-slate-900 dark:text-white">
                          {getGroupBucket(editingGroup[0].dutyCode) === 'LEAVE'
                            ? 'Edit / Remove Leave'
                            : getGroupBucket(editingGroup[0].dutyCode) === 'TDY'
                            ? 'Edit / Remove TDY'
                            : getGroupBucket(editingGroup[0].dutyCode) === 'DEPL'
                            ? 'Edit / Remove Deployment'
                            : 'Edit / Remove Entry'}
                        </h3>
                        <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                          Update dates or options below, or remove this period completely.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setEditingGroup(null)}
                        className="p-1.5 bg-slate-100 dark:bg-slate-700 text-slate-500 hover:text-slate-700 dark:text-slate-300 dark:hover:text-white rounded-lg cursor-pointer"
                        title="Back to history"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    {/* Fixed / Locked Personnel Banner (same format as Assign Leave / TDY / Deployment) */}
                    <div className="mb-4 p-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          Airman / Personnel
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                          <span className="text-xs font-mono font-black text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/70 px-1.5 py-0.5 rounded border border-indigo-200 dark:border-indigo-800/80">
                            {airman.bdNo}
                          </span>
                          <span className="text-sm font-black text-slate-900 dark:text-white truncate">
                            {airman.rank} {effectiveFullName}
                          </span>
                        </div>
                        <span className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
                          {effectiveFlight} Flight • {airman.trade}
                        </span>
                      </div>
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-black uppercase tracking-wider shrink-0 border border-slate-300/80 dark:border-slate-700">
                        <Lock className="w-3 h-3" />
                        Fixed
                      </span>
                    </div>

                    {errorMsg && (
                      <div className="mb-4 p-3 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 text-xs rounded-xl flex items-center space-x-2 font-bold">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{errorMsg}</span>
                      </div>
                    )}
                    <div className="space-y-4">
                      {getGroupBucket(editingGroup[0].dutyCode) === 'LEAVE' ? (
                        <div className="space-y-4">

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">
                From Date
              </label>
              <DateNavigator
                value={editFromDate}
                onChange={(e) => {
                  const val = e.target.value;
                  setEditFromDate(val);
                  if (editToDate < val) setEditToDate(val);
                  
                  if (editSelectedPresetDays !== null) {
                    const extra = editIncludeF295 ? (editF295Option === '2' ? 2 : editF295Option === '3' ? 3 : editF295CustomDays) : 0;
                    setEditToDate(addDaysToIso(val, editSelectedPresetDays + extra - 1));
                  } else if (editIsCustomPresetActive) {
                    const extra = editIncludeF295 ? (editF295Option === '2' ? 2 : editF295Option === '3' ? 3 : editF295CustomDays) : 0;
                    setEditToDate(addDaysToIso(val, editCustomLeaveDays + extra - 1));
                  }
                }}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 dark:text-white outline-none cursor-pointer"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">
                To Date
              </label>
              <DateNavigator
                value={editToDate}
                min={editFromDate}
                onChange={(e) => {
                  setEditToDate(e.target.value);
                  setEditSelectedPresetDays(null);
                  setEditIsCustomPresetActive(false);
                }}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 dark:text-white outline-none cursor-pointer"
              />
            </div>
          </div>

          {/* Quick Duration Presets & Custom Leave Days */}
          <div className="bg-slate-50 dark:bg-slate-800/60 p-3 rounded-2xl border border-slate-200/80 dark:border-slate-700 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-300">Quick Leave Presets:</span>
              <span className="text-[11px] text-slate-400">Click to Select / Unselect</span>
            </div>
            
            <div className="flex flex-wrap items-center gap-1.5">
              {[3, 4, 7, 15, 21, 30].map((days) => {
                const isSelected = editSelectedPresetDays === days;
                return (
                  <button
                    key={days}
                    type="button"
                    onClick={() => handleEditPresetToggle(days)}
                    className={`py-1.5 px-3 rounded-xl text-xs font-black transition-all cursor-pointer shadow-2xs text-center border ${
                      isSelected
                        ? 'bg-emerald-600 text-white border-emerald-600 ring-2 ring-emerald-500/50 shadow-sm'
                        : 'bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 hover:text-emerald-700 dark:hover:text-emerald-300 hover:border-emerald-300'
                    }`}
                  >
                    {days} Days
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => { setEditSelectedPresetDays(null); setEditIsCustomPresetActive(true); handleEditCustomLeaveDaysChange(editCustomLeaveDays); }}
                className={`py-1.5 px-3 rounded-xl text-xs font-black transition-all cursor-pointer shadow-2xs text-center border ${
                  editIsCustomPresetActive
                    ? 'bg-emerald-600 text-white border-emerald-600 ring-2 ring-emerald-500/50 shadow-sm'
                    : 'bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 hover:text-emerald-700 dark:hover:text-emerald-300 hover:border-emerald-300'
                }`}
              >
                Custom
              </button>
              
              {editIsCustomPresetActive && (
                <div className="flex items-center space-x-1 ml-1 animate-fadeIn">
                  <input
                    type="number"
                    min="1"
                    max="90"
                    value={editCustomLeaveDays}
                    onChange={(e) => {
                      const val = Math.max(1, parseInt(e.target.value, 10) || 1);
                      handleEditCustomLeaveDaysChange(val);
                    }}
                    className="w-14 px-2 py-1 text-xs font-black text-center bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-lg text-slate-900 dark:text-white outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                  <span className="text-[11px] text-slate-500 font-semibold">Days</span>
                </div>
              )}
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-700/80 space-y-2">
              <div className="flex items-center justify-between">
                <div 
                  className="flex items-center space-x-2.5 cursor-pointer select-none group"
                  onClick={() => handleEditF295Toggle(!editIncludeF295)}
                >
                  <div className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 ease-in-out ${editIncludeF295 ? 'bg-purple-600' : 'bg-slate-300 dark:bg-slate-600 group-hover:bg-slate-400 dark:group-hover:bg-slate-500'}`}>
                    <span className={`pointer-events-none inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-sm ring-0 transition-transform duration-200 ease-in-out ${editIncludeF295 ? 'translate-x-4.5' : 'translate-x-0.5'}`} style={{ transform: editIncludeF295 ? 'translateX(18px)' : 'translateX(3px)' }} />
                  </div>
                  <span className="text-xs font-black text-slate-800 dark:text-slate-200">
                    Include F-295 (Journey Time)
                  </span>
                </div>
                {editIncludeF295 && (
                  <span className="text-[11px] font-bold text-purple-600 dark:text-purple-400">
                    +{editF295Option === '2' ? '2' : editF295Option === '3' ? '3' : editF295CustomDays} Days Added
                  </span>
                )}
              </div>

              {editIncludeF295 && (
                <div className="flex flex-wrap items-center gap-2 pl-6 animate-fadeIn">
                  <button
                    type="button"
                    onClick={() => handleEditF295OptionChange('2')}
                    className={`px-3 py-1 text-xs font-bold rounded-lg border transition-all cursor-pointer ${
                      editF295Option === '2'
                        ? 'bg-purple-600 text-white border-purple-600 shadow-xs'
                        : 'bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-600'
                    }`}
                  >
                    2 Days
                  </button>
                  <button
                    type="button"
                    onClick={() => handleEditF295OptionChange('3')}
                    className={`px-3 py-1 text-xs font-bold rounded-lg border transition-all cursor-pointer ${
                      editF295Option === '3'
                        ? 'bg-purple-600 text-white border-purple-600 shadow-xs'
                        : 'bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-600'
                    }`}
                  >
                    3 Days
                  </button>
                  <button
                    type="button"
                    onClick={() => handleEditF295OptionChange('custom')}
                    className={`px-3 py-1 text-xs font-bold rounded-lg border transition-all cursor-pointer ${
                      editF295Option === 'custom'
                        ? 'bg-purple-600 text-white border-purple-600 shadow-xs'
                        : 'bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-600'
                    }`}
                  >
                    Custom
                  </button>
                  {editF295Option === 'custom' && (
                    <div className="flex items-center space-x-1">
                      <input
                        type="number"
                        min="1"
                        max="30"
                        value={editF295CustomDays}
                        onChange={(e) => {
                          const val = Math.max(1, parseInt(e.target.value, 10) || 1);
                          setEditF295CustomDays(val);
                          handleEditF295OptionChange('custom', val);
                        }}
                        className="w-14 px-2 py-0.5 text-xs font-bold bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-lg text-slate-900 dark:text-white outline-none"
                      />
                      <span className="text-[11px] text-slate-500">Days</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Leave Type Section */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-slate-600 dark:text-slate-400">
                Leave Type
              </label>
              <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400">
                Duration: {editLeaveDurationDays} Day{editLeaveDurationDays > 1 ? 's' : ''}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 mb-1.5">
              <button
                type="button"
                disabled={editLeaveDurationDays > 10}
                onClick={() => setEditLeaveType('Casual')}
                className={`py-2 text-xs font-black rounded-xl border transition-all ${
                  editLeaveDurationDays > 10 ? 'opacity-40 cursor-not-allowed bg-slate-100 text-slate-400 border-slate-200 dark:bg-slate-800 dark:text-slate-600 dark:border-slate-700' :
                  editLeaveType === 'Casual'
                    ? 'bg-sky-600 text-white border-sky-600 shadow-xs cursor-pointer'
                    : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 cursor-pointer'
                }`}
              >
                Casual Leave
              </button>
              <button
                type="button"
                onClick={() => setEditLeaveType('Annual')}
                className={`py-2 text-xs font-black rounded-xl border transition-all cursor-pointer ${
                  editLeaveType === 'Annual'
                    ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                    : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                }`}
              >
                Annual Leave
              </button>
              <button
                type="button"
                onClick={() => setEditLeaveType('Recreation')}
                className={`py-2 text-xs font-black rounded-xl border transition-all cursor-pointer ${
                  editLeaveType === 'Recreation'
                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                    : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                }`}
              >
                Recreation Leave
              </button>
              <button
                type="button"
                onClick={() => setEditLeaveType('Sick')}
                className={`py-2 text-xs font-black rounded-xl border transition-all cursor-pointer ${
                  editLeaveType === 'Sick'
                    ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                    : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                }`}
              >
                Sick Leave
              </button>
            </div>
            {editLeaveDurationDays > 10 ? (
              <p className="text-[10.5px] text-slate-400">
                Duration is &gt; 10 days: Casual Leave disabled. Selected {editLeaveType || 'None'}.
              </p>
            ) : (
              <p className="text-[10.5px] text-slate-400">
                Duration is &le; 10 days: Casual Leave auto-selected. Selected {editLeaveType || 'None'}.
              </p>
            )}
          </div>

          {/* Real-time duration & Military F-295 summary badge */}
          <div className="p-3.5 rounded-2xl bg-emerald-50/80 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-xs space-y-1.5">
            <div className="flex items-center justify-between font-bold text-emerald-900 dark:text-emerald-200">
              <span>Net Leave Balance Count:</span>
              <span className="text-sm font-black text-emerald-700 dark:text-emerald-400">
                {editModalDaysCalc.netLeaveDays} Day{editModalDaysCalc.netLeaveDays > 1 ? 's' : ''}
              </span>
            </div>
            <div className="text-[11px] text-emerald-800 dark:text-emerald-300 flex items-center justify-between border-t border-emerald-200/60 dark:border-emerald-800/60 pt-1.5">
              <span>Total Calendar Span: <strong>{editModalDaysCalc.totalCalendarDays} Days</strong></span>
              {editModalDaysCalc.f295Days > 0 ? (
                <span className="font-bold text-purple-700 dark:text-purple-300 bg-purple-100/80 dark:bg-purple-900/60 px-2 py-0.5 rounded-md">
                  F-295 (Free Leave): {editModalDaysCalc.f295Days} Day(s)
                </span>
              ) : (
                <span className="text-slate-500 dark:text-slate-400">No F-295 free days (F-295: 0)</span>
              )}
            </div>
          </div>

          
                        </div>
                      ) : editingGroup[0].dutyCode === 'TDY' ? (
                        <div className="space-y-4">

          <div>
            <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">
              Destination (Mandatory) <span className="text-red-500">*</span>
            </label>
            <div className="flex flex-wrap gap-1.5 mb-2">
               {presetLocations.map(loc => (
                  <button
                    key={loc}
                    type="button"
                    onClick={() => {
                      setEditTdyDestination(loc);
                      setEditTdyCustomDestination('');
                    }}
                    className={`py-1.5 px-3 text-[11px] font-bold rounded-lg border transition-all cursor-pointer ${
                      editTdyDestination === loc
                        ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                        : 'bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {loc}
                  </button>
               ))}
               <button
                  type="button"
                  onClick={() => setEditTdyDestination('Custom')}
                  className={`py-1.5 px-3 text-[11px] font-bold rounded-lg border transition-all cursor-pointer ${
                    editTdyDestination === 'Custom'
                      ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                      : 'bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  Custom
                </button>
            </div>
            
            {editTdyDestination === 'Custom' && (
              <input
                type="text"
                value={editTdyCustomDestination}
                onChange={(e) => setEditTdyCustomDestination(e.target.value)}
                placeholder="Enter custom destination..."
                className={`w-full bg-slate-50 dark:bg-slate-800 border rounded-xl px-3 py-2 text-xs font-bold text-slate-900 dark:text-white outline-none cursor-pointer ${
                  !editTdyCustomDestination ? 'border-amber-400 dark:border-amber-600' : 'border-slate-200 dark:border-slate-700 focus:border-amber-500'
                }`}
                required
              />
            )}
          </div>

          {/* Assignment Date Presets */}
          <div>
             <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-2">
                Assignment Date
              </label>
             <div className="grid grid-cols-5 gap-1.5 mb-3">
              {[{label: '1 Day', val: 1}, {label: '2 Days', val: 2}, {label: '3 Days', val: 3}, {label: '7 Days', val: 7}, {label: '15 Days', val: 15}].map((opt) => {
                const isSelected = editTdyPresetDays === opt.val;
                return (
                  <button
                    key={opt.val}
                    type="button"
                    onClick={() => {
                      setEditTdyPresetDays(opt.val);
                      if (editFromDate) {
                        setEditToDate(addDaysToIso(editFromDate, opt.val - 1));
                      }
                    }}
                    className={`py-1.5 px-1 rounded-xl text-xs font-black transition-all cursor-pointer shadow-2xs text-center border ${
                      isSelected
                        ? 'bg-amber-600 text-white border-amber-600 ring-2 ring-amber-500/50 shadow-sm'
                        : 'bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-600 hover:bg-amber-50 dark:hover:bg-amber-950/50 hover:text-amber-700 dark:hover:text-amber-300 hover:border-amber-300'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Date Range */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">
                From Date
              </label>
              <DateNavigator
                value={editFromDate}
                onChange={(e) => {
                  const val = e.target.value;
                  setEditFromDate(val);
                  if (!editToDate || editToDate < val) {
                    setEditToDate(val);
                  }
                  if (editTdyPresetDays !== null && editTdyPresetDays > 0) {
                    setEditToDate(addDaysToIso(val, editTdyPresetDays - 1));
                  }
                }}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 dark:text-white outline-none cursor-pointer"
              />
            </div>

            <div className="animate-fadeIn">
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">
                To Date
              </label>
              <DateNavigator
                value={editToDate}
                min={editFromDate}
                onChange={(e) => {
                  setEditToDate(e.target.value);
                  setEditTdyPresetDays(null);
                }}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 dark:text-white outline-none cursor-pointer"
              />
            </div>
          </div>

          {/* Real-time Duration Summary */}
          <div className="bg-slate-50 dark:bg-slate-800/60 p-3 rounded-2xl border border-slate-200/80 dark:border-slate-700">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-600 dark:text-slate-400">Total TDY Span:</span>
              <span className="text-sm font-black text-amber-700 dark:text-amber-400">
                {editLeaveDurationDays} Calendar Day{editLeaveDurationDays > 1 ? 's' : ''}
              </span>
            </div>
          </div>

          
                        </div>
                      ) : ['ATT', 'BAKE_N_BITE', 'CANTEEN', 'DEPLOYMENT'].includes(editingGroup[0].dutyCode) ? (
                        <div className="space-y-4">

          <div>
            <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">
              Destination (Mandatory) <span className="text-red-500">*</span>
            </label>
            <div className="flex flex-wrap gap-1.5 mb-2">
               {presetDeployLocations.map(loc => (
                  <button
                    key={loc}
                    type="button"
                    onClick={() => {
                      setEditDepLocation(loc);
                      setEditDepCustomLocation('');
                    }}
                    className={`py-1.5 px-3 text-[11px] font-bold rounded-lg border transition-all cursor-pointer ${
                      editDepLocation === loc
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                        : 'bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {loc}
                  </button>
               ))}
               <button
                  type="button"
                  onClick={() => setEditDepLocation('Custom')}
                  className={`py-1.5 px-3 text-[11px] font-bold rounded-lg border transition-all cursor-pointer ${
                    editDepLocation === 'Custom'
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                      : 'bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  Custom
                </button>
            </div>
            
            {editDepLocation === 'Custom' && (
              <input
                type="text"
                value={editDepCustomLocation}
                onChange={(e) => setEditDepCustomLocation(e.target.value)}
                placeholder="Enter custom deployment location..."
                className={`w-full bg-slate-50 dark:bg-slate-800 border rounded-xl px-3 py-2 text-xs font-bold text-slate-900 dark:text-white outline-none cursor-pointer ${
                  !editDepCustomLocation ? 'border-amber-400 dark:border-amber-600' : 'border-slate-200 dark:border-slate-700 focus:border-emerald-500'
                }`}
                required
              />
            )}
          </div>



          {/* Date Range */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">
                From Date
              </label>
              <DateNavigator
                value={editFromDate}
                onChange={(e) => {
                  const val = e.target.value;
                  setEditFromDate(val);
                  
                  if (!editToDate || editToDate < val) {
                    setEditToDate(val);
                  }
                  
                  if (editDepPresetDays !== null) {
                    setEditToDate(addDaysToIso(val, editDepPresetDays - 1));
                  }
                }}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 dark:text-white outline-none cursor-pointer"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">
                To Date
              </label>
              <DateNavigator
                value={editToDate}
                min={editFromDate}
                onChange={(e) => {
                  setEditToDate(e.target.value);
                  setEditDepPresetDays(null);
                }}
                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 dark:text-white outline-none cursor-pointer"
              />
            </div>
          </div>

          {/* Quick Presets & Real-time Duration */}
          <div className="bg-slate-50 dark:bg-slate-800/60 p-3 rounded-2xl border border-slate-200/80 dark:border-slate-700 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-300">Quick Deployment Duration Presets:</span>
              <span className="text-[11px] text-slate-400">Sets 'To Date' automatically</span>
            </div>
            
            <div className="grid grid-cols-5 gap-2">
              {[3, 7, 14, 30, 60].map((days) => {
                const isSelected = editDepPresetDays === days;
                return (
                  <button
                    key={days}
                    type="button"
                    onClick={() => {
                      setEditDepPresetDays(days);
                      if (editFromDate) {
                        setEditToDate(addDaysToIso(editFromDate, days - 1));
                      }
                    }}
                    className={`py-2 px-1 rounded-xl text-xs font-black transition-all cursor-pointer shadow-2xs text-center border ${
                      isSelected
                        ? 'bg-teal-600 text-white border-teal-600 ring-2 ring-teal-500/50 shadow-sm'
                        : 'bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-600 hover:bg-teal-50 dark:hover:bg-teal-950/50 hover:text-teal-700 dark:hover:text-teal-300 hover:border-teal-300'
                    }`}
                  >
                    {days} Days
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between border-t border-slate-200 dark:border-slate-700/80 pt-3 mt-1">
              <span className="text-xs font-bold text-slate-600 dark:text-slate-400">Total Deployment Span:</span>
              <span className="text-sm font-black text-teal-700 dark:text-teal-400">
                {editLeaveDurationDays} Calendar Day{editLeaveDurationDays > 1 ? 's' : ''}
              </span>
            </div>
          </div>

          
                        </div>
                      ) : (
                        <div className="space-y-4">
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1 uppercase tracking-wider">From Date</label>
                              <DateNavigator
                                value={editFromDate}
                                onChange={(e) => setEditFromDate(e.target.value)}
                                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 outline-none text-sm font-medium cursor-pointer"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1 uppercase tracking-wider">To Date</label>
                              <DateNavigator
                                value={editToDate}
                                onChange={(e) => setEditToDate(e.target.value)}
                                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 outline-none text-sm font-medium cursor-pointer"
                              />
                            </div>
                          </div>
                          <div>
                            <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-400 mb-1 uppercase tracking-wider">Extra Details</label>
                            <input
                              type="text"
                              value={editNotes}
                              onChange={(e) => setEditNotes(e.target.value)}
                              placeholder="Remarks or details..."
                              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 outline-none text-sm font-medium"
                            />
                          </div>
                        </div>
                      )}
                      

                      <div className="flex items-center gap-3 pt-2">
                        <button onClick={handleDeleteGroup} disabled={deletingGroup || savingEdit} className="flex-1 py-2.5 bg-red-50 dark:bg-red-900/20 hover:bg-red-100 dark:hover:bg-red-900/40 text-red-600 dark:text-red-400 font-bold rounded-xl text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer">
                          {deletingGroup ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                          Remove
                        </button>
                        <button onClick={handleSaveEdit} disabled={savingEdit || deletingGroup} className="flex-1 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer shadow-sm shadow-emerald-500/20">
                          {savingEdit ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                          Save Changes
                        </button>
                      </div>
                    </div>
                    
                    {showDeleteGroupConfirm && (
                      <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/80 backdrop-blur-sm p-4">
                        <div className="bg-white dark:bg-slate-800 rounded-2xl p-6 max-w-sm w-full text-center shadow-2xl border border-slate-200 dark:border-slate-700">
                          <Trash2 className="w-10 h-10 text-red-500 mx-auto mb-3" />
                          <h4 className="text-lg font-bold text-slate-900 dark:text-white mb-2">Remove Entry?</h4>
                          <p className="text-slate-600 dark:text-slate-400 text-sm font-medium mb-6">Are you sure you want to completely remove this entry?</p>
                          <div className="flex w-full space-x-3">
                            <button
                              type="button"
                              onClick={() => setShowDeleteGroupConfirm(false)}
                              className="flex-1 px-4 py-2 bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-800 dark:text-white rounded-lg text-sm font-bold transition-colors cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={confirmDeleteGroup}
                              className="flex-1 px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-lg text-sm font-bold transition-colors shadow-sm cursor-pointer"
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                ) : canteenOnly ? (
                  <div>
                    {/* Mini stats bar for quick overview */}
                    <div className="grid grid-cols-3 gap-2.5 p-3 mb-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-800 text-center">
                      <div>
                        <span className="text-[10px] font-bold text-slate-500 uppercase block">Total Purchases</span>
                        <span className="text-sm font-black text-rose-500">
                          ৳{canteenTransactions.filter(t => t.type === 'PURCHASE').reduce((s, c) => s + (Number(c.amount) || 0), 0)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold text-slate-500 uppercase block">Total Payments</span>
                        <span className="text-sm font-black text-emerald-500">
                          ৳{canteenTransactions.filter(t => t.type === 'BILL PAYMENT').reduce((s, c) => s + (Number(c.amount) || 0), 0)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold text-slate-500 uppercase block">Current Due</span>
                        <span className="text-sm font-black text-amber-500">
                          ৳{Number(canteenMemberData?.Due ?? canteenMemberData?.due ?? (airman as any)?.canteenDue ?? 0)}
                        </span>
                      </div>
                    </div>

                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-extrabold uppercase text-[10px] tracking-wider">
                          <th className="py-2.5 px-3.5">Ser</th>
                          <th className="py-2.5 px-3.5">Date</th>
                          <th className="py-2.5 px-3.5">Description / Items</th>
                          <th className="py-2.5 px-3.5 text-center">Category</th>
                          <th className="py-2.5 px-3.5 text-center">Method</th>
                          <th className="py-2.5 px-3.5 text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {loading ? (
                          <tr>
                            <td colSpan={6} className="py-8 text-center text-slate-400 font-bold">
                              Loading Canteen history...
                            </td>
                          </tr>
                        ) : canteenHistoryItems.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="py-8 text-center text-slate-400 font-bold">
                              {categoryFilter === 'PURCHASES'
                                ? 'No purchase history records found.'
                                : categoryFilter === 'PAYMENTS'
                                ? 'No payment history records found.'
                                : 'No purchase or payment records found.'}
                            </td>
                          </tr>
                        ) : (
                          canteenHistoryItems.map((item, idx) => (
                            <tr key={item.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors">
                              <td className="py-2.5 px-3.5 font-mono font-bold text-slate-500">
                                {String(idx + 1).padStart(2, '0')}
                              </td>
                              <td className="py-2.5 px-3.5 font-mono font-bold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                                {item.date}
                              </td>
                              <td className="py-2.5 px-3.5 font-bold text-slate-800 dark:text-slate-200">
                                {item.title}
                              </td>
                              <td className="py-2.5 px-3.5 text-center">
                                <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider ${item.badgeBg}`}>
                                  {item.type === 'BILL PAYMENT' ? 'Payment' : 'Purchase'}
                                </span>
                              </td>
                              <td className="py-2.5 px-3.5 text-center font-bold text-slate-600 dark:text-slate-400 text-[11px]">
                                {item.type === 'BILL PAYMENT' ? (item.gateway || 'CASH') : 'POS Sale'}
                              </td>
                              <td className={`py-2.5 px-3.5 text-right font-black whitespace-nowrap text-sm ${
                                item.type === 'BILL PAYMENT' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                              }`}>
                                {item.type === 'BILL PAYMENT' ? `+৳${item.amountNum}` : `-৳${item.amountNum}`}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                ) : isGroupedView ? (
                  <div>
                    {(categoryFilter === 'LEAVE' || initialCategory === 'LEAVE' || groupedList.some(g => g[0]?.dutyCode === 'LEAVE')) && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-3">
                        <div className="p-2.5 rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800/60 text-center">
                          <span className="text-[10px] font-bold text-sky-600 dark:text-sky-400 uppercase tracking-wider block">Casual Leave</span>
                          <span className="text-base font-black text-sky-700 dark:text-sky-300">
                            {leaveSummary.casualDays} {leaveSummary.casualDays === 1 ? 'Day' : 'Days'}
                          </span>
                        </div>
                        <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-center">
                          <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400 uppercase tracking-wider block">Annual Leave</span>
                          <span className="text-base font-black text-amber-700 dark:text-amber-300">
                            {leaveSummary.annualDays} {leaveSummary.annualDays === 1 ? 'Day' : 'Days'}
                          </span>
                        </div>
                        <div className="p-2.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/60 text-center">
                          <span className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider block">Recreation Leave</span>
                          <span className="text-base font-black text-indigo-700 dark:text-indigo-300">
                            {leaveSummary.recreationDays} {leaveSummary.recreationDays === 1 ? 'Day' : 'Days'}
                          </span>
                        </div>
                        <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-center">
                          <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider block">Total Leave</span>
                          <span className="text-base font-black text-emerald-700 dark:text-emerald-300">
                            {leaveSummary.totalLeaveDays} {leaveSummary.totalLeaveDays === 1 ? 'Day' : 'Days'}
                          </span>
                          {leaveSummary.f295Days > 0 && (
                            <span className="text-[9.5px] font-bold text-purple-600 dark:text-purple-400 block mt-0.5">
                              +{leaveSummary.f295Days}d F-295 Free
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                    {(categoryFilter === 'DEPL' || categoryFilter === 'TDY') && (
                      <div className="grid grid-cols-2 gap-2 mb-3">
                        <div className="p-2.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/60 text-center">
                          <span className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider block">
                            {categoryFilter === 'DEPL' ? 'Deployment Periods' : 'TDY Periods'}
                          </span>
                          <span className="text-base font-black text-indigo-700 dark:text-indigo-300">
                            {groupedList.length} {groupedList.length === 1 ? 'Time' : 'Times'}
                          </span>
                        </div>
                        <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-center">
                          <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider block">
                            {categoryFilter === 'DEPL' ? 'Total Deployment Days' : 'Total TDY Days'}
                          </span>
                          <span className="text-base font-black text-emerald-700 dark:text-emerald-300">
                            {groupedList.reduce((sum, g) => sum + g.length, 0)} {groupedList.reduce((sum, g) => sum + g.length, 0) === 1 ? 'Day' : 'Days'}
                          </span>
                        </div>
                      </div>
                    )}
                    {canEditRows && groupedList.length > 0 && (
                      <div className="flex items-center justify-end px-3 py-1.5 bg-slate-50/70 dark:bg-slate-900/50 border-b border-slate-200/80 dark:border-slate-800 text-[10.5px] font-bold text-slate-500 dark:text-slate-400">
                        <span className="inline-flex items-center gap-1">
                          <Pencil className="w-3 h-3 text-emerald-500" />
                          Click any row to edit or remove
                        </span>
                      </div>
                    )}
                    <table className="w-full text-center border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-extrabold uppercase text-[10px] tracking-wider">
                          <th className="py-2.5 px-3.5">Ser</th>
                          <th className="py-2.5 px-3.5">
                            {categoryFilter === 'LEAVE' || normalizedInitialCategory === 'LEAVE'
                              ? 'Leave Type / Description'
                              : categoryFilter === 'DEPL' || normalizedInitialCategory === 'DEPL'
                              ? 'Deployment / Place'
                              : categoryFilter === 'TDY' || normalizedInitialCategory === 'TDY'
                              ? 'TDY Destination / Remarks'
                              : 'Description'}
                          </th>
                          <th className="py-2.5 px-3.5">Period (From – To)</th>
                          <th className="py-2.5 px-3.5 text-right">Total Days</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {loading ? (
                          <tr><td colSpan={4} className="py-6 text-center text-slate-400">Loading duty history...</td></tr>
                        ) : groupedList.length === 0 ? (
                          <tr><td colSpan={4} className="py-6 text-center text-slate-400">No records found for this period.</td></tr>
                        ) : (
                          groupedList.map((group, idx) => {
                            const first = group[0];
                            const last = group[group.length - 1];
                            const bucket = getGroupBucket(first.dutyCode);
                            const isLeave = bucket === 'LEAVE';
                            const leaveInfo = isLeave ? getLeaveBreakdownInfo(group) : null;
                            const bestNote = getBestGroupNote(group);
                            const typeOrDest = (() => {
                              if (bucket === 'LEAVE') return leaveInfo?.leaveType || bestNote || 'Leave';
                              if (bucket === 'TDY') return bestNote || 'TDY';
                              if (bucket === 'DEPL') {
                                if (bestNote) return bestNote;
                                if (group.some((a) => a.dutyCode === 'CANTEEN')) return 'Canteen';
                                if (group.some((a) => a.dutyCode === 'BAKE_N_BITE')) return 'Bake & Bite';
                                return DUTY_TYPE_MAP.get(first.dutyCode)?.name || 'Deployment';
                              }
                              if (first.dutyCode === 'OTHERS' || first.dutyCode === 'OTHER' || (typeof first.dutyCode === 'string' && first.dutyCode.startsWith('OTHERS_'))) {
                                const noteName = bestNote;
                                return (noteName && !['OTHER', 'OTHERS', 'OTHER DISPOSAL', 'CUSTOM DISPOSAL', 'CUSTOM'].includes(noteName.toUpperCase())) ? noteName : 'Disposal';
                              }
                              return DUTY_TYPE_MAP.get(first.dutyCode)?.name || first.dutyCode;
                            })();
                            return (
                              <tr
                                key={idx}
                                onClick={canEditRows ? () => handleGroupClick(group) : undefined}
                                className={`group transition-colors ${canEditRows ? 'hover:bg-emerald-50/60 dark:hover:bg-slate-800/70 cursor-pointer' : ''}`}
                                title={canEditRows ? 'Click to edit or remove' : undefined}
                              >
                                <td className="py-2.5 px-3.5 font-mono font-bold text-slate-800 dark:text-slate-200">
                                  {String(idx + 1).padStart(2, '0')}
                                </td>
                                <td className="py-2.5 px-3.5 font-bold text-slate-700 dark:text-slate-300">
                                  {isLeave && leaveInfo ? (
                                    <div className="flex flex-col items-center justify-center gap-0.5">
                                      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-black border ${leaveInfo.badgeBg} ${leaveInfo.badgeText} ${leaveInfo.badgeBorder}`}>
                                        {leaveInfo.leaveType}
                                      </span>
                                      {leaveInfo.cleanNote && leaveInfo.cleanNote !== leaveInfo.leaveType && (
                                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                          {leaveInfo.cleanNote}
                                        </span>
                                      )}
                                      {leaveInfo.f295Text && (
                                        <span className="text-[10px] font-bold text-purple-600 dark:text-purple-400">
                                          {leaveInfo.f295Text}
                                        </span>
                                      )}
                                    </div>
                                  ) : (
                                    typeOrDest
                                  )}
                                </td>
                                <td className="py-2.5 px-3.5 text-slate-600 dark:text-slate-400 font-semibold whitespace-nowrap">
                                  {formatDateRange(first.date, last.date)}
                                </td>
                                <td className="py-2.5 px-3.5 text-right font-black text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                                  <span className="inline-flex items-center justify-end gap-1.5">
                                    {(() => {
                                      let days = group.length;
                                      if (isLeave) {
                                        const combined = group.map((a) => a.notes || '').join(' ');
                                        const match = combined.match(/f-295:\s*(\d+)/i);
                                        if (match && match[1]) {
                                          days = Math.max(0, days - parseInt(match[1], 10));
                                        }
                                      }
                                      return `${String(days).padStart(2, '0')} days`;
                                    })()}
                                    {canEditRows && (
                                      <Pencil className="w-3 h-3 text-slate-400 group-hover:text-emerald-500 transition-colors" />
                                    )}
                                  </span>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <table className="w-full text-center border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-extrabold uppercase text-[10px] tracking-wider">
                        <th className="py-2.5 px-3.5">Date</th>
                        {isDutyMatrixMode ? (
                          <th className="py-2.5 px-3.5">Day</th>
                        ) : (
                          <>
                            <th className="py-2.5 px-3.5">Duty / Status</th>
                            <th className="py-2.5 px-3.5">Shift</th>
                            <th className="py-2.5 px-3.5">Remarks / Details</th>
                          </>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {loading ? (
                        <tr>
                          <td colSpan={4} className="py-6 text-center text-slate-400">
                            Loading duty history...
                          </td>
                        </tr>
                      ) : filteredList.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="py-6 text-center text-slate-400">
                            No duty or leave records found for this period.
                          </td>
                        </tr>
                      ) : (
                        filteredList.map((item, idx) => {
                          const typeInfo = DUTY_TYPE_MAP.get(item.dutyCode);
                          const singleLeaveInfo = (() => {
                            if (item.dutyCode !== 'LEAVE') return null;
                            const parentGroup = groupedList.find(g => g.some(a => a.date === item.date && a.dutyCode === 'LEAVE'));
                            return getLeaveBreakdownInfo(parentGroup || [item]);
                          })();
                          return (
                            <tr
                              key={idx}
                              onClick={canEditRows ? () => handleGroupClick([item]) : undefined}
                              className={`transition-colors ${canEditRows ? 'hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer' : ''}`}
                              title={canEditRows ? 'Click to edit or remove' : undefined}
                            >
                              <td className="py-2.5 px-3.5 font-mono font-bold text-slate-800 dark:text-slate-200">
                                {item.date}
                              </td>
                              {isDutyMatrixMode ? (
                                <td className="py-2.5 px-3.5 font-semibold text-slate-600 dark:text-slate-400">
                                  {new Date(item.date).toLocaleDateString('en-US', { weekday: 'long' })}
                                </td>
                              ) : (
                                <>
                                  <td className="py-2.5 px-3.5">
                                    <span
                                      className={`px-2 py-0.5 rounded font-black text-[10px] border ${
                                        singleLeaveInfo
                                          ? `${singleLeaveInfo.badgeBg} ${singleLeaveInfo.badgeText} ${singleLeaveInfo.badgeBorder}`
                                          : `${typeInfo?.badgeBg || 'bg-slate-100'} ${typeInfo?.badgeText || 'text-slate-800'} border-transparent`
                                      }`}
                                    >
                                      {(() => {
                                        if (singleLeaveInfo) {
                                          return singleLeaveInfo.leaveType;
                                        }
                                        if (item.dutyCode === 'OTHERS' || item.dutyCode === 'OTHER' || (typeof item.dutyCode === 'string' && item.dutyCode.startsWith('OTHERS_'))) {
                                          const noteName = item.notes?.trim();
                                          return (noteName && !['OTHER', 'OTHERS', 'OTHER DISPOSAL', 'CUSTOM DISPOSAL', 'CUSTOM'].includes(noteName.toUpperCase())) ? noteName : 'Disposal';
                                        }
                                        return typeInfo?.name || item.dutyCode;
                                      })()}
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-3.5 font-semibold text-slate-600 dark:text-slate-400">
                                    {item.shift || '-'}
                                  </td>
                                  <td className="py-2.5 px-3.5 text-slate-600 dark:text-slate-400">
                                    {item.notes || '-'}
                                  </td>
                                </>
                              )}
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
            </div>
          ) : (
            /* Profile Details Tab */
            canteenOnly ? (
              <div className="space-y-4 text-xs text-slate-700 dark:text-slate-300">
                {/* DP & Customer Identity Card */}
                <div className="bg-gradient-to-br from-indigo-950/40 via-slate-900/60 to-slate-950 p-5 rounded-2xl border border-indigo-500/20 flex flex-col sm:flex-row items-center space-y-4 sm:space-y-0 sm:space-x-5">
                  <div className="w-24 h-24 rounded-2xl bg-slate-800 border-2 border-indigo-500/60 shadow-xl overflow-hidden flex items-center justify-center shrink-0">
                    {(canteenMemberData?.DP || airman.photoUrl) ? (
                      <img 
                        src={resolveImageUrl(canteenMemberData?.DP || airman.photoUrl)} 
                        alt="Customer DP" 
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                        onError={(e) => { e.currentTarget.style.display = 'none'; }}
                      />
                    ) : (
                      <User className="w-10 h-10 text-indigo-400" />
                    )}
                  </div>
                  <div className="flex-1 text-center sm:text-left space-y-1">
                    <div className="flex items-center justify-center sm:justify-start space-x-2">
                      <span className="font-mono font-black text-sm text-indigo-400 bg-indigo-950 px-2.5 py-0.5 rounded border border-indigo-800">
                        {canteenMemberData?.['BD No'] || airman.bdNo}
                      </span>
                      <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-800">
                        Active Customer
                      </span>
                    </div>
                    <h3 className="text-lg font-black text-white">
                      {canteenMemberData?.Rank || airman.rank} {canteenMemberData?.Surname || airman.fullName || airman.name}
                    </h3>
                    <p className="text-xs text-slate-400">
                      Canteen Database Record #{canteenMemberData?.airman_id || airman.id}
                    </p>
                  </div>
                </div>

                {/* Financial Summary */}
                <div className="grid grid-cols-3 gap-3">
                  <div className="bg-rose-500/10 border border-rose-500/20 p-3.5 rounded-xl text-center">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-rose-400 block mb-1">
                      Current Due
                    </span>
                    <span className="text-lg font-black text-rose-400">
                      ৳{Number(canteenMemberData?.Due ?? canteenMemberData?.due ?? (airman as any)?.canteenDue ?? 0)}
                    </span>
                  </div>
                  <div className="bg-indigo-500/10 border border-indigo-500/20 p-3.5 rounded-xl text-center">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-400 block mb-1">
                      Total Purchases
                    </span>
                    <span className="text-lg font-black text-indigo-400">
                      ৳{canteenTransactions.filter(t => t.type === 'PURCHASE').reduce((s, c) => s + (Number(c.amount) || 0), 0)}
                    </span>
                  </div>
                  <div className="bg-emerald-500/10 border border-emerald-500/20 p-3.5 rounded-xl text-center">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400 block mb-1">
                      Total Paid
                    </span>
                    <span className="text-lg font-black text-emerald-400">
                      ৳{canteenTransactions.filter(t => t.type === 'BILL PAYMENT').reduce((s, c) => s + (Number(c.amount) || 0), 0)}
                    </span>
                  </div>
                </div>

                {/* Customer Details from Canteen DB Table */}
                <div className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-2.5">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-700">
                    <span className="text-slate-500 font-semibold text-xs">Data Source</span>
                    <span className="font-mono font-bold text-indigo-500 dark:text-indigo-400 text-xs">Canteen Table (Supabase DB)</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 font-semibold text-xs">BD No</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-slate-100 text-sm">{canteenMemberData?.['BD No'] || airman.bdNo}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 font-semibold text-xs">Rank</span>
                    <span className="font-bold text-slate-900 dark:text-slate-100 text-sm">{canteenMemberData?.Rank || airman.rank}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 font-semibold text-xs">Surname / Name</span>
                    <span className="font-bold text-slate-900 dark:text-slate-100 text-sm">{canteenMemberData?.Surname || airman.fullName || airman.name}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 font-semibold text-xs">Contact No</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-slate-100 text-sm">{canteenMemberData?.Contact || canteenMemberData?.['Mobile No'] || airman.mobileNo || 'N/A'}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 font-semibold text-xs">Airman ID</span>
                    <span className="font-mono text-slate-600 dark:text-slate-400 text-xs">{canteenMemberData?.airman_id || airman.id}</span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-4 text-xs text-slate-700 dark:text-slate-300">
                <div className="grid grid-cols-2 gap-3.5 bg-slate-50 dark:bg-slate-800/50 p-4 rounded-2xl border border-slate-200 dark:border-slate-800">
                  <div>
                    <span className="text-[10px] text-slate-400 uppercase tracking-wider block font-bold">
                      BD No
                    </span>
                    <span className="font-mono font-black text-sm text-slate-900 dark:text-slate-100">
                      {airman.bdNo}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 uppercase tracking-wider block font-bold">
                      Rank
                    </span>
                    <span className="font-black text-sm text-slate-900 dark:text-slate-100">
                      {formatAirmanName(airman.rank)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 uppercase tracking-wider block font-bold">
                      Full Name
                    </span>
                    <span className="font-bold text-slate-900 dark:text-slate-100">
                      {effectiveFullName}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 uppercase tracking-wider block font-bold">
                      Trade
                    </span>
                    <span className="font-bold text-slate-900 dark:text-slate-100">
                      {airman.trade}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 uppercase tracking-wider block font-bold">
                      Flight
                    </span>
                    <span className="font-black text-emerald-600 dark:text-emerald-400">
                      {effectiveFlight}
                    </span>
                  </div>
                </div>
                
                <div className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 space-y-2">
                  {variant === 'biodata' && (
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500 font-semibold text-xs">Seniority</span>
                      <div className="flex items-center space-x-2">
                        <span className="font-mono font-black text-emerald-600 dark:text-emerald-400 text-sm bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-800">
                          #{airman.seniority !== undefined ? airman.seniority : 'Auto'}
                        </span>
                        {allowEditDelete && onEditAirman && (role === 'ADMIN' || role === 'SUPER_ADMIN' || role === 'OWNER' || role === 'master_owner') && (
                          <button
                            type="button"
                            onClick={() => { onClose(); onEditAirman(airman); }}
                            className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer bg-emerald-100 dark:bg-emerald-950 px-2 py-0.5 rounded border border-emerald-300 dark:border-emerald-800"
                          >
                            Change
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                  {variant === 'biodata' && (
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500 font-semibold text-xs">Blood Group</span>
                      <span className="font-bold text-slate-900 dark:text-slate-100 text-sm">{airman.bloodGroup || 'N/A'}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 font-semibold text-xs">{variant === 'biodata' ? 'Wing' : 'Wing'}</span>
                    <span className="font-bold text-slate-900 dark:text-slate-100 text-sm">{airman.addressBlock || 'N/A'}</span>
                  </div>
                  {variant === 'biodata' && (
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500 font-semibold text-xs">Permanent Address</span>
                      <span className="font-bold text-slate-900 dark:text-slate-100 text-sm">{airman.permanentAddress || 'N/A'}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 font-semibold text-xs">Contact</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-slate-100 text-sm">{airman.mobileNo || 'N/A'}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 font-semibold text-xs flex items-center space-x-1.5">
                      <Mail className="w-3.5 h-3.5 text-red-500" />
                      <span>Gmail Address</span>
                    </span>
                    {effectiveEmail ? (
                      <a
                        href={`mailto:${effectiveEmail}`}
                        className="font-mono font-bold text-xs text-emerald-600 dark:text-emerald-400 hover:underline bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-800"
                        title="Send Email"
                      >
                        {effectiveEmail}
                      </a>
                    ) : (
                      <div className="flex items-center space-x-1.5">
                        <span className="font-mono text-xs text-slate-400 italic">Not Linked</span>
                        {allowEditDelete && onEditAirman && (
                          <button
                            type="button"
                            onClick={() => { onClose(); onEditAirman(airman); }}
                            className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer bg-emerald-100 dark:bg-emerald-950 px-1.5 py-0.5 rounded border border-emerald-300 dark:border-emerald-800"
                          >
                            + Add Gmail
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  {variant === 'biodata' && (
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500 font-semibold text-xs">Dt of Posting</span>
                      <span className="font-bold text-slate-900 dark:text-slate-100 text-sm">{airman.dateJoined || 'N/A'}</span>
                    </div>
                  )}
                  
                  <div className="flex items-center justify-between pt-2 mt-2 border-t border-slate-200 dark:border-slate-700">
                    <span className="text-slate-500 font-semibold text-xs">Remarks</span>
                    <span className="italic text-slate-600 dark:text-slate-300 text-sm text-right">{airman.remarks || 'None'}</span>
                  </div>
                </div>
              </div>
            )
          )}
        </div>

        {/* Footer */}
        <div className="bg-slate-50 dark:bg-slate-800/60 p-4 border-t border-slate-200 dark:border-slate-800 flex justify-end shrink-0">
          <button
            onClick={onClose}
            className="px-5 py-2 text-xs font-black bg-slate-900 hover:bg-slate-800 text-white rounded-xl transition-colors shadow-xs"
          >
            Close
          </button>
        </div>
      </div>
      {showDeleteConfirm && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-slate-900/80 backdrop-blur-sm p-4 animate-fadeIn rounded-2xl">
          <div className="bg-white dark:bg-slate-800 rounded-2xl p-6 max-w-sm w-full shadow-2xl border border-red-100 dark:border-red-900/30">
            <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-2">Delete Airman?</h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 mb-6">Are you sure you want to completely remove this airman? This action cannot be undone.</p>
            <div className="flex gap-3 justify-end">
              <button 
                onClick={() => setShowDeleteConfirm(false)}
                className="px-4 py-2 rounded-xl text-sm font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
              >
                Cancel
              </button>
              <button 
                onClick={() => {
                  if (onRemoveAirman) onRemoveAirman(airman.id);
                  onClose();
                }}
                className="px-4 py-2 rounded-xl text-sm font-bold bg-red-500 text-white hover:bg-red-600 shadow-sm shadow-red-500/20 transition-all"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

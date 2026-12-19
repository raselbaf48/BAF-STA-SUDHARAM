import { getCustomDuties } from '../utils/customDuties';
import { FlightName, DutyCategoryCode, IDAShift } from '../types';
import { FlightDutyQuota } from './dutyRatios';
import { getOfficeScopedStorageKey, isDefault155UasuOffice } from '../firebase';

export type AllotmentType = 'ratio' | 'equal';

export interface DutyRatioTable {
  id: string;
  serNo?: number;
  title: string; // e.g., 'SECURITY DUTY (88)'
  shortName?: string; // e.g., 'Sy', 'BTF', 'NTF', 'Airfield', 'Halishahar'
  dutyCode: DutyCategoryCode;
  shiftLabel?: string; // e.g. 'Morning', 'Afternoon', 'Night'
  totalRequiredMonth: number;
  totalRequiredDaily?: number;
  dailyRequirements?: number[];
  isDisabled?: boolean;
  eligibleFlights?: import('../types').FlightName[];
  eligibleRanks?: import('../types').Rank[];
  allotmentType?: AllotmentType;
  onParadeOnDutyDay?: boolean; // When ON: Duty er din Parade State e ON Parade thakbe, bt PT State e On Duty thakbe
  dutyOffNextDay?: boolean;    // When ON: Porer din Parade State e Duty Off thakbe
  onPtNextDay?: boolean;       // When ON: Porer din PT State e On PT thakbe; When OFF: PT State e Duty Off thakbe
  flightTargets?: {
    Mechanics?: number;
    Avionics?: number;
    GCS?: number;
    Admin?: number;
  };
  weeklyFlightTargets?: Record<string, Partial<Record<FlightName, number>>>;
  data: {
    Mechanics: number[]; // Array of 31 numbers (index 0 = day 1, index 30 = day 31)
    Avionics: number[];
    GCS: number[];
    Admin: number[];
  };
}

export function getDefaultDutyShortName(tableOrInfo?: {
  id?: string;
  title?: string;
  shortName?: string;
  dutyCode?: string;
  shiftLabel?: string;
}): string {
  if (!tableOrInfo) return 'Sy';
  const id = String(tableOrInfo.id || '').toLowerCase().trim();
  const code = String(tableOrInfo.dutyCode || '').toUpperCase().trim();
  const title = String(tableOrInfo.title || '').trim();
  const titleLower = title.toLowerCase();
  const shiftLower = String(tableOrInfo.shiftLabel || '').toLowerCase().trim();

  if (tableOrInfo.shortName && tableOrInfo.shortName.trim()) {
    const candidate = tableOrInfo.shortName.trim().replace(/\s+(duty\s+off|duty|off)$/i, '').trim() || tableOrInfo.shortName.trim();
    const candUpper = candidate.toUpperCase();
    const isFullBuiltInTitle = [
      'BASE SECURITY',
      'BASE SECURITY DUTY',
      'SECURITY',
      'SECURITY DUTY',
      'BASE TASKFORCE',
      'BASE TASKFORCE DUTY',
      'BASE T/F',
      'NAJIRPARA TASKFORCE',
      'NAJIRPARA TASKFORCE DUTY',
      'NAZIRPARA TASKFORCE',
      'NAZIRPARA TASKFORCE DUTY',
      'NAZIRPARA T/F',
      'IDAC MORNING',
      'IDAC  MORNING',
      'IDAC AFTERNOON',
      'IDAC NIGHT',
      'IDA CENTER',
    ].includes(candUpper);
    if (!isFullBuiltInTitle) {
      return candidate;
    }
  }

  if (id === 'security_duty' || ['GD', 'SY', 'SY_DUTY', 'SECURITY', 'GUARD_DUTY'].includes(code) || titleLower.includes('security')) {
    return 'Sy';
  }
  if (id === 'base_tf' || code === 'BTF' || titleLower.includes('base taskforce') || titleLower.includes('base t/f')) {
    return 'BTF';
  }
  if (id === 'nazirpara_tf' || code === 'NTF' || titleLower.includes('najirpara') || titleLower.includes('nazirpara')) {
    return 'NTF';
  }
  if (id === 'airport_duty' || code === 'AIRPORT' || code === 'AIRFIELD' || titleLower.includes('airfield') || titleLower.includes('airport')) {
    return 'Airfield';
  }
  if (id === 'halishahar_tf_duty' || id === 'halishahar_duty' || code === 'HALISHAHAR' || titleLower.includes('halishahar')) {
    return 'Halishahar';
  }
  if (id === 'idac_mor' || ((code === 'IDAC' || code === 'IDA') && shiftLower === 'morning') || titleLower.includes('idac  morning') || titleLower.includes('idac morning')) {
    return 'IDAC "A"';
  }
  if (id === 'idac_an' || ((code === 'IDAC' || code === 'IDA') && shiftLower === 'afternoon') || titleLower.includes('idac afternoon')) {
    return 'IDAC "B"';
  }
  if (id === 'idac_nt' || ((code === 'IDAC' || code === 'IDA') && shiftLower === 'night') || titleLower.includes('idac night')) {
    return 'IDAC "C"';
  }
  if (id === 'reception_duty' || code === 'RECEPTION' || titleLower.includes('receiption') || titleLower.includes('reception')) {
    return 'Reception';
  }
  if (code === 'ESCORT' || code === 'ESC' || code === 'ESCT' || code.includes('1794394') || titleLower.includes('escort')) {
    return 'Esct';
  }
  if (title) {
    const stripped = title.replace(/\s+(duty|off)$/i, '').trim();
    return stripped || title;
  }
  return code || 'Duty';
}

export const INITIAL_OFFICIAL_DUTY_MATRIX: DutyRatioTable[] = [
  // 1. BASE SECURITY DUTY
  {
    id: 'security_duty',
    serNo: 1,
    title: 'BASE SECURITY DUTY',
    shortName: 'Sy',
    dutyCode: 'GD',
    allotmentType: 'ratio',
    onParadeOnDutyDay: false,
    dutyOffNextDay: true,
    onPtNextDay: true,
    totalRequiredMonth: 88,
    totalRequiredDaily: 3,
    eligibleFlights: ['Mechanics', 'Avionics', 'GCS', 'Admin'],
    eligibleRanks: ['Cpl', 'LAC', 'AC-1', 'AC-2'],
    data: {
      Mechanics: [1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,0,1,0,1,1,1,0],
      Avionics:  [0,1,0,1,0,1,0,0,1,0,1,0,0,1,0,1,0,1,0,0,1,0,1,0,1,1,1,1,1,1,0],
      GCS:       [1,1,1,1,1,1,1,1,1,2,1,1,1,0,1,1,1,0,1,1,1,1,1,1,1,1,1,0,0,0,1],
      Admin:     [1,0,1,0,1,0,0,1,0,0,0,1,0,1,1,0,1,1,0,1,0,1,0,1,0,0,1,1,1,1,1],
    },
  },
  // 2. BASE TASKFORCE DUTY
  {
    id: 'base_tf',
    serNo: 2,
    title: 'BASE TASKFORCE DUTY',
    shortName: 'BTF',
    dutyCode: 'BTF',
    allotmentType: 'ratio',
    onParadeOnDutyDay: false,
    dutyOffNextDay: true,
    onPtNextDay: true,
    totalRequiredMonth: 22,
    totalRequiredDaily: 1,
    eligibleFlights: ['Mechanics', 'Avionics', 'GCS', 'Admin'],
    eligibleRanks: ['Sgt', 'Cpl', 'LAC', 'AC-1', 'AC-2'],
    data: {
      Mechanics: [0,1,1,1,1,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0,0,0,0,1,0,0,0,0,0,0,0],
      Avionics:  [0,0,0,0,0,1,1,0,0,1,1,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0],
      GCS:       [0,0,0,0,0,0,0,1,0,0,0,1,0,1,1,1,0,0,0,0,0,1,1,0,1,0,0,0,0,0,0],
      Admin:     [1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],
    },
  },
  // 3. NAJIRPARA TASKFORCE DUTY
  {
    id: 'nazirpara_tf',
    serNo: 3,
    title: 'NAJIRPARA TASKFORCE DUTY',
    shortName: 'NTF',
    dutyCode: 'NTF',
    allotmentType: 'ratio',
    onParadeOnDutyDay: false,
    dutyOffNextDay: true,
    onPtNextDay: true,
    totalRequiredMonth: 40,
    totalRequiredDaily: 1,
    eligibleFlights: ['Mechanics', 'Avionics', 'GCS', 'Admin'],
    eligibleRanks: ['Sgt', 'Cpl', 'LAC', 'AC-1', 'AC-2'],
    data: {
      Mechanics: [1,0,0,0,1,0,1,1,0,1,1,0,0,0,1,1,0,0,1,1,0,0,0,1,1,0,1,1,0,0,1],
      Avionics:  [0,0,1,0,0,0,0,0,0,0,0,0,0,1,0,0,1,0,1,0,0,1,1,1,0,0,1,0,0,1,0],
      GCS:       [1,1,0,1,0,1,0,0,1,1,0,1,1,0,1,0,0,1,0,0,1,0,0,0,0,1,0,0,1,1,1],
      Admin:     [0,0,0,0,0,0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],
    },
  },
  // 4. IDAC MORNING
  {
    id: 'idac_mor',
    serNo: 4,
    title: 'IDAC  MORNING',
    shortName: 'IDAC "A"',
    dutyCode: 'IDAC',
    shiftLabel: 'Morning',
    allotmentType: 'ratio',
    onParadeOnDutyDay: false,
    dutyOffNextDay: false,
    totalRequiredMonth: 31,
    totalRequiredDaily: 1,
    eligibleFlights: ['Mechanics', 'Avionics', 'GCS', 'Admin'],
    eligibleRanks: ['Sgt', 'Cpl', 'LAC', 'AC-1', 'AC-2'],
    data: {
      Mechanics: [0,0,0,0,1,1,0,0,0,1,1,0,1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,0,1,1,0],
      Avionics:  [0,0,0,1,0,0,0,0,0,0,0,1,0,0,0,0,0,0,1,0,0,0,0,1,0,0,0,0,0,0,0],
      GCS:       [1,1,1,0,0,0,1,1,1,0,0,0,0,1,1,1,1,0,0,1,1,1,0,0,0,1,1,1,0,0,1],
      Admin:     [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,0,0,0,0,0,0],
    },
  },
  // 5. IDAC AFTERNOON
  {
    id: 'idac_an',
    serNo: 5,
    title: 'IDAC AFTERNOON ',
    shortName: 'IDAC "B"',
    dutyCode: 'IDAC',
    shiftLabel: 'Afternoon',
    allotmentType: 'ratio',
    onParadeOnDutyDay: false,
    dutyOffNextDay: false,
    totalRequiredMonth: 31,
    totalRequiredDaily: 1,
    eligibleFlights: ['Mechanics', 'Avionics', 'GCS', 'Admin'],
    eligibleRanks: ['Sgt', 'Cpl', 'LAC', 'AC-1', 'AC-2'],
    data: {
      Mechanics: [0,1,1,1,0,0,1,1,1,0,0,0,0,1,1,1,1,0,0,1,0,1,0,0,1,1,1,0,0,0,0],
      Avionics:  [1,0,0,0,0,1,0,0,0,1,1,0,1,0,0,0,0,1,0,0,1,0,0,0,0,0,0,1,0,1,1],
      GCS:       [0,0,0,0,1,0,0,0,0,0,0,1,0,0,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1,0,0],
      Admin:     [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0],
    },
  },
  // 6. IDAC NIGHT
  {
    id: 'idac_nt',
    serNo: 6,
    title: 'IDAC NIGHT',
    shortName: 'IDAC "C"',
    dutyCode: 'IDAC',
    shiftLabel: 'Night',
    allotmentType: 'ratio',
    onParadeOnDutyDay: true,
    dutyOffNextDay: true,
    onPtNextDay: true,
    totalRequiredMonth: 62,
    totalRequiredDaily: 2,
    eligibleFlights: ['Mechanics', 'Avionics', 'GCS', 'Admin'],
    eligibleRanks: ['Sgt', 'Cpl', 'LAC', 'AC-1', 'AC-2'],
    data: {
      Mechanics: [1,1,1,1,0,1,0,1,0,1,1,1,1,0,1,0,1,1,1,0,1,1,1,1,0,0,1,1,1,1,1],
      Avionics:  [1,0,0,0,1,0,1,1,1,0,0,1,0,1,1,1,0,0,1,1,0,0,0,1,1,1,0,0,0,0,0],
      GCS:       [0,1,1,1,1,1,0,0,1,1,1,0,1,1,0,1,1,0,0,1,1,1,1,0,1,1,1,1,1,1,1],
      Admin:     [0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0],
    },
  },
  // 7. AIRFIELD DUTY
  {
    id: 'airport_duty',
    serNo: 7,
    title: 'AIRFIELD DUTY',
    shortName: 'Airfield',
    dutyCode: 'AIRPORT',
    allotmentType: 'equal',
    onParadeOnDutyDay: false,
    dutyOffNextDay: true,
    onPtNextDay: true,
    totalRequiredMonth: 93,
    totalRequiredDaily: 3,
    eligibleFlights: ['Mechanics', 'Avionics', 'GCS'],
    eligibleRanks: ['Sgt', 'Cpl', 'LAC', 'AC-1', 'AC-2'],
    data: {
      Mechanics: [1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1],
      Avionics:  [1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1],
      GCS:       [1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1],
      Admin:     [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],
    },
  },
  // 8. RECEIPTION DUTY
  {
    id: 'reception_duty',
    serNo: 8,
    title: 'RECEIPTION DUTY',
    shortName: 'Reception',
    dutyCode: 'RECEPTION',
    allotmentType: 'ratio',
    onParadeOnDutyDay: false,
    dutyOffNextDay: false,
    totalRequiredMonth: 31,
    totalRequiredDaily: 1,
    eligibleFlights: ['Mechanics', 'Avionics', 'GCS', 'Admin'],
    eligibleRanks: ['Sgt', 'Cpl', 'LAC', 'AC-1', 'AC-2'],
    data: {
      Mechanics: [1,0,1,1,0,0,1,0,1,0,0,0,0,1,0,0,1,0,0,0,1,1,0,0,1,1,0,0,0,0,0],
      Avionics:  [0,1,0,0,0,0,0,0,0,0,1,0,1,0,0,1,0,0,0,1,0,0,0,0,0,0,0,0,0,1,1],
      GCS:       [0,0,0,0,1,1,0,1,0,0,0,1,0,0,1,0,0,1,1,0,0,0,1,1,0,0,1,0,1,0,0],
      Admin:     [0,0,0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1,0,0,0],
    },
  },
  // 9. HALISHAHAR TASKFORCE DUTY
  {
    id: 'halishahar_tf_duty',
    serNo: 9,
    title: 'HALISHAHAR TASKFORCE DUTY',
    shortName: 'Halishahar',
    dutyCode: 'HALISHAHAR' as DutyCategoryCode,
    allotmentType: 'equal',
    onParadeOnDutyDay: false,
    dutyOffNextDay: true,
    onPtNextDay: true,
    totalRequiredMonth: 7,
    totalRequiredDaily: 1,
    eligibleFlights: ['Mechanics', 'Avionics', 'GCS', 'Admin'],
    eligibleRanks: ['Sgt', 'Cpl', 'LAC', 'AC-1', 'AC-2'],
    dailyRequirements: [1,1,1,1,1,1,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],
    data: {
      Mechanics: [1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],
      Avionics:  [0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],
      GCS:       [0,0,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],
      Admin:     [0,0,0,1,1,1,1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],
    },
  },
];

export function parseDayNumber(dateStr: string): number {
  if (!dateStr) return 1;
  const trimmed = dateStr.trim();
  // Handle ISO or YYYY-MM-DD
  if (trimmed.includes('-')) {
    const parts = trimmed.split('-');
    if (parts.length >= 3) {
      const d = parseInt(parts[2].slice(0, 2), 10);
      if (!isNaN(d) && d >= 1 && d <= 31) return d;
    }
  }
  // Handle MM/DD/YYYY or DD/MM/YYYY
  if (trimmed.includes('/')) {
    const parts = trimmed.split('/');
    if (parts.length >= 3) {
      // In MM/DD/YYYY, parts[1] is the day
      const d1 = parseInt(parts[1], 10);
      if (!isNaN(d1) && d1 >= 1 && d1 <= 31) return d1;
      // In DD/MM/YYYY, parts[0] is the day
      const d0 = parseInt(parts[0], 10);
      if (!isNaN(d0) && d0 >= 1 && d0 <= 31) return d0;
      const d2 = parseInt(parts[2], 10);
      if (!isNaN(d2) && d2 >= 1 && d2 <= 31) return d2;
    }
  }
  const dt = new Date(trimmed);
  if (!isNaN(dt.getTime())) {
    return dt.getDate();
  }
  return 1;
}

export interface DutyRatioVersion {
  id: string;
  applyFromDate: string; // YYYY-MM-DD
  title: string;
  matrix: DutyRatioTable[];
  createdAt: string;
  updatedAt?: string;
  notes?: string;
}

export const MATRIX_STORAGE_KEY = 'baf_official_duty_matrix_v4';
export const RATIO_HISTORY_STORAGE_KEY = 'baf_duty_ratio_history_v1';

function getMatrixStorageKey(): string {
  return getOfficeScopedStorageKey(MATRIX_STORAGE_KEY);
}

function getRatioHistoryStorageKey(): string {
  return getOfficeScopedStorageKey(RATIO_HISTORY_STORAGE_KEY);
}

function getMatrixMetadataStorageKey(): string {
  return getOfficeScopedStorageKey('baf_duty_matrix_metadata');
}

const NEW_OFFICE_EXCLUDED_DUTY_IDS = new Set([
  'idac_mor',
  'idac_an',
  'idac_nt',
  'reception_duty',
]);
const NEW_OFFICE_EXCLUDED_DUTY_CODES = new Set([
  'IDAC',
  'RECEPTION',
]);

export function isDutyExcludedForNewOffice(tableOrCode: { id?: string; dutyCode?: string } | string): boolean {
  if (isDefault155UasuOffice()) return false;
  if (typeof tableOrCode === 'string') {
    const code = tableOrCode.trim();
    return NEW_OFFICE_EXCLUDED_DUTY_IDS.has(code.toLowerCase()) || NEW_OFFICE_EXCLUDED_DUTY_CODES.has(code.toUpperCase());
  }
  const idLower = String(tableOrCode?.id || '').trim().toLowerCase();
  const codeUpper = String(tableOrCode?.dutyCode || '').trim().toUpperCase();
  return NEW_OFFICE_EXCLUDED_DUTY_IDS.has(idLower) || NEW_OFFICE_EXCLUDED_DUTY_CODES.has(codeUpper);
}

export function getInitialDutyMatrixForActiveOffice(): DutyRatioTable[] {
  if (isDefault155UasuOffice()) {
    return INITIAL_OFFICIAL_DUTY_MATRIX.map((t) => ({
      ...t,
      data: {
        Mechanics: [...t.data.Mechanics],
        Avionics: [...t.data.Avionics],
        GCS: [...t.data.GCS],
        Admin: [...t.data.Admin],
      },
    }));
  }
  // Brand-new office: include only the 5 standard duties (Base Security Duty, Base Taskforce Duty, Najirpara Taskforce Duty, Airfield Duty, Halishahar Duty)
  const newOfficeTitles: Record<string, string> = {
    security_duty: 'BASE SECURITY DUTY',
    base_tf: 'BASE TASKFORCE DUTY',
    nazirpara_tf: 'NAJIRPARA TASKFORCE DUTY',
    airport_duty: 'AIRFIELD DUTY',
    halishahar_tf_duty: 'HALISHAHAR DUTY',
  };
  return INITIAL_OFFICIAL_DUTY_MATRIX
    .filter((t) => !isDutyExcludedForNewOffice(t))
    .map((t, idx) => ({
      ...t,
      serNo: idx + 1,
      title: newOfficeTitles[t.id] || t.title,
      totalRequiredMonth: 0,
      totalRequiredDaily: 0,
      dailyRequirements: t.dailyRequirements ? Array(31).fill(0) : undefined,
      data: {
        Mechanics: Array(31).fill(0),
        Avionics: Array(31).fill(0),
        GCS: Array(31).fill(0),
        Admin: Array(31).fill(0),
      },
    }));
}

export function normalizeDateToISOStr(val: any): string {
  if (!val) return '';
  if (val instanceof Date) {
    if (isNaN(val.getTime())) return '';
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  const dMmmMatch = s.match(/^(\d{1,2})[-\s/]([A-Za-z]{3})[-\s/](\d{2,4})$/);
  if (dMmmMatch) {
    const day = parseInt(dMmmMatch[1], 10);
    const monthStr = dMmmMatch[2].toLowerCase();
    let year = parseInt(dMmmMatch[3], 10);
    if (year < 100) year += year >= 50 ? 1900 : 2000;
    const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const monthIdx = months.indexOf(monthStr);
    if (monthIdx >= 0) {
      return `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  const dmyMatch = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (dmyMatch) {
    const day = parseInt(dmyMatch[1], 10);
    const month = parseInt(dmyMatch[2], 10);
    let year = parseInt(dmyMatch[3], 10);
    if (year < 100) year += year >= 50 ? 1900 : 2000;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  const dt = new Date(s);
  if (!isNaN(dt.getTime())) {
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return s;
}

export function sanitizeDutyMatrix(matrix: DutyRatioTable[]): DutyRatioTable[] {
  return matrix.map((m, idx) => {
    const copy = { ...m };
    copy.serNo = copy.serNo !== undefined && copy.serNo !== null ? Number(copy.serNo) : (idx + 1);
    if (copy.dailyRequirements && Array.isArray(copy.dailyRequirements) && copy.dailyRequirements.length > 0) {
      copy.totalRequiredMonth = copy.dailyRequirements.reduce((a, b) => a + (Number(b) || 0), 0);
    } else if (!copy.totalRequiredMonth && copy.totalRequiredDaily) {
      copy.totalRequiredMonth = copy.totalRequiredDaily * 31;
    }
    return copy;
  });
}

export function getStoredDutyMatrixInternal(): DutyRatioTable[] {
  const activeDefaults = getInitialDutyMatrixForActiveOffice();
  try {
    if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
      return [...activeDefaults];
    }
    const raw =
      localStorage.getItem(getMatrixStorageKey()) ||
      (isDefault155UasuOffice() ? localStorage.getItem('baf_official_duty_matrix_v3') : null);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const defaultsMap = new Map(activeDefaults.map((t) => [t.id, t]));
        const updatedParsed = parsed
          .filter((t: DutyRatioTable) => !isDutyExcludedForNewOffice(t))
          .map((t: DutyRatioTable) => {
          const defT = defaultsMap.get(t.id);
          let title = t.title || defT?.title || '';
          if (defT) {
            const cleanT = title.toLowerCase().replace(/[^a-z0-9]/g, '');
            if (
              cleanT === 'securityduty88' ||
              cleanT === 'basetf22' ||
              cleanT === 'nazirparatarforce40' ||
              cleanT === 'nazirparataforce40' ||
              cleanT === 'nazirparaf40' ||
              cleanT === 'nazirparattf40' ||
              cleanT === 'nazirparaf' ||
              cleanT === 'idacmor31' ||
              cleanT === 'idacan31' ||
              cleanT === 'idacnt62' ||
              cleanT === 'halishahartf' ||
              (!isDefault155UasuOffice() && (cleanT === 'halishahartaskforceduty' || cleanT === 'nazirparataskforceduty'))
            ) {
              title = defT.title;
            }
          }
          const eligFlights = t.eligibleFlights || defT?.eligibleFlights;
          const isSingleFlt = eligFlights && eligFlights.length === 1;
          return {
            ...t,
            title,
            shortName: t.shortName || defT?.shortName || getDefaultDutyShortName({ ...t, title }),
            dutyCode: defT?.dutyCode || t.dutyCode,
            eligibleFlights: eligFlights,
            eligibleRanks: t.eligibleRanks || defT?.eligibleRanks,
            allotmentType: isSingleFlt ? 'equal' : (t.allotmentType || defT?.allotmentType),
            flightTargets: t.flightTargets,
            onParadeOnDutyDay: t.onParadeOnDutyDay !== undefined ? t.onParadeOnDutyDay : defT?.onParadeOnDutyDay,
            dutyOffNextDay: t.dutyOffNextDay !== undefined ? t.dutyOffNextDay : defT?.dutyOffNextDay,
            onPtNextDay: t.onPtNextDay !== undefined ? t.onPtNextDay : (defT?.onPtNextDay !== undefined ? defT.onPtNextDay : (t.dutyOffNextDay ? true : undefined)),
          };
        });
        const existingIds = new Set(updatedParsed.map((t: DutyRatioTable) => t.id));
        const missing = activeDefaults.filter((t) => !existingIds.has(t.id));
        const customDuties = getCustomDuties();
        const validCustomKeys = new Set<string>();
        customDuties.forEach(cd => {
          const cLower = cd.code.toLowerCase();
          validCustomKeys.add(cd.code);
          validCustomKeys.add(cLower);
          validCustomKeys.add(cLower + '_duty');
        });
        const officialIds = new Set(activeDefaults.map(t => t.id));
        
        let finalMatrix: DutyRatioTable[] = updatedParsed.filter(t =>
          !isDutyExcludedForNewOffice(t) &&
          (
            officialIds.has(t.id) ||
            validCustomKeys.has(t.id) ||
            validCustomKeys.has(String(t.id || '').toLowerCase()) ||
            validCustomKeys.has(String(t.dutyCode || '')) ||
            validCustomKeys.has(String(t.dutyCode || '').toLowerCase())
          )
        );
        
        if (missing.length > 0) {
          finalMatrix = [...finalMatrix, ...missing];
        }

        if (typeof window !== 'undefined' && !localStorage.getItem('baf_cleared_auto_flight_targets_v4')) {
          finalMatrix.forEach(t => {
            delete t.flightTargets;
          });
          localStorage.setItem('baf_cleared_auto_flight_targets_v4', 'true');
        }

        try {
          const metaRaw = localStorage.getItem(getMatrixMetadataStorageKey());
          if (metaRaw) {
            const parsedMeta = JSON.parse(metaRaw);
            if (Array.isArray(parsedMeta)) {
              parsedMeta.forEach((m: any) => {
                const isDis = m.isDisabled === true || String(m.isDisabled) === 'true' ||
                  m.is_disabled === true || String(m.is_disabled) === 'true' ||
                  String(m.status || '').toLowerCase() === 'disable' ||
                  String(m.status || '').toLowerCase() === 'disabled';
                if (isDis) {
                  const match = finalMatrix.find(t => t.id === m.id || t.title.toLowerCase().trim() === String(m.title || '').toLowerCase().trim());
                  if (match) match.isDisabled = true;
                }
              });
            }
          }
        } catch (e) {}

        if (isDefault155UasuOffice()) {
          const secTable = finalMatrix.find(t => t.id === 'security_duty');
          if (secTable && secTable.data?.Mechanics && secTable.data?.Admin) {
            const mechSum = secTable.data.Mechanics.reduce((a: number, b: number) => a + b, 0);
            const adminSum = secTable.data.Admin.reduce((a: number, b: number) => a + b, 0);
            if (mechSum === 33 && adminSum === 6) {
              const defSec = activeDefaults.find(t => t.id === 'security_duty');
              if (defSec) {
                secTable.data = {
                  Mechanics: [...defSec.data.Mechanics],
                  Avionics: [...defSec.data.Avionics],
                  GCS: [...defSec.data.GCS],
                  Admin: [...defSec.data.Admin],
                };
                try {
                  localStorage.setItem(getMatrixStorageKey(), JSON.stringify(finalMatrix));
                } catch (e) {}
              }
            }
          }
        }
        
        const existingMatrixKeys = new Set<string>();
        finalMatrix.forEach(t => {
          if (t.id) existingMatrixKeys.add(String(t.id).toLowerCase());
          if (t.dutyCode) existingMatrixKeys.add(String(t.dutyCode).toLowerCase());
        });
        customDuties.forEach(cd => {
           const cLower = cd.code.toLowerCase();
           const id = cLower + '_duty';
           const existingTable = finalMatrix.find(t =>
             t.id === cd.code ||
             String(t.id || '').toLowerCase() === cLower ||
             String(t.id || '').toLowerCase() === id ||
             String(t.dutyCode || '').toLowerCase() === cLower
           );
           if (existingTable) {
             if (!existingTable.shortName && cd.shortName) {
               existingTable.shortName = cd.shortName;
             }
             if (existingTable.onParadeOnDutyDay === undefined && cd.onParadeOnDutyDay !== undefined) {
               existingTable.onParadeOnDutyDay = cd.onParadeOnDutyDay;
             }
             if (existingTable.dutyOffNextDay === undefined && cd.dutyOffNextDay !== undefined) {
               existingTable.dutyOffNextDay = cd.dutyOffNextDay;
             }
             if (existingTable.onPtNextDay === undefined && cd.onPtNextDay !== undefined) {
               existingTable.onPtNextDay = cd.onPtNextDay;
             }
           } else if (!existingMatrixKeys.has(id) && !existingMatrixKeys.has(cLower)) {
               const isEscort = cLower.includes('1794394') || cd.name.toLowerCase().includes('escort');
               finalMatrix.push({
                  id,
                  title: cd.name,
                  shortName: cd.shortName || getDefaultDutyShortName({ id, title: cd.name, dutyCode: cd.code }),
                  dutyCode: cd.code as any,
                  allotmentType: cd.allotmentType || 'ratio',
                  eligibleFlights: cd.eligibleFlights || ["Mechanics", "Avionics", "GCS", "Admin"],
                  eligibleRanks: cd.eligibleRanks || ["Sgt", "Cpl", "LAC", "AC-1", "AC-2"],
                  onParadeOnDutyDay: cd.onParadeOnDutyDay ?? false,
                  dutyOffNextDay: cd.dutyOffNextDay ?? (isEscort ? true : undefined),
                  onPtNextDay: cd.onPtNextDay ?? (cd.dutyOffNextDay || isEscort ? true : undefined),
                  totalRequiredMonth: 0,
                  totalRequiredDaily: 0,
                  data: {
                    Mechanics: Array(31).fill(0),
                    Avionics: Array(31).fill(0),
                    GCS: Array(31).fill(0),
                    Admin: Array(31).fill(0),
                  }
               });
           }
        });

        finalMatrix.sort((a, b) => {
          if (a.serNo !== undefined && b.serNo !== undefined) return Number(a.serNo) - Number(b.serNo);
          if (a.serNo !== undefined) return -1;
          if (b.serNo !== undefined) return 1;
          return 0;
        });

        finalMatrix.forEach((d, idx) => {
          d.serNo = idx + 1;
        });

        return finalMatrix;
      }
    }
  } catch (e) {
    console.error('Failed to load stored duty matrix:', e);
  }
  
  const baseMatrix = [...activeDefaults];
  const customDuties = getCustomDuties();
  customDuties.forEach(cd => {
      const cLower = cd.code.toLowerCase();
      const id = cLower + '_duty';
      if (!baseMatrix.find(t => String(t.id || '').toLowerCase() === id || String(t.id || '').toLowerCase() === cLower || String(t.dutyCode || '').toLowerCase() === cLower)) {
          const isEscort = cLower.includes('1794394') || cd.name.toLowerCase().includes('escort');
          baseMatrix.push({
             id,
             title: cd.name,
             dutyCode: cd.code as any,
             allotmentType: cd.allotmentType || 'ratio',
             eligibleFlights: cd.eligibleFlights || ["Mechanics", "Avionics", "GCS", "Admin"],
             eligibleRanks: cd.eligibleRanks || ["Sgt", "Cpl", "LAC", "AC-1", "AC-2"],
             onParadeOnDutyDay: cd.onParadeOnDutyDay ?? false,
             dutyOffNextDay: cd.dutyOffNextDay ?? (isEscort ? true : undefined),
             onPtNextDay: cd.onPtNextDay ?? (cd.dutyOffNextDay || isEscort ? true : undefined),
             totalRequiredMonth: 0,
             totalRequiredDaily: 0,
             data: {
               Mechanics: Array(31).fill(0),
               Avionics: Array(31).fill(0),
               GCS: Array(31).fill(0),
               Admin: Array(31).fill(0),
             }
          });
      }
  });

  baseMatrix.sort((a, b) => {
    if (a.serNo !== undefined && b.serNo !== undefined) return Number(a.serNo) - Number(b.serNo);
    if (a.serNo !== undefined) return -1;
    if (b.serNo !== undefined) return 1;
    return 0;
  });

  baseMatrix.forEach((d, idx) => {
    d.serNo = idx + 1;
  });

  return baseMatrix;
}

export function getTodayLocalISOStr(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function cloneDutyMatrix(matrix: DutyRatioTable[]): DutyRatioTable[] {
  if (!Array.isArray(matrix)) return [];
  return matrix.map((t) => ({
    ...t,
    dailyRequirements: Array.isArray(t.dailyRequirements) ? [...t.dailyRequirements] : undefined,
    eligibleFlights: Array.isArray(t.eligibleFlights) ? [...t.eligibleFlights] : undefined,
    eligibleRanks: Array.isArray(t.eligibleRanks) ? [...t.eligibleRanks] : undefined,
    flightTargets: t.flightTargets ? { ...t.flightTargets } : undefined,
    weeklyFlightTargets: t.weeklyFlightTargets
      ? Object.fromEntries(
          Object.entries(t.weeklyFlightTargets).map(([wk, val]) => [wk, val ? { ...val } : val])
        )
      : undefined,
    data: {
      Mechanics: Array.isArray(t.data?.Mechanics) ? [...t.data.Mechanics] : Array(31).fill(0),
      Avionics: Array.isArray(t.data?.Avionics) ? [...t.data.Avionics] : Array(31).fill(0),
      GCS: Array.isArray(t.data?.GCS) ? [...t.data.GCS] : Array(31).fill(0),
      Admin: Array.isArray(t.data?.Admin) ? [...t.data.Admin] : Array(31).fill(0),
    },
  }));
}

function getVersionForDateFromHistory(history: DutyRatioVersion[], dateStr?: string): DutyRatioVersion | undefined {
  if (!Array.isArray(history) || history.length === 0) return undefined;
  const normalized = history
    .map((v) => ({
      ...v,
      applyFromDate: normalizeDateToISOStr(v.applyFromDate) || v.applyFromDate || '2026-01-01',
    }))
    .sort((a, b) => (a.applyFromDate || '').localeCompare(b.applyFromDate || ''));

  const targetISO = (dateStr ? normalizeDateToISOStr(dateStr) : '') || getTodayLocalISOStr();
  const applicable = normalized.filter((v) => (v.applyFromDate || '') <= targetISO);
  if (applicable.length > 0) {
    return applicable[applicable.length - 1];
  }
  return normalized[0];
}

function buildMatrixMetadata(matrix: DutyRatioTable[]) {
  return matrix.map((m) => ({
    id: m.id,
    serNo: m.serNo,
    title: m.title,
    shortName: m.shortName,
    dutyCode: m.dutyCode,
    shiftLabel: m.shiftLabel,
    eligibleFlights: m.eligibleFlights,
    eligibleRanks: m.eligibleRanks,
    allotmentType: m.allotmentType,
    flightTargets: m.flightTargets,
    isDisabled: m.isDisabled,
    totalRequiredDaily: m.totalRequiredDaily,
    totalRequiredMonth: m.totalRequiredMonth,
    dailyRequirements: m.dailyRequirements,
    onParadeOnDutyDay: m.onParadeOnDutyDay,
    dutyOffNextDay: m.dutyOffNextDay,
    onPtNextDay: m.onPtNextDay,
  }));
}

function persistActiveTodayMatrixToStorage(
  activeTodayMatrix: DutyRatioTable[],
  historyToSync?: DutyRatioVersion[]
) {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  const sanitizedActive = sanitizeDutyMatrix(cloneDutyMatrix(activeTodayMatrix));
  const metadata = buildMatrixMetadata(sanitizedActive);

  localStorage.setItem(getMatrixStorageKey(), JSON.stringify(sanitizedActive));
  localStorage.setItem(getMatrixMetadataStorageKey(), JSON.stringify(metadata));
  localStorage.setItem(getOfficeScopedStorageKey('baf_duty_matrix_full'), JSON.stringify(sanitizedActive));
  localStorage.setItem('baf_pending_sync', 'true');
  localStorage.setItem('baf_matrix_last_modified', String(Date.now()));

  if (typeof fetch !== 'undefined' && isDefault155UasuOffice()) {
    const nowIso = new Date().toISOString();
    let effectiveHistory: DutyRatioVersion[] | undefined = historyToSync;
    if (!effectiveHistory || !Array.isArray(effectiveHistory)) {
      try {
        const rawHist = localStorage.getItem(getRatioHistoryStorageKey());
        if (rawHist) {
          const parsedHist = JSON.parse(rawHist);
          if (Array.isArray(parsedHist) && parsedHist.length > 0) {
            effectiveHistory = parsedHist;
          }
        }
      } catch {}
    }

    const payload: Array<{ setting_key: string; setting_value: string; updated_at: string }> = [
      {
        setting_key: 'baf_official_duty_matrix_v4',
        setting_value: JSON.stringify(sanitizedActive),
        updated_at: nowIso,
      },
      {
        setting_key: 'baf_duty_matrix_metadata',
        setting_value: JSON.stringify(metadata),
        updated_at: nowIso,
      },
      {
        setting_key: 'baf_duty_matrix_full',
        setting_value: JSON.stringify(sanitizedActive),
        updated_at: nowIso,
      },
    ];
    if (effectiveHistory && Array.isArray(effectiveHistory) && effectiveHistory.length > 0) {
      payload.push({
        setting_key: 'baf_duty_ratio_history_v1',
        setting_value: JSON.stringify(effectiveHistory),
        updated_at: nowIso,
      });
    }
    fetch('/api/supabase/rest/v1/app_settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch((err) => console.warn('Could not persist matrix to server app_settings:', err));
  }
}

export function repairLegacyAccidentalOct6History(history: DutyRatioVersion[]): {
  repaired: DutyRatioVersion[];
  didRepair: boolean;
} {
  if (!Array.isArray(history) || history.length === 0) {
    return { repaired: history, didRepair: false };
  }
  const accOct6Idx = history.findIndex(
    (v) => v && v.id === 'ratio_v_1795337838732' && normalizeDateToISOStr(v.applyFromDate) === '2026-10-06'
  );
  if (accOct6Idx === -1) {
    return { repaired: history, didRepair: false };
  }

  const repairTs = '2026-11-30T06:10:00.000Z';
  const accOct6 = history[accOct6Idx];
  const oldBase = history.find((v) => normalizeDateToISOStr(v?.applyFromDate) === '2026-01-01');
  const next: DutyRatioVersion[] = [];

  next.push({
    id: 'ratio_version_base',
    applyFromDate: '2026-01-01',
    title: 'All Duty Ratio',
    matrix: cloneDutyMatrix(INITIAL_OFFICIAL_DUTY_MATRIX),
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: repairTs,
    notes: 'Official Baseline Duty Ratio (01 Jan 26 – 07 Oct 26)',
  });

  if (oldBase && Array.isArray(oldBase.matrix) && oldBase.matrix.length > 0 && !history.some((v) => normalizeDateToISOStr(v?.applyFromDate) === '2026-10-08')) {
    next.push({
      id: 'ratio_v_2026_10_08',
      applyFromDate: '2026-10-08',
      title: 'All Duty Ratio (08 Oct 26)',
      matrix: cloneDutyMatrix(oldBase.matrix),
      createdAt: '2026-10-08T00:00:00.000Z',
      updatedAt: repairTs,
      notes: 'Updated Duty Ratio effective 08 Oct 26 – 28 Nov 26',
    });
  }

  if (!history.some((v) => normalizeDateToISOStr(v?.applyFromDate) === '2026-11-29')) {
    next.push({
      id: 'ratio_v_2026_11_29',
      applyFromDate: '2026-11-29',
      title: 'All Duty Ratio (29 Nov 26)',
      matrix: cloneDutyMatrix(accOct6.matrix || []),
      createdAt: accOct6.createdAt || '2026-11-29T00:00:00.000Z',
      updatedAt: repairTs,
      notes: 'Current Duty Ratio effective from 29 Nov 26',
    });
  }

  history.forEach((v) => {
    const dt = normalizeDateToISOStr(v?.applyFromDate) || v?.applyFromDate;
    if (!dt) return;
    if (v.id === 'ratio_v_1795337838732' && dt === '2026-10-06') return;
    if (dt === '2026-01-01') return;
    if (!next.some((x) => normalizeDateToISOStr(x.applyFromDate) === dt)) {
      next.push({ ...v, applyFromDate: dt, matrix: cloneDutyMatrix(v.matrix || []) });
    }
  });

  next.sort((a, b) => (a.applyFromDate || '').localeCompare(b.applyFromDate || ''));
  return { repaired: next, didRepair: true };
}

export function getDutyRatioHistory(): DutyRatioVersion[] {
  try {
    if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
      return [{
        id: 'ratio_version_base',
        applyFromDate: '2026-01-01',
        title: 'All Duty Ratio',
        matrix: getInitialDutyMatrixForActiveOffice(),
        createdAt: '2026-01-01T00:00:00.000Z',
      }];
    }
    const raw = localStorage.getItem(getRatioHistoryStorageKey());
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        let hasModified = false;
        let working: any[] = parsed;
        if (isDefault155UasuOffice()) {
          const { repaired, didRepair } = repairLegacyAccidentalOct6History(working);
          if (didRepair) {
            working = repaired;
            hasModified = true;
            try {
              if (localStorage.getItem('baf_duty_distribution_target_date') === '2026-10-06') {
                localStorage.setItem('baf_duty_distribution_target_date', '2026-11-29');
              }
            } catch {}
          }
        }
        working.forEach((item: any) => {
          if (item && item.applyFromDate) {
            const norm = normalizeDateToISOStr(item.applyFromDate);
            if (norm && norm !== item.applyFromDate) {
              item.applyFromDate = norm;
              hasModified = true;
            }
          }
          if (item && item.title && (item.title === 'Base Duty Ratio' || item.title === 'Base Duty Ratio (Default)' || item.title.startsWith('Base Duty Ratio'))) {
            item.title = 'All Duty Ratio';
            hasModified = true;
          }
          if (item && Array.isArray(item.matrix) && !isDefault155UasuOffice()) {
            const beforeLen = item.matrix.length;
            item.matrix = item.matrix
              .filter((t: DutyRatioTable) => !isDutyExcludedForNewOffice(t))
              .map((t: DutyRatioTable, idx: number) => ({ ...t, serNo: idx + 1 }));
            if (item.matrix.length !== beforeLen) {
              hasModified = true;
            }
          }
        });
        if (hasModified) {
          try {
            localStorage.setItem(getRatioHistoryStorageKey(), JSON.stringify(working));
          } catch {}
        }
        return working
          .sort((a, b) => (a.applyFromDate || '').localeCompare(b.applyFromDate || ''))
          .map((v: DutyRatioVersion) => ({
            ...v,
            matrix: cloneDutyMatrix(v.matrix || []),
          }));
      }
    }
  } catch (e) {
    console.error('Failed to load duty ratio history:', e);
  }

  // Fallback: compute baseline without mutating localStorage during a read
  const baseMatrix = cloneDutyMatrix(getStoredDutyMatrixInternal());
  if (isDefault155UasuOffice()) {
    const defaultInit = getInitialDutyMatrixForActiveOffice();
    const sameAsInitial = defaultInit.every((defT) => {
      const curT = baseMatrix.find((x) => x.id === defT.id);
      return curT && JSON.stringify(curT.data || {}) === JSON.stringify(defT.data || {});
    });
    if (!sameAsInitial) {
      return [
        {
          id: 'ratio_version_base',
          applyFromDate: '2026-01-01',
          title: 'All Duty Ratio',
          matrix: defaultInit,
          createdAt: '2026-01-01T00:00:00.000Z',
          notes: 'Official Baseline Duty Ratio (01 Jan 26 – 07 Oct 26)',
        },
        {
          id: 'ratio_v_2026_10_08',
          applyFromDate: '2026-10-08',
          title: 'All Duty Ratio (08 Oct 26)',
          matrix: baseMatrix,
          createdAt: '2026-10-08T00:00:00.000Z',
          notes: 'Updated Duty Ratio effective from 08 Oct 26',
        },
      ];
    }
  }
  const initialVersion: DutyRatioVersion = {
    id: 'ratio_version_base',
    applyFromDate: '2026-01-01',
    title: 'All Duty Ratio',
    matrix: baseMatrix,
    createdAt: new Date().toISOString(),
    notes: 'Initial Official Duty Ratio Matrix',
  };
  return [initialVersion];
}

export function getDutyRatioVersionForDate(dateStr?: string): DutyRatioVersion {
  const history = getDutyRatioHistory();
  const matched = getVersionForDateFromHistory(history, dateStr);
  if (matched) {
    return {
      ...matched,
      matrix: cloneDutyMatrix(matched.matrix || []),
    };
  }
  return {
    id: 'ratio_version_base',
    applyFromDate: '2026-01-01',
    title: 'All Duty Ratio',
    matrix: cloneDutyMatrix(getStoredDutyMatrixInternal()),
    createdAt: new Date().toISOString(),
  };
}

export function getStoredDutyMatrix(dateStr?: string): DutyRatioTable[] {
  const effectiveDate = (dateStr ? normalizeDateToISOStr(dateStr) : '') || getTodayLocalISOStr();
  const version = getDutyRatioVersionForDate(effectiveDate);
  if (version && version.matrix && version.matrix.length > 0) {
    const activeDefaults = getInitialDutyMatrixForActiveOffice();
    const defaultsMap = new Map(activeDefaults.map((t) => [t.id, t]));
    const customDuties = getCustomDuties();
    const customMap = new Map<string, (typeof customDuties)[number]>();
    customDuties.forEach((cd) => {
      customMap.set(cd.code.toLowerCase(), cd);
      customMap.set(`${cd.code.toLowerCase()}_duty`, cd);
    });

    return version.matrix
      .filter((t) => !isDutyExcludedForNewOffice(t))
      .map((t) => {
        const defT = defaultsMap.get(t.id);
        const customT =
          customMap.get(String(t.id || '').toLowerCase()) ||
          customMap.get(String(t.dutyCode || '').toLowerCase());
        return {
          ...t,
          shortName: getDefaultDutyShortName({
            ...t,
            shortName: t.shortName || customT?.shortName || defT?.shortName,
          }),
          onParadeOnDutyDay:
            t.onParadeOnDutyDay !== undefined
              ? t.onParadeOnDutyDay
              : (customT?.onParadeOnDutyDay !== undefined ? customT.onParadeOnDutyDay : defT?.onParadeOnDutyDay),
          dutyOffNextDay:
            t.dutyOffNextDay !== undefined
              ? t.dutyOffNextDay
              : (customT?.dutyOffNextDay !== undefined ? customT.dutyOffNextDay : defT?.dutyOffNextDay),
          onPtNextDay:
            t.onPtNextDay !== undefined
              ? t.onPtNextDay
              : (customT?.onPtNextDay !== undefined ? customT.onPtNextDay : defT?.onPtNextDay),
        };
      });
  }
  return cloneDutyMatrix(getStoredDutyMatrixInternal());
}

function hasDailyQuotaCellsChanged(prevMatrix: DutyRatioTable[], nextMatrix: DutyRatioTable[]): boolean {
  if (!Array.isArray(prevMatrix) || !Array.isArray(nextMatrix)) return true;
  const prevById = new Map(prevMatrix.map((t) => [t.id, t]));
  for (const nextT of nextMatrix) {
    const prevT = prevById.get(nextT.id);
    if (!prevT) {
      // Newly added table with non-zero daily allocations counts as a quota change
      const hasAny = ['Mechanics', 'Avionics', 'GCS', 'Admin'].some((fl) =>
        ((nextT.data as any)?.[fl] || []).some((n: number) => Number(n) > 0)
      );
      if (hasAny) return true;
      continue;
    }
    if (JSON.stringify(prevT.data || {}) !== JSON.stringify(nextT.data || {})) return true;
    if (JSON.stringify(prevT.dailyRequirements || []) !== JSON.stringify(nextT.dailyRequirements || [])) return true;
  }
  return false;
}

export function saveDutyMatrix(
  matrix: DutyRatioTable[],
  options?: { skipHistorySync?: boolean; targetDate?: string }
) {
  try {
    const todayISO = getTodayLocalISOStr();
    const targetISO = (options?.targetDate ? normalizeDateToISOStr(options.targetDate) : '') || todayISO;
    const isFutureTarget = targetISO > todayISO;

    // Always ensure baseline history exists BEFORE modifying active storage key
    let history = getDutyRatioHistory();
    const sanitizedMatrix = sanitizeDutyMatrix(cloneDutyMatrix(matrix));

    if (!options?.skipHistorySync && history.length > 0) {
      try {
        if (isFutureTarget) {
          // Only update an existing exact future version; never overwrite earlier (< targetISO) active versions
          const exactIdx = history.findIndex((v) => v.applyFromDate === targetISO);
          if (exactIdx >= 0) {
            history = history.map((v, idx) =>
              idx === exactIdx ? { ...v, matrix: cloneDutyMatrix(sanitizedMatrix) } : v
            );
            localStorage.setItem(getRatioHistoryStorageKey(), JSON.stringify(history));
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('baf_duty_ratio_history_updated', { detail: { history } }));
            }
          }
        } else {
          const activeVer = getVersionForDateFromHistory(history, targetISO);
          const activeApplyDate = normalizeDateToISOStr(activeVer?.applyFromDate) || '2026-01-01';
          const quotaChanged = activeVer ? hasDailyQuotaCellsChanged(activeVer.matrix || [], sanitizedMatrix) : true;
          if (activeVer && targetISO > activeApplyDate && quotaChanged) {
            // Preserve the earlier historical version intact by creating/updating a version specifically for targetISO
            const newVer: DutyRatioVersion = {
              id: `ratio_v_${targetISO.replace(/-/g, '_')}`,
              applyFromDate: targetISO,
              title: `All Duty Ratio (${targetISO})`,
              matrix: cloneDutyMatrix(sanitizedMatrix),
              createdAt: new Date().toISOString(),
              notes: `Updated for ${targetISO} (prior dates preserved)`,
            };
            history = [...history, newVer].sort((a, b) => (a.applyFromDate || '').localeCompare(b.applyFromDate || ''));
          } else {
            const targetId = activeVer?.id || history[history.length - 1]?.id;
            history = history.map((v) =>
              v.id === targetId ? { ...v, matrix: cloneDutyMatrix(sanitizedMatrix) } : v
            );
          }
          localStorage.setItem(getRatioHistoryStorageKey(), JSON.stringify(history));
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('baf_duty_ratio_history_updated', { detail: { history } }));
          }
        }
      } catch (hErr) {
        console.warn('Could not sync history versions:', hErr);
      }
    }

    const todayActiveVer = getVersionForDateFromHistory(history, todayISO);
    const activeTodayMatrix = isFutureTarget
      ? sanitizeDutyMatrix(cloneDutyMatrix(todayActiveVer?.matrix || getStoredDutyMatrixInternal()))
      : sanitizedMatrix;

    persistActiveTodayMatrixToStorage(activeTodayMatrix, history);

    if (typeof window !== 'undefined') {
      setTimeout(() => {
        window.dispatchEvent(new CustomEvent('baf_duty_ratio_updated', { detail: { matrix: activeTodayMatrix } }));
        window.dispatchEvent(new CustomEvent('baf_sync_duty_matrix_cloud', { detail: { matrix: activeTodayMatrix } }));
      }, 0);
    }
  } catch (e) {
    console.error('Failed to save duty matrix:', e);
  }
}


export function saveDutyRatioVersion(params: {
  id?: string;
  applyFromDate: string;
  title?: string;
  matrix: DutyRatioTable[];
  notes?: string;
}): DutyRatioVersion {
  // Always seed baseline history BEFORE updating active storage keys so previous ratios stay preserved
  const history = getDutyRatioHistory();
  const sanitized = sanitizeDutyMatrix(cloneDutyMatrix(params.matrix));
  const applyDate = normalizeDateToISOStr(params.applyFromDate) || params.applyFromDate;
  const todayISO = getTodayLocalISOStr();

  let targetVersion: DutyRatioVersion;
  const existingIdx = history.findIndex((v) => (params.id && v.id === params.id) || v.applyFromDate === applyDate);

  if (existingIdx >= 0) {
    targetVersion = {
      ...history[existingIdx],
      applyFromDate: applyDate,
      title: params.title || history[existingIdx].title || `All Duties Ratio (${applyDate})`,
      matrix: sanitized,
      notes: params.notes ?? history[existingIdx].notes,
    };
    history[existingIdx] = targetVersion;
  } else {
    targetVersion = {
      id: params.id || `ratio_v_${Date.now()}`,
      applyFromDate: applyDate,
      title: params.title || `All Duties Ratio (${applyDate})`,
      matrix: sanitized,
      createdAt: new Date().toISOString(),
      notes: params.notes || '',
    };
    history.push(targetVersion);
  }

  history.sort((a, b) => (a.applyFromDate || '').localeCompare(b.applyFromDate || ''));

  const todayActiveVer = getVersionForDateFromHistory(history, todayISO);
  const todayActiveMatrix = sanitizeDutyMatrix(cloneDutyMatrix(todayActiveVer?.matrix || sanitized));

  try {
    localStorage.setItem(getRatioHistoryStorageKey(), JSON.stringify(history));
    persistActiveTodayMatrixToStorage(todayActiveMatrix, history);
  } catch (e) {
    console.error('Failed to save duty ratio history:', e);
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('baf_duty_ratio_history_updated', { detail: { history } }));
    window.dispatchEvent(new CustomEvent('baf_duty_ratio_updated', { detail: { matrix: todayActiveMatrix } }));
    window.dispatchEvent(new CustomEvent('baf_sync_duty_matrix_cloud', { detail: { matrix: todayActiveMatrix } }));
  }

  return targetVersion;
}

export function deleteDutyRatioVersion(id: string): boolean {
  try {
    const raw = localStorage.getItem(getRatioHistoryStorageKey());
    const history: DutyRatioVersion[] = raw ? JSON.parse(raw) : getDutyRatioHistory();
    const filtered = history.filter((v) => v.id !== id);

    if (filtered.length === history.length) {
      console.warn('Version not found to delete:', id);
      return false;
    }

    if (filtered.length === 0) {
      const defaults = getInitialDutyMatrixForActiveOffice();
      const resetVersion: DutyRatioVersion = {
        id: 'ratio_version_base',
        applyFromDate: '2026-01-01',
        title: 'All Duty Ratio',
        matrix: cloneDutyMatrix(defaults),
        createdAt: new Date().toISOString(),
        notes: 'Reset to Official Unit Default Scale',
      };
      localStorage.setItem(getRatioHistoryStorageKey(), JSON.stringify([resetVersion]));
      persistActiveTodayMatrixToStorage(defaults, [resetVersion]);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('baf_duty_ratio_history_updated', { detail: { history: [resetVersion] } }));
        window.dispatchEvent(new CustomEvent('baf_duty_ratio_updated', { detail: { matrix: defaults } }));
      }
      return true;
    }

    filtered.sort((a, b) => (a.applyFromDate || '').localeCompare(b.applyFromDate || ''));
    localStorage.setItem(getRatioHistoryStorageKey(), JSON.stringify(filtered));

    const todayActiveVer = getVersionForDateFromHistory(filtered, getTodayLocalISOStr());
    const activeMatrix = sanitizeDutyMatrix(
      cloneDutyMatrix(todayActiveVer?.matrix || getInitialDutyMatrixForActiveOffice())
    );
    persistActiveTodayMatrixToStorage(activeMatrix, filtered);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('baf_duty_ratio_history_updated', { detail: { history: filtered } }));
      window.dispatchEvent(new CustomEvent('baf_duty_ratio_updated', { detail: { matrix: activeMatrix } }));
    }
    return true;
  } catch (e) {
    console.error('Failed to delete duty ratio version:', e);
    return false;
  }
}

export function resetDutyMatrixToDefault(): DutyRatioTable[] {
  const defaults = getInitialDutyMatrixForActiveOffice();
  try {
    localStorage.removeItem(getMatrixStorageKey());
    localStorage.removeItem(getRatioHistoryStorageKey());
    if (typeof window !== 'undefined') {
      setTimeout(() => {
        window.dispatchEvent(new CustomEvent('baf_duty_ratio_updated', { detail: { matrix: defaults } }));
        window.dispatchEvent(new CustomEvent('baf_duty_ratio_history_updated', { detail: { history: [] } }));
      }, 0);
    }
  } catch (e) {
    console.error('Failed to reset matrix:', e);
  }
  return defaults;
}

/**
 * Calculates exact FlightDutyQuota[] for any given date string (e.g., '2026-08-12')
 * by extracting the day number (1..31) and summing quotas across all duty tables.
 */
export function getDailyQuotasFromMatrix(dateStr: string): FlightDutyQuota[] {
  const matrix = getStoredDutyMatrix(dateStr);
  const dayNum = parseDayNumber(dateStr);
  const dayIndex = Math.max(0, Math.min(30, dayNum - 1));

  const flightQuotaMap: Record<FlightName, Partial<Record<DutyCategoryCode, number>>> = {
    Avionics: {},
    Mechanics: {},
    GCS: {},
    Admin: {},
  };

  const flights: FlightName[] = ['Avionics', 'Mechanics', 'GCS', 'Admin'];

  matrix.forEach((table) => {
    flights.forEach((fl) => {
      const val = table.data[fl]?.[dayIndex] || 0;
      flightQuotaMap[fl][table.dutyCode] = (flightQuotaMap[fl][table.dutyCode] || 0) + val;
    });
  });

  const result: FlightDutyQuota[] = [];
  flights.forEach((fl) => {
    Object.entries(flightQuotaMap[fl]).forEach(([dCode, count]) => {
      if (count && count > 0) {
        result.push({
          flight: fl,
          dutyCode: dCode as DutyCategoryCode,
          requiredCount: count,
        });
      }
    });
  });

  return result;
}

/**
 * Returns available IDAC shifts ('Morning', 'Afternoon', 'Night') for a given date and flight,
 * strictly based on whether IDAC quota > 0 for that specific shift in the Official Duty Ratio Matrix.
 */
export function getIdacShiftsForDateAndFlight(dateStr: string, flight?: FlightName): IDAShift[] {
  if (!isDefault155UasuOffice()) return [];
  if (!dateStr) return ['Morning', 'Afternoon', 'Night'];

  const dayNum = parseDayNumber(dateStr);
  const dayIndex = Math.max(0, Math.min(30, dayNum - 1));

  const matrix = getStoredDutyMatrix(dateStr);

  const morTable = matrix.find((t) => t.id === 'idac_mor' || (t.dutyCode === 'IDAC' && t.shiftLabel === 'Morning'));
  const anTable = matrix.find((t) => t.id === 'idac_an' || (t.dutyCode === 'IDAC' && t.shiftLabel === 'Afternoon'));
  const ntTable = matrix.find((t) => t.id === 'idac_nt' || (t.dutyCode === 'IDAC' && t.shiftLabel === 'Night'));

  const isSpecificFlight = flight && flight !== ('All' as any);
  const flightsToCheck: FlightName[] = isSpecificFlight
    ? [flight]
    : ['Mechanics', 'Avionics', 'GCS', 'Admin'];

  let morQuota = 0;
  let anQuota = 0;
  let ntQuota = 0;

  flightsToCheck.forEach((f) => {
    if (morTable?.data[f]) morQuota += morTable.data[f][dayIndex] || 0;
    if (anTable?.data[f]) anQuota += anTable.data[f][dayIndex] || 0;
    if (ntTable?.data[f]) ntQuota += ntTable.data[f][dayIndex] || 0;
  });

  const availableShifts: IDAShift[] = [];
  if (morQuota > 0) availableShifts.push('Morning');
  if (anQuota > 0) availableShifts.push('Afternoon');
  if (ntQuota > 0) availableShifts.push('Night');

  if (!isSpecificFlight && availableShifts.length === 0) {
    return ['Morning', 'Afternoon', 'Night'];
  }

  return availableShifts;
}

/**
 * Returns the exact scheduled quota for a given date, flight, duty code, and optional shift.
 */
export function getFlightDutyQuotaForDate(
  dateStr: string,
  flight: FlightName,
  dutyCode: DutyCategoryCode,
  shiftLabel?: string
): number {
  if (!dateStr || !flight) return 0;
  const dayNum = parseDayNumber(dateStr);
  const dayIndex = Math.max(0, Math.min(30, dayNum - 1));

  const matrix = getStoredDutyMatrix(dateStr);

  let table: DutyRatioTable | undefined;
  if (dutyCode === 'IDAC' || dutyCode === 'IDA') {
    if (shiftLabel === 'Morning') {
      table = matrix.find((t) => t.id === 'idac_mor' || (t.dutyCode === 'IDAC' && t.shiftLabel === 'Morning'));
    } else if (shiftLabel === 'Afternoon') {
      table = matrix.find((t) => t.id === 'idac_an' || (t.dutyCode === 'IDAC' && t.shiftLabel === 'Afternoon'));
    } else if (shiftLabel === 'Night') {
      table = matrix.find((t) => t.id === 'idac_nt' || (t.dutyCode === 'IDAC' && t.shiftLabel === 'Night'));
    } else {
      return 0;
    }
  } else if (dutyCode === 'GD') {
    table = matrix.find((t) => t.id === 'security_duty' || t.dutyCode === 'GD');
  } else if (dutyCode === 'NTF') {
    table = matrix.find((t) => t.id === 'nazirpara_tf' || t.dutyCode === 'NTF');
  } else if (dutyCode === 'BTF') {
    table = matrix.find((t) => t.id === 'base_tf' || t.dutyCode === 'BTF');
  } else if (dutyCode === 'HALISHAHAR') {
    table = matrix.find((t) => t.id === 'halishahar_duty' || t.dutyCode === 'HALISHAHAR');
  } else if (dutyCode === 'AIRPORT') {
    table = matrix.find((t) => t.id === 'airport_duty' || t.dutyCode === 'AIRPORT');
  } else {
    table = matrix.find((t) => t.dutyCode === dutyCode);
  }

  if (!table || table.isDisabled) return 0;
  
  if (table.flightTargets && typeof table.flightTargets[flight] === 'number' && table.flightTargets[flight] === 0) {
    return 0;
  }

  return table.data[flight]?.[dayIndex] || 0;
}

export function getFlightsForIdacShift(dateStr: string, shift: string): import('../types').FlightName[] {
  if (!dateStr || !shift) return [];
  const dayNum = parseDayNumber(dateStr);
  const dayIndex = Math.max(0, Math.min(30, dayNum - 1));
  const matrix = getStoredDutyMatrix(dateStr);
  
  let table;
  if (shift === 'Morning') {
    table = matrix.find((t) => t.id === 'idac_mor' || (t.dutyCode === 'IDAC' && t.shiftLabel === 'Morning'));
  } else if (shift === 'Afternoon') {
    table = matrix.find((t) => t.id === 'idac_an' || (t.dutyCode === 'IDAC' && t.shiftLabel === 'Afternoon'));
  } else if (shift === 'Night') {
    table = matrix.find((t) => t.id === 'idac_nt' || (t.dutyCode === 'IDAC' && t.shiftLabel === 'Night'));
  }
  
  if (!table || table.isDisabled) return [];
  
  const validFlights: import('../types').FlightName[] = [];
  const flights: import('../types').FlightName[] = ['Avionics', 'Mechanics', 'GCS', 'Admin'];
  flights.forEach(f => {
    if (table?.data[f] && table.data[f][dayIndex] > 0) {
      validFlights.push(f);
    }
  });
  
  return validFlights;
}

import { DateNavigator } from './DateNavigator';
import React, { useState, useEffect, useRef } from 'react';
import {
 Airman,
 FlightName,
 ParadeShift,
 ParadeStateResponse,
 UserRole,
 DutyCategoryCode,
 IDAShift,
} from '../types';
import { DUTY_TYPES, DUTY_TYPE_MAP } from '../data/dutyTypes';
import { formatDutyOnShortName, formatDutyOffShortName, formatLeaveShortName } from '../utils/dutyFormatter';
import {
 Calendar,
 Printer,
 RefreshCw,
 Shield,
 Users,
 Search,
 Plus,
 Edit3,
 Eye,
 Filter,
 UserMinus,
 PenTool,
 MapPin,
 Phone,
 Sliders,
 CalendarRange,
 X,
 Check,
 ChevronDown,
 ChevronUp,
 Download,
 FileDown,
 UserPlus,
 CheckSquare,
Settings,
 Tag,
 FileText,
 FileSpreadsheet,
 Copy,
} from 'lucide-react';
import { DutyCellPopover } from './DutyCellPopover';
import { getStoredDutyRatiosForDate } from '../data/dutyRatios';
import { getIdacShiftsForDateAndFlight } from '../data/officialDutyRatioMatrix';
import { FlightDutyRatioModal } from './FlightDutyRatioModal';
import {
 SignatureConfigModal,
 getSavedPreparedBy,
 getSavedCheckedBy,
 getSavedAuthorizedBy,
 SignatureDetails,
} from './SignatureConfigModal';
import {
 exportParadeStateSingleDocx,
 exportParadeStateMultiDocx,
 MultiParadeDayItem,
} from '../utils/docxExport';
import { exportElementToPdf } from '../utils/pdfExport';
import { exportParadeStateMultiExcel } from '../utils/csvExport';
import { PageSetupBar } from './PageSetupBar';
import { PageSetupConfig, getMarginSpec } from '../utils/pageSetup';
import { PaginatedPaperPreview } from './PaginatedPaperPreview';
import { DisposalCategoryDropdown } from './DisposalCategoryDropdown';
import { saveCustomDisposal, getSavedCustomDisposals, removeSavedCustomDisposal } from '../utils/customDisposalStore';
import { formatRank, formatAirmanName } from '../utils/rankFormatter';
import { getWeekdayShort } from '../utils/holidayUtils';
import { getActiveOfficeIdentity, doesOfficeHaveFlights, isDefault155UasuOffice } from '../firebase';
import { getBiodataTrades } from '../utils/tradeList';
import { localDb } from '../services/localDatabase';
import { getSudharamDutyForDate } from './SudharamDutyRoster';

interface ParadeStateFormattedViewProps {
 role?: UserRole;
 userFlight?: string;
 selectedDate: string;
 setSelectedDate: (date: string) => void;
 airmen: Airman[];
 initialDocumentType?: 'PARADE' | 'PT' | 'OTHERS' | 'NIGHT';
 onOpenPrintModal?: () => void;
 onViewAirmanProfile?: (airman: Airman) => void;
 onOpenImportModal?: () => void;
}

export const ParadeStateFormattedView: React.FC<ParadeStateFormattedViewProps> = ({
 role = 'ADMIN',
 userFlight,
 selectedDate,
 setSelectedDate,
 airmen,
 initialDocumentType = 'PARADE',
 onOpenPrintModal,
 onViewAirmanProfile,
}) => {
 const todayStr = new Date().toISOString().split('T')[0];
 const isPtDocument = initialDocumentType === 'PT';
 const isNightDocument = initialDocumentType === 'NIGHT';
  const isOthersDocument = initialDocumentType === 'OTHERS';

  const [officeIdentity, setOfficeIdentity] = useState(() => getActiveOfficeIdentity());
  useEffect(() => {
    const syncIdentity = () => setOfficeIdentity(getActiveOfficeIdentity());
    window.addEventListener('baf_office_config_changed', syncIdentity);
    window.addEventListener('baf_logo_updated', syncIdentity);
    window.addEventListener('baf_settings_updated', syncIdentity);
    window.addEventListener('storage', syncIdentity);
    return () => {
      window.removeEventListener('baf_office_config_changed', syncIdentity);
      window.removeEventListener('baf_logo_updated', syncIdentity);
      window.removeEventListener('baf_settings_updated', syncIdentity);
      window.removeEventListener('storage', syncIdentity);
    };
  }, []);
  const activeOfficeName = officeIdentity.officeName || '155 UASU BAF';

  const [othersStateName, setOthersStateName] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('baf_others_state_name') || 'Auditorium';
    }
    return 'Auditorium';
  });

  const formatCustomOthersHeader = (name: string): string => {
    const trimmed = (name || '').trim();
    if (!trimmed) return 'OTHERS STATE';
    const upper = trimmed.toUpperCase();
    if (upper.endsWith('STATE')) {
      return upper;
    }
    return `${upper} STATE`;
  };

  const documentHeader = isNightDocument
    ? 'NT COUNT STATE : AIRMEN'
    : isPtDocument
    ? 'PT STATE : AIRMEN'
    : isOthersDocument
    ? formatCustomOthersHeader(othersStateName)
    : 'PARADE STATE : AIRMEN';

  const documentTitle = isNightDocument
    ? 'Nt Count State'
    : isPtDocument
    ? 'PT State'
    : isOthersDocument
    ? (othersStateName.trim() ? `${othersStateName.trim()} State` : 'Others State')
    : 'Parade State';
 const [fromDate, setFromDate] = useState<string>(selectedDate);
 const [toDate, setToDate] = useState<string>(selectedDate);

 useEffect(() => {
   if (selectedDate && selectedDate !== fromDate) {
     setFromDate(selectedDate);
     setToDate(selectedDate);
   }
 }, [selectedDate]);
 const isSuperAdmin = (role === 'SUPER_ADMIN' || role === 'OWNER');
 const [selectedFlight, setSelectedFlight] = useState<FlightName | 'Overall'>('Overall');

 

  const initialStateType = isPtDocument ? 'PT' : isOthersDocument ? 'OTHERS' : 'PARADE';
  const [singleParadeData, setSingleParadeData] = useState<ParadeStateResponse | null>(() => {
    try {
      return localDb.getParadeState({
        date: selectedDate,
        shift: 'Morning',
        flight: 'Overall',
        stateType: initialStateType,
      });
    } catch {
      return null;
    }
  });
  const singleParadeDataRef = useRef<ParadeStateResponse | null>(singleParadeData);
  const [multiDayStates, setMultiDayStates] = useState<Record<string, ParadeStateResponse>>({});
  const multiDayStatesRef = useRef<Record<string, ParadeStateResponse>>({});
  const [loading, setLoading] = useState<boolean>(false);

 // Direct Export dropdown state (PDF / DOCX) + Copy Text state + Flight Filter dropdown state + Page Setup
 const [showExportMenu, setShowExportMenu] = useState<boolean>(false);
 const [showFlightMenu, setShowFlightMenu] = useState<boolean>(false);
 const isExportingRef = useRef<boolean>(false);
 const [copiedText, setCopiedText] = useState<boolean>(false);
 const [pageSetup, setPageSetup] = useState<PageSetupConfig>({
   paperSize: 'a4',
   orientation: 'landscape',
 });
 const exportDropdownRef = useRef<HTMLDivElement | null>(null);
 const flightDropdownRef = useRef<HTMLDivElement | null>(null);
 const hideEmptyColumns = true;

 useEffect(() => {
   if (!showExportMenu && !showFlightMenu) return;
   const handleClickOutside = (e: MouseEvent) => {
     if (showExportMenu && exportDropdownRef.current && !exportDropdownRef.current.contains(e.target as Node)) {
       setShowExportMenu(false);
     }
     if (showFlightMenu && flightDropdownRef.current && !flightDropdownRef.current.contains(e.target as Node)) {
       setShowFlightMenu(false);
     }
   };
   const handleKeyDown = (e: KeyboardEvent) => {
     if (e.key === 'Escape') {
       setShowExportMenu(false);
       setShowFlightMenu(false);
     }
   };
   document.addEventListener('mousedown', handleClickOutside);
   document.addEventListener('keydown', handleKeyDown);
   return () => {
     document.removeEventListener('mousedown', handleClickOutside);
     document.removeEventListener('keydown', handleKeyDown);
   };
 }, [showExportMenu, showFlightMenu]);

 // Signature Config Modal state
 const [showSignatureModal, setShowSignatureModal] = useState<boolean>(false);
 const [signatureInitialTab, setSignatureInitialTab] = useState<'PREPARED_BY' | 'CHECKED_BY' | 'AUTHORIZED_BY'>('PREPARED_BY');
 const [preparedBy, setPreparedBy] = useState<SignatureDetails>(getSavedPreparedBy);
 const [checkedBy, setCheckedBy] = useState<SignatureDetails>(getSavedCheckedBy);
 const [authorizedBy, setAuthorizedBy] = useState<SignatureDetails>(getSavedAuthorizedBy);

 // Single Airman Row Quick Edit Popover
 const [activeEditCell, setActiveEditCell] = useState<{
 airman: Airman;
 date: string;
 dutyCode: DutyCategoryCode;
 idaShift?: IDAShift;
 proxyForFlight?: FlightName;
 notes?: string;
 } | null>(null);

  const officeHasFlights = doesOfficeHaveFlights(airmen);
  const biodataTrades = getBiodataTrades(airmen);
  const unitGroupOptions: FlightName[] = officeHasFlights
    ? ['Avionics', 'Mechanics', 'GCS', 'Admin']
    : ((biodataTrades.length > 0 ? biodataTrades : ['General']) as FlightName[]);

  // Add Disposal Modal State
  const [showAddDisposalModal, setShowAddDisposalModal] = useState<boolean>(false);
  const [disposalDateMode, setDisposalDateMode] = useState<'SINGLE' | 'MULTI'>('SINGLE');
  const [disposalFlight, setDisposalFlight] = useState<FlightName>(
    role === 'ADMIN' && userFlight ? (userFlight as FlightName) : (unitGroupOptions[0] || 'Avionics')
  );
  useEffect(() => {
    if (!unitGroupOptions.includes(disposalFlight) && unitGroupOptions.length > 0) {
      setDisposalFlight(unitGroupOptions[0]);
    }
  }, [officeHasFlights, unitGroupOptions.join(',')]);
  const [disposalCategory, setDisposalCategory] = useState<string>('');
  const [disposalLeaveType, setDisposalLeaveType] = useState<'Casual Leave' | 'Annual Leave' | 'Recreation Leave' | 'Sick Leave'>('Casual Leave');
  const [disposalCustomTitle, setDisposalCustomTitle] = useState<string>('');
  const [selectedDisposalAirmenIds, setSelectedDisposalAirmenIds] = useState<string[]>([]);
  const [disposalPersonnelStatusMap, setDisposalPersonnelStatusMap] = useState<Record<string, { statusCategory: string; dutyCode: string; notes?: string; dutyName?: string }>>({});
  const [disposalFromDate, setDisposalFromDate] = useState<string>(selectedDate);
  const [disposalToDate, setDisposalToDate] = useState<string>(selectedDate);
  const [disposalScope, setDisposalScope] = useState<'ALL' | 'PARADE' | 'PT'>('ALL');
  const [disposalNotes, setDisposalNotes] = useState<string>('');
  const [disposalLoading, setDisposalLoading] = useState<boolean>(false);
  const [disposalSuccessMsg, setDisposalSuccessMsg] = useState<string>('');

  const [savedDisposals, setSavedDisposals] = useState<Array<{code: string, label: string, customTitle?: string}>>(() => {
  try {
  const saved = localStorage.getItem('savedDisposalKeys_Parade');
  return saved ? JSON.parse(saved) : [];
  } catch { return []; }
  });
  const [showDisposalDropdown, setShowDisposalDropdown] = useState(false);
  const [isEditingDisposals, setIsEditingDisposals] = useState(false);
  const [historicalCustomCats, setHistoricalCustomCats] = useState<{code: string, label: string, customTitle: string}[]>(() => { try { const saved = localStorage.getItem('parade_historical_custom'); return saved ? JSON.parse(saved) : []; } catch { return []; } });

  const ALL_DISPOSAL_OPTIONS = [
    { code: "TDY", label: "TDY (Air HQ)", customTitle: "TDY (Air HQ)" },
    { code: "TDY_HSIA", label: "TDY (HSIA)", customTitle: "TDY (HSIA)" },
    { code: "ATT_SAIA", label: "Att (SAIA)", customTitle: "Att (SAIA)" },
    { code: "DETT", label: "Detachment" },
    { code: "LEAVE", label: "Leave" },
    { code: "ESSN", label: "Essn" },
    { code: "CMH", label: "CMH" },
    { code: "BNS", label: "BNS" },
    { code: "BSH", label: "BSH" },
    { code: "OTHERS", customTitle: "Quarantine", label: "Quarantine" },
    { code: "SICK_REPORT", label: "Sick Report" },
    { code: "ED", label: "ED" },
    { code: "EX_PPGF", label: "Ex PPGF" },
    { code: "ORDERLY_ROOM", label: "Orderly Room", customTitle: "Orderly Room" },
    { code: "UWO", label: "UWO", customTitle: "UWO" },
    { code: "CANTEEN", label: "Canteen" },
    { code: "DUTY_OFF", label: "Security Duty Off" },
    { code: "BAKE_N_BITE", label: "Bake & Bite" },
    ...(isDefault155UasuOffice() ? [{ code: "RECEPTION", label: "K/O & Reception" }] : []),
    { code: "ADMIN_ORDER", label: "Admin Order" },
    { code: "CLASS_TRG", label: "Class" },
    { code: "OTHERS", customTitle: "Exam", label: "Exam" },
    { code: "AIRPORT", label: "Airfield Duty" },
    { code: "GAMES", label: "Games" },
    { code: "GH", label: "Guard of Honor" },
    { code: "AWL", label: "AWOL" },
    { code: "ABSENT", label: "Detention" },
    { code: "OTHERS", label: "Others..." }
  ];

 const handleAddDisposalOption = (opt: any) => {
 if (opt.code === 'OTHERS' && !opt.customTitle) {
 setDisposalCategory('OTHERS');
 setDisposalCustomTitle('');
 setShowDisposalDropdown(false);
 return;
 }
 
 const isAlreadyAdded = savedDisposals.some(d => d.label === opt.label);
 if (!isAlreadyAdded) {
 const updated = [...savedDisposals, opt];
 setSavedDisposals(updated);
 localStorage.setItem('savedDisposalKeys_Parade', JSON.stringify(updated));
 }
 setDisposalCategory(opt.code);
 if (opt.customTitle) setDisposalCustomTitle(opt.customTitle);
 setShowDisposalDropdown(false);
 };

 const handleRemoveDisposalOption = (label: string) => {
  const removed = savedDisposals.find(d => d.label === label);
  if (removed && removed.code === 'OTHERS' && removed.customTitle) {
    removeSavedCustomDisposal(removed.customTitle);
    const newHistory = historicalCustomCats.filter(h => h.customTitle !== removed.customTitle && h.label !== removed.label);
    setHistoricalCustomCats(newHistory);
    localStorage.setItem('parade_historical_custom', JSON.stringify(newHistory));
  }
  const updated = savedDisposals.filter(d => d.label !== label);
  setSavedDisposals(updated);
  localStorage.setItem('savedDisposalKeys_Parade', JSON.stringify(updated));
  if (updated.length === 0) setIsEditingDisposals(false);
 };


 // Edit / Change Disposal Modal State
 const [editDisposalModal, setEditDisposalModal] = useState<{
 airman: Airman;
 date: string;
 currentDutyCode: string;
 currentDutyName?: string;
 notes?: string;
 } | null>(null);
 const [editDisposalCategory, setEditDisposalCategory] = useState<string>('LEAVE');
 const [editDisposalLeaveType, setEditDisposalLeaveType] = useState<'Casual Leave' | 'Annual Leave' | 'Recreation Leave' | 'Sick Leave'>('Casual Leave');
 const [editDisposalCustomTitle, setEditDisposalCustomTitle] = useState<string>('');
 const [editDisposalFromDate, setEditDisposalFromDate] = useState<string>(selectedDate);
 const [editDisposalToDate, setEditDisposalToDate] = useState<string>(selectedDate);
 const [editDisposalLoading, setEditDisposalLoading] = useState<boolean>(false);

 // Flight Duty Ratio / Quota States
 const [showRatioModal, setShowRatioModal] = useState<boolean>(false);
 const [ratioRefreshTrigger, setRatioRefreshTrigger] = useState<number>(0);
 const [filterByRatio, setFilterByRatio] = useState<boolean>(true);
 const [activePreset, setActivePreset] = useState<'today' | '7days' | '15days' | 'month' | 'custom'>('today');
 const [dateMode, setDateMode] = useState<'single' | 'multi'>('single');

 // Keep fromDate/toDate in sync when parent selectedDate updates
 useEffect(() => {
 setFromDate(selectedDate);
 setToDate(selectedDate);
 setDisposalFromDate(selectedDate);
 setDisposalToDate(selectedDate);
 }, [selectedDate]);

 // Listen for signature updates
 useEffect(() => {
 const handleSigUpdated = () => {
 setPreparedBy(getSavedPreparedBy());
 setCheckedBy(getSavedCheckedBy());
 setAuthorizedBy(getSavedAuthorizedBy());
 };
 window.addEventListener('baf_signatures_updated', handleSigUpdated);
 return () => window.removeEventListener('baf_signatures_updated', handleSigUpdated);
 }, []);

 // Fetch personnel status for disposal fromDate
 useEffect(() => {
    const fetchStatuses = () => {
      if (!showAddDisposalModal || !disposalFromDate) return;
      const stateType = isPtDocument ? 'PT' : isOthersDocument ? 'OTHERS' : 'PARADE';
      fetch(`/api/parade-state?date=${disposalFromDate}&shift=Morning&stateType=${stateType}`)
        .then((r) => r.json())
        .then((data) => {
          const map = {};
          (data?.personnelStatusList || []).forEach((item) => {
            map[item.airman.id] = {
              statusCategory: item.statusCategory,
              dutyCode: item.dutyCode,
              notes: item.notes,
              dutyName: item.dutyName,
              idaShift: item.idaShift,
            };
          });
          setDisposalPersonnelStatusMap(map);
        })
        .catch((err) => console.error('Failed to fetch disposal personnel statuses:', err));
    };

    fetchStatuses();
    window.addEventListener('baf_state_updated', fetchStatuses);
    return () => window.removeEventListener('baf_state_updated', fetchStatuses);
  }, [showAddDisposalModal, disposalFromDate, isPtDocument, isOthersDocument]);

 // Format Date: e.g. "14 Aug 26"
 const formatDateShort = (dStr: string) => {
 if (!dStr) return '';
 const parts = dStr.split('-');
 if (parts.length !== 3) return dStr;
 const dateObj = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
 const dayStr = String(dateObj.getDate()).padStart(2, '0');
 const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
 const monthStr = months[dateObj.getMonth()];
 const yearStr = String(dateObj.getFullYear()).slice(-2);
    return `${dayStr} ${monthStr} ${yearStr}`;
 };

 const formatDateSuperShort = (dStr: string) => {
 if (!dStr) return '';
 const parts = dStr.split('-');
 if (parts.length !== 3) return dStr;
 const dateObj = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
 const dayStr = String(dateObj.getDate()).padStart(2, '0');
 const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
 return `${dayStr} ${months[dateObj.getMonth()]}`;
 };

 const getShortFlightName = (flName?: string) => {
 if (!flName) return '';
 if (flName.toLowerCase().includes('avionics')) return 'Avn';
 if (flName.toLowerCase().includes('mechanics')) return 'Mech';
 if (flName.toLowerCase().includes('gcs')) return 'GCS';
 if (flName.toLowerCase().includes('admin')) return 'Adm';
 return flName.slice(0, 4);
 };

 // Calculate list of dates in range
 const getDatesInRange = (startStr: string, endStr: string) => {
 if (!startStr || !endStr) return [selectedDate];
 if (startStr > endStr) return [startStr];
 const dates: string[] = [];
 const partsStart = startStr.split('-');
 const partsEnd = endStr.split('-');
 if (partsStart.length !== 3 || partsEnd.length !== 3) return [startStr];

 const curr = new Date(parseInt(partsStart[0]), parseInt(partsStart[1]) - 1, parseInt(partsStart[2]));
 const end = new Date(parseInt(partsEnd[0]), parseInt(partsEnd[1]) - 1, parseInt(partsEnd[2]));

 let limit = 0;
 while (curr <= end && limit < 60) {
 const yyyy = curr.getFullYear();
 const mm = String(curr.getMonth() + 1).padStart(2, '0');
 const dd = String(curr.getDate()).padStart(2, '0');
 dates.push(`${yyyy}-${mm}-${dd}`);
 curr.setDate(curr.getDate() + 1);
 limit++;
 }
 return dates;
 };

 const datesInRange = getDatesInRange(fromDate, toDate);
 const isMultiDay = datesInRange.length > 1;
 const effectiveOrientation: 'landscape' | 'portrait' = isMultiDay ? pageSetup.orientation : 'landscape';
 useEffect(() => {
   if (!isMultiDay && pageSetup.orientation !== 'landscape') {
     setPageSetup((prev) => ({ ...prev, orientation: 'landscape' }));
   }
 }, [isMultiDay, pageSetup.orientation]);
 const activeMarginType = 'narrow';
 const activeMarginSpec = getMarginSpec(activeMarginType);
 const effectivePageSetup: PageSetupConfig = {
   ...pageSetup,
   orientation: effectiveOrientation,
   margin: activeMarginType,
 };

  // Single Day Fetch
  const fetchSingle = async (_showLoader = false) => {
    try {
      const stateType = isPtDocument ? 'PT' : isOthersDocument ? 'OTHERS' : 'PARADE';
      const res = await fetch(`/api/parade-state?date=${fromDate}&shift=Morning&flight=Overall&stateType=${stateType}`);
      if (res.ok) {
        const d = await res.json();
        setSingleParadeData(d);
        singleParadeDataRef.current = d;
      }
    } catch (err) {
      console.error('Failed to fetch single parade state:', err);
    } finally {
      setLoading(false);
    }
  };

  // Multi Day Fetch
  const fetchMulti = async (_showLoader = false) => {
    try {
      const stateType = isPtDocument ? 'PT' : isOthersDocument ? 'OTHERS' : 'PARADE';
      const results = await Promise.all(
        datesInRange.map((dStr) =>
          fetch(`/api/parade-state?date=${dStr}&shift=Morning&flight=Overall&stateType=${stateType}`)
            .then((res) => (res.ok ? res.json() : null))
            .catch(() => null)
        )
      );
      const newMap: Record<string, ParadeStateResponse> = {};
      datesInRange.forEach((dStr, idx) => {
        if (results[idx]) {
          newMap[dStr] = results[idx];
        }
      });
      setMultiDayStates(newMap);
      multiDayStatesRef.current = newMap;
    } catch (err) {
      console.error('Failed to fetch multi-day parade state:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isMultiDay) {
      fetchMulti(Object.keys(multiDayStatesRef.current).length === 0);
    } else {
      fetchSingle(!singleParadeDataRef.current);
    }
    const handleGlobalUpdate = () => {
      // Silent background update - does not trigger full page loader
      if (isMultiDay) fetchMulti(false);
      else fetchSingle(false);
    };
    window.addEventListener('baf_state_updated', handleGlobalUpdate);
    window.addEventListener('baf_duty_ratio_updated', handleGlobalUpdate);
    window.addEventListener('baf_custom_duties_updated', handleGlobalUpdate);
    window.addEventListener('baf_duty_ratio_history_updated', handleGlobalUpdate);
    window.addEventListener('baf_settings_synced', handleGlobalUpdate);
    return () => {
      window.removeEventListener('baf_state_updated', handleGlobalUpdate);
      window.removeEventListener('baf_duty_ratio_updated', handleGlobalUpdate);
      window.removeEventListener('baf_custom_duties_updated', handleGlobalUpdate);
      window.removeEventListener('baf_duty_ratio_history_updated', handleGlobalUpdate);
      window.removeEventListener('baf_settings_synced', handleGlobalUpdate);
    };
  }, [fromDate, toDate, isPtDocument, isOthersDocument]);

 // Quick Preset Handlers (Calculated relative to selected fromDate)
 const handleSetPreset = (type: 'today' | '7days' | '15days' | 'month') => {
 setActivePreset(type);
 const today = new Date();
 const yyyy = today.getFullYear();
 const mm = String(today.getMonth() + 1).padStart(2, '0');
 const dd = String(today.getDate()).padStart(2, '0');
 const todayStr = `${yyyy}-${mm}-${dd}`;

 if (type === 'today') {
      setDateMode('single');
 setFromDate(todayStr);
 setToDate(todayStr);
 setSelectedDate(todayStr);
 } else if (type === '7days') {
      setDateMode('multi');
 const baseDateStr = fromDate || todayStr;
 const [bY, bM, bD] = baseDateStr.split('-').map(Number);
 const target = new Date(bY, bM - 1, bD);
 target.setDate(target.getDate() + 6);
 const tY = target.getFullYear();
 const tM = String(target.getMonth() + 1).padStart(2, '0');
 const tD = String(target.getDate()).padStart(2, '0');
 setToDate(`${tY}-${tM}-${tD}`);
 } else if (type === '15days') {
      setDateMode('multi');
 const baseDateStr = fromDate || todayStr;
 const [bY, bM, bD] = baseDateStr.split('-').map(Number);
 const target = new Date(bY, bM - 1, bD);
 target.setDate(target.getDate() + 14);
 const tY = target.getFullYear();
 const tM = String(target.getMonth() + 1).padStart(2, '0');
 const tD = String(target.getDate()).padStart(2, '0');
 setToDate(`${tY}-${tM}-${tD}`);
 } else if (type === 'month') {
      setDateMode('multi');
 const baseDateStr = fromDate || todayStr;
 const [bY, bM] = baseDateStr.split('-').map(Number);
 const firstDay = `${bY}-${String(bM).padStart(2, '0')}-01`;
 const lastDate = new Date(bY, bM, 0).getDate();
 const lastDay = `${bY}-${String(bM).padStart(2, '0')}-${String(lastDate).padStart(2, '0')}`;
 setFromDate(firstDay);
 setToDate(lastDay);
 }
 };

 // Handle single row duty assignment save
 const handleSaveSingleRowDuty = async (code: DutyCategoryCode, idaShift?: IDAShift, notes?: string, proxyForFlight?: FlightName) => {
 if (!activeEditCell) return;
 const monthKey = activeEditCell.date.slice(0, 7);
 const effectiveScope = isPtDocument ? 'PT' : isOthersDocument ? ('OTHERS' as any) : 'PARADE';
 try {
 const res = await fetch('/api/roster/assign', {
 method: 'PUT',
 headers: { 'Content-Type': 'application/json' },
 body: JSON.stringify({
 monthKey,
 assignment: {
 airmanId: activeEditCell.airman.id,
 date: activeEditCell.date,
 dutyCode: code,
 idaShift,
 proxyForFlight,
 disposalScope: effectiveScope,
 notes,
 },
 }),
 });
 if (res.ok) {
 window.dispatchEvent(new CustomEvent('baf_state_updated'));
 if (isMultiDay) await fetchMulti();
 else await fetchSingle();
 }
 } catch (err) {
 console.error('Failed to save row duty:', err);
 } finally {
 setActiveEditCell(null);
 }
 };

 // Handle single row duty delete
 const handleDeleteRowDuty = async () => {
 if (!activeEditCell) return;
 const effectiveScope = isPtDocument ? 'PT' : isOthersDocument ? ('OTHERS' as any) : 'PARADE';
 try {
 const res = await fetch('/api/roster/delete-assignment', {
 method: 'POST',
 headers: { 'Content-Type': 'application/json' },
 body: JSON.stringify({
 airmanId: activeEditCell.airman.id,
 date: activeEditCell.date,
 disposalScope: effectiveScope,
 }),
 });
 if (res.ok) {
 window.dispatchEvent(new CustomEvent('baf_state_updated'));
 if (isMultiDay) await fetchMulti();
 else await fetchSingle();
 }
 } catch (err) {
 console.error('Failed to delete row duty:', err);
 } finally {
 setActiveEditCell(null);
 }
 };

 // Handle Add Disposal submit (multi-person support)
 const handleAddDisposalSubmit = async (e: React.FormEvent) => {
 e.preventDefault();
 if (selectedDisposalAirmenIds.length === 0 || !disposalFromDate || !disposalToDate || !disposalCategory) return;

 setDisposalLoading(true);
 setDisposalSuccessMsg('');
 try {
 const isCustom = disposalCategory === 'OTHERS';
 const effectiveDutyCode = isCustom ? 'OTHERS' : disposalCategory;
 const effectiveNotes = isCustom
   ? (disposalCustomTitle.trim() || 'Custom Disposal')
   : effectiveDutyCode === 'LEAVE'
   ? disposalLeaveType
   : undefined;
 if (isCustom && effectiveNotes && effectiveNotes !== 'Custom Disposal') {
 setSavedDisposals(prev => {
 const exists = prev.some(d => d.label === effectiveNotes);
 if (!exists) {
 const updated = [...prev, { code: 'OTHERS', customTitle: effectiveNotes, label: effectiveNotes }];
 localStorage.setItem('savedDisposalKeys_Parade', JSON.stringify(updated));
 return updated;
 }
 return prev;
 });
 }

 const effectiveScope = isPtDocument ? 'PT' : isOthersDocument ? ('OTHERS' as any) : 'PARADE';

 const promises = selectedDisposalAirmenIds.map((airmanId) =>
 fetch('/api/roster/assign-range', {
 method: 'POST',
 headers: { 'Content-Type': 'application/json' },
 body: JSON.stringify({
 airmanId,
 dutyCode: effectiveDutyCode,
 fromDate: disposalFromDate,
 toDate: disposalToDate,
 disposalScope: effectiveScope,
 notes: effectiveNotes,
 }),
 }).then((r) => r.json().catch(() => ({})))
 );

 const results = await Promise.all(promises);
 const successCount = results.filter((r) => r.success).length;

 if (successCount > 0) {
 setDisposalSuccessMsg(`✅ Disposal assigned to ${successCount} personnel successfully!`);
 window.dispatchEvent(new CustomEvent('baf_state_updated'));
 if (isMultiDay) await fetchMulti();
 else await fetchSingle();
 setTimeout(() => {
 setShowAddDisposalModal(false);
 setDisposalSuccessMsg('');
 setSelectedDisposalAirmenIds([]);
 }, 1200);
 } else {
 alert('Failed to add disposal for selected personnel');
 }
 } catch (err: any) {
 console.error('Failed to submit disposal:', err);
 alert(`Error adding disposal: ${err?.message || 'Network request failed'}`);
 } finally {
 setDisposalLoading(false);
 }
 };

 // Open Edit / Change Disposal Modal for a specific airman
 const openEditDisposal = (airman: Airman, dutyCode: string, dutyName?: string, note?: string) => {
 if (role === 'ADMIN' && userFlight && airman.flightName !== userFlight) {
 alert("You are not authorized to edit disposals for personnel outside your flight.");
 return;
 }
 const todayStr = new Date().toISOString().split('T')[0];
 if (disposalFromDate < todayStr && !isSuperAdmin) {
 alert("You cannot edit disposals for past dates.");
 return;
 }
 let resolvedCode = dutyCode;
 if (resolvedCode === 'DUTY' || resolvedCode === 'DUTY_ON') {
 const noteUpper = (note || '').toUpperCase();
 if (noteUpper.includes('BTF')) resolvedCode = 'BTF';
 else if (noteUpper.includes('NTF')) resolvedCode = 'NTF';
 else if (noteUpper.includes('HALISHAHAR')) resolvedCode = 'HALISHAHAR';
 else if (noteUpper.includes('AIR') || noteUpper.includes('AIRPORT')) resolvedCode = 'AIRPORT';
 else if (noteUpper.includes('IDAC')) resolvedCode = 'IDAC';
 else if (noteUpper.includes('CANTEEN')) resolvedCode = 'CANTEEN';
 else if (/\b(GD|SY|SECURITY|GUARD)\b/.test(noteUpper)) resolvedCode = 'GD';
 else resolvedCode = 'OTHERS';
 }

 const isStandardCat = [
 'ESSN',
 'CMH',
 'BNS',
 'BSH',
 'SICK_REPORT',
 'ED',
 'EX_PPGF',
 'ADMIN_ORDER',
 'LEAVE',
 'BAKE_N_BITE',
 'RECEPTION',
 'TDY',
 'TDY_HSIA',
 'ATT_SAIA',
 'CLASS_TRG',
 'ATT',
 'DETT',
 'GAMES',
 'GH',
 'AWL',
 'ABSENT',
 'CANTEEN',
 'ORDERLY_ROOM',
 'UWO',
 'AIRPORT',
 'AIRFIELD',
 'GD',
 'BTF',
 'NTF',
 'IDAC',
 'HALISHAHAR',
 'DUTY_OFF',
 ].includes(resolvedCode);

 setEditDisposalModal({
 airman,
 date: fromDate,
 currentDutyCode: resolvedCode,
 currentDutyName: dutyName && !['DUTY', 'DUTY_ON'].includes(dutyName.toUpperCase()) ? dutyName : (resolvedCode === 'GD' ? 'Base Security Duty' : resolvedCode),
 notes: note,
 });
 setEditDisposalCategory(isStandardCat ? resolvedCode : 'OTHERS');
 const initLeaveShort = formatLeaveShortName(dutyName, note);
 setEditDisposalLeaveType(
   initLeaveShort === 'AL' ? 'Annual Leave'
   : initLeaveShort === 'RL' ? 'Recreation Leave'
   : initLeaveShort === 'SL' ? 'Sick Leave'
   : 'Casual Leave'
 );
 setEditDisposalCustomTitle(!isStandardCat ? (dutyName || note || resolvedCode || '') : '');
 setEditDisposalFromDate(fromDate);
 setEditDisposalToDate(isMultiDay ? toDate : fromDate);
 };

 // Save changes to edited disposal
 const handleSaveEditDisposal = async (overrideCat?: string) => {
  const activeCategory = overrideCat || editDisposalCategory;
 if (!editDisposalModal || !editDisposalFromDate || !editDisposalToDate) return;
 setEditDisposalLoading(true);
 try {
 const isCustom = activeCategory === 'OTHERS';
 let effectiveDutyCode = isCustom ? 'OTHERS' : activeCategory;
 if (effectiveDutyCode === 'DUTY' || effectiveDutyCode === 'DUTY_ON') {
 effectiveDutyCode = 'OTHERS';
 }
 const effectiveNotes = isCustom
   ? (editDisposalCustomTitle.trim() || 'Custom Disposal')
   : effectiveDutyCode === 'LEAVE'
   ? editDisposalLeaveType
   : undefined;

 const res = await fetch('/api/roster/assign-range', {
 method: 'POST',
 headers: { 'Content-Type': 'application/json' },
 body: JSON.stringify({
 airmanId: editDisposalModal.airman.id,
 dutyCode: effectiveDutyCode,
 fromDate: editDisposalFromDate,
 toDate: editDisposalToDate,
 disposalScope: isPtDocument ? 'PT' : isOthersDocument ? ('OTHERS' as any) : 'PARADE',
 notes: effectiveNotes,
 }),
 });

 if (res.ok) {
 window.dispatchEvent(new CustomEvent('baf_state_updated'));
 if (isMultiDay) await fetchMulti();
 else await fetchSingle();
 setEditDisposalModal(null);
 } else {
 alert('Failed to update disposal');
 }
 } catch (err: any) {
 console.error('Failed to update disposal:', err);
 alert(`Error updating disposal: ${err?.message || 'Network error'}`);
 } finally {
 setEditDisposalLoading(false);
 }
 };

 // Delete / Clear disposal (Revert to On Parade)
 const handleDeleteEditDisposal = async () => {
 if (!editDisposalModal || !editDisposalFromDate || !editDisposalToDate) return;
 setEditDisposalLoading(true);
 try {
 const res = await fetch('/api/roster/delete-range', {
 method: 'POST',
 headers: { 'Content-Type': 'application/json' },
 body: JSON.stringify({
 airmanId: editDisposalModal.airman.id,
          fromDate: editDisposalFromDate,
          toDate: editDisposalToDate,
          disposalScope: isPtDocument ? "PT" : "PARADE",
 }),
 });

 if (res.ok) {
 window.dispatchEvent(new CustomEvent('baf_state_updated'));
 if (isMultiDay) await fetchMulti();
 else await fetchSingle();
 setEditDisposalModal(null);
 } else {
 alert('Failed to remove disposal');
 }
 } catch (err: any) {
 console.error('Failed to delete disposal:', err);
 alert(`Error deleting disposal: ${err?.message || 'Network error'}`);
 } finally {
 setEditDisposalLoading(false);
 }
 };

 const getExportBaseFileName = () => {
   const unitPart = selectedFlight === 'Overall' ? activeOfficeName : `${selectedFlight} Flt`;
   const datePart = fromDate === toDate
     ? formatDateShort(fromDate).replace(/ \d{2}$/, '')
     : `${formatDateShort(fromDate).replace(/ \d{2}$/, '')}-${formatDateShort(toDate).replace(/ \d{2}$/, '')}`;
   return `${documentTitle} - ${unitPart} (${datePart})`;
 };

 const handleExportPdf = async () => {
   setShowExportMenu(false);
   if (isExportingRef.current) return;
   isExportingRef.current = true;
   try {
     await exportElementToPdf({
       elementId: 'official-parade-document',
       fileName: `${getExportBaseFileName()}.pdf`,
       format: pageSetup.paperSize,
       orientation: effectiveOrientation,
       marginMm: activeMarginSpec.marginMm,
     });
   } catch (err) {
     console.error('Failed to export PDF:', err);
   } finally {
     isExportingRef.current = false;
   }
 };

 const handleExportDocx = async () => {
   setShowExportMenu(false);
   if (isExportingRef.current) return;
   isExportingRef.current = true;
   try {
     await handleDownloadDocx();
   } catch (err) {
     console.error('Failed to export DOCX:', err);
   } finally {
     isExportingRef.current = false;
   }
 };

 const handleExportExcel = () => {
   setShowExportMenu(false);
   if (!isMultiDay) return;

   const filterPersonnelForFlight = (rawPersonnel: any[]) =>
     selectedFlight === 'Overall'
       ? rawPersonnel
       : rawPersonnel.filter((s) =>
           officeHasFlights
             ? s.airman.flightName === selectedFlight
             : s.airman.trade === selectedFlight || s.airman.flightName === selectedFlight
         );

   const allCustomKeys = new Set<string>();
   datesInRange.forEach((dStr) => {
     const resData = multiDayStates[dStr];
     const pList = filterPersonnelForFlight(resData?.personnelStatusList || []);
     pList.forEach((item: any) => {
       const codeUpper = (item.dutyCode || '').toUpperCase();
       const statusCategory = item.statusCategory;
       const notes = item.notes || '';
       const notesLower = notes.toLowerCase();

       const isDutyOff = codeUpper === 'DUTY_OFF' || statusCategory === 'OFF';
       const isBaseSec = !isDutyOff && (codeUpper === 'GD' || notesLower.includes('base sec'));
       const isBtf = !isDutyOff && codeUpper === 'BTF';
       const isNtf = !isDutyOff && codeUpper === 'NTF';
       const isAirfield = !isDutyOff && (codeUpper === 'AIRPORT' || codeUpper === 'AIR_FD' || notesLower.includes('airfield') || notesLower.includes('air fd'));
       const isHalishahar = !isDutyOff && codeUpper === 'HALISHAHAR';
       const isBakeBite = codeUpper === 'BAKE_BITE' || codeUpper === 'BAKE_N_BITE' || statusCategory === 'BAKE_N_BITE';
       const isTdy = ['TDY', 'ATT', 'DETT'].includes(codeUpper);
       const isLeave = codeUpper === 'LEAVE';
       const isIda = ['IDAC', 'IDA', 'IDA C', 'IDA_C', 'IDAC CENTER', 'IDA CENTER'].includes(codeUpper);
       const isOnParadeFlag = codeUpper === 'ON_PARADE' || statusCategory === 'PARADE';

       if (!isBaseSec && !isBtf && !isNtf && !isAirfield && !isHalishahar && !isBakeBite && !isTdy && !isLeave && !isIda && !isDutyOff && !isOnParadeFlag) {
         let customKey = codeUpper === 'OTHERS' ? (notes || 'OTHER DISPOSAL') : (item.dutyName || item.dutyCode || 'OTHER DISPOSAL');
         if (notes) {
           if (!['LEAVE', 'ATT', 'TDY', 'DETT', 'BAKE_N_BITE', 'RECEPTION', 'ESSN', 'CMH', 'BNS', 'BSH', 'SICK_REPORT', 'ED', 'ADMIN_ORDER', 'CLASS_TRG', 'GAMES', 'ABSENT', 'CANTEEN'].includes(codeUpper)) {
             customKey = notes;
           }
         }
         if (isPtDocument && codeUpper === 'CANTEEN') customKey = 'Reception Duty';
         if (isPtDocument && customKey === 'K/O & Reception') customKey = 'Reception Duty';
         allCustomKeys.add(customKey);
       }
     });
   });
   const customKeysArray = Array.from(allCustomKeys);

   const hasData = (dutyName: string) => {
     if (!hideEmptyColumns) return true;
     return datesInRange.some((dStr) => {
       const resData = multiDayStates[dStr];
       const pList = filterPersonnelForFlight(resData?.personnelStatusList || []);
       if (dutyName === 'Halishahar Duty') return pList.some((s: any) => s.dutyCode === 'HALISHAHAR');
       if (dutyName === 'Bake & Bite') return pList.some((s: any) => s.dutyCode === 'BAKE_BITE' || s.dutyCode === 'BAKE_N_BITE' || s.statusCategory === 'BAKE_N_BITE');
       if (dutyName === 'Base Security Duty') return pList.some((s: any) => s.dutyCode !== 'DUTY_OFF' && s.statusCategory !== 'OFF' && (s.dutyCode === 'GD' || s.notes?.toLowerCase().includes('base sec')));
       if (dutyName === 'Base Taskforce Duty') return pList.some((s: any) => s.dutyCode === 'BTF');
       if (dutyName === 'Najirpara Taskforce Duty') return pList.some((s: any) => s.dutyCode === 'NTF');
       if (dutyName === 'Airfield') return pList.some((s: any) => s.dutyCode !== 'DUTY_OFF' && s.statusCategory !== 'OFF' && (s.dutyCode === 'AIRPORT' || s.dutyCode === 'AIR_FD' || s.notes?.toLowerCase().includes('airfield') || s.notes?.toLowerCase().includes('air fd')));
       if (dutyName === 'Tdy') return pList.some((s: any) => ['TDY', 'ATT', 'DETT'].includes(s.dutyCode));
       if (dutyName === 'Leave') return pList.some((s: any) => s.dutyCode === 'LEAVE');
       return true;
     });
   };

   const columns: Array<{ key: string; label: string; group?: string }> = [
     { key: 'date', label: 'Date' },
     { key: 'day', label: 'Day' },
   ];
   if (hasData('Base Security Duty')) columns.push({ key: 'baseSec', label: 'Base Security Duty' });
   if (hasData('Base Taskforce Duty')) columns.push({ key: 'btf', label: 'Base Taskforce Duty' });
   if (hasData('Najirpara Taskforce Duty')) columns.push({ key: 'ntf', label: 'Najirpara Taskforce Duty' });
   if (hasData('Airfield')) columns.push({ key: 'airfield', label: 'Airfield Duty' });
   if (hasData('Halishahar Duty')) columns.push({ key: 'halishahar', label: 'Halishahar Duty' });
   if (hasData('Bake & Bite')) columns.push({ key: 'bakeBite', label: 'Bake & Bite' });
   if (hasData('Tdy')) columns.push({ key: 'tdy', label: 'Tdy' });
   customKeysArray.forEach((ck) => columns.push({ key: `custom:${ck}`, label: ck }));
   if (hasData('Leave')) columns.push({ key: 'leave', label: 'Leave' });
   if (isDefault155UasuOffice()) {
     columns.push({ key: 'idaMorning', label: 'Morning', group: 'IDA CENTER Duty' });
     columns.push({ key: 'idaAfternoon', label: 'Afternoon', group: 'IDA CENTER Duty' });
     columns.push({ key: 'idaNight', label: 'Night', group: 'IDA CENTER Duty' });
   }
   columns.push({ key: 'dutyOff', label: 'Duty Off' });
   columns.push({ key: 'onParade', label: isPtDocument ? 'On PT' : 'On Parade' });

   const formatCellList = (items: any[], isDutyOff = false, isLeaveCol = false) =>
     items.length > 0
       ? items
           .map((it, idx) => {
             let noteStr = '';
             if (isDutyOff) {
               noteStr = ' - ' + formatDutyOffShortName(it.previousDutyCode, it.previousDutyName, it.dutyName || it.notes);
             } else if (isLeaveCol) {
               noteStr = ` - ${formatLeaveShortName(it.dutyName, it.notes)}`;
             }
             const prefix = items.length > 1 ? `${idx + 1}. ` : '';
             return `${prefix}${formatRank(it.airman.rank)} ${formatAirmanName(it.airman.name)}${noteStr}`;
           })
           .join('\n')
       : '-';

   const excelRows = datesInRange.map((dStr) => {
     const resData = multiDayStates[dStr];
     const pList = filterPersonnelForFlight(resData?.personnelStatusList || []);
     const pParts = dStr.split('-');
     const dateObj = new Date(parseInt(pParts[0]), parseInt(pParts[1]) - 1, parseInt(pParts[2]));
     const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
     const dayName = days[dateObj.getDay()];
     const isWeekend = dateObj.getDay() === 5 || dateObj.getDay() === 6;

     const baseSec = pList.filter((s: any) => s.dutyCode !== 'DUTY_OFF' && s.statusCategory !== 'OFF' && (s.dutyCode === 'GD' || s.notes?.toLowerCase().includes('base sec')));
     const btf = pList.filter((s: any) => s.dutyCode === 'BTF');
     const ntf = pList.filter((s: any) => s.dutyCode === 'NTF');
     const airfield = pList.filter((s: any) => s.dutyCode !== 'DUTY_OFF' && s.statusCategory !== 'OFF' && (s.dutyCode === 'AIRPORT' || s.dutyCode === 'AIR_FD' || s.notes?.toLowerCase().includes('airfield') || s.notes?.toLowerCase().includes('air fd')));
     const halishahar = pList.filter((s: any) => s.dutyCode === 'HALISHAHAR');
     const bakeBite = pList.filter((s: any) => s.dutyCode === 'BAKE_BITE' || s.dutyCode === 'BAKE_N_BITE' || s.statusCategory === 'BAKE_N_BITE');
     const tdy = pList.filter((s: any) => ['TDY', 'ATT', 'DETT'].includes(s.dutyCode));
     const leave = pList.filter((s: any) => s.dutyCode === 'LEAVE');
     const idaMorn = pList.filter((s: any) => ['IDAC', 'IDA', 'IDA C', 'IDA_C', 'IDAC CENTER', 'IDA CENTER'].includes(s.dutyCode?.trim()?.toUpperCase()) && (!s.idaShift || s.idaShift.trim() === 'Morning'));
     const idaAft = pList.filter((s: any) => ['IDAC', 'IDA', 'IDA C', 'IDA_C', 'IDAC CENTER', 'IDA CENTER'].includes(s.dutyCode?.trim()?.toUpperCase()) && s.idaShift?.trim() === 'Afternoon');
     const idaNight = pList.filter(
       (s: any) =>
         (['IDAC', 'IDA', 'IDA C', 'IDA_C', 'IDAC CENTER', 'IDA CENTER'].includes(s.dutyCode?.trim()?.toUpperCase()) && (s.idaShift?.trim() === 'Night' || s.notes?.includes('IDAC Night'))) ||
         ((s.dutyCode === 'DUTY_OFF' || s.statusCategory === 'OFF') && s.idaShift?.trim() === 'Night')
     );
     const dutyOff = pList.filter((s: any) => s.dutyCode === 'DUTY_OFF' || s.statusCategory === 'OFF');
     const onParade = pList.filter((s: any) => s.dutyCode === 'ON_PARADE' || s.statusCategory === 'PARADE');

     const dayCustomDisposals: Record<string, any[]> = {};
     pList.forEach((item: any) => {
       const codeUpper = (item.dutyCode || '').toUpperCase();
       const statusCategory = item.statusCategory;
       const notes = item.notes || '';
       const notesLower = notes.toLowerCase();

       const isDutyOffFlag = codeUpper === 'DUTY_OFF' || statusCategory === 'OFF';
       const isBaseSec = !isDutyOffFlag && (codeUpper === 'GD' || notesLower.includes('base sec'));
       const isBtf = !isDutyOffFlag && codeUpper === 'BTF';
       const isNtf = !isDutyOffFlag && codeUpper === 'NTF';
       const isAirfield = !isDutyOffFlag && (codeUpper === 'AIRPORT' || codeUpper === 'AIR_FD' || notesLower.includes('airfield') || notesLower.includes('air fd'));
       const isHalishahar = !isDutyOffFlag && codeUpper === 'HALISHAHAR';
       const isBakeBite = codeUpper === 'BAKE_BITE' || codeUpper === 'BAKE_N_BITE' || statusCategory === 'BAKE_N_BITE';
       const isTdy = ['TDY', 'ATT', 'DETT'].includes(codeUpper);
       const isLeave = codeUpper === 'LEAVE';
       const isIda = ['IDAC', 'IDA', 'IDA C', 'IDA_C', 'IDAC CENTER', 'IDA CENTER'].includes(codeUpper);
       const isOnParadeFlag = codeUpper === 'ON_PARADE' || statusCategory === 'PARADE';

       if (!isBaseSec && !isBtf && !isNtf && !isAirfield && !isHalishahar && !isBakeBite && !isTdy && !isLeave && !isIda && !isDutyOffFlag && !isOnParadeFlag) {
         let customKey = codeUpper === 'OTHERS' ? (notes || 'OTHER DISPOSAL') : (item.dutyName || item.dutyCode || 'OTHER DISPOSAL');
         if (notes) {
           if (!['LEAVE', 'ATT', 'TDY', 'DETT', 'BAKE_N_BITE', 'RECEPTION', 'ESSN', 'CMH', 'BNS', 'BSH', 'SICK_REPORT', 'ED', 'ADMIN_ORDER', 'CLASS_TRG', 'GAMES', 'ABSENT', 'CANTEEN'].includes(codeUpper)) {
             customKey = notes;
           }
         }
         if (isPtDocument && codeUpper === 'CANTEEN') customKey = 'Reception Duty';
         if (isPtDocument && customKey === 'K/O & Reception') customKey = 'Reception Duty';
         if (!dayCustomDisposals[customKey]) dayCustomDisposals[customKey] = [];
         dayCustomDisposals[customKey].push(item);
       }
     });

     const values = columns.map((col) => {
       if (col.key === 'date') return formatDateSuperShort(dStr);
       if (col.key === 'day') return dayName;
       if (col.key === 'baseSec') return formatCellList(baseSec);
       if (col.key === 'btf') return formatCellList(btf);
       if (col.key === 'ntf') return formatCellList(ntf);
       if (col.key === 'airfield') return formatCellList(airfield);
       if (col.key === 'halishahar') return formatCellList(halishahar);
       if (col.key === 'bakeBite') return formatCellList(bakeBite);
       if (col.key === 'tdy') return formatCellList(tdy);
       if (col.key.startsWith('custom:')) {
         const ck = col.key.slice(7);
         return formatCellList(dayCustomDisposals[ck] || []);
       }
       if (col.key === 'leave') return formatCellList(leave, false, true);
       if (col.key === 'idaMorning') return formatCellList(idaMorn);
       if (col.key === 'idaAfternoon') return formatCellList(idaAft);
       if (col.key === 'idaNight') return formatCellList(idaNight);
       if (col.key === 'dutyOff') return formatCellList(dutyOff, true);
       if (col.key === 'onParade') return formatCellList(onParade);
       return '-';
     });

     return { isWeekend, values };
   });

   const unitHeader =
     selectedFlight === 'Overall'
       ? activeOfficeName
       : (officeHasFlights
           ? (/\b(flt|flight)\b/i.test(selectedFlight) ? selectedFlight.toUpperCase() : `${selectedFlight.toUpperCase()} FLT`)
           : selectedFlight.toUpperCase());

   exportParadeStateMultiExcel({
     documentHeader,
     unitHeader,
     periodLabel: `Period: ${formatDateShort(fromDate)} To ${formatDateShort(toDate)}`,
     columns,
     rows: excelRows,
     fileName: `${getExportBaseFileName()}.xlsx`,
     orientation: pageSetup.orientation,
   });
 };

 const buildCopyTextForDay = (dStr: string, dayData: ParadeStateResponse | null): string => {
   const flightLine = selectedFlight === 'Overall' ? activeOfficeName : `${selectedFlight} Flt`;
   const stateLabel = isPtDocument ? '*PT State*' : isOthersDocument ? `*${documentHeader}*` : '*Parade State*';
   const onLabel = isPtDocument ? '*On PT*' : '*On Parade*';

   const dateActiveAirmen = airmen.filter((a) => {
     if (a.active === false) return false;
     if (a.dateJoined && a.dateJoined > dStr) return false;
     if (a.dateLeft && a.dateLeft < dStr) return false;
     if (selectedFlight === 'Overall') return true;
     return officeHasFlights ? a.flightName === selectedFlight : (a.trade === selectedFlight || a.flightName === selectedFlight);
   });

   const raw = dayData?.personnelStatusList || [];
   const pList = selectedFlight === 'Overall'
     ? raw
     : raw.filter((item) =>
         officeHasFlights
           ? item.airman.flightName === selectedFlight
           : (item.airman.trade === selectedFlight || item.airman.flightName === selectedFlight)
       );

   const onLines: string[] = [];
   const disposalLines: string[] = [];

   const formatNameOnly = (a: Airman) => `${formatRank(a.rank)} ${formatAirmanName(a.name)}`;

   if (pList.length > 0) {
     pList.forEach((item) => {
       const { airman, dutyCode, statusCategory, idaShift, notes, dutyName, previousDutyCode, previousDutyName } = item;
       const codeUpper = (dutyCode || '').toUpperCase();
       const notesLower = (notes || '').toLowerCase();
       const shiftLower = (idaShift || '').toLowerCase();

       const isIdac = codeUpper === 'IDAC' || codeUpper === 'IDA' || notesLower.includes('idac') || notesLower.includes('ida center');
       const isIdacNt = isIdac && (
         shiftLower === 'night' || shiftLower === 'c' || shiftLower === 'nt' ||
         (!shiftLower && (notesLower.includes('night') || notesLower.includes('nt') || notesLower.includes('shift c') || notesLower.includes('"c"')))
       );
       const isPtIdacA = isPtDocument && isIdac && !isIdacNt && (
         shiftLower === 'morning' || shiftLower === 'a' || !idaShift ||
         notesLower.includes('morning') || notesLower.includes('idac a')
       );

       if (codeUpper === 'LEAVE' || statusCategory === 'LEAVE') {
         const leaveShort = formatLeaveShortName(dutyName, notes);
         disposalLines.push(`${formatNameOnly(airman)} - ${leaveShort}`);
       } else if (isPtDocument && isIdacNt) {
         const dutyDisplay = formatDutyOnShortName(codeUpper, idaShift, notes, dutyName);
         disposalLines.push(`${formatNameOnly(airman)}- ${dutyDisplay}`);
       } else if (statusCategory === 'PARADE' || codeUpper === 'ON_PARADE' || isPtIdacA || (!isPtDocument && isIdacNt && statusCategory !== 'OFF')) {
         onLines.push(formatNameOnly(airman));
       } else if (['TDY', 'ATT', 'DETT', 'ATTACHMENT', 'DETACHMENT'].includes(codeUpper) || statusCategory === 'TDY') {
         disposalLines.push(`${formatNameOnly(airman)}- TDY`);
       } else if (codeUpper === 'CANTEEN' || statusCategory === 'CANTEEN') {
         disposalLines.push(`${formatNameOnly(airman)}- ${isPtDocument ? 'Reception Duty' : 'Canteen'}`);
       } else if (['BAKE_BITE', 'BAKE_N_BITE'].includes(codeUpper) || statusCategory === 'BAKE_N_BITE') {
         disposalLines.push(`${formatNameOnly(airman)}- Bake & Bite`);
       } else if (codeUpper === 'ESSN' || notesLower.includes('essn')) {
         disposalLines.push(`${formatNameOnly(airman)}- ESSN`);
       } else if (['CMH', 'HOSPITAL'].includes(codeUpper) || notesLower.includes('cmh')) {
         disposalLines.push(`${formatNameOnly(airman)}- ${dutyName || dutyCode || 'CMH'}`);
       } else if (['SICK_REPORT', 'SICK', 'EX_PPGF'].includes(codeUpper) || notesLower.includes('sick') || notesLower.includes('ppgf')) {
         disposalLines.push(`${formatNameOnly(airman)}- ${dutyName || dutyCode || 'Sick Report'}`);
       } else if (['CAT_C', 'DRILL'].includes(codeUpper) || notesLower.includes('drill')) {
         disposalLines.push(`${formatNameOnly(airman)}- Admin Order`);
       } else if (codeUpper === 'RECEPTION' || notesLower.includes('reception') || notesLower.includes('k/o')) {
         disposalLines.push(`${formatNameOnly(airman)}- Reception`);
       } else if (['AIRPORT', 'AIR_FD', 'AIRFIELD'].includes(codeUpper) || notesLower.includes('air fd') || notesLower.includes('airfield')) {
         disposalLines.push(`${formatNameOnly(airman)}- Airfield`);
       } else if (['ADMIN_ORDER', 'BOI', 'COMMITTEE'].includes(codeUpper) || notesLower.includes('admin order') || notesLower.includes('boi')) {
         disposalLines.push(`${formatNameOnly(airman)}- Admin Order`);
       } else if (['CLASS_TRG', 'CLASS', 'TRG', 'LTTB'].includes(codeUpper) || notesLower.includes('class') || notesLower.includes('trg')) {
         disposalLines.push(`${formatNameOnly(airman)}- Class/Trg`);
       } else if (['GAMES', 'GH', 'GAME_HONOR'].includes(codeUpper) || notesLower.includes('games') || notesLower.includes('g/h')) {
         disposalLines.push(`${formatNameOnly(airman)}- Guard of Honour`);
       } else if (['ABSENT', 'AWL', 'OSL'].includes(codeUpper) || notesLower.includes('absent')) {
         disposalLines.push(`${formatNameOnly(airman)}- Absent`);
       } else if (codeUpper === 'DUTY_OFF' || statusCategory === 'OFF') {
         let offName = formatDutyOffShortName(previousDutyCode, previousDutyName, dutyName || notes || (idaShift ? `IDAC ${idaShift}` : ''));
         if (offName === 'Esct Off') offName = 'Escort Off';
         disposalLines.push(`${formatNameOnly(airman)}- ${offName}`);
       } else if ((['GD', 'SY', 'SY_DUTY', 'SECURITY', 'GUARD_DUTY', 'BTF', 'NTF', 'HALISHAHAR', 'IDAC', 'IDA', 'AIRPORT', 'AIRFIELD', 'AIR_FD', 'ESCORT', 'ESC', 'ESCT'].includes(codeUpper) || codeUpper.startsWith('CUST_') || codeUpper.includes('1794394') || statusCategory === 'DUTY') && !['ON_PARADE', 'PT', 'PT_PARADE', 'P', 'PRESENT', ''].includes(codeUpper)) {
         const shortDuty = formatDutyOnShortName(codeUpper, idaShift, notes, dutyName);
         if (shortDuty === 'SY' || shortDuty === 'GD' || shortDuty === 'Sy Duty') {
           disposalLines.push(`${formatNameOnly(airman)}- SY On`);
         } else if (shortDuty === 'BTF' || shortDuty === 'NTF') {
           disposalLines.push(`${formatNameOnly(airman)}- ${shortDuty} On`);
         } else {
           disposalLines.push(`${formatNameOnly(airman)}- ${shortDuty}`);
         }
       } else {
         const customLabel = codeUpper === 'OTHERS' ? (notes || 'Other Disposal') : (dutyName || notes || dutyCode || 'Disposal');
         disposalLines.push(`${formatNameOnly(airman)}- ${customLabel}`);
       }
     });
   } else {
     dateActiveAirmen.forEach((airman) => onLines.push(formatNameOnly(airman)));
   }

   const totalStrg = dateActiveAirmen.length > 0 ? dateActiveAirmen.length : pList.length;
   const numberedOnLines = onLines.length > 0
     ? onLines.map((line, idx) => `${idx + 1}. ${line}`)
     : ['Nil'];
   const numberedDisposalLines = disposalLines.map((line, idx) => `${idx + 1}. ${line}`);

   const lines: string[] = [
     'Assalamu alaikum sir/all;',
     flightLine,
     formatDateShort(dStr),
     stateLabel,
     `Total Strg : ${totalStrg}`,
     '',
     onLabel,
     ...numberedOnLines,
   ];

   if (numberedDisposalLines.length > 0) {
     lines.push('');
     lines.push('*Disposal*');
     lines.push(...numberedDisposalLines);
   }

   return lines.join('\n');
 };

 const handleCopyStateText = async () => {
   const text = isMultiDay
     ? datesInRange.map((dStr) => buildCopyTextForDay(dStr, multiDayStates[dStr] || null)).join('\n\n--------------------\n\n')
     : buildCopyTextForDay(fromDate, singleParadeData);

   try {
     if (navigator.clipboard && window.isSecureContext) {
       await navigator.clipboard.writeText(text);
     } else {
       const ta = document.createElement('textarea');
       ta.value = text;
       ta.style.position = 'fixed';
       ta.style.opacity = '0';
       document.body.appendChild(ta);
       ta.select();
       document.execCommand('copy');
       document.body.removeChild(ta);
     }
     setCopiedText(true);
     setTimeout(() => setCopiedText(false), 2500);
   } catch (err) {
     console.error('Copy text failed:', err);
   }
 };

 const handleDownloadDocx = async () => {
 if (isMultiDay) {
 const rows: MultiParadeDayItem[] = datesInRange.map((dStr) => {
 const resData = multiDayStates[dStr];
 const rawPersonnel = resData?.personnelStatusList || [];
 const pList =
 selectedFlight === 'Overall'
 ? rawPersonnel
 : rawPersonnel.filter((s) =>
     officeHasFlights
       ? s.airman.flightName === selectedFlight
       : s.airman.trade === selectedFlight || s.airman.flightName === selectedFlight
   );

 const pParts = dStr.split('-');
 const dateObj = new Date(
 parseInt(pParts[0]),
 parseInt(pParts[1]) - 1,
 parseInt(pParts[2])
 );
 const days = [
 'Sunday',
 'Monday',
 'Tuesday',
 'Wednesday',
 'Thursday',
 'Friday',
 'Saturday',
 ];
 const dayName = days[dateObj.getDay()];

 const baseSec = pList.filter(
 (s) => s.dutyCode !== 'DUTY_OFF' && s.statusCategory !== 'OFF' && (s.dutyCode === 'GD' || s.notes?.toLowerCase().includes('base sec'))
 );
 const btf = pList.filter((s) => s.dutyCode === 'BTF');
 const ntf = pList.filter((s) => s.dutyCode === 'NTF');
 const airfield = pList.filter(
 (s) =>
 s.dutyCode !== 'DUTY_OFF' &&
 s.statusCategory !== 'OFF' &&
 (s.dutyCode === 'AIRPORT' ||
 s.dutyCode === 'AIR_FD' ||
 s.notes?.toLowerCase().includes('airfield') ||
 s.notes?.toLowerCase().includes('air fd'))
 );
 const halishahar = pList.filter((s) => s.dutyCode === 'HALISHAHAR');
 const bakeBite = pList.filter(
 (s) =>
 s.dutyCode === 'BAKE_BITE' ||
 s.dutyCode === 'BAKE_N_BITE' ||
 s.statusCategory === 'BAKE_N_BITE'
 );
 const tdy = pList.filter((s) => ['TDY', 'ATT', 'DETT'].includes(s.dutyCode));
 const leave = pList.filter((s) => s.dutyCode === 'LEAVE');
 const idaMorn = pList.filter(
 (s) => ['IDAC', 'IDA', 'IDA C', 'IDA_C', 'IDAC CENTER', 'IDA CENTER'].includes(s.dutyCode?.trim()?.toUpperCase()) && (!s.idaShift || s.idaShift.trim() === 'Morning')
 );
 const idaAft = pList.filter(
 (s) => ['IDAC', 'IDA', 'IDA C', 'IDA_C', 'IDAC CENTER', 'IDA CENTER'].includes(s.dutyCode?.trim()?.toUpperCase()) && s.idaShift?.trim() === 'Afternoon'
 );
 const idaNight = pList.filter(
 (s) =>
 (['IDAC', 'IDA', 'IDA C', 'IDA_C', 'IDAC CENTER', 'IDA CENTER'].includes(s.dutyCode?.trim()?.toUpperCase()) && (s.idaShift?.trim() === 'Night' || s.notes?.includes('IDAC Night'))) ||
 ((s.dutyCode === 'DUTY_OFF' || s.statusCategory === 'OFF') && s.idaShift?.trim() === 'Night')
 );
 const dutyOff = pList.filter(
 (s) => s.dutyCode === 'DUTY_OFF' || s.statusCategory === 'OFF'
 );
 const onParade = pList.filter(
 (s) => s.dutyCode === 'ON_PARADE' || s.statusCategory === 'PARADE'
 );

 const formatListStr = (items: typeof pList, isDutyOff: boolean = false, isLeaveCol: boolean = false) =>
      items.length > 0
        ? items
            .map((it, idx) => {
               let noteStr = '';
               if (isDutyOff) {
                 noteStr = ' - ' + formatDutyOffShortName(it.previousDutyCode, it.previousDutyName, it.dutyName || it.notes);
               } else if (isLeaveCol) {
                 noteStr = ` - ${formatLeaveShortName(it.dutyName, it.notes)}`;
               }
               const prefix = items.length > 1 ? `${idx + 1}. ` : '';
               return `${prefix}${formatRank(it.airman.rank)} ${formatAirmanName(it.airman.name)}${noteStr}`;
            })
            .join('\n')
        : '-';

 return {
 dateDisplay: formatDateSuperShort(dStr),
 dayDisplay: dayName,
 baseSec: formatListStr(baseSec),
 btf: formatListStr(btf),
 ntf: formatListStr(ntf),
 airfield: formatListStr(airfield),
 halishahar: formatListStr(halishahar),
 bakeBite: formatListStr(bakeBite),
 tdy: formatListStr(tdy),
 leave: formatListStr(leave, false, true),
 idaMorning: formatListStr(idaMorn),
 idaAfternoon: formatListStr(idaAft),
 idaNight: formatListStr(idaNight),
 dutyOff: formatListStr(dutyOff, true),
 onParade: formatListStr(onParade),
 };
 });

 const unitHeader =
 selectedFlight === 'Overall'
 ? activeOfficeName
 : (officeHasFlights
     ? (/\b(flt|flight)\b/i.test(selectedFlight) ? selectedFlight.toUpperCase() : `${selectedFlight.toUpperCase()} FLT`)
     : selectedFlight.toUpperCase());
 const dateRangeHeader = `${formatDateShort(fromDate)} to ${formatDateShort(toDate)}`;
 const p = getSavedPreparedBy();
 const a = getSavedAuthorizedBy();
 await exportParadeStateMultiDocx(
 unitHeader,
 dateRangeHeader,
 rows,
 `${documentTitle} - ${selectedFlight === 'Overall' ? activeOfficeName : selectedFlight + ' Flt'} (${fromDate === toDate ? formatDateShort(fromDate).replace(/ \d{2}$/, '') : formatDateShort(fromDate).replace(/ \d{2}$/, '') + '-' + formatDateShort(toDate).replace(/ \d{2}$/, '')}).docx`,
 { name: p.name, rank: p.rank, desig: p.designation },
 { name: a.name, rank: a.rank, desig: a.designation },
 documentHeader,
 effectivePageSetup
 );
 } else {
 const stats = getFlightStats(selectedFlight);
 const p = getSavedPreparedBy();
 const c = getSavedCheckedBy();
 const a = getSavedAuthorizedBy();
 await exportParadeStateSingleDocx({
 dateStr: formatDateShort(fromDate),
 flight: selectedFlight,
 documentType: isPtDocument ? 'PT' : isOthersDocument ? 'OTHERS' : 'PARADE',
 documentTitle: documentHeader,
 stats,
 onParade: onPtList.map((i) => i.airman),
 leave: leaveList,
 bakeBite: bakeBiteList.map((i) => i.airman),
 tdy: tdyList.map((i) => i.airman),
 canteen: canteenList.map((i) => i.airman),
 reception: receptionList.map((i) => i.airman),
 dutyOn: dutyOnList,
 dutyOff: dutyOffList,
 airFdDuty: [], // Merged into Duty On
 essn: essnList.map((i) => i.airman),
 cmh: cmhList.map((i) => i.airman),
 sickReport: sickReportList.map((i) => i.airman),
 adminOrder: adminOrderList.map((i) => i.airman),
 classTrg: classTrgList.map((i) => i.airman),
 games: gamesList.map((i) => i.airman),
 absent: absentList.map((i) => i.airman),
 otherDisposals,
 leftSig: { name: p.name, rank: p.rank, desig: p.designation },
 middleSig: { name: c.name, rank: c.rank, desig: c.designation },
 rightSig: { name: a.name, rank: a.rank, desig: a.designation },
 pageSetup: effectivePageSetup,
    }, `${documentTitle} - ${selectedFlight === 'Overall' ? activeOfficeName : selectedFlight + ' Flt'} (${fromDate === toDate ? formatDateShort(fromDate).replace(/ \d{2}$/, '') : formatDateShort(fromDate).replace(/ \d{2}$/, '') + '-' + formatDateShort(toDate).replace(/ \d{2}$/, '')}).docx`);
 }
 };

  // Compute Flight Stats for Single-Day Summary Matrix
 const getFlightStats = (fl: FlightName | 'Overall') => {
 const activeAirmen = airmen.filter((a) => {
 if (a.active === false) return false;
 if (a.dateJoined && a.dateJoined > fromDate) return false;
 if (a.dateLeft && a.dateLeft < fromDate) return false;
 return true;
 });
 const flightAirmen =
   fl === 'Overall'
     ? activeAirmen
     : activeAirmen.filter((a) =>
         officeHasFlights ? a.flightName === fl : a.trade === fl || a.flightName === fl
       );
 const rawPersonnel = singleParadeData?.personnelStatusList || [];
 const pList =
   fl === 'Overall'
     ? rawPersonnel
     : rawPersonnel.filter((p) =>
         officeHasFlights ? p.airman.flightName === fl : p.airman.trade === fl || p.airman.flightName === fl
       );

 let detTdyCount = 0;
 let leaveCount = 0;
 let essnCount = 0;
 let hospitalCount = 0;
 let sickExCount = 0;
 let koReceptionCount = 0;
 let canteenCount = 0;
 let drillCatCCount = 0;
 let guardDutyCount = 0;
 let bakeBiteCount = 0;
 let floodCellCount = 0;
 let adminCommCount = 0;
 let detentionCount = 0;
 let classTrgCount = 0;
 let airFdDutyCount = 0;
 let gamesCount = 0;
 let absentCount = 0;
 let othersCount = 0;

 if (pList.length > 0) {
 pList.forEach((item) => {
 const { dutyCode, statusCategory, notes, idaShift } = item;
 const codeUpper = (dutyCode || '').toUpperCase();
 const notesLower = (notes || '').toLowerCase();

 const isIdac = codeUpper === 'IDAC' || codeUpper === 'IDA' || notesLower.includes('idac') || notesLower.includes('ida center');
 const shiftLower = (idaShift || '').toLowerCase();
 const isIdacNt = isIdac && (
 shiftLower === 'night' || shiftLower === 'c' || shiftLower === 'nt' ||
 notesLower.includes('night') || notesLower.includes('nt') || notesLower.includes('shift c') || notesLower.includes('"c"')
 );
 const isPtIdacA = isPtDocument && isIdac && !isIdacNt && (
 shiftLower === 'morning' || shiftLower === 'a' || !idaShift ||
 notesLower.includes('morning') || notesLower.includes('idac a')
 );

 if (isPtDocument && isIdacNt) {
 guardDutyCount++;
 } else if (codeUpper === 'ON_PARADE' || statusCategory === 'PARADE' || isPtIdacA || (!isPtDocument && isIdacNt && statusCategory !== 'OFF')) {
 // Available on Parade / PT
 } else if (codeUpper === 'LEAVE' || statusCategory === 'LEAVE') {
 leaveCount++;
 } else if (['TDY', 'ATT', 'DETT', 'ATTACHMENT', 'DETACHMENT'].includes(codeUpper) || statusCategory === 'TDY') {
 detTdyCount++;
 } else if (['BAKE_BITE', 'BAKE_N_BITE'].includes(codeUpper) || statusCategory === 'BAKE_N_BITE') {
 bakeBiteCount++;
 } else if (codeUpper === 'RECEPTION' || notesLower.includes('reception') || notesLower.includes('k/o')) {
 koReceptionCount++;
 } else if (codeUpper === 'ESSN' || notesLower.includes('essn')) {
 essnCount++;
 } else if (['CMH', 'HOSPITAL'].includes(codeUpper) || notesLower.includes('cmh')) {
 hospitalCount++;
 } else if (['SICK_REPORT', 'SICK', 'EX_PPGF'].includes(codeUpper) || notesLower.includes('sick') || notesLower.includes('ppgf')) {
 sickExCount++;
 } else if (['CAT_C', 'DRILL'].includes(codeUpper) || notesLower.includes('drill')) {
 drillCatCCount++;
 } else if (['ADMIN_ORDER', 'BOI', 'COMMITTEE'].includes(codeUpper) || notesLower.includes('admin order') || notesLower.includes('boi')) {
 adminCommCount++;
 } else if (['CLASS_TRG', 'CLASS', 'TRG', 'LTTB'].includes(codeUpper) || notesLower.includes('class') || notesLower.includes('trg')) {
 classTrgCount++;
 } else if (['AIRPORT', 'AIR_FD', 'AIRFIELD', 'ATT'].includes(codeUpper) || notesLower.includes('air fd') || notesLower.includes('airfield')) {
 airFdDutyCount++;
 } else if (['GAMES', 'GH', 'GAME_HONOR'].includes(codeUpper) || notesLower.includes('games') || notesLower.includes('g/h')) {
 gamesCount++;
 } else if (['ABSENT', 'AWL', 'OSL'].includes(codeUpper) || notesLower.includes('absent')) {
 absentCount++;
 } else if (codeUpper === 'CANTEEN' || statusCategory === 'CANTEEN') {
 if (isPtDocument) { koReceptionCount++; } else { canteenCount++; }
 } else if (['GD', 'SY', 'SY_DUTY', 'SECURITY', 'GUARD_DUTY', 'BTF', 'NTF', 'HALISHAHAR', 'IDAC', 'IDA', 'DUTY_OFF', 'ESCORT', 'ESC', 'ESCT'].includes(codeUpper) || codeUpper.startsWith('CUST_') || codeUpper.includes('1794394') || statusCategory === 'OFF') {
 guardDutyCount++;
 } else {
 othersCount++;
 }
 });
 }

 if (isNightDocument) {
   const dutyMap = getSudharamDutyForDate(fromDate);
   const dutyCount = flightAirmen.filter((a) => dutyMap.has(String(a.bdNo))).length;
   const total = flightAirmen.length;
   return { totalStr: total, detTdyCount: 0, effStr: total, leaveCount: 0, essnCount: 0, hospitalCount: 0, sickExCount: 0, koReceptionCount: 0, canteenCount: 0, drillCatCCount: 0, guardDutyCount: dutyCount, bakeBiteCount: 0, floodCellCount: 0, adminCommCount: 0, detentionCount: 0, classTrgCount: 0, airFdDutyCount: 0, totalOutPt: dutyCount, onPtParadeCount: total - dutyCount, gamesCount: 0, absentCount: 0, othersCount: 0 };
 }
 const totalStr = flightAirmen.length;
 const effStr = Math.max(0, totalStr - detTdyCount);
 const totalOutPt =
 leaveCount +
 guardDutyCount +
 bakeBiteCount +
 essnCount +
 hospitalCount +
 sickExCount +
 koReceptionCount +
 drillCatCCount +
 floodCellCount +
 adminCommCount +
 detentionCount +
 classTrgCount +
 airFdDutyCount +
 gamesCount +
 absentCount +
 canteenCount +
 othersCount;

 const onPtParadeCount = Math.max(0, effStr - totalOutPt);

 return {
 totalStr,
 detTdyCount,
 effStr,
 leaveCount,
 essnCount,
 hospitalCount,
 sickExCount,
 koReceptionCount,
 canteenCount,
 drillCatCCount,
 guardDutyCount,
 bakeBiteCount,
 floodCellCount,
 adminCommCount,
 detentionCount,
 classTrgCount,
 airFdDutyCount,
 totalOutPt,
 onPtParadeCount,
 gamesCount,
 absentCount,
 othersCount,
 };
 };

 // Single-Day Categorization for Bottom Lists
 const targetAirmen = (
   selectedFlight === 'Overall'
     ? airmen
     : airmen.filter((a) =>
         officeHasFlights ? a.flightName === selectedFlight : a.trade === selectedFlight || a.flightName === selectedFlight
       )
 ).filter(a => a.active !== false);

 const onPtList: { airman: Airman; note?: string }[] = [];
 const leaveList: { airman: Airman; note?: string }[] = [];
 const drillCatCList: { airman: Airman; note?: string }[] = [];
 const adminOrderList: { airman: Airman; note?: string }[] = [];

 const essnList: { airman: Airman; note?: string }[] = [];
 const cmhList: { airman: Airman; note?: string }[] = [];
 const sickReportList: { airman: Airman; note?: string }[] = [];
 // removed adminOrderList
 // drillCatCList is defined earlier
 const tdyList: { airman: Airman; note?: string }[] = [];
 const receptionList: { airman: Airman; note?: string }[] = [];
 
 const classTrgList: { airman: Airman; note?: string }[] = [];
 const dutyOnList: { airman: Airman; note?: string }[] = [];
 const dutyOffList: { airman: Airman; note?: string }[] = [];
 const canteenList: { airman: Airman; note?: string }[] = [];
 const bakeBiteList: { airman: Airman; note?: string }[] = [];
 const gamesList: { airman: Airman; note?: string }[] = [];
 const absentList: { airman: Airman; note?: string }[] = [];
 const customDisposalsMap: Record<string, { airman: Airman; note?: string }[]> = {};

 const rawList = singleParadeData?.personnelStatusList;
 const statusList = rawList
 ? selectedFlight === 'Overall'
 ? rawList
 : rawList.filter((item) =>
     officeHasFlights
       ? item.airman.flightName === selectedFlight
       : item.airman.trade === selectedFlight || item.airman.flightName === selectedFlight
   )
 : null;

 if (statusList) {
 statusList.forEach((item) => {
 const { airman, dutyCode, statusCategory, idaShift, notes } = item;
 const codeUpper = (dutyCode || '').toUpperCase();
 const notesLower = (notes || '').toLowerCase();

 const isIdac = codeUpper === 'IDAC' || codeUpper === 'IDA' || notesLower.includes('idac') || notesLower.includes('ida center');
 const shiftLower = (idaShift || '').toLowerCase();
 const isIdacNt = isIdac && (
 shiftLower === 'night' || shiftLower === 'c' || shiftLower === 'nt' ||
 (!shiftLower && (notesLower.includes('night') || notesLower.includes('nt') || notesLower.includes('shift c') || notesLower.includes('"c"')))
 );
 const isPtIdacA = isPtDocument && isIdac && !isIdacNt && (
 shiftLower === 'morning' || shiftLower === 'a' || !idaShift ||
 notesLower.includes('morning') || notesLower.includes('idac a')
 );

 if (codeUpper === 'LEAVE' || statusCategory === 'LEAVE') {
 leaveList.push({ airman, note: formatLeaveShortName(item.dutyName, notes) });
 } else if (isPtDocument && isIdacNt) {
 const dutyDisplay = formatDutyOnShortName(codeUpper, idaShift, notes, item.dutyName);
 dutyOnList.push({ airman, note: dutyDisplay });
 } else if (statusCategory === 'PARADE' || codeUpper === 'ON_PARADE' || isPtIdacA || (!isPtDocument && isIdacNt && statusCategory !== 'OFF')) {
 onPtList.push({ airman, note: '' });
 } else if (codeUpper === 'ESSN' || notesLower.includes('essn')) {
 essnList.push({ airman, note: 'ESSN' });
 } else if (['CMH', 'HOSPITAL'].includes(codeUpper) || notesLower.includes('cmh')) {
 cmhList.push({ airman, note: item.dutyName || dutyCode || 'CMH' });
 } else if (['SICK_REPORT', 'SICK', 'EX_PPGF'].includes(codeUpper) || notesLower.includes('sick') || notesLower.includes('ppgf')) {
 sickReportList.push({ airman, note: item.dutyName || dutyCode || 'Sick Report' });
 } else if (['CAT_C', 'DRILL'].includes(codeUpper) || notesLower.includes('drill')) {
 drillCatCList.push({ airman, note: "Admin Order" });
 } else if (['TDY', 'ATT', 'DETT', 'ATTACHMENT', 'DETACHMENT'].includes(codeUpper) || statusCategory === 'TDY') {
 tdyList.push({ airman, note: 'TDY' });
 } else if (['BAKE_BITE', 'BAKE_N_BITE'].includes(codeUpper) || statusCategory === 'BAKE_N_BITE') {
 bakeBiteList.push({ airman, note: 'Bake & Bite' });
 } else if (codeUpper === 'RECEPTION' || notesLower.includes('reception') || notesLower.includes('k/o')) {
 receptionList.push({ airman, note: 'Reception' });
 } else if (['AIRPORT', 'AIR_FD', 'AIRFIELD', 'ATT'].includes(codeUpper) || notesLower.includes('air fd') || notesLower.includes('airfield')) {
 const dutyDisplay = formatDutyOnShortName(codeUpper, idaShift, notes, item.dutyName);
 dutyOnList.push({ airman, note: dutyDisplay });
 } else if (['ADMIN_ORDER', 'BOI', 'COMMITTEE'].includes(codeUpper) || notesLower.includes('admin order') || notesLower.includes('boi')) {
 adminOrderList.push({ airman, note: 'Admin Order' });
 } else if (['CLASS_TRG', 'CLASS', 'TRG', 'LTTB'].includes(codeUpper) || notesLower.includes('class') || notesLower.includes('trg')) {
 classTrgList.push({ airman, note: 'Class/Trg' });
 } else if (['GAMES', 'GH', 'GAME_HONOR'].includes(codeUpper) || notesLower.includes('games') || notesLower.includes('g/h')) {
 gamesList.push({ airman, note: 'G/H & Games' });
 } else if (['ABSENT', 'AWL', 'OSL'].includes(codeUpper) || notesLower.includes('absent')) {
 absentList.push({ airman, note: 'Absent' });
 } else if (codeUpper === 'CANTEEN' || statusCategory === 'CANTEEN') {
         if (isPtDocument) {
           receptionList.push({ airman, note: 'Reception Duty' });
         } else {
           canteenList.push({ airman, note: 'Canteen' });
         }
       } else if (codeUpper === 'DUTY_OFF' || statusCategory === 'OFF') {
 const offName = formatDutyOffShortName(item.previousDutyCode, item.previousDutyName, item.dutyName || notes);
 dutyOffList.push({ airman, note: offName });
 } else if ((['GD', 'SY', 'SY_DUTY', 'SECURITY', 'GUARD_DUTY', 'BTF', 'NTF', 'HALISHAHAR', 'IDAC', 'IDA', 'AIRPORT', 'AIRFIELD', 'ATT', 'AIR_FD', 'ESCORT', 'ESC', 'ESCT'].includes(codeUpper) || codeUpper.startsWith('CUST_') || codeUpper.includes('1794394') || statusCategory === 'DUTY') && !['ON_PARADE', 'PT', 'PT_PARADE', 'P', 'PRESENT', ''].includes(codeUpper)) {
 const dutyDisplay = formatDutyOnShortName(codeUpper, idaShift, notes, item.dutyName);
 dutyOnList.push({ airman, note: dutyDisplay });
 } else {
 // Other dynamic custom disposal
 let customKey = dutyCode === 'OTHERS' ? (notes || 'OTHER DISPOSAL') : (item.dutyName || dutyCode || 'OTHER DISPOSAL');
 if (notes) {
 if (!['LEAVE', 'ATT', 'TDY', 'DETT', 'BAKE_N_BITE', 'RECEPTION', 'ESSN', 'CMH', 'BNS', 'BSH', 'SICK_REPORT', 'ED', 'ADMIN_ORDER', 'CLASS_TRG', 'GAMES', 'ABSENT', 'CANTEEN'].includes(codeUpper)) {
 customKey = notes;
 }
 }
 if (!customDisposalsMap[customKey]) customDisposalsMap[customKey] = [];
 const safeNotes = notes && !notesLower.includes('imported') ? notes : undefined;
 customDisposalsMap[customKey].push({ airman, note: safeNotes });
 }
 });
 } else {
 targetAirmen.forEach((airman) => {
 onPtList.push({ airman });
 });
 }
 if (isNightDocument) {
   // Nt Count: same format as Parade/PT; duty persons (Duty Roster) shown as Duty, rest Present (On Parade column)
   onPtList.length = 0; dutyOnList.length = 0; dutyOffList.length = 0;
   leaveList.length = 0; essnList.length = 0; cmhList.length = 0; sickReportList.length = 0;
   tdyList.length = 0; canteenList.length = 0; bakeBiteList.length = 0; receptionList.length = 0;
   gamesList.length = 0; absentList.length = 0; drillCatCList.length = 0; adminOrderList.length = 0; classTrgList.length = 0;
   Object.keys(customDisposalsMap).forEach((k) => delete customDisposalsMap[k]);
   const dutyMap = getSudharamDutyForDate(fromDate);
   const sorted = [...targetAirmen].sort((a, b) => ((a as any).serNo || 0) - ((b as any).serNo || 0));
   sorted.forEach((airman) => {
     const label = dutyMap.get(String(airman.bdNo));
     if (label) dutyOnList.push({ airman, note: label });
     else onPtList.push({ airman, note: '' });
   });
 }

 const otherDisposals: { title: string; airmen: Airman[] }[] = Object.entries(customDisposalsMap).map(
 ([title, items]) => ({
 title,
 airmen: items.map((i) => i.airman),
 })
 );

 // Chunk ON PARADE into max 15 items per vertical column
 const onPtChunks: { airman: Airman; note?: string; globalIndex: number }[][] = [];
 for (let i = 0; i < onPtList.length; i += 15) {
 onPtChunks.push(
 onPtList.slice(i, i + 15).map((item, idx) => ({
 ...item,
 globalIndex: i + idx + 1,
 }))
 );
 }

 // Helper to render airman list inside multi-day table cells (without flight tags)
 const renderAirmanColumnList = (list: { airman: Airman, notes?: string, previousDutyCode?: string, previousDutyName?: string, dutyName?: string }[], showNotes: boolean = false, showLeaveType: boolean = false) => {
    if (!list || list.length === 0) {
      return <div className="text-center text-slate-400 font-normal py-1">-</div>;
    }
    if (list.length === 1) {
      const item = list[0];
      const shortOffNote = showNotes
        ? formatDutyOffShortName(item.previousDutyCode, item.previousDutyName, item.dutyName || item.notes)
        : '';
      const shortLeaveNote = showLeaveType
        ? formatLeaveShortName(item.dutyName, item.notes)
        : '';
      return (
        <div className="text-[11px] leading-snug font-normal text-center whitespace-nowrap">
          {formatRank(item.airman.rank)} {formatAirmanName(item.airman.name)}
          {shortOffNote ? ' - ' + shortOffNote : ''}
          {shortLeaveNote ? ` - ${shortLeaveNote}` : ''}
        </div>
      );
    }
    return (
      <ol className="space-y-0.5 text-[11px] leading-snug font-normal text-left">
        {list.map((item, idx) => {
          const shortOffNote = showNotes
            ? formatDutyOffShortName(item.previousDutyCode, item.previousDutyName, item.dutyName || item.notes)
            : '';
          const shortLeaveNote = showLeaveType
            ? formatLeaveShortName(item.dutyName, item.notes)
            : '';
          return (
            <li key={idx} className="whitespace-nowrap">
              {idx + 1}. {formatRank(item.airman.rank)} {formatAirmanName(item.airman.name)}
              {shortOffNote ? ' - ' + shortOffNote : ''}
              {shortLeaveNote ? ` - ${shortLeaveNote}` : ''}
            </li>
          );
        })}
      </ol>
    );
  };

 // Helper to render interactive disposal list items (with ✏️ edit click for admin)
 const renderDisposalAirmenList = (
 list: { airman: Airman; note?: string }[],
 dutyCode: string,
 dutyName: string
 ) => {
 return (
 <ol className="space-y-0.5 font-normal leading-tight">
 {list.map((item, i) => {
 const isDutyOn = dutyCode === 'DUTY_ON' || ['GD', 'BTF', 'NTF', 'HALISHAHAR', 'IDAC', 'IDA', 'AIRPORT'].includes(dutyCode);
 const isDutyOff = dutyCode === 'DUTY_OFF';
 let noteText = item.note && !item.note.toLowerCase().includes('imported') ? item.note : '';
 if (isDutyOn && (noteText.toUpperCase() === 'DUTY' || noteText.toUpperCase() === 'DUTY_ON' || !noteText)) {
 noteText = 'Duty';
 }
 const effectiveCode = (dutyCode === 'DUTY_ON' || dutyCode === 'DUTY') ? (noteText || 'OTHERS') : dutyCode;

 return (
 <li
 key={`${item.airman?.id || item.airman?.bdNo || "airman"}-${i}`}
 onClick={() => {
 if ((role === 'ADMIN' || role === 'SUPER_ADMIN' || role === 'OWNER')) {
 openEditDisposal(item.airman, effectiveCode, dutyName, noteText || item.note);
 }
 }}
 className={`group flex items-center justify-between whitespace-nowrap ${
 (role === 'ADMIN' || role === 'SUPER_ADMIN' || role === 'OWNER')
 ? 'cursor-pointer hover:text-purple-800 hover:bg-purple-50 px-1 rounded transition-colors'
 : ''
 }`}
 title={(role === 'ADMIN' || role === 'SUPER_ADMIN' || role === 'OWNER') ? 'Click to edit, change or remove disposal' : undefined}
 >
 <span className="whitespace-nowrap text-black">
 {i + 1}. {formatRank(item.airman.rank)} {formatAirmanName(item.airman.name)}
 {(isDutyOn || isDutyOff) && noteText ? (
 <span className="text-slate-900 font-medium"> - {noteText}</span>
 ) : dutyCode === 'LEAVE' && noteText ? (
 <span className="text-black font-normal"> - {noteText}</span>
 ) : noteText && noteText !== dutyName && noteText !== dutyCode ? (
 <span className="text-[9px] text-slate-600 ml-1">({noteText})</span>
 ) : null}
 </span>
 {(role === 'ADMIN' || role === 'SUPER_ADMIN' || role === 'OWNER') && (
 <span className="opacity-0 group-hover:opacity-100 text-[10px] text-purple-600 font-bold ml-1 shrink-0 print:hidden">
 ✏️
 </span>
 )}
 </li>
 );
 })}
 </ol>
 );
 };

 const singleWeekday = getWeekdayShort(fromDate);

 return (
 <div className="space-y-6">
 {/* PRINT STYLES */}
 <style>{`
 @media print {
 @page {
 size: ${pageSetup.paperSize} ${effectiveOrientation};
 margin: ${isMultiDay ? '4mm' : '3mm'} ${activeMarginSpec.cssMargin};
 }
 body {
 background: white !important;
 color: black !important;
 -webkit-print-color-adjust: exact !important;
 print-color-adjust: exact !important;
 font-family: Arial, sans-serif !important;
 }
 #official-parade-document {
 font-family: Arial, sans-serif !important;
 font-size: 12pt !important;
 padding: 0 !important;
 margin: 0 !important;
 width: 100% !important;
 border: none !important;
 box-shadow: none !important;
 }
 .print\\:hidden {
 display: none !important;
 }
 }
 `}</style>

 {/* Top Controls Banner (Hidden during print) */}
 <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 dark:border-slate-700 rounded-2xl p-5 shadow-xs flex flex-col xl:flex-row xl:items-center justify-between gap-4 mb-6 print:hidden">
 <div>
          <div className="flex items-center space-x-2 text-emerald-700 dark:text-emerald-400 text-xs font-black uppercase tracking-wider">
            <Shield className="w-4 h-4" />
            <span>{activeOfficeName} • Daily {documentTitle}</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white print:text-black mt-1">
            {documentTitle} Controls
          </h1>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium mt-1">
            Manage {isPtDocument ? 'PT' : isOthersDocument ? 'others' : 'parade'} date, flight and display settings
          </p>
        </div>

 <div className="flex flex-wrap items-center xl:justify-end gap-2.5">
 <>
 {/* Quick Date Presets (Hidden on Others State as requested) */}
 {!isOthersDocument && (
 <div className="flex items-center bg-slate-100 dark:bg-slate-800 print:bg-slate-100 dark:bg-slate-800 p-1 rounded-xl border border-slate-200 dark:border-slate-700 text-xs">
 <button
 onClick={() => handleSetPreset('today')}
 className={`px-2.5 py-1 rounded-lg font-bold transition-all ${
 activePreset === 'today' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:text-white print:text-black'
 }`}
 >
 Today
 </button>
 <button
 onClick={() => handleSetPreset('7days')}
 className={`px-2.5 py-1 rounded-lg font-bold transition-all ${ activePreset === '7days' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:text-white print:text-black dark:hover:text-white' }`}
 >
 7 Days
 </button>
 <button
 onClick={() => handleSetPreset('15days')}
 className={`px-2.5 py-1 rounded-lg font-bold transition-all ${ activePreset === '15days' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:text-white print:text-black dark:hover:text-white' }`}
 >
 15 Days
 </button>
 <button
 onClick={() => handleSetPreset('month')}
 className={`px-2.5 py-1 rounded-lg font-bold transition-all ${ activePreset === 'month' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:text-white print:text-black dark:hover:text-white' }`}
 >
 Month
 </button>
 </div>
 )}

 {/* Date Mode Toggle & Pickers */}
 <div className="flex items-center gap-2">

 {dateMode === 'single' ? (
 <div className="inline-flex items-center w-fit shrink-0 gap-1.5">
 {singleWeekday && (
 <span className="px-2 py-1 rounded-lg text-xs font-black border shrink-0 bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600">
 {singleWeekday}
 </span>
 )}
 <div className="inline-flex items-center w-fit shrink-0 bg-slate-100 dark:bg-slate-800 px-2 py-1 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold gap-1">
 <span className="text-slate-500 font-semibold mr-0.5 shrink-0">Dt:</span>
 <DateNavigator
 showCalendarIcon={false}
 value={fromDate}
 onChange={(e) => {
 setFromDate(e.target.value);
 setToDate(e.target.value);
 setSelectedDate(e.target.value);
 setActivePreset('custom');
 }}
 className="bg-transparent text-slate-900 dark:text-white print:text-black font-black outline-none cursor-pointer"
 />
 </div>
 </div>
 ) : (
 <div className="inline-flex items-center w-fit shrink-0 bg-slate-100 dark:bg-slate-800 px-2.5 py-1 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold space-x-2">
 <span className="text-slate-500 font-semibold">From:</span>
 <DateNavigator 
  value={fromDate} 
  onChange={(e) => { 
    const newFrom = e.target.value;
    if (activePreset === '7days' || activePreset === '15days') {
      const gap = activePreset === '7days' ? 6 : 14;
      const d = new Date(newFrom);
      d.setDate(d.getDate() + gap);
      const newTo = d.toISOString().split('T')[0];
      setFromDate(newFrom);
      setToDate(newTo);
    } else {
      setFromDate(newFrom);
      if (toDate < newFrom) setToDate(newFrom);
    }
  }} 
  className="bg-transparent text-slate-900 dark:text-white print:text-black font-black outline-none cursor-pointer" 
 />
 <span className="text-slate-400 font-semibold">To:</span>
 <DateNavigator
 value={toDate}
 min={fromDate}
 onChange={(e) => { setToDate(e.target.value); setActivePreset('custom'); setDateMode('multi'); }}
 className="bg-transparent text-slate-900 dark:text-white print:text-black font-black outline-none cursor-pointer"
 />
 </div>
 )}
 </div>

 {/* Flight / Trade Selector (Hidden on Others State as requested) */}
 {!isOthersDocument && (
 <div className="relative" ref={flightDropdownRef}>
   <button
     type="button"
     onClick={() => setShowFlightMenu((prev) => !prev)}
     className="flex items-center space-x-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700/80 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-black text-slate-900 dark:text-white transition-colors cursor-pointer"
     title={officeHasFlights ? 'Filter by Flight' : 'Filter by Trade'}
   >
     <Filter className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
     <span>{selectedFlight}</span>
     <ChevronDown className={`w-3.5 h-3.5 text-slate-400 transition-transform ${showFlightMenu ? 'rotate-180' : ''}`} />
   </button>

   {showFlightMenu && (
     <div className="absolute left-0 mt-2 w-44 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl z-50 overflow-hidden py-1">
       {(['Overall', ...unitGroupOptions] as const).map((grp) => {
         const isSelected = selectedFlight === grp;
         return (
           <button
             key={grp}
             type="button"
             onClick={() => {
               setSelectedFlight(grp as any);
               setShowFlightMenu(false);
             }}
             className={`w-full flex items-center justify-between px-3.5 py-2 text-left text-xs font-bold transition-colors cursor-pointer ${
               isSelected
                 ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-black'
                 : 'text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700/70'
             }`}
           >
             <span>{grp}</span>
             {isSelected && <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />}
           </button>
         );
       })}
     </div>
   )}
 </div>
 )}

 {/* State Name Input (To the LEFT of Signatures button on Others State) */}
 {isOthersDocument && (
 <div className="flex items-center space-x-2 bg-slate-100 dark:bg-slate-800 print:bg-slate-100 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold shadow-xs">
 <Tag className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
 <span className="text-slate-500 dark:text-slate-400 font-bold whitespace-nowrap">State Name:</span>
 <input
 type="text"
 value={othersStateName}
 onChange={(e) => {
   const val = e.target.value;
   setOthersStateName(val);
   localStorage.setItem('baf_others_state_name', val);
 }}
 placeholder="e.g. Auditorium"
 className="bg-transparent text-slate-900 dark:text-white print:text-black font-black outline-none placeholder:text-slate-400 w-32 sm:w-44 text-xs uppercase"
 title="State Name (যেমন: Auditorium, Briefing ইত্যাদি)"
 />
 </div>
 )}

 {/* Signature Settings Button (Only shown for Overall state) */}
        {(role === 'ADMIN' || role === 'SUPER_ADMIN' || role === 'OWNER') && !isMultiDay && selectedFlight === 'Overall' && (
 <button
 onClick={() => setShowSignatureModal(true)}
 className="flex items-center space-x-1.5 px-6 py-2 bg-slate-100 dark:bg-slate-800 print:bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-700 rounded-xl font-black text-sm shadow-lg transition-all cursor-pointer ml-1"
 title="Signatures"
 >
 <PenTool className="w-5 h-5" />
 <span>Signatures</span>
 </button>
 )}
 

          </>
          {/* Copy Text Button (Next to Export) */}
          <button
            type="button"
            onClick={handleCopyStateText}
            className={`flex items-center space-x-1.5 px-4 py-2 rounded-xl font-black text-sm shadow-lg transition-all cursor-pointer ml-2 ${
              copiedText
                ? 'bg-emerald-500 text-white'
                : 'bg-slate-700 hover:bg-slate-600 text-white border border-slate-600'
            }`}
            title="Copy State as Formatted Text"
          >
            {copiedText ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            <span>{copiedText ? 'Copied!' : 'Copy Text'}</span>
          </button>

          {/* Export Dropdown Button (Single-Day: PDF / Word, Multi-Day: PDF / Excel) */}
          <div className="relative ml-2" ref={exportDropdownRef}>
            <button
              type="button"
              onClick={() => setShowExportMenu((prev) => !prev)}
              className="flex items-center space-x-1.5 px-5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-black text-sm shadow-lg shadow-emerald-900/20 transition-all cursor-pointer"
              title={isMultiDay ? "Export PDF or Excel" : "Export PDF or Word"}
            >
              <Download className="w-4 h-4" />
              <span>Export</span>
              <ChevronDown className={`w-4 h-4 transition-transform ${showExportMenu ? 'rotate-180' : ''}`} />
            </button>

            {showExportMenu && (
              <div className="absolute right-0 mt-2 w-44 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl z-50 overflow-hidden py-1">
                <button
                  type="button"
                  onClick={handleExportPdf}
                  className="w-full flex items-center space-x-2.5 px-4 py-2.5 text-left text-xs font-bold text-slate-800 dark:text-slate-100 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 hover:text-emerald-700 dark:hover:text-emerald-300 transition-colors cursor-pointer"
                >
                  <FileText className="w-4 h-4 text-rose-500 shrink-0" />
                  <span>Pdf (.pdf)</span>
                </button>
                {isMultiDay ? (
                  <button
                    type="button"
                    onClick={handleExportExcel}
                    className="w-full flex items-center space-x-2.5 px-4 py-2.5 text-left text-xs font-bold text-slate-800 dark:text-slate-100 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 hover:text-emerald-700 dark:hover:text-emerald-300 transition-colors cursor-pointer border-t border-slate-100 dark:border-slate-700/70"
                  >
                    <FileSpreadsheet className="w-4 h-4 text-emerald-500 shrink-0" />
                    <span>Excel (.xlsx)</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleExportDocx}
                    className="w-full flex items-center space-x-2.5 px-4 py-2.5 text-left text-xs font-bold text-slate-800 dark:text-slate-100 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 hover:text-emerald-700 dark:hover:text-emerald-300 transition-colors cursor-pointer border-t border-slate-100 dark:border-slate-700/70"
                  >
                    <FileDown className="w-4 h-4 text-emerald-500 shrink-0" />
                    <span>Word (.docx)</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Add Disposal Button - Right next to Export (Hidden in Multi-Day mode) */}
          {!isMultiDay && (
            <button
              onClick={() => setShowAddDisposalModal(true)}
              className="flex items-center space-x-1.5 px-6 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-xl font-black text-sm shadow-lg shadow-rose-900/20 transition-all cursor-pointer ml-3"
              title={isPtDocument ? "Add PT Disposal" : (isOthersDocument ? "Add Others Disposal" : "Add Disposal")}
            >
              <UserMinus className="w-5 h-5" />
              <span>{isPtDocument ? "Add PT Disposal" : "Add Disposal"}</span>
            </button>
          )}
 </div>
 </div>

 {/* PAGE SETUP + PREVIEW IN ONE BOX */}
 <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4 space-y-3 shadow-xs print:bg-white print:border-none print:rounded-none print:p-0 print:shadow-none">
 <PageSetupBar
   bare
   value={effectivePageSetup}
   onChange={setPageSetup}
   lockOrientation={isMultiDay ? undefined : 'landscape'}
   defaultLabel={isMultiDay ? 'Default: A4 Landscape • Narrow Margin' : 'Fixed: Landscape • 1 Page Fit'}
 />

 {/* OFFICIAL PARADE DOCUMENT SHEET (ACTUAL PRINTABLE WHITE PAPER PREVIEW IN SELECTED PAGE SETUP) */}
 <PaginatedPaperPreview
   bare
   elementId="official-parade-document"
   paperSize={pageSetup.paperSize}
   orientation={effectiveOrientation}
   marginType={activeMarginType}
   marginMm={activeMarginSpec.marginMm}
   forceSinglePage={!isMultiDay}
   refreshKey={`${isMultiDay}-${fromDate}-${toDate}-${selectedFlight}-${pageSetup.paperSize}-${effectiveOrientation}-${loading}-${singleParadeData?.personnelStatusList?.length || 0}-${Object.keys(multiDayStates).length}`}
 >
 <div className="w-full print:bg-white print:text-black">
 {loading && (isMultiDay ? Object.keys(multiDayStates).length === 0 : !singleParadeData) ? (
 <div className="py-20 text-center text-slate-500">
 <RefreshCw className="w-8 h-8 animate-spin mx-auto mb-3 text-emerald-600" />
 <p className="text-sm font-bold text-slate-700">Loading Official Parade State...</p>
 </div>
 ) : isMultiDay ? (
 /* ========================================================================= */
 /* 1. MULTI-DAY PARADE & DUTY DISPOSAL TABLE */
 /* ========================================================================= */
 <div>
 {/* DOCUMENT TOP HEADER */}
 <div data-pdf-repeat-header="true" className="relative mb-2 text-center" style={{ fontFamily: 'Arial, sans-serif', fontSize: '12pt' }}>
 <div className="text-center">
 <h1 className="font-bold tracking-wide text-black underline inline-block uppercase" style={{ fontSize: '12pt' }}>
 {documentHeader}
 </h1>
 <br />
 <h2 className="font-bold tracking-wide text-black mt-0.5 underline inline-block uppercase" style={{ fontSize: '12pt' }}>
 {selectedFlight === 'Overall'
   ? activeOfficeName
   : (officeHasFlights
       ? (/\b(flt|flight)\b/i.test(selectedFlight) ? selectedFlight.toUpperCase() : `${selectedFlight.toUpperCase()} FLT`)
       : selectedFlight.toUpperCase())}
 </h2>
 </div>
 <div className="text-right font-normal text-black pr-1 mt-1" style={{ fontSize: '12pt' }}>
 Period: {formatDateShort(fromDate)} To {formatDateShort(toDate)}
 </div>
 </div>

 {/* DOCUMENT TOP HEADER */}
 {(() => {
 const allCustomKeys = new Set<string>();
 if (isMultiDay) {
 datesInRange.forEach(dStr => {
 const resData = multiDayStates[dStr];
 const rawPersonnel = resData?.personnelStatusList || [];
 const pList = selectedFlight === 'Overall' ? rawPersonnel : rawPersonnel.filter((s) => s.airman.flightName === selectedFlight);
 pList.forEach(item => {
 const codeUpper = (item.dutyCode || '').toUpperCase();
 const statusCategory = item.statusCategory;
 const notes = item.notes || '';
 const notesLower = notes.toLowerCase();

 const isDutyOff = codeUpper === 'DUTY_OFF' || statusCategory === 'OFF';
 const isBaseSec = !isDutyOff && (codeUpper === 'GD' || notesLower.includes('base sec'));
 const isBtf = !isDutyOff && codeUpper === 'BTF';
 const isNtf = !isDutyOff && codeUpper === 'NTF';
 const isAirfield = !isDutyOff && (codeUpper === 'AIRPORT' || codeUpper === 'AIR_FD' || notesLower.includes('airfield') || notesLower.includes('air fd'));
 const isHalishahar = !isDutyOff && codeUpper === 'HALISHAHAR';
 const isBakeBite = codeUpper === 'BAKE_BITE' || codeUpper === 'BAKE_N_BITE' || statusCategory === 'BAKE_N_BITE';
 const isTdy = ['TDY', 'ATT', 'DETT'].includes(codeUpper);
 const isLeave = codeUpper === 'LEAVE';
 const isIda = ['IDAC', 'IDA', 'IDA C', 'IDA_C', 'IDAC CENTER', 'IDA CENTER'].includes(codeUpper);
 const isOnParadeFlag = codeUpper === 'ON_PARADE' || statusCategory === 'PARADE';

 if (!isBaseSec && !isBtf && !isNtf && !isAirfield && !isHalishahar && !isBakeBite && !isTdy && !isLeave && !isIda && !isDutyOff && !isOnParadeFlag) {
 let customKey = codeUpper === 'OTHERS' ? (notes || 'OTHER DISPOSAL') : (item.dutyName || item.dutyCode || 'OTHER DISPOSAL');
 if (notes) {
 if (!['LEAVE', 'ATT', 'TDY', 'DETT', 'BAKE_N_BITE', 'RECEPTION', 'ESSN', 'CMH', 'BNS', 'BSH', 'SICK_REPORT', 'ED', 'ADMIN_ORDER', 'CLASS_TRG', 'GAMES', 'ABSENT', 'CANTEEN'].includes(codeUpper)) {
 customKey = notes;
 }
 }
 if (isPtDocument && codeUpper === 'CANTEEN') customKey = 'Reception Duty';
 if (isPtDocument && customKey === 'K/O & Reception') customKey = 'Reception Duty';
 allCustomKeys.add(customKey);
 }
 });
 });
 }
 const customKeysArray = Array.from(allCustomKeys);
 
 // Hide empty logic
 const hasData = (dutyName: string) => {
 if (!hideEmptyColumns) return true;
 return datesInRange.some(dStr => {
 const resData = multiDayStates[dStr];
 const pList = selectedFlight === 'Overall' ? (resData?.personnelStatusList || []) : (resData?.personnelStatusList || []).filter(s => s.airman.flightName === selectedFlight);
 if (dutyName === 'Halishahar Duty') return pList.some(s => s.dutyCode === 'HALISHAHAR');
 if (dutyName === 'Bake & Bite') return pList.some(s => s.dutyCode === 'BAKE_BITE' || s.dutyCode === 'BAKE_N_BITE' || s.statusCategory === 'BAKE_N_BITE');
 if (dutyName === 'Base Security Duty') return pList.some(s => s.dutyCode !== 'DUTY_OFF' && s.statusCategory !== 'OFF' && (s.dutyCode === 'GD' || s.notes?.toLowerCase().includes('base sec')));
 if (dutyName === 'Base Taskforce Duty') return pList.some(s => s.dutyCode === 'BTF');
 if (dutyName === 'Najirpara Taskforce Duty') return pList.some(s => s.dutyCode === 'NTF');
 if (dutyName === 'Airfield') return pList.some(s => s.dutyCode !== 'DUTY_OFF' && s.statusCategory !== 'OFF' && (s.dutyCode === 'AIRPORT' || s.dutyCode === 'AIR_FD' || s.notes?.toLowerCase().includes('airfield') || s.notes?.toLowerCase().includes('air fd')));
 if (dutyName === 'Tdy') return pList.some(s => ['TDY', 'ATT', 'DETT'].includes(s.dutyCode));
 if (dutyName === 'Leave') return pList.some(s => s.dutyCode === 'LEAVE');
 
 return true; // Keep others visible
 });
 };
 
 const showIdacCols = isDefault155UasuOffice();

 return (
 <div className="overflow-x-auto my-1.5">

 <table className="no-zebra w-full table-fixed print:min-w-0 text-center align-middle border-collapse border border-black" style={{ fontFamily: 'Arial, sans-serif', fontSize: '12pt' }}>
 <colgroup>
 {(() => {
   const colKeys: string[] = ['date', 'day'];
   if (hasData('Base Security Duty')) colKeys.push('baseSec');
   if (hasData('Base Taskforce Duty')) colKeys.push('btf');
   if (hasData('Najirpara Taskforce Duty')) colKeys.push('ntf');
   if (hasData('Airfield')) colKeys.push('airfield');
   if (hasData('Halishahar Duty')) colKeys.push('halishahar');
   if (hasData('Bake & Bite')) colKeys.push('bakeBite');
   if (hasData('Tdy')) colKeys.push('tdy');
   customKeysArray.forEach((ck) => colKeys.push(`custom:${ck}`));
   if (hasData('Leave')) colKeys.push('leave');
   if (showIdacCols) colKeys.push('idaMorning', 'idaAfternoon', 'idaNight');
   colKeys.push('dutyOff', 'onParade');
   const fixed: Record<string, number> = { date: 9, day: 11, dutyOff: 9, onParade: 20, idaMorning: 9, idaAfternoon: 9, idaNight: 9 };
   const fixedTotal = colKeys.reduce((s, k) => s + (fixed[k] || 0), 0);
   const flexCount = colKeys.filter((k) => !fixed[k]).length;
   return colKeys.map((k) => {
     const w = fixed[k] || (flexCount > 0 ? Math.max(4, (100 - fixedTotal) / flexCount) : 10);
     return <col key={k} style={{ width: `${w}%` }} />;
   });
 })()}
 </colgroup>
 <thead>
 <tr className="text-black font-bold border-b border-black">
 <th className="border border-black p-1 text-center align-middle" rowSpan={showIdacCols ? 2 : 1}>Date</th>
 <th className="border border-black p-1 text-center align-middle" rowSpan={showIdacCols ? 2 : 1}>Day</th>
 {hasData('Base Security Duty') && <th className="border border-black p-1 text-center align-middle" rowSpan={showIdacCols ? 2 : 1}>Base Security Duty</th>}
 {hasData('Base Taskforce Duty') && <th className="border border-black p-1 text-center align-middle" rowSpan={showIdacCols ? 2 : 1}>Base Taskforce Duty</th>}
 {hasData('Najirpara Taskforce Duty') && <th className="border border-black p-1 text-center align-middle" rowSpan={showIdacCols ? 2 : 1}>Najirpara Taskforce Duty</th>}
 {hasData('Airfield') && <th className="border border-black p-1 text-center align-middle" rowSpan={showIdacCols ? 2 : 1}>Airfield Duty</th>}
 {hasData('Halishahar Duty') && <th className="border border-black p-1 text-center align-middle" rowSpan={showIdacCols ? 2 : 1}>Halishahar Duty</th>}
 {hasData('Bake & Bite') && <th className="border border-black p-1 text-center align-middle" rowSpan={showIdacCols ? 2 : 1}>Bake & Bite</th>}
 {hasData('Tdy') && <th className="border border-black p-1 text-center align-middle" rowSpan={showIdacCols ? 2 : 1}>Tdy</th>}
 {customKeysArray.map(key => <th key={key} className="border border-black p-1 text-center align-middle" rowSpan={showIdacCols ? 2 : 1}>{key}</th>)}
 {hasData('Leave') && <th className="border border-black p-1 text-center align-middle" rowSpan={showIdacCols ? 2 : 1}>Leave</th>}
 {showIdacCols && <th className="border border-black p-1 text-center align-middle" colSpan={3}>IDA CENTER Duty</th>}
 <th className="border border-black p-1 text-center align-middle" rowSpan={showIdacCols ? 2 : 1}>Duty Off</th>
 <th className="border border-black p-1 text-center align-middle" rowSpan={showIdacCols ? 2 : 1}>{isNightDocument ? 'Present' : isPtDocument ? 'On PT' : 'On Parade'}</th>
 </tr>
 {showIdacCols && (
 <tr className="text-black font-bold border-b border-black">
 <th className="border border-black p-1 text-center align-middle">Morning</th>
 <th className="border border-black p-1 text-center align-middle">Afternoon</th>
 <th className="border border-black p-1 text-center align-middle">Night</th>
 </tr>
 )}
 </thead>
 <tbody>
 {datesInRange.map((dStr) => {
 const resData = multiDayStates[dStr];
 const rawPersonnel = resData?.personnelStatusList || [];
 const pList = selectedFlight === 'Overall'
 ? rawPersonnel
 : rawPersonnel.filter((s) => s.airman.flightName === selectedFlight);

 // Parse day name and weekend status
 const pParts = dStr.split('-');
 const dateObj = new Date(parseInt(pParts[0]), parseInt(pParts[1]) - 1, parseInt(pParts[2]));
 const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
 const dayName = days[dateObj.getDay()];
 const isWeekend = dateObj.getDay() === 5 || dateObj.getDay() === 6; // Friday or Saturday

 // Filter lists for table columns
 const baseSec = pList.filter((s) => s.dutyCode !== 'DUTY_OFF' && s.statusCategory !== 'OFF' && (s.dutyCode === 'GD' || s.notes?.toLowerCase().includes('base sec')));
 const btf = pList.filter((s) => s.dutyCode === 'BTF');
 const ntf = pList.filter((s) => s.dutyCode === 'NTF');
 const airfield = pList.filter((s) => s.dutyCode !== 'DUTY_OFF' && s.statusCategory !== 'OFF' && (s.dutyCode === 'AIRPORT' || s.dutyCode === 'AIR_FD' || s.notes?.toLowerCase().includes('airfield') || s.notes?.toLowerCase().includes('air fd')));
 const halishahar = pList.filter((s) => s.dutyCode === 'HALISHAHAR');
 const bakeBite = pList.filter((s) => s.dutyCode === 'BAKE_BITE' || s.dutyCode === 'BAKE_N_BITE' || s.statusCategory === 'BAKE_N_BITE');
 const tdy = pList.filter((s) => ['TDY', 'ATT', 'DETT'].includes(s.dutyCode));
 const leave = pList.filter((s) => s.dutyCode === 'LEAVE');
 const idaMorn = pList.filter((s) => ['IDAC', 'IDA', 'IDA C', 'IDA_C', 'IDAC CENTER', 'IDA CENTER'].includes(s.dutyCode?.trim()?.toUpperCase()) && (!s.idaShift || s.idaShift.trim() === 'Morning'));
 const idaAft = pList.filter((s) => ['IDAC', 'IDA', 'IDA C', 'IDA_C', 'IDAC CENTER', 'IDA CENTER'].includes(s.dutyCode?.trim()?.toUpperCase()) && s.idaShift?.trim() === 'Afternoon');
 const idaNight = pList.filter(
   (s) =>
     (['IDAC', 'IDA', 'IDA C', 'IDA_C', 'IDAC CENTER', 'IDA CENTER'].includes(s.dutyCode?.trim()?.toUpperCase()) && (s.idaShift?.trim() === 'Night' || s.notes?.includes('IDAC Night'))) ||
     ((s.dutyCode === 'DUTY_OFF' || s.statusCategory === 'OFF') && s.idaShift?.trim() === 'Night')
 );
 const dutyOff = pList.filter((s) => s.dutyCode === 'DUTY_OFF' || s.statusCategory === 'OFF');
 
 const onParade = pList.filter((s) => s.dutyCode === 'ON_PARADE' || s.statusCategory === 'PARADE');

 // Extract custom disposals for this specific day
 const dayCustomDisposals: Record<string, typeof pList> = {};
 pList.forEach(item => {
 const codeUpper = (item.dutyCode || '').toUpperCase();
 const statusCategory = item.statusCategory;
 const notes = item.notes || '';
 const notesLower = notes.toLowerCase();

 const isDutyOff = codeUpper === 'DUTY_OFF' || statusCategory === 'OFF';
 const isBaseSec = !isDutyOff && (codeUpper === 'GD' || notesLower.includes('base sec'));
 const isBtf = !isDutyOff && codeUpper === 'BTF';
 const isNtf = !isDutyOff && codeUpper === 'NTF';
 const isAirfield = !isDutyOff && (codeUpper === 'AIRPORT' || codeUpper === 'AIR_FD' || notesLower.includes('airfield') || notesLower.includes('air fd'));
 const isHalishahar = !isDutyOff && codeUpper === 'HALISHAHAR';
 const isBakeBite = codeUpper === 'BAKE_BITE' || codeUpper === 'BAKE_N_BITE' || statusCategory === 'BAKE_N_BITE';
 const isTdy = ['TDY', 'ATT', 'DETT'].includes(codeUpper);
 const isLeave = codeUpper === 'LEAVE';
 const isIda = ['IDAC', 'IDA', 'IDA C', 'IDA_C', 'IDAC CENTER', 'IDA CENTER'].includes(codeUpper);
 const isOnParadeFlag = codeUpper === 'ON_PARADE' || statusCategory === 'PARADE';

 if (!isBaseSec && !isBtf && !isNtf && !isAirfield && !isHalishahar && !isBakeBite && !isTdy && !isLeave && !isIda && !isDutyOff && !isOnParadeFlag) {
 let customKey = codeUpper === 'OTHERS' ? (notes || 'OTHER DISPOSAL') : (item.dutyName || item.dutyCode || 'OTHER DISPOSAL');
 if (notes) {
 if (!['LEAVE', 'ATT', 'TDY', 'DETT', 'BAKE_N_BITE', 'RECEPTION', 'ESSN', 'CMH', 'BNS', 'BSH', 'SICK_REPORT', 'ED', 'ADMIN_ORDER', 'CLASS_TRG', 'GAMES', 'ABSENT', 'CANTEEN'].includes(codeUpper)) {
 customKey = notes;
 }
 }
 if (isPtDocument && codeUpper === 'CANTEEN') customKey = 'Reception Duty';
 if (isPtDocument && customKey === 'K/O & Reception') customKey = 'Reception Duty';
 if (!dayCustomDisposals[customKey]) dayCustomDisposals[customKey] = [];
 dayCustomDisposals[customKey].push(item);
 }
 });


 return (
 <tr
 key={dStr}
 className={`border-b border-black align-top ${
 isWeekend ? 'text-red-600 font-semibold' : 'text-black'
 }`}
 >
 <td className="border border-black p-1.5 whitespace-nowrap font-bold text-center align-middle">
 {formatDateSuperShort(dStr)}
 </td>
 <td className="border border-black p-1.5 whitespace-nowrap text-center align-middle">
 {dayName}
 </td>
 {hasData('Base Security Duty') && <td className="border border-black p-1.5 text-center align-middle">
 {renderAirmanColumnList(baseSec)}
 </td>}
 {hasData('Base Taskforce Duty') && <td className="border border-black p-1.5 text-center align-middle">
 {renderAirmanColumnList(btf)}
 </td>}
 {hasData('Najirpara Taskforce Duty') && <td className="border border-black p-1.5 text-center align-middle">
 {renderAirmanColumnList(ntf)}
 </td>}
 {hasData('Airfield') && <td className="border border-black p-1.5 text-center align-middle">
 {renderAirmanColumnList(airfield)}
 </td>}
 {hasData('Halishahar Duty') && <td className="border border-black p-1.5 text-center align-middle">
 {renderAirmanColumnList(halishahar)}
 </td>}
 {hasData('Bake & Bite') && <td className="border border-black p-1.5 text-center align-middle">
 {renderAirmanColumnList(bakeBite)}
 </td>}
 {hasData('Tdy') && <td className="border border-black p-1.5 text-center align-middle">
 {renderAirmanColumnList(tdy)}
 </td>}
 {customKeysArray.map(key => (
 <td key={key} className="border border-black p-1.5 text-center align-middle">
 {renderAirmanColumnList(dayCustomDisposals[key] || [])}
 </td>
 ))}
 {hasData('Leave') && <td className="border border-black p-1.5 text-center align-middle">
 {renderAirmanColumnList(leave, false, true)}
 </td>}
 {showIdacCols && (
 <>
 <td className="border border-black p-1.5 text-center align-middle">
 {renderAirmanColumnList(idaMorn)}
 </td>
 <td className="border border-black p-1.5 text-center align-middle">
 {renderAirmanColumnList(idaAft)}
 </td>
 <td className="border border-black p-1.5 text-center align-middle">
 {renderAirmanColumnList(idaNight)}
 </td>
 </>
 )}
 <td className="border border-black p-1.5 text-center align-middle">
 {renderAirmanColumnList(dutyOff, true)}
 </td>
 <td className="border border-black p-1.5 text-center align-middle">
 {renderAirmanColumnList(onParade)}
 </td>
 </tr>
 );
 })}
 </tbody>
 </table>
 </div>

 ); })()} 
 {/* SPACER ROW: 0.6 INCH HEIGHT TO PROVIDE SIGNATURE HEADROOM */}
 <div className="w-full" style={{ height: '0.6in' }} />

 </div>
 ) : (
 /* ========================================================================= */
 /* 2. SINGLE-DAY OFFICIAL BAF PARADE STATE SHEET */
 /* ========================================================================= */
 <div className="print:break-inside-avoid">
 {/* TOP DOCUMENT HEADER */}
 <div data-pdf-repeat-header="true" className="relative mb-1 text-center" style={{ fontFamily: 'Arial, sans-serif', fontSize: '12pt' }}>
 <div className="text-center">
 <h1 className="font-bold tracking-wide text-black underline inline-block uppercase" style={{ fontSize: '12pt' }}>
 {documentHeader}
 </h1>
 <br />
 <h2 className="font-bold tracking-wide text-black mt-0.5 underline inline-block uppercase" style={{ fontSize: '12pt' }}>
 {selectedFlight === 'Overall'
   ? activeOfficeName
   : (officeHasFlights
       ? (/\b(flt|flight)\b/i.test(selectedFlight) ? selectedFlight.toUpperCase() : `${selectedFlight.toUpperCase()} FLT`)
       : selectedFlight.toUpperCase())}
 </h2>
 </div>
 <div className="text-right font-normal pr-1 mt-0.5 text-black" style={{ fontSize: '12pt' }}>
 Date: {formatDateShort(fromDate)}
 </div>
 </div>

 {/* SUMMARY MATRIX TABLE: EXACT SINGLE-ROW FORMAT FOR SELECTED FLIGHT / OVERALL */}
 <div className="overflow-x-auto my-0.5">
 <table
 className="w-full text-center align-middle border-collapse border border-black text-black"
 style={{ fontFamily: 'Arial, sans-serif', fontSize: '12pt' }}
 >
 <thead>
 <tr className="text-black font-bold border-b border-black">
 <th className="border border-black p-1 align-middle text-center min-w-[70px] font-bold">Unit / Flight</th>
 <th className="border border-black p-0.5 align-middle text-center">
 <div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight whitespace-nowrap">Total Str</div>
 </th>

 <th className="border border-black p-0.5 align-middle text-center">
 <div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight whitespace-nowrap">Det/Tdy</div>
 </th>
 <th className="border border-black p-0.5 align-middle text-center">
 <div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight whitespace-nowrap">Eff Str</div>
 </th>
 <th className="border border-black p-0.5 align-middle text-center">
 <div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight whitespace-nowrap">Leave</div>
 </th>
 <th className="border border-black p-0.5 align-middle text-center">
 <div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight whitespace-nowrap">Essn</div>
 </th>
 <th className="border border-black p-0.5 align-middle text-center">
 <div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight">CMH/<br />BNS/ BSH</div>
 </th>
 <th className="border border-black p-0.5 align-middle text-center">
 <div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight whitespace-nowrap">Sick Report</div>
 </th>
 <th className="border border-black p-0.5 align-middle text-center">
 <div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight whitespace-nowrap">Drill Cat-C</div>
 </th>
 <th className="border border-black p-0.5 align-middle text-center">
 <div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight whitespace-nowrap">Duty On/Off</div>
 </th>
 {!isPtDocument && (<th className="border border-black p-0.5 align-middle text-center"><div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight whitespace-nowrap">Canteen</div></th>)}
 <th className="border border-black p-0.5 align-middle text-center">
 <div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight">Bake &amp;<br />Bite</div>
 </th>
 <th className="border border-black p-0.5 align-middle text-center">
 <div className={`w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight ${isPtDocument ? 'whitespace-nowrap' : ''}`}>{isPtDocument ? 'Reception Duty' : (<>K/O &amp;<br />Reception</>)}</div>
 </th>
 <th className="border border-black p-0.5 align-middle text-center">
 <div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight">Guard of<br />Honour</div>
 </th>
 {Object.keys(customDisposalsMap).map(key => {
 const words = key.trim().split(/\s+/);
 const isTwoWordsOrLess = words.length <= 2;
 const splitAt = Math.ceil(words.length / 2);
 return (
 <th key={key} className="border border-black p-0.5 align-middle text-center">
 <div className={`w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center font-bold leading-tight ${isTwoWordsOrLess ? 'whitespace-nowrap' : ''}`}>
 {isTwoWordsOrLess ? key : (<>{words.slice(0, splitAt).join(' ')}<br />{words.slice(splitAt).join(' ')}</>)}
 </div>
 </th>
 );
 })}
 <th className="border border-black p-0.5 align-middle text-center font-bold"><div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center font-bold leading-tight">{isNightDocument ? (<>Total<br />Out</>) : isPtDocument ? (<>Total Out<br />PT</>) : (<>Total Out<br />Parade</>)}</div></th>
 <th className="border border-black p-0.5 align-middle text-center font-bold">
 <div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight whitespace-nowrap">
 {isNightDocument ? 'Present' : isPtDocument ? 'On PT' : 'On Parade'}
 </div>
 </th>
 <th className="border border-black p-0.5 align-middle text-center min-w-[35px]">
 <div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight whitespace-nowrap">
 Rmk
 </div>
 </th>
 </tr>
 </thead>
 <tbody>
 {(() => {
 const stats = getFlightStats(selectedFlight);
 const unitLabel =
 selectedFlight === 'Overall'
 ? activeOfficeName
 : (officeHasFlights
     ? (/\b(flt|flight)\b/i.test(selectedFlight) ? selectedFlight.toUpperCase() : `${selectedFlight.toUpperCase()} FLT`)
     : selectedFlight.toUpperCase());

 return (
 <tr className="font-bold text-black border-b border-black">
 <td className="border border-black p-1.5 text-center font-bold whitespace-nowrap align-middle">
 {unitLabel}
 </td>
 <td className="border border-black p-1 text-center align-middle">{stats.totalStr}</td>
 
 <td className="border border-black p-1 text-center align-middle">{stats.detTdyCount > 0 ? stats.detTdyCount : '-'}</td>
 <td className="border border-black p-1 text-center align-middle">{stats.effStr}</td>
 <td className="border border-black p-1 text-center align-middle">{stats.leaveCount > 0 ? stats.leaveCount : '-'}</td>
 <td className="border border-black p-1 text-center align-middle">{stats.essnCount > 0 ? stats.essnCount : '-'}</td>
 <td className="border border-black p-1 text-center align-middle">{stats.hospitalCount > 0 ? stats.hospitalCount : '-'}</td>
 <td className="border border-black p-1 text-center align-middle">{stats.sickExCount > 0 ? stats.sickExCount : '-'}</td>
 <td className="border border-black p-1 text-center align-middle">{stats.drillCatCCount > 0 ? stats.drillCatCCount : '-'}</td>
 <td className="border border-black p-1 text-center align-middle">{stats.guardDutyCount > 0 ? stats.guardDutyCount : '-'}</td>
 {!isPtDocument && (<td className="border border-black p-1 text-center align-middle">{stats.canteenCount > 0 ? stats.canteenCount : "-"}</td>)}
 <td className="border border-black p-1 text-center align-middle">{stats.bakeBiteCount > 0 ? stats.bakeBiteCount : '-'}</td>
 <td className="border border-black p-1 text-center align-middle">{stats.koReceptionCount > 0 ? stats.koReceptionCount : '-'}</td>
 <td className="border border-black p-1 text-center align-middle">{stats.gamesCount > 0 ? stats.gamesCount : '-'}</td>
 {Object.keys(customDisposalsMap).map(key => {
 const count = customDisposalsMap[key].length;
 return <td key={key} className="border border-black p-0.5 align-middle text-center">{count > 0 ? count : '-'}</td>;
 })}
 <td className="border border-black p-0.5 font-bold text-center align-middle">{stats.totalOutPt}</td>
 <td className="border border-black p-1 font-black text-center align-middle">{stats.onPtParadeCount}</td>
 <td className="border border-black p-1 text-center align-middle">-</td>
 </tr>
 );
 })()}
 </tbody>
 </table>
 </div>

 {/* SPACE BETWEEN 1ST & 2ND TABLE WITH 1PT FONT */}
 <div className="w-full text-center leading-[1px] select-none my-0 py-0" style={{ fontSize: '1px', height: '1px' }}>
 &nbsp;
 </div>

 {/* 2ND TABLE / BOTTOM DISPOSAL SECTION */}
 <div
 className="mt-1.5 pt-0.5"
 style={{ fontFamily: 'Arial, sans-serif', fontSize: '12pt' }}
 >
 {(() => {
   const numOnParadeSubCols = Math.max(1, Math.ceil(onPtList.length / 15));
   const hasColA = bakeBiteList.length > 0 || tdyList.length > 0 || canteenList.length > 0 || leaveList.length > 0 || essnList.length > 0;
   const hasColB = cmhList.length > 0 || sickReportList.length > 0 || drillCatCList.length > 0 || receptionList.length > 0 || gamesList.length > 0;
   const activeOtherDisposalCols = (hasColA ? 1 : 0) + (hasColB ? 1 : 0);
   const canPlaceDutyOffBeside = dutyOnList.length > 0 && dutyOffList.length > 0 && (numOnParadeSubCols + activeOtherDisposalCols <= 4);

   return (
 <div className="flex flex-wrap items-start justify-start gap-10">
 {/* 1ST COLUMN: ON PARADE / ON PT (STRICTLY MAX 15 PER COLUMN: 1-15, 16-30, 31-45, 46+, NIL IF EMPTY) */}
 <div className="shrink-0 pr-2">
 <h3 className="font-bold underline text-black mb-1 capitalize tracking-wide">
 {isNightDocument ? 'Present' : isPtDocument ? 'On PT' : 'On Parade'}
 </h3>

 {onPtList.length > 0 ? (
 <div className="flex items-start gap-10">
 {Array.from({ length: Math.ceil(onPtList.length / 15) }, (_, colIdx) => {
   const start = colIdx * 15;
   const chunk = onPtList.slice(start, start + 15);
   return (
     <ol key={colIdx} className="space-y-0.5 font-normal leading-tight text-black">
       {chunk.map((item, idx) => (
         <li
           key={`${item.airman.id || item.airman.bdNo || "pt"}-${start + idx}`}
           className="whitespace-nowrap cursor-pointer hover:text-emerald-800 hover:bg-emerald-50 px-1 rounded transition-colors"
           onClick={() => openEditDisposal(item.airman, 'ON_PARADE', 'On Parade')}
           title="Click to edit, change or remove disposal"
         >
           {start + idx + 1}. {formatRank(item.airman.rank)} {formatAirmanName(item.airman.name)}
         </li>
       ))}
     </ol>
   );
 })}
 </div>
 ) : (
 <div className="font-bold text-black">Nil</div>
 )}
 </div>

 
 {/* DISPOSALS (ONLY SHOWN IF NOT EMPTY / >0 AIRMEN, NO EMPTY HEADINGS) */}
 <div className="flex-1 flex flex-wrap items-start justify-start gap-10">
 {/* DISPOSAL COL A */}
 {hasColA && (
 <div className="min-w-[140px] flex flex-col space-y-2">
 {bakeBiteList.length > 0 && (
 <div>
 <h3 className="font-bold underline text-black mb-1 capitalize tracking-wide">Bake & Bite</h3>
 {renderDisposalAirmenList(bakeBiteList, 'BAKE_N_BITE', 'Bake & Bite')}
 </div>
 )}
 {tdyList.length > 0 && (
 <div>
 <h3 className="font-bold underline text-black mb-1 capitalize tracking-wide">Det/ Tdy</h3>
 {renderDisposalAirmenList(tdyList, 'TDY', 'Det/Tdy')}
 </div>
 )}
 {canteenList.length > 0 && (
 <div>
 <h3 className="font-bold underline text-black mb-1 capitalize tracking-wide">Canteen</h3>
 {renderDisposalAirmenList(canteenList, 'CANTEEN', 'Canteen')}
 </div>
 )}
 {leaveList.length > 0 && (
 <div>
 <h3 className="font-bold underline text-black mb-1 capitalize tracking-wide">Leave</h3>
 {renderDisposalAirmenList(leaveList, 'LEAVE', 'Leave')}
 </div>
 )}
 {essnList.length > 0 && (
 <div>
 <h3 className="font-bold underline text-black mb-1 capitalize tracking-wide">
 ESSN
 </h3>
 {renderDisposalAirmenList(essnList, 'ESSN', 'ESSN')}
 </div>
 )}
 </div>
 )}

 {/* DISPOSAL COL B */}
 {hasColB && (
 <div className="min-w-[140px] flex flex-col space-y-2">
 {cmhList.length > 0 && (
 <div>
 <h3 className="font-bold underline text-black mb-1 capitalize tracking-wide">
 CMH/ BNS/ BSH
 </h3>
 {renderDisposalAirmenList(cmhList, 'CMH', 'CMH')}
 </div>
 )}
 {sickReportList.length > 0 && (
 <div>
 <h3 className="font-bold underline text-black mb-1 capitalize tracking-wide">Sick Report</h3>
 {renderDisposalAirmenList(sickReportList, 'SICK_REPORT', 'Sick Report')}
 </div>
 )}
 {drillCatCList.length > 0 && (
 <div>
 <h3 className="font-bold underline text-black mb-1 capitalize tracking-wide">Drill Cat-C</h3>
 {renderDisposalAirmenList(drillCatCList, 'CAT_C', 'Drill Cat-C')}
 </div>
 )}
 {receptionList.length > 0 && (
 <div>
 <h3 className="font-bold underline text-black mb-1 capitalize tracking-wide">{isPtDocument ? "Reception Duty" : "K/O & Reception"}</h3>
 {renderDisposalAirmenList(receptionList, 'RECEPTION', isPtDocument ? 'Reception Duty' : 'K/O & Reception')}
 </div>
 )}
 {gamesList.length > 0 && (
 <div>
 <h3 className="font-bold underline text-black mb-1 capitalize tracking-wide">Guard of Honour</h3>
 {renderDisposalAirmenList(gamesList, 'GAMES', 'Guard of Honour')}
 </div>
 )}
 </div>
 )}

 {/* DISPOSAL COL C: DUTY ON (+ DUTY OFF BELOW ONLY IF NO HORIZONTAL ROOM) */}
 {(dutyOnList.length > 0 || (!canPlaceDutyOffBeside && dutyOffList.length > 0) || Object.keys(customDisposalsMap).length > 0) && (
 <div className="min-w-[165px] flex flex-col space-y-2">
 {dutyOnList.length > 0 && (
 <div>
 <h3 className="font-bold underline text-black mb-1 capitalize tracking-wide">{isNightDocument ? 'Duty' : 'Duty On'}</h3>
 {renderDisposalAirmenList(dutyOnList, 'DUTY_ON', 'Duty On')}
 </div>
 )}
 {!canPlaceDutyOffBeside && dutyOffList.length > 0 && (
 <div>
 <h3 className="font-bold underline text-black mb-1 capitalize tracking-wide">Duty Off</h3>
 {renderDisposalAirmenList(dutyOffList, 'DUTY_OFF', 'Duty Off')}
 </div>
 )}

 {/* Dynamic Custom Disposals / Others */}
 {Object.entries(customDisposalsMap).map(([catName, airmenList]) => {
 if (!airmenList || airmenList.length === 0) return null;
 return (
 <div key={catName}>
 <h3 className="font-bold underline text-black mb-1 capitalize tracking-wide">
 {catName}
 </h3>
 {renderDisposalAirmenList(airmenList, 'OTHERS', catName)}
 </div>
 );
 })}
 </div>
 )}

 {/* DISPOSAL COL D: DUTY OFF BESIDE DUTY ON WHEN HORIZONTAL SPACE IS AVAILABLE */}
 {canPlaceDutyOffBeside && dutyOffList.length > 0 && (
 <div className="min-w-[155px] flex flex-col space-y-2">
 <div>
 <h3 className="font-bold underline text-black mb-1 capitalize tracking-wide">Duty Off</h3>
 {renderDisposalAirmenList(dutyOffList, 'DUTY_OFF', 'Duty Off')}
 </div>
 </div>
 )}
 </div>
 </div>
   );
 })()}
 </div>
 
              {selectedFlight === 'Overall' && (
              <>
              {/* GENEROUS SIGNATURE HEADROOM ABOVE NAMES WHILE FITTING ON 1 LANDSCAPE PAGE */}
 <div className="w-full" style={{ height: '0.68in' }} />

 {/* OFFICIAL SIGNATURE FOOTER */}
 <div
 data-pdf-keep-together="true"
 className={`grid grid-cols-3 items-end pt-1 ${fromDate !== toDate ? 'hidden print:hidden' : ''} text-black`}
 style={{ fontFamily: 'Arial, sans-serif', fontSize: '12pt' }}
 >
 {/* LEFT SIGNATURE BLOCK (Prepared By) */}
 <div
 onClick={() => {
 if (role === 'ADMIN' || role === 'SUPER_ADMIN' || role === 'OWNER') {
 setSignatureInitialTab('PREPARED_BY');
 setShowSignatureModal(true);
 }
 }}
 className={`text-left justify-self-start font-bold min-w-[210px] ${(role === 'ADMIN' || role === 'SUPER_ADMIN' || role === 'OWNER') ? 'cursor-pointer hover:opacity-80 transition-opacity' : ''}`}
 title={(role === 'ADMIN' || role === 'SUPER_ADMIN' || role === 'OWNER') ? 'Click to edit Prepared By signature' : undefined}
 >
 {preparedBy.signDigitally && (
 <div className="mb-1 text-left italic text-black select-none" style={{ fontFamily: 'Arial, sans-serif', fontSize: '12pt' }}>
 <span className="font-bold underline">
 {preparedBy.digitalSignatureText || preparedBy.name}
 </span>
 <span className="block not-italic text-slate-600" style={{ fontSize: '12pt' }}>
 [Digitally Signed • BAF Verified]
 </span>
 </div>
 )}
 <div className="pt-1.5" style={{ fontSize: '12pt' }}>
 <div className="uppercase font-bold">{preparedBy.name}</div>
 <div className="font-normal">{preparedBy.rank}</div>
 <div className="font-normal">{preparedBy.designation}</div>
 <div className="uppercase font-bold">{activeOfficeName}</div>
 </div>
 </div>

 {/* MIDDLE SIGNATURE BLOCK (Checked By) */}
 <div
 onClick={() => {
 if (role === 'ADMIN' || role === 'SUPER_ADMIN' || role === 'OWNER') {
 setSignatureInitialTab('CHECKED_BY');
 setShowSignatureModal(true);
 }
 }}
 className={`text-left justify-self-center w-fit font-bold ${(role === 'ADMIN' || role === 'SUPER_ADMIN' || role === 'OWNER') ? 'cursor-pointer hover:opacity-80 transition-opacity' : ''}`}
 title={(role === 'ADMIN' || role === 'SUPER_ADMIN' || role === 'OWNER') ? 'Click to edit Checked By signature' : undefined}
 >
 {checkedBy.signDigitally && (
 <div className="mb-1 text-left italic text-black select-none" style={{ fontFamily: 'Arial, sans-serif', fontSize: '12pt' }}>
 <span className="font-bold underline">
 {checkedBy.digitalSignatureText || checkedBy.name}
 </span>
 <span className="block not-italic text-slate-600" style={{ fontSize: '12pt' }}>
 [Digitally Signed • BAF Verified]
 </span>
 </div>
 )}
 <div className="pt-1.5" style={{ fontSize: '12pt' }}>
 <div className="uppercase font-bold">{checkedBy.name}</div>
 <div className="font-normal">{checkedBy.rank}</div>
 <div className="font-normal">{checkedBy.designation}</div>
 <div className="uppercase font-bold">{activeOfficeName}</div>
 </div>
 </div>

 {/* RIGHT SIGNATURE BLOCK (Authorized By) */}
 <div
 onClick={() => {
 if (role === 'ADMIN' || role === 'SUPER_ADMIN' || role === 'OWNER') {
 setSignatureInitialTab('AUTHORIZED_BY');
 setShowSignatureModal(true);
 }
 }}
 className={`text-left justify-self-end font-bold min-w-[210px] ${(role === 'ADMIN' || role === 'SUPER_ADMIN' || role === 'OWNER') ? 'cursor-pointer hover:opacity-80 transition-opacity' : ''}`}
 title={(role === 'ADMIN' || role === 'SUPER_ADMIN' || role === 'OWNER') ? 'Click to edit Authorized By signature' : undefined}
 >
 {authorizedBy.signDigitally && (
 <div className="mb-1 text-left italic text-black select-none" style={{ fontFamily: 'Arial, sans-serif', fontSize: '12pt' }}>
 <span className="font-bold underline">
 {authorizedBy.digitalSignatureText || authorizedBy.name}
 </span>
 <span className="block not-italic text-slate-600" style={{ fontSize: '12pt' }}>
 [Digitally Signed • BAF Verified]
 </span>
 </div>
 )}
 <div className="pt-1.5" style={{ fontSize: '12pt' }}>
 <div className="uppercase font-bold">{authorizedBy.name}</div>
 <div className="font-normal">{authorizedBy.rank}</div>
 <div className="font-normal">{authorizedBy.designation}</div>
 <div className="uppercase font-bold">{activeOfficeName}</div>
                  </div>
                </div>
              </div>
              </>
              )}
              
 </div>
 )}
 </div>
 </PaginatedPaperPreview>
 </div>

 {/* Row Edit Popover */}
 {activeEditCell && (
 <DutyCellPopover
 airmanName={`${formatAirmanName(activeEditCell.airman.rank)} ${activeEditCell.airman.name}`}
 airmanFlight={activeEditCell.airman.flightName}
 date={activeEditCell.date}
 currentCode={activeEditCell.dutyCode}
 currentIdaShift={activeEditCell.idaShift}
 currentProxyForFlight={activeEditCell.proxyForFlight}
 currentNotes={activeEditCell.notes}
 onSelectDuty={handleSaveSingleRowDuty}
 onDeleteDuty={handleDeleteRowDuty}
 onClose={() => setActiveEditCell(null)}
 />
 )}

 {/* Add Disposal Modal */}
 {showAddDisposalModal && (
 <div className="fixed inset-0 z-50 flex items-start justify-center p-4 sm:pt-8 overflow-y-auto bg-slate-950/70 backdrop-blur-xs animate-fadeIn">
 <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 dark:border-white print:border-black shadow-2xl max-w-xl w-full p-6 space-y-5 relative overflow-hidden">
 {/* Modal Header */}
 <div className="flex items-start justify-between border-b border-slate-200 dark:border-slate-800 dark:border-white print:border-black pb-4">
 <div className="flex items-center space-x-3">
 <div className="p-2.5 rounded-xl bg-purple-100 dark:bg-purple-950 text-purple-600 dark:text-purple-400 border border-purple-200 dark:border-purple-800">
 <UserPlus className="w-6 h-6" />
 </div>
 <div>
 <h2 className="text-lg font-bold text-slate-900 dark:text-white print:text-black ">
 Add Personnel Disposal
 </h2>
 <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
 Assign non-routine disposals (ESSN, CMH, Sick Report, Drill Cat C, Leave, Bake & Bite, etc.).
 </p>
 </div>
 </div>

 <button
 onClick={() => setShowAddDisposalModal(false)}
 className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:bg-slate-800 print:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
 >
 <X className="w-5 h-5" />
 </button>
 </div>

 {/* Success Message */}
 {disposalSuccessMsg && (
 <div className="p-3 bg-emerald-100 dark:bg-emerald-950/90 text-emerald-900 dark:text-emerald-200 rounded-xl border border-emerald-300 dark:border-emerald-800 text-xs font-bold animate-fadeIn">
 {disposalSuccessMsg}
 </div>
 )}

 {/* Form */}
 <form onSubmit={handleAddDisposalSubmit} className="space-y-4">
 
 {/* 1. Date Selection */}
 <div className="space-y-2 bg-slate-50 dark:bg-slate-800/50 p-3 rounded-xl border border-slate-200 dark:border-slate-800 dark:border-white print:border-black">
 <label className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                      1. Select Date
                    </label>
                    <div className="w-56">
                      <DateNavigator
 value={disposalFromDate}
 onChange={(e) => {
 setDisposalFromDate(e.target.value);
 setDisposalToDate(e.target.value);
 }}
 className="w-full px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white print:text-black outline-none focus:border-emerald-500 shadow-xs"
 required
 />
 </div>
 </div>


 {/* 2. Select Disposal Category */}
 <div className="space-y-2 relative">
 <div className="flex justify-between items-center">
 <label className="text-xs font-bold text-slate-800 dark:text-slate-200">
 2. Select Disposal Category
 </label>
 
 <button
 type="button"
 onClick={() => setIsEditingDisposals(!isEditingDisposals)}
 className={`p-1 rounded-md transition-colors cursor-pointer ${isEditingDisposals ? 'bg-amber-100 text-amber-600 dark:bg-amber-900/40 dark:text-amber-400' : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-300'}`}
 title="Manage Saved Categories"
 >
 <Settings className="w-4 h-4" />
 </button>
 
 </div>
 <div className="flex flex-wrap gap-2">
 {savedDisposals.map((cat) => {
 const isSelected = !isEditingDisposals && disposalCategory === cat.code && (cat.code !== 'OTHERS' || disposalCustomTitle === cat.customTitle);
 return (
 <div key={cat.label} className="relative group">
 <button
 type="button"
 onClick={() => {
 if (isEditingDisposals) return;
 setDisposalCategory(cat.code);
 if (cat.customTitle) setDisposalCustomTitle(cat.customTitle);
 }}
 className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-all truncate ${isEditingDisposals ? 'pr-6 opacity-80 cursor-default bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 ' : 'cursor-pointer'} ${
 isSelected
 ? 'ring-2 ring-emerald-500 border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-100 shadow-xs'
 : (!isEditingDisposals ? 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600' : '')
 }`}
 >
 {cat.label}
 </button>
 {isEditingDisposals && (
 <button
 type="button"
 onClick={() => handleRemoveDisposalOption(cat.label)}
 className="absolute right-1 top-1/2 -translate-y-1/2 p-0.5 rounded-full bg-red-100 text-red-600 hover:bg-red-200 dark:bg-red-900/50 dark:text-red-400 dark:hover:bg-red-900 transition-colors cursor-pointer"
 >
 <X className="w-3 h-3" />
 </button>
 )}
 </div>
 );
 })}
 {!isEditingDisposals && (
 <DisposalCategoryDropdown
 options={[...ALL_DISPOSAL_OPTIONS, ...historicalCustomCats]}
 savedDisposals={savedDisposals}
 onSelectOption={handleAddDisposalOption}
 buttonLabel="Add Category"
 />
 )}
 </div>

 {/* Leave Type Selector if LEAVE selected */}
 {disposalCategory === 'LEAVE' && !isEditingDisposals && (
 <div className="p-3 bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 rounded-xl space-y-1.5 animate-fadeIn">
 <label className="text-xs font-bold text-sky-900 dark:text-sky-200 block">
 Select Leave Type
 </label>
 <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
 {(['Casual Leave', 'Annual Leave', 'Recreation Leave', 'Sick Leave'] as const).map((lt) => (
 <button
 key={lt}
 type="button"
 onClick={() => setDisposalLeaveType(lt)}
 className={`px-2 py-1.5 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
 disposalLeaveType === lt
 ? 'bg-sky-600 text-white border-sky-600 shadow-xs'
 : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-sky-200 dark:border-slate-700 hover:border-sky-400'
 }`}
 >
 {lt}
 </button>
 ))}
 </div>
 </div>
 )}

 {/* Custom Title Input if OTHERS selected */}
 {disposalCategory === 'OTHERS' && (!ALL_DISPOSAL_OPTIONS.find(o => o.label === disposalCustomTitle) || disposalCustomTitle === '') && !isEditingDisposals && (
 <div className="p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl space-y-1 animate-fadeIn">
 <label className="text-xs font-bold text-amber-900 dark:text-amber-200">
 Specify Custom Disposal Name
 </label>
 <input
 type="text"
 placeholder="e.g. Special Escort, VVIP Detail..."
 value={disposalCustomTitle}
 onChange={(e) => setDisposalCustomTitle(e.target.value)}
 className="w-full px-3 py-1.5 text-xs rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white print:text-black outline-none focus:border-amber-500 shadow-xs"
 required
 />
 </div>
 )}
 </div>

 {/* 3. Flight / Trade Filter & Airman Selection */}
 <div className="space-y-2">
 <div className="flex items-center justify-between">
 <label className="text-xs font-bold text-slate-800 dark:text-slate-200">
 {officeHasFlights ? '3. Select Flight & Personnel' : '3. Select Trade & Personnel'}
 </label>
 </div>
 <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
 {unitGroupOptions.map((fl) => {
 const isSuperAdmin = (role === 'SUPER_ADMIN' || role === 'OWNER');
 const isPastDate = disposalFromDate < todayStr;
 const isDisabledFlt = (role === 'ADMIN' && userFlight && officeHasFlights && fl !== userFlight) || (isPastDate && !isSuperAdmin);
 return (
 <button
 key={fl}
 type="button"
 onClick={() => !isDisabledFlt && setDisposalFlight(fl)}
 disabled={isDisabledFlt}
 className={`py-1 px-2 text-xs font-bold rounded-lg border text-center transition-all ${
 isDisabledFlt ? 'opacity-50 cursor-not-allowed bg-slate-100 text-slate-400 border-slate-200 dark:bg-slate-800 dark:text-slate-600 ' :
 disposalFlight === fl
 ? 'bg-purple-600 text-white border-purple-600 shadow-xs cursor-pointer'
 : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:border-slate-400 cursor-pointer'
 }`}
 >
 {fl}
 </button>
 );
 })}
 </div>

 {/* Multi-Select Airmen List */}
 {(() => {
 const flightAirmen = airmen.filter((a) => {
 if (a.active === false) return false;
 if (a.dateJoined && a.dateJoined > disposalFromDate) return false;
 if (a.dateLeft && a.dateLeft < disposalFromDate) return false;
 return officeHasFlights ? a.flightName === disposalFlight : (a.trade === disposalFlight || a.flightName === disposalFlight);
 });

 const getAirmanStatusLabel = (airmanId: string) => {
 const st = disposalPersonnelStatusMap[airmanId];
 if (!st) return { isOnParade: true, label: 'On Parade', dutyCode: 'ON_PARADE', notes: '', dutyName: 'On Parade' };

 const { statusCategory, dutyCode, notes, dutyName } = st;
 const codeUpper = (dutyCode || '').toUpperCase();
 const notesLower = (notes || '').toLowerCase();

 if (codeUpper === 'ON_PARADE' || statusCategory === 'PARADE') {
 return { isOnParade: true, label: 'On Parade', dutyCode: 'ON_PARADE', notes, dutyName: 'On Parade' };
 }
 if (codeUpper === 'LEAVE' || statusCategory === 'LEAVE') {
 return { isOnParade: false, label: 'Leave', dutyCode: 'LEAVE', notes, dutyName: 'Leave' };
 }
 if (['TDY', 'ATT', 'DETT', 'ATTACHMENT', 'DETACHMENT'].includes(codeUpper) || statusCategory === 'TDY') {
 return { isOnParade: false, label: 'TDY', dutyCode: 'TDY', notes, dutyName: 'TDY' };
 }
 if (['BAKE_BITE', 'BAKE_N_BITE'].includes(codeUpper) || statusCategory === 'BAKE_N_BITE') {
 return { isOnParade: false, label: 'Bake & Bite', dutyCode: 'BAKE_N_BITE', notes, dutyName: 'Bake & Bite' };
 }
 if (codeUpper === 'ESSN' || notesLower.includes('essn')) {
 return { isOnParade: false, label: 'ESSN', dutyCode: 'ESSN', notes, dutyName: 'ESSN' };
 }
 if (['CMH', 'BNS', 'BSH', 'HOSPITAL'].includes(codeUpper) || notesLower.includes('cmh') || notesLower.includes('bns') || notesLower.includes('bsh')) {
 return { isOnParade: false, label: 'CMH / Hospital', dutyCode: 'CMH', notes, dutyName: 'CMH / Hospital' };
 }
 if (['SICK_REPORT', 'SICK', 'EX_PPGF', 'ED'].includes(codeUpper) || notesLower.includes('sick')) {
 return { isOnParade: false, label: 'Sick Report', dutyCode: 'SICK_REPORT', notes, dutyName: 'Sick Report' };
 }
 if (['CAT_C', 'DRILL'].includes(codeUpper)) {
 return { isOnParade: false, label: "Drill Cat-C", dutyCode: 'CAT_C', notes, dutyName: "Drill Cat-C" };
 }
 if (codeUpper === 'RECEPTION' || notesLower.includes('reception')) {
 return { isOnParade: false, label: 'Reception / KO', dutyCode: 'RECEPTION', notes, dutyName: 'Reception / KO' };
 }
 if (['ADMIN_ORDER', 'BOI'].includes(codeUpper) || notesLower.includes('admin order')) {
 return { isOnParade: false, label: 'Admin Order', dutyCode: 'ADMIN_ORDER', notes, dutyName: 'Admin Order' };
 }
 if (['CLASS_TRG', 'CLASS', 'TRG'].includes(codeUpper)) {
 return { isOnParade: false, label: 'Class / Trg', dutyCode: 'CLASS_TRG', notes, dutyName: 'Class / Trg' };
 }
 if (['AIRPORT', 'AIR_FD', 'AIRFIELD', 'ATT'].includes(codeUpper)) {
 return { isOnParade: false, label: 'Airfield', dutyCode: 'ATT', notes, dutyName: 'Airfield' };
 }
 if (['GAMES', 'GH', 'GAME_HONOR'].includes(codeUpper)) {
 return { isOnParade: false, label: 'G/H & Games', dutyCode: 'GAMES', notes, dutyName: 'G/H & Games' };
 }
 if (['ABSENT', 'AWL'].includes(codeUpper)) {
 return { isOnParade: false, label: 'Absent', dutyCode: 'ABSENT', notes, dutyName: 'Absent' };
 }
 if (statusCategory === 'OFF' || codeUpper === 'DUTY_OFF') {
 return { isOnParade: false, label: dutyName || notes || 'SY Off', dutyCode: 'DUTY_OFF', notes, dutyName: dutyName || 'SY Off' };
 }
 if (statusCategory === 'DUTY' || ['GD', 'BTF', 'NTF', 'HALISHAHAR', 'IDAC', 'IDA'].includes(codeUpper)) {
 return { isOnParade: false, label: notes || dutyCode || 'On Duty', dutyCode: dutyCode || 'DUTY_ON', notes, dutyName: dutyName || 'On Duty' };
 }

 return { isOnParade: false, label: notes || dutyCode || 'Disposal', dutyCode: dutyCode || 'OTHERS', notes, dutyName: dutyName || 'Disposal' };
 };

 const availableOnParade = flightAirmen.filter((a) => getAirmanStatusLabel(a.id).isOnParade);

 const handleSelectAllFlightAvailable = () => {
 const availableIds = availableOnParade.map((a) => a.id);
 setSelectedDisposalAirmenIds((prev) => Array.from(new Set([...prev, ...availableIds])));
 };

 const handleDeselectFlight = () => {
 const flightIds = flightAirmen.map((a) => a.id);
 setSelectedDisposalAirmenIds((prev) => prev.filter((id) => !flightIds.includes(id)));
 };
 
 if (disposalFromDate < todayStr && !isSuperAdmin) {
 return (
 <div className="py-8 text-center text-sm font-bold text-slate-500 bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 ">
 <div className="mb-2">🚫</div>
 Modifications are disabled for past dates.
 </div>
 );
 }

 return (
 <div className="space-y-1.5">
 {/* Selection Toolbar */}
 <div className="flex items-center justify-between px-1 text-xs">
 <span className="text-slate-600 dark:text-slate-400 font-medium">
 Available: <strong className="text-emerald-700 dark:text-emerald-400 font-bold">{availableOnParade.length}</strong> / {flightAirmen.length} in {disposalFlight}
 {selectedDisposalAirmenIds.length > 0 && (
 <span className="ml-2 font-bold text-purple-600 dark:text-purple-400">
 ({selectedDisposalAirmenIds.length} Selected)
 </span>
 )}
 </span>
 <div className="flex items-center space-x-2">
 <button
 type="button"
 onClick={handleSelectAllFlightAvailable}
 disabled={availableOnParade.length === 0}
 className="text-[11px] font-bold text-purple-600 dark:text-purple-400 hover:underline disabled:opacity-40 cursor-pointer"
 >
 Select All Available
 </button>
 <span className="text-slate-300 dark:text-slate-700">|</span>
 <button
 type="button"
 onClick={handleDeselectFlight}
 className="text-[11px] font-semibold text-slate-500 hover:text-slate-700 dark:text-slate-400 cursor-pointer"
 >
 Clear
 </button>
 </div>
 </div>

 {/* Airmen List Scrollbox */}
 <div className="max-h-56 overflow-y-auto space-y-1.5 p-2 rounded-xl bg-slate-50/50 dark:bg-slate-800/30 border border-slate-200 dark:border-slate-700 /50">
 {flightAirmen.length === 0 ? (
 <div className="py-4 text-center text-xs text-slate-400">
 No airmen registered in {disposalFlight} Flight
 </div>
 ) : (
 flightAirmen.map((a, aIdx) => {
 const statusInfo = getAirmanStatusLabel(a.id);
 const { isOnParade, label: statusLabel } = statusInfo;
 const isChecked = selectedDisposalAirmenIds.includes(a.id);

 if (isOnParade) {
 return (
 <div onClick={() => { if (isChecked) { setSelectedDisposalAirmenIds((prev) => prev.filter((id) => id !== a.id)); } else { setSelectedDisposalAirmenIds((prev) => [...prev, a.id]); } }}
 key={`${a.id}-${aIdx}`}
 className={`flex items-center justify-between p-2 rounded-lg border transition-all cursor-pointer select-none text-xs ${
 isChecked
 ? 'bg-purple-50 dark:bg-purple-900/30 border-purple-400 dark:border-purple-700 text-purple-950 dark:text-purple-300 font-bold shadow-xs'
 : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:border-purple-300 dark:hover:border-purple-700 text-slate-800 dark:text-slate-200 font-medium'
 }`}
 >
 <div className="flex items-center space-x-2.5 min-w-0">
 <div className={`w-4 h-4 rounded flex items-center justify-center shrink-0 transition-colors ${isChecked ? 'bg-purple-600 border-purple-600 text-white' : 'bg-slate-100 dark:bg-slate-700 border-slate-300 dark:border-slate-600 border'}`}>
                            {isChecked && <Check className="w-3 h-3" strokeWidth={3} />}
                          </div>
 <span className="truncate">
 <span className="font-bold text-slate-900 dark:text-white print:text-black ">{formatAirmanName(a.rank)}</span> {a.name} <span className="text-[11px] text-slate-400">({a.trade})</span>
 </span>
 </div>
 <span className="px-2 py-0.5 text-[10px] font-extrabold rounded-md bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 shrink-0 ml-2">
 On Parade
 </span>
                      </div>
 );
 }

 // Airman with existing disposal / duty - with Edit / Change button
 return (
 <div
 key={`${a.id}-${aIdx}`}
 className="flex items-center justify-between p-2 rounded-lg border border-slate-200 dark:border-slate-700/80 dark:border-slate-800 dark:border-white print:border-black bg-slate-100 dark:bg-slate-800 print:bg-slate-100/80 dark:bg-slate-800/60 text-xs select-none"
 >
 <div className="flex items-center space-x-2.5 min-w-0">
 <span className="truncate text-slate-700 dark:text-slate-300">
 <span className="font-bold">{formatAirmanName(a.rank)}</span> {a.name} ({a.trade})
 </span>
 </div>
 <div className="flex items-center space-x-1.5 shrink-0 ml-2">
 <span className="px-2 py-0.5 text-[10px] font-bold rounded-md bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300">
 {statusLabel}
 </span>
 <button
 type="button"
 onClick={() => {
 openEditDisposal(a, statusInfo.dutyCode, statusInfo.dutyName, statusInfo.notes);
 }}
 className="px-2 py-0.5 text-[10px] font-bold rounded-md bg-purple-100 text-purple-700 dark:bg-purple-900/60 dark:text-purple-300 hover:bg-purple-200 dark:hover:bg-purple-800 transition-colors cursor-pointer flex items-center space-x-1"
 title="Click to edit, change or remove disposal for this airman"
 >
 <span>✏️ Change</span>
 </button>
 </div>
 </div>
 );
 })
 )}
 </div>
 </div>
 );
 })()}
 </div>

 {/* Submit Buttons */}
 <div className="flex items-center justify-between pt-3 border-t border-slate-200 dark:border-slate-800 dark:border-white print:border-black">
 <span className="text-xs font-bold text-slate-600 dark:text-slate-400">
 {selectedDisposalAirmenIds.length === 0 ? (
 'Select personnel above'
 ) : (
 <span className="text-purple-600 dark:text-purple-400">
 {selectedDisposalAirmenIds.length} personnel selected
 </span>
 )}
 </span>
 <div className="flex items-center space-x-2">
 <button
 type="button"
 onClick={() => setShowAddDisposalModal(false)}
 className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:bg-slate-800 print:bg-slate-100 dark:hover:bg-slate-800 rounded-xl cursor-pointer"
 >
 Cancel
 </button>
              <button
                type="submit"
                disabled={selectedDisposalAirmenIds.length === 0 || disposalLoading || (disposalCategory === 'OTHERS' && !disposalCustomTitle.trim())}
                className="px-5 py-2 text-xs font-black text-white bg-rose-600 hover:bg-rose-500 rounded-xl disabled:opacity-50 transition-all shadow-md shadow-rose-900/20 cursor-pointer"
              >
                {disposalLoading ? 'Applying...' : 'Apply Disposal'}
              </button>

 
 </div>
          </div>
        </form>
 </div>
 </div>
 )}

 {/* Edit / Change Disposal Modal */}
 {editDisposalModal && (
 <div className="fixed inset-0 z-50 flex items-start justify-center p-4 sm:pt-8 overflow-y-auto bg-slate-900/60 backdrop-blur-xs animate-fadeIn print:hidden">
 <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl max-w-lg w-full p-6 border border-slate-200 dark:border-slate-800 dark:border-white print:border-black space-y-4">
 <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 dark:border-white print:border-black pb-3">
 <div>
 <h3 className="text-base font-black text-slate-900 dark:text-white print:text-black flex items-center space-x-2">
 <span>✏️ Edit / Change Disposal</span>
 </h3>
 <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
 {formatAirmanName(editDisposalModal.airman.rank)} {editDisposalModal.airman.name} • BD/{editDisposalModal.airman.bdNo} • {editDisposalModal.airman.trade} ({editDisposalModal.airman.flightName} Flt)
 </p>
 </div>
 <button
 onClick={() => setEditDisposalModal(null)}
 className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:bg-slate-800 print:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
 >
 <X className="w-5 h-5" />
 </button>
 </div>

 <div className="space-y-4 text-xs">
 {/* Current Status Info */}
 <div className="bg-purple-50 dark:bg-purple-950/40 p-3 rounded-xl border border-purple-200 dark:border-purple-800 flex items-center justify-between">
 <div>
 <span className="text-[11px] text-purple-700 dark:text-purple-300 font-semibold block">Current Assignment:</span>
 <span className="font-bold text-slate-900 dark:text-white print:text-black text-xs">
 {editDisposalModal.currentDutyName || editDisposalModal.currentDutyCode}
 {editDisposalModal.notes && <span className="text-slate-500 dark:text-slate-400 ml-1">({editDisposalModal.notes})</span>}
 </span>
 </div>
 <button
 type="button"
 onClick={() => handleSaveEditDisposal('ON_PARADE')}
 disabled={editDisposalLoading}
 className="px-3 py-1.5 text-xs font-bold text-rose-700 dark:text-rose-300 bg-rose-100 dark:bg-rose-950/60 hover:bg-rose-200 dark:hover:bg-rose-900 rounded-lg border border-rose-200 dark:border-rose-800 transition-colors cursor-pointer"
 >
 Clear Disposal (Set On Parade)
 </button>
 </div>

 {/* Date Range for Edit */}
 <div className="grid grid-cols-2 gap-3 bg-slate-50 dark:bg-slate-800/50 p-3 rounded-xl border border-slate-200 dark:border-slate-800 dark:border-white print:border-black">
 <div>
 <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300 block mb-1">
 From Date:
 </label>
 <DateNavigator
 
 value={editDisposalFromDate}
 onChange={(e) => setEditDisposalFromDate(e.target.value)}
 className="w-full px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white print:text-black outline-none focus:border-purple-500 shadow-xs"
 />
 </div>
 <div>
 <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300 block mb-1">
 To Date:
 </label>
 <DateNavigator
 
 value={editDisposalToDate}
 min={editDisposalFromDate}
 onChange={(e) => setEditDisposalToDate(e.target.value)}
 className="w-full px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white print:text-black outline-none focus:border-purple-500 shadow-xs"
 />
 </div>
 </div>

 {/* Change Category Selection */}
              <div className="space-y-2 relative">
                <div className="flex justify-between items-center">
                  <label className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    Change Disposal Category To:
                  </label>
                  <button
                    type="button"
                    onClick={() => setIsEditingDisposals(!isEditingDisposals)}
                    className={`p-1 rounded-md transition-colors cursor-pointer ${isEditingDisposals ? 'bg-amber-100 text-amber-600 dark:bg-amber-900/40 dark:text-amber-400' : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-300'}`}
                    title="Manage Saved Categories"
                  >
                    <Settings className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {savedDisposals.map((cat) => {
                    const isSelected = !isEditingDisposals && editDisposalCategory === cat.code && (cat.code !== 'OTHERS' || editDisposalCustomTitle === cat.customTitle);
                    return (
                      <div key={cat.label} className="relative group">
                        <button
                          type="button"
                          onClick={() => {
                            if (isEditingDisposals) return;
                            setEditDisposalCategory(cat.code);
                            if (cat.customTitle) setEditDisposalCustomTitle(cat.customTitle);
                            else if (cat.code === 'OTHERS') setEditDisposalCustomTitle('');
                          }}
                          className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-all truncate ${isEditingDisposals ? 'pr-6 opacity-80 cursor-default bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700' : 'cursor-pointer'} ${
                            isSelected
                              ? 'ring-2 ring-emerald-500 border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-100 shadow-xs'
                              : (!isEditingDisposals ? 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600' : '')
                          }`}
                        >
                          {cat.label}
                        </button>
                        {isEditingDisposals && (
                          <button
                            type="button"
                            onClick={() => handleRemoveDisposalOption(cat.label)}
                            className="absolute right-1 top-1/2 -translate-y-1/2 p-0.5 rounded-full bg-red-100 text-red-600 hover:bg-red-200 dark:bg-red-900/50 dark:text-red-400 dark:hover:bg-red-900 transition-colors cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                  {!isEditingDisposals && (
                    <DisposalCategoryDropdown
                      options={[...ALL_DISPOSAL_OPTIONS, ...historicalCustomCats]}
                      savedDisposals={savedDisposals}
                      dropUp={true}
                      onSelectOption={(opt) => {
                        handleAddDisposalOption(opt);
                        setEditDisposalCategory(opt.code);
                        if (opt.customTitle) {
                          setEditDisposalCustomTitle(opt.customTitle);
                          saveCustomDisposal(opt.customTitle);
                        } else if (opt.code === 'OTHERS') {
                          setEditDisposalCustomTitle('');
                        }
                      }}
                      buttonLabel="Add Category"
                    />
                  )}
                </div>

                {/* Leave Type Selector if LEAVE selected */}
                {editDisposalCategory === 'LEAVE' && !isEditingDisposals && (
                  <div className="p-3 bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 rounded-xl space-y-1.5 animate-fadeIn mt-2">
                    <label className="text-xs font-bold text-sky-900 dark:text-sky-200 block">
                      Select Leave Type
                    </label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      {(['Casual Leave', 'Annual Leave', 'Recreation Leave', 'Sick Leave'] as const).map((lt) => (
                        <button
                          key={lt}
                          type="button"
                          onClick={() => setEditDisposalLeaveType(lt)}
                          className={`px-2 py-1.5 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                            editDisposalLeaveType === lt
                              ? 'bg-sky-600 text-white border-sky-600 shadow-xs'
                              : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-sky-200 dark:border-slate-700 hover:border-sky-400'
                          }`}
                        >
                          {lt}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Custom Title Input if OTHERS selected */}
                {editDisposalCategory === 'OTHERS' && (!ALL_DISPOSAL_OPTIONS.find(o => o.label === editDisposalCustomTitle) || editDisposalCustomTitle === '') && !isEditingDisposals && (
                  <div className="p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl space-y-1 animate-fadeIn mt-2">
                    <label className="text-xs font-bold text-amber-900 dark:text-amber-200">
                      Specify Custom Disposal Name
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Special Escort, VVIP Detail..."
                      value={editDisposalCustomTitle}
                      onChange={(e) => setEditDisposalCustomTitle(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white print:text-black outline-none focus:border-amber-500 shadow-xs"
                      required
                    />
                  </div>
                )}
              </div>
            </div>
            {/* Modal Action Buttons */}
 <div className="flex items-center justify-end space-x-2 pt-3 border-t border-slate-200 dark:border-slate-800 dark:border-white print:border-black">
 <button
 type="button"
 onClick={() => setEditDisposalModal(null)}
 className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:bg-slate-800 print:bg-slate-100 dark:hover:bg-slate-800 rounded-xl cursor-pointer"
 >
 Cancel
 </button>
              <button
                type="button"
                onClick={() => handleSaveEditDisposal()}
                disabled={editDisposalLoading || !editDisposalCategory || (editDisposalCategory === 'OTHERS' && !editDisposalCustomTitle.trim())}
                className="px-5 py-2 text-xs font-black text-white bg-emerald-600 hover:bg-emerald-500 rounded-xl disabled:opacity-50 transition-all shadow-md shadow-emerald-900/20 cursor-pointer"
              >
                {editDisposalLoading ? 'Applying...' : 'Apply Changes'}
              </button>
 
 </div>
 </div>
 </div>
 )}

 {/* Flight Duty Ratio Configurator Modal */}
 {showRatioModal && (
 <FlightDutyRatioModal
 airmen={airmen}
 initialFromDate={fromDate} initialToDate={toDate}
 onClose={() => setShowRatioModal(false)}
 onRatiosUpdated={() => setRatioRefreshTrigger((prev) => prev + 1)}
 />
 )}

 {/* Signature Configuration Modal (Prepared By / Checked By / Authorized By) */}
 <SignatureConfigModal
 isOpen={showSignatureModal}
 onClose={() => setShowSignatureModal(false)}
 initialTab={signatureInitialTab}
 onSignaturesUpdated={(prep, auth, chk) => {
 setPreparedBy(prep);
 setAuthorizedBy(auth);
 if (chk) setCheckedBy(chk);
 }}
 />
 </div>
 );
};

import { DateNavigator } from './DateNavigator';
import { CustomSelect } from './CustomPickers';
import { PrintConfidentialShell } from './PrintConfidentialShell';
import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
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
import { exportHtmlToWord } from '../utils/htmlExport';
import { formatDutyOnShortName, formatDutyOffShortName } from '../utils/dutyFormatter';
import { getActiveOfficeIdentity, doesOfficeHaveFlights, isDefault155UasuOffice } from '../firebase';
import { getBiodataTrades } from '../utils/tradeList';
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
 EyeOff,
 Filter,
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
 PenTool,
 CheckSquare,
Settings,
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
import { DisposalCategoryDropdown } from './DisposalCategoryDropdown';
import { saveCustomDisposal, getSavedCustomDisposals } from '../utils/customDisposalStore';
import { formatRank, formatAirmanName } from '../utils/rankFormatter';
import { getWeekdayShort } from '../utils/holidayUtils';

interface PrintableParadeStateModalProps {
 isOpen?: boolean;
 date?: Date;
 onClose?: () => void;
 documentType?: 'Parade' | 'PT' | 'PARADE' | 'OTHERS';
 customDocumentHeader?: string;
 initialFlight?: FlightName | 'Overall';
 flight?: FlightName | 'Overall';
 shift?: string;
 airmen?: Airman[];
 role?: UserRole;
 userFlight?: string;
 selectedDate?: string;
 setSelectedDate?: (date: string) => void;
 initialDocumentType?: 'PARADE' | 'PT';
 onOpenPrintModal?: () => void;
 onViewAirmanProfile?: (airman: Airman) => void;
  onDownloadDocx?: () => void;
  initialFromDate?: string;
  initialToDate?: string;
  initialHideEmptyColumns?: boolean;
  onOpenImportModal?: () => void;
}

export const PrintableParadeStateModal: React.FC<PrintableParadeStateModalProps> = ({
 isOpen,
 date,
 onClose = () => {},
 documentType = 'Parade',
 initialFlight,
 flight,
 shift,
 airmen = [],
 role = 'ADMIN',
 userFlight,
 selectedDate = new Date().toISOString().split('T')[0],
 setSelectedDate = (date: string) => {},
 initialDocumentType = 'PARADE',
 initialFromDate,
 initialToDate,
 onOpenPrintModal = () => {},
 onViewAirmanProfile,
  onDownloadDocx,
 initialHideEmptyColumns = true,
  onOpenImportModal = () => {},
  customDocumentHeader,
}) => {
 const currentFlight = flight || initialFlight || 'Overall';
 const onEditCell = undefined;
 const isPtDocument = initialDocumentType === 'PT' || documentType === 'PT';
 const isOthersDocument = initialDocumentType === ('OTHERS' as any) || documentType === 'OTHERS';
 const [fromDate, setFromDate] = useState<string>(initialFromDate || selectedDate || (date ? date.toISOString().split('T')[0] : new Date().toISOString().split('T')[0]));
 const [toDate, setToDate] = useState<string>(initialToDate || selectedDate || (date ? date.toISOString().split('T')[0] : new Date().toISOString().split('T')[0]));
 const [selectedFlight, setSelectedFlight] = useState<FlightName | 'Overall'>(flight || initialFlight || 'Overall');
 const hideEmptyColumns = true;

 

 const [singleParadeData, setSingleParadeData] = useState<ParadeStateResponse | null>(null);
 const [multiDayStates, setMultiDayStates] = useState<Record<string, ParadeStateResponse>>({});
 const [loading, setLoading] = useState<boolean>(false);

 // Internal Print Modal state
 const [isInternalPrintOpen, setIsInternalPrintOpen] = useState<boolean>(false);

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
 const todayStr = new Date().toISOString().split('T')[0];
 const [showAddDisposalModal, setShowAddDisposalModal] = useState<boolean>(false);
 const [disposalDateMode, setDisposalDateMode] = useState<'SINGLE' | 'MULTI'>('SINGLE');
 const [disposalFlight, setDisposalFlight] = useState<FlightName>(
   role === 'ADMIN' && userFlight ? (userFlight as FlightName) : (unitGroupOptions[0] || 'Avionics')
 );
 const [disposalCategory, setDisposalCategory] = useState<string>('');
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

 const ALL_DISPOSAL_OPTIONS = [{"code":"TDY","label":"TDY"},{"code":"DETT","label":"Detachment"},{"code":"LEAVE","label":"Leave"},{"code":"ESSN","label":"Essn"},{"code":"CMH","label":"CMH"},{"code":"BNS","label":"BNS"},{"code":"BSH","label":"BSH"},{"code":"OTHERS","customTitle":"Quarantine","label":"Quarantine"},{"code":"SICK_REPORT","label":"Sick Report"},{"code":"ED","label":"ED"},{"code":"EX_PPGF","label":"Ex PPGF"},{"code":"CANTEEN","label":"Canteen"},{"code":"DUTY_OFF","label":"Security Duty Off"},{"code":"BAKE_N_BITE","label":"Bake & Bite"},...(isDefault155UasuOffice() ? [{"code":"RECEPTION","label":"K/O & Reception"}] : []),{"code":"ADMIN_ORDER","label":"Admin Order"},{"code":"CLASS_TRG","label":"Class"},{"code":"OTHERS","customTitle":"Exam","label":"Exam"},{"code":"AIRPORT","label":"Airfield Duty"},{"code":"GAMES","label":"Games"},{"code":"GH","label":"Guard of Honor"},{"code":"AWL","label":"AWOL"},{"code":"ABSENT","label":"Detention"},{"code":"OTHERS","label":"✨ Custom..."}];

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
 if (removed && removed.code === 'OTHERS' && removed.customTitle && !historicalCustomCats.some(h => h.customTitle === removed.customTitle)) {
 const newHistory = [...historicalCustomCats, removed];
 setHistoricalCustomCats(newHistory);
 const lsKey = 'parade_historical_custom';
 localStorage.setItem(lsKey, JSON.stringify(newHistory));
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
 const [editDisposalCustomTitle, setEditDisposalCustomTitle] = useState<string>('');
 const [editDisposalFromDate, setEditDisposalFromDate] = useState<string>(selectedDate);
 const [editDisposalToDate, setEditDisposalToDate] = useState<string>(selectedDate);
 const [editDisposalLoading, setEditDisposalLoading] = useState<boolean>(false);

 // Flight Duty Ratio / Quota States
 const [showRatioModal, setShowRatioModal] = useState<boolean>(false);
 const [ratioRefreshTrigger, setRatioRefreshTrigger] = useState<number>(0);
 const [filterByRatio, setFilterByRatio] = useState<boolean>(true);
 const [activePreset, setActivePreset] = useState<'today' | '7days' | '15days' | 'month' | 'custom'>('today');
 const [dateMode, setDateMode] = useState<'single' | 'multi'>(
   initialFromDate && initialToDate && initialFromDate !== initialToDate ? 'multi' : 'single'
 );
 const [copiedText, setCopiedText] = useState<boolean>(false);

 // Keep fromDate/toDate in sync when parent selectedDate updates
 
  const getPdfTitle = () => {
    const formattedDate = formatDateShort(fromDate).replace(/ \d{2}$/, '');
    const toFormattedDate = formatDateShort(toDate).replace(/ \d{2}$/, '');
    const activeOfficeName = getActiveOfficeIdentity().officeName || '155 UASU BAF';
    const flightText = selectedFlight === 'Overall' ? activeOfficeName : `${selectedFlight} Flt`;
    const docName = customDocumentHeader
      ? customDocumentHeader.replace(/ STATE$/i, ' State')
      : isOthersDocument
      ? 'Others State'
      : isPtDocument
      ? 'PT State'
      : 'Parade State';
    if (fromDate === toDate) {
       return `${docName} - ${flightText} (${formattedDate})`;
    } else {
       return `${docName} - ${flightText} (${formattedDate}-${toFormattedDate})`;
    }
  };

  useEffect(() => {
    const originalTitle = document.title;
    document.title = getPdfTitle();

    const handleBeforePrint = () => {
      document.title = getPdfTitle();
    };

    window.addEventListener('beforeprint', handleBeforePrint);

    return () => {
      document.title = originalTitle;
      window.removeEventListener('beforeprint', handleBeforePrint);
    };
  }, [fromDate, toDate, isPtDocument, selectedFlight]);

  useEffect(() => {
 if (!initialFromDate) setFromDate(selectedDate);
 if (!initialToDate) setToDate(selectedDate);
 setDisposalFromDate(initialFromDate || selectedDate);
 setDisposalToDate(initialToDate || selectedDate);
 }, [selectedDate, initialFromDate, initialToDate]);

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

 // Single Day Fetch
 const fetchSingle = async (showLoader = false) => {
 if (showLoader) setLoading(true);
 try {
 const stateType = isPtDocument ? 'PT' : isOthersDocument ? 'OTHERS' : 'PARADE';
 const res = await fetch(`/api/parade-state?date=${fromDate}&shift=Morning&flight=Overall&stateType=${stateType}`);
 if (res.ok) {
 const d = await res.json();
 setSingleParadeData(d);
 }
 } catch (err) {
 console.error('Failed to fetch single parade state:', err);
 } finally {
 setLoading(false);
 }
 };

 // Multi Day Fetch
 const fetchMulti = async (showLoader = false) => {
 if (showLoader) setLoading(true);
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
 } catch (err) {
 console.error('Failed to fetch multi-day parade state:', err);
 } finally {
 setLoading(false);
 }
 };

 useEffect(() => {
 if (isMultiDay) {
 fetchMulti(true);
 } else {
 fetchSingle(true);
 }
 const handleGlobalUpdate = () => {
 if (isMultiDay) fetchMulti(false);
 else fetchSingle(false);
 };
 window.addEventListener('baf_state_updated', handleGlobalUpdate);
 return () => {
 window.removeEventListener('baf_state_updated', handleGlobalUpdate);
 };
 }, [fromDate, toDate, isPtDocument]);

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
 const effectiveNotes = isCustom ? (disposalCustomTitle.trim() || 'Custom Disposal') : undefined;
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
 const effectiveNotes = isCustom ? (editDisposalCustomTitle.trim() || 'Custom Disposal') : undefined;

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

 const handleExportOrPrint = () => {
 if (onOpenPrintModal) {
 onOpenPrintModal();
 } else {
 setIsInternalPrintOpen(true);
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
 const targetAirmen =
   selectedFlight === 'Overall'
     ? airmen
     : airmen.filter((a) =>
         officeHasFlights ? a.flightName === selectedFlight : a.trade === selectedFlight || a.flightName === selectedFlight
       );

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
 notesLower.includes('night') || notesLower.includes('nt') || notesLower.includes('shift c') || notesLower.includes('"c"')
 );
 const isPtIdacA = isPtDocument && isIdac && !isIdacNt && (
 shiftLower === 'morning' || shiftLower === 'a' || !idaShift ||
 notesLower.includes('morning') || notesLower.includes('idac a')
 );

 if (codeUpper === 'LEAVE' || statusCategory === 'LEAVE') {
 leaveList.push({ airman, note: '' });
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
 const renderAirmanColumnList = (list: { airman: Airman, notes?: string, previousDutyCode?: string, previousDutyName?: string, dutyName?: string }[], showNotes: boolean = false) => {
    if (!list || list.length === 0) {
      return <div className="text-center text-slate-400 font-normal py-1 print:py-0">-</div>;
    }
    if (list.length === 1) {
      const item = list[0];
      const shortOffNote = showNotes
        ? formatDutyOffShortName(item.previousDutyCode, item.previousDutyName, item.dutyName || item.notes)
        : '';
      return (
        <div className="text-[11px] print:text-[inherit] leading-snug print:leading-[1.15] font-normal text-center whitespace-nowrap print:whitespace-normal print:break-words">
          {formatRank(item.airman.rank)} {formatAirmanName(item.airman.name)}
          {shortOffNote ? ' - ' + shortOffNote : ''}
        </div>
      );
    }
    return (
      <ol className="space-y-0.5 text-[11px] print:text-[inherit] leading-snug print:leading-[1.15] font-normal text-left">
        {list.map((item, idx) => {
          const shortOffNote = showNotes
            ? formatDutyOffShortName(item.previousDutyCode, item.previousDutyName, item.dutyName || item.notes)
            : '';
          return (
            <li key={idx} className="whitespace-nowrap print:whitespace-normal print:break-words">
              {idx + 1}. {formatRank(item.airman.rank)} {formatAirmanName(item.airman.name)}
              {shortOffNote ? ' - ' + shortOffNote : ''}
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
 ? 'cursor-pointer hover:text-purple-700 dark:hover:text-purple-300 hover:bg-purple-50/80 dark:hover:bg-purple-950/40 px-1 rounded transition-colors'
 : ''
 }`}
 title={(role === 'ADMIN' || role === 'SUPER_ADMIN' || role === 'OWNER') ? 'Click to edit, change or remove disposal' : undefined}
 >
 <span className="whitespace-nowrap">
 {i + 1}. {formatRank(item.airman.rank)} {formatAirmanName(item.airman.name)}
 {(isDutyOn || isDutyOff) && noteText ? (
 <span className="text-slate-800 dark:text-slate-200 font-medium"> - {noteText}</span>
 ) : noteText && noteText !== dutyName && noteText !== dutyCode ? (
 <span className="text-[9px] text-slate-400 ml-1">({noteText})</span>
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

 const buildCopyTextForDay = (dStr: string, dayData: ParadeStateResponse | null): string => {
   const activeOfficeName = getActiveOfficeIdentity().officeName || '155 UASU BAF';
   const flightLine = selectedFlight === 'Overall' ? activeOfficeName : `${selectedFlight} Flt`;
   const stateLabel = isPtDocument ? '*PT State*' : isOthersDocument ? `*${customDocumentHeader || 'Others State'}*` : '*Parade State*';
   const onLabel = isPtDocument ? '*On PT*' : '*On Parade*';

   const dateActiveAirmen = airmen.filter((a) => {
     if (a.active === false) return false;
     if (a.dateJoined && a.dateJoined > dStr) return false;
     if (a.dateLeft && a.dateLeft < dStr) return false;
     return selectedFlight === 'Overall' ? true : a.flightName === selectedFlight;
   });

   const raw = dayData?.personnelStatusList || [];
   const pList = selectedFlight === 'Overall' ? raw : raw.filter((item) => item.airman.flightName === selectedFlight);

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
         disposalLines.push(`${formatNameOnly(airman)}- Leave`);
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

 if (isOpen === false) return null;
  return createPortal(
    <div className="fixed inset-0 z-[100] flex flex-col bg-slate-900/90 backdrop-blur-sm overflow-hidden print:bg-white print:static print:w-full print:h-auto print:z-[9999] print:overflow-visible print:block">
      {/* MODAL HEADER - HIDDEN ON PRINT */}
      <div className="flex-none bg-slate-900 border-b border-slate-700 px-4 py-3 flex flex-col xl:flex-row items-start xl:items-center justify-between shadow-2xl print:hidden z-10 gap-3 sticky top-0">
        <div className="flex items-center space-x-4">
          <button
            onClick={onClose}
            className="p-2 bg-slate-800 hover:bg-rose-600 text-slate-300 hover:text-white rounded-xl transition-all cursor-pointer"
            title="Close Preview"
          >
            <X className="w-5 h-5" />
          </button>
          <div>
            <h2 className="text-base sm:text-lg font-black text-white">Print Preview: {getActiveOfficeIdentity().officeName}</h2>
            <p className="text-xs font-medium text-slate-400">Review document before printing</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Date Presets: Today, 7 Days, 15 Days */}
          {!isOthersDocument && (
            <div className="flex items-center bg-slate-800 p-1 rounded-xl border border-slate-700 text-xs">
              <button
                type="button"
                onClick={() => handleSetPreset('today')}
                className={`px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer ${
                  activePreset === 'today' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-300 hover:text-white'
                }`}
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => handleSetPreset('7days')}
                className={`px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer ${
                  activePreset === '7days' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-300 hover:text-white'
                }`}
              >
                7 Days
              </button>
              <button
                type="button"
                onClick={() => handleSetPreset('15days')}
                className={`px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer ${
                  activePreset === '15days' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-300 hover:text-white'
                }`}
              >
                15 Days
              </button>
            </div>
          )}

          {/* Dt Picker with Weekday on LEFT */}
          {dateMode === 'single' && !isMultiDay ? (
            <div className="inline-flex items-center w-fit shrink-0 gap-1.5">
              {singleWeekday && (
                <span className="px-2 py-1 rounded-lg text-xs font-black border shrink-0 bg-slate-800 text-slate-200 border-slate-700">
                  {singleWeekday}
                </span>
              )}
              <div className="inline-flex items-center w-fit shrink-0 px-2.5 py-1 rounded-xl border text-xs font-bold gap-1 bg-slate-800 border-slate-700 text-white">
                <span className="font-semibold mr-0.5 shrink-0 text-slate-400">Dt:</span>
                <DateNavigator
                  value={fromDate}
                  onChange={(e) => {
                    const val = e.target.value;
                    setFromDate(val);
                    setToDate(val);
                    setSelectedDate(val);
                    setActivePreset('custom');
                  }}
                  className="bg-transparent text-white font-black outline-none cursor-pointer"
                />
              </div>
            </div>
          ) : (
            <div className="inline-flex items-center w-fit shrink-0 bg-slate-800 px-2.5 py-1 rounded-xl border border-slate-700 text-xs font-bold space-x-1.5 text-white">
              <span className="text-slate-400 font-semibold">From:</span>
              <DateNavigator
                value={fromDate}
                onChange={(e) => {
                  const newFrom = e.target.value;
                  if (activePreset === '7days' || activePreset === '15days') {
                    const gap = activePreset === '7days' ? 6 : 14;
                    const d = new Date(newFrom);
                    d.setDate(d.getDate() + gap);
                    setFromDate(newFrom);
                    setToDate(d.toISOString().split('T')[0]);
                  } else {
                    setFromDate(newFrom);
                    if (toDate < newFrom) setToDate(newFrom);
                  }
                }}
                className="bg-transparent text-white font-black outline-none cursor-pointer"
              />
              <span className="text-slate-400 font-semibold">To:</span>
              <DateNavigator
                value={toDate}
                min={fromDate}
                onChange={(e) => {
                  setToDate(e.target.value);
                  setActivePreset('custom');
                  setDateMode('multi');
                }}
                className="bg-transparent text-white font-black outline-none cursor-pointer"
              />
            </div>
          )}

          {/* Flt / Trade Filter */}
          {!isOthersDocument && (
            <div className="flex items-center space-x-1.5 bg-slate-800 px-3 py-1.5 rounded-xl border border-slate-700 text-xs font-bold">
              <Filter className="w-3.5 h-3.5 text-slate-400" />
              <span className="text-slate-400 font-semibold">{officeHasFlights ? 'Flt:' : 'Trade:'}</span>
              <CustomSelect
                value={selectedFlight}
                onChange={(e) => setSelectedFlight(e.target.value as any)}
                className="bg-slate-800 text-white font-black outline-none cursor-pointer"
              >
                <option value="Overall">Overall</option>
                {unitGroupOptions.map((grp) => (
                  <option key={grp} value={grp}>{grp}</option>
                ))}
              </CustomSelect>
            </div>
          )}

          {/* Copy Text Button */}
          <button
            type="button"
            onClick={handleCopyStateText}
            className={`flex items-center space-x-1.5 px-3 sm:px-4 py-2 rounded-xl font-black text-xs sm:text-sm shadow-lg transition-all cursor-pointer ${
              copiedText
                ? 'bg-emerald-500 text-white'
                : 'bg-slate-700 hover:bg-slate-600 text-white border border-slate-600'
            }`}
            title="Copy State as Formatted Text"
          >
            {copiedText ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            <span>{copiedText ? 'Copied!' : 'Copy Text'}</span>
          </button>

          <button
            onClick={onDownloadDocx || (() => exportHtmlToWord('print-parade-state-content', `${getPdfTitle()}.doc`, 'landscape'))}
            className="flex items-center space-x-2 px-3 sm:px-5 py-2 bg-emerald-700 hover:bg-emerald-600 text-white rounded-xl font-black text-xs sm:text-sm shadow-lg shadow-emerald-900/20 transition-all cursor-pointer"
            title="Export Document"
          >
            <FileDown className="w-4 h-4 sm:w-5 sm:h-5" />
            <span>Export Doc</span>
          </button>
          <button
            onClick={() => {
              document.title = getPdfTitle();
              window.print();
            }}
            className="flex items-center space-x-2 px-3 sm:px-5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-black text-xs sm:text-sm shadow-lg shadow-emerald-900/20 transition-all cursor-pointer"
          >
            <Printer className="w-4 h-4 sm:w-5 sm:h-5" />
            <span>Official Export / Print</span>
          </button>
        </div>
      </div>

 {/* SCROLLABLE DOCUMENT CONTAINER */}
 <div id="print-parade-state-content" className="flex-1 overflow-y-auto p-4 sm:p-8 flex justify-center print:p-0 print:overflow-visible print:block print:w-full">
 <div className="space-y-6 w-full max-w-none 2xl:w-[98%] print:w-full print:max-w-none mx-auto print:mx-0 print:border-none print:rounded-none print:shadow-none bg-transparent">
 {/* PRINT STYLES */}
 <style>{`
            @page parade-state-landscape {
              size: A4 landscape;
              margin: 4mm 6mm;
            }
            @media print {
              @page {
                size: A4 landscape;
                margin: 4mm 6mm;
              }
              #print-parade-state-content,
              #official-parade-document {
                page: parade-state-landscape;
                width: 100% !important;
                max-width: 100% !important;
                background: #ffffff !important;
                background-color: #ffffff !important;
                color: #000000 !important;
              }
              #official-parade-document h1,
              #official-parade-document h2,
              #official-parade-document h3,
              #official-parade-document th,
              #official-parade-document td,
              #official-parade-document li,
              #official-parade-document div,
              #official-parade-document span {
                color: #000000 !important;
              }
              #official-parade-document .print-conf-banner,
              .print-conf-banner {
                color: #64748b !important;
              }
              #official-parade-document tr.text-red-600,
              #official-parade-document tr.text-red-600 td,
              #official-parade-document tr.text-red-600 li,
              #official-parade-document tr.text-red-600 div {
                color: #dc2626 !important;
              }
              #official-parade-document table,
              #official-parade-document th,
              #official-parade-document td {
                border-color: #000000 !important;
              }
              #official-parade-document table.parade-multiday-table {
                width: 100% !important;
                max-width: 100% !important;
                min-width: 0 !important;
                table-layout: fixed !important;
                border-collapse: collapse !important;
                font-size: var(--print-table-font, 8.5px) !important;
              }
              #official-parade-document table.parade-multiday-table col {
                width: var(--print-col-w) !important;
              }
              #official-parade-document table.parade-multiday-table thead {
                display: table-header-group;
              }
              #official-parade-document table.parade-multiday-table th {
                white-space: normal !important;
                word-break: normal !important;
                overflow-wrap: break-word !important;
                line-height: 1.15 !important;
                padding: 3px 2px !important;
                font-size: var(--print-head-font, 8.5px) !important;
                vertical-align: middle !important;
              }
              #official-parade-document table.parade-multiday-table td {
                padding: 2.5px 3px !important;
                vertical-align: middle !important;
                overflow-wrap: break-word !important;
              }
              #official-parade-document table.parade-multiday-table tbody tr {
                break-inside: avoid !important;
                page-break-inside: avoid !important;
              }
              body { 
                 background: white !important; 
                 color: black !important;
                -webkit-print-color-adjust: exact !important; 
                 print-color-adjust: exact !important; 
               }
              /* Hide scrollbars during print */
              ::-webkit-scrollbar { display: none; }
              
              /* Hide main app, only show portal */
              #root {
                display: none !important;
              }
            }
          `}</style>

 {/* OFFICIAL PARADE DOCUMENT SHEET */}
 <div
 id="official-parade-document"
 className="bg-white dark:bg-slate-900 text-black dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-2xl shadow-lg p-4 overflow-x-auto print:bg-white print:text-black print:border-none print:rounded-none print:shadow-none print:p-0 print:overflow-visible print:w-full"
 >
 <PrintConfidentialShell showOnScreen>
 {loading ? (
 <div className="py-20 text-center text-slate-400">
 <RefreshCw className="w-8 h-8 animate-spin mx-auto mb-3 text-emerald-500" />
 <p className="text-sm font-bold">Loading Official Parade State...</p>
 </div>
 ) : isMultiDay ? (
 /* ========================================================================= */
 /* 1. MULTI-DAY PARADE & DUTY DISPOSAL TABLE */
 /* ========================================================================= */
 <div>
 {/* DOCUMENT TOP HEADER */}
 <div className="relative mb-3 text-center" style={{ fontFamily: 'Arial, sans-serif' }}>
 <div className="text-center">
 <h1 className="font-bold tracking-wide text-slate-900 dark:text-white underline inline-block text-base uppercase">
 {customDocumentHeader || (isPtDocument ? 'PT STATE : AIRMEN' : isOthersDocument ? 'OTHERS STATE : AIRMEN' : 'PARADE STATE : AIRMEN')}
 </h1>
 <br />
 <h2 className="font-bold tracking-wide text-slate-900 dark:text-white mt-0.5 underline inline-block text-sm uppercase">
 {getActiveOfficeIdentity().officeName} {selectedFlight !== 'Overall' ? `(${selectedFlight.toUpperCase()} FLIGHT)` : ''}
 </h2>
 </div>
 <div className="text-right font-normal text-slate-900 dark:text-white pr-1 text-xs mt-1">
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
 
 const showBaseSec = hasData('Base Security Duty');
 const showBtf = hasData('Base Taskforce Duty');
 const showNtf = hasData('Najirpara Taskforce Duty');
 const showAirfield = hasData('Airfield');
 const showHalishahar = hasData('Halishahar Duty');
 const showBakeBite = hasData('Bake & Bite');
 const showTdy = hasData('Tdy');
 const showLeave = hasData('Leave');
 const showIdacCols = isDefault155UasuOffice();

 const flexColWeights: number[] = [
 ...(showBaseSec ? [1.0] : []),
 ...(showBtf ? [1.0] : []),
 ...(showNtf ? [1.05] : []),
 ...(showAirfield ? [0.95] : []),
 ...(showHalishahar ? [0.95] : []),
 ...(showBakeBite ? [0.9] : []),
 ...(showTdy ? [0.8] : []),
 ...customKeysArray.map(() => 0.9),
 ...(showLeave ? [0.95] : []),
 ...(showIdacCols ? [0.85, 0.85, 0.85] : []), // IDA Morning, Afternoon, Night
 1.4,  // Duty Off
 1.25, // On Parade
 ];
 const totalCols = 2 + flexColWeights.length;
 const dateColPct = totalCols >= 15 ? 3.7 : 4.0;
 const dayColPct = totalCols >= 15 ? 5.1 : 5.5;
 const remainingPct = 100 - dateColPct - dayColPct;
 const totalFlexWeight = flexColWeights.reduce((acc, w) => acc + w, 0) || 1;
 const rawFlexPcts = flexColWeights.map((w) => Number(((w / totalFlexWeight) * remainingPct).toFixed(2)));
 const sumExceptLast = rawFlexPcts.slice(0, -1).reduce((acc, v) => acc + v, 0);
 const flexColPcts = rawFlexPcts.map((v, idx) =>
   idx === rawFlexPcts.length - 1 ? Number(Math.max(1, remainingPct - sumExceptLast).toFixed(2)) : v
 );
 const printTableFont = totalCols <= 12 ? '9px' : totalCols <= 15 ? '8px' : '7.5px';
 const printHeadFont = totalCols <= 12 ? '9px' : totalCols <= 15 ? '8px' : '7.2px';

 return (
    <div className="overflow-x-auto my-3 print:overflow-visible print:my-1">

 <table
   className="parade-multiday-table no-zebra w-full print:min-w-0 text-center align-middle border-collapse border-2 border-slate-900 dark:border-slate-600 text-[11px]"
   style={{ '--print-table-font': printTableFont, '--print-head-font': printHeadFont } as React.CSSProperties}
 >
 <colgroup>
   <col style={{ '--print-col-w': `${dateColPct}%` } as React.CSSProperties} />
   <col style={{ '--print-col-w': `${dayColPct}%` } as React.CSSProperties} />
   {flexColPcts.map((pct, i) => (
     <col key={i} style={{ '--print-col-w': `${pct}%` } as React.CSSProperties} />
   ))}
 </colgroup>
 <thead>
 <tr className="text-slate-900 dark:text-white font-bold border-b-2 border-slate-900 dark:border-slate-600">
 <th className="border border-slate-800 dark:border-slate-700 p-1.5 whitespace-normal break-words leading-tight text-center align-middle" rowSpan={showIdacCols ? 2 : 1}>Date</th>
 <th className="border border-slate-800 dark:border-slate-700 p-1.5 whitespace-normal break-words leading-tight text-center align-middle" rowSpan={showIdacCols ? 2 : 1}>Day</th>
 {showBaseSec && <th className="border border-slate-800 dark:border-slate-700 p-1.5 whitespace-normal break-words leading-tight text-center align-middle" rowSpan={showIdacCols ? 2 : 1}>Base Security Duty</th>}
 {showBtf && <th className="border border-slate-800 dark:border-slate-700 p-1.5 whitespace-normal break-words leading-tight text-center align-middle" rowSpan={showIdacCols ? 2 : 1}>Base Taskforce Duty</th>}
 {showNtf && <th className="border border-slate-800 dark:border-slate-700 p-1.5 whitespace-normal break-words leading-tight text-center align-middle" rowSpan={showIdacCols ? 2 : 1}>Najirpara Taskforce Duty</th>}
 {showAirfield && <th className="border border-slate-800 dark:border-slate-700 p-1.5 whitespace-normal break-words leading-tight text-center align-middle" rowSpan={showIdacCols ? 2 : 1}>Airfield Duty</th>}
 {showHalishahar && <th className="border border-slate-800 dark:border-slate-700 p-1.5 whitespace-normal break-words leading-tight text-center align-middle" rowSpan={showIdacCols ? 2 : 1}>Halishahar Duty</th>}
 {showBakeBite && <th className="border border-slate-800 dark:border-slate-700 p-1.5 whitespace-normal break-words leading-tight text-center align-middle" rowSpan={showIdacCols ? 2 : 1}>Bake & Bite</th>}
 {showTdy && <th className="border border-slate-800 dark:border-slate-700 p-1.5 whitespace-normal break-words leading-tight text-center align-middle" rowSpan={showIdacCols ? 2 : 1}>Tdy</th>}
 {customKeysArray.map(key => <th key={key} className="border border-slate-800 dark:border-slate-700 p-1.5 whitespace-normal break-words leading-tight text-center align-middle" rowSpan={showIdacCols ? 2 : 1}>{key}</th>)}
 {showLeave && <th className="border border-slate-800 dark:border-slate-700 p-1.5 whitespace-normal break-words leading-tight text-center align-middle" rowSpan={showIdacCols ? 2 : 1}>Leave</th>}
 {showIdacCols && <th className="border border-slate-800 dark:border-slate-700 p-1.5 whitespace-normal break-words leading-tight text-center align-middle" colSpan={3}>IDA CENTER Duty</th>}
 <th className="border border-slate-800 dark:border-slate-700 p-1.5 whitespace-normal break-words leading-tight text-center align-middle" rowSpan={showIdacCols ? 2 : 1}>Duty Off</th>
 <th className="border border-slate-800 dark:border-slate-700 p-1.5 whitespace-normal break-words leading-tight text-center align-middle" rowSpan={showIdacCols ? 2 : 1}>{isPtDocument ? 'On PT' : 'On Parade'}</th>
 </tr>
 {showIdacCols && (
 <tr className="text-slate-900 dark:text-white font-bold border-b-2 border-slate-900 dark:border-slate-600">
 <th className="border border-slate-800 dark:border-slate-700 p-1 whitespace-normal break-words leading-tight text-center align-middle">Morning</th>
 <th className="border border-slate-800 dark:border-slate-700 p-1 whitespace-normal break-words leading-tight text-center align-middle">Afternoon</th>
 <th className="border border-slate-800 dark:border-slate-700 p-1 whitespace-normal break-words leading-tight text-center align-middle">Night</th>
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
 <tr key={dStr} className={`break-inside-avoid print:break-inside-avoid border-b border-slate-800 dark:border-slate-700 align-top ${
 isWeekend ? 'text-red-600 font-semibold' : 'text-slate-900 dark:text-white'
 }`}
 >
 <td className="border border-slate-800 dark:border-slate-700 p-1.5 print:px-0.5 print:py-1 whitespace-nowrap font-bold text-center align-middle">
 {formatDateSuperShort(dStr)}
 </td>
 <td className="border border-slate-800 dark:border-slate-700 p-1.5 print:px-0.5 print:py-1 whitespace-nowrap text-center align-middle">
 {dayName}
 </td>
 {hasData('Base Security Duty') && <td className="border border-slate-800 dark:border-slate-700 p-1.5 text-center align-middle">
 {renderAirmanColumnList(baseSec)}
 </td>}
 {hasData('Base Taskforce Duty') && <td className="border border-slate-800 dark:border-slate-700 p-1.5 text-center align-middle">
 {renderAirmanColumnList(btf)}
 </td>}
 {hasData('Najirpara Taskforce Duty') && <td className="border border-slate-800 dark:border-slate-700 p-1.5 text-center align-middle">
 {renderAirmanColumnList(ntf)}
 </td>}
 {hasData('Airfield') && <td className="border border-slate-800 dark:border-slate-700 p-1.5 text-center align-middle">
 {renderAirmanColumnList(airfield)}
 </td>}
 {hasData('Halishahar Duty') && <td className="border border-slate-800 dark:border-slate-700 p-1.5 text-center align-middle">
 {renderAirmanColumnList(halishahar)}
 </td>}
 {hasData('Bake & Bite') && <td className="border border-slate-800 dark:border-slate-700 p-1.5 text-center align-middle">
 {renderAirmanColumnList(bakeBite)}
 </td>}
 {hasData('Tdy') && <td className="border border-slate-800 dark:border-slate-700 p-1.5 text-center align-middle">
 {renderAirmanColumnList(tdy)}
 </td>}
 {customKeysArray.map(key => (
 <td key={key} className="border border-slate-800 dark:border-slate-700 p-1.5 text-center align-middle">
 {renderAirmanColumnList(dayCustomDisposals[key] || [])}
 </td>
 ))}
 {hasData('Leave') && <td className="border border-slate-800 dark:border-slate-700 p-1.5 text-center align-middle">
 {renderAirmanColumnList(leave)}
 </td>}
 {showIdacCols && (
 <>
 <td className="border border-slate-800 dark:border-slate-700 p-1.5 text-center align-middle">
 {renderAirmanColumnList(idaMorn)}
 </td>
 <td className="border border-slate-800 dark:border-slate-700 p-1.5 text-center align-middle">
 {renderAirmanColumnList(idaAft)}
 </td>
 <td className="border border-slate-800 dark:border-slate-700 p-1.5 text-center align-middle">
 {renderAirmanColumnList(idaNight)}
 </td>
 </>
 )}
 <td className="border border-slate-800 dark:border-slate-700 p-1.5 text-center align-middle">
 {renderAirmanColumnList(dutyOff, true)}
 </td>
 <td className="border border-slate-800 dark:border-slate-700 p-1.5 text-center align-middle">
 {renderAirmanColumnList(onParade)}
 </td>
 </tr>
 );
 })}
 </tbody>
 </table>
 </div>

 ); })()} 
 {/* Multi-day format does not include signatures */}
 </div>
 ) : (
 /* ========================================================================= */
 /* 2. SINGLE-DAY OFFICIAL BAF PARADE STATE SHEET */
 /* ========================================================================= */
 <div className="print:break-inside-avoid">
 {/* TOP DOCUMENT HEADER */}
 <div className="relative mb-1.5 text-center" style={{ fontFamily: 'Arial, sans-serif' }}>
 <div className="text-center">
 <h1 className="font-bold tracking-wide text-slate-900 dark:text-white underline inline-block text-base uppercase">
 {customDocumentHeader || (isPtDocument ? 'PT STATE : AIRMEN' : isOthersDocument ? 'OTHERS STATE : AIRMEN' : 'PARADE STATE : AIRMEN')}
 </h1>
 <br />
 <h2 className="font-bold tracking-wide text-slate-900 dark:text-white mt-0.5 underline inline-block text-sm uppercase">
 {getActiveOfficeIdentity().officeName} {selectedFlight !== 'Overall' ? `(${selectedFlight.toUpperCase()} FLT)` : ''}
 </h2>
 </div>
 <div className="text-right font-normal pr-1 text-xs mt-0.5 text-slate-900 dark:text-white">
 Date: {formatDateShort(fromDate)}
 </div>
 </div>

 {/* SUMMARY MATRIX TABLE: EXACT SINGLE-ROW FORMAT FOR SELECTED FLIGHT / OVERALL */}
 <div className="overflow-x-auto my-1 print:overflow-visible">
 <table
 className="w-full text-center align-middle border-collapse border-2 border-slate-900 dark:border-slate-600"
 style={{ fontFamily: 'Arial, sans-serif', fontSize: '10px' }}
 >
 <thead>
 <tr className="text-slate-900 dark:text-white font-bold border-b-2 border-slate-900 dark:border-slate-600">
 <th className="border border-slate-800 dark:border-slate-700 p-1 align-middle text-center min-w-[70px] font-bold">Unit / Flight</th>
 <th className="border border-slate-800 dark:border-slate-700 p-0.5 align-middle text-center">
 <div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight whitespace-nowrap">Total Str</div>
 </th>

 <th className="border border-slate-800 dark:border-slate-700 p-0.5 align-middle text-center">
 <div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight whitespace-nowrap">Det/Tdy</div>
 </th>
 <th className="border border-slate-800 dark:border-slate-700 p-0.5 align-middle text-center">
 <div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight whitespace-nowrap">Eff Str</div>
 </th>
 <th className="border border-slate-800 dark:border-slate-700 p-0.5 align-middle text-center">
 <div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight whitespace-nowrap">Leave</div>
 </th>
 <th className="border border-slate-800 dark:border-slate-700 p-0.5 align-middle text-center">
 <div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight whitespace-nowrap">Essn</div>
 </th>
 <th className="border border-slate-800 dark:border-slate-700 p-0.5 align-middle text-center">
 <div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight">CMH/<br />BNS/ BSH</div>
 </th>
 <th className="border border-slate-800 dark:border-slate-700 p-0.5 align-middle text-center">
 <div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight text-[9px] whitespace-nowrap">Sick Report</div>
 </th>
 <th className="border border-slate-800 dark:border-slate-700 p-0.5 align-middle text-center">
 <div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight text-[9px] whitespace-nowrap">Drill Cat-C</div>
 </th>
 <th className="border border-slate-800 dark:border-slate-700 p-0.5 align-middle text-center">
 <div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight text-[9px] whitespace-nowrap">Duty On/Off</div>
 </th>
 {!isPtDocument && (<th className="border border-slate-800 dark:border-slate-700 p-0.5 align-middle text-center"><div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight text-[9px] whitespace-nowrap">Canteen</div></th>)}
 <th className="border border-slate-800 dark:border-slate-700 p-0.5 align-middle text-center">
 <div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight text-[9px]">Bake &amp;<br />Bite</div>
 </th>
 <th className="border border-slate-800 dark:border-slate-700 p-0.5 align-middle text-center">
 <div className={`w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight text-[9px] ${isPtDocument ? 'whitespace-nowrap' : ''}`}>{isPtDocument ? 'Reception Duty' : (<>K/O &amp;<br />Reception</>)}</div>
 </th>
 <th className="border border-slate-800 dark:border-slate-700 p-0.5 align-middle text-center">
 <div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight text-[9px]">Guard of<br />Honour</div>
 </th>
 {Object.keys(customDisposalsMap).map(key => {
 const words = key.trim().split(/\s+/);
 const isTwoWordsOrLess = words.length <= 2;
 const splitAt = Math.ceil(words.length / 2);
 return (
 <th key={key} className="border border-slate-800 dark:border-slate-700 border-black p-0.5 align-middle text-center">
 <div className={`w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center text-[9px] font-bold leading-tight ${isTwoWordsOrLess ? 'whitespace-nowrap' : ''}`}>
 {isTwoWordsOrLess ? key : (<>{words.slice(0, splitAt).join(' ')}<br />{words.slice(splitAt).join(' ')}</>)}
 </div>
 </th>
 );
 })}
 <th className="border border-black p-0.5 align-middle text-center font-extrabold"><div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center text-[9px] font-bold leading-tight">{isPtDocument ? (<>Total Out<br />PT</>) : (<>Total Out<br />Parade</>)}</div></th>
 <th className="border border-slate-800 dark:border-slate-700 p-0.5 align-middle text-center font-extrabold">
 <div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight whitespace-nowrap">
 {isPtDocument ? 'On PT' : 'On Parade'}
 </div>
 </th>
 <th className="border border-slate-800 dark:border-slate-700 p-0.5 align-middle text-center min-w-[35px]">
 <div className="w-full h-32 flex items-center justify-center [writing-mode:vertical-rl] [transform:rotate(180deg)] text-center leading-tight whitespace-nowrap">
 Rmk
 </div>
 </th>
 </tr>
 </thead>
 <tbody>
 {(() => {
 const stats = getFlightStats(selectedFlight);
 const activeOfficeName = getActiveOfficeIdentity().officeName || '155 UASU BAF';
 const unitLabel =
 selectedFlight === 'Overall'
 ? activeOfficeName
 : `${activeOfficeName} (${selectedFlight.toUpperCase()} FLT)`;

 return (
 <tr className="font-bold text-slate-900 dark:text-white border-b-2 border-slate-900 dark:border-slate-600">
 <td className="border border-slate-800 dark:border-slate-700 p-1.5 text-center font-black whitespace-nowrap align-middle">
 {unitLabel}
 </td>
 <td className="border border-slate-800 dark:border-slate-700 p-1 text-center align-middle">{stats.totalStr}</td>
 
 <td className="border border-slate-800 dark:border-slate-700 p-1 text-center align-middle">{stats.detTdyCount > 0 ? stats.detTdyCount : '-'}</td>
 <td className="border border-slate-800 dark:border-slate-700 p-1 text-center align-middle">{stats.effStr}</td>
 <td className="border border-slate-800 dark:border-slate-700 p-1 text-center align-middle">{stats.leaveCount > 0 ? stats.leaveCount : '-'}</td>
 <td className="border border-slate-800 dark:border-slate-700 p-1 text-center align-middle">{stats.essnCount > 0 ? stats.essnCount : '-'}</td>
 <td className="border border-slate-800 dark:border-slate-700 p-1 text-center align-middle">{stats.hospitalCount > 0 ? stats.hospitalCount : '-'}</td>
 <td className="border border-slate-800 dark:border-slate-700 p-1 text-center align-middle">{stats.sickExCount > 0 ? stats.sickExCount : '-'}</td>
 <td className="border border-slate-800 dark:border-slate-700 p-1 text-center align-middle">{stats.drillCatCCount > 0 ? stats.drillCatCCount : '-'}</td>
 <td className="border border-slate-800 dark:border-slate-700 p-1 text-center align-middle">{stats.guardDutyCount > 0 ? stats.guardDutyCount : '-'}</td>
 {!isPtDocument && (<td className="border border-slate-800 dark:border-slate-700 p-1 text-center align-middle">{stats.canteenCount > 0 ? stats.canteenCount : "-"}</td>)}
 <td className="border border-slate-800 dark:border-slate-700 p-1 text-center align-middle">{stats.bakeBiteCount > 0 ? stats.bakeBiteCount : '-'}</td>
 <td className="border border-slate-800 dark:border-slate-700 p-1 text-center align-middle">{stats.koReceptionCount > 0 ? stats.koReceptionCount : '-'}</td>
 <td className="border border-slate-800 dark:border-slate-700 p-1 text-center align-middle">{stats.gamesCount > 0 ? stats.gamesCount : '-'}</td>
 {Object.keys(customDisposalsMap).map(key => {
 const count = customDisposalsMap[key].length;
 return <td key={key} className="border border-slate-800 dark:border-slate-700 border-black p-0.5 align-middle text-center">{count > 0 ? count : '-'}</td>;
 })}
 <td className="border border-black p-0.5 font-bold text-center align-middle">{stats.totalOutPt}</td>
 <td className="border border-slate-800 dark:border-slate-700 p-1 font-black text-center align-middle">{stats.onPtParadeCount}</td>
 <td className="border border-slate-800 dark:border-slate-700 p-1 text-center align-middle">-</td>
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
 className="mt-2 pt-1 text-[11px]"
 style={{ fontFamily: 'Arial, sans-serif' }}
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
 <h3 className="font-bold underline text-slate-900 dark:text-white mb-1.5 capitalize tracking-wide">
 {isPtDocument ? 'On PT' : 'On Parade'}
 </h3>

 {onPtList.length > 0 ? (
 <div className="flex items-start gap-10">
 {Array.from({ length: Math.ceil(onPtList.length / 15) }, (_, colIdx) => {
   const start = colIdx * 15;
   const chunk = onPtList.slice(start, start + 15);
   return (
     <ol key={colIdx} className="space-y-0.5 font-normal leading-tight">
       {chunk.map((item, idx) => (
         <li
           key={`${item.airman.id || item.airman.bdNo || "pt"}-${start + idx}`}
           className="whitespace-nowrap"
         >
           {start + idx + 1}. {formatRank(item.airman.rank)} {formatAirmanName(item.airman.name)}
         </li>
       ))}
     </ol>
   );
 })}
 </div>
 ) : (
 <div className="font-bold text-slate-900 dark:text-white">Nil</div>
 )}
 </div>

 
 {/* DISPOSALS (ONLY SHOWN IF NOT EMPTY / >0 AIRMEN, NO EMPTY HEADINGS) */}
 <div className="flex-1 flex flex-wrap items-start justify-start gap-10">
 {/* DISPOSAL COL A */}
 {hasColA && (
 <div className="min-w-[140px] flex flex-col space-y-2.5">
 {bakeBiteList.length > 0 && (
 <div>
 <h3 className="font-bold underline text-slate-900 dark:text-white mb-1 capitalize tracking-wide">Bake & Bite</h3>
 {renderDisposalAirmenList(bakeBiteList, 'BAKE_N_BITE', 'Bake & Bite')}
 </div>
 )}
 {tdyList.length > 0 && (
 <div>
 <h3 className="font-bold underline text-slate-900 dark:text-white mb-1 capitalize tracking-wide">Det/ Tdy</h3>
 {renderDisposalAirmenList(tdyList, 'TDY', 'Det/Tdy')}
 </div>
 )}
 {canteenList.length > 0 && (
 <div>
 <h3 className="font-bold underline text-slate-900 dark:text-white mb-1 capitalize tracking-wide">Canteen</h3>
 {renderDisposalAirmenList(canteenList, 'CANTEEN', 'Canteen')}
 </div>
 )}
 {leaveList.length > 0 && (
 <div>
 <h3 className="font-bold underline text-slate-900 dark:text-white mb-1 capitalize tracking-wide">Leave</h3>
 {renderDisposalAirmenList(leaveList, 'LEAVE', 'Leave')}
 </div>
 )}
 {essnList.length > 0 && (
 <div>
 <h3 className="font-bold underline text-slate-900 dark:text-white mb-1 capitalize tracking-wide">
 ESSN
 </h3>
 {renderDisposalAirmenList(essnList, 'ESSN', 'ESSN')}
 </div>
 )}
 </div>
 )}

 {/* DISPOSAL COL B */}
 {hasColB && (
 <div className="min-w-[140px] flex flex-col space-y-2.5">
 {cmhList.length > 0 && (
 <div>
 <h3 className="font-bold underline text-slate-900 dark:text-white mb-1 capitalize tracking-wide">
 CMH/ BNS/ BSH
 </h3>
 {renderDisposalAirmenList(cmhList, 'CMH', 'CMH')}
 </div>
 )}
 {sickReportList.length > 0 && (
 <div>
 <h3 className="font-bold underline text-slate-900 dark:text-white mb-1 capitalize tracking-wide">Sick Report</h3>
 {renderDisposalAirmenList(sickReportList, 'SICK_REPORT', 'Sick Report')}
 </div>
 )}
 {drillCatCList.length > 0 && (
 <div>
 <h3 className="font-bold underline text-slate-900 dark:text-white mb-1 capitalize tracking-wide">Drill Cat-C</h3>
 {renderDisposalAirmenList(drillCatCList, 'CAT_C', 'Drill Cat-C')}
 </div>
 )}
 {receptionList.length > 0 && (
 <div>
 <h3 className="font-bold underline text-slate-900 dark:text-white mb-1 capitalize tracking-wide">{isPtDocument ? "Reception Duty" : "K/O & Reception"}</h3>
 {renderDisposalAirmenList(receptionList, 'RECEPTION', isPtDocument ? 'Reception Duty' : 'K/O & Reception')}
 </div>
 )}
 {gamesList.length > 0 && (
 <div>
 <h3 className="font-bold underline text-slate-900 dark:text-white mb-1 capitalize tracking-wide">Guard of Honour</h3>
 {renderDisposalAirmenList(gamesList, 'GAMES', 'Guard of Honour')}
 </div>
 )}
 </div>
 )}

 {/* DISPOSAL COL C: DUTY ON (+ DUTY OFF BELOW ONLY IF NO HORIZONTAL ROOM) */}
 {(dutyOnList.length > 0 || (!canPlaceDutyOffBeside && dutyOffList.length > 0) || Object.keys(customDisposalsMap).length > 0) && (
 <div className="min-w-[175px] flex flex-col space-y-3">
 {dutyOnList.length > 0 && (
 <div>
 <h3 className="font-bold underline text-slate-900 dark:text-white mb-1 capitalize tracking-wide">Duty On</h3>
 {renderDisposalAirmenList(dutyOnList, 'DUTY_ON', 'Duty On')}
 </div>
 )}
 {!canPlaceDutyOffBeside && dutyOffList.length > 0 && (
 <div>
 <h3 className="font-bold underline text-slate-900 dark:text-white mb-1 capitalize tracking-wide">Duty Off</h3>
 {renderDisposalAirmenList(dutyOffList, 'DUTY_OFF', 'Duty Off')}
 </div>
 )}

 {/* Dynamic Custom Disposals / Others */}
 {Object.entries(customDisposalsMap).map(([catName, airmenList]) => {
 if (!airmenList || airmenList.length === 0) return null;
 return (
    <div key={catName}>
 <h3 className="font-bold underline text-slate-900 dark:text-white mb-1 capitalize tracking-wide">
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
 <div className="min-w-[160px] flex flex-col space-y-3">
 <div>
 <h3 className="font-bold underline text-slate-900 dark:text-white mb-1 capitalize tracking-wide">Duty Off</h3>
 {renderDisposalAirmenList(dutyOffList, 'DUTY_OFF', 'Duty Off')}
 </div>
 </div>
 )}
 </div>
 </div>
   );
 })()}
 </div>
 
              {/* GENEROUS SIGNATURE HEADROOM ABOVE NAMES */}
 <div className="w-full" style={{ height: '0.68in' }} />

 {/* OFFICIAL SIGNATURE FOOTER */}
 <div
 className={`grid grid-cols-3 items-end pt-1 ${fromDate !== toDate ? 'hidden print:hidden' : ''} text-slate-900 dark:text-white text-xs`}
 style={{ fontFamily: 'Arial, sans-serif' }}
 >
 {/* LEFT SIGNATURE BLOCK (Prepared By) */}
 <div className="text-left justify-self-start font-bold min-w-[210px]">
 {preparedBy.signDigitally && (
 <div className="mb-1 text-left font-serif italic text-xs text-slate-900 dark:text-white select-none">
 <span className="font-bold underline">
 {preparedBy.digitalSignatureText || preparedBy.name}
 </span>
 <span className="block text-[8px] font-mono not-italic text-slate-600">
 [Digitally Signed • BAF Verified]
 </span>
 </div>
 )}
 <div className="border-t border-slate-900 dark:border-slate-600 pt-1.5">
 <div className="text-xs uppercase font-black">{preparedBy.name}</div>
 <div className="text-[11px] font-normal">{preparedBy.rank}</div>
 <div className="text-[11px] font-normal">{preparedBy.designation}</div>
 <div className="text-[10px] uppercase font-bold">{getActiveOfficeIdentity().officeName}</div>
 </div>
 </div>

 {/* MIDDLE SIGNATURE BLOCK (Checked By) */}
 <div className="text-left justify-self-center w-fit font-bold">
 {checkedBy.signDigitally && (
 <div className="mb-1 text-center font-serif italic text-xs text-slate-900 dark:text-white select-none">
 <span className="font-bold underline">
 {checkedBy.digitalSignatureText || checkedBy.name}
 </span>
 <span className="block text-[8px] font-mono not-italic text-slate-600">
 [Digitally Signed • BAF Verified]
 </span>
 </div>
 )}
 <div className="border-t border-slate-900 dark:border-slate-600 pt-1.5">
 <div className="text-xs uppercase font-black">{checkedBy.name}</div>
 <div className="text-[11px] font-normal">{checkedBy.rank}</div>
 <div className="text-[11px] font-normal">{checkedBy.designation}</div>
 <div className="text-[10px] uppercase font-bold">{getActiveOfficeIdentity().officeName}</div>
 </div>
 </div>

 {/* RIGHT SIGNATURE BLOCK (Authorized By) */}
 <div className="text-left justify-self-end font-bold min-w-[210px]">
 {authorizedBy.signDigitally && (
 <div className="mb-1 text-left font-serif italic text-xs text-slate-900 dark:text-white select-none">
 <span className="font-bold underline">
 {authorizedBy.digitalSignatureText || authorizedBy.name}
 </span>
 <span className="block text-[8px] font-mono not-italic text-slate-600">
 [Digitally Signed • BAF Verified]
 </span>
 </div>
 )}
 <div className="border-t border-slate-900 dark:border-slate-600 pt-1.5">
 <div className="text-xs uppercase font-black">{authorizedBy.name}</div>
 <div className="text-[11px] font-normal">{authorizedBy.rank}</div>
 <div className="text-[11px] font-normal">{authorizedBy.designation}</div>
 <div className="text-[10px] uppercase font-bold">{getActiveOfficeIdentity().officeName}</div>
                  </div>
                </div>
              </div>
              
 </div>
 )}
 </PrintConfidentialShell>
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
 <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 dark:border-slate-700 shadow-2xl max-w-xl w-full p-6 space-y-5 relative overflow-hidden">
 {/* Modal Header */}
 <div className="flex items-start justify-between border-b border-slate-200 dark:border-slate-800 dark:border-slate-700 pb-4">
 <div className="flex items-center space-x-3">
 <div className="p-2.5 rounded-xl bg-purple-100 dark:bg-purple-950 text-purple-600 dark:text-purple-400 border border-purple-200 dark:border-purple-800">
 <UserPlus className="w-6 h-6" />
 </div>
 <div>
 <h2 className="text-lg font-bold text-slate-900 dark:text-white ">
 Add Personnel Disposal
 </h2>
 <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
 Assign non-routine disposals (ESSN, CMH, Sick Report, Drill Cat C, Leave, Bake & Bite, etc.).
 </p>
 </div>
 </div>

 <button
 onClick={() => setShowAddDisposalModal(false)}
 className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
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
 <div className="space-y-2 bg-slate-50 dark:bg-slate-800/50 p-3 rounded-xl border border-slate-200 dark:border-slate-800 dark:border-slate-700">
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
 className="w-full px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none focus:border-emerald-500 shadow-xs"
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
 className="w-full px-3 py-1.5 text-xs rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none focus:border-amber-500 shadow-xs"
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
 const isDisabledFlt = (role === 'ADMIN' && userFlight && officeHasFlights && fl !== userFlight) || (role === 'ADMIN' && selectedDate < todayStr);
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
 
 if (role === 'ADMIN' && selectedDate < todayStr) {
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
 <span className="font-bold text-slate-900 dark:text-white ">{formatAirmanName(a.rank)}</span> {a.name} <span className="text-[11px] text-slate-400">({a.trade})</span>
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
 className="flex items-center justify-between p-2 rounded-lg border border-slate-200 dark:border-slate-700/80 dark:border-slate-800 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/60 text-xs select-none"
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
 <div className="flex items-center justify-between pt-3 border-t border-slate-200 dark:border-slate-800 dark:border-slate-700">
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
 className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl cursor-pointer"
 >
 Cancel
 </button>
 <button
 type="submit"
 disabled={disposalLoading || selectedDisposalAirmenIds.length === 0}
 className="px-5 py-2 text-xs font-bold bg-purple-600 hover:bg-purple-700 disabled:bg-slate-400 text-white rounded-xl shadow-xs transition-all flex items-center space-x-1.5 cursor-pointer"
 >
 {disposalLoading ? (
 <RefreshCw className="w-4 h-4 animate-spin" />
 ) : (
 <Check className="w-4 h-4" />
 )}
 <span>
 {selectedDisposalAirmenIds.length > 1
 ? `Add Disposal (${selectedDisposalAirmenIds.length})`
 : selectedDisposalAirmenIds.length === 1
 ? 'Add Disposal (1 Airman)'
 : 'Select Airmen'}
 </span>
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
 <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl max-w-lg w-full p-6 border border-slate-200 dark:border-slate-800 dark:border-slate-700 space-y-4">
 <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 dark:border-slate-700 pb-3">
 <div>
 <h3 className="text-base font-black text-slate-900 dark:text-white flex items-center space-x-2">
 <span>✏️ Edit / Change Disposal</span>
 </h3>
 <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 mt-0.5">
 {formatAirmanName(editDisposalModal.airman.rank)} {editDisposalModal.airman.name} • BD/{editDisposalModal.airman.bdNo} • {editDisposalModal.airman.trade} ({editDisposalModal.airman.flightName} Flt)
 </p>
 </div>
 <button
 onClick={() => setEditDisposalModal(null)}
 className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
 >
 <X className="w-5 h-5" />
 </button>
 </div>

 <div className="space-y-4 text-xs">
 {/* Current Status Info */}
 <div className="bg-purple-50 dark:bg-purple-950/40 p-3 rounded-xl border border-purple-200 dark:border-purple-800 flex items-center justify-between">
 <div>
 <span className="text-[11px] text-purple-700 dark:text-purple-300 font-semibold block">Current Assignment:</span>
 <span className="font-bold text-slate-900 dark:text-white text-xs">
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
 <div className="grid grid-cols-2 gap-3 bg-slate-50 dark:bg-slate-800/50 p-3 rounded-xl border border-slate-200 dark:border-slate-800 dark:border-slate-700">
 <div>
 <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300 block mb-1">
 From Date:
 </label>
 <DateNavigator
 
 value={editDisposalFromDate}
 onChange={(e) => setEditDisposalFromDate(e.target.value)}
 className="w-full px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none focus:border-purple-500 shadow-xs"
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
 className="w-full px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none focus:border-purple-500 shadow-xs"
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
            <div className="flex items-center justify-end space-x-2 pt-3 border-t border-slate-200 dark:border-slate-800 dark:border-slate-700">
 <button
 type="button"
 onClick={() => setEditDisposalModal(null)}
 className="px-4 py-2 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl cursor-pointer"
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
 date={fromDate}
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
 </div>
 </div>,
    document.body
  );
};
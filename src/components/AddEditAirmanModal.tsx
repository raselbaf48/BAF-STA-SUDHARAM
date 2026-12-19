import React, { useState, useMemo } from 'react';
import { Airman, FlightName, Rank } from '../types';
import { X, Check, Building2, Home, MapPin, User, Phone, Shield, AlertCircle, Mail, Trash2 } from 'lucide-react';
import { getRankSeniorityRange, resolveTargetSeniority, isJcoRank } from '../utils/seniority';
import { INITIAL_AIRMEN } from '../data/initialAirmen';
import { getActiveOfficeIdentity, isDefault155UasuOffice, doesOfficeHaveFlights, findActiveOtherOfficeConflict, getMasterUserId } from '../firebase';
import { getAvailableTrades, addCustomTradeToList } from '../utils/tradeList';

interface AddEditAirmanModalProps {
  variant?: 'nominal' | 'biodata';
  airmanToEdit?: Airman | null;
  existingAirmen?: Airman[];
  onSave: (airmanData: Partial<Airman>) => void;
  onRemoveAirman?: (airmanId: string) => void;
  onClose: () => void;
}

export const AddEditAirmanModal: React.FC<AddEditAirmanModalProps> = ({
  variant = 'nominal',
  airmanToEdit,
  existingAirmen = [],
  onSave,
  onRemoveAirman,
  onClose,
}) => {
  const initialMatch = useMemo(() => {
    if (!airmanToEdit || !isDefault155UasuOffice()) return undefined;
    const cleanBd = (airmanToEdit.bdNo || '').replace(/^BD\/?/i, '').trim();
    return INITIAL_AIRMEN.find((a) => (a.bdNo || '').replace(/^BD\/?/i, '').trim() === cleanBd);
  }, [airmanToEdit]);

  const officeHasFlights = useMemo(() => doesOfficeHaveFlights(existingAirmen), [existingAirmen]);
  const [availableTrades, setAvailableTrades] = useState<string[]>(() =>
    getAvailableTrades([
      ...(existingAirmen || []).map((a) => a.trade || ''),
      airmanToEdit?.trade || initialMatch?.trade || '',
    ])
  );
  const [customTrade, setCustomTrade] = useState('');

  const [fullName, setFullName] = useState(airmanToEdit?.fullName || initialMatch?.fullName || airmanToEdit?.name || '');
  const [name, setName] = useState(airmanToEdit?.name || initialMatch?.name || '');
  const [bdNo, setBdNo] = useState(airmanToEdit?.bdNo || '');
  const [code, setCode] = useState(airmanToEdit?.code || '');
  const [rank, setRank] = useState<Rank | ''>(() => {
    const raw = String(airmanToEdit?.rank || (initialMatch?.rank as any) || '').trim();
    if (raw.toUpperCase() === 'AC') return 'AC-1';
    return (raw as Rank) || '';
  });
  const [trade, setTrade] = useState(airmanToEdit?.trade || initialMatch?.trade || '');
  const [flightName, setFlightName] = useState<FlightName | ''>(
    airmanToEdit?.flightName || (initialMatch?.flightName as any) || ''
  );
  const [email, setEmail] = useState((airmanToEdit as any)?.email || (airmanToEdit as any)?.gmail || initialMatch?.email || '');
  const [mobileNo, setMobileNo] = useState(airmanToEdit?.mobileNo || initialMatch?.mobileNo || '');
  const [bloodGroup, setBloodGroup] = useState(airmanToEdit?.bloodGroup || initialMatch?.bloodGroup || '');
  const [seniority, setSeniority] = useState<number | ''>(airmanToEdit?.seniority !== undefined ? airmanToEdit.seniority : '');
  const [permanentAddress, setPermanentAddress] = useState(airmanToEdit?.permanentAddress || '');

  const [isAddressPreset, setIsAddressPreset] = useState(() => {
    const addr = airmanToEdit?.permanentAddress || '';
    return addr.includes('Vill:') && addr.includes('P/O:') && addr.includes('P/S:') && addr.includes('Dist:');
  });
  const [addrVill, setAddrVill] = useState(() => {
    const addr = airmanToEdit?.permanentAddress || '';
    const match = addr.match(/Vill:\s*(.*?)\s*;/);
    return match ? match[1] : '';
  });
  const [addrPO, setAddrPO] = useState(() => {
    const addr = airmanToEdit?.permanentAddress || '';
    const match = addr.match(/P\/O:\s*(.*?)\s*;/);
    return match ? match[1] : '';
  });
  const [addrPS, setAddrPS] = useState(() => {
    const addr = airmanToEdit?.permanentAddress || '';
    const match = addr.match(/P\/S:\s*(.*?)\s*;/);
    return match ? match[1] : '';
  });
  const [addrDist, setAddrDist] = useState(() => {
    const addr = airmanToEdit?.permanentAddress || '';
    const match = addr.match(/Dist:\s*(.*?)$/);
    return match ? match[1] : '';
  });
  const [remarks, setRemarks] = useState(airmanToEdit?.remarks || '');
  const [dateJoined, setDateJoined] = useState(airmanToEdit?.dateJoined || (!airmanToEdit ? new Date().toISOString().split('T')[0] : ''));
  const [dateLeft, setDateLeft] = useState(airmanToEdit?.dateLeft || '');
  const [leaveReason, setLeaveReason] = useState(airmanToEdit?.leaveReason || '');
  const [customLeaveReason, setCustomLeaveReason] = useState(() => {
    if (airmanToEdit?.leaveReason && !['Posted Out', 'Retired', 'Dismissed'].includes(airmanToEdit.leaveReason)) {
      return airmanToEdit.leaveReason;
    }
    return '';
  });
  const [validationError, setValidationError] = useState<string>('');
  const [showRemoveConfirm, setShowRemoveConfirm] = useState<boolean>(false);

  const canRemoveAirman = Boolean(
    airmanToEdit &&
      onRemoveAirman &&
      String(airmanToEdit.bdNo || '').replace(/\D/g, '') !== '48456' &&
      !airmanToEdit.isProtected
  );

  const rankRange = useMemo(() => {
    const effectiveRank = rank || airmanToEdit?.rank || 'LAC';
    return getRankSeniorityRange(existingAirmen || [], effectiveRank);
  }, [existingAirmen, rank, airmanToEdit]);

  const targetResolved = useMemo(() => {
    if (seniority === '' || !rank) return null;
    return resolveTargetSeniority(existingAirmen || [], rank, Number(seniority));
  }, [existingAirmen, rank, seniority]);

  // Address Selection States: L/In vs L/Out
  const [livingType, setLivingType] = useState<'L_IN' | 'L_OUT' | null>(() => {
    if (airmanToEdit?.addressBlock) {
      const raw = airmanToEdit.addressBlock.trim();
      const lower = raw.toLowerCase();
      if (
        lower.includes('mess') ||
        lower.match(/block/i) ||
        lower === 'l/i' ||
        lower === 'live in' ||
        lower === 'living in' ||
        /^[a-zA-Z]?\s*\d+\s*\/\s*\d+[a-zA-Z]?$/.test(raw)
      ) {
        return 'L_IN';
      }
      if (lower !== '' && lower !== '-' && lower !== 'n/a') {
        return 'L_OUT';
      }
    }
    return null;
  });

  // L/In specific state
  const [blockNo, setBlockNo] = useState<string>(() => {
    if (airmanToEdit?.addressBlock) {
      const raw = airmanToEdit.addressBlock.trim();
      const lower = raw.toLowerCase();
      if (/^[a-zA-Z]?\s*\d+\s*\/\s*\d+[a-zA-Z]?$/.test(raw)) {
        return raw.replace(/\s+/g, '');
      }
      if (lower.includes('mess') || lower.includes('block')) {
        const match = raw.match(/Block\s*(?:No[:\s]*)?([^,]+)/i);
        const extracted = match
          ? match[1].trim()
          : raw.replace(/Airmen's Mess|Sgt's Mess|Mess/gi, '').replace(/^[,\s:-]+/, '').trim();
        const cleaned = extracted.replace(/^[.\-\s]+|[.\-\s]+$/g, '').trim();
        return cleaned;
      }
    }
    return '';
  });

  // L/Out specific states
  const [livingOutType, setLivingOutType] = useState<'QUARTER' | 'OUTSIDE_BASE'>(() => {
    if (airmanToEdit?.addressBlock) {
      const lower = airmanToEdit.addressBlock.toLowerCase();
      if (lower.includes('qtr') || lower.includes('quarter')) {
        return 'QUARTER';
      }
      return 'OUTSIDE_BASE';
    }
    return 'QUARTER';
  });

  const [svcQtrNo, setSvcQtrNo] = useState<string>(() => {
    if (airmanToEdit?.addressBlock) {
      if (airmanToEdit.addressBlock.toLowerCase().includes('qtr') || airmanToEdit.addressBlock.toLowerCase().includes('quarter')) {
        const cleaned = airmanToEdit.addressBlock
          .replace(/^Svc\s*Qtr\s*(?:No[:\s]*)?/gi, '')
          .replace(/^Qtr\s*(?:No[:\s]*)?/gi, '')
          .replace(/^[:\s-]+/, '')
          .trim();
        return cleaned;
      }
    }
    return '';
  });

  const [outsideAddress, setOutsideAddress] = useState<string>(() => {
    if (airmanToEdit?.addressBlock) {
      const raw = airmanToEdit.addressBlock.trim();
      const lower = raw.toLowerCase();
      if (lower === 'l/o' || lower === 'lo' || lower === 'live out' || lower === 'living out') {
        return 'L/O';
      }
      if (
        !lower.includes('qtr') &&
        !lower.includes('quarter') &&
        !lower.includes('mess') &&
        !lower.match(/block/i) &&
        !/^[a-zA-Z]?\s*\d+\s*\/\s*\d+[a-zA-Z]?$/.test(raw)
      ) {
        return raw.replace(/Outside\s*Base[:\s]*/gi, '').trim();
      }
    }
    return '';
  });

  const isSgtOrAbove = (r: Rank) => {
    return ['MWO', 'SWO', 'WO', 'Sgt'].includes(r);
  };

  const ranksList: Rank[] = ['Flt Lt', 'MWO', 'SWO', 'WO', 'Sgt', 'Cpl', 'LAC', 'AC-1', 'AC', 'SNK', 'TM', 'Civ'] as Rank[]; // CAFE-UAV rank list order (Flt Lt, WO, ... AC-1, SNK, Civ) + existing AC/TM

  const computeFinalAddress = (): string => {
    if (livingType === 'L_IN') {
      const messType = isSgtOrAbove(rank) ? "Sgt's Mess" : "Airmen's Mess";
      const cleanBlock = blockNo.replace(/^[.\-\s]+|[.\-\s]+$/g, '').trim();
      if (cleanBlock) {
        return `${messType}, Block No: ${cleanBlock}`;
      }
      return messType;
    } else if (livingType === 'L_OUT') {
      if (livingOutType === 'QUARTER') {
        const cleanQ = svcQtrNo
          .replace(/^Svc\s*Qtr\s*(?:No[:\s]*)?/gi, '')
          .replace(/^Qtr\s*(?:No[:\s]*)?/gi, '')
          .replace(/^[:\s-]+/, '')
          .trim();
        if (cleanQ) {
          return `Svc Qtr No: ${cleanQ}`;
        }
        return 'L/O';
      } else {
        if (outsideAddress.trim()) {
          return outsideAddress.trim();
        }
        return 'L/O';
      }
    }
    return airmanToEdit?.addressBlock?.trim() || 'L/O';
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setValidationError('');

    if (!name.trim()) return setValidationError('Please fill in required field: Surname');
    if (!fullName.trim()) return setValidationError('Please fill in required field: Full Name');
    const rawBd = bdNo.trim().replace(/^BD\/?/i, '').replace(/\s+/g, '');
    if (!/^\d{5,6}$/.test(rawBd)) return setValidationError('Please enter a valid numeric BD Number');
    if (!rank) return setValidationError('Please select a Rank');
    const finalTrade = (trade === '__CUSTOM__' ? customTrade : trade).trim();
    if (!finalTrade) {
      return setValidationError(trade === '__CUSTOM__' ? 'Please enter Custom Trade name' : 'Please select a Trade');
    }
    if (officeHasFlights && !flightName && !(airmanToEdit && !airmanToEdit.flightName)) {
      return setValidationError('Please select a Flight');
    }
    const rawMobile = mobileNo.trim().replace(/\s+/g, '');
    if (!/^01\d{9}$/.test(rawMobile)) {
      return setValidationError('Mobile Number must be 11 digits and start with 01');
    }

    if (!livingType) return setValidationError('Please select Living Status (L/In or L/Out)');
    if (livingType === 'L_OUT') {
      if (livingOutType === 'QUARTER' && !svcQtrNo.trim()) return setValidationError('Please enter Service Quarter Number');
      if (livingOutType === 'OUTSIDE_BASE' && !outsideAddress.trim()) return setValidationError('Please enter Outside Base Address');
    }

    if (dateLeft) {
      if (!leaveReason) return setValidationError('Please select a Reason for leaving the unit');
      if (leaveReason === 'Custom' && !customLeaveReason.trim()) return setValidationError('Please enter a custom reason');
    }

    // 1. Cross-Office Active Member BD Number Uniqueness Check:
    // Except Master Admin, an active member can NEVER belong to 2 offices simultaneously (allowed only if Posted Out in previous office).
    const oldCleanBd = (airmanToEdit?.bdNo || '').trim().replace(/^BD\/?/i, '').replace(/\s+/g, '');
    const wasAlreadyInactive = airmanToEdit?.active === false && !airmanToEdit?.dateLeft;
    const isBecomingActive = !dateLeft && (!airmanToEdit || wasAlreadyInactive || rawBd !== oldCleanBd);
    const activeMasterId = getMasterUserId();
    if (isBecomingActive && rawBd !== activeMasterId && rawBd !== '48456') {
      const currentOfficeCode = String(getActiveOfficeIdentity().officeCode || '155-UASU').toUpperCase().trim();
      const crossOfficeConflict = findActiveOtherOfficeConflict(rawBd, currentOfficeCode);
      if (crossOfficeConflict) {
        setValidationError(
          `BD/${rawBd} is currently an Active member in "${crossOfficeConflict.officeName}". An active member cannot belong to two offices unless Posted Out.`
        );
        return;
      }
    }

    // 2. Same-Office Active BD Number Uniqueness check
    const normalizedNewBd = bdNo.trim().replace(/^BD\/?/i, '').replace(/\s+/g, '').toLowerCase();
    const duplicateAirman = existingAirmen.find((a) => {
      if (airmanToEdit && a.id === airmanToEdit.id) return false;
      const existingBd = a.bdNo.trim().replace(/^BD\/?/i, '').replace(/\s+/g, '').toLowerCase();
      return existingBd === normalizedNewBd && a.active !== false && !a.dateLeft;
    });

    if (duplicateAirman) {
      setValidationError(
        `An active airman with BD Number ${bdNo.trim()} (${duplicateAirman.rank} ${duplicateAirman.name}) already exists in this Office.`
      );
      return;
    }

    if (trade === '__CUSTOM__' && finalTrade) {
      const nextTrades = addCustomTradeToList(finalTrade);
      setAvailableTrades(nextTrades);
    }

    const finalAddress = computeFinalAddress();
    const finalLeaveReason = dateLeft
      ? (leaveReason === 'Custom' ? customLeaveReason.trim() : leaveReason)
      : (wasAlreadyInactive ? (airmanToEdit?.leaveReason || 'Posted Out') : undefined);

    onSave({
      fullName: fullName.trim(),
      name: name.trim(),
      bdNo: bdNo.trim(),
      code: code || `${rank}-${name.slice(0, 3).toUpperCase()}`,
      rank,
      trade: finalTrade || 'Radio Fitt',
      flightName: officeHasFlights ? flightName : ('' as FlightName),
      addressBlock: finalAddress,
      mobileNo: rawMobile,
      email: email.trim() || undefined,
      bloodGroup: bloodGroup || '',
      permanentAddress: isAddressPreset ? `Vill: ${addrVill.trim()}; P/O: ${addrPO.trim()}; P/S: ${addrPS.trim()}; Dist: ${addrDist.trim()}` : permanentAddress.trim(),
      remarks: remarks.trim(),
      dateJoined: dateJoined || '',
      dateLeft: dateLeft || '',
      leaveReason: finalLeaveReason || '',
      active: dateLeft ? false : (wasAlreadyInactive ? false : true),
      // Custom seniority order for all ranks in Biodata Register
      seniority: seniority !== '' && targetResolved
        ? targetResolved.resolvedSeniority
        : (seniority !== '' ? Number(seniority) : undefined),
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/75 backdrop-blur-xs p-0 sm:p-4 overflow-y-auto">
      <div className="bg-white dark:bg-slate-900 border-0 sm:border border-slate-200 dark:border-slate-800 rounded-none sm:rounded-3xl shadow-2xl max-w-lg w-full overflow-hidden my-0 sm:my-6 h-full sm:h-auto">
        {/* Modal Header */}
        <div className="bg-linear-to-r from-slate-900 via-slate-800 to-emerald-950 text-white p-5 flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center space-x-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 flex items-center justify-center font-bold">
              <User className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">
                {airmanToEdit ? 'Edit Airman Details' : `Add New Airman to ${variant === 'biodata' ? 'Biodata Register' : 'Nominal Roll'}`}
              </h2>
              <p className="text-xs text-emerald-300/80">{getActiveOfficeIdentity().officeName} • Personnel Registry</p>
            </div>
          </div>
          <div className="flex items-center space-x-1.5">
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
          {validationError && (
            <div className="p-3.5 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 rounded-2xl flex items-start space-x-2.5 text-xs text-red-800 dark:text-red-200">
              <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              <span className="font-semibold">{validationError}</span>
            </div>
          )}

                    {/* Name & BD No */}
          <div className="flex flex-col gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Full Name <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => {
                  setFullName(e.target.value);
                  if (validationError) setValidationError('');
                }}
                placeholder=""
                className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-semibold text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Surname <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (validationError) setValidationError('');
                  }}
                  placeholder=""
                  className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-semibold text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  BD No <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={bdNo}
                  onChange={(e) => {
                    setBdNo(e.target.value);
                    if (validationError) setValidationError('');
                  }}
                  placeholder=""
                  className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-mono font-bold text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>
          </div>

          {/* Rank & Trade */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Rank <span className="text-red-500">*</span>
              </label>
              <select
                value={rank}
                onChange={(e) => {
                  setRank(e.target.value as any);
                  if (validationError) setValidationError('');
                }}
                className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-semibold text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
              >
                <option value="" disabled>Select Rank</option>
                {ranksList.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Trade <span className="text-red-500">*</span>
              </label>
              <select
                value={trade}
                onChange={(e) => {
                  setTrade(e.target.value);
                  if (validationError) setValidationError('');
                }}
                className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-semibold text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
              >
                <option value="" disabled>Select Trade</option>
                {availableTrades.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
                <option value="__CUSTOM__" className="font-bold text-emerald-600 dark:text-emerald-400">
                  Custom
                </option>
              </select>
              {trade === '__CUSTOM__' && (
                <input
                  type="text"
                  value={customTrade}
                  onChange={(e) => {
                    setCustomTrade(e.target.value);
                    if (validationError) setValidationError('');
                  }}
                  onBlur={() => {
                    if (customTrade.trim()) {
                      const saved = customTrade.trim();
                      const nextTrades = addCustomTradeToList(saved);
                      setAvailableTrades(nextTrades);
                      setTrade(saved);
                      setCustomTrade('');
                    }
                  }}
                  placeholder="Type custom trade name..."
                  className="mt-2 w-full px-3.5 py-2 bg-white dark:bg-slate-900 border border-emerald-500 rounded-xl text-sm font-semibold text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
                />
              )}
            </div>
          </div>

          {/* Seniority Order Setting (Synced with Cloud Biodata Register) */}
          {variant === 'biodata' && rank && (
            <div className="p-3.5 bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/80 rounded-xl space-y-2">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-bold text-emerald-900 dark:text-emerald-200">
                  Seniority / জ্যেষ্ঠতা নম্বর ({rank})
                </label>
                <div className="flex items-center space-x-1.5">
                  <span className="text-[10px] font-mono font-bold bg-indigo-100 dark:bg-indigo-950/80 text-indigo-900 dark:text-indigo-200 px-2 py-0.5 rounded-md border border-indigo-300 dark:border-indigo-700">
                    {rank || 'Rank'} Range: #{rankRange.minSeniority} - #{rankRange.maxSeniority}
                  </span>
                  {airmanToEdit && (
                    <span className="text-[10px] font-mono font-bold bg-emerald-200/70 dark:bg-emerald-900/80 text-emerald-900 dark:text-emerald-200 px-2 py-0.5 rounded-md border border-emerald-300 dark:border-emerald-700">
                      Current: #{airmanToEdit.seniority !== undefined ? airmanToEdit.seniority : 'Auto (BD No)'}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center space-x-2">
                <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center font-mono font-bold text-sm shrink-0">
                  #
                </div>
                <input
                  type="number"
                  min="1"
                  max={existingAirmen?.length || 999}
                  value={seniority}
                  onChange={(e) => setSeniority(e.target.value === '' ? '' : Math.max(1, Number(e.target.value)))}
                  placeholder={`e.g. 1 (seniormost of ${rank || 'rank'}) or #${rankRange.minSeniority}`}
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-800 border border-emerald-300 dark:border-emerald-700 rounded-lg text-sm font-black text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500 font-mono"
                />
              </div>

              {/* Dynamic feedback showing resolved position */}
              {targetResolved && (
                <div className="text-[11px] font-bold text-emerald-900 dark:text-emerald-200 bg-emerald-100/90 dark:bg-emerald-900/50 px-2.5 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-700 flex items-center space-x-2">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                  <span>
                    লক্ষ্য ক্রম: <strong>#{targetResolved.resolvedSeniority}</strong> ({rank}-এর {targetResolved.relativeRankIndex === 1 ? '১ম (জ্যেষ্ঠতম)' : `${targetResolved.relativeRankIndex}তম`} ব্যক্তি হিসেবে নির্ধারিত হবে)
                  </span>
                </div>
              )}

              <p className="text-[11px] text-emerald-800 dark:text-emerald-300 leading-tight font-medium">
                পদোন্নতির তারিখ বা ব্যাচ জ্যেষ্ঠতা অনুসারে ম্যানুয়ালি ক্রম পরিবর্তন করা যায়। পরিবর্তন সরাসরি ক্লাউড ডাটাবেজে আপডেট হবে।
              </p>
            </div>
          )}

          {/* Flight & Mobile */}
          <div className={`grid grid-cols-1 ${officeHasFlights ? 'sm:grid-cols-2' : ''} gap-4`}>
            {officeHasFlights && (
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Flight {!(airmanToEdit && !airmanToEdit.flightName) && <span className="text-red-500">*</span>}
                </label>
                <select
                  value={flightName}
                  required={!(airmanToEdit && !airmanToEdit.flightName)}
                  onChange={(e) => {
                    setFlightName(e.target.value as any);
                    if (validationError) setValidationError('');
                  }}
                  className={`w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border rounded-xl text-sm font-semibold text-slate-900 dark:text-white focus:outline-none cursor-pointer ${!flightName ? 'border-amber-400 bg-amber-50/40' : 'border-slate-300 dark:border-slate-700'}`}
                >
                  <option value="" disabled={!(airmanToEdit && !airmanToEdit.flightName)}>
                    {airmanToEdit && !airmanToEdit.flightName ? '-- No Flight --' : '-- Select Flight --'}
                  </option>
                  <option value="Avionics">Avionics Flight</option>
                  <option value="Mechanics">Mechanics Flight</option>
                  <option value="GCS">GCS Flight</option>
                  <option value="Admin">Admin Flight</option>
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                Mobile Number <span className="text-red-500">*</span>
              </label>
              <input
                type="tel"
                inputMode="numeric"
                maxLength={11}
                required
                value={mobileNo}
                onChange={(e) => {
                  setMobileNo(e.target.value.replace(/[^0-9]/g, '').slice(0, 11));
                  if (validationError) setValidationError('');
                }}
                placeholder="01XXXXXXXXX"
                className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-mono font-semibold text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
              />
            </div>
          </div>

          {/* Gmail Address field */}
          <div className="bg-slate-50 dark:bg-slate-800/50 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700/80 space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center space-x-1.5">
                <Mail className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>Email Address / ইমেইল এড্রেস</span>
              </label>
              <span className="text-[10px] font-bold text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700">
                Contact Info
              </span>
            </div>
            <div className="relative flex items-center">
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="airman.name@gmail.com"
                className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-xl text-sm font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500 placeholder:text-slate-400 placeholder:font-normal font-mono"
              />
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-tight">
              সদস্যের অফিসিয়াল বা ব্যক্তিগত যোগাযোগের ইমেইল ঠিকানা।
            </p>
          </div>

          {/* Blood Group */}
          {variant === 'biodata' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Blood Group
                </label>
                <select
                  value={bloodGroup}
                  onChange={(e) => setBloodGroup(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-semibold text-slate-900 dark:text-white focus:outline-hidden cursor-pointer"
                >
                  <option value="">-- Select --</option>
                  <option value="A+">A+</option>
                  <option value="A-">A-</option>
                  <option value="B+">B+</option>
                  <option value="B-">B-</option>
                  <option value="O+">O+</option>
                  <option value="O-">O-</option>
                  <option value="AB+">AB+</option>
                  <option value="AB-">AB-</option>
                </select>
              </div>
            </div>
          )}

          {/* Permanent Address */}
          {variant === 'biodata' && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                  Permanent Address <span className="text-slate-400 font-normal">(Optional)</span>
                </label>
                <div className="flex bg-slate-100 dark:bg-slate-800/80 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700/50">
                  <button
                    type="button"
                    onClick={() => setIsAddressPreset(false)}
                    className={`px-2.5 py-1 text-[10px] font-bold rounded-md transition-colors ${!isAddressPreset ? 'bg-white dark:bg-slate-600 text-slate-800 dark:text-slate-200 shadow-xs' : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'}`}
                  >
                    Standard
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsAddressPreset(true)}
                    className={`px-2.5 py-1 text-[10px] font-bold rounded-md transition-colors ${isAddressPreset ? 'bg-white dark:bg-slate-600 text-emerald-600 dark:text-emerald-400 shadow-xs' : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'}`}
                  >
                    Preset
                  </button>
                </div>
              </div>
              
              {isAddressPreset ? (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-500 dark:text-slate-400 mb-1">Vill</label>
                    <input
                      type="text"
                      value={addrVill}
                      onChange={(e) => setAddrVill(e.target.value)}
                      placeholder="Village Name"
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-semibold text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-500 dark:text-slate-400 mb-1">Post Office</label>
                    <input
                      type="text"
                      value={addrPO}
                      onChange={(e) => setAddrPO(e.target.value)}
                      placeholder="Post Office"
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-semibold text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-500 dark:text-slate-400 mb-1">Police Station</label>
                    <input
                      type="text"
                      value={addrPS}
                      onChange={(e) => setAddrPS(e.target.value)}
                      placeholder="Police Station"
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-semibold text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-500 dark:text-slate-400 mb-1">District</label>
                    <input
                      type="text"
                      value={addrDist}
                      onChange={(e) => setAddrDist(e.target.value)}
                      placeholder="District Name"
                      className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-semibold text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                </div>
              ) : (
                <textarea
                  value={permanentAddress}
                  onChange={(e) => setPermanentAddress(e.target.value)}
                  placeholder="Village, Post Office, Police Station, District"
                  className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-semibold text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-emerald-500 min-h-[80px]"
                />
              )}
            </div>
          )}

          {/* Address Configuration (L/In vs L/Out) */}
          <div className="p-4 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 rounded-2xl space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center space-x-1.5">
                <MapPin className="w-3.5 h-3.5 text-emerald-500" />
                <span>{variant === 'biodata' ? 'Living Status & Present Address' : 'Living Status & Address'}</span>
              </label>
              <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">Official Accommodation</span>
            </div>

            {/* Living Type Buttons: L/In vs L/Out */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setLivingType('L_IN');
                  if (/qtr|quarter/i.test(blockNo) || /^[.\-\s]+$/.test(blockNo)) {
                    setBlockNo('');
                  }
                }}
                className={`py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center space-x-1.5 transition-all cursor-pointer ${
                  livingType === 'L_IN'
                    ? 'bg-emerald-600 text-white shadow-xs border-transparent'
                    : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/70'
                }`}
              >
                <Building2 className="w-3.5 h-3.5" />
                <span>Living In (L/In)</span>
              </button>

              <button
                type="button"
                onClick={() => setLivingType('L_OUT')}
                className={`py-2 px-3 rounded-xl text-xs font-bold flex items-center justify-center space-x-1.5 transition-all cursor-pointer ${
                  livingType === 'L_OUT'
                    ? 'bg-emerald-600 text-white shadow-xs border-transparent'
                    : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/70'
                }`}
              >
                <Home className="w-3.5 h-3.5" />
                <span>Living Out (L/Out)</span>
              </button>
            </div>

            {/* Sub-inputs based on living type */}
            {livingType === 'L_IN' ? (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                    {isSgtOrAbove(rank) ? "Sgt's Mess" : "Airmen's Mess"}{' '}
                    <span className="text-[10px] font-normal text-slate-400">
                      (Leave blank for "{isSgtOrAbove(rank) ? "Sgt's Mess" : "Airmen's Mess"}" only)
                    </span>
                  </label>
                  <div className="flex items-center w-full px-3 py-2 bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl focus-within:ring-2 focus-within:ring-emerald-500">
                    <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 mr-2 whitespace-nowrap">Block No:</span>
                    <input
                      type="text"
                      value={blockNo}
                      onChange={(e) => {
                        setBlockNo(e.target.value);
                        if (validationError) setValidationError('');
                      }}
                      placeholder={isSgtOrAbove(rank) ? "Optional (Blank = Sgt's Mess)" : "Optional"}
                      className="flex-1 bg-transparent text-xs font-semibold text-slate-900 dark:text-white focus:outline-hidden"
                    />
                  </div>
                </div>
              </div>
            ) : livingType === 'L_OUT' ? (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-2.5">
                <div className="flex items-center space-x-4">
                  <label className="flex items-center space-x-1.5 text-xs text-slate-700 dark:text-slate-300 font-semibold cursor-pointer">
                    <input
                      type="radio"
                      name="livingOutType"
                      checked={livingOutType === 'QUARTER'}
                      onChange={() => setLivingOutType('QUARTER')}
                      className="text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>Service Quarter (Inside Base)</span>
                  </label>

                  <label className="flex items-center space-x-1.5 text-xs text-slate-700 dark:text-slate-300 font-semibold cursor-pointer">
                    <input
                      type="radio"
                      name="livingOutType"
                      checked={livingOutType === 'OUTSIDE_BASE'}
                      onChange={() => setLivingOutType('OUTSIDE_BASE')}
                      className="text-emerald-600 focus:ring-emerald-500"
                    />
                    <span>Outside Base</span>
                  </label>
                </div>

                {livingOutType === 'QUARTER' ? (
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Quarter No: <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={svcQtrNo}
                      onChange={(e) => {
                        setSvcQtrNo(e.target.value);
                        if (validationError) setValidationError('');
                      }}
                      placeholder="e.g. 12 or 35/07"
                      className="w-full px-3 py-2 bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl text-xs font-semibold text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">
                      Outside Residence Address / Location <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      required
                      value={outsideAddress}
                      onChange={(e) => {
                        setOutsideAddress(e.target.value);
                        if (validationError) setValidationError('');
                      }}
                      placeholder=""
                      className="w-full px-3 py-2 bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-xl text-xs font-semibold text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                )}
              </div>
            ) : null}
          </div>

          {/* Unit Joining & Posting Out Dates */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                {variant === 'biodata' ? 'Dt of Posting' : 'Date Joined Unit'} <span className="text-slate-400 font-normal">(Optional)</span>
              </label>
              <div className="relative flex items-center">
                <input
                  type="date"
                  value={dateJoined}
                  onChange={(e) => setDateJoined(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-semibold text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-emerald-500 pr-10"
                />
                {dateJoined && (
                  <button
                    type="button"
                    onClick={(e) => { e.preventDefault(); setDateJoined(''); }}
                    className="absolute right-2 p-1.5 text-slate-400 hover:text-red-500 rounded-full hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
                    title="Clear Date"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                {variant === 'biodata' ? 'Dt of Leaving' : 'Date Left Unit'} <span className="text-slate-400 font-normal">(Optional)</span>
              </label>
              <div className="relative flex items-center">
                <input
                  type="date"
                  value={dateLeft}
                  onChange={(e) => {
                    setDateLeft(e.target.value);
                    if (e.target.value && !leaveReason) {
                      setLeaveReason('Posted Out'); // Default selection
                    }
                  }}
                  className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-semibold text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-emerald-500 pr-10"
                />
                {dateLeft && (
                  <button
                    type="button"
                    onClick={(e) => { e.preventDefault(); setDateLeft(''); }}
                    className="absolute right-2 p-1.5 text-slate-400 hover:text-red-500 rounded-full hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
                    title="Clear Date"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
            {dateLeft && (
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Reason <span className="text-red-500">*</span>
                </label>
                <div className="space-y-2">
                  <select
                    value={leaveReason === 'Custom' || (leaveReason && !['Posted Out', 'Retired', 'Dismissed'].includes(leaveReason)) ? 'Custom' : leaveReason}
                    onChange={(e) => {
                      setLeaveReason(e.target.value);
                      if (e.target.value !== 'Custom') {
                        setCustomLeaveReason('');
                      }
                      if (validationError) setValidationError('');
                    }}
                    className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-semibold text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value="" disabled>Select Reason</option>
                    <option value="Posted Out">Posted Out</option>
                    <option value="Retired">Retired</option>
                    <option value="Dismissed">Dismissed</option>
                    <option value="Custom">Custom...</option>
                  </select>
                  
                  {(leaveReason === 'Custom' || (leaveReason && !['Posted Out', 'Retired', 'Dismissed'].includes(leaveReason) && leaveReason !== 'Custom')) && (
                    <input
                      type="text"
                      placeholder=""
                      value={customLeaveReason}
                      onChange={(e) => {
                        setCustomLeaveReason(e.target.value);
                        if (validationError) setValidationError('');
                      }}
                      className="w-full px-3.5 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm font-semibold text-slate-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
                    />
                  )}
                </div>
              </div>
            )}
          </div>

          

          {/* Modal Footer Buttons */}
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
            <div>
              {canRemoveAirman && (
                <button
                  type="button"
                  onClick={() => setShowRemoveConfirm(true)}
                  className="px-3.5 py-2.5 bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-600 dark:text-red-400 font-bold text-xs rounded-xl flex items-center space-x-1.5 transition-all cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Remove</span>
                </button>
              )}
            </div>
            <div className="flex items-center space-x-3">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-bold text-xs rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-xs flex items-center space-x-1.5 transition-all cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>{airmanToEdit ? 'Update Airman' : `Add to ${variant === 'biodata' ? 'Biodata Register' : 'Nominal Roll'}`}</span>
              </button>
            </div>
          </div>
        </form>
      </div>

      {/* Remove Confirmation Popup Modal */}
      {showRemoveConfirm && airmanToEdit && (
        <div className="fixed inset-0 z-60 flex items-center justify-center bg-slate-950/80 backdrop-blur-xs p-4 animate-fadeIn">
          <div className="bg-white dark:bg-slate-900 rounded-2xl p-6 max-w-sm w-full shadow-2xl border border-red-200 dark:border-red-900/50 space-y-4">
            <div className="flex items-start space-x-3">
              <div className="w-10 h-10 rounded-xl bg-red-500/15 border border-red-500/30 text-red-500 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Remove Airman?
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  Are you sure you want to completely remove{' '}
                  <strong className="text-slate-900 dark:text-white">
                    {airmanToEdit.rank} {airmanToEdit.fullName || airmanToEdit.name}
                  </strong>{' '}
                  (BD/{airmanToEdit.bdNo})? This action cannot be undone.
                </p>
              </div>
            </div>
            <div className="flex gap-2.5 justify-end pt-2">
              <button
                type="button"
                onClick={() => setShowRemoveConfirm(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  if (onRemoveAirman) {
                    onRemoveAirman(airmanToEdit.id);
                  }
                  setShowRemoveConfirm(false);
                  onClose();
                }}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-red-600 hover:bg-red-500 text-white shadow-sm shadow-red-600/20 flex items-center space-x-1.5 transition-all cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Confirm Remove</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

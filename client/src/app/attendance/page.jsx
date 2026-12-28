'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import Sidebar from '../../components/layout/Sidebar';
import Header from '../../components/layout/Header';
import DateInputDMY from '../../components/common/DateInputDMY';
import { useAuth } from '../../context/AuthContext';
import { attendanceService } from '../../services/attendance.service';
import { userService } from '../../services/user.service';
import { isAdminUser, formatDateDMY } from '../../utils/crmStore';
import useBodyScrollLock from '../../hooks/useBodyScrollLock';
import './attendance.css';
import {
  Fingerprint,
  Users,
  UserCheck,
  UserX,
  Clock,
  AlertTriangle,
  RefreshCw,
  Wifi,
  WifiOff,
  Search,
  Calendar,
  FileSpreadsheet,
  Settings,
  Link2,
  CheckCircle2,
  XCircle,
  Eye,
  X,
  Sparkles,
  History,
  BarChart3,
  ShieldCheck,
  ChevronLeft,
  ChevronRight,
  Database,
  Calculator,
  LayoutGrid,
  List,
  ArrowRight,
  Briefcase,
  IndianRupee,
  TrendingUp,
  Award,
  MapPin,
  Camera,
  Navigation
} from 'lucide-react';

const formatINR = (amount) => {
  const num = Number(amount) || 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2
  }).format(num);
};

const formatIstTime = (isoOrDate) => {
  if (!isoOrDate) return '—';
  const d = new Date(isoOrDate);
  if (!Number.isFinite(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }).format(d);
};

const formatIstDateTime = (isoOrDate) => {
  if (!isoOrDate) return 'Never';
  const d = new Date(isoOrDate);
  if (!Number.isFinite(d.getTime())) return 'Never';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  }).format(d);
};

const formatDuration = (minutes = 0) => {
  const m = Math.max(0, Number(minutes) || 0);
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h === 0) return `${rem}m`;
  return `${h}h ${rem}m`;
};

const getTodayIstStr = () => {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
};

const WEEKDAY_LABELS = [
  { day: 1, label: 'Mon' },
  { day: 2, label: 'Tue' },
  { day: 3, label: 'Wed' },
  { day: 4, label: 'Thu' },
  { day: 5, label: 'Fri' },
  { day: 6, label: 'Sat' },
  { day: 0, label: 'Sun' }
];

export default function AttendancePage() {
  const { user, can, sidebarCollapsed } = useAuth();
  const isAdmin = isAdminUser(user);
  const canViewAttendance = isAdmin || can('attendance:view');
  const canEditAttendance = isAdmin || can('attendance:edit');
  const canTriggerSync = isAdmin || can('attendance:add') || can('attendance:edit');

  const todayIst = useMemo(() => getTodayIstStr(), []);
  const [curYear, curMonth] = useMemo(() => todayIst.split('-').map(Number), [todayIst]);

  const [activeTab, setActiveTab] = useState('today'); // 'today' | 'history' | 'monthly' | 'mapping'
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState({ type: '', text: '' });

  // Today State
  const [todayData, setTodayData] = useState([]);
  const [todayFieldVisits, setTodayFieldVisits] = useState([]);
  const [kpis, setKpis] = useState({
    totalEmployees: 0,
    presentEmployees: 0,
    absentEmployees: 0,
    lateArrivals: 0,
    missingPunches: 0,
    unmappedBiometricIds: 0
  });
  const [device, setDevice] = useState(null);
  const [todaySearch, setTodaySearch] = useState('');
  const [todayStatusFilter, setTodayStatusFilter] = useState('all');
  const [todayViewMode, setTodayViewMode] = useState('grid'); // 'grid' | 'table'

  // Day-by-Day Calendar State
  const [calendarEmpId, setCalendarEmpId] = useState('');

  // History State
  const [histStartDate, setHistStartDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 6);
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
  });
  const [histEndDate, setHistEndDate] = useState(todayIst);
  const [histSearch, setHistSearch] = useState('');
  const [histStatus, setHistStatus] = useState('all');
  const [histPage, setHistPage] = useState(1);
  const [histTotalPages, setHistTotalPages] = useState(1);
  const [histTotal, setHistTotal] = useState(0);
  const [historyRows, setHistoryRows] = useState([]);
  const [histLoading, setHistLoading] = useState(false);

  // Monthly State
  const [reportYear, setReportYear] = useState(curYear);
  const [reportMonth, setReportMonth] = useState(curMonth);
  const [monthlySearch, setMonthlySearch] = useState('');
  const [monthlyRows, setMonthlyRows] = useState([]);
  const [daysInMonth, setDaysInMonth] = useState(31);
  const [monthlyLoading, setMonthlyLoading] = useState(false);

  // Admin Mapping, Settings & Device Logs
  const [unmappedList, setUnmappedList] = useState([]);
  const [allUsers, setAllUsers] = useState([]);
  const [mappingSelection, setMappingSelection] = useState({});
  const [settingsForm, setSettingsForm] = useState({
    shiftStartTime: '09:30',
    shiftEndTime: '18:30',
    saturdayShortShiftEnabled: true,
    saturdayShiftStartTime: '10:00',
    saturdayShiftEndTime: '16:00',
    saturdayHalfDayThresholdMinutes: 180,
    lateGraceMinutes: 15,
    halfDayThresholdMinutes: 240,
    debounceSeconds: 120,
    workingDays: [1, 2, 3, 4, 5, 6],
    syncIntervalSeconds: 60,
    salaryBasis: 'working_days',
    halfDayDeductionPct: 50,
    fullDayDeductionPct: 100,
    lateFreeCountPerMonth: 3,
    latePenaltyDeductionPct: 50,
    paidLeavesPerMonth: 0,
    freeHalfDaysPerMonth: 0,
    sundaySandwichEnabled: true
  });
  const [syncLogs, setSyncLogs] = useState([]);
  const [directLanEnabled, setDirectLanEnabled] = useState(false);

  // Per-Employee Individual Rules & Monthly Sheet / Kundli Modals
  const [selectedRuleEmployeeId, setSelectedRuleEmployeeId] = useState('company');
  const [selectedEmpHasCustomRules, setSelectedEmpHasCustomRules] = useState(false);
  const [selectedEmpSalary, setSelectedEmpSalary] = useState('');
  const [loadingRuleScope, setLoadingRuleScope] = useState(false);
  const [monthlySheetTarget, setMonthlySheetTarget] = useState(null);
  const [kundliTarget, setKundliTarget] = useState(null);

  // Historical Import State (Confirmation-Gated)
  const [histImportFrom, setHistImportFrom] = useState('');
  const [histImportTo, setHistImportTo] = useState('');
  const [histImportConfirm, setHistImportConfirm] = useState(false);
  const [importingHist, setImportingHist] = useState(false);

  // Sync / Test Action Spinners
  const [syncingNow, setSyncingNow] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [exporting, setExporting] = useState(false);

  // Raw Punches Detail Modal
  const [rawDayPunches, setRawDayPunches] = useState([]);
  const [loadingPunches, setLoadingPunches] = useState(false);

  // Field / Remote Sales Attendance State (Persistent Admin ON/OFF Access + Day-by-Day Camera & GPS)
  const [fieldStatus, setFieldStatus] = useState(null);
  const [fieldAccessList, setFieldAccessList] = useState([]);
  const [fieldAccessSearch, setFieldAccessSearch] = useState('');
  const [fieldAccessTogglingId, setFieldAccessTogglingId] = useState('');
  const [fieldModalOpen, setFieldModalOpen] = useState(false);
  const [fieldPunchType, setFieldPunchType] = useState('IN');
  const [fieldSelfieDataUrl, setFieldSelfieDataUrl] = useState('');
  const [fieldLocation, setFieldLocation] = useState(null);
  const [fieldLocationError, setFieldLocationError] = useState('');
  const [fieldCameraError, setFieldCameraError] = useState('');
  const [fieldCapturingLoc, setFieldCapturingLoc] = useState(false);
  const [fieldVisitNote, setFieldVisitNote] = useState('');
  const [submittingFieldPunch, setSubmittingFieldPunch] = useState(false);
  const [selfieLightbox, setSelfieLightbox] = useState(null);
  const [liveSharingAt, setLiveSharingAt] = useState(null);
  const [expandedMapId, setExpandedMapId] = useState('');
  const fieldVideoRef = useRef(null);
  const fieldStreamRef = useRef(null);
  const lastLivePingAtRef = useRef(0);

  useBodyScrollLock(Boolean(monthlySheetTarget || kundliTarget || fieldModalOpen || selfieLightbox));

  const showNotice = useCallback((type, text) => {
    setBanner({ type, text });
    setTimeout(() => {
      setBanner((curr) => (curr.text === text ? { type: '', text: '' } : curr));
    }, 6000);
  }, []);

  const loadFieldStatus = useCallback(async () => {
    try {
      const res = await attendanceService.getFieldPunchStatus();
      if (res?.success) {
        setFieldStatus(res.data || null);
      }
    } catch {
      // Optional field status failure does not block main biometric view
    }
  }, []);

  const loadToday = useCallback(async () => {
    try {
      const res = await attendanceService.getTodayAttendance();
      if (res?.success) {
        setTodayData(res.data || []);
        setTodayFieldVisits(res.fieldVisitsToday || []);
        setKpis(res.kpis || {});
        setDevice(res.device || null);
      }
    } catch (err) {
      showNotice('error', err.message || 'Failed to load today attendance.');
    } finally {
      setLoading(false);
    }
  }, [showNotice]);

  const loadHistory = useCallback(async (pageOverride = histPage) => {
    setHistLoading(true);
    try {
      const res = await attendanceService.getHistory({
        startDate: histStartDate,
        endDate: histEndDate,
        search: histSearch,
        status: histStatus,
        page: pageOverride,
        limit: 50
      });
      if (res?.success) {
        setHistoryRows(res.data || []);
        setHistTotal(res.total || 0);
        setHistTotalPages(res.pages || 1);
      }
    } catch (err) {
      showNotice('error', err.message || 'Failed to load attendance history.');
    } finally {
      setHistLoading(false);
    }
  }, [histStartDate, histEndDate, histSearch, histStatus, histPage, showNotice]);

  const loadMonthly = useCallback(async () => {
    setMonthlyLoading(true);
    try {
      const res = await attendanceService.getMonthlyReport({
        year: reportYear,
        month: reportMonth,
        search: monthlySearch
      });
      if (res?.success) {
        setMonthlyRows(res.data || []);
        setDaysInMonth(res.daysInMonth || 30);
      }
    } catch (err) {
      showNotice('error', err.message || 'Failed to load monthly attendance report.');
    } finally {
      setMonthlyLoading(false);
    }
  }, [reportYear, reportMonth, monthlySearch, showNotice]);

  const loadAdminConfig = useCallback(async () => {
    if (!canEditAttendance) return;
    try {
      const [unmapRes, setRes, devRes, usrRes, fieldAccessRes] = await Promise.all([
        attendanceService.getUnmappedIds(),
        attendanceService.getSettings(),
        attendanceService.getDeviceStatus(),
        userService.getStaffDirectory(),
        isAdmin ? attendanceService.getFieldAccessList().catch(() => null) : Promise.resolve(null)
      ]);

      if (unmapRes?.success) setUnmappedList(unmapRes.data || []);
      if (usrRes?.success) setAllUsers(usrRes.data || []);
      if (fieldAccessRes?.success) setFieldAccessList(fieldAccessRes.data || []);
      if (devRes?.success) {
        setDevice(devRes.device || null);
        setSyncLogs(devRes.recentLogs || []);
        setDirectLanEnabled(Boolean(devRes.directLanEnabled));
      }
      if (setRes?.success && setRes.data && selectedRuleEmployeeId === 'company') {
        const s = setRes.data;
        setSettingsForm({
          shiftStartTime: s.shiftStartTime || '09:30',
          shiftEndTime: s.shiftEndTime || '18:30',
          saturdayShortShiftEnabled: s.saturdayShortShiftEnabled !== false,
          saturdayShiftStartTime: s.saturdayShiftStartTime || '10:00',
          saturdayShiftEndTime: s.saturdayShiftEndTime || '16:00',
          saturdayHalfDayThresholdMinutes: s.saturdayHalfDayThresholdMinutes ?? 180,
          lateGraceMinutes: s.lateGraceMinutes ?? 15,
          halfDayThresholdMinutes: s.halfDayThresholdMinutes ?? 240,
          debounceSeconds: s.debounceSeconds ?? 120,
          workingDays: Array.isArray(s.workingDays) ? s.workingDays : [1, 2, 3, 4, 5, 6],
          syncIntervalSeconds: s.syncIntervalSeconds ?? 60,
          salaryBasis: s.salaryBasis === 'fixed_30_days' ? 'working_days' : (s.salaryBasis || 'working_days'),
          halfDayDeductionPct: s.halfDayDeductionPct ?? 50,
          fullDayDeductionPct: s.fullDayDeductionPct ?? 100,
          lateFreeCountPerMonth: s.lateFreeCountPerMonth ?? 3,
          latePenaltyDeductionPct: s.latePenaltyDeductionPct ?? 50,
          paidLeavesPerMonth: s.paidLeavesPerMonth ?? 0,
          freeHalfDaysPerMonth: s.freeHalfDaysPerMonth ?? 0,
          sundaySandwichEnabled: s.sundaySandwichEnabled !== false
        });
      }
    } catch (err) {
      showNotice('error', err.message || 'Failed to load attendance settings.');
    }
  }, [canEditAttendance, selectedRuleEmployeeId, showNotice]);

  const handleSelectRuleScope = async (targetScopeId) => {
    setSelectedRuleEmployeeId(targetScopeId);
    setLoadingRuleScope(true);
    try {
      if (targetScopeId === 'company') {
        setSelectedEmpHasCustomRules(false);
        setSelectedEmpSalary('');
        const setRes = await attendanceService.getSettings();
        if (setRes?.success && setRes.data) {
          const s = setRes.data;
          setSettingsForm((prev) => ({
            ...prev,
            shiftStartTime: s.shiftStartTime || '09:30',
            shiftEndTime: s.shiftEndTime || '18:30',
            saturdayShortShiftEnabled: s.saturdayShortShiftEnabled !== false,
            saturdayShiftStartTime: s.saturdayShiftStartTime || '10:00',
            saturdayShiftEndTime: s.saturdayShiftEndTime || '16:00',
            saturdayHalfDayThresholdMinutes: s.saturdayHalfDayThresholdMinutes ?? 180,
            lateGraceMinutes: s.lateGraceMinutes ?? 15,
            halfDayThresholdMinutes: s.halfDayThresholdMinutes ?? 240,
            debounceSeconds: s.debounceSeconds ?? 120,
            workingDays: Array.isArray(s.workingDays) ? s.workingDays : [1, 2, 3, 4, 5, 6],
            syncIntervalSeconds: s.syncIntervalSeconds ?? 60,
            salaryBasis: s.salaryBasis === 'fixed_30_days' ? 'working_days' : (s.salaryBasis || 'working_days'),
            halfDayDeductionPct: s.halfDayDeductionPct ?? 50,
            fullDayDeductionPct: s.fullDayDeductionPct ?? 100,
            lateFreeCountPerMonth: s.lateFreeCountPerMonth ?? 3,
            latePenaltyDeductionPct: s.latePenaltyDeductionPct ?? 50,
            paidLeavesPerMonth: s.paidLeavesPerMonth ?? 0,
            freeHalfDaysPerMonth: s.freeHalfDaysPerMonth ?? 0,
            sundaySandwichEnabled: s.sundaySandwichEnabled !== false
          }));
        }
      } else {
        const res = await attendanceService.getEmployeeRules(targetScopeId);
        if (res?.success && res.resolved) {
          const r = res.resolved;
          setSelectedEmpHasCustomRules(Boolean(res.employee?.attendanceOverrides?.enabled));
          setSelectedEmpSalary(
            Number(res.employee?.monthlySalary) > 0 ? String(res.employee.monthlySalary) : ''
          );
          setSettingsForm((prev) => ({
            ...prev,
            shiftStartTime: r.shiftStartTime || '09:30',
            shiftEndTime: r.shiftEndTime || '18:30',
            saturdayShortShiftEnabled: r.saturdayShortShiftEnabled !== false,
            saturdayShiftStartTime: r.saturdayShiftStartTime || '10:00',
            saturdayShiftEndTime: r.saturdayShiftEndTime || '16:00',
            saturdayHalfDayThresholdMinutes: r.saturdayHalfDayThresholdMinutes ?? 180,
            lateGraceMinutes: r.lateGraceMinutes ?? 15,
            halfDayThresholdMinutes: r.halfDayThresholdMinutes ?? 240,
            workingDays: Array.isArray(r.workingDays) ? r.workingDays : [1, 2, 3, 4, 5, 6],
            salaryBasis: r.salaryBasis === 'fixed_30_days' ? 'working_days' : (r.salaryBasis || 'working_days'),
            halfDayDeductionPct: r.halfDayDeductionPct ?? 50,
            fullDayDeductionPct: r.fullDayDeductionPct ?? 100,
            lateFreeCountPerMonth: r.lateFreeCountPerMonth ?? 3,
            latePenaltyDeductionPct: r.latePenaltyDeductionPct ?? 50,
            paidLeavesPerMonth: r.paidLeavesPerMonth ?? 0,
            freeHalfDaysPerMonth: r.freeHalfDaysPerMonth ?? 0,
            sundaySandwichEnabled: r.sundaySandwichEnabled !== false
          }));
        }
      }
    } catch (err) {
      showNotice('error', err.message || 'Failed to load individual employee rules.');
    } finally {
      setLoadingRuleScope(false);
    }
  };

  useEffect(() => {
    if (!user) return;
    if (canViewAttendance) {
      loadToday();
    } else {
      setLoading(false);
    }
    loadFieldStatus();
  }, [user, canViewAttendance, loadToday, loadFieldStatus]);

  useEffect(() => {
    return () => {
      if (fieldStreamRef.current) {
        fieldStreamRef.current.getTracks().forEach((t) => t.stop());
        fieldStreamRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!user || !canViewAttendance) return;
    if (activeTab === 'history') loadHistory(histPage);
    else if (activeTab === 'monthly' || activeTab === 'calendar') loadMonthly();
    else if (activeTab === 'mapping' && canEditAttendance) loadAdminConfig();
  }, [user, canViewAttendance, canEditAttendance, activeTab, histPage, loadHistory, loadMonthly, loadAdminConfig]);

  // Automatic background Live GPS ping for active field employees while CRM tab is open
  useEffect(() => {
    if (!user || !fieldStatus?.approvedForToday || !fieldStatus?.canLogVisitUpdate) {
      setLiveSharingAt(null);
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;

    let cancelled = false;
    const sendLivePing = async (pos) => {
      if (cancelled || !pos?.coords) return;
      const nowMs = Date.now();
      if (nowMs - lastLivePingAtRef.current < 25000) return;
      lastLivePingAtRef.current = nowMs;
      try {
        const res = await attendanceService.updateFieldLiveLocation({
          latitude: Number(pos.coords.latitude.toFixed(6)),
          longitude: Number(pos.coords.longitude.toFixed(6))
        });
        if (!cancelled && res?.success) {
          setLiveSharingAt(res.data?.updatedAt || new Date().toISOString());
        }
      } catch {
        // Silent background retry on next interval
      }
    };

    const requestAndSend = () => {
      navigator.geolocation.getCurrentPosition(
        sendLivePing,
        () => {
          navigator.geolocation.getCurrentPosition(
            sendLivePing,
            () => {},
            { enableHighAccuracy: false, timeout: 10000, maximumAge: 30000 }
          );
        },
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 15000 }
      );
    };

    requestAndSend();
    const watchId = navigator.geolocation.watchPosition(
      sendLivePing,
      () => {},
      { enableHighAccuracy: false, maximumAge: 15000, timeout: 15000 }
    );
    const intervalId = setInterval(requestAndSend, 30000);

    return () => {
      cancelled = true;
      navigator.geolocation.clearWatch(watchId);
      clearInterval(intervalId);
    };
  }, [user, fieldStatus?.approvedForToday, fieldStatus?.canLogVisitUpdate]);

  // Admin Today view silently auto-refreshes every 30s when field employees are active
  useEffect(() => {
    if (!isAdmin || activeTab !== 'today') return;
    const hasActiveField = todayFieldVisits.some((fv) => fv.liveLocation?.activeTracking);
    if (!hasActiveField) return;
    const timerId = setInterval(() => {
      loadToday();
    }, 30000);
    return () => clearInterval(timerId);
  }, [isAdmin, activeTab, todayFieldVisits, loadToday]);

  const handleSyncNow = async () => {
    setSyncingNow(true);
    try {
      const res = await attendanceService.syncNow();
      showNotice('success', res.message || 'Sync triggered.');
      await loadToday();
      if (activeTab === 'mapping') await loadAdminConfig();
      if (activeTab === 'history') await loadHistory(histPage);
      if (activeTab === 'monthly') await loadMonthly();
    } catch (err) {
      showNotice('error', err.message || 'Sync failed.');
    } finally {
      setSyncingNow(false);
    }
  };

  const handleTestConnection = async () => {
    setTestingConn(true);
    try {
      const res = await attendanceService.testDeviceConnection();
      showNotice(res.success ? 'success' : 'error', res.message || 'Connection test finished.');
      await loadToday();
      if (activeTab === 'mapping') await loadAdminConfig();
    } catch (err) {
      showNotice('error', err.message || 'Connection test failed.');
    } finally {
      setTestingConn(false);
    }
  };

  const handleOpenEmployeeCalendar = (employeeId) => {
    setCalendarEmpId(String(employeeId));
    setActiveTab('calendar');
  };

  const handleOpenKundli = async ({ emp, dateStr, dayNumber = null, dayObj = null, deduction = null }) => {
    const targetEmpId = String(emp?.employeeId || dateStr?.employeeId || '');
    const targetDateStr = typeof dateStr === 'string' ? dateStr : emp?.dateStr;
    const monthlyEmp = monthlyRows.find((m) => String(m.employeeId) === targetEmpId) || null;
    const resolvedEmp = monthlyEmp ? { ...monthlyEmp, ...(emp || {}) } : (emp || {});
    const resolvedDayNum = dayNumber || (targetDateStr ? Number(String(targetDateStr).split('-')[2]) : null);
    const normalizedDayObj =
      dayObj ||
      (resolvedDayNum && monthlyEmp?.days?.[resolvedDayNum]) ||
      (emp
        ? {
            status: emp.status || '—',
            firstInAt: emp.firstInAt || null,
            lastOutAt: emp.lastOutAt || null,
            workingMinutes: emp.workingMinutes ?? emp.totalWorkingMinutes ?? 0,
            isLate: Boolean(emp.isLate),
            lateByMinutes: emp.lateByMinutes || 0
          }
        : null);
    const resolvedDeduction =
      deduction || (resolvedDayNum && monthlyEmp?.payroll?.dayDeductions?.[resolvedDayNum]) || null;

    setKundliTarget({
      emp: resolvedEmp,
      dateStr: targetDateStr,
      dayNumber: resolvedDayNum,
      dayObj: normalizedDayObj,
      deduction: resolvedDeduction
    });
    setRawDayPunches([]);
    if (!targetEmpId || !targetDateStr) return;

    const st = normalizedDayObj?.status || emp?.status;
    if (st === 'Upcoming' || st === 'WeekOff') {
      setLoadingPunches(false);
      return;
    }

    setLoadingPunches(true);
    try {
      const res = await attendanceService.getEmployeeDayPunches(targetEmpId, targetDateStr);
      if (res?.success) {
        const punchesList = res.data || [];
        setRawDayPunches(punchesList);
        if (punchesList.length > 0) {
          setKundliTarget((curr) => {
            if (!curr) return curr;
            const prevDay = curr.dayObj || {};
            return {
              ...curr,
              dayObj: {
                ...prevDay,
                firstInAt: prevDay.firstInAt || punchesList[0].punchedAt,
                lastOutAt: prevDay.lastOutAt || (punchesList.length >= 2 ? punchesList[punchesList.length - 1].punchedAt : null)
              }
            };
          });
        }
      }
    } catch {
      setRawDayPunches([]);
    } finally {
      setLoadingPunches(false);
    }
  };

  const handleMapBiometricId = async (biometricId, deviceId = 'k45-main') => {
    const employeeId = mappingSelection[biometricId];
    if (!employeeId) {
      showNotice('error', `Select an employee first to map Biometric ID ${biometricId}.`);
      return;
    }
    try {
      const res = await attendanceService.mapEmployee({ employeeId, biometricId, deviceId });
      showNotice('success', `${res.message} (${res.summariesRecalculated || 0} daily summaries updated)`);
      await Promise.all([loadToday(), loadAdminConfig()]);
    } catch (err) {
      showNotice('error', err.message || 'Mapping failed.');
    }
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      if (selectedRuleEmployeeId !== 'company' && isAdmin) {
        const empPayload = {
          monthlySalary: selectedEmpSalary === '' ? 0 : Math.max(0, Number(selectedEmpSalary) || 0),
          shiftStartTime: settingsForm.shiftStartTime,
          shiftEndTime: settingsForm.shiftEndTime,
          saturdayShortShiftEnabled: Boolean(settingsForm.saturdayShortShiftEnabled),
          saturdayShiftStartTime: settingsForm.saturdayShiftStartTime || '10:00',
          saturdayShiftEndTime: settingsForm.saturdayShiftEndTime || '16:00',
          saturdayHalfDayThresholdMinutes: Math.max(30, Number(settingsForm.saturdayHalfDayThresholdMinutes) || 180),
          lateGraceMinutes: Number(settingsForm.lateGraceMinutes) || 0,
          halfDayThresholdMinutes: Number(settingsForm.halfDayThresholdMinutes) || 240,
          workingDays: settingsForm.workingDays,
          salaryBasis: 'working_days',
          halfDayDeductionPct: Math.max(0, Number(settingsForm.halfDayDeductionPct) || 0),
          fullDayDeductionPct: Math.max(0, Number(settingsForm.fullDayDeductionPct) || 0),
          lateFreeCountPerMonth: Math.max(0, Number(settingsForm.lateFreeCountPerMonth) ?? 3),
          latePenaltyDeductionPct: Math.max(0, Number(settingsForm.latePenaltyDeductionPct) ?? 50),
          paidLeavesPerMonth: Math.max(0, Number(settingsForm.paidLeavesPerMonth) || 0),
          freeHalfDaysPerMonth: Math.max(0, Number(settingsForm.freeHalfDaysPerMonth) || 0),
          sundaySandwichEnabled: Boolean(settingsForm.sundaySandwichEnabled)
        };
        const res = await attendanceService.updateEmployeeRules(selectedRuleEmployeeId, empPayload);
        if (res?.success) {
          setSelectedEmpHasCustomRules(true);
          showNotice('success', res.message || 'Individual employee rules saved & recalculated.');
          await Promise.all([loadToday(), loadMonthly()]);
        }
      } else {
        const payload = {
          shiftStartTime: settingsForm.shiftStartTime,
          shiftEndTime: settingsForm.shiftEndTime,
          saturdayShortShiftEnabled: Boolean(settingsForm.saturdayShortShiftEnabled),
          saturdayShiftStartTime: settingsForm.saturdayShiftStartTime || '10:00',
          saturdayShiftEndTime: settingsForm.saturdayShiftEndTime || '16:00',
          saturdayHalfDayThresholdMinutes: Math.max(30, Number(settingsForm.saturdayHalfDayThresholdMinutes) || 180),
          lateGraceMinutes: Number(settingsForm.lateGraceMinutes) || 0,
          halfDayThresholdMinutes: Number(settingsForm.halfDayThresholdMinutes) || 240,
          debounceSeconds: Number(settingsForm.debounceSeconds) || 0,
          workingDays: settingsForm.workingDays,
          breakMode: 'none',
          punchCodeStrategy: 'chronological_first_in_last_out',
          syncIntervalSeconds: Math.max(15, Number(settingsForm.syncIntervalSeconds) || 60),
          salaryBasis: 'working_days',
          halfDayDeductionPct: Math.max(0, Number(settingsForm.halfDayDeductionPct) || 0),
          fullDayDeductionPct: Math.max(0, Number(settingsForm.fullDayDeductionPct) || 0),
          lateFreeCountPerMonth: Math.max(0, Number(settingsForm.lateFreeCountPerMonth) ?? 3),
          latePenaltyDeductionPct: Math.max(0, Number(settingsForm.latePenaltyDeductionPct) ?? 50),
          paidLeavesPerMonth: Math.max(0, Number(settingsForm.paidLeavesPerMonth) || 0),
          freeHalfDaysPerMonth: Math.max(0, Number(settingsForm.freeHalfDaysPerMonth) || 0),
          consecutiveLeaveThresholdDays: 0,
          consecutiveLeaveDeductionPct: Math.max(100, Number(settingsForm.fullDayDeductionPct) || 100),
          consecutiveLeaveApplyMode: 'all_streak_days',
          sundaySandwichEnabled: Boolean(settingsForm.sundaySandwichEnabled),
          recalculateRecent: true
        };
        const res = await attendanceService.updateSettings(payload);
        if (res?.success) {
          showNotice('success', 'Company default rules saved and recent summaries recalculated.');
          await Promise.all([loadToday(), loadMonthly()]);
        }
      }
    } catch (err) {
      showNotice('error', err.message || 'Failed to save settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleResetEmployeeRules = async () => {
    if (selectedRuleEmployeeId === 'company' || !isAdmin) return;
    setSavingSettings(true);
    try {
      const res = await attendanceService.updateEmployeeRules(selectedRuleEmployeeId, { resetToDefault: true });
      if (res?.success) {
        showNotice('success', res.message || 'Employee reset to Company Default rules.');
        await handleSelectRuleScope(selectedRuleEmployeeId);
        await Promise.all([loadToday(), loadMonthly()]);
      }
    } catch (err) {
      showNotice('error', err.message || 'Failed to reset employee rules.');
    } finally {
      setSavingSettings(false);
    }
  };

  const stopFieldCamera = useCallback(() => {
    if (fieldStreamRef.current) {
      fieldStreamRef.current.getTracks().forEach((t) => t.stop());
      fieldStreamRef.current = null;
    }
    if (fieldVideoRef.current) {
      fieldVideoRef.current.srcObject = null;
    }
  }, []);

  const startFieldCamera = useCallback(async () => {
    setFieldCameraError('');
    stopFieldCamera();
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setFieldCameraError('Live camera access requires a modern browser on HTTPS or localhost.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false
      });
      fieldStreamRef.current = stream;
      if (fieldVideoRef.current) {
        fieldVideoRef.current.srcObject = stream;
        await fieldVideoRef.current.play().catch(() => {});
      }
    } catch {
      setFieldCameraError('Camera permission denied. Allow browser camera access to take a live selfie.');
    }
  }, [stopFieldCamera]);

  const fetchHighAccuracyGps = useCallback(() => {
    setFieldLocationError('');
    setFieldCapturingLoc(true);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setFieldCapturingLoc(false);
      setFieldLocationError('GPS geolocation is not supported on this device/browser.');
      return;
    }

    const onSuccess = (pos) => {
      setFieldLocation({
        latitude: Number(pos.coords.latitude.toFixed(6)),
        longitude: Number(pos.coords.longitude.toFixed(6)),
        accuracyMeters: Math.round(pos.coords.accuracy || 0)
      });
      setFieldLocationError('');
      setFieldCapturingLoc(false);
    };

    const onFallbackError = (err) => {
      setFieldCapturingLoc(false);
      setFieldLocation(null);
      if (err?.code === 1) {
        setFieldLocationError('Location blocked by browser. Click the lock/tune icon beside the URL, set Location = Allow, and click Refresh GPS.');
      } else {
        setFieldLocationError('Could not detect GPS/Wi-Fi location on this device. Enable Location Services in system settings and click Refresh GPS.');
      }
    };

    navigator.geolocation.getCurrentPosition(
      onSuccess,
      (err) => {
        if (err?.code === 1) {
          onFallbackError(err);
          return;
        }
        // Fallback for Windows laptops / indoor browsers where strict GPS times out
        navigator.geolocation.getCurrentPosition(
          onSuccess,
          onFallbackError,
          { enableHighAccuracy: false, timeout: 10000, maximumAge: 30000 }
        );
      },
      { enableHighAccuracy: true, timeout: 7000, maximumAge: 0 }
    );
  }, []);

  const openFieldPunchModal = useCallback((actionType) => {
    const normalized = actionType === 'OUT' ? 'OUT' : (actionType === 'VISIT_LOG' ? 'VISIT_LOG' : 'IN');
    setFieldPunchType(normalized);
    setFieldSelfieDataUrl('');
    setFieldLocation(null);
    setFieldVisitNote('');
    setFieldModalOpen(true);
    setTimeout(() => {
      startFieldCamera();
      fetchHighAccuracyGps();
    }, 80);
  }, [startFieldCamera, fetchHighAccuracyGps]);

  const closeFieldPunchModal = useCallback(() => {
    stopFieldCamera();
    setFieldModalOpen(false);
  }, [stopFieldCamera]);

  const handleCaptureSelfie = () => {
    const video = fieldVideoRef.current;
    if (!video || video.readyState < 2) {
      setFieldCameraError('Camera stream is still warming up. Wait 1 second and try again.');
      return;
    }
    const targetW = 420;
    const ratio = video.videoHeight && video.videoWidth ? video.videoHeight / video.videoWidth : 0.75;
    const targetH = Math.round(targetW * ratio);
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, targetW, targetH);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
    setFieldSelfieDataUrl(dataUrl);
    stopFieldCamera();
  };

  const handleSubmitFieldPunch = async (e) => {
    e.preventDefault();
    if (!fieldSelfieDataUrl) {
      showNotice('error', 'Capture a live selfie photo using the camera first.');
      return;
    }
    if (!fieldLocation) {
      showNotice('error', 'High-accuracy GPS coordinates are required.');
      return;
    }
    if (fieldVisitNote.trim().length < 5) {
      showNotice('error', 'Enter Client / Site Visit Purpose (at least 5 characters).');
      return;
    }
    setSubmittingFieldPunch(true);
    try {
      const res = await attendanceService.submitFieldPunch({
        punchType: fieldPunchType,
        selfieDataUrl: fieldSelfieDataUrl,
        latitude: fieldLocation.latitude,
        longitude: fieldLocation.longitude,
        accuracyMeters: fieldLocation.accuracyMeters,
        visitNote: fieldVisitNote.trim()
      });
      if (res?.success) {
        closeFieldPunchModal();
        showNotice('success', res.message || 'Verified Field Attendance submitted.');
        await Promise.all([
          loadFieldStatus(),
          canViewAttendance ? loadToday() : Promise.resolve(),
          canViewAttendance ? loadMonthly() : Promise.resolve()
        ]);
      }
    } catch (err) {
      showNotice('error', err.message || 'Failed to submit Field Attendance.');
    } finally {
      setSubmittingFieldPunch(false);
    }
  };

  const handleToggleFieldAccess = async (empRow, nextEnabled) => {
    if (!isAdmin || !empRow?.employeeId) return;
    setFieldAccessTogglingId(empRow.employeeId);
    try {
      const res = await attendanceService.setFieldAccess(empRow.employeeId, {
        enabled: nextEnabled,
        allowToday: nextEnabled,
        note: nextEnabled ? 'Field attendance enabled by Admin' : ''
      });
      if (res?.success) {
        showNotice('success', res.message || 'Field access updated.');
        await Promise.all([loadAdminConfig(), loadToday(), loadFieldStatus()]);
      }
    } catch (err) {
      showNotice('error', err.message || 'Failed to update field access.');
    } finally {
      setFieldAccessTogglingId('');
    }
  };

  const handleToggleWorkingDay = (dayNum) => {
    setSettingsForm((prev) => {
      const exists = prev.workingDays.includes(dayNum);
      return {
        ...prev,
        workingDays: exists
          ? prev.workingDays.filter((d) => d !== dayNum)
          : [...prev.workingDays, dayNum]
      };
    });
  };

  const handleHistoricalImport = async () => {
    if (!histImportConfirm) {
      showNotice('error', 'Please check the confirmation checkbox before importing historical data.');
      return;
    }
    setImportingHist(true);
    try {
      const res = await attendanceService.triggerHistoricalImport({
        confirmHistoricalImport: true,
        fromDate: histImportFrom || null,
        toDate: histImportTo || null
      });
      showNotice('success', res.message || 'Historical import completed.');
      setHistImportConfirm(false);
      await Promise.all([loadToday(), loadAdminConfig()]);
    } catch (err) {
      showNotice('error', err.message || 'Historical import failed or requires office connector CLI.');
    } finally {
      setImportingHist(false);
    }
  };

  const handleExportExcel = async (mode = 'monthly') => {
    setExporting(true);
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.utils.book_new();

      if (mode === 'monthly') {
        const sheetRows = monthlyRows.map((emp) => {
          const perf = emp.performance || {};
          const base = {
            'Employee Name': emp.name,
            'Department': emp.department,
            'Biometric ID': emp.biometricId || 'Unmapped',
            'Regularity (%)': `${perf.regularityPct ?? 0}%`,
            'On-Time Punctuality (%)': `${perf.punctualityPct ?? 0}%`,
            'Present Days': emp.presentDays,
            'Half Days': emp.halfDays,
            'Absent Days': emp.absentDays,
            'Late Arrivals': emp.lateDays,
            'Missing Punches': emp.missingPunchDays,
            'Total Working Hours': formatDuration(emp.totalWorkingMinutes),
            'Avg Hours / Day': formatDuration(perf.avgDailyMinutes || 0),
            'Extra Stay Days (> Shift End)': perf.overtimeDays || 0,
            'Extra Stay Duration': formatDuration(perf.totalOvertimeMinutes || 0)
          };
          if (isAdmin && emp.payroll) {
            base['Monthly Salary (INR)'] = emp.payroll.monthlySalary;
            base['Per Day Rate (INR)'] = emp.payroll.perDayRate;
            base['Half-Day Cut (INR)'] = emp.payroll.halfDayDeduction;
            base['Full-Day Absent Cut (INR)'] = (emp.payroll.fullDayAbsentDeduction || 0) + (emp.payroll.consecutiveLeaveDeduction || 0);
            base['Sunday Sandwich Cut (INR)'] = emp.payroll.sandwichSundayDeduction;
            base['Total Deduction (INR)'] = emp.payroll.totalDeduction;
            base['Net Payable Salary (INR)'] = emp.payroll.netPayableSalary;
          }
          for (let d = 1; d <= daysInMonth; d++) {
            const st = emp.days?.[d]?.status || '—';
            base[`Day ${d}`] =
              st === 'Present' ? (emp.days[d]?.isLate ? 'P (Late)' : 'P') :
              st === 'Half-Day' ? 'HD' :
              st === 'Missing Punch' ? 'MP' :
              st === 'Absent' ? 'A' :
              st === 'WeekOff' ? 'WO' : '—';
          }
          return base;
        });

        const ws = XLSX.utils.json_to_sheet(sheetRows);
        XLSX.utils.book_append_sheet(wb, ws, 'Monthly Attendance');
        XLSX.writeFile(wb, `Sanmora_Attendance_${reportYear}_${String(reportMonth).padStart(2, '0')}.xlsx`);
        showNotice('success', 'Monthly Excel report downloaded (.xlsx).');
      } else if (mode && typeof mode === 'object' && mode.employeeId) {
        const emp = mode;
        const dayRows = [];
        for (let d = 1; d <= daysInMonth; d++) {
          const dStr = `${reportYear}-${String(reportMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
          const dayObj = emp.days?.[d] || { status: '—' };
          const dowName = new Intl.DateTimeFormat('en-IN', {
            timeZone: 'Asia/Kolkata',
            weekday: 'short'
          }).format(new Date(`${dStr}T12:00:00+05:30`));
          const ded = emp.payroll?.dayDeductions?.[d];
          const row = {
            Date: formatDateDMY(dStr),
            Day: dowName,
            Status: dayObj.status || '—',
            'Punch-In (IST)': formatIstTime(dayObj.firstInAt),
            'Punch-Out (IST)': formatIstTime(dayObj.lastOutAt),
            'Working Hours': formatDuration(dayObj.workingMinutes),
            'Punctuality': dayObj.isLate ? `Late +${dayObj.lateByMinutes || 0}m` : (dayObj.firstInAt ? 'On Time' : '—'),
            'Extra Stay After Shift': dayObj.overtimeMinutes > 0 ? `+${formatDuration(dayObj.overtimeMinutes)} (after ${dayObj.shiftEndTime})` : '—'
          };
          if (isAdmin) {
            row['Salary Cut (INR)'] = ded?.amount || 0;
            row['Cut Reason'] = ded?.reason || '';
          }
          dayRows.push(row);
        }
        const ws = XLSX.utils.json_to_sheet(dayRows);
        XLSX.utils.book_append_sheet(wb, ws, 'Detailed Report');
        XLSX.writeFile(wb, `Sanmora_${String(emp.name || 'Employee').replace(/\s+/g, '_')}_${reportYear}_${String(reportMonth).padStart(2, '0')}.xlsx`);
        showNotice('success', `Detailed report downloaded for ${emp.name} (.xlsx).`);
      } else {
        const res = await attendanceService.exportAttendance({
          startDate: histStartDate,
          endDate: histEndDate
        });
        const ws = XLSX.utils.json_to_sheet(res.data || []);
        XLSX.utils.book_append_sheet(wb, ws, 'Attendance History');
        XLSX.writeFile(wb, `Sanmora_Attendance_${histStartDate}_to_${histEndDate}.xlsx`);
        showNotice('success', 'History Excel report downloaded (.xlsx).');
      }
    } catch (err) {
      showNotice('error', err.message || 'Excel export failed.');
    } finally {
      setExporting(false);
    }
  };

  const filteredTodayRows = useMemo(() => {
    const q = todaySearch.trim().toLowerCase();
    return todayData.filter((r) => {
      if (todayStatusFilter !== 'all') {
        if (todayStatusFilter === 'Late' && !r.isLate) return false;
        else if (todayStatusFilter !== 'Late' && r.status !== todayStatusFilter) return false;
      }
      if (q) {
        return (
          String(r.name || '').toLowerCase().includes(q) ||
          String(r.biometricId || '').toLowerCase().includes(q) ||
          String(r.department || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [todayData, todaySearch, todayStatusFilter]);

  const activeCalendarEmployee = useMemo(() => {
    if (!monthlyRows || monthlyRows.length === 0) return null;
    if (calendarEmpId) {
      const found = monthlyRows.find((e) => String(e.employeeId) === String(calendarEmpId));
      if (found) return found;
    }
    return monthlyRows[0];
  }, [monthlyRows, calendarEmpId]);

  const calendarCells = useMemo(() => {
    if (!activeCalendarEmployee) return [];
    const monthPrefix = `${reportYear}-${String(reportMonth).padStart(2, '0')}`;
    const firstDow = new Date(`${monthPrefix}-01T12:00:00+05:30`).getDay(); // 0 = Sun ... 6 = Sat
    const cells = [];
    for (let i = 0; i < firstDow; i++) {
      cells.push({ empty: true, id: `empty-pad-${i}` });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${monthPrefix}-${String(d).padStart(2, '0')}`;
      const dayObj = activeCalendarEmployee.days?.[d] || { status: '—' };
      const deduction = activeCalendarEmployee.payroll?.dayDeductions?.[d] || null;
      cells.push({
        empty: false,
        id: dateStr,
        dayNumber: d,
        dateStr,
        isToday: dateStr === todayIst,
        dayObj,
        deduction
      });
    }
    return cells;
  }, [activeCalendarEmployee, reportYear, reportMonth, daysInMonth, todayIst]);

  if (!user) return null;

  const isDeviceOnline = device?.status === 'online';
  const monthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];

  return (
    <div className="crm-layout">
      <Sidebar />
      <Header title="Biometric Attendance" />

      <main className={`crm-main-content ${sidebarCollapsed ? 'collapsed' : ''}`}>
        <div className="att-container">
          {/* Hero Header Card */}
          <section className="att-hero-card">
            <div className="att-hero-left">
              <div className="att-module-badge">
                <Fingerprint size={13} />
                <span>{canViewAttendance ? 'ZKTeco K45 Pro/ID · ZLM60_TFT' : 'Verified Employee Attendance · IST'}</span>
              </div>
              <h1 className="att-hero-title">
                {canViewAttendance ? 'Biometric Attendance Center' : 'My Attendance & Field Punch Portal'}
              </h1>
              <p className="att-hero-sub">
                {canViewAttendance
                  ? 'Live punch tracking, working hours & monthly reports in Asia/Kolkata (IST).'
                  : 'Log your verified field check-ins, live location remarks & view your biometric punch timings.'}
              </p>

              {canViewAttendance && (
                <div className="att-device-strip">
                  <span className={`att-conn-pill ${isDeviceOnline ? 'is-online' : 'is-offline'}`}>
                    {isDeviceOnline ? <Wifi size={13} /> : <WifiOff size={13} />}
                    <span>
                      Device: {device?.status ? device.status.toUpperCase() : 'UNKNOWN'}
                      {device?.ip ? ` (${device.ip})` : ''}
                    </span>
                  </span>
                  <span className="att-sync-time-pill">
                    <Clock size={13} />
                    <span>Last Sync: {formatIstDateTime(device?.lastSyncAt)}</span>
                  </span>
                </div>
              )}
            </div>

            {(canEditAttendance || canTriggerSync) && (
              <div className="att-hero-actions">
                {canEditAttendance && (
                  <button
                    type="button"
                    onClick={handleTestConnection}
                    disabled={testingConn}
                    className="att-btn-secondary"
                  >
                    <Wifi size={15} className={testingConn ? 'att-spin' : ''} />
                    <span>{testingConn ? 'Testing...' : 'Test Connection'}</span>
                  </button>
                )}

                {canTriggerSync && (
                  <button
                    type="button"
                    onClick={handleSyncNow}
                    disabled={syncingNow}
                    className="att-btn-primary"
                  >
                    <RefreshCw size={15} className={syncingNow ? 'att-spin' : ''} />
                    <span>{syncingNow ? 'Syncing...' : 'Sync Now'}</span>
                  </button>
                )}
              </div>
            )}
          </section>

          {/* Notice Banner */}
          {banner.text && (
            <div className={`att-banner ${banner.type === 'error' ? 'is-error' : 'is-success'}`}>
              {banner.type === 'error' ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
              <span>{banner.text}</span>
              <button type="button" onClick={() => setBanner({ type: '', text: '' })} className="att-banner-close">
                <X size={14} />
              </button>
            </div>
          )}

          {/* Employee Self-Service Field Visit Attendance & Live Remarks Panel */}
          {(fieldStatus?.approvedForToday || !canViewAttendance) && (
            <section className="att-field-emp-panel">
              <div className="att-field-emp-top">
                <div className="att-field-emp-title-col">
                  <div className="att-field-emp-title-row">
                    <h3>
                      {fieldStatus?.approvedForToday
                        ? `Field Attendance (${todayIst})`
                        : 'Field Attendance Access is OFF'}
                    </h3>
                    {fieldStatus?.approvedForToday && fieldStatus.canLogVisitUpdate && (
                      <span className="att-live-share-pill">
                        <span className="att-live-dot" />
                        <span>Live GPS ON{liveSharingAt ? ` · ${formatIstTime(liveSharingAt)}` : ''}</span>
                      </span>
                    )}
                    {fieldStatus?.approvedForToday && fieldStatus.hasFieldOut && (
                      <span className="att-field-done-pill">
                        <CheckCircle2 size={13} />
                        <span>Completed Today</span>
                      </span>
                    )}
                  </div>
                  <p>
                    {fieldStatus?.approvedForToday
                      ? `Field Access ON (managed by ${fieldStatus.approvedByName || 'Admin'}) · Today (${todayIst}) runs day-by-day with Camera + GPS check-in, remarks & check-out.`
                      : 'Remote Field Attendance is OFF by default. Ask Admin to turn ON Field Access for your account.'}
                  </p>
                </div>

                {fieldStatus?.approvedForToday && !fieldStatus.hasFieldOut && (
                  <div className="att-field-emp-actions">
                    {!fieldStatus.hasFieldIn && !fieldStatus.hasAnyInToday && (
                      <button
                        type="button"
                        onClick={() => openFieldPunchModal('IN')}
                        className="att-btn-field-punch"
                      >
                        <Camera size={14} />
                        <span>Field Check-In</span>
                      </button>
                    )}

                    {fieldStatus.canLogVisitUpdate && (
                      <>
                        <button
                          type="button"
                          onClick={() => openFieldPunchModal('VISIT_LOG')}
                          className="att-btn-secondary att-btn-h38"
                        >
                          <Navigation size={14} />
                          <span>Add Location &amp; Remark</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openFieldPunchModal('OUT')}
                          className="att-btn-field-punch"
                        >
                          <MapPin size={14} />
                          <span>Field Check-Out</span>
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>

              {fieldStatus?.approvedForToday && fieldStatus?.myTodaySummary && (
                <div className="att-emp-live-summary-strip">
                  <div className="att-emp-live-metric">
                    <span>Today&apos;s Status</span>
                    <span className={`att-status-pill st-${String(fieldStatus.myTodaySummary.status || 'Absent').toLowerCase().replace(/\s+/g, '-')}`}>
                      {fieldStatus.myTodaySummary.status}
                    </span>
                  </div>
                  <div className="att-emp-live-metric">
                    <span>Punch-In (IST)</span>
                    <strong className="att-mono">{formatIstTime(fieldStatus.myTodaySummary.firstInAt)}</strong>
                  </div>
                  <div className="att-emp-live-metric">
                    <span>Punch-Out (IST)</span>
                    <strong className="att-mono">
                      {fieldStatus.myTodaySummary.lastOutAt
                        ? formatIstTime(fieldStatus.myTodaySummary.lastOutAt)
                        : (fieldStatus.myTodaySummary.firstInAt ? 'On Duty (Active)' : '—')}
                    </strong>
                  </div>
                  <div className="att-emp-live-metric">
                    <span>Working Hours</span>
                    <strong>{formatDuration(fieldStatus.myTodaySummary.totalWorkingMinutes)}</strong>
                  </div>
                </div>
              )}

              {fieldStatus && Array.isArray(fieldStatus.myTodayPunches) && fieldStatus.myTodayPunches.length > 0 && (
                <div className="att-field-emp-log-list">
                  <div className="att-field-emp-log-hdr">
                    Today&apos;s Live Attendance &amp; Punch Log ({fieldStatus.myTodayPunches.length})
                  </div>
                  <div className="att-field-emp-log-grid">
                    {fieldStatus.myTodayPunches.map((fp, idx) => (
                      <div key={fp._id || idx} className="att-field-emp-log-card">
                        <div className="att-field-emp-log-top">
                          <span className="att-admin-field-dir-chip">
                            {fp.source !== 'field_remote'
                              ? `Biometric ${fp.resolvedDirection || 'Punch'}`
                              : fp.resolvedDirection === 'IN'
                                ? 'Field Check-In'
                                : fp.resolvedDirection === 'OUT'
                                  ? 'Field Check-Out'
                                  : 'Visit Remark'}
                          </span>
                          <span className="att-mono att-admin-field-time">
                            {formatIstTime(fp.punchedAt)}
                          </span>
                        </div>
                        <div className="att-field-emp-log-body">
                          {fp.selfieDataUrl && (
                            <img
                              src={fp.selfieDataUrl}
                              alt="Saved live selfie"
                              className="att-field-emp-mini-selfie att-selfie-clickable"
                              title="Click to view full selfie"
                              onClick={() => setSelfieLightbox({
                                src: fp.selfieDataUrl,
                                name: user?.name || 'My Selfie',
                                time: formatIstTime(fp.punchedAt),
                                direction: fp.resolvedDirection,
                                note: fp.visitNote || '',
                                latitude: fp.latitude,
                                longitude: fp.longitude,
                                accuracyMeters: fp.accuracyMeters
                              })}
                            />
                          )}
                          <div className="att-field-emp-log-info">
                            <div className="att-field-emp-log-note">
                              {fp.source !== 'field_remote' ? 'Verified on Office ZKTeco K45 Machine' : (fp.visitNote || '—')}
                            </div>
                            {fp.latitude !== null && fp.longitude !== null && (
                              <a
                                href={`https://www.google.com/maps?q=${fp.latitude},${fp.longitude}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="att-pin-chip"
                              >
                                <Navigation size={11} />
                                <span>{fp.latitude}, {fp.longitude}</span>
                              </a>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {!canViewAttendance && Array.isArray(fieldStatus?.myRecentHistory) && fieldStatus.myRecentHistory.length > 0 && (
                <div className="att-field-emp-history-box">
                  <div className="att-field-emp-log-hdr">My Recent Attendance Records</div>
                  <div className="att-table-wrap">
                    <table className="att-table">
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Status</th>
                          <th>Punch-In (IST)</th>
                          <th>Punch-Out (IST)</th>
                          <th>Working Hours</th>
                        </tr>
                      </thead>
                      <tbody>
                        {fieldStatus.myRecentHistory.map((h) => (
                          <tr key={h.dateStr}>
                            <td className="att-mono">{formatDateDMY(h.dateStr)}</td>
                            <td>
                              <span className={`att-status-pill st-${String(h.status || '').toLowerCase().replace(/\s+/g, '-')}`}>
                                {h.status}
                              </span>
                            </td>
                            <td className="att-mono">{formatIstTime(h.firstInAt)}</td>
                            <td className="att-mono">{formatIstTime(h.lastOutAt)}</td>
                            <td><strong>{formatDuration(h.totalWorkingMinutes)}</strong></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </section>
          )}

          {canViewAttendance && (
            <>
          {/* KPI Summary Grid */}
          <section className="att-kpi-grid">
            <div className="att-kpi-card kpi-indigo">
              <div className="att-kpi-icon"><Users size={20} /></div>
              <div>
                <div className="att-kpi-lbl">Total Employees</div>
                <div className="att-kpi-val">{kpis.totalEmployees}</div>
              </div>
            </div>

            <div className="att-kpi-card kpi-emerald">
              <div className="att-kpi-icon"><UserCheck size={20} /></div>
              <div>
                <div className="att-kpi-lbl">Present Today</div>
                <div className="att-kpi-val">{kpis.presentEmployees}</div>
              </div>
            </div>

            <div className="att-kpi-card kpi-rose">
              <div className="att-kpi-icon"><UserX size={20} /></div>
              <div>
                <div className="att-kpi-lbl">Absent Employees</div>
                <div className="att-kpi-val">{kpis.absentEmployees}</div>
              </div>
            </div>

            <div className="att-kpi-card kpi-amber">
              <div className="att-kpi-icon"><Clock size={20} /></div>
              <div>
                <div className="att-kpi-lbl">Late Arrivals</div>
                <div className="att-kpi-val">{kpis.lateArrivals}</div>
              </div>
            </div>

            {isAdmin && (
              <div
                className="att-kpi-card kpi-violet is-clickable"
                onClick={() => setActiveTab('mapping')}
                title="Click to map unassigned biometric machine IDs"
              >
                <div className="att-kpi-icon"><Link2 size={20} /></div>
                <div>
                  <div className="att-kpi-lbl">Unmapped Bio IDs</div>
                  <div className="att-kpi-val">{kpis.unmappedBiometricIds}</div>
                </div>
              </div>
            )}
          </section>

          {/* Navigation Tabs */}
          <div className="att-tabs-bar">
            <button
              type="button"
              onClick={() => setActiveTab('today')}
              className={`att-tab-btn ${activeTab === 'today' ? 'active' : ''}`}
            >
              <Clock size={15} />
              <span>Today&apos;s Attendance</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('calendar')}
              className={`att-tab-btn ${activeTab === 'calendar' ? 'active' : ''}`}
            >
              <Calendar size={15} />
              <span>Day-by-Day Calendar</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              className={`att-tab-btn ${activeTab === 'history' ? 'active' : ''}`}
            >
              <History size={15} />
              <span>Attendance History</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('monthly')}
              className={`att-tab-btn ${activeTab === 'monthly' ? 'active' : ''}`}
            >
              <BarChart3 size={15} />
              <span>Monthly Report</span>
            </button>
            {canEditAttendance && (
              <button
                type="button"
                onClick={() => setActiveTab('mapping')}
                className={`att-tab-btn ${activeTab === 'mapping' ? 'active' : ''}`}
              >
                <Settings size={15} />
                <span>ID Mapping &amp; Rules</span>
                {kpis.unmappedBiometricIds > 0 && (
                  <span className="att-tab-badge">{kpis.unmappedBiometricIds}</span>
                )}
              </button>
            )}
          </div>

          {/* ══ TAB 1: TODAY'S ATTENDANCE (PRO BOX GRID + OPTIONAL LIST) ═══ */}
          {activeTab === 'today' && (
            <div className="att-card">
              {isAdmin && todayFieldVisits.length > 0 && (
                <div className="att-admin-field-feed">
                  <div className="att-admin-field-feed-hdr">
                    <div>
                      <h4><MapPin size={15} /> Live Field Employee Check-Ins &amp; Locations Today</h4>
                      <p>Submitted remotely from mobile/web; merges automatically with office biometric punches upon return.</p>
                    </div>
                    <span className="att-admin-field-count">{todayFieldVisits.length} {todayFieldVisits.length === 1 ? 'Entry' : 'Entries'}</span>
                  </div>
                  <div className="att-admin-field-feed-grid">
                    {todayFieldVisits.map((fv) => {
                      const empMatch = todayData.find((x) => x.employeeId === fv.employeeId) || {
                        employeeId: fv.employeeId,
                        name: fv.name,
                        department: fv.department,
                        dateStr: todayIst
                      };
                      const liveLat = fv.liveLocation?.latitude ?? fv.latitude;
                      const liveLng = fv.liveLocation?.longitude ?? fv.longitude;
                      const isLiveActive = Boolean(fv.liveLocation?.activeTracking);
                      const isMapOpen = expandedMapId === fv._id;
                      const mapEmbedSrc = (liveLat !== null && liveLng !== null)
                        ? `https://maps.google.com/maps?q=${liveLat},${liveLng}&hl=en&z=16&output=embed`
                        : '';
                      return (
                        <div key={fv._id} className="att-admin-field-card-wrap">
                          <div className="att-admin-field-card">
                            {fv.selfieDataUrl && (
                              <img
                                src={fv.selfieDataUrl}
                                alt={`${fv.name} selfie`}
                                className="att-admin-field-selfie att-selfie-clickable"
                                title="Click to view full photo"
                                onClick={() => setSelfieLightbox({
                                  src: fv.selfieDataUrl,
                                  name: fv.name,
                                  time: formatIstTime(fv.punchedAt),
                                  direction: fv.resolvedDirection,
                                  note: fv.visitNote || '',
                                  latitude: liveLat,
                                  longitude: liveLng
                                })}
                              />
                            )}
                            <div className="att-admin-field-info">
                              <div className="att-admin-field-top">
                                <div className="att-admin-field-name-row">
                                  <strong>{fv.name}</strong>
                                  {isLiveActive && (
                                    <span className="att-live-share-pill is-xs">
                                      <span className="att-live-dot" />
                                      <span>LIVE{fv.liveLocation?.updatedAt ? ` · ${formatIstTime(fv.liveLocation.updatedAt)}` : ''}</span>
                                    </span>
                                  )}
                                </div>
                                <span className="att-mono att-admin-field-time">{formatIstTime(fv.punchedAt)}</span>
                              </div>
                              <div className="att-admin-field-badges">
                                <span className="att-admin-field-dir-chip">
                                  {fv.resolvedDirection === 'IN'
                                    ? 'Field Check-In'
                                    : fv.resolvedDirection === 'OUT'
                                      ? 'Field Check-Out'
                                      : 'Visit Remark'}
                                </span>
                                <span>{fv.department}</span>
                              </div>
                              <div className="att-admin-field-note">{fv.visitNote || '—'}</div>
                            </div>
                          </div>

                          <div className="att-admin-field-foot">
                            {liveLat !== null && liveLng !== null && (
                              <a
                                href={`https://www.google.com/maps?q=${liveLat},${liveLng}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="att-pin-chip"
                              >
                                <Navigation size={12} />
                                <span>{liveLat}, {liveLng}</span>
                              </a>
                            )}
                            <div className="att-admin-field-actions">
                              {liveLat !== null && liveLng !== null && (
                                <button
                                  type="button"
                                  onClick={() => setExpandedMapId(isMapOpen ? '' : fv._id)}
                                  className={`att-mini-btn ${isMapOpen ? 'is-active' : ''}`}
                                >
                                  <MapPin size={12} />
                                  <span>{isMapOpen ? 'Hide Map' : 'Live Map'}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleOpenKundli({ emp: empMatch, dateStr: todayIst })}
                                className="att-mini-btn"
                              >
                                <Eye size={12} />
                                <span>Full Kundli</span>
                              </button>
                            </div>
                          </div>

                          {isMapOpen && mapEmbedSrc && (
                            <div className="att-live-map-frame-wrap">
                              <iframe
                                title={`${fv.name} live location map`}
                                src={mapEmbedSrc}
                                className="att-live-map-iframe"
                                loading="lazy"
                                referrerPolicy="no-referrer-when-downgrade"
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="att-toolbar">
                <div className="att-search-wrap">
                  <Search size={16} className="att-search-ico" />
                  <input
                    type="text"
                    placeholder="Search employee name, biometric ID or department..."
                    value={todaySearch}
                    onChange={(e) => setTodaySearch(e.target.value)}
                    className="att-search-inp"
                  />
                </div>

                <div className="att-toolbar-right">
                  <div className="att-filter-pills">
                    {['all', 'Present', 'Absent', 'Late', 'Half-Day', 'Missing Punch'].map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setTodayStatusFilter(st)}
                        className={`att-pill-btn ${todayStatusFilter === st ? 'active' : ''}`}
                      >
                        {st === 'all' ? 'All' : st}
                      </button>
                    ))}
                  </div>

                  <div className="att-view-switch">
                    <button
                      type="button"
                      onClick={() => setTodayViewMode('grid')}
                      className={`att-view-sw-btn ${todayViewMode === 'grid' ? 'active' : ''}`}
                      title="Box Grid View"
                    >
                      <LayoutGrid size={15} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setTodayViewMode('table')}
                      className={`att-view-sw-btn ${todayViewMode === 'table' ? 'active' : ''}`}
                      title="Compact Table View"
                    >
                      <List size={15} />
                    </button>
                  </div>
                </div>
              </div>

              {loading ? (
                <div className="att-empty-box">Loading attendance boxes...</div>
              ) : filteredTodayRows.length === 0 ? (
                <div className="att-empty-box">No employee records match your filter.</div>
              ) : todayViewMode === 'grid' ? (
                <div className="att-emp-grid">
                  {filteredTodayRows.map((r) => {
                    const stSlug = String(r.status || 'absent').toLowerCase().replace(/\s+/g, '-');
                    const hasWorked = r.punchesCount > 0;
                    const isActiveNow = hasWorked && !r.lastOutAt;
                    return (
                      <div
                        key={r.employeeId}
                        className={`att-emp-box box-${stSlug}`}
                        onClick={() => handleOpenEmployeeCalendar(r.employeeId)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleOpenEmployeeCalendar(r.employeeId);
                          }
                        }}
                      >
                        <div className="att-emp-box-top">
                          <div className="att-emp-cell">
                            <div className="att-emp-avatar-wrap">
                              <div className="att-emp-avatar">{(r.name || 'E').charAt(0).toUpperCase()}</div>
                              <span className={`att-avatar-dot dot-${stSlug}`} />
                            </div>
                            <div className="att-emp-meta">
                              <div className="att-emp-name">{r.name}</div>
                              <div className="att-emp-dept">{r.department || 'Sales'}</div>
                            </div>
                          </div>

                          <div className="att-box-badges">
                            <span className={`att-status-pill st-${stSlug}`}>{r.status}</span>
                            {r.isLate && (
                              <span className="att-late-pill">Late +{r.lateByMinutes}m</span>
                            )}
                          </div>
                        </div>

                        <div className="att-emp-box-sub">
                          {r.biometricId ? (
                            <span className="att-bio-pill"><Fingerprint size={12} /> Bio ID: {r.biometricId}</span>
                          ) : (
                            <span className="att-unmapped-pill">Bio Unmapped</span>
                          )}
                          {r.fieldPunchToday && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenKundli({ emp: r, dateStr: r.dateStr });
                              }}
                              className="att-field-tag is-clickable-proof"
                              title="Click to view Live Selfie, GPS & Remark"
                            >
                              <MapPin size={11} /> <span>Field Visit · View Proof</span>
                            </button>
                          )}
                          {isAdmin && (r.fieldPunchEnabled || r.fieldPunchApprovedToday) && !r.fieldPunchToday && (
                            <span className="att-field-approved-tag">Field ON</span>
                          )}
                          {r.hasCustomRules && (
                            <span className="att-custom-rule-tag">Custom Rules</span>
                          )}
                          {r.missingPunch && (
                            <span className="att-missing-tag">{r.missingPunchReason}</span>
                          )}
                        </div>

                        <div className="att-emp-box-metrics">
                          <div className="att-box-metric">
                            <span>Punch-In</span>
                            <strong className="att-mono">{formatIstTime(r.firstInAt)}</strong>
                          </div>
                          <div className="att-box-metric">
                            <span>Punch-Out</span>
                            <strong className="att-mono">
                              {r.lastOutAt
                                ? formatIstTime(r.lastOutAt)
                                : (isActiveNow ? <span className="att-inprog">In Office</span> : '—')}
                            </strong>
                          </div>
                          <div className="att-box-metric">
                            <span>Hours</span>
                            <strong>
                              {r.punchesCount === 1 && !r.lastOutAt
                                ? <span className="att-inprog">Active</span>
                                : formatDuration(r.totalWorkingMinutes)}
                            </strong>
                          </div>
                        </div>

                        <div className="att-emp-box-foot">
                          <span>Open Day-by-Day Calendar &amp; Kundli</span>
                          <ArrowRight size={14} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="att-table-wrap">
                  <table className="att-table">
                    <thead>
                      <tr>
                        <th>Employee Name</th>
                        <th>Biometric ID</th>
                        <th>Status</th>
                        <th>Punch-In (IST)</th>
                        <th>Punch-Out (IST)</th>
                        <th>Working Hours</th>
                        <th>Calendar</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredTodayRows.map((r) => (
                        <tr
                          key={r.employeeId}
                          className="att-row-clickable"
                          onClick={() => handleOpenEmployeeCalendar(r.employeeId)}
                        >
                          <td>
                            <div className="att-emp-cell">
                              <div className="att-emp-avatar">{(r.name || 'E').charAt(0).toUpperCase()}</div>
                              <div>
                                <div className="att-emp-name">{r.name}</div>
                                <div className="att-emp-dept">{r.department}</div>
                              </div>
                            </div>
                          </td>
                          <td>
                            {r.biometricId ? (
                              <span className="att-bio-pill"><Fingerprint size={12} /> {r.biometricId}</span>
                            ) : (
                              <span className="att-unmapped-pill">Unmapped</span>
                            )}
                          </td>
                          <td>
                            <div className="att-status-stack">
                              <span className={`att-status-pill st-${r.status.toLowerCase().replace(/\s+/g, '-')}`}>
                                {r.status}
                              </span>
                              {r.isLate && (
                                <span className="att-late-tag">Late +{r.lateByMinutes}m</span>
                              )}
                              {r.missingPunch && (
                                <span className="att-missing-tag" title={r.missingPunchReason}>
                                  {r.missingPunchReason}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="att-mono">{formatIstTime(r.firstInAt)}</td>
                          <td className="att-mono">
                            {r.lastOutAt ? formatIstTime(r.lastOutAt) : (r.punchesCount > 0 ? <span className="att-inprog">In Office</span> : '—')}
                          </td>
                          <td>
                            <span className="att-hours-pill">
                              {r.punchesCount === 1 && !r.lastOutAt ? 'Active' : formatDuration(r.totalWorkingMinutes)}
                            </span>
                          </td>
                          <td>
                            <span className="att-view-punches-btn">
                              <Calendar size={13} /> Open Calendar
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* ══ TAB 1B: DAY-BY-DAY INTERACTIVE ATTENDANCE CALENDAR ══════ */}
          {activeTab === 'calendar' && (
            <div className="att-cal-section">
              {/* Employee Switcher Banner */}
              <div className="att-cal-emp-banner">
                <div className="att-cal-emp-left">
                  <div className="att-cal-avatar">
                    {(activeCalendarEmployee?.name || 'E').charAt(0).toUpperCase()}
                  </div>
                  <div>
                    <div className="att-emp-name-row">
                      <h2 className="att-cal-emp-title">
                        {activeCalendarEmployee?.name || 'Select Employee'}
                      </h2>
                      {activeCalendarEmployee?.hasCustomRules && (
                        <span className="att-custom-rule-tag">Custom Rules</span>
                      )}
                    </div>
                    <div className="att-cal-emp-pills">
                      <span className="att-cal-meta-pill">
                        <Briefcase size={12} /> {activeCalendarEmployee?.department || 'Staff'}
                      </span>
                      <span className="att-cal-meta-pill">
                        <Fingerprint size={12} /> Bio ID: {activeCalendarEmployee?.biometricId || 'Unmapped'}
                      </span>
                      {isAdmin && activeCalendarEmployee?.appliedRules && (
                        <span className="att-cal-meta-pill">
                          <Clock size={12} /> Shift: {activeCalendarEmployee.appliedRules.shiftStartTime}–{activeCalendarEmployee.appliedRules.shiftEndTime}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="att-cal-emp-right">
                  <label htmlFor="att-cal-emp-select">Employee:</label>
                  <select
                    id="att-cal-emp-select"
                    value={activeCalendarEmployee?.employeeId || ''}
                    onChange={(e) => setCalendarEmpId(e.target.value)}
                    className="att-select-sm"
                  >
                    {monthlyRows.map((emp) => (
                      <option key={emp.employeeId} value={emp.employeeId}>
                        {emp.name} ({emp.department || 'Staff'}){emp.biometricId ? ` · #${emp.biometricId}` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Month Navigator Bar */}
              <div className="att-cal-month-nav">
                <button
                  type="button"
                  onClick={() => {
                    if (reportMonth === 1) {
                      setReportMonth(12);
                      setReportYear((y) => y - 1);
                    } else {
                      setReportMonth((m) => m - 1);
                    }
                  }}
                  className="att-btn-secondary"
                >
                  <ChevronLeft size={15} /> Previous Month
                </button>

                <div className="att-cal-month-center">
                  <Calendar size={20} className="att-cal-icon" />
                  <span className="att-cal-month-title">{monthNames[reportMonth - 1]} {reportYear}</span>
                  <div className="att-cal-pickers">
                    <select
                      value={reportMonth}
                      onChange={(e) => setReportMonth(Number(e.target.value))}
                      className="att-select-sm"
                    >
                      {monthNames.map((m, idx) => (
                        <option key={m} value={idx + 1}>{m}</option>
                      ))}
                    </select>
                    <select
                      value={reportYear}
                      onChange={(e) => setReportYear(Number(e.target.value))}
                      className="att-select-sm"
                    >
                      {[curYear - 1, curYear, curYear + 1].map((y) => (
                        <option key={y} value={y}>{y}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="att-cal-nav-right">
                  <button
                    type="button"
                    onClick={() => { setReportYear(curYear); setReportMonth(curMonth); }}
                    className="att-btn-secondary"
                  >
                    <Sparkles size={14} /> Today
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (reportMonth === 12) {
                        setReportMonth(1);
                        setReportYear((y) => y + 1);
                      } else {
                        setReportMonth((m) => m + 1);
                      }
                    }}
                    className="att-btn-secondary"
                  >
                    Next Month <ChevronRight size={15} />
                  </button>
                </div>
              </div>

              {/* Monthly Stats Row for Selected Employee */}
              {activeCalendarEmployee && (
                <div className="att-cal-stats-grid">
                  <div className="att-cal-stat-box is-green">
                    <span>Present Days</span>
                    <strong>{activeCalendarEmployee.presentDays} Days</strong>
                  </div>
                  <div className="att-cal-stat-box is-red">
                    <span>Absent Days</span>
                    <strong>{activeCalendarEmployee.absentDays} Days</strong>
                  </div>
                  <div className="att-cal-stat-box is-blue">
                    <span>Half-Days</span>
                    <strong>{activeCalendarEmployee.halfDays} Days</strong>
                  </div>
                  <div className="att-cal-stat-box is-amber">
                    <span>Late Arrivals</span>
                    <strong>{activeCalendarEmployee.lateDays} Days</strong>
                  </div>
                  <div className="att-cal-stat-box is-indigo">
                    <span>Total Working Hours</span>
                    <strong>{formatDuration(activeCalendarEmployee.totalWorkingMinutes)}</strong>
                  </div>
                  {isAdmin && activeCalendarEmployee.payroll && (
                    <div className="att-cal-stat-box is-violet">
                      <span>
                        {Number(activeCalendarEmployee.payroll.monthlySalary) > 0
                          ? `Net Payable (Cut -${formatINR(activeCalendarEmployee.payroll.totalDeduction)})`
                          : 'Monthly Salary'}
                      </span>
                      <strong>
                        {Number(activeCalendarEmployee.payroll.monthlySalary) > 0
                          ? formatINR(activeCalendarEmployee.payroll.netPayableSalary)
                          : 'Not Set'}
                      </strong>
                    </div>
                  )}
                </div>
              )}

              {/* 7-Column Graphical Day-by-Day Calendar Grid */}
              <div className="att-card">
                <div className="att-cal-hint-row">
                  <span>Click any date box below to inspect full attendance &amp; salary kundli</span>
                </div>

                <div className="att-cal-grid-wrap">
                  <div className="att-cal-weekdays">
                    <div>Sun</div>
                    <div>Mon</div>
                    <div>Tue</div>
                    <div>Wed</div>
                    <div>Thu</div>
                    <div>Fri</div>
                    <div>Sat</div>
                  </div>

                  {monthlyLoading ? (
                    <div className="att-empty-box">Loading day-by-day calendar...</div>
                  ) : !activeCalendarEmployee ? (
                    <div className="att-empty-box">No employee data available for this month.</div>
                  ) : (
                    <div className="att-cal-days-grid">
                      {calendarCells.map((cell) => {
                        if (cell.empty) {
                          return <div key={cell.id} className="att-cal-day-box is-empty" />;
                        }
                        const st = cell.dayObj?.status || '—';
                        const stSlug = String(st).toLowerCase().replace(/\s+/g, '-');
                        return (
                          <div
                            key={cell.id}
                            className={`att-cal-day-box st-${stSlug} ${cell.isToday ? 'is-today' : ''}`}
                            onClick={() => handleOpenKundli({
                              emp: activeCalendarEmployee,
                              dateStr: cell.dateStr,
                              dayNumber: cell.dayNumber,
                              dayObj: cell.dayObj,
                              deduction: cell.deduction
                            })}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                handleOpenKundli({
                                  emp: activeCalendarEmployee,
                                  dateStr: cell.dateStr,
                                  dayNumber: cell.dayNumber,
                                  dayObj: cell.dayObj,
                                  deduction: cell.deduction
                                });
                              }
                            }}
                          >
                            <div className="att-cal-day-top">
                              <span className={`att-cal-day-num ${cell.isToday ? 'is-today-num' : ''}`}>
                                {cell.dayNumber}
                              </span>
                              <span className={`att-status-pill st-${stSlug}`}>
                                {st}
                              </span>
                            </div>

                            <div className="att-cal-day-body">
                              {cell.dayObj?.firstInAt ? (
                                <>
                                  <div className="att-cal-time-row">
                                    <span>In:</span>
                                    <strong className="att-mono">{formatIstTime(cell.dayObj.firstInAt)}</strong>
                                  </div>
                                  <div className="att-cal-time-row">
                                    <span>Out:</span>
                                    <strong className="att-mono">
                                      {cell.dayObj.lastOutAt ? formatIstTime(cell.dayObj.lastOutAt) : (cell.isToday ? 'Active' : '—')}
                                    </strong>
                                  </div>
                                  {cell.dayObj.workingMinutes > 0 && (
                                    <div className="att-cal-hrs-chip">{formatDuration(cell.dayObj.workingMinutes)}</div>
                                  )}
                                </>
                              ) : st === 'WeekOff' ? (
                                <div className="att-cal-off-txt">Sunday Off</div>
                              ) : st === 'Upcoming' ? (
                                <div className="att-cal-off-txt">Upcoming</div>
                              ) : (
                                <div className="att-cal-abs-txt">No Punch</div>
                              )}
                            </div>

                            <div className="att-cal-day-foot">
                              {cell.dayObj?.isLate && (
                                <span className="att-late-tag">+{cell.dayObj.lateByMinutes || 0}m Late</span>
                              )}
                              {isAdmin && cell.deduction && cell.deduction.amount > 0 && (
                                <span className="att-cal-ded-chip">-{formatINR(cell.deduction.amount)}</span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ══ TAB 2: ATTENDANCE HISTORY ═══════════════════════════════ */}
          {activeTab === 'history' && (
            <div className="att-card">
              <div className="att-toolbar">
                <div className="att-date-filters">
                  <div className="att-date-field">
                    <label>From</label>
                    <DateInputDMY
                      value={histStartDate}
                      onChange={(e) => { setHistPage(1); setHistStartDate(e.target.value); }}
                      className="att-date-input"
                    />
                  </div>
                  <div className="att-date-field">
                    <label>To</label>
                    <DateInputDMY
                      value={histEndDate}
                      onChange={(e) => { setHistPage(1); setHistEndDate(e.target.value); }}
                      className="att-date-input"
                    />
                  </div>
                  <select
                    value={histStatus}
                    onChange={(e) => { setHistPage(1); setHistStatus(e.target.value); }}
                    className="att-select-sm"
                  >
                    <option value="all">All Statuses</option>
                    <option value="Present">Present</option>
                    <option value="Late">Late Arrivals</option>
                    <option value="Half-Day">Half-Day</option>
                    <option value="Missing Punch">Missing Punch</option>
                  </select>
                </div>

                <div className="att-toolbar-right">
                  <div className="att-search-wrap">
                    <Search size={16} className="att-search-ico" />
                    <input
                      type="text"
                      placeholder="Search employee or bio ID..."
                      value={histSearch}
                      onChange={(e) => { setHistPage(1); setHistSearch(e.target.value); }}
                      className="att-search-inp"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => handleExportExcel('history')}
                    disabled={exporting}
                    className="att-btn-excel"
                  >
                    <FileSpreadsheet size={15} />
                    <span>{exporting ? 'Exporting...' : 'Export Excel'}</span>
                  </button>
                </div>
              </div>

              <div className="att-tbl-meta-bar">
                <span>
                  Showing <strong>{historyRows.length}</strong> of <strong>{histTotal}</strong> attendance entries
                </span>
                <span>
                  Range: <strong>{formatDateDMY(histStartDate)}</strong> — <strong>{formatDateDMY(histEndDate)}</strong>
                </span>
              </div>

              <div className="att-table-wrap">
                <table className="att-table att-table-pro">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Employee</th>
                      <th className="att-th-center">Bio ID</th>
                      <th>Status</th>
                      <th>Punch-In</th>
                      <th>Punch-Out</th>
                      <th>Working Hours</th>
                      <th className="att-th-right">Kundli</th>
                    </tr>
                  </thead>
                  <tbody>
                    {histLoading ? (
                      <tr><td colSpan="8" className="att-empty-td">Loading history...</td></tr>
                    ) : historyRows.length === 0 ? (
                      <tr><td colSpan="8" className="att-empty-td">No attendance history found for the selected date range.</td></tr>
                    ) : (
                      historyRows.map((r) => {
                        const dayShort = r.dateStr
                          ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short' }).format(new Date(`${r.dateStr}T12:00:00+05:30`))
                          : '';
                        const isTodayInOffice = r.dateStr === todayIst && r.firstInAt && !r.lastOutAt;
                        return (
                          <tr
                            key={r._id || `${r.employeeId}-${r.dateStr}`}
                            className="att-row-clickable"
                            onClick={() => handleOpenKundli({
                              emp: {
                                employeeId: r.employeeId,
                                name: r.name,
                                department: r.department,
                                biometricId: r.biometricId,
                                punchesCount: r.punchesCount,
                                status: r.status
                              },
                              dateStr: r.dateStr,
                              dayObj: {
                                status: r.status,
                                isLate: r.isLate,
                                lateByMinutes: r.lateByMinutes,
                                firstInAt: r.firstInAt,
                                lastOutAt: r.lastOutAt,
                                workingMinutes: r.totalWorkingMinutes
                              }
                            })}
                          >
                            <td>
                              <div className="att-tbl-date">{formatDateDMY(r.dateStr)}</div>
                              {dayShort && <div className="att-emp-dept">{dayShort}</div>}
                            </td>
                            <td>
                              <div className="att-emp-cell">
                                <div className="att-emp-avatar">{(r.name || 'E').charAt(0).toUpperCase()}</div>
                                <div>
                                  <div className="att-emp-name">{r.name}</div>
                                  <div className="att-emp-dept">{r.department}</div>
                                </div>
                              </div>
                            </td>
                            <td className="att-td-center">
                              {r.biometricId ? (
                                <span className="att-bio-code">#{r.biometricId}</span>
                              ) : (
                                <span className="att-muted-dash">—</span>
                              )}
                            </td>
                            <td>
                              <div className="att-status-inline">
                                <span className={`att-status-pill st-${r.status.toLowerCase().replace(/\s+/g, '-')}`}>{r.status}</span>
                                {r.isLate && <span className="att-late-inline">+{r.lateByMinutes}m Late</span>}
                              </div>
                            </td>
                            <td className="att-mono att-time-val">{formatIstTime(r.firstInAt)}</td>
                            <td className="att-mono att-time-val">
                              {r.lastOutAt
                                ? formatIstTime(r.lastOutAt)
                                : (isTodayInOffice ? <span className="att-live-text">● In Office</span> : <span className="att-muted-dash">—</span>)}
                            </td>
                            <td className="att-mono att-hrs-val">
                              {isTodayInOffice
                                ? <span className="att-live-text">In Progress</span>
                                : (r.totalWorkingMinutes > 0 ? formatDuration(r.totalWorkingMinutes) : <span className="att-muted-dash">0m</span>)}
                            </td>
                            <td className="att-td-right">
                              <span className="att-view-punches-btn">
                                <Eye size={13} /> Open
                              </span>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              <div className="att-pagination">
                <span>Total Records: <strong>{histTotal}</strong></span>
                <div className="att-pg-btns">
                  <button
                    type="button"
                    disabled={histPage <= 1}
                    onClick={() => setHistPage((p) => Math.max(1, p - 1))}
                    className="att-pg-btn"
                  >
                    <ChevronLeft size={14} /> Prev
                  </button>
                  <span className="att-pg-label">Page {histPage} of {histTotalPages}</span>
                  <button
                    type="button"
                    disabled={histPage >= histTotalPages}
                    onClick={() => setHistPage((p) => Math.min(histTotalPages, p + 1))}
                    className="att-pg-btn"
                  >
                    Next <ChevronRight size={14} />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ══ TAB 3: MONTHLY REPORT & EXCEL EXPORT ════════════════════ */}
          {activeTab === 'monthly' && (
            <div className="att-card">
              <div className="att-toolbar">
                <div className="att-date-filters">
                  <select
                    value={reportMonth}
                    onChange={(e) => setReportMonth(Number(e.target.value))}
                    className="att-select-sm"
                  >
                    {monthNames.map((m, idx) => (
                      <option key={m} value={idx + 1}>{m}</option>
                    ))}
                  </select>
                  <select
                    value={reportYear}
                    onChange={(e) => setReportYear(Number(e.target.value))}
                    className="att-select-sm"
                  >
                    {[curYear - 1, curYear, curYear + 1].map((y) => (
                      <option key={y} value={y}>{y}</option>
                    ))}
                  </select>
                </div>

                <div className="att-toolbar-right">
                  <div className="att-search-wrap">
                    <Search size={16} className="att-search-ico" />
                    <input
                      type="text"
                      placeholder="Filter employee..."
                      value={monthlySearch}
                      onChange={(e) => setMonthlySearch(e.target.value)}
                      className="att-search-inp"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => handleExportExcel('monthly')}
                    disabled={exporting || monthlyRows.length === 0}
                    className="att-btn-excel"
                  >
                    <FileSpreadsheet size={15} />
                    <span>{exporting ? 'Exporting...' : 'Export Excel (.xlsx)'}</span>
                  </button>
                </div>
              </div>

              <div className="att-tbl-meta-bar">
                <span>
                  Click any employee box below to open their complete <strong>Performance Graphs, Ratios, Overtime &amp; Monthly Report</strong>
                </span>
                <span>
                  Showing <strong>{monthlyRows.length}</strong> Employees · <strong>{monthNames[reportMonth - 1]} {reportYear}</strong>
                </span>
              </div>

              {monthlyLoading ? (
                <div className="att-empty-box">Generating employee performance &amp; payroll reports...</div>
              ) : monthlyRows.length === 0 ? (
                <div className="att-empty-box">No monthly attendance records available.</div>
              ) : (
                <div className="att-rep-grid">
                  {monthlyRows.map((emp) => {
                    const p = emp.payroll || {};
                    const perf = emp.performance || {};
                    const regPct = perf.regularityPct ?? 0;
                    const puncPct = perf.punctualityPct ?? 0;
                    const hasSalary = isAdmin && Number(p.monthlySalary) > 0;
                    const otMins = perf.totalOvertimeMinutes || 0;
                    return (
                      <div
                        key={emp.employeeId}
                        className="att-rep-card"
                        onClick={() => setMonthlySheetTarget(emp)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setMonthlySheetTarget(emp);
                          }
                        }}
                      >
                        <div className="att-rep-card-top">
                          <div className="att-emp-cell">
                            <div className="att-emp-avatar">{(emp.name || 'E').charAt(0).toUpperCase()}</div>
                            <div>
                              <div className="att-emp-name-row">
                                <span className="att-emp-name">{emp.name}</span>
                                {emp.hasCustomRules && (
                                  <span className="att-custom-rule-tag">Custom</span>
                                )}
                              </div>
                              <div className="att-emp-dept">{emp.department || 'Staff'} · {emp.biometricId ? `Bio #${emp.biometricId}` : 'Unmapped'}</div>
                            </div>
                          </div>

                          <div className="att-rep-score-pill" title="Regularity Score">
                            <TrendingUp size={12} />
                            <span>{regPct}%</span>
                          </div>
                        </div>

                        {/* Ratio Progress Bars */}
                        <div className="att-rep-ratios">
                          <div className="att-rep-ratio-row">
                            <div className="att-rep-ratio-lbl">
                              <span>Attendance Regularity</span>
                              <strong>{regPct}%</strong>
                            </div>
                            <div className="att-rep-track">
                              <div className="att-rep-fill is-reg" style={{ width: `${regPct}%` }} />
                            </div>
                          </div>
                          <div className="att-rep-ratio-row">
                            <div className="att-rep-ratio-lbl">
                              <span>On-Time Punctuality</span>
                              <strong>{puncPct}%</strong>
                            </div>
                            <div className="att-rep-track">
                              <div className="att-rep-fill is-punc" style={{ width: `${puncPct}%` }} />
                            </div>
                          </div>
                        </div>

                        {/* Concise 4-Tile Stats */}
                        <div className="att-rep-mini-grid">
                          <div className="att-rep-mini-stat is-green">
                            <span>Present</span>
                            <strong>{emp.presentDays}d</strong>
                          </div>
                          <div className="att-rep-mini-stat is-amber">
                            <span>Half / Late</span>
                            <strong>{emp.halfDays}d · {emp.lateDays}L</strong>
                          </div>
                          <div className="att-rep-mini-stat is-red">
                            <span>Absent</span>
                            <strong>{emp.absentDays}d</strong>
                          </div>
                          <div className="att-rep-mini-stat is-indigo">
                            <span>Worked</span>
                            <strong>{formatDuration(emp.totalWorkingMinutes)}</strong>
                          </div>
                        </div>

                        {/* Extra Stay / Salary Strip */}
                        <div className="att-rep-highlights">
                          {otMins > 0 ? (
                            <span className="att-ot-badge">
                              <Sparkles size={11} /> Extra Stay: +{formatDuration(otMins)} ({perf.overtimeDays}d after {perf.shiftEndTime || '18:30'})
                            </span>
                          ) : (
                            <span className="att-rep-muted-tag">
                              Avg {formatDuration(perf.avgDailyMinutes || 0)}/day · No Extra Stay
                            </span>
                          )}
                          {isAdmin && (
                            <span className={`att-rep-pay-chip ${hasSalary ? 'has-sal' : ''}`}>
                              {hasSalary ? `Net: ${formatINR(p.netPayableSalary)}` : 'Salary Not Set'}
                            </span>
                          )}
                        </div>

                        <div className="att-emp-box-foot">
                          <span>Open Detailed Report, Graphs &amp; Daily Logs</span>
                          <ArrowRight size={14} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ══ TAB 4: ADMIN MAPPING, SHIFT SETTINGS & SYNC LOGS ════════ */}
          {activeTab === 'mapping' && canEditAttendance && (
            <div className="att-admin-grid">
              {/* Unassigned Biometric IDs Card */}
              <div className="att-card">
                <div className="att-card-hdr">
                  <h3><Link2 size={17} /> Unassigned Biometric IDs ({unmappedList.length})</h3>
                  <p>Map machine IDs captured from ZKTeco K45 to existing CRM employees. Existing punches backfill automatically.</p>
                </div>

                {unmappedList.length === 0 ? (
                  <div className="att-empty-box">All synced biometric punch IDs are mapped to CRM employees.</div>
                ) : (
                  <div className="att-table-wrap">
                    <table className="att-table">
                      <thead>
                        <tr>
                          <th>Machine Bio ID</th>
                          <th>Punches</th>
                          <th>Last Punch (IST)</th>
                          <th>Raw Codes</th>
                          <th>Map To CRM Employee</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {unmappedList.map((u) => (
                          <tr key={`${u.deviceId}-${u.biometricId}`}>
                            <td><span className="att-bio-pill"><Fingerprint size={12} /> {u.biometricId}</span></td>
                            <td>{u.punchCount}</td>
                            <td className="att-mono">{formatIstDateTime(u.lastPunchAt)}</td>
                            <td className="att-mono">{(u.punchCodes || []).join(', ') || '—'}</td>
                            <td>
                              <select
                                value={mappingSelection[u.biometricId] || ''}
                                onChange={(e) => setMappingSelection((p) => ({ ...p, [u.biometricId]: e.target.value }))}
                                className="att-select-sm"
                              >
                                <option value="">-- Select CRM Employee --</option>
                                {allUsers.map((emp) => (
                                  <option key={emp._id} value={emp._id}>
                                    {emp.name} {emp.biometricId ? `(Mapped: ${emp.biometricId})` : ''}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td>
                              <button
                                type="button"
                                onClick={() => handleMapBiometricId(u.biometricId, u.deviceId)}
                                className="att-btn-primary is-sm"
                              >
                                Map ID
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Persistent ON/OFF Field Sales Access Control (Admin Only) */}
              {isAdmin && (() => {
                const enabledCount = fieldAccessList.filter((e) => Boolean(e.fieldPunchEnabled ?? e.approvedForToday)).length;
                const offCount = Math.max(0, fieldAccessList.length - enabledCount);
                const filteredAccessRows = fieldAccessList.filter((item) => {
                  const q = fieldAccessSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    String(item.name || '').toLowerCase().includes(q) ||
                    String(item.department || '').toLowerCase().includes(q) ||
                    String(item.designation || '').toLowerCase().includes(q)
                  );
                });

                return (
                  <div className="att-card">
                    <div className="att-card-hdr att-fa-hdr">
                      <div className="att-fa-title-wrap">
                        <div className="att-fa-title-top">
                          <span className="att-fa-icon-badge">
                            <MapPin size={16} />
                          </span>
                          <h3>Field Sales Attendance — ON / OFF Access Control</h3>
                          <div className="att-fa-counts">
                            <span className="att-fa-count-pill is-on">{enabledCount} ON</span>
                            <span className="att-fa-count-pill is-off">{offCount} OFF</span>
                          </div>
                        </div>
                        <p>
                          Field Check-In / Check-Out is <strong>OFF by default</strong>. When turned <strong>ON</strong>, access stays active automatically day-by-day until Admin turns it <strong>OFF</strong>. Daily Check-In, live GPS &amp; Check-Out reset cleanly each day ({todayIst} IST).
                        </p>
                      </div>

                      <div className="att-fa-tools">
                        <div className="att-search-wrap att-fa-search">
                          <Search size={15} className="att-search-ico" />
                          <input
                            type="text"
                            placeholder="Filter employee..."
                            value={fieldAccessSearch}
                            onChange={(e) => setFieldAccessSearch(e.target.value)}
                            className="att-search-inp"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="att-table-wrap">
                      <table className="att-table att-fa-table">
                        <thead>
                          <tr>
                            <th>Employee</th>
                            <th>Department</th>
                            <th>Field Access (ON / OFF)</th>
                            <th>Updated By</th>
                            <th className="att-th-center">Toggle</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredAccessRows.length === 0 ? (
                            <tr>
                              <td colSpan={5} style={{ textAlign: 'center', padding: '24px', color: '#64748B' }}>
                                No matching employees found.
                              </td>
                            </tr>
                          ) : (
                            filteredAccessRows.map((item) => {
                              const isToggling = fieldAccessTogglingId === item.employeeId;
                              const isEnabled = Boolean(item.fieldPunchEnabled ?? item.approvedForToday);
                              const initials = String(item.name || '?')
                                .trim()
                                .split(/\s+/)
                                .slice(0, 2)
                                .map((part) => part[0]?.toUpperCase() || '')
                                .join('') || '?';

                              return (
                                <tr key={item.employeeId}>
                                  <td>
                                    <div className="att-fa-emp-cell">
                                      <span className={`att-fa-avatar ${isEnabled ? 'is-on' : ''}`}>{initials}</span>
                                      <div>
                                        <div className="att-fa-emp-name">{item.name}</div>
                                        <div className="att-fa-emp-role">{item.designation || 'Staff'}</div>
                                      </div>
                                    </div>
                                  </td>
                                  <td>
                                    <span className="att-fa-dept">{item.department || 'Sales'}</span>
                                  </td>
                                  <td>
                                    <span className={`att-fa-status ${isEnabled ? 'is-on' : 'is-off'}`}>
                                      <span className="att-fa-status-dot" />
                                      <span>{isEnabled ? 'ON · Active Daily' : 'OFF'}</span>
                                    </span>
                                  </td>
                                  <td>{isEnabled ? (item.approvedByName || 'Admin') : '—'}</td>
                                  <td className="att-td-center">
                                    <button
                                      type="button"
                                      role="switch"
                                      aria-checked={isEnabled}
                                      aria-label={`Toggle field access for ${item.name}`}
                                      disabled={isToggling}
                                      onClick={() => handleToggleFieldAccess(item, !isEnabled)}
                                      className={`att-fa-switch ${isEnabled ? 'is-on' : 'is-off'}`}
                                      title={isEnabled ? 'Click to turn OFF' : 'Click to turn ON'}
                                    >
                                      <span className="att-fa-switch-track">
                                        <span className="att-fa-switch-thumb" />
                                      </span>
                                      <span className="att-fa-switch-lbl">
                                        {isToggling ? '...' : isEnabled ? 'ON' : 'OFF'}
                                      </span>
                                    </button>
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}

              {/* Configurable Shift & Punch Rules */}
              <div className="att-card">
                <div className="att-card-hdr">
                  <h3><Settings size={17} /> Shift Timings, Late Rules &amp; Payroll Calculation Master</h3>
                  <p>Configure Company Default rules or select an individual employee below so each employee has their own shift timing, working days, salary &amp; deduction rules.</p>
                </div>

                {isAdmin && (
                  <div className="att-rule-scope-bar">
                    <div className="att-rule-scope-left">
                      <label htmlFor="att-rule-scope-select">Rule Target:</label>
                      <select
                        id="att-rule-scope-select"
                        value={selectedRuleEmployeeId}
                        onChange={(e) => handleSelectRuleScope(e.target.value)}
                        disabled={loadingRuleScope || savingSettings}
                        className="att-select-sm"
                      >
                        <option value="company">Company Default (All Employees Without Custom Rules)</option>
                        {allUsers.map((emp) => (
                          <option key={emp._id} value={emp._id}>
                            {emp.name} — {emp.department || 'Staff'} {emp.biometricId ? `(Bio #${emp.biometricId})` : ''}
                          </option>
                        ))}
                      </select>
                      {selectedRuleEmployeeId !== 'company' && (
                        <span className={`att-scope-pill ${selectedEmpHasCustomRules ? 'is-custom' : 'is-inherited'}`}>
                          {selectedEmpHasCustomRules ? 'Custom Individual Rules Active' : 'Using Company Defaults (Save to Customize)'}
                        </span>
                      )}
                    </div>
                    {selectedRuleEmployeeId !== 'company' && selectedEmpHasCustomRules && (
                      <button
                        type="button"
                        onClick={handleResetEmployeeRules}
                        disabled={savingSettings}
                        className="att-btn-secondary"
                      >
                        Reset to Company Default
                      </button>
                    )}
                  </div>
                )}

                <form onSubmit={handleSaveSettings} className="att-settings-form">
                  <div className="att-form-grid-3">
                    <div className="att-form-field">
                      <label>Shift Start Time (IST)</label>
                      <input
                        type="time"
                        value={settingsForm.shiftStartTime}
                        onChange={(e) => setSettingsForm((p) => ({ ...p, shiftStartTime: e.target.value }))}
                        className="att-input"
                      />
                    </div>
                    <div className="att-form-field">
                      <label>Shift End Time (IST)</label>
                      <input
                        type="time"
                        value={settingsForm.shiftEndTime}
                        onChange={(e) => setSettingsForm((p) => ({ ...p, shiftEndTime: e.target.value }))}
                        className="att-input"
                      />
                    </div>
                    <div className="att-form-field">
                      <label>Late Grace (Minutes)</label>
                      <input
                        type="number"
                        min="0"
                        value={settingsForm.lateGraceMinutes}
                        onChange={(e) => setSettingsForm((p) => ({ ...p, lateGraceMinutes: e.target.value }))}
                        className="att-input"
                      />
                    </div>
                    <div className="att-form-field">
                      <label>Half-Day Threshold (Minutes)</label>
                      <input
                        type="number"
                        min="30"
                        value={settingsForm.halfDayThresholdMinutes}
                        onChange={(e) => setSettingsForm((p) => ({ ...p, halfDayThresholdMinutes: e.target.value }))}
                        className="att-input"
                      />
                    </div>
                    <div className="att-form-field">
                      <label>Duplicate Tap Debounce (Seconds)</label>
                      <input
                        type="number"
                        min="0"
                        value={settingsForm.debounceSeconds}
                        onChange={(e) => setSettingsForm((p) => ({ ...p, debounceSeconds: e.target.value }))}
                        className="att-input"
                      />
                    </div>
                    <div className="att-form-field">
                      <label>Auto-Sync Interval (Seconds)</label>
                      <input
                        type="number"
                        min="15"
                        value={settingsForm.syncIntervalSeconds}
                        onChange={(e) => setSettingsForm((p) => ({ ...p, syncIntervalSeconds: e.target.value }))}
                        className="att-input"
                      />
                    </div>
                  </div>

                  <div className="att-payroll-master-box" style={{ padding: '14px 16px' }}>
                    <label className="att-confirm-chk">
                      <input
                        type="checkbox"
                        checked={Boolean(settingsForm.saturdayShortShiftEnabled)}
                        onChange={(e) => setSettingsForm((p) => ({ ...p, saturdayShortShiftEnabled: e.target.checked }))}
                      />
                      <span>
                        <strong>Saturday Short Shift Timing (Half-Day Office Hours):</strong> Arriving on Saturday at the configured start time counts as <strong>Present</strong> (no late flag &amp; no salary deduction).
                      </span>
                    </label>
                    {settingsForm.saturdayShortShiftEnabled && (
                      <div className="att-form-grid-3">
                        <div className="att-form-field">
                          <label>Saturday Start Time (IST)</label>
                          <input
                            type="time"
                            value={settingsForm.saturdayShiftStartTime}
                            onChange={(e) => setSettingsForm((p) => ({ ...p, saturdayShiftStartTime: e.target.value }))}
                            className="att-input"
                          />
                        </div>
                        <div className="att-form-field">
                          <label>Saturday End Time (IST)</label>
                          <input
                            type="time"
                            value={settingsForm.saturdayShiftEndTime}
                            onChange={(e) => setSettingsForm((p) => ({ ...p, saturdayShiftEndTime: e.target.value }))}
                            className="att-input"
                          />
                        </div>
                        <div className="att-form-field">
                          <label>Saturday Half-Day Threshold (Minutes)</label>
                          <input
                            type="number"
                            min="30"
                            value={settingsForm.saturdayHalfDayThresholdMinutes}
                            onChange={(e) => setSettingsForm((p) => ({ ...p, saturdayHalfDayThresholdMinutes: e.target.value }))}
                            className="att-input"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="att-form-field">
                    <label>Working Days (Auto-calculates per-day salary divisor from selected working days, e.g. Mon–Fri or Mon–Sat)</label>
                    <div className="att-weekdays-row">
                      {WEEKDAY_LABELS.map((w) => (
                        <button
                          key={w.day}
                          type="button"
                          onClick={() => handleToggleWorkingDay(w.day)}
                          className={`att-wday-pill ${settingsForm.workingDays.includes(w.day) ? 'active' : ''}`}
                        >
                          {w.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {isAdmin && (
                    <div className="att-payroll-master-box">
                      <div className="att-payroll-master-hdr">
                        <div className="att-payroll-master-title">
                          <Calculator size={16} />
                          <span>Payroll &amp; Salary Deduction Calculation Master (Admin Only)</span>
                        </div>
                        <span className="att-payroll-sub">
                          Per-day salary divides automatically by each employee&apos;s active Working Days in the month (Mon–Fri, Mon–Sat, etc.)
                        </span>
                      </div>

                      <div className="att-form-grid-3">
                        {selectedRuleEmployeeId !== 'company' && (
                          <div className="att-form-field">
                            <label>Employee Monthly Salary (₹)</label>
                            <input
                              type="number"
                              min="0"
                              step="1"
                              placeholder="e.g. 25000"
                              value={selectedEmpSalary}
                              onChange={(e) => setSelectedEmpSalary(e.target.value)}
                              className="att-input"
                            />
                          </div>
                        )}
                        <div className="att-form-field">
                          <label>Half-Day Deduction (% of 1 Day)</label>
                          <input
                            type="number"
                            min="0"
                            max="200"
                            value={settingsForm.halfDayDeductionPct}
                            onChange={(e) => setSettingsForm((p) => ({ ...p, halfDayDeductionPct: e.target.value }))}
                            className="att-input"
                          />
                        </div>
                        <div className="att-form-field">
                          <label>Full-Day Absent Deduction (% of 1 Day)</label>
                          <input
                            type="number"
                            min="0"
                            max="300"
                            value={settingsForm.fullDayDeductionPct}
                            onChange={(e) => setSettingsForm((p) => ({ ...p, fullDayDeductionPct: e.target.value }))}
                            className="att-input"
                          />
                        </div>
                        <div className="att-form-field">
                          <label>Free Late Arrivals / Month (Excused)</label>
                          <input
                            type="number"
                            min="0"
                            max="31"
                            value={settingsForm.lateFreeCountPerMonth}
                            onChange={(e) => setSettingsForm((p) => ({ ...p, lateFreeCountPerMonth: e.target.value }))}
                            className="att-input"
                          />
                        </div>
                        <div className="att-form-field">
                          <label>Late Penalty From {(Number(settingsForm.lateFreeCountPerMonth) || 0) + 1}th Late (% of 1 Day)</label>
                          <input
                            type="number"
                            min="0"
                            max="200"
                            value={settingsForm.latePenaltyDeductionPct}
                            onChange={(e) => setSettingsForm((p) => ({ ...p, latePenaltyDeductionPct: e.target.value }))}
                            className="att-input"
                          />
                        </div>
                        <div className="att-form-field">
                          <label>Monthly Paid Leaves Allowed (₹0 Cut)</label>
                          <input
                            type="number"
                            min="0"
                            max="31"
                            value={settingsForm.paidLeavesPerMonth}
                            onChange={(e) => setSettingsForm((p) => ({ ...p, paidLeavesPerMonth: e.target.value }))}
                            className="att-input"
                          />
                        </div>
                        <div className="att-form-field">
                          <label>Monthly Free Half-Days Allowed (₹0 Cut)</label>
                          <input
                            type="number"
                            min="0"
                            max="31"
                            value={settingsForm.freeHalfDaysPerMonth}
                            onChange={(e) => setSettingsForm((p) => ({ ...p, freeHalfDaysPerMonth: e.target.value }))}
                            className="att-input"
                          />
                        </div>
                      </div>

                      <div className="att-payroll-chk-row">
                        <label className="att-confirm-chk">
                          <input
                            type="checkbox"
                            checked={Boolean(settingsForm.sundaySandwichEnabled)}
                            onChange={(e) => setSettingsForm((p) => ({ ...p, sundaySandwichEnabled: e.target.checked }))}
                          />
                          <span>
                            <strong>Sunday-Only Sandwich Rule:</strong> Saturday is counted as a working day; if an employee is absent on both Saturday &amp; Monday, deduct Sunday too ({settingsForm.fullDayDeductionPct || 100}% of 1 day).
                          </span>
                        </label>
                      </div>
                    </div>
                  )}

                  <div className="att-form-actions">
                    <button type="submit" disabled={savingSettings || loadingRuleScope} className="att-btn-primary">
                      <ShieldCheck size={15} />
                      <span>
                        {savingSettings
                          ? 'Saving & Recalculating...'
                          : selectedRuleEmployeeId === 'company'
                            ? 'Save Company Defaults & Recalculate'
                            : 'Save Individual Employee Rules & Recalculate'}
                      </span>
                    </button>
                  </div>
                </form>
              </div>

              {/* Controlled Historical Import (Super Admin Only) */}
              {isAdmin && (
                <div className="att-card">
                  <div className="att-card-hdr">
                    <h3><Database size={17} /> Controlled Historical Import (Gated)</h3>
                    <p>
                      Routine auto-sync only reads new punches. Use this option strictly when you intentionally want to backfill old machine records.
                      {!directLanEnabled && ' In Cloud mode, run: node src/connector.mjs --historical --confirm inside biometric-connector.'}
                    </p>
                  </div>

                  {directLanEnabled && (
                    <div className="att-hist-import-box">
                      <div className="att-date-filters">
                        <div className="att-date-field">
                          <label>From (Optional)</label>
                          <DateInputDMY value={histImportFrom} onChange={(e) => setHistImportFrom(e.target.value)} className="att-date-input" />
                        </div>
                        <div className="att-date-field">
                          <label>To (Optional)</label>
                          <DateInputDMY value={histImportTo} onChange={(e) => setHistImportTo(e.target.value)} className="att-date-input" />
                        </div>
                      </div>
                      <label className="att-confirm-chk">
                        <input
                          type="checkbox"
                          checked={histImportConfirm}
                          onChange={(e) => setHistImportConfirm(e.target.checked)}
                        />
                        <span>I confirm importing historical punches safely with deduplication enabled.</span>
                      </label>
                      <button
                        type="button"
                        onClick={handleHistoricalImport}
                        disabled={importingHist || !histImportConfirm}
                        className="att-btn-secondary"
                      >
                        <Database size={15} />
                        <span>{importingHist ? 'Importing...' : 'Run Confirmed Historical Import'}</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Recent Sync Audit Logs */}
              <div className="att-card">
                <div className="att-card-hdr">
                  <h3><Sparkles size={17} /> Recent Sync Logs</h3>
                  <p>Last 15 automatic, manual, and historical sync executions.</p>
                </div>
                <div className="att-table-wrap">
                  <table className="att-table">
                    <thead>
                      <tr>
                        <th>Time (IST)</th>
                        <th>Trigger</th>
                        <th>Status</th>
                        <th>Scanned</th>
                        <th>Inserted</th>
                        <th>Duplicates Skipped</th>
                        <th>Unmapped</th>
                        <th>Error</th>
                      </tr>
                    </thead>
                    <tbody>
                      {syncLogs.length === 0 ? (
                        <tr><td colSpan="8" className="att-empty-td">No sync logs recorded yet.</td></tr>
                      ) : (
                        syncLogs.map((log) => (
                          <tr key={log._id}>
                            <td className="att-mono">{formatIstDateTime(log.finishedAt || log.createdAt)}</td>
                            <td>{log.triggerType}</td>
                            <td>
                              <span className={`att-status-pill ${log.status === 'success' ? 'st-present' : 'st-absent'}`}>
                                {log.status}
                              </span>
                            </td>
                            <td>{log.recordsScanned}</td>
                            <td><strong>{log.newPunchesInserted}</strong></td>
                            <td>{log.duplicatesSkipped}</td>
                            <td>{log.unmappedPunchCount}</td>
                            <td className="att-err-cell">{log.errorMessage || '—'}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
            </>
          )}
        </div>
      </main>

      {/* Individual Employee Full Monthly Performance & Payroll Report Modal */}
      {monthlySheetTarget && (() => {
        const emp = monthlySheetTarget;
        const perf = emp.performance || {};
        const p = emp.payroll || {};
        const totalEvaluatedDays = Math.max(1, (emp.presentDays || 0) + (emp.halfDays || 0) + (emp.absentDays || 0) + (emp.missingPunchDays || 0));
        const presPct = Math.round(((emp.presentDays || 0) / totalEvaluatedDays) * 100);
        const halfPct = Math.round(((emp.halfDays || 0) / totalEvaluatedDays) * 100);
        const absPct = Math.round(((emp.absentDays || 0) / totalEvaluatedDays) * 100);
        const missPct = Math.max(0, 100 - presPct - halfPct - absPct);
        const regPct = perf.regularityPct ?? 0;
        const puncPct = perf.punctualityPct ?? 0;
        const circ = 2 * Math.PI * 42;
        const regDash = (regPct / 100) * circ;
        const maxChartHoursMins = Math.max(
          600,
          ...Array.from({ length: daysInMonth }, (_, i) => emp.days?.[i + 1]?.workingMinutes || 0)
        );

        return (
          <div className="att-modal-backdrop" onClick={() => setMonthlySheetTarget(null)}>
            <div className="att-modal-card is-report" onClick={(e) => e.stopPropagation()}>
              <div className="att-modal-hdr">
                <div className="att-kundli-hdr-left">
                  <div className="att-emp-avatar">{(emp.name || 'E').charAt(0).toUpperCase()}</div>
                  <div>
                    <h3>
                      {emp.name} — {monthNames[reportMonth - 1]} {reportYear} Performance &amp; Attendance Report
                    </h3>
                    <span>
                      {emp.department || 'Staff'} · Bio ID: {emp.biometricId || 'Unmapped'} ·{' '}
                      {emp.hasCustomRules ? 'Custom Individual Rules' : 'Company Default Rules'} ·{' '}
                      Shift: {perf.shiftStartTime || '09:30'}–{perf.shiftEndTime || '18:30'}
                      {perf.saturdayShortShiftEnabled !== false ? ` (Sat: ${perf.saturdayShiftStartTime || '10:00'}–${perf.saturdayShiftEndTime || '16:00'})` : ''}
                    </span>
                  </div>
                </div>
                <div className="att-rep-modal-actions">
                  <button
                    type="button"
                    onClick={() => handleExportExcel(emp)}
                    className="att-btn-excel"
                    style={{ height: '36px', padding: '0 14px', fontSize: '0.78rem' }}
                  >
                    <FileSpreadsheet size={14} /> Export Employee Excel
                  </button>
                  <button type="button" onClick={() => setMonthlySheetTarget(null)} className="att-modal-close">
                    <X size={16} />
                  </button>
                </div>
              </div>

              <div className="att-modal-body is-report-body">
                {/* 6 Performance KPI Boxes */}
                <div className="att-rep-kpi-row">
                  <div className="att-rep-kpi is-violet">
                    <span>Regularity Ratio</span>
                    <strong>{regPct}%</strong>
                    <small>{emp.presentDays}P + {emp.halfDays}HD / {perf.elapsedWorkingDays || 0} work days</small>
                  </div>
                  <div className="att-rep-kpi is-green">
                    <span>On-Time Perfection</span>
                    <strong>{puncPct}%</strong>
                    <small>{emp.onTimeDays || 0} On-Time · {emp.lateDays || 0} Late</small>
                  </div>
                  <div className="att-rep-kpi is-indigo">
                    <span>Total Hours Worked</span>
                    <strong>{formatDuration(emp.totalWorkingMinutes)}</strong>
                    <small>Avg {formatDuration(perf.avgDailyMinutes || 0)} per attended day</small>
                  </div>
                  <div className="att-rep-kpi is-cyan">
                    <span>Extra Stay (After {perf.shiftEndTime || '18:30'})</span>
                    <strong>{formatDuration(perf.totalOvertimeMinutes || 0)}</strong>
                    <small>{perf.overtimeDays || 0}d stayed late (₹0 Extra Pay)</small>
                  </div>
                  <div className="att-rep-kpi is-rose">
                    <span>Absences &amp; Missing</span>
                    <strong>{emp.absentDays} Abs · {emp.missingPunchDays} MP</strong>
                    <small>{emp.halfDays} Half-Day(s)</small>
                  </div>
                </div>

                {/* Visual Ratio & Daily Working Hours Graphs */}
                <div className="att-rep-charts-grid">
                  {/* Chart 1: SVG Donut Ratio + Breakdown */}
                  <div className="att-rep-chart-card">
                    <div className="att-rep-chart-hdr">
                      <h4><Award size={15} /> Monthly Consistency &amp; Ratio Breakdown</h4>
                      <span>Attendance vs Punctuality</span>
                    </div>
                    <div className="att-donut-wrap">
                      <div className="att-donut-svg-box">
                        <svg viewBox="0 0 110 110" className="att-donut-svg">
                          <circle cx="55" cy="55" r="42" className="att-donut-bg" />
                          <circle
                            cx="55"
                            cy="55"
                            r="42"
                            className="att-donut-fg"
                            strokeDasharray={`${regDash} ${circ}`}
                            transform="rotate(-90 55 55)"
                          />
                        </svg>
                        <div className="att-donut-center">
                          <strong>{regPct}%</strong>
                          <span>Regular</span>
                        </div>
                      </div>

                      <div className="att-donut-legend">
                        <div className="att-leg-row">
                          <span className="att-leg-dot is-green" />
                          <span>Present ({emp.presentDays}d)</span>
                          <strong>{presPct}%</strong>
                        </div>
                        <div className="att-leg-row">
                          <span className="att-leg-dot is-amber" />
                          <span>Half-Day ({emp.halfDays}d)</span>
                          <strong>{halfPct}%</strong>
                        </div>
                        <div className="att-leg-row">
                          <span className="att-leg-dot is-rose" />
                          <span>Absent ({emp.absentDays}d)</span>
                          <strong>{absPct}%</strong>
                        </div>
                        <div className="att-leg-row">
                          <span className="att-leg-dot is-violet" />
                          <span>Missing Punch ({emp.missingPunchDays}d)</span>
                          <strong>{missPct}%</strong>
                        </div>
                        <div className="att-leg-row is-sep">
                          <span className="att-leg-dot is-cyan" />
                          <span>On-Time Arrivals</span>
                          <strong>{puncPct}%</strong>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Chart 2: Day 1..31 Working Hours + Extra Stay Bar Chart */}
                  <div className="att-rep-chart-card">
                    <div className="att-rep-chart-hdr">
                      <h4><BarChart3 size={15} /> Day-by-Day Working Hours &amp; Extra Stay Chart</h4>
                      <span>Click any day bar to open Kundli</span>
                    </div>
                    <div className="att-bar-chart-scroll">
                      <div className="att-bar-chart">
                        {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((d) => {
                          const dStr = `${reportYear}-${String(reportMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                          const dayObj = emp.days?.[d] || { status: '—' };
                          const totalMins = dayObj.workingMinutes || 0;
                          const otMins = dayObj.overtimeMinutes || 0;
                          const baseMins = Math.max(0, totalMins - otMins);
                          const baseH = totalMins > 0 ? Math.max(6, Math.round((baseMins / maxChartHoursMins) * 100)) : 0;
                          const otH = otMins > 0 ? Math.max(4, Math.round((otMins / maxChartHoursMins) * 100)) : 0;
                          const ded = p.dayDeductions?.[d] || null;
                          const stSlug = String(dayObj.status || 'none').toLowerCase().replace(/\s+/g, '-');

                          return (
                            <div
                              key={d}
                              className="att-bar-col"
                              title={`${formatDateDMY(dStr)}: ${dayObj.status}${totalMins > 0 ? ` · ${formatDuration(totalMins)}` : ''}${otMins > 0 ? ` (+${formatDuration(otMins)} Extra Stay)` : ''}`}
                              onClick={() => handleOpenKundli({ emp, dateStr: dStr, dayNumber: d, dayObj, deduction: ded })}
                            >
                              <div className="att-bar-slot">
                                {totalMins > 0 ? (
                                  <div className="att-bar-stack" style={{ height: `${Math.min(100, baseH + otH)}%` }}>
                                    {otMins > 0 && <div className="att-bar-seg-ot" style={{ flexGrow: otH }} />}
                                    <div className={`att-bar-seg-base st-${stSlug}`} style={{ flexGrow: Math.max(1, baseH) }} />
                                  </div>
                                ) : (
                                  <div className={`att-bar-dot st-${stSlug}`} />
                                )}
                              </div>
                              <span className="att-bar-day">{d}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                    <div className="att-bar-legend">
                      <span><i className="is-hd" /> Half-Day</span>
                      <span><i className="is-abs" /> Absent</span>
                    </div>
                  </div>
                </div>

                {/* Admin-Only Payroll Statement */}
                {isAdmin && p && Number(p.monthlySalary) > 0 && (
                  <div className="att-sheet-summary-grid is-6col">
                    <div className="att-sheet-stat">
                      <span>Monthly Salary</span>
                      <strong>{formatINR(p.monthlySalary)}</strong>
                    </div>
                    <div className="att-sheet-stat">
                      <span>Per-Day Rate</span>
                      <strong>{formatINR(p.perDayRate)} / {p.divisorDays}d</strong>
                    </div>
                    <div className="att-sheet-stat is-cut">
                      <span>Half-Day Cut ({emp.halfDays})</span>
                      <strong>-{formatINR(p.halfDayDeduction)}</strong>
                    </div>
                    <div className="att-sheet-stat is-cut">
                      <span>Late Penalty ({p.chargeableLateDays || 0} chargeable)</span>
                      <strong>-{formatINR(p.lateDeduction || 0)}</strong>
                    </div>
                    <div className="att-sheet-stat is-cut">
                      <span>Absent Cut ({emp.absentDays}d{p.sandwichSundaysCount > 0 ? ` + ${p.sandwichSundaysCount} Sun` : ''})</span>
                      <strong>-{formatINR((p.fullDayAbsentDeduction || 0) + (p.consecutiveLeaveDeduction || 0) + (p.sandwichSundayDeduction || 0))}</strong>
                    </div>
                    <div className="att-sheet-stat is-net">
                      <span>Net Payable ({emp.paidLeaveDays || 0} Paid Leave)</span>
                      <strong>{formatINR(p.netPayableSalary)}</strong>
                    </div>
                  </div>
                )}

                {/* Complete Day-by-Day Log Table */}
                <div className="att-table-wrap">
                  <table className="att-table att-sheet-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Day</th>
                        <th>Status</th>
                        <th>Punch-In</th>
                        <th>Punch-Out</th>
                        <th>Hours Worked</th>
                        <th>Extra Stay (&gt; Shift End)</th>
                        <th>Punctuality</th>
                        {isAdmin && <th className="att-th-right">Salary Cut</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((d) => {
                        const dStr = `${reportYear}-${String(reportMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                        const dayObj = emp.days?.[d] || { status: '—' };
                        const dowName = new Intl.DateTimeFormat('en-IN', {
                          timeZone: 'Asia/Kolkata',
                          weekday: 'short'
                        }).format(new Date(`${dStr}T12:00:00+05:30`));
                        const ded = p.dayDeductions?.[d];
                        return (
                          <tr
                            key={dStr}
                            className={`att-row-clickable ${dayObj.status === 'Upcoming' ? 'att-row-upcoming' : ''}`}
                            onClick={() => handleOpenKundli({ emp, dateStr: dStr, dayNumber: d, dayObj, deduction: ded })}
                          >
                            <td className="att-tbl-date">{formatDateDMY(dStr)}</td>
                            <td>{dowName}</td>
                            <td>
                              <span className={`att-status-pill st-${String(dayObj.status || 'none').toLowerCase().replace(/\s+/g, '-')}`}>
                                {dayObj.status}
                              </span>
                            </td>
                            <td className="att-mono att-time-val">{formatIstTime(dayObj.firstInAt)}</td>
                            <td className="att-mono att-time-val">{formatIstTime(dayObj.lastOutAt)}</td>
                            <td className="att-mono att-hrs-val">
                              {dayObj.workingMinutes > 0 ? formatDuration(dayObj.workingMinutes) : '—'}
                            </td>
                            <td>
                              {dayObj.overtimeMinutes > 0 ? (
                                <span className="att-ot-badge">+{formatDuration(dayObj.overtimeMinutes)} (after {dayObj.shiftEndTime})</span>
                              ) : (
                                <span className="att-muted-dash">—</span>
                              )}
                            </td>
                            <td>
                              {dayObj.isLate ? (
                                <span className="att-late-inline">+{dayObj.lateByMinutes || 0}m Late</span>
                              ) : dayObj.firstInAt ? (
                                <span className="att-live-text">On Time</span>
                              ) : (
                                <span className="att-muted-dash">—</span>
                              )}
                            </td>
                            {isAdmin && (
                              <td className="att-td-right">
                                {ded && ded.amount > 0 ? (
                                  <div>
                                    <span className="att-pay-cut">-{formatINR(ded.amount)}</span>
                                    <div className="att-emp-dept">{ded.reason}</div>
                                  </div>
                                ) : '—'}
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Full Employee & Day Kundli Inspector Modal */}
      {kundliTarget && (
        <div className="att-modal-backdrop" onClick={() => setKundliTarget(null)}>
          <div className="att-modal-card is-wide" onClick={(e) => e.stopPropagation()}>
            <div className="att-modal-hdr">
              <div className="att-kundli-hdr-left">
                <div className="att-emp-avatar">
                  {(kundliTarget.emp?.name || 'E').charAt(0).toUpperCase()}
                </div>
                <div>
                  <h3>{kundliTarget.emp?.name || 'Employee'} — Full Attendance Kundli</h3>
                  <span>
                    {formatDateDMY(kundliTarget.dateStr)} · Bio ID: {kundliTarget.emp?.biometricId || 'Unmapped'} ·{' '}
                    {kundliTarget.emp?.department || 'Staff'}
                    {kundliTarget.emp?.hasCustomRules ? ' · Custom Rules' : ''}
                  </span>
                </div>
              </div>
              <button type="button" onClick={() => setKundliTarget(null)} className="att-modal-close">
                <X size={16} />
              </button>
            </div>

            <div className="att-modal-body">
              <div className="att-kundli-grid">
                <div className="att-kundli-box">
                  <div className="att-kundli-box-title"><Clock size={15} /> Selected Day Summary</div>
                  <div className="att-kundli-kv-grid">
                    <div>
                      <span>Status</span>
                      <strong className={`att-status-pill st-${String(kundliTarget.dayObj?.status || 'absent').toLowerCase().replace(/\s+/g, '-')}`}>
                        {kundliTarget.dayObj?.status || '—'}
                      </strong>
                    </div>
                    <div>
                      <span>Punch-In (IST)</span>
                      <strong className="att-mono">{formatIstTime(kundliTarget.dayObj?.firstInAt)}</strong>
                    </div>
                    <div>
                      <span>Punch-Out (IST)</span>
                      <strong className="att-mono">{formatIstTime(kundliTarget.dayObj?.lastOutAt)}</strong>
                    </div>
                    <div>
                      <span>Working Hours</span>
                      <strong>{formatDuration(kundliTarget.dayObj?.workingMinutes)}</strong>
                    </div>
                    <div>
                      <span>Punctuality</span>
                      <strong>
                        {kundliTarget.dayObj?.isLate
                          ? <span className="att-late-tag">Late by {kundliTarget.dayObj.lateByMinutes || 0}m</span>
                          : 'On Time'}
                      </strong>
                    </div>
                    {isAdmin && kundliTarget.emp?.appliedRules && (
                      <div>
                        <span>Shift Rule</span>
                        <strong>
                          {new Date(`${kundliTarget.dateStr}T12:00:00+05:30`).getDay() === 6 && kundliTarget.emp.appliedRules.saturdayShortShiftEnabled
                            ? `${kundliTarget.emp.appliedRules.saturdayShiftStartTime}–${kundliTarget.emp.appliedRules.saturdayShiftEndTime} (Sat)`
                            : `${kundliTarget.emp.appliedRules.shiftStartTime}–${kundliTarget.emp.appliedRules.shiftEndTime}`}
                        </strong>
                      </div>
                    )}
                  </div>
                </div>

                {isAdmin && kundliTarget.emp?.payroll && (
                  <div className="att-kundli-box">
                    <div className="att-kundli-box-title"><IndianRupee size={15} /> Day &amp; Month Salary Kundli</div>
                    <div className="att-kundli-kv-grid">
                      <div>
                        <span>Monthly Salary</span>
                        <strong>
                          {Number(kundliTarget.emp.payroll.monthlySalary) > 0
                            ? formatINR(kundliTarget.emp.payroll.monthlySalary)
                            : 'Not Set'}
                        </strong>
                      </div>
                      <div>
                        <span>Per-Day Rate</span>
                        <strong>{formatINR(kundliTarget.emp.payroll.perDayRate)} / {kundliTarget.emp.payroll.divisorDays}d</strong>
                      </div>
                      <div>
                        <span>This Day Cut</span>
                        <strong className={kundliTarget.deduction?.amount > 0 ? 'att-pay-cut' : ''}>
                          {kundliTarget.deduction?.amount > 0
                            ? `-${formatINR(kundliTarget.deduction.amount)} (${kundliTarget.deduction.reason})`
                            : '₹0 (No Cut)'}
                        </strong>
                      </div>
                      <div>
                        <span>Month Net Payable</span>
                        <strong className="att-pay-net">
                          {Number(kundliTarget.emp.payroll.monthlySalary) > 0
                            ? formatINR(kundliTarget.emp.payroll.netPayableSalary)
                            : '—'}
                        </strong>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {kundliTarget.emp?.presentDays !== undefined && (
                <div className="att-sheet-summary-grid" style={{ marginTop: '14px' }}>
                  <div className="att-sheet-stat">
                    <span>Month Present</span>
                    <strong>{kundliTarget.emp.presentDays} Days</strong>
                  </div>
                  <div className="att-sheet-stat is-cut">
                    <span>Month Absent</span>
                    <strong>{kundliTarget.emp.absentDays} Days</strong>
                  </div>
                  <div className="att-sheet-stat">
                    <span>Month Half-Day</span>
                    <strong>{kundliTarget.emp.halfDays} Days</strong>
                  </div>
                  <div className="att-sheet-stat">
                    <span>Month Late</span>
                    <strong>{kundliTarget.emp.lateDays} Days</strong>
                  </div>
                  <div className="att-sheet-stat is-net">
                    <span>Total Hours</span>
                    <strong>{formatDuration(kundliTarget.emp.totalWorkingMinutes)}</strong>
                  </div>
                </div>
              )}

              <div className="att-kundli-box" style={{ marginTop: '14px' }}>
                <div className="att-kundli-box-title"><Fingerprint size={15} /> Biometric Verification Timeline</div>
                {loadingPunches ? (
                  <div className="att-empty-box">Loading biometric device logs...</div>
                ) : rawDayPunches.length === 0 ? (
                  <div className="att-empty-box">No biometric punches recorded for this date.</div>
                ) : (
                  <div className="att-raw-list">
                    {rawDayPunches.map((p, idx) => (
                      <div key={p._id || idx} className={`att-raw-item-wrap ${p.fieldProof?.rejected ? 'is-rejected' : ''}`}>
                        <div className="att-raw-item">
                          <span className="att-raw-idx">#{idx + 1}</span>
                          <span className="att-mono att-raw-time">{formatIstTime(p.punchedAt)}</span>
                          <span className="att-raw-dir">{p.resolvedDirection || 'VERIFIED'}</span>
                          <span className="att-raw-src">
                            {p.source === 'field_remote' ? 'FIELD VISIT (GPS + SELFIE)' : p.source}
                          </span>
                          {p.fieldProof?.rejected && (
                            <span className="att-field-rejected-pill">REJECTED FAKE</span>
                          )}
                        </div>
                        {p.source === 'field_remote' && p.fieldProof && (
                          <div className="att-field-proof-card">
                            {p.fieldProof.selfieDataUrl && (
                              <img
                                src={p.fieldProof.selfieDataUrl}
                                alt="Field visit live selfie"
                                className="att-field-selfie-thumb att-selfie-clickable"
                                title="Click to zoom full photo"
                                onClick={() => setSelfieLightbox({
                                  src: p.fieldProof.selfieDataUrl,
                                  name: kundliTarget.emp?.name || 'Employee',
                                  time: formatIstTime(p.punchedAt),
                                  direction: p.resolvedDirection,
                                  note: p.fieldProof.visitNote || '',
                                  latitude: p.fieldProof.latitude,
                                  longitude: p.fieldProof.longitude,
                                  accuracyMeters: p.fieldProof.accuracyMeters
                                })}
                              />
                            )}
                            <div className="att-field-proof-meta">
                              <div><strong>Visit Purpose:</strong> {p.fieldProof.visitNote || '—'}</div>
                              <div className="att-field-proof-coords">
                                {p.fieldProof.latitude !== null && p.fieldProof.longitude !== null ? (
                                  <a
                                    href={`https://www.google.com/maps?q=${p.fieldProof.latitude},${p.fieldProof.longitude}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="att-map-link"
                                  >
                                    <Navigation size={12} />
                                    <span>View GPS Pin ({p.fieldProof.latitude}, {p.fieldProof.longitude})</span>
                                  </a>
                                ) : (
                                  <span>GPS: Unavailable</span>
                                )}
                              </div>
                              {p.fieldProof.rejected && (
                                <div className="att-field-rej-reason">
                                  Rejected Reason: {p.fieldProof.rejectedReason || 'Marked fake by Admin'}
                                </div>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ══ MODAL: FIELD CHECK-IN / CHECK-OUT (LIVE CAMERA + HIGH-ACCURACY GPS) ══ */}
      {fieldModalOpen && (
        <div className="att-modal-backdrop" onClick={closeFieldPunchModal}>
          <div className="att-modal-card is-field-modal" onClick={(e) => e.stopPropagation()}>
            <div className="att-modal-hdr">
              <div>
                <div className="att-module-badge" style={{ marginBottom: '6px' }}>
                  <ShieldCheck size={12} />
                  <span>Anti-Cheat Verified · Today ({todayIst} IST)</span>
                </div>
                <h3>
                  {fieldPunchType === 'IN'
                    ? 'Verified Field Check-In'
                    : fieldPunchType === 'VISIT_LOG'
                      ? 'Add Live Field Location & Remark'
                      : 'Verified Field Check-Out'}
                </h3>
                <p>Live browser camera selfie + high-accuracy GPS required. Server locks exact IST time.</p>
              </div>
              <button type="button" onClick={closeFieldPunchModal} className="att-modal-close">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSubmitFieldPunch} className="att-field-modal-body">
              <div className="att-field-modal-grid">
                {/* 1. Live Camera Selfie (No gallery upload allowed) */}
                <div className="att-field-step-box">
                  <div className="att-field-step-title">
                    <Camera size={15} />
                    <span>1. Live Camera Selfie (No gallery uploads)</span>
                  </div>
                  {fieldCameraError ? (
                    <div className="att-banner is-error" style={{ marginBottom: '8px' }}>
                      <AlertTriangle size={15} />
                      <span>{fieldCameraError}</span>
                      <button type="button" onClick={startFieldCamera} className="att-btn-secondary is-sm">Retry Camera</button>
                    </div>
                  ) : fieldSelfieDataUrl ? (
                    <div className="att-selfie-preview-wrap">
                      <img src={fieldSelfieDataUrl} alt="Captured selfie preview" className="att-selfie-preview-img" />
                      <div className="att-selfie-ok-row">
                        <span className="att-gps-verified-pill" style={{ padding: '5px 10px' }}>
                          <CheckCircle2 size={14} /> <span>Selfie Captured</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setFieldSelfieDataUrl('');
                            startFieldCamera();
                          }}
                          className="att-btn-secondary is-sm"
                        >
                          Retake
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="att-camera-live-wrap">
                      <video ref={fieldVideoRef} autoPlay playsInline muted className="att-camera-video" />
                      <button type="button" onClick={handleCaptureSelfie} className="att-btn-primary">
                        <Camera size={15} />
                        <span>Capture Live Selfie</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Right Column: GPS + Visit Purpose */}
                <div className="att-field-right-col">
                  {/* 2. High-Accuracy GPS Location */}
                  <div className="att-field-step-box">
                    <div className="att-field-step-title">
                      <Navigation size={15} />
                      <span>2. Live GPS Coordinates</span>
                      <button
                        type="button"
                        onClick={fetchHighAccuracyGps}
                        disabled={fieldCapturingLoc}
                        className="att-btn-secondary is-sm"
                        style={{ marginLeft: 'auto' }}
                      >
                        {fieldCapturingLoc ? 'Locating...' : 'Refresh GPS'}
                      </button>
                    </div>
                    {fieldLocationError && (
                      <div className="att-banner is-error" style={{ margin: '4px 0 0' }}>
                        <AlertTriangle size={15} />
                        <span>{fieldLocationError}</span>
                      </div>
                    )}
                    {fieldLocation ? (
                      <div className="att-gps-verified-pill">
                        <CheckCircle2 size={15} />
                        <span>
                          GPS Locked: <strong>{fieldLocation.latitude}, {fieldLocation.longitude}</strong>
                        </span>
                      </div>
                    ) : !fieldLocationError && (
                      <div className="att-gps-waiting-pill">Acquiring browser location coordinates...</div>
                    )}
                  </div>

                  {/* 3. Client / Site Visit Purpose Note */}
                  <div className="att-field-step-box" style={{ flex: 1 }}>
                    <label className="att-field-step-title" htmlFor="att-field-visit-note">
                      <MapPin size={15} />
                      <span>3. Client Name &amp; Field Visit Remark (Required)</span>
                    </label>
                    <textarea
                      id="att-field-visit-note"
                      rows={4}
                      maxLength={300}
                      value={fieldVisitNote}
                      onChange={(e) => setFieldVisitNote(e.target.value)}
                      placeholder="e.g., Client meeting at Ashram Road site with Mr. Shah regarding CRM demo"
                      className="att-field-textarea"
                      required
                    />
                    <div className="att-char-hint">{fieldVisitNote.trim().length}/300 chars (min 5)</div>
                  </div>
                </div>
              </div>

              <div className="att-modal-footer-actions">
                <button type="button" onClick={closeFieldPunchModal} className="att-btn-secondary">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingFieldPunch || !fieldSelfieDataUrl || !fieldLocation || fieldVisitNote.trim().length < 5}
                  className="att-btn-primary"
                >
                  <ShieldCheck size={15} />
                  <span>
                    {submittingFieldPunch
                      ? 'Submitting Verified Punch...'
                      : fieldPunchType === 'IN'
                        ? 'Submit Verified Field Check-In'
                        : fieldPunchType === 'VISIT_LOG'
                          ? 'Save Location & Visit Remark'
                          : 'Submit Verified Field Check-Out'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ══ MODAL: FULL-SIZE SELFIE PHOTO LIGHTBOX ══ */}
      {selfieLightbox && (
        <div
          className="att-modal-backdrop is-lightbox-top"
          onClick={() => setSelfieLightbox(null)}
        >
          <div className="att-modal-card is-selfie-lightbox" onClick={(e) => e.stopPropagation()}>
            <div className="att-modal-hdr">
              <div>
                <h3>{selfieLightbox.name} — Field Selfie Proof</h3>
                <p>
                  {selfieLightbox.direction === 'IN'
                    ? 'Field Check-In'
                    : selfieLightbox.direction === 'OUT'
                      ? 'Field Check-Out'
                      : 'Live Visit Remark'} · {selfieLightbox.time} (IST)
                </p>
              </div>
              <button type="button" onClick={() => setSelfieLightbox(null)} className="att-modal-close">
                <X size={18} />
              </button>
            </div>
            <div className="att-lightbox-body">
              <img
                src={selfieLightbox.src}
                alt={`${selfieLightbox.name} full selfie`}
                className="att-lightbox-full-img"
              />
              {selfieLightbox.note && (
                <div className="att-lightbox-note">
                  <strong>Visit Remark:</strong> {selfieLightbox.note}
                </div>
              )}
              {selfieLightbox.latitude !== null && selfieLightbox.longitude !== null && (
                <a
                  href={`https://www.google.com/maps?q=${selfieLightbox.latitude},${selfieLightbox.longitude}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="att-map-link"
                >
                  <Navigation size={13} />
                  <span>Open GPS Location ({selfieLightbox.latitude}, {selfieLightbox.longitude})</span>
                </a>
              )}
            </div>
          </div>
        </div>
      )}

    </div>
  );
}


'use client';

import React, { useState, useEffect, useMemo, useTransition } from 'react';
import ProFilterDropdown from '../common/ProFilterDropdown';
import DateInputDMY from '../common/DateInputDMY';
import { formatDateDMY } from '../../utils/crmStore';
import {
  Calendar,
  Check,
  CheckCircle2,
  ClipboardCheck,
  RotateCcw,
  Snowflake,
  User,
  Users,
  XCircle
} from 'lucide-react';

// Fast zero-regex date normalizer for YYYY-MM-DD, ISO timestamps, or DD-MM-YYYY
function fastParseYMD(val) {
  if (!val || val === '—') return '';
  const s = typeof val === 'string' ? val.trim() : String(val).trim();
  const len = s.length;
  if (len >= 10 && s.charCodeAt(4) === 45 && s.charCodeAt(7) === 45) {
    return s.slice(0, 10);
  }
  if (len === 10 && (s.charCodeAt(2) === 45 || s.charCodeAt(2) === 47) && (s.charCodeAt(5) === 45 || s.charCodeAt(5) === 47)) {
    return `${s.slice(6, 10)}-${s.slice(3, 5)}-${s.slice(0, 2)}`;
  }
  return '';
}

function getNormalizedEntryDate(rawVal, fallbackIso) {
  return fastParseYMD(rawVal) || fastParseYMD(fallbackIso);
}

const EmployeeSummaryRow = React.memo(function EmployeeSummaryRow({
  emp,
  index,
  isActiveEmp,
  showingOtherDate,
  targetReportDateFormatted,
  onSelectEmp
}) {
  const initials = (emp.name || 'S')
    .split(' ')
    .filter(Boolean)
    .map((n) => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);

  return (
    <tr
      onClick={() => onSelectEmp(emp.key, false)}
      className={`fup-daily-emp-row ${isActiveEmp ? 'is-selected' : ''}`}
    >
      <td data-label="#" style={{ fontWeight: 700, color: 'var(--text-tertiary)' }}>
        {index + 1}
      </td>
      <td data-label="Employee">
        <div className="fup-daily-emp-cell">
          <span className="fup-daily-avatar">{initials}</span>
          <div>
            <span className="fup-daily-emp-name">{emp.name}</span>
            {emp.role && <span className="fup-daily-emp-role">{emp.role}</span>}
          </div>
        </div>
      </td>
      <td data-label="Today">
        <span className={`fup-daily-num-badge ${emp.todayCount > 0 ? 'has-count' : ''}`}>
          {emp.todayCount}
        </span>
      </td>
      {showingOtherDate && (
        <td data-label={targetReportDateFormatted}>
          <span className={`fup-daily-num-badge is-date-count ${emp.selectedDateCount > 0 ? 'has-count' : ''}`}>
            {emp.selectedDateCount}
          </span>
        </td>
      )}
      <td data-label="Activity">
        {emp.todayCount > 0 ? (
          <span className="status-badge-active">
            <span className="dot-green" /> Active
          </span>
        ) : (
          <span className="fup-daily-num-badge">0 Today</span>
        )}
      </td>
      <td data-label="Action" style={{ textAlign: 'right' }}>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSelectEmp(emp.key, true);
          }}
          className={`fup-daily-act-btn ${isActiveEmp ? 'is-active' : ''}`}
        >
          {isActiveEmp ? <><Check size={13} /> Viewing</> : `View List (${emp.selectedDateCount})`}
        </button>
      </td>
    </tr>
  );
});

const DailyReportCustomerRow = React.memo(function DailyReportCustomerRow({
  item,
  rowIndex,
  isAdmin,
  onOpenManageModal
}) {
  const rawLeadStatus = String(item.leadStatus || 'Warm').toLowerCase();
  const isWon = rawLeadStatus === 'deal done' || rawLeadStatus === 'won';
  const isLost = rawLeadStatus === 'deal cancelled' || rawLeadStatus === 'lost';
  const isCold = rawLeadStatus.includes('cold');
  const subMeta = [item.company, item.inquiryNo].filter(Boolean).join(' · ');

  return (
    <tr className="fup-daily-row">
      <td data-label="#" className="col-sr" style={{ fontWeight: 700, color: 'var(--text-tertiary)' }}>
        {rowIndex}
      </td>
      <td data-label="Customer" className="col-cust">
        <div>
          <button
            type="button"
            onClick={() => item._thread && onOpenManageModal(item._thread)}
            className="fup-daily-cust-btn"
            title="Click to open Customer Follow-Up History"
          >
            {item.customerName}
          </button>
          {subMeta && <span className="fup-daily-cust-sub">{subMeta}</span>}
        </div>
      </td>
      <td data-label="Phone" className="col-phone">
        {item.phone && item.phone !== '—' ? (
          <a href={`tel:${item.phone}`} className="fup-daily-phone-link">
            {item.phone}
          </a>
        ) : (
          <span>—</span>
        )}
      </td>
      {isAdmin && (
        <td data-label="Taken By" className="col-emp">
          <span className="fup-daily-taken-chip">
            <User size={12} /> {item.employeeName}
          </span>
        </td>
      )}
      <td data-label="Follow-Up Type" className="col-type">
        <span className="fup-daily-type-chip">{item.followupType}</span>
      </td>
      <td data-label="Lead Status" className="col-status">
        {isWon ? (
          <span className="status-badge-won">
            <CheckCircle2 size={12} /> Won
          </span>
        ) : isLost ? (
          <span className="status-badge-lost">
            <XCircle size={12} /> Lost
          </span>
        ) : isCold ? (
          <span className="status-badge-cold">
            <Snowflake size={12} /> Cold Lead
          </span>
        ) : (
          <span className={`lead-status-pill st-${rawLeadStatus.replace(/\s+/g, '-')}`}>
            {item.leadStatus}
          </span>
        )}
      </td>
      <td data-label="Notes" className="col-notes fup-daily-notes-cell">
        {item.notes}
      </td>
      <td data-label="Next Follow-Up" className="col-next">
        <span className="date-badge">
          <Calendar size={12} className="dt-icon" />
          <span>
            {item.nextFollowupDate && item.nextFollowupDate !== '—'
              ? formatDateDMY(item.nextFollowupDate)
              : '—'}
          </span>
        </span>
      </td>
    </tr>
  );
});

const DailyFollowupReportCard = React.memo(function DailyFollowupReportCard({
  followups,
  employees,
  user,
  isAdmin,
  todayStr,
  onOpenManageModal
}) {
  const [mounted, setMounted] = useState(false);
  const [dailyReportDate, setDailyReportDate] = useState(todayStr);
  const [dailyReportEmp, setDailyReportEmp] = useState('all');
  const [showDailyCustomers, setShowDailyCustomers] = useState(true);
  const [dailyReportPage, setDailyReportPage] = useState(1);
  const [dailyReportPageSize, setDailyReportPageSize] = useState(10);
  const [, startTransition] = useTransition();

  useEffect(() => {
    setMounted(true);
  }, []);

  const [chunkProgress, setChunkProgress] = useState(null);
  const [reportBase, setReportBase] = useState({
    todayTotal: 0,
    selfSelectedDateCount: 0,
    employeeList: [],
    selectedDateEntries: [],
    targetReportDate: todayStr
  });

  // Reset to page 1 when filters/date/pageSize change
  useEffect(() => {
    setDailyReportPage(1);
  }, [dailyReportDate, dailyReportEmp, dailyReportPageSize]);

  // ── NON-BLOCKING CHUNKED ENGINE: Scans follow-up history in ~6ms frame chunks ──
  useEffect(() => {
    let cancelled = false;
    let coalesceTimer = null;
    let rafId = null;

    const targetReportDate = dailyReportDate || todayStr;
    const totalThreads = Array.isArray(followups) ? followups.length : 0;

    const currentUserId = String(user?.id || user?._id || '').trim();
    const currentUserUsername = String(user?.username || '').trim().toLowerCase();
    const currentUserNameLower = String(user?.name || '').trim().toLowerCase();
    const selfDisplayName = user?.name || user?.username || 'My Follow-Ups';

    // Build employee lookup indexes once
    const empById = new Map();
    const empByUsername = new Map();
    const empByName = new Map();
    const employeeBuckets = new Map();

    const ensureBucket = (key, label, roleLabel = '') => {
      if (!employeeBuckets.has(key)) {
        employeeBuckets.set(key, {
          key,
          name: label || 'Staff',
          role: roleLabel,
          todayCount: 0,
          selectedDateCount: 0
        });
      }
      return employeeBuckets.get(key);
    };

    if (Array.isArray(employees)) {
      for (let e = 0; e < employees.length; e++) {
        const emp = employees[e];
        const eid = String(emp._id || emp.id || '').trim();
        const eUsername = String(emp.username || '').trim().toLowerCase();
        const eName = String(emp.name || emp.username || '').trim();
        const eNameLower = eName.toLowerCase();
        const canonicalKey = eid || (eUsername ? `u:${eUsername}` : `n:${eNameLower}`);
        const roleLabel = typeof emp.role === 'object' ? (emp.role?.name || '') : (emp.role || '');

        const empMeta = { key: canonicalKey, name: eName || emp.username || 'Staff', role: roleLabel };
        if (eid) empById.set(eid, empMeta);
        if (eUsername) empByUsername.set(eUsername, empMeta);
        if (eNameLower) empByName.set(eNameLower, empMeta);

        if (isAdmin) {
          ensureBucket(canonicalKey, empMeta.name, roleLabel);
        }
      }
    }

    if (totalThreads === 0) {
      const initialEmployees = Array.from(employeeBuckets.values()).sort((a, b) =>
        a.name.localeCompare(b.name)
      );
      startTransition(() => {
        setChunkProgress(null);
        setReportBase({
          todayTotal: 0,
          selfSelectedDateCount: 0,
          employeeList: initialEmployees,
          selectedDateEntries: [],
          targetReportDate
        });
      });
      return () => {
        cancelled = true;
      };
    }

    const resolveActor = (actorId, actorName, actorUsername) => {
      const idStr = String(actorId || '').trim();
      const unameStr = String(actorUsername || '').trim().toLowerCase();
      const nameStr = String(actorName || '').trim();
      const nameLower = nameStr.toLowerCase();

      if (idStr && empById.has(idStr)) return empById.get(idStr);
      if (unameStr && empByUsername.has(unameStr)) return empByUsername.get(unameStr);
      if (nameLower && empByName.has(nameLower)) return empByName.get(nameLower);

      const fallbackKey = (idStr && idStr !== 'undefined' && idStr !== 'null')
        ? idStr
        : (unameStr ? `u:${unameStr}` : `n:${nameLower || 'staff'}`);
      return { key: fallbackKey, name: nameStr || actorUsername || 'Staff', role: '' };
    };

    const isActorCurrentUser = (actorId, actorName, actorUsername, resolvedMeta) => {
      const idStr = String(actorId || '').trim();
      const unameStr = String(actorUsername || '').trim().toLowerCase();
      const nameLower = String(actorName || '').trim().toLowerCase();

      if (currentUserId && (idStr === currentUserId || resolvedMeta?.key === currentUserId)) return true;
      if (currentUserUsername && (unameStr === currentUserUsername || nameLower === currentUserUsername)) return true;
      if (currentUserNameLower && nameLower === currentUserNameLower) return true;
      return false;
    };

    let idx = 0;
    let todayCountTotal = 0;
    let selfTodayCount = 0;
    let selfSelectedDateCount = 0;
    const selectedDateEntries = [];
    let chunkIndex = 0;
    const CHUNK_THREADS_MAX = 120;
    const FRAME_BUDGET_MS = 6;

    const buildEmployeeListSnapshot = () =>
      Array.from(employeeBuckets.values())
        .map((b) => ({ ...b }))
        .sort((a, b) => {
          if (b.selectedDateCount !== a.selectedDateCount) return b.selectedDateCount - a.selectedDateCount;
          if (b.todayCount !== a.todayCount) return b.todayCount - a.todayCount;
          return a.name.localeCompare(b.name);
        });

    const processChunk = () => {
      if (cancelled) return;

      const chunkStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
      let processedInChunk = 0;

      while (idx < totalThreads && processedInChunk < CHUNK_THREADS_MAX) {
        const thread = followups[idx];
        const historyList = Array.isArray(thread.history) && thread.history.length > 0
          ? thread.history
          : [{
              id: thread.id || thread._id || `thread-${idx}`,
              followupDate: thread.followupDate,
              followupType: thread.followupType,
              leadStatus: thread.leadStatus || thread.status,
              notes: thread.notes,
              nextFollowupDate: thread.nextFollowupDate,
              preferredTime: thread.preferredTime,
              assignedTo: thread.assignedTo,
              assignedToId: thread.assignedToId,
              assignedToUsername: thread.assignedToUsername,
              createdBy: thread.createdBy,
              createdById: thread.createdById,
              createdAt: thread.createdAt
            }];

        const seenEntryKeys = historyList.length > 1 ? new Set() : null;

        for (let j = 0; j < historyList.length; j++) {
          const h = historyList[j];
          if (!h) continue;

          const entryDate = getNormalizedEntryDate(h.followupDate, h.createdAt || thread.followupDate);
          if (!entryDate) continue;

          const matchesToday = entryDate === todayStr;
          const matchesSelected = entryDate === targetReportDate;
          if (!matchesToday && !matchesSelected) continue;

          const dedupKey = String(h.id || h._id || `${entryDate}_${h.followupType || ''}_${h.notes || ''}_${j}`);
          if (seenEntryKeys) {
            if (seenEntryKeys.has(dedupKey)) continue;
            seenEntryKeys.add(dedupKey);
          }

          const rawCreatorName = String(h.createdBy || thread.createdBy || '').trim();
          const rawCreatorId = String(h.createdById || thread.createdById || '').trim();
          const lowerCreator = rawCreatorName.toLowerCase();
          const isGenericCreator = !rawCreatorName || lowerCreator === 'staff' || lowerCreator === 'system' || lowerCreator === 'unknown';

          const actorId = (!isGenericCreator || rawCreatorId)
            ? rawCreatorId
            : String(h.assignedToId || thread.assignedToId || '').trim();
          const actorName = !isGenericCreator
            ? rawCreatorName
            : String(h.assignedTo || thread.assignedTo || 'Staff').trim();
          const actorUsername = (!isGenericCreator || rawCreatorId)
            ? String(h.createdByUsername || '').trim()
            : String(h.assignedToUsername || thread.assignedToUsername || '').trim();

          const actorMeta = resolveActor(actorId, actorName, actorUsername);
          const isSelf = isActorCurrentUser(actorId, actorName, actorUsername, actorMeta);

          if (!isAdmin && !isSelf) continue;

          const bucket = ensureBucket(actorMeta.key, isSelf && !isAdmin ? selfDisplayName : actorMeta.name, actorMeta.role);
          if (matchesToday) {
            bucket.todayCount += 1;
            todayCountTotal += 1;
          }
          if (matchesSelected) bucket.selectedDateCount += 1;

          if (isSelf) {
            if (matchesToday) selfTodayCount += 1;
            if (matchesSelected) selfSelectedDateCount += 1;
          }

          if (matchesSelected) {
            selectedDateEntries.push({
              entryKey: `${thread.id || thread._id || idx}_${dedupKey}`,
              date: entryDate,
              createdAt: String(h.createdAt || thread.createdAt || ''),
              customerName: thread.customerName || 'Client',
              company: thread.company || '',
              phone: thread.phone || '—',
              inquiryNo: thread.inquiryNo || '',
              followupType: h.followupType || thread.followupType || 'Telephonic',
              leadStatus: h.leadStatus || thread.leadStatus || thread.status || 'Warm',
              notes: h.notes || thread.notes || '—',
              nextFollowupDate: h.nextFollowupDate || thread.nextFollowupDate || '—',
              preferredTime: h.preferredTime || '',
              employeeKey: actorMeta.key,
              employeeName: actorMeta.name,
              _thread: thread
            });
          }
        }

        idx++;
        processedInChunk++;

        // Respect ~6ms frame budget so scrolling/typing never drops a frame on low-end CPUs
        if (processedInChunk % 25 === 0) {
          const nowTs = typeof performance !== 'undefined' ? performance.now() : Date.now();
          if (nowTs - chunkStart >= FRAME_BUDGET_MS) break;
        }
      }

      chunkIndex++;

      if (idx < totalThreads) {
        // Progressive chunk-wise UI updates for large datasets
        const pct = Math.min(99, Math.round((idx / totalThreads) * 100));
        if (chunkIndex === 1 || chunkIndex % 3 === 0) {
          startTransition(() => {
            setChunkProgress(pct);
            setReportBase({
              todayTotal: isAdmin ? todayCountTotal : selfTodayCount,
              selfSelectedDateCount,
              employeeList: buildEmployeeListSnapshot(),
              selectedDateEntries: selectedDateEntries.slice(),
              targetReportDate
            });
          });
        }
        rafId = requestAnimationFrame(processChunk);
      } else {
        // Fast string timestamp sort descending (20x faster than localeCompare)
        selectedDateEntries.sort((a, b) =>
          b.createdAt > a.createdAt ? 1 : b.createdAt < a.createdAt ? -1 : 0
        );

        startTransition(() => {
          setChunkProgress(null);
          setReportBase({
            todayTotal: isAdmin ? todayCountTotal : selfTodayCount,
            selfSelectedDateCount,
            employeeList: buildEmployeeListSnapshot(),
            selectedDateEntries,
            targetReportDate
          });
        });
      }
    };

    // Short 45ms coalesce absorbs rapid sequential loadFollowups + sync bursts cleanly
    coalesceTimer = setTimeout(() => {
      if (cancelled) return;
      if (totalThreads > CHUNK_THREADS_MAX) {
        setChunkProgress(1);
      }
      rafId = requestAnimationFrame(processChunk);
    }, 45);

    return () => {
      cancelled = true;
      if (coalesceTimer) clearTimeout(coalesceTimer);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [followups, employees, user, isAdmin, todayStr, dailyReportDate]);

  // Fast O(K) slice on Employee Filter or Page change (never re-scans followups)
  const dailyReportData = useMemo(() => {
    const filteredEntries = (isAdmin && dailyReportEmp !== 'all')
      ? reportBase.selectedDateEntries.filter((item) => item.employeeKey === dailyReportEmp)
      : reportBase.selectedDateEntries;

    const total = isAdmin ? filteredEntries.length : reportBase.selfSelectedDateCount;
    const totalPages = Math.max(1, Math.ceil(filteredEntries.length / dailyReportPageSize));
    const safePage = Math.min(dailyReportPage, totalPages);
    const startIdx = (safePage - 1) * dailyReportPageSize;

    return {
      ...reportBase,
      selectedDateTotal: total,
      selectedDateAllTotal: reportBase.selectedDateEntries.length,
      selectedEntries: filteredEntries,
      paginatedEntries: filteredEntries.slice(startIdx, startIdx + dailyReportPageSize),
      totalPages,
      currentPage: safePage,
      startIdx
    };
  }, [reportBase, isAdmin, dailyReportEmp, dailyReportPage, dailyReportPageSize]);

  const handleSelectEmployee = React.useCallback((empKey, openList) => {
    startTransition(() => {
      setDailyReportEmp((prev) => {
        const next = prev === empKey ? 'all' : empKey;
        if (openList && next !== 'all') setShowDailyCustomers(true);
        return next;
      });
    });
  }, []);

  const empDropdownOptions = useMemo(() => {
    if (!isAdmin) return [];
    return [
      { value: 'all', label: `All Employees (${dailyReportData.selectedDateAllTotal})`, icon: <Users size={14} /> },
      ...dailyReportData.employeeList.map((emp) => ({
        value: emp.key,
        label: `${emp.name} (${emp.selectedDateCount})`,
        icon: <User size={14} />
      }))
    ];
  }, [isAdmin, dailyReportData.selectedDateAllTotal, dailyReportData.employeeList]);

  const targetDateFormatted = formatDateDMY(dailyReportData.targetReportDate);
  const showingOtherDate = dailyReportData.targetReportDate !== todayStr;

  if (!mounted) return null;

  return (
    <section
      className="fup-daily-card"
      aria-label="Daily Follow-Up Summary and Date-Wise Report"
    >
      {/* Header Row with Today-by-Today Auto-Reset Counter */}
      <div className="fup-daily-header">
        <div className="fup-daily-title-group">
          <div className="fup-daily-icon-box">
            <ClipboardCheck size={22} />
          </div>
          <div>
            <h3 className="fup-daily-title">
              {isAdmin ? 'Daily Employee Follow-Up Report' : 'My Daily Follow-Up Summary'}
            </h3>
            <p className="fup-daily-subtitle">
              Today-by-Today count ({formatDateDMY(todayStr)}) · Automatically resets to 0 on the next day
              {chunkProgress !== null && ` · Loading chunks (${chunkProgress}%)`}
            </p>
          </div>
        </div>

        <div className="fup-daily-kpis">
          <div className="fup-daily-kpi-pill">
            <span className="fup-daily-kpi-label">
              {isAdmin ? 'Team Follow-Ups Today' : 'My Follow-Ups Today'}
            </span>
            <strong className="fup-daily-kpi-val">{dailyReportData.todayTotal}</strong>
          </div>

          {showingOtherDate && (
            <div className="fup-daily-kpi-pill is-date">
              <span className="fup-daily-kpi-label">{targetDateFormatted} Total</span>
              <strong className="fup-daily-kpi-val">{dailyReportData.selectedDateTotal}</strong>
            </div>
          )}
        </div>
      </div>

      {/* Admin Only: Table-Wise Employee Follow-Up Breakdown */}
      {isAdmin && (
        <div className="fup-daily-emp-section">
          <div className="fup-daily-sec-top">
            <span className="fup-daily-sec-label">
              <Users size={14} /> Employee-Wise Summary ({dailyReportData.employeeList.length})
            </span>
            <button
              type="button"
              onClick={() => startTransition(() => setDailyReportEmp('all'))}
              className={`fup-daily-emp-reset-btn ${dailyReportEmp === 'all' ? 'is-active' : ''}`}
            >
              All Employees ({dailyReportData.selectedDateAllTotal})
            </button>
          </div>

          <div className="fup-daily-table-box">
            <table className="fup-daily-emp-table">
              <thead>
                <tr>
                  <th style={{ width: '48px' }}>#</th>
                  <th>EMPLOYEE</th>
                  <th>TODAY ({formatDateDMY(todayStr)})</th>
                  {showingOtherDate && <th>ON {targetDateFormatted}</th>}
                  <th>ACTIVITY</th>
                  <th style={{ textAlign: 'right' }}>FILTER CUSTOMER LIST</th>
                </tr>
              </thead>
              <tbody>
                {dailyReportData.employeeList.map((emp, idx) => (
                  <EmployeeSummaryRow
                    key={emp.key}
                    emp={emp}
                    index={idx}
                    isActiveEmp={dailyReportEmp === emp.key}
                    showingOtherDate={showingOtherDate}
                    targetReportDateFormatted={targetDateFormatted}
                    onSelectEmp={handleSelectEmployee}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Date-Wise Report Filter Toolbar */}
      <div className="fup-daily-toolbar">
        <div className="fup-daily-toolbar-left">
          <span className="fup-daily-field-label">Report Date:</span>
          <DateInputDMY
            value={dailyReportDate}
            max={todayStr}
            onChange={(e) => {
              const nextDate = e.target.value;
              if (nextDate) startTransition(() => setDailyReportDate(nextDate));
            }}
            className="fup-daily-date-input"
          />

          {showingOtherDate && (
            <button
              type="button"
              onClick={() => startTransition(() => setDailyReportDate(todayStr))}
              className="fup-daily-tool-btn"
            >
              <RotateCcw size={13} /> Back to Today
            </button>
          )}

          {isAdmin && (
            <ProFilterDropdown
              value={dailyReportEmp}
              onChange={(e) => {
                const val = e.target.value;
                startTransition(() => setDailyReportEmp(val));
              }}
              options={empDropdownOptions}
              iconLeft={<User size={14} />}
            />
          )}
        </div>

        <div className="fup-daily-toolbar-right">
          <span className="fup-daily-total-badge">
            • {targetDateFormatted} · Total: <strong>{dailyReportData.selectedDateTotal}</strong>
          </span>

          <button
            type="button"
            onClick={() => setShowDailyCustomers((prev) => !prev)}
            className="fup-daily-tool-btn"
          >
            {showDailyCustomers
              ? 'Hide Customer List'
              : `Show Customer List (${dailyReportData.selectedEntries.length})`}
          </button>
        </div>
      </div>

      {/* Date-Wise Customer Follow-Ups Taken Table (Chunked + Paginated + Mobile Cards) */}
      {showDailyCustomers && (
        <>
          <div className="fup-daily-table-wrap">
            <table className="fup-daily-table">
              <thead>
                <tr>
                  <th className="col-sr">#</th>
                  <th className="col-cust">CUSTOMER / COMPANY</th>
                  <th className="col-phone">PHONE</th>
                  {isAdmin && <th className="col-emp">TAKEN BY</th>}
                  <th className="col-type">FOLLOWUP TYPE</th>
                  <th className="col-status">LEAD STATUS</th>
                  <th className="col-notes">NOTES</th>
                  <th className="col-next">NEXT FOLLOWUP</th>
                </tr>
              </thead>
              <tbody>
                {dailyReportData.paginatedEntries.length === 0 ? (
                  <tr>
                    <td colSpan={isAdmin ? 8 : 7} className="empty-row-td">
                      {chunkProgress !== null
                        ? 'Loading follow-ups in chunks...'
                        : dailyReportData.targetReportDate === todayStr
                          ? 'No follow-ups taken yet today.'
                          : `No follow-ups were taken on ${targetDateFormatted}.`}
                    </td>
                  </tr>
                ) : (
                  dailyReportData.paginatedEntries.map((item, idx) => (
                    <DailyReportCustomerRow
                      key={item.entryKey}
                      item={item}
                      rowIndex={dailyReportData.startIdx + idx + 1}
                      isAdmin={isAdmin}
                      onOpenManageModal={onOpenManageModal}
                    />
                  ))
                )}
              </tbody>
            </table>
          </div>

          {dailyReportData.selectedEntries.length > 0 && (
            <div className="fup-daily-pagination">
              <span className="fup-daily-pg-info">
                Showing <strong>{dailyReportData.startIdx + 1}</strong> to{' '}
                <strong>{Math.min(dailyReportData.startIdx + dailyReportPageSize, dailyReportData.selectedEntries.length)}</strong> of{' '}
                <strong>{dailyReportData.selectedEntries.length}</strong> follow-ups
              </span>

              <div className="fup-daily-pg-controls">
                <select
                  value={dailyReportPageSize}
                  onChange={(e) => setDailyReportPageSize(Number(e.target.value))}
                  className="fup-daily-rows-select"
                  aria-label="Rows per page"
                >
                  <option value={10}>10 / page</option>
                  <option value={25}>25 / page</option>
                  <option value={50}>50 / page</option>
                </select>

                <button
                  type="button"
                  onClick={() => setDailyReportPage((p) => Math.max(1, p - 1))}
                  disabled={dailyReportData.currentPage <= 1}
                  className="fup-daily-pg-btn"
                >
                  Prev
                </button>

                <span className="fup-daily-pg-num">
                  {dailyReportData.currentPage} / {dailyReportData.totalPages}
                </span>

                <button
                  type="button"
                  onClick={() => setDailyReportPage((p) => Math.min(dailyReportData.totalPages, p + 1))}
                  disabled={dailyReportData.currentPage >= dailyReportData.totalPages}
                  className="fup-daily-pg-btn"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
});

export default DailyFollowupReportCard;


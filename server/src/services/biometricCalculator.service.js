const AttendancePunch = require('../models/AttendancePunch.model');
const AttendanceDailySummary = require('../models/AttendanceDailySummary.model');
const AttendanceSettings = require('../models/AttendanceSettings.model');
const User = require('../models/User.model');

const DEFAULT_TIMEZONE = 'Asia/Kolkata';

/**
 * Formats a Date into YYYY-MM-DD in the configured timezone (Asia/Kolkata).
 */
const getLocalDateStr = (dateInput, timeZone = DEFAULT_TIMEZONE) => {
  const dt = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (!Number.isFinite(dt.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(dt);
};

/**
 * Returns minutes elapsed since midnight [0..1439] in the configured timezone.
 */
const getLocalMinutesOfDay = (dateInput, timeZone = DEFAULT_TIMEZONE) => {
  const dt = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (!Number.isFinite(dt.getTime())) return 0;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(dt);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value || 0) % 24;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value || 0);
  return hour * 60 + minute;
};

const parseHHMMToMinutes = (hhmm = '09:30') => {
  const [hStr, mStr] = String(hhmm || '09:30').split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 9 * 60 + 30;
  return h * 60 + m;
};

/**
 * Resolves explicit direction if configured via punchCodeMap; otherwise falls back cleanly.
 */
const classifyExplicitCode = (rawCode, settings) => {
  const map = settings?.punchCodeMap || {};
  if (rawCode === null || rawCode === undefined) return 'UNKNOWN';
  if (Array.isArray(map.checkIn) && map.checkIn.includes(rawCode)) return 'IN';
  if (Array.isArray(map.checkOut) && map.checkOut.includes(rawCode)) return 'OUT';
  if (Array.isArray(map.breakOut) && map.breakOut.includes(rawCode)) return 'BREAK_OUT';
  if (Array.isArray(map.breakIn) && map.breakIn.includes(rawCode)) return 'BREAK_IN';
  return 'UNKNOWN';
};

/**
 * Collapses accidental duplicate finger scans within debounceSeconds.
 */
const filterDebouncedPunches = (sortedPunches, debounceSeconds = 120, explicitMode = false, settings = {}) => {
  if (!Array.isArray(sortedPunches) || sortedPunches.length === 0) return [];
  const thresholdMs = Math.max(0, Number(debounceSeconds) || 0) * 1000;
  if (thresholdMs === 0) return sortedPunches;

  const kept = [sortedPunches[0]];
  for (let i = 1; i < sortedPunches.length; i++) {
    const prev = kept[kept.length - 1];
    const curr = sortedPunches[i];
    const diffMs = new Date(curr.punchedAt).getTime() - new Date(prev.punchedAt).getTime();

    if (diffMs < thresholdMs) {
      if (curr.source === 'field_remote' && prev.resolvedDirection !== curr.resolvedDirection) {
        kept.push(curr);
        continue;
      }
      if (explicitMode) {
        const prevDir = classifyExplicitCode(prev.rawPunchCode, settings);
        const currDir = classifyExplicitCode(curr.rawPunchCode, settings);
        if (prevDir !== currDir && currDir !== 'UNKNOWN') {
          kept.push(curr);
        }
      }
      // Same undifferentiated tap within debounce window: ignore accidental double-tap
      continue;
    }
    kept.push(curr);
  }
  return kept;
};

/**
 * Computes daily attendance metrics from raw punches using verified hardware rules.
 */
const computeDailySummaryFromPunches = ({ punches = [], dateStr, todayDateStr, settings = {} }) => {
  const timeZone = settings.timezone || DEFAULT_TIMEZONE;
  const strategy = settings.punchCodeStrategy || 'chronological_first_in_last_out';
  const breakMode = settings.breakMode || 'multi_punch_gaps';
  const dow = dateStr ? new Date(`${dateStr}T12:00:00+05:30`).getDay() : -1;
  const isSaturdayShort = dow === 6 && settings.saturdayShortShiftEnabled !== false;
  const shiftStartMin = parseHHMMToMinutes(
    isSaturdayShort ? (settings.saturdayShiftStartTime || '10:00') : (settings.shiftStartTime || '09:30')
  );
  const graceMin = Number(settings.lateGraceMinutes ?? 15);
  const halfDayThreshold = isSaturdayShort
    ? Number(settings.saturdayHalfDayThresholdMinutes ?? 180)
    : Number(settings.halfDayThresholdMinutes ?? 240);
  const debounceSec = Number(settings.debounceSeconds ?? 120);

  const sorted = [...punches].sort(
    (a, b) => new Date(a.punchedAt).getTime() - new Date(b.punchedAt).getTime()
  );

  if (sorted.length === 0) {
    return {
      status: 'Absent',
      firstInAt: null,
      lastOutAt: null,
      totalWorkingMinutes: 0,
      breakMinutes: 0,
      lateByMinutes: 0,
      isLate: false,
      missingPunch: false,
      missingPunchReason: '',
      punchesCount: 0,
      resolvedDirections: []
    };
  }

  const visitLogs = sorted.filter((p) => p.resolvedDirection === 'VISIT_LOG');
  const timingPunches = sorted.filter((p) => p.resolvedDirection !== 'VISIT_LOG');

  const explicitMode = strategy === 'explicit_codes';
  const effective = filterDebouncedPunches(timingPunches, debounceSec, explicitMode, settings);
  const isToday = dateStr === todayDateStr;

  let firstInAt = null;
  let lastOutAt = null;
  let totalWorkingMinutes = 0;
  let breakMinutes = 0;
  let missingPunch = false;
  let missingPunchReason = '';
  const resolvedDirections = new Map();

  for (const v of visitLogs) {
    resolvedDirections.set(String(v._id || v.punchedAt), 'VISIT_LOG');
  }

  if (explicitMode) {
    const ins = [];
    const outs = [];
    const breakOuts = [];
    const breakIns = [];

    for (const p of effective) {
      const dir = classifyExplicitCode(p.rawPunchCode, settings);
      resolvedDirections.set(String(p._id || p.punchedAt), dir);
      if (dir === 'IN') ins.push(p);
      else if (dir === 'OUT') outs.push(p);
      else if (dir === 'BREAK_OUT') breakOuts.push(p);
      else if (dir === 'BREAK_IN') breakIns.push(p);
    }

    firstInAt = ins[0]?.punchedAt || null;
    lastOutAt = outs[outs.length - 1]?.punchedAt || null;

    if (!firstInAt && lastOutAt) {
      missingPunch = true;
      missingPunchReason = 'Missing Punch-In';
    } else if (firstInAt && !lastOutAt) {
      if (!isToday) {
        missingPunch = true;
        missingPunchReason = 'Missing Punch-Out';
      }
    } else if (ins.length !== outs.length && !isToday) {
      missingPunch = true;
      missingPunchReason = 'Unpaired Check-In / Check-Out punch';
    }

    const pairCount = Math.min(ins.length, outs.length);
    let grossPairedMs = 0;
    for (let i = 0; i < pairCount; i++) {
      const delta = new Date(outs[i].punchedAt).getTime() - new Date(ins[i].punchedAt).getTime();
      if (delta > 0) grossPairedMs += delta;
    }

    let breakMs = 0;
    if (breakMode === 'explicit_punch_codes') {
      const bPairs = Math.min(breakOuts.length, breakIns.length);
      for (let i = 0; i < bPairs; i++) {
        const delta = new Date(breakIns[i].punchedAt).getTime() - new Date(breakOuts[i].punchedAt).getTime();
        if (delta > 0) breakMs += delta;
      }
    } else if (breakMode === 'multi_punch_gaps' && pairCount > 1) {
      for (let i = 0; i < pairCount - 1; i++) {
        const gap = new Date(ins[i + 1].punchedAt).getTime() - new Date(outs[i].punchedAt).getTime();
        if (gap > 0) breakMs += gap;
      }
    }

    breakMinutes = Math.round(breakMs / 60000);
    if (breakMode === 'explicit_punch_codes') {
      totalWorkingMinutes = Math.max(0, Math.round((grossPairedMs - breakMs) / 60000));
    } else {
      totalWorkingMinutes = Math.max(0, Math.round(grossPairedMs / 60000));
    }
  } else {
    // Chronological First-In / Last-Out strategy (verified for K45 terminals with shared punch codes)
    firstInAt = effective[0].punchedAt;
    resolvedDirections.set(String(effective[0]._id || effective[0].punchedAt), 'IN');

    if (effective.length === 1) {
      lastOutAt = null;
      if (!isToday) {
        missingPunch = true;
        missingPunchReason = 'Missing Punch-Out';
      }
    } else if (effective.length >= 2) {
      lastOutAt = effective[effective.length - 1].punchedAt;

      if (breakMode === 'multi_punch_gaps' && effective.length >= 4 && effective.length % 2 === 0) {
        let workMs = 0;
        let breakMs = 0;
        for (let i = 0; i < effective.length; i += 2) {
          resolvedDirections.set(String(effective[i]._id || effective[i].punchedAt), i === 0 ? 'IN' : 'BREAK_IN');
          resolvedDirections.set(String(effective[i + 1]._id || effective[i + 1].punchedAt), i + 1 === effective.length - 1 ? 'OUT' : 'BREAK_OUT');
          const seg = new Date(effective[i + 1].punchedAt).getTime() - new Date(effective[i].punchedAt).getTime();
          if (seg > 0) workMs += seg;
          if (i + 2 < effective.length) {
            const brk = new Date(effective[i + 2].punchedAt).getTime() - new Date(effective[i + 1].punchedAt).getTime();
            if (brk > 0) breakMs += brk;
          }
        }
        totalWorkingMinutes = Math.round(workMs / 60000);
        breakMinutes = Math.round(breakMs / 60000);
      } else {
        resolvedDirections.set(String(effective[effective.length - 1]._id || effective[effective.length - 1].punchedAt), 'OUT');
        const spanMs = new Date(lastOutAt).getTime() - new Date(firstInAt).getTime();
        totalWorkingMinutes = Math.max(0, Math.round(spanMs / 60000));
        if (effective.length % 2 !== 0 && !isToday) {
          missingPunch = true;
          missingPunchReason = 'Odd number of punches (unpaired punch)';
        }
      }
    }
  }

  let lateByMinutes = 0;
  let isLate = false;
  if (firstInAt) {
    const inMinutes = getLocalMinutesOfDay(firstInAt, timeZone);
    if (inMinutes > shiftStartMin) {
      lateByMinutes = inMinutes - shiftStartMin;
      isLate = inMinutes > (shiftStartMin + graceMin);
    }
  }

  let status = 'Present';
  if (missingPunch && !isToday) {
    status = 'Missing Punch';
  } else if (lastOutAt && totalWorkingMinutes < halfDayThreshold) {
    status = 'Half-Day';
  }

  return {
    status,
    firstInAt,
    lastOutAt,
    totalWorkingMinutes,
    breakMinutes,
    lateByMinutes,
    isLate,
    missingPunch,
    missingPunchReason,
    punchesCount: sorted.length,
    resolvedDirections
  };
};

const getOrCreateSettings = async (companyKey = 'default') => {
  let settings = await AttendanceSettings.findOne({ companyKey }).lean();
  if (!settings) {
    const created = await AttendanceSettings.create({ companyKey });
    settings = created.toObject();
  }
  return settings;
};

/**
 * Resolves effective attendance & payroll settings for a single employee by merging
 * optional individual overrides on top of company-wide defaults.
 */
const resolveEmployeeAttendanceSettings = (companySettings = {}, userDoc = null) => {
  const ov = userDoc?.attendanceOverrides;
  if (!ov || !ov.enabled) return companySettings;

  const merged = { ...companySettings };
  const scalarKeys = [
    'shiftStartTime',
    'shiftEndTime',
    'saturdayShortShiftEnabled',
    'saturdayShiftStartTime',
    'saturdayShiftEndTime',
    'saturdayHalfDayThresholdMinutes',
    'lateGraceMinutes',
    'halfDayThresholdMinutes',
    'salaryBasis',
    'halfDayDeductionPct',
    'fullDayDeductionPct',
    'lateFreeCountPerMonth',
    'latePenaltyDeductionPct',
    'paidLeavesPerMonth',
    'freeHalfDaysPerMonth',
    'sundaySandwichEnabled'
  ];

  for (const key of scalarKeys) {
    if (ov[key] !== undefined && ov[key] !== null && ov[key] !== '') {
      merged[key] = ov[key];
    }
  }
  if (Array.isArray(ov.workingDays) && ov.workingDays.length > 0) {
    merged.workingDays = ov.workingDays;
  }
  return merged;
};

/**
 * Recomputes daily summaries for specific (employeeId, dateStr) pairs cleanly.
 */
const recalculateDailySummaries = async ({ companyKey = 'default', employeeDatePairs = [] }) => {
  if (!Array.isArray(employeeDatePairs) || employeeDatePairs.length === 0) return 0;

  const companySettings = await getOrCreateSettings(companyKey);
  const timeZone = companySettings.timezone || DEFAULT_TIMEZONE;
  const todayDateStr = getLocalDateStr(new Date(), timeZone);

  const uniqueMap = new Map();
  const uniqueEmpIds = new Set();
  for (const item of employeeDatePairs) {
    if (!item?.employeeId || !item?.dateStr) continue;
    const empIdStr = String(item.employeeId);
    uniqueEmpIds.add(empIdStr);
    uniqueMap.set(`${empIdStr}__${item.dateStr}`, {
      employeeId: empIdStr,
      dateStr: String(item.dateStr),
      biometricId: String(item.biometricId || '')
    });
  }

  const empDocs = uniqueEmpIds.size > 0
    ? await User.find({ _id: { $in: Array.from(uniqueEmpIds) } }, '_id attendanceOverrides').lean()
    : [];
  const empMap = new Map(empDocs.map((u) => [String(u._id), u]));

  let updatedCount = 0;
  for (const { employeeId, dateStr, biometricId } of uniqueMap.values()) {
    const [punches, existingSummary] = await Promise.all([
      AttendancePunch.find({
        companyKey,
        employee: employeeId,
        localDateStr: dateStr,
        'fieldProof.rejected': { $ne: true }
      }).sort({ punchedAt: 1 }).lean(),
      AttendanceDailySummary.findOne(
        { companyKey, employee: employeeId, dateStr },
        'manualOverride'
      ).lean()
    ]);

    if (punches.length === 0) {
      if (!existingSummary?.manualOverride) {
        await AttendanceDailySummary.deleteOne({ companyKey, employee: employeeId, dateStr });
      }
      continue;
    }

    const effectiveSettings = resolveEmployeeAttendanceSettings(companySettings, empMap.get(employeeId));
    const summary = computeDailySummaryFromPunches({
      punches,
      dateStr,
      todayDateStr,
      settings: effectiveSettings
    });

    // Persist resolved directions back onto punches when changed
    const bulkOps = [];
    for (const p of punches) {
      const dir = summary.resolvedDirections.get(String(p._id || p.punchedAt));
      if (dir && dir !== p.resolvedDirection) {
        bulkOps.push({
          updateOne: {
            filter: { _id: p._id },
            update: { $set: { resolvedDirection: dir } }
          }
        });
      }
    }
    if (bulkOps.length > 0) {
      await AttendancePunch.bulkWrite(bulkOps, { ordered: false }).catch(() => {});
    }

    if (existingSummary?.manualOverride) {
      await AttendanceDailySummary.updateOne(
        { companyKey, employee: employeeId, dateStr },
        {
          $set: {
            biometricId: biometricId || punches[0].deviceUserId || '',
            firstInAt: summary.firstInAt,
            lastOutAt: summary.lastOutAt,
            totalWorkingMinutes: summary.totalWorkingMinutes,
            punchesCount: summary.punchesCount,
            lastCalculatedAt: new Date()
          }
        }
      );
      updatedCount++;
      continue;
    }

    await AttendanceDailySummary.findOneAndUpdate(
      { companyKey, employee: employeeId, dateStr },
      {
        $set: {
          biometricId: biometricId || punches[0].deviceUserId || '',
          status: summary.status,
          firstInAt: summary.firstInAt,
          lastOutAt: summary.lastOutAt,
          totalWorkingMinutes: summary.totalWorkingMinutes,
          breakMinutes: summary.breakMinutes,
          lateByMinutes: summary.lateByMinutes,
          isLate: summary.isLate,
          missingPunch: summary.missingPunch,
          missingPunchReason: summary.missingPunchReason,
          punchesCount: summary.punchesCount,
          lastCalculatedAt: new Date()
        }
      },
      { upsert: true, new: true }
    );
    updatedCount++;
  }

  return updatedCount;
};

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Computes monthly payroll deductions (Half-Day, Full-Day Absent, Consecutive Leave Streak,
 * and Sunday-Only Sandwich rule) using configurable Calculation Master rules.
 */
const computeMonthlyPayrollSummary = ({
  monthlySalary = 0,
  daysInMonth = 30,
  workingDaysInMonth = 26,
  dayTimeline = [],
  settings = {}
}) => {
  const grossSalary = Math.max(0, Number(monthlySalary) || 0);
  const halfDayPct = Math.max(0, Number(settings.halfDayDeductionPct ?? 50));
  const fullDayPct = Math.max(0, Number(settings.fullDayDeductionPct ?? 100));
  const lateFreeCount = Math.max(0, Number(settings.lateFreeCountPerMonth ?? 3));
  const latePenaltyPct = Math.max(0, Number(settings.latePenaltyDeductionPct ?? 50));
  const paidLeavesAllowed = Math.max(0, Number(settings.paidLeavesPerMonth ?? 0));
  const freeHalfDaysAllowed = Math.max(0, Number(settings.freeHalfDaysPerMonth ?? 0));
  const streakThreshold = Math.max(0, Number(settings.consecutiveLeaveThresholdDays ?? 0));
  const streakPct = Math.max(fullDayPct, Number(settings.consecutiveLeaveDeductionPct ?? fullDayPct));
  const streakApplyMode = settings.consecutiveLeaveApplyMode || 'all_streak_days';
  const sandwichEnabled = settings.sundaySandwichEnabled !== false;

  // Always auto-calculate per-day rate from the employee's actual working days in the month (e.g. Mon-Fri vs Mon-Sat)
  const divisorDays = Math.max(1, Number(workingDaysInMonth) || 1);

  const perDayRate = grossSalary > 0 ? round2(grossSalary / divisorDays) : 0;

  let explicitPaidLeaveCount = 0;
  let explicitPaidHalfCount = 0;
  for (const item of dayTimeline) {
    if (item.isFuture) continue;
    if (item.status === 'Paid Leave') explicitPaidLeaveCount++;
    else if (item.status === 'Paid Half-Day') explicitPaidHalfCount++;
  }
  let autoPaidLeaveRemaining = Math.max(0, paidLeavesAllowed - explicitPaidLeaveCount);
  let autoFreeHalfRemaining = Math.max(0, freeHalfDaysAllowed - explicitPaidHalfCount);

  let halfDaysCount = 0;
  let chargeableHalfDaysCount = 0;
  let freeHalfDaysUsed = explicitPaidHalfCount;
  let paidLeaveDaysCount = explicitPaidLeaveCount;
  let totalAbsentWorkingDays = 0;
  let totalLateCounted = 0;
  let chargeableLateDays = 0;
  const streaks = [];
  let currentStreak = 0;
  const dayDeductions = {};
  const unpaidAbsentDaysSet = new Set();

  for (const item of dayTimeline) {
    if (item.isFuture) {
      dayDeductions[item.day] = { amount: 0, reason: '' };
      continue;
    }
    if (item.status === 'Paid Leave') {
      dayDeductions[item.day] = { amount: 0, reason: 'Paid Leave' };
      if (currentStreak > 0) {
        streaks.push(currentStreak);
        currentStreak = 0;
      }
      continue;
    }
    if (item.status === 'Paid Half-Day') {
      dayDeductions[item.day] = { amount: 0, reason: 'Paid Half-Day' };
      if (currentStreak > 0) {
        streaks.push(currentStreak);
        currentStreak = 0;
      }
      continue;
    }
    if (item.status === 'Half-Day') {
      halfDaysCount++;
      if (autoFreeHalfRemaining > 0) {
        autoFreeHalfRemaining--;
        freeHalfDaysUsed++;
        dayDeductions[item.day] = { amount: 0, reason: `Free Half-Day Quota (${freeHalfDaysUsed}/${freeHalfDaysAllowed})` };
      } else {
        chargeableHalfDaysCount++;
        const hdCut = round2(perDayRate * (halfDayPct / 100));
        dayDeductions[item.day] = { amount: hdCut, reason: `Half-Day (${halfDayPct}%)` };
      }
      if (currentStreak > 0) {
        streaks.push(currentStreak);
        currentStreak = 0;
      }
      continue;
    }
    if (item.isWorkingDay) {
      if (item.status === 'Absent') {
        totalAbsentWorkingDays++;
        if (autoPaidLeaveRemaining > 0) {
          autoPaidLeaveRemaining--;
          paidLeaveDaysCount++;
          dayDeductions[item.day] = { amount: 0, reason: `Paid Leave Quota (${paidLeaveDaysCount}/${paidLeavesAllowed})` };
          if (currentStreak > 0) {
            streaks.push(currentStreak);
            currentStreak = 0;
          }
        } else {
          unpaidAbsentDaysSet.add(item.day);
          currentStreak++;
          const absCut = round2(perDayRate * (fullDayPct / 100));
          dayDeductions[item.day] = { amount: absCut, reason: `Absent (${fullDayPct}%)` };
        }
      } else {
        if (item.isLate && (item.status === 'Present' || item.status === 'Missing Punch')) {
          totalLateCounted++;
          if (totalLateCounted > lateFreeCount && latePenaltyPct > 0) {
            chargeableLateDays++;
            const lateCut = round2(perDayRate * (latePenaltyPct / 100));
            dayDeductions[item.day] = {
              amount: lateCut,
              reason: `Late #${totalLateCounted} (> ${lateFreeCount} free, ${latePenaltyPct}%)`
            };
          } else {
            dayDeductions[item.day] = { amount: 0, reason: '' };
          }
        } else {
          dayDeductions[item.day] = { amount: 0, reason: '' };
        }
        if (currentStreak > 0) {
          streaks.push(currentStreak);
          currentStreak = 0;
        }
      }
    } else {
      dayDeductions[item.day] = { amount: 0, reason: '' };
    }
  }
  if (currentStreak > 0) streaks.push(currentStreak);

  // Sunday sandwich: only Sunday (dow === 0) non-working day between two unpaid Absent working days
  let sandwichSundaysCount = 0;
  if (sandwichEnabled) {
    for (let i = 0; i < dayTimeline.length; i++) {
      const cur = dayTimeline[i];
      const curDow = cur.dateStr ? new Date(`${cur.dateStr}T12:00:00+05:30`).getDay() : 0;
      if (cur.isFuture || cur.isWorkingDay || curDow !== 0) continue;

      let prevWork = null;
      for (let p = i - 1; p >= 0; p--) {
        if (!dayTimeline[p].isFuture && dayTimeline[p].isWorkingDay) {
          prevWork = dayTimeline[p];
          break;
        }
      }
      let nextWork = null;
      for (let n = i + 1; n < dayTimeline.length; n++) {
        if (!dayTimeline[n].isFuture && dayTimeline[n].isWorkingDay) {
          nextWork = dayTimeline[n];
          break;
        }
      }
      if (prevWork && nextWork && unpaidAbsentDaysSet.has(prevWork.day) && unpaidAbsentDaysSet.has(nextWork.day)) {
        sandwichSundaysCount++;
        const sunCut = round2(perDayRate * (fullDayPct / 100));
        dayDeductions[cur.day] = { amount: sunCut, reason: `Sunday Sandwich (${fullDayPct}%)` };
      }
    }
  }

  let normalAbsentDays = 0;
  let consecutivePenaltyDays = 0;
  let maxConsecutiveAbsentStreak = streaks.length > 0 ? Math.max(...streaks) : 0;

  for (const len of streaks) {
    if (streakThreshold > 0 && len >= streakThreshold) {
      if (streakApplyMode === 'days_after_threshold') {
        const normalPart = Math.max(0, streakThreshold - 1);
        normalAbsentDays += normalPart;
        consecutivePenaltyDays += Math.max(0, len - normalPart);
      } else {
        consecutivePenaltyDays += len;
      }
    } else {
      normalAbsentDays += len;
    }
  }

  const halfDayDeduction = round2(chargeableHalfDaysCount * perDayRate * (halfDayPct / 100));
  const fullDayAbsentDeduction = round2(normalAbsentDays * perDayRate * (fullDayPct / 100));
  const consecutiveLeaveDeduction = round2(consecutivePenaltyDays * perDayRate * (streakPct / 100));
  const sandwichSundayDeduction = round2(sandwichSundaysCount * perDayRate * (fullDayPct / 100));
  const lateDeduction = round2(chargeableLateDays * perDayRate * (latePenaltyPct / 100));
  const totalDeduction = round2(
    halfDayDeduction + fullDayAbsentDeduction + consecutiveLeaveDeduction + sandwichSundayDeduction + lateDeduction
  );
  const netPayableSalary = grossSalary > 0 ? Math.max(0, round2(grossSalary - totalDeduction)) : 0;

  return {
    monthlySalary: grossSalary,
    divisorDays,
    perDayRate,
    paidLeavesAllowed,
    paidLeaveDaysCount,
    freeHalfDaysAllowed,
    freeHalfDaysUsed,
    halfDaysCount,
    chargeableHalfDaysCount,
    halfDayDeduction,
    normalAbsentDays,
    fullDayAbsentDeduction,
    totalAbsentWorkingDays,
    consecutivePenaltyDays,
    maxConsecutiveAbsentStreak,
    consecutiveLeaveDeduction,
    sandwichSundaysCount,
    sandwichSundayDeduction,
    totalLateCounted,
    chargeableLateDays,
    lateDeduction,
    totalDeduction,
    netPayableSalary,
    dayDeductions
  };
};

/**
 * Calculates extra stay (overtime) minutes past the employee's configured shift end time
 * for the given day (respecting Saturday short-shift end time vs weekday shift end time).
 */
const computeDayOvertimeMinutes = (lastOutAt, dateStr, settings = {}) => {
  const timeZone = settings.timezone || DEFAULT_TIMEZONE;
  const dow = dateStr ? new Date(`${dateStr}T12:00:00+05:30`).getDay() : -1;
  const isSaturdayShort = dow === 6 && settings.saturdayShortShiftEnabled !== false;
  const shiftEndTime = isSaturdayShort
    ? (settings.saturdayShiftEndTime || '16:00')
    : (settings.shiftEndTime || '18:30');

  if (!lastOutAt) return { overtimeMinutes: 0, shiftEndTime };
  const endMinutes = parseHHMMToMinutes(shiftEndTime);
  const outDateStr = getLocalDateStr(lastOutAt, timeZone);
  const outMinutes = getLocalMinutesOfDay(lastOutAt, timeZone);

  if (outDateStr === dateStr) {
    return {
      overtimeMinutes: outMinutes > endMinutes ? (outMinutes - endMinutes) : 0,
      shiftEndTime
    };
  }
  if (outDateStr > dateStr) {
    const extraMin = (24 * 60 - endMinutes) + outMinutes;
    return {
      overtimeMinutes: extraMin > 0 && extraMin <= 12 * 60 ? extraMin : 0,
      shiftEndTime
    };
  }
  return { overtimeMinutes: 0, shiftEndTime };
};

/**
 * Determines whether remote Field Attendance access is enabled for an employee.
 * Persistent ON/OFF (`fieldPunchEnabled`) takes precedence; legacy same-day grant is honored when unset.
 */
const isFieldAccessEnabled = (user, todayStr) => {
  if (user?.fieldPunchEnabled === true) return true;
  if (user?.fieldPunchEnabled === false) return false;
  return Boolean(todayStr && String(user?.fieldPunchApprovedDate || '') === String(todayStr));
};

/**
 * Validates a remote Field Check-In / Check-Out payload and enforces persistent Admin ON/OFF access & anti-cheat proofs.
 */
const validateFieldPunchRequest = ({ user, todayStr, payload = {}, todayValidPunches = [] }) => {
  if (!todayStr || !isFieldAccessEnabled(user, todayStr)) {
    return {
      ok: false,
      status: 403,
      message: 'Field Attendance access is OFF for your account. Ask Admin to turn ON Field Access.'
    };
  }

  const punchType = String(payload?.punchType || '').trim().toUpperCase();
  if (punchType !== 'IN' && punchType !== 'OUT' && punchType !== 'VISIT_LOG') {
    return { ok: false, status: 400, message: 'punchType must be IN, VISIT_LOG, or OUT.' };
  }

  const selfieDataUrl = String(payload?.selfieDataUrl || '').trim();
  const isValidSelfieMime = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(selfieDataUrl);
  if (!isValidSelfieMime || selfieDataUrl.length < 1200 || selfieDataUrl.length > 500000) {
    return {
      ok: false,
      status: 400,
      message: 'A live camera selfie photo is required for verified field attendance.'
    };
  }

  const rawLat = payload?.latitude;
  const rawLng = payload?.longitude;
  const rawAcc = payload?.accuracyMeters;
  const lat = (rawLat === null || rawLat === undefined || rawLat === '') ? NaN : Number(rawLat);
  const lng = (rawLng === null || rawLng === undefined || rawLng === '') ? NaN : Number(rawLng);
  const accuracyMeters = (rawAcc === null || rawAcc === undefined || rawAcc === '') ? NaN : Number(rawAcc);

  if (
    !Number.isFinite(lat) || !Number.isFinite(lng) ||
    lat < -90 || lat > 90 || lng < -180 || lng > 180 ||
    (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001)
  ) {
    return {
      ok: false,
      status: 400,
      message: 'Valid GPS location coordinates are required. Please enable location permission and try again.'
    };
  }

  if (!Number.isFinite(accuracyMeters) || accuracyMeters < 0 || accuracyMeters > 5000) {
    return {
      ok: false,
      status: 400,
      message: 'GPS accuracy is too low or missing. Please turn on High-Accuracy Location and retry.'
    };
  }

  const visitNote = String(payload?.visitNote || '').trim();
  if (visitNote.length < 5 || visitNote.length > 300) {
    return {
      ok: false,
      status: 400,
      message: 'Client / Site Visit Purpose must be between 5 and 300 characters.'
    };
  }

  const validFieldPunches = (todayValidPunches || []).filter((p) => p.source === 'field_remote');
  const hasFieldIn = validFieldPunches.some((p) => p.resolvedDirection === 'IN');
  const hasFieldOut = validFieldPunches.some((p) => p.resolvedDirection === 'OUT');

  if (punchType === 'IN' && hasFieldIn) {
    return {
      ok: false,
      status: 400,
      message: 'Field Check-In already recorded for today. Please submit Field Check-Out when done.'
    };
  }

  if (punchType === 'OUT' && hasFieldOut) {
    return {
      ok: false,
      status: 400,
      message: 'Field Check-Out already recorded for today.'
    };
  }

  if (punchType === 'OUT' && (!todayValidPunches || todayValidPunches.length === 0)) {
    return {
      ok: false,
      status: 400,
      message: 'No Check-In found for today. Please complete Field Check-In first.'
    };
  }

  if (punchType === 'VISIT_LOG') {
    if (hasFieldOut) {
      return {
        ok: false,
        status: 400,
        message: 'Field Check-Out is already completed for today.'
      };
    }
    if (!todayValidPunches || todayValidPunches.length === 0) {
      return {
        ok: false,
        status: 400,
        message: 'Please complete Field Check-In first before logging a mid-day Field Visit Remark.'
      };
    }
  }

  return {
    ok: true,
    punchType,
    selfieDataUrl,
    latitude: Number(lat.toFixed(6)),
    longitude: Number(lng.toFixed(6)),
    accuracyMeters: Math.round(accuracyMeters),
    visitNote
  };
};

/**
 * Validates background live location heartbeat pings from active field employees.
 */
const validateLiveLocationPing = ({ user, todayStr, payload = {}, todayValidPunches = [] }) => {
  if (!todayStr || !isFieldAccessEnabled(user, todayStr)) {
    return { ok: false, status: 403, message: 'Field attendance access is OFF.' };
  }
  const hasCheckedIn = Array.isArray(todayValidPunches) && todayValidPunches.length > 0;
  const hasCheckedOut = Array.isArray(todayValidPunches) && todayValidPunches.some(
    (p) => p.source === 'field_remote' && p.resolvedDirection === 'OUT'
  );
  if (!hasCheckedIn || hasCheckedOut) {
    return { ok: false, status: 400, message: 'Live location updates only run between Check-In and Check-Out.' };
  }

  const lat = payload?.latitude === null || payload?.latitude === undefined || payload?.latitude === ''
    ? NaN
    : Number(payload.latitude);
  const lng = payload?.longitude === null || payload?.longitude === undefined || payload?.longitude === ''
    ? NaN
    : Number(payload.longitude);

  if (
    !Number.isFinite(lat) || !Number.isFinite(lng) ||
    lat < -90 || lat > 90 || lng < -180 || lng > 180 ||
    (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001)
  ) {
    return { ok: false, status: 400, message: 'Valid GPS coordinates are required.' };
  }

  return {
    ok: true,
    latitude: Number(lat.toFixed(6)),
    longitude: Number(lng.toFixed(6))
  };
};

module.exports = {
  DEFAULT_TIMEZONE,
  getLocalDateStr,
  getLocalMinutesOfDay,
  parseHHMMToMinutes,
  classifyExplicitCode,
  filterDebouncedPunches,
  computeDailySummaryFromPunches,
  computeMonthlyPayrollSummary,
  computeDayOvertimeMinutes,
  validateFieldPunchRequest,
  validateLiveLocationPing,
  getOrCreateSettings,
  resolveEmployeeAttendanceSettings,
  recalculateDailySummaries
};


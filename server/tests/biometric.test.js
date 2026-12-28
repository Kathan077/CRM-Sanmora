const test = require('node:test');
const assert = require('node:assert/strict');

const {
  getLocalDateStr,
  getLocalMinutesOfDay,
  computeDailySummaryFromPunches,
  computeMonthlyPayrollSummary,
  computeDayOvertimeMinutes,
  validateFieldPunchRequest,
  validateLiveLocationPing,
  resolveEmployeeAttendanceSettings
} = require('../src/services/biometricCalculator.service');
const {
  signConnectorPayload,
  protectConnector
} = require('../src/middleware/connectorAuth.middleware');

const BASE_SETTINGS = {
  timezone: 'Asia/Kolkata',
  shiftStartTime: '09:30',
  shiftEndTime: '18:30',
  lateGraceMinutes: 15,
  halfDayThresholdMinutes: 240,
  debounceSeconds: 120,
  breakMode: 'multi_punch_gaps',
  punchCodeStrategy: 'chronological_first_in_last_out'
};

test('Asia/Kolkata timezone formatting converts UTC timestamps accurately', () => {
  // 2026-12-25T19:00:00Z is 2026-12-26 00:30:00 IST
  const utcEvening = new Date('2026-12-25T19:00:00.000Z');
  assert.equal(getLocalDateStr(utcEvening, 'Asia/Kolkata'), '2026-12-26');
  assert.equal(getLocalMinutesOfDay(utcEvening, 'Asia/Kolkata'), 30);
});

test('chronological_first_in_last_out handles shared K45 punchCode values and calculates late arrival', () => {
  const result = computeDailySummaryFromPunches({
    dateStr: '2026-12-25',
    todayDateStr: '2026-12-25',
    settings: BASE_SETTINGS,
    punches: [
      { _id: 'p1', punchedAt: '2026-12-25T10:00:00+05:30', rawPunchCode: 1 },
      { _id: 'p2', punchedAt: '2026-12-25T18:30:00+05:30', rawPunchCode: 1 }
    ]
  });

  assert.equal(result.status, 'Present');
  assert.equal(result.totalWorkingMinutes, 510);
  assert.equal(result.breakMinutes, 0);
  assert.equal(result.lateByMinutes, 30);
  assert.equal(result.isLate, true);
  assert.equal(result.missingPunch, false);
  assert.equal(result.resolvedDirections.get('p1'), 'IN');
  assert.equal(result.resolvedDirections.get('p2'), 'OUT');
});

test('filter debounce collapses duplicate scans within debounceSeconds', () => {
  const result = computeDailySummaryFromPunches({
    dateStr: '2026-12-24',
    todayDateStr: '2026-12-25',
    settings: BASE_SETTINGS,
    punches: [
      { _id: 'p1', punchedAt: '2026-12-24T09:25:00+05:30', rawPunchCode: 0 },
      { _id: 'p2', punchedAt: '2026-12-24T09:25:45+05:30', rawPunchCode: 0 },
      { _id: 'p3', punchedAt: '2026-12-24T18:25:00+05:30', rawPunchCode: 0 }
    ]
  });

  assert.equal(result.status, 'Present');
  assert.equal(result.isLate, false);
  assert.equal(result.missingPunch, false);
  assert.equal(result.totalWorkingMinutes, 540);
});

test('multi-punch break gaps computes breakMinutes and net working minutes', () => {
  const result = computeDailySummaryFromPunches({
    dateStr: '2026-12-24',
    todayDateStr: '2026-12-25',
    settings: BASE_SETTINGS,
    punches: [
      { _id: 'p1', punchedAt: '2026-12-24T09:30:00+05:30', rawPunchCode: 0 },
      { _id: 'p2', punchedAt: '2026-12-24T13:00:00+05:30', rawPunchCode: 0 },
      { _id: 'p3', punchedAt: '2026-12-24T14:00:00+05:30', rawPunchCode: 0 },
      { _id: 'p4', punchedAt: '2026-12-24T18:30:00+05:30', rawPunchCode: 0 }
    ]
  });

  assert.equal(result.status, 'Present');
  assert.equal(result.breakMinutes, 60);
  assert.equal(result.totalWorkingMinutes, 480);
});

test('missing punch behavior distinguishes today from past days and detects half-day', () => {
  const todaySingle = computeDailySummaryFromPunches({
    dateStr: '2026-12-25',
    todayDateStr: '2026-12-25',
    settings: BASE_SETTINGS,
    punches: [{ _id: 'p1', punchedAt: '2026-12-25T09:35:00+05:30', rawPunchCode: 0 }]
  });
  assert.equal(todaySingle.status, 'Present');
  assert.equal(todaySingle.missingPunch, false);
  assert.equal(todaySingle.lastOutAt, null);

  const pastSingle = computeDailySummaryFromPunches({
    dateStr: '2026-12-24',
    todayDateStr: '2026-12-25',
    settings: BASE_SETTINGS,
    punches: [{ _id: 'p1', punchedAt: '2026-12-24T09:35:00+05:30', rawPunchCode: 0 }]
  });
  assert.equal(pastSingle.status, 'Missing Punch');
  assert.equal(pastSingle.missingPunch, true);
  assert.equal(pastSingle.missingPunchReason, 'Missing Punch-Out');

  const halfDay = computeDailySummaryFromPunches({
    dateStr: '2026-12-24',
    todayDateStr: '2026-12-25',
    settings: BASE_SETTINGS,
    punches: [
      { _id: 'p1', punchedAt: '2026-12-24T09:30:00+05:30', rawPunchCode: 0 },
      { _id: 'p2', punchedAt: '2026-12-24T12:30:00+05:30', rawPunchCode: 0 }
    ]
  });
  assert.equal(halfDay.status, 'Half-Day');
  assert.equal(halfDay.totalWorkingMinutes, 180);
});

test('explicit_codes strategy with explicit_punch_codes break tracking', () => {
  const result = computeDailySummaryFromPunches({
    dateStr: '2026-12-24',
    todayDateStr: '2026-12-25',
    settings: {
      ...BASE_SETTINGS,
      punchCodeStrategy: 'explicit_codes',
      breakMode: 'explicit_punch_codes',
      punchCodeMap: { checkIn: [0], checkOut: [1], breakOut: [2], breakIn: [3] }
    },
    punches: [
      { _id: 'p1', punchedAt: '2026-12-24T09:30:00+05:30', rawPunchCode: 0 },
      { _id: 'p2', punchedAt: '2026-12-24T13:00:00+05:30', rawPunchCode: 2 },
      { _id: 'p3', punchedAt: '2026-12-24T13:45:00+05:30', rawPunchCode: 3 },
      { _id: 'p4', punchedAt: '2026-12-24T18:30:00+05:30', rawPunchCode: 1 }
    ]
  });

  assert.equal(result.status, 'Present');
  assert.equal(result.breakMinutes, 45);
  assert.equal(result.totalWorkingMinutes, 495);
  assert.equal(result.resolvedDirections.get('p2'), 'BREAK_OUT');
  assert.equal(result.resolvedDirections.get('p3'), 'BREAK_IN');
});

test('protectConnector enforces secret config, timestamp window, and HMAC signature', () => {
  const prevSecret = process.env.BIOMETRIC_CONNECTOR_SECRET;
  const makeRes = () => {
    const state = { statusCode: 200, body: null };
    return {
      state,
      status(code) {
        state.statusCode = code;
        return this;
      },
      json(payload) {
        state.body = payload;
        return this;
      }
    };
  };

  try {
    delete process.env.BIOMETRIC_CONNECTOR_SECRET;
    const res503 = makeRes();
    let nextCalled = false;
    protectConnector({ headers: {}, method: 'POST' }, res503, () => { nextCalled = true; });
    assert.equal(res503.state.statusCode, 503);
    assert.equal(nextCalled, false);

    process.env.BIOMETRIC_CONNECTOR_SECRET = 'super-secret-connector-key';
    const rawBody = JSON.stringify({ deviceId: 'k45-main', punches: [] });
    const nowTs = String(Date.now());
    const validSig = signConnectorPayload(process.env.BIOMETRIC_CONNECTOR_SECRET, nowTs, rawBody);

    // Invalid signature -> 401
    const resBadSig = makeRes();
    protectConnector(
      {
        headers: { 'x-connector-id': 'office-pc-1', 'x-timestamp': nowTs, 'x-signature': '0'.repeat(64) },
        method: 'POST',
        rawBody
      },
      resBadSig,
      () => { nextCalled = true; }
    );
    assert.equal(resBadSig.state.statusCode, 401);
    assert.equal(nextCalled, false);

    // Expired timestamp -> 401
    const staleTs = String(Date.now() - 10 * 60 * 1000);
    const staleSig = signConnectorPayload(process.env.BIOMETRIC_CONNECTOR_SECRET, staleTs, rawBody);
    const resExpired = makeRes();
    protectConnector(
      {
        headers: { 'x-connector-id': 'office-pc-1', 'x-timestamp': staleTs, 'x-signature': staleSig },
        method: 'POST',
        rawBody
      },
      resExpired,
      () => { nextCalled = true; }
    );
    assert.equal(resExpired.state.statusCode, 401);
    assert.equal(nextCalled, false);

    // Valid request -> passes and populates req.connectorId
    const reqValid = {
      headers: { 'x-connector-id': 'office-pc-1', 'x-timestamp': nowTs, 'x-signature': validSig },
      method: 'POST',
      rawBody
    };
    const resValid = makeRes();
    protectConnector(reqValid, resValid, () => { nextCalled = true; });
    assert.equal(nextCalled, true);
    assert.equal(reqValid.connectorId, 'office-pc-1');
  } finally {
    if (prevSecret === undefined) delete process.env.BIOMETRIC_CONNECTOR_SECRET;
    else process.env.BIOMETRIC_CONNECTOR_SECRET = prevSecret;
  }
});

test('computeMonthlyPayrollSummary computes Half-Day, Full-Day (1x per day), Saturday working, and Sunday sandwich', () => {
  // 27 working days in Dec 2026 (Mon-Sat), ₹27,000 salary -> ₹1,000 per day
  // Dec 11 (Fri): Half-Day -> -₹500
  // Dec 12 (Sat, working): Absent -> -₹1,000
  // Dec 13 (Sun, WeekOff): Sandwiched between Sat & Mon -> -₹1,000
  // Dec 14 (Mon, working): Absent -> -₹1,000
  // Dec 15 (Tue, working): Absent -> -₹1,000
  // Dec 16 (Wed): Present -> ₹0
  // Dec 17 (Thu): Absent -> -₹1,000
  const dayTimeline = [
    { day: 11, dateStr: '2026-12-11', isWorkingDay: true, isFuture: false, status: 'Half-Day' },
    { day: 12, dateStr: '2026-12-12', isWorkingDay: true, isFuture: false, status: 'Absent' },
    { day: 13, dateStr: '2026-12-13', isWorkingDay: false, isFuture: false, status: 'WeekOff' },
    { day: 14, dateStr: '2026-12-14', isWorkingDay: true, isFuture: false, status: 'Absent' },
    { day: 15, dateStr: '2026-12-15', isWorkingDay: true, isFuture: false, status: 'Absent' },
    { day: 16, dateStr: '2026-12-16', isWorkingDay: true, isFuture: false, status: 'Present' },
    { day: 17, dateStr: '2026-12-17', isWorkingDay: true, isFuture: false, status: 'Absent' }
  ];

  const payroll = computeMonthlyPayrollSummary({
    monthlySalary: 27000,
    daysInMonth: 31,
    workingDaysInMonth: 27,
    dayTimeline,
    settings: {
      salaryBasis: 'working_days',
      halfDayDeductionPct: 50,
      fullDayDeductionPct: 100,
      consecutiveLeaveThresholdDays: 0,
      sundaySandwichEnabled: true
    }
  });

  assert.equal(payroll.divisorDays, 27);
  assert.equal(payroll.perDayRate, 1000);
  assert.equal(payroll.halfDayDeduction, 500);
  assert.equal(payroll.normalAbsentDays, 4);
  assert.equal(payroll.fullDayAbsentDeduction, 4000);
  assert.equal(payroll.consecutiveLeaveDeduction, 0);
  assert.equal(payroll.sandwichSundaysCount, 1);
  assert.equal(payroll.sandwichSundayDeduction, 1000);
  assert.equal(payroll.totalDeduction, 5500);
  assert.equal(payroll.netPayableSalary, 21500);
});

test('Saturday short shift (10:00 AM - 04:00 PM) marks Present on time without false late flag', () => {
  // 2026-12-26 is Saturday
  const satSettings = {
    ...BASE_SETTINGS,
    shiftStartTime: '09:30',
    shiftEndTime: '18:30',
    saturdayShortShiftEnabled: true,
    saturdayShiftStartTime: '10:00',
    saturdayShiftEndTime: '16:00',
    saturdayHalfDayThresholdMinutes: 180
  };

  // Arrives 10:05 AM, leaves 04:00 PM -> Present & NOT late (grace till 10:15 AM)
  const satOnTime = computeDailySummaryFromPunches({
    dateStr: '2026-12-26',
    todayDateStr: '2026-12-26',
    settings: satSettings,
    punches: [
      { _id: 's1', punchedAt: '2026-12-26T10:05:00+05:30', rawPunchCode: 0 },
      { _id: 's2', punchedAt: '2026-12-26T16:00:00+05:30', rawPunchCode: 0 }
    ]
  });
  assert.equal(satOnTime.status, 'Present');
  assert.equal(satOnTime.isLate, false);
  assert.equal(satOnTime.lateByMinutes, 5);
  assert.equal(satOnTime.totalWorkingMinutes, 355);

  // Arrives 10:25 AM, leaves 04:00 PM -> Present & Late by 25m
  const satLate = computeDailySummaryFromPunches({
    dateStr: '2026-12-26',
    todayDateStr: '2026-12-26',
    settings: satSettings,
    punches: [
      { _id: 's3', punchedAt: '2026-12-26T10:25:00+05:30', rawPunchCode: 0 },
      { _id: 's4', punchedAt: '2026-12-26T16:00:00+05:30', rawPunchCode: 0 }
    ]
  });
  assert.equal(satLate.status, 'Present');
  assert.equal(satLate.isLate, true);
  assert.equal(satLate.lateByMinutes, 25);

  // Works only 2 hours (10:00 - 12:00) on Saturday (< 180 mins threshold) -> Half-Day
  const satShortHalf = computeDailySummaryFromPunches({
    dateStr: '2026-12-26',
    todayDateStr: '2026-12-27',
    settings: satSettings,
    punches: [
      { _id: 's5', punchedAt: '2026-12-26T10:00:00+05:30', rawPunchCode: 0 },
      { _id: 's6', punchedAt: '2026-12-26T12:00:00+05:30', rawPunchCode: 0 }
    ]
  });
  assert.equal(satShortHalf.status, 'Half-Day');
});

test('resolveEmployeeAttendanceSettings applies per-user overrides without mutating company defaults', () => {
  const companyDefaults = {
    shiftStartTime: '09:30',
    shiftEndTime: '18:30',
    saturdayShiftStartTime: '10:00',
    workingDays: [1, 2, 3, 4, 5, 6],
    halfDayDeductionPct: 50,
    fullDayDeductionPct: 100
  };

  const employeeWithOverrides = {
    name: 'Kathan',
    attendanceOverrides: {
      enabled: true,
      shiftStartTime: '10:30',
      saturdayShiftStartTime: '11:00',
      workingDays: [1, 2, 3, 4, 5],
      halfDayDeductionPct: 25
    }
  };

  const resolved = resolveEmployeeAttendanceSettings(companyDefaults, employeeWithOverrides);
  assert.equal(resolved.shiftStartTime, '10:30');
  assert.equal(resolved.shiftEndTime, '18:30');
  assert.equal(resolved.saturdayShiftStartTime, '11:00');
  assert.deepEqual(resolved.workingDays, [1, 2, 3, 4, 5]);
  assert.equal(resolved.halfDayDeductionPct, 25);
  assert.equal(resolved.fullDayDeductionPct, 100);
  // Original company defaults untouched
  assert.equal(companyDefaults.shiftStartTime, '09:30');
  assert.equal(companyDefaults.halfDayDeductionPct, 50);
});

test('computeDayOvertimeMinutes computes extra stay past weekday 19:00 and Saturday 16:00 in Asia/Kolkata', () => {
  const settings = {
    timezone: 'Asia/Kolkata',
    shiftEndTime: '19:00',
    saturdayShortShiftEnabled: true,
    saturdayShiftEndTime: '16:00'
  };

  // Weekday (Fri 2026-12-25) punch-out 19:45 IST -> 45m extra stay
  const wk = computeDayOvertimeMinutes('2026-12-25T19:45:00+05:30', '2026-12-25', settings);
  assert.equal(wk.overtimeMinutes, 45);
  assert.equal(wk.shiftEndTime, '19:00');

  // Saturday (2026-12-26) punch-out 16:30 IST -> 30m extra stay past 16:00
  const sat = computeDayOvertimeMinutes('2026-12-26T16:30:00+05:30', '2026-12-26', settings);
  assert.equal(sat.overtimeMinutes, 30);
  assert.equal(sat.shiftEndTime, '16:00');

  // Leaving before shift end -> 0m
  const early = computeDayOvertimeMinutes('2026-12-25T18:50:00+05:30', '2026-12-25', settings);
  assert.equal(early.overtimeMinutes, 0);
});

test('Exact 26-working-day payroll example (₹25,000 / 26 = ₹961.54), Paid Leave ₹0 cut, and 4th Late = Half-Day', () => {
  // 26 working days in month, ₹25,000 salary -> ₹961.54/day
  // 2 Unpaid Absent days -> -₹1,923.08 -> ₹23,076.92
  // 1 Paid Leave -> ₹0 cut
  // 4 Late arrivals on Present days (3 free, 4th chargeable -> 1 Half-Day = -₹480.77)
  const timeline = [];
  for (let d = 1; d <= 26; d++) {
    let status = 'Present';
    let isLate = false;
    if (d === 2 || d === 10) status = 'Absent';
    else if (d === 5) status = 'Paid Leave';
    else if (d === 3 || d === 4 || d === 6 || d === 7) isLate = true; // 4 lates total

    timeline.push({
      day: d,
      dateStr: `2026-11-${String(d).padStart(2, '0')}`,
      isWorkingDay: true,
      isFuture: false,
      status,
      isLate
    });
  }

  // Case A: Exact user example with 2 Absent days (and 0 chargeable lates)
  const exactTwoAbsent = computeMonthlyPayrollSummary({
    monthlySalary: 25000,
    daysInMonth: 30,
    workingDaysInMonth: 26,
    dayTimeline: timeline.map((t) => ({ ...t, isLate: false })),
    settings: {
      salaryBasis: 'working_days',
      halfDayDeductionPct: 50,
      fullDayDeductionPct: 100,
      lateFreeCountPerMonth: 3,
      latePenaltyDeductionPct: 50,
      sundaySandwichEnabled: false
    }
  });

  assert.equal(exactTwoAbsent.divisorDays, 26);
  assert.equal(exactTwoAbsent.perDayRate, 961.54);
  assert.equal(exactTwoAbsent.paidLeaveDaysCount, 1);
  assert.equal(exactTwoAbsent.fullDayAbsentDeduction, 1923.08);
  assert.equal(exactTwoAbsent.totalDeduction, 1923.08);
  assert.equal(exactTwoAbsent.netPayableSalary, 23076.92);

  // Case B: With 4 Late arrivals (3 free -> 4th cuts Half-Day = ₹480.77)
  const withFourLates = computeMonthlyPayrollSummary({
    monthlySalary: 25000,
    daysInMonth: 30,
    workingDaysInMonth: 26,
    dayTimeline: timeline,
    settings: {
      salaryBasis: 'working_days',
      halfDayDeductionPct: 50,
      fullDayDeductionPct: 100,
      lateFreeCountPerMonth: 3,
      latePenaltyDeductionPct: 50,
      sundaySandwichEnabled: false
    }
  });

  assert.equal(withFourLates.totalLateCounted, 4);
  assert.equal(withFourLates.chargeableLateDays, 1);
  assert.equal(withFourLates.lateDeduction, 480.77);
  assert.equal(withFourLates.totalDeduction, 2403.85);
  assert.equal(withFourLates.netPayableSalary, 22596.15);
});

test('Per-user Paid Leaves and Free Half-Days quota absorb absences & half-days with ₹0 cut', () => {
  // Employee gets 1 Paid Leave/month & 1 Free Half-Day/month on ₹25,000 / 26d (₹961.54/day)
  // Timeline: 2 Absent working days (1 absorbed by quota, 1 cuts ₹961.54)
  // + 2 Half-Days (1 absorbed by quota, 1 cuts ₹480.77)
  // + 1 Saturday Absent (not absorbed if quota exhausted)
  const timeline = [];
  for (let d = 1; d <= 26; d++) {
    let status = 'Present';
    if (d === 2 || d === 10) status = 'Absent';
    else if (d === 4 || d === 12) status = 'Half-Day';
    timeline.push({
      day: d,
      dateStr: `2026-11-${String(d).padStart(2, '0')}`,
      isWorkingDay: true,
      isFuture: false,
      status,
      isLate: false
    });
  }

  const res = computeMonthlyPayrollSummary({
    monthlySalary: 25000,
    daysInMonth: 30,
    workingDaysInMonth: 26,
    dayTimeline: timeline,
    settings: {
      salaryBasis: 'working_days',
      halfDayDeductionPct: 50,
      fullDayDeductionPct: 100,
      paidLeavesPerMonth: 1,
      freeHalfDaysPerMonth: 1,
      sundaySandwichEnabled: false
    }
  });

  assert.equal(res.paidLeaveDaysCount, 1);
  assert.equal(res.freeHalfDaysUsed, 1);
  assert.equal(res.normalAbsentDays, 1);
  assert.equal(res.chargeableHalfDaysCount, 1);
  assert.equal(res.fullDayAbsentDeduction, 961.54);
  assert.equal(res.halfDayDeduction, 480.77);
  assert.equal(res.totalDeduction, 1442.31);
  assert.equal(res.netPayableSalary, 23557.69);
});

test('Mon-Fri schedule (Saturday OFF) auto-calculates per-day divisor and excludes Saturday from Sunday Sandwich', () => {
  // Dec 2026 has 31 days; Mon-Fri working days = 23 days (all Saturdays & Sundays are WeekOff)
  // Even if legacy settings had salaryBasis='fixed_26_days', divisor auto-uses 23 working days
  // ₹23,000 / 23 = ₹1,000/day; Absent on Fri Dec 11 + Mon Dec 14 -> Sat Dec 12 is WeekOff (₹0), only Sun Dec 13 is Sunday Sandwich (₹1,000)
  const decTimeline = [];
  let monFriWorkingDays = 0;
  for (let d = 1; d <= 31; d++) {
    const dateStr = `2026-12-${String(d).padStart(2, '0')}`;
    const dow = new Date(`${dateStr}T12:00:00+05:30`).getDay();
    const isWorkingDay = dow >= 1 && dow <= 5;
    if (isWorkingDay) monFriWorkingDays++;
    let status = isWorkingDay ? 'Present' : 'WeekOff';
    if (d === 11 || d === 14) status = 'Absent'; // Fri & Mon absent across Sat/Sun
    decTimeline.push({ day: d, dateStr, isWorkingDay, isFuture: false, status, isLate: false });
  }

  assert.equal(monFriWorkingDays, 23);

  const summary = computeMonthlyPayrollSummary({
    monthlySalary: 23000,
    daysInMonth: 31,
    workingDaysInMonth: monFriWorkingDays,
    dayTimeline: decTimeline,
    settings: {
      salaryBasis: 'fixed_26_days',
      halfDayDeductionPct: 50,
      fullDayDeductionPct: 100,
      sundaySandwichEnabled: true
    }
  });

  assert.equal(summary.divisorDays, 23);
  assert.equal(summary.perDayRate, 1000);
  assert.equal(summary.normalAbsentDays, 2);
  assert.equal(summary.sandwichSundaysCount, 1);
  assert.equal(summary.dayDeductions[12].amount, 0); // Saturday WeekOff never charged
  assert.equal(summary.dayDeductions[13].amount, 1000); // Sunday Sandwich charged once
  assert.equal(summary.totalDeduction, 3000);
  assert.equal(summary.netPayableSalary, 20000);
});

test('validateFieldPunchRequest enforces persistent Admin ON/OFF grant, live selfie, valid GPS, visit note & day-by-day IN/OUT state', () => {
  const validSelfie = `data:image/jpeg;base64,${'A'.repeat(1500)}`;
  const validPayload = {
    punchType: 'IN',
    selfieDataUrl: validSelfie,
    latitude: 23.0225,
    longitude: 72.5714,
    accuracyMeters: 25,
    visitNote: 'Client demo at Prahlad Nagar office'
  };

  // 1. Default OFF / Explicitly OFF / Expired legacy date -> 403
  const noGrant = validateFieldPunchRequest({
    user: { fieldPunchEnabled: false, fieldPunchApprovedDate: null },
    todayStr: '2026-12-26',
    payload: validPayload,
    todayValidPunches: []
  });
  assert.equal(noGrant.ok, false);
  assert.equal(noGrant.status, 403);

  const explicitlyOffEvenWithDate = validateFieldPunchRequest({
    user: { fieldPunchEnabled: false, fieldPunchApprovedDate: '2026-12-26' },
    todayStr: '2026-12-26',
    payload: validPayload,
    todayValidPunches: []
  });
  assert.equal(explicitlyOffEvenWithDate.ok, false);
  assert.equal(explicitlyOffEvenWithDate.status, 403);

  const expiredGrant = validateFieldPunchRequest({
    user: { fieldPunchApprovedDate: '2026-12-25' },
    todayStr: '2026-12-26',
    payload: validPayload,
    todayValidPunches: []
  });
  assert.equal(expiredGrant.ok, false);
  assert.equal(expiredGrant.status, 403);

  // Persistent ON user enabled on 2026-12-25 continues working on 2026-12-28+ across midnight
  const grantedUser = { fieldPunchEnabled: true, fieldPunchApprovedDate: '2026-12-25' };
  const nextDayIn = validateFieldPunchRequest({
    user: grantedUser,
    todayStr: '2026-12-29',
    payload: validPayload,
    todayValidPunches: []
  });
  assert.equal(nextDayIn.ok, true);
  assert.equal(nextDayIn.punchType, 'IN');

  // 2. Spoofed / missing proofs rejected
  const badSelfie = validateFieldPunchRequest({
    user: grantedUser,
    todayStr: '2026-12-26',
    payload: { ...validPayload, selfieDataUrl: 'data:image/png;base64,tiny' },
    todayValidPunches: []
  });
  assert.equal(badSelfie.ok, false);
  assert.equal(badSelfie.status, 400);

  const nullIslandGps = validateFieldPunchRequest({
    user: grantedUser,
    todayStr: '2026-12-26',
    payload: { ...validPayload, latitude: 0, longitude: 0 },
    todayValidPunches: []
  });
  assert.equal(nullIslandGps.ok, false);

  const lowAccGps = validateFieldPunchRequest({
    user: grantedUser,
    todayStr: '2026-12-26',
    payload: { ...validPayload, accuracyMeters: 12000 },
    todayValidPunches: []
  });
  assert.equal(lowAccGps.ok, false);

  const shortNote = validateFieldPunchRequest({
    user: grantedUser,
    todayStr: '2026-12-26',
    payload: { ...validPayload, visitNote: 'hi' },
    todayValidPunches: []
  });
  assert.equal(shortNote.ok, false);

  // 3. Cannot OUT before IN
  const outWithoutIn = validateFieldPunchRequest({
    user: grantedUser,
    todayStr: '2026-12-26',
    payload: { ...validPayload, punchType: 'OUT' },
    todayValidPunches: []
  });
  assert.equal(outWithoutIn.ok, false);

  // 4. Valid IN accepted & duplicate IN blocked & valid OUT accepted
  const validIn = validateFieldPunchRequest({
    user: grantedUser,
    todayStr: '2026-12-26',
    payload: validPayload,
    todayValidPunches: []
  });
  assert.equal(validIn.ok, true);
  assert.equal(validIn.punchType, 'IN');

  const existingFieldIn = [
    { _id: 'f1', source: 'field_remote', resolvedDirection: 'IN', punchedAt: '2026-12-26T10:00:00+05:30', rawPunchCode: 0 }
  ];
  const dupIn = validateFieldPunchRequest({
    user: grantedUser,
    todayStr: '2026-12-26',
    payload: validPayload,
    todayValidPunches: existingFieldIn
  });
  assert.equal(dupIn.ok, false);

  const validOut = validateFieldPunchRequest({
    user: grantedUser,
    todayStr: '2026-12-26',
    payload: { ...validPayload, punchType: 'OUT' },
    todayValidPunches: existingFieldIn
  });
  assert.equal(validOut.ok, true);
  assert.equal(validOut.punchType, 'OUT');

  // 5. Mid-day VISIT_LOG remarks are accepted after Check-In and do not cause false Missing Punch or skew hours
  const validVisitLog = validateFieldPunchRequest({
    user: grantedUser,
    todayStr: '2026-12-26',
    payload: { ...validPayload, punchType: 'VISIT_LOG', visitNote: 'Reached Client B office at SG Highway' },
    todayValidPunches: existingFieldIn
  });
  assert.equal(validVisitLog.ok, true);
  assert.equal(validVisitLog.punchType, 'VISIT_LOG');

  const summary = computeDailySummaryFromPunches({
    dateStr: '2026-12-26',
    todayDateStr: '2026-12-27',
    settings: { ...BASE_SETTINGS, debounceSeconds: 120, saturdayShortShiftEnabled: true, saturdayShiftStartTime: '10:00', saturdayHalfDayThresholdMinutes: 180 },
    punches: [
      { _id: 'f1', source: 'field_remote', resolvedDirection: 'IN', punchedAt: '2026-12-26T10:00:00+05:30', rawPunchCode: 0 },
      { _id: 'v1', source: 'field_remote', resolvedDirection: 'VISIT_LOG', punchedAt: '2026-12-26T13:15:00+05:30', rawPunchCode: 2 },
      { _id: 'f2', source: 'field_remote', resolvedDirection: 'OUT', punchedAt: '2026-12-26T16:00:00+05:30', rawPunchCode: 1 }
    ]
  });
  assert.equal(summary.status, 'Present');
  assert.equal(summary.missingPunch, false);
  assert.equal(summary.totalWorkingMinutes, 360);
  assert.equal(summary.resolvedDirections.get('f1'), 'IN');
  assert.equal(summary.resolvedDirections.get('v1'), 'VISIT_LOG');
  assert.equal(summary.resolvedDirections.get('f2'), 'OUT');
});

test('validateLiveLocationPing allows live coordinates across dates when persistent field access is ON and duty is active', () => {
  const grantedUser = { fieldPunchEnabled: true, fieldPunchApprovedDate: '2026-12-25' };
  const inPunches = [{ source: 'field_remote', resolvedDirection: 'IN' }];
  const outPunches = [
    { source: 'field_remote', resolvedDirection: 'IN' },
    { source: 'field_remote', resolvedDirection: 'OUT' }
  ];

  // Blocked when OFF, before Check-In, or after Check-Out
  assert.equal(validateLiveLocationPing({ user: { fieldPunchEnabled: false, fieldPunchApprovedDate: '2026-12-26' }, todayStr: '2026-12-26', payload: { latitude: 23.02, longitude: 72.57 }, todayValidPunches: inPunches }).ok, false);
  assert.equal(validateLiveLocationPing({ user: grantedUser, todayStr: '2026-12-28', payload: { latitude: 23.02, longitude: 72.57 }, todayValidPunches: [] }).ok, false);
  assert.equal(validateLiveLocationPing({ user: grantedUser, todayStr: '2026-12-28', payload: { latitude: 23.02, longitude: 72.57 }, todayValidPunches: outPunches }).ok, false);
  assert.equal(validateLiveLocationPing({ user: grantedUser, todayStr: '2026-12-28', payload: { latitude: 0, longitude: 0 }, todayValidPunches: inPunches }).ok, false);

  const validPing = validateLiveLocationPing({
    user: grantedUser,
    todayStr: '2026-12-28',
    payload: { latitude: 23.022512, longitude: 72.571389 },
    todayValidPunches: inPunches
  });
  assert.equal(validPing.ok, true);
  assert.equal(validPing.latitude, 23.022512);
  assert.equal(validPing.longitude, 72.571389);
});


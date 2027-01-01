const mongoose = require('mongoose');
const User = require('../models/User.model');
const BiometricDevice = require('../models/BiometricDevice.model');
const AttendancePunch = require('../models/AttendancePunch.model');
const AttendanceDailySummary = require('../models/AttendanceDailySummary.model');
const AttendanceSettings = require('../models/AttendanceSettings.model');
const AttendanceSyncLog = require('../models/AttendanceSyncLog.model');
const { isAdminUser } = require('../middleware/rbac.middleware');
const { invalidateUserAuthCache } = require('../middleware/auth.middleware');
const {
  getLocalDateStr,
  computeMonthlyPayrollSummary,
  computeDayOvertimeMinutes,
  validateFieldPunchRequest,
  validateLiveLocationPing,
  getOrCreateSettings,
  resolveEmployeeAttendanceSettings,
  recalculateDailySummaries
} = require('../services/biometricCalculator.service');
const {
  getScopedAttendanceEmployeeIds,
  ingestPunchesBatch,
  loadK45Reader,
  pullFromDirectLanDevice
} = require('../services/k45Bridge.service');

const resolveCompanyKey = (user) => String(user?.companyKey || 'default');

/**
 * @desc    Today's Biometric Attendance Dashboard & KPIs (Role-Scoped)
 * @route   GET /api/attendance/today
 * @access  Private (attendance:view)
 */
exports.getTodayAttendance = async (req, res) => {
  try {
    const companyKey = resolveCompanyKey(req.user);
    const settings = await getOrCreateSettings(companyKey);
    const todayStr = getLocalDateStr(new Date(), settings.timezone);
    const admin = isAdminUser(req.user);

    const allowedIds = await getScopedAttendanceEmployeeIds(req.user, companyKey);
    const employees = await User.find(
      { _id: { $in: allowedIds }, isActive: true },
      '_id name email department designation biometricId biometricDeviceId role reportingTo attendanceOverrides fieldPunchEnabled fieldPunchApprovedDate fieldPunchApprovedNote fieldLiveLocation'
    ).populate('role', 'name').sort({ name: 1 }).lean();

    const [summaries, todayFieldPunches] = await Promise.all([
      AttendanceDailySummary.find({
        companyKey,
        dateStr: todayStr,
        employee: { $in: allowedIds }
      }).lean(),
      AttendancePunch.find(
        {
          companyKey,
          localDateStr: todayStr,
          employee: { $in: allowedIds },
          source: 'field_remote',
          'fieldProof.rejected': { $ne: true }
        },
        'employee resolvedDirection punchedAt fieldProof'
      ).sort({ punchedAt: -1 }).lean()
    ]);

    const summaryByEmp = new Map(summaries.map((s) => [String(s.employee), s]));
    const empById = new Map(employees.map((e) => [String(e._id), e]));
    const fieldEmpSet = new Set(todayFieldPunches.map((p) => String(p.employee)));
    const fieldOutEmpSet = new Set(
      todayFieldPunches.filter((p) => p.resolvedDirection === 'OUT').map((p) => String(p.employee))
    );
    const latestFieldByEmp = new Map();
    const fieldVisitsToday = [];

    for (const fp of todayFieldPunches) {
      const empIdStr = String(fp.employee);
      const empDoc = empById.get(empIdStr);
      if (!latestFieldByEmp.has(empIdStr)) {
        latestFieldByEmp.set(empIdStr, fp);
      }
      const isEmpFieldEnabled = Boolean(
        empDoc?.fieldPunchEnabled === true ||
        (empDoc?.fieldPunchEnabled !== false && empDoc?.fieldPunchApprovedDate === todayStr)
      );
      const liveLoc = empDoc?.fieldLiveLocation?.dateStr === todayStr && empDoc?.fieldLiveLocation?.latitude !== null
        ? {
            latitude: empDoc.fieldLiveLocation.latitude,
            longitude: empDoc.fieldLiveLocation.longitude,
            updatedAt: empDoc.fieldLiveLocation.updatedAt,
            activeTracking: isEmpFieldEnabled && !fieldOutEmpSet.has(empIdStr)
          }
        : null;
      fieldVisitsToday.push({
        _id: String(fp._id),
        employeeId: empIdStr,
        name: empDoc?.name || 'Employee',
        department: empDoc?.department || 'Sales',
        designation: empDoc?.designation || 'Executive',
        punchedAt: fp.punchedAt,
        resolvedDirection: fp.resolvedDirection || 'IN',
        selfieDataUrl: fp.fieldProof?.selfieDataUrl || '',
        latitude: fp.fieldProof?.latitude ?? null,
        longitude: fp.fieldProof?.longitude ?? null,
        accuracyMeters: fp.fieldProof?.accuracyMeters ?? null,
        visitNote: fp.fieldProof?.visitNote || '',
        liveLocation: liveLoc
      });
    }

    let presentCount = 0;
    let absentCount = 0;
    let lateCount = 0;
    let missingPunchCount = 0;
    const todayDow = new Date(`${todayStr}T12:00:00+05:30`).getDay();
    const defaultWorkingDays = Array.isArray(settings.workingDays) ? settings.workingDays : [1, 2, 3, 4, 5, 6];

    const rows = employees.map((emp) => {
      const s = summaryByEmp.get(String(emp._id));
      const latestField = latestFieldByEmp.get(String(emp._id));
      const empWorkingDays = (
        emp.attendanceOverrides?.enabled &&
        Array.isArray(emp.attendanceOverrides?.workingDays) &&
        emp.attendanceOverrides.workingDays.length > 0
      )
        ? emp.attendanceOverrides.workingDays
        : defaultWorkingDays;
      const isTodayWorkingDay = empWorkingDays.includes(todayDow);
      const isPaidLeave = s?.status === 'Paid Leave' || s?.status === 'Paid Half-Day';
      const isPresent = Boolean(s && (s.punchesCount > 0 || s.status === 'Present' || s.status === 'Half-Day' || isPaidLeave));
      if (isPresent) {
        presentCount++;
        if (s.isLate) lateCount++;
        if (s.missingPunch) missingPunchCount++;
      } else if (isTodayWorkingDay) {
        absentCount++;
      }

      const isEmpFieldEnabled = Boolean(
        emp.fieldPunchEnabled === true ||
        (emp.fieldPunchEnabled !== false && emp.fieldPunchApprovedDate === todayStr)
      );

      return {
        employeeId: String(emp._id),
        name: emp.name,
        email: emp.email,
        department: emp.department || 'Sales',
        designation: emp.designation || 'Executive',
        roleName: emp.role?.name || '',
        biometricId: emp.biometricId || '',
        hasCustomRules: Boolean(emp.attendanceOverrides?.enabled),
        fieldPunchEnabled: isEmpFieldEnabled,
        fieldPunchApprovedToday: isEmpFieldEnabled,
        fieldPunchToday: fieldEmpSet.has(String(emp._id)),
        liveLocation: emp.fieldLiveLocation?.dateStr === todayStr && emp.fieldLiveLocation?.latitude !== null
          ? {
              latitude: emp.fieldLiveLocation.latitude,
              longitude: emp.fieldLiveLocation.longitude,
              updatedAt: emp.fieldLiveLocation.updatedAt,
              activeTracking: isEmpFieldEnabled && !fieldOutEmpSet.has(String(emp._id))
            }
          : null,
        latestFieldNote: latestField?.fieldProof?.visitNote || '',
        latestFieldAt: latestField?.punchedAt || null,
        latestFieldDirection: latestField?.resolvedDirection || '',
        dateStr: todayStr,
        status: s?.status || (isTodayWorkingDay ? 'Absent' : 'WeekOff'),
        firstInAt: s?.firstInAt || null,
        lastOutAt: s?.lastOutAt || null,
        totalWorkingMinutes: s?.totalWorkingMinutes || 0,
        breakMinutes: s?.breakMinutes || 0,
        lateByMinutes: s?.lateByMinutes || 0,
        isLate: Boolean(s?.isLate),
        missingPunch: Boolean(s?.missingPunch),
        missingPunchReason: s?.missingPunchReason || '',
        punchesCount: s?.punchesCount || 0
      };
    });

    const device = await BiometricDevice.findOne({ companyKey, deviceId: 'k45-main' }).lean();
    let unmappedCount = 0;
    if (admin) {
      const unmappedDistinct = await AttendancePunch.distinct('deviceUserId', {
        companyKey,
        employee: null
      });
      unmappedCount = unmappedDistinct.length;
    }

    res.status(200).json({
      success: true,
      dateStr: todayStr,
      timezone: settings.timezone,
      kpis: {
        totalEmployees: employees.length,
        presentEmployees: presentCount,
        absentEmployees: absentCount,
        lateArrivals: lateCount,
        missingPunches: missingPunchCount,
        unmappedBiometricIds: unmappedCount
      },
      device: device || {
        deviceId: 'k45-main',
        name: 'Main Office ZKTeco K45 Pro/ID',
        brand: 'ZKTeco',
        model: 'K45 Pro/ID',
        platform: 'ZLM60_TFT',
        status: 'unknown',
        lastSyncAt: null
      },
      settings,
      fieldVisitsToday,
      data: rows
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Attendance History with Date Range & Search (Role-Scoped)
 * @route   GET /api/attendance/history
 * @access  Private (attendance:view)
 */
exports.getAttendanceHistory = async (req, res) => {
  try {
    const companyKey = resolveCompanyKey(req.user);
    const settings = await getOrCreateSettings(companyKey);
    const todayStr = getLocalDateStr(new Date(), settings.timezone);

    const startDate = String(req.query.startDate || todayStr).trim();
    const endDate = String(req.query.endDate || todayStr).trim();
    const search = String(req.query.search || '').trim();
    const statusFilter = String(req.query.status || 'all').trim();
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));

    let allowedIds = await getScopedAttendanceEmployeeIds(req.user, companyKey);

    if (search) {
      const rx = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      const matchedUsers = await User.find(
        {
          _id: { $in: allowedIds },
          $or: [{ name: rx }, { email: rx }, { biometricId: rx }, { department: rx }]
        },
        '_id'
      ).lean();
      allowedIds = matchedUsers.map((u) => String(u._id));
    }

    const query = {
      companyKey,
      employee: { $in: allowedIds },
      dateStr: { $gte: startDate, $lte: endDate }
    };

    if (statusFilter && statusFilter !== 'all') {
      if (statusFilter === 'Late') {
        query.isLate = true;
      } else {
        query.status = statusFilter;
      }
    }

    const skip = (page - 1) * limit;
    const [records, total] = await Promise.all([
      AttendanceDailySummary.find(query)
        .populate('employee', '_id name email department designation biometricId')
        .sort({ dateStr: -1, firstInAt: 1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      AttendanceDailySummary.countDocuments(query)
    ]);

    const data = records.map((r) => ({
      _id: r._id,
      employeeId: String(r.employee?._id || r.employee),
      name: r.employee?.name || 'Employee',
      email: r.employee?.email || '',
      department: r.employee?.department || '',
      designation: r.employee?.designation || '',
      biometricId: r.biometricId || r.employee?.biometricId || '',
      dateStr: r.dateStr,
      status: r.status,
      firstInAt: r.firstInAt,
      lastOutAt: r.lastOutAt,
      totalWorkingMinutes: r.totalWorkingMinutes,
      breakMinutes: r.breakMinutes,
      lateByMinutes: r.lateByMinutes,
      isLate: r.isLate,
      missingPunch: r.missingPunch,
      missingPunchReason: r.missingPunchReason,
      punchesCount: r.punchesCount
    }));

    res.status(200).json({
      success: true,
      count: data.length,
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      data
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Get Raw Punches for an Employee on a Specific IST Date (Role-Scoped)
 * @route   GET /api/attendance/punches
 * @access  Private (attendance:view)
 */
exports.getEmployeeDayPunches = async (req, res) => {
  try {
    const companyKey = resolveCompanyKey(req.user);
    const { employeeId, dateStr } = req.query;
    if (!employeeId || !dateStr) {
      return res.status(400).json({ success: false, message: 'employeeId and dateStr are required.' });
    }

    const allowedIds = await getScopedAttendanceEmployeeIds(req.user, companyKey);
    if (!allowedIds.includes(String(employeeId))) {
      return res.status(403).json({ success: false, message: 'Access denied to this employee attendance record.' });
    }

    const punches = await AttendancePunch.find({
      companyKey,
      employee: employeeId,
      localDateStr: String(dateStr)
    }).sort({ punchedAt: 1 }).lean();

    res.status(200).json({ success: true, count: punches.length, data: punches });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Monthly Attendance Report (Role-Scoped)
 * @route   GET /api/attendance/monthly
 * @access  Private (attendance:view)
 */
exports.getMonthlyReport = async (req, res) => {
  try {
    const companyKey = resolveCompanyKey(req.user);
    const settings = await getOrCreateSettings(companyKey);
    const todayStr = getLocalDateStr(new Date(), settings.timezone);
    const [curYear, curMonth] = todayStr.split('-').map(Number);

    const year = parseInt(req.query.year, 10) || curYear;
    const month = parseInt(req.query.month, 10) || curMonth;
    const search = String(req.query.search || '').trim().toLowerCase();

    const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;
    const startDate = `${monthPrefix}-01`;
    const daysInMonth = new Date(year, month, 0).getDate();
    const endDate = `${monthPrefix}-${String(daysInMonth).padStart(2, '0')}`;

    const admin = isAdminUser(req.user);
    const allowedIds = await getScopedAttendanceEmployeeIds(req.user, companyKey);
    const userFilter = { _id: { $in: allowedIds }, isActive: true };
    const userProjection = admin
      ? '_id name email department designation biometricId monthlySalary attendanceOverrides'
      : '_id name email department designation biometricId attendanceOverrides.enabled';
    let employees = await User.find(userFilter, userProjection).sort({ name: 1 }).lean();

    if (search) {
      employees = employees.filter((e) =>
        String(e.name || '').toLowerCase().includes(search) ||
        String(e.biometricId || '').toLowerCase().includes(search) ||
        String(e.department || '').toLowerCase().includes(search)
      );
    }

    const empIds = employees.map((e) => e._id);
    const summaries = await AttendanceDailySummary.find({
      companyKey,
      employee: { $in: empIds },
      dateStr: { $gte: startDate, $lte: endDate }
    }).lean();

    const byEmpDate = new Map();
    for (const s of summaries) {
      byEmpDate.set(`${String(s.employee)}__${s.dateStr}`, s);
    }

    const defaultWorkingDays = Array.isArray(settings.workingDays) ? settings.workingDays : [1, 2, 3, 4, 5, 6];
    let workingDaysInMonth = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      const dStr = `${monthPrefix}-${String(d).padStart(2, '0')}`;
      const dow = new Date(`${dStr}T12:00:00+05:30`).getDay();
      if (defaultWorkingDays.includes(dow)) workingDaysInMonth++;
    }

    const data = employees.map((emp) => {
      const empSettings = resolveEmployeeAttendanceSettings(settings, emp);
      const empWorkingDaysSet = new Set(
        Array.isArray(empSettings.workingDays) ? empSettings.workingDays : defaultWorkingDays
      );
      let empWorkingDaysInMonth = 0;
      let elapsedWorkingDays = 0;
      let presentDays = 0;
      let absentDays = 0;
      let halfDays = 0;
      let paidLeaveDays = 0;
      let lateDays = 0;
      let onTimeDays = 0;
      let missingPunchDays = 0;
      let totalWorkingMinutes = 0;
      let totalBreakMinutes = 0;
      let overtimeDays = 0;
      let totalOvertimeMinutes = 0;
      const days = {};
      const dayTimeline = [];

      for (let d = 1; d <= daysInMonth; d++) {
        const dStr = `${monthPrefix}-${String(d).padStart(2, '0')}`;
        const isFuture = dStr > todayStr;
        const dow = new Date(`${dStr}T12:00:00+05:30`).getDay();
        const isWorkingDay = empWorkingDaysSet.has(dow);
        if (isWorkingDay) {
          empWorkingDaysInMonth++;
          if (!isFuture) elapsedWorkingDays++;
        }
        const sum = byEmpDate.get(`${String(emp._id)}__${dStr}`);

        let resolvedDayStatus = 'WeekOff';
        if (sum) {
          resolvedDayStatus = sum.status;
          if (sum.status === 'Present') presentDays++;
          else if (sum.status === 'Paid Leave' || sum.status === 'Paid Half-Day') paidLeaveDays++;
          else if (sum.status === 'Half-Day') halfDays++;
          else if (sum.status === 'Missing Punch') missingPunchDays++;
          else if (sum.status === 'Absent' && !isFuture && isWorkingDay) absentDays++;
          if (sum.isLate && (sum.status === 'Present' || sum.status === 'Missing Punch')) lateDays++;
          else if (sum.punchesCount > 0 && !sum.isLate) onTimeDays++;
          totalWorkingMinutes += sum.totalWorkingMinutes || 0;
          totalBreakMinutes += sum.breakMinutes || 0;

          const ot = computeDayOvertimeMinutes(sum.lastOutAt, dStr, empSettings);
          if (ot.overtimeMinutes > 0) {
            overtimeDays++;
            totalOvertimeMinutes += ot.overtimeMinutes;
          }

          days[d] = {
            status: sum.status,
            isLate: sum.isLate,
            lateByMinutes: sum.lateByMinutes || 0,
            workingMinutes: sum.totalWorkingMinutes,
            breakMinutes: sum.breakMinutes,
            firstInAt: sum.firstInAt,
            lastOutAt: sum.lastOutAt,
            overtimeMinutes: ot.overtimeMinutes,
            shiftEndTime: ot.shiftEndTime,
            manualOverride: Boolean(sum.manualOverride),
            overrideNote: sum.overrideNote || ''
          };
        } else if (!isFuture && isWorkingDay) {
          resolvedDayStatus = 'Absent';
          absentDays++;
          days[d] = { status: 'Absent', isLate: false, lateByMinutes: 0, workingMinutes: 0, breakMinutes: 0, overtimeMinutes: 0, manualOverride: false };
        } else {
          resolvedDayStatus = isFuture ? 'Upcoming' : 'WeekOff';
          days[d] = { status: resolvedDayStatus, isLate: false, lateByMinutes: 0, workingMinutes: 0, breakMinutes: 0, overtimeMinutes: 0, manualOverride: false };
        }

        dayTimeline.push({
          day: d,
          dateStr: dStr,
          isWorkingDay,
          isFuture,
          status: resolvedDayStatus,
          isLate: Boolean(sum?.isLate)
        });
      }

      const attendedDays = presentDays + halfDays + missingPunchDays;
      const regularityPct = elapsedWorkingDays > 0
        ? Math.min(100, Math.round(((presentDays + paidLeaveDays + halfDays * 0.5) / elapsedWorkingDays) * 100))
        : 0;
      const punctualityPct = attendedDays > 0
        ? Math.round((onTimeDays / attendedDays) * 100)
        : 0;
      const avgDailyMinutes = attendedDays > 0
        ? Math.round(totalWorkingMinutes / attendedDays)
        : 0;

      const row = {
        employeeId: String(emp._id),
        name: emp.name,
        email: emp.email,
        department: emp.department || 'Sales',
        biometricId: emp.biometricId || '',
        hasCustomRules: Boolean(emp.attendanceOverrides?.enabled),
        presentDays,
        paidLeaveDays,
        halfDays,
        absentDays,
        lateDays,
        onTimeDays,
        missingPunchDays,
        totalWorkingMinutes,
        totalBreakMinutes,
        workingDaysInMonth: empWorkingDaysInMonth,
        performance: {
          elapsedWorkingDays,
          attendedDays,
          regularityPct,
          punctualityPct,
          avgDailyMinutes,
          overtimeDays,
          totalOvertimeMinutes,
          shiftStartTime: empSettings.shiftStartTime || '09:30',
          shiftEndTime: empSettings.shiftEndTime || '18:30',
          saturdayShortShiftEnabled: empSettings.saturdayShortShiftEnabled !== false,
          saturdayShiftStartTime: empSettings.saturdayShiftStartTime || '10:00',
          saturdayShiftEndTime: empSettings.saturdayShiftEndTime || '16:00'
        },
        days
      };

      if (admin) {
        row.payroll = computeMonthlyPayrollSummary({
          monthlySalary: emp.monthlySalary || 0,
          daysInMonth,
          workingDaysInMonth: empWorkingDaysInMonth,
          dayTimeline,
          settings: empSettings
        });
        row.appliedRules = {
          hasCustomRules: Boolean(emp.attendanceOverrides?.enabled),
          shiftStartTime: empSettings.shiftStartTime || '09:30',
          shiftEndTime: empSettings.shiftEndTime || '18:30',
          saturdayShortShiftEnabled: empSettings.saturdayShortShiftEnabled !== false,
          saturdayShiftStartTime: empSettings.saturdayShiftStartTime || '10:00',
          saturdayShiftEndTime: empSettings.saturdayShiftEndTime || '16:00',
          workingDays: Array.from(empWorkingDaysSet),
          salaryBasis: 'working_days',
          halfDayDeductionPct: empSettings.halfDayDeductionPct ?? 50,
          fullDayDeductionPct: empSettings.fullDayDeductionPct ?? 100,
          sundaySandwichEnabled: empSettings.sundaySandwichEnabled !== false
        };
      }

      return row;
    });

    const responsePayload = {
      success: true,
      year,
      month,
      daysInMonth,
      workingDaysInMonth,
      timezone: settings.timezone,
      data
    };
    if (admin) {
      responsePayload.payrollEnabled = true;
      responsePayload.payrollRules = {
        salaryBasis: 'working_days',
        halfDayDeductionPct: settings.halfDayDeductionPct ?? 50,
        fullDayDeductionPct: settings.fullDayDeductionPct ?? 100,
        consecutiveLeaveThresholdDays: settings.consecutiveLeaveThresholdDays ?? 3,
        consecutiveLeaveDeductionPct: settings.consecutiveLeaveDeductionPct ?? 200,
        consecutiveLeaveApplyMode: settings.consecutiveLeaveApplyMode || 'all_streak_days',
        sundaySandwichEnabled: settings.sundaySandwichEnabled !== false
      };
    }

    res.status(200).json(responsePayload);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Export Attendance Data (Role-Scoped)
 * @route   GET /api/attendance/export
 * @access  Private (attendance:view)
 */
exports.exportAttendance = async (req, res) => {
  try {
    const companyKey = resolveCompanyKey(req.user);
    const settings = await getOrCreateSettings(companyKey);
    const todayStr = getLocalDateStr(new Date(), settings.timezone);
    const startDate = String(req.query.startDate || todayStr).trim();
    const endDate = String(req.query.endDate || todayStr).trim();

    const allowedIds = await getScopedAttendanceEmployeeIds(req.user, companyKey);
    const records = await AttendanceDailySummary.find({
      companyKey,
      employee: { $in: allowedIds },
      dateStr: { $gte: startDate, $lte: endDate }
    })
      .populate('employee', 'name email department designation biometricId')
      .sort({ dateStr: -1 })
      .lean();

    const timeFmt = new Intl.DateTimeFormat('en-IN', {
      timeZone: settings.timezone || 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    });

    const rows = records.map((r) => ({
      Date: r.dateStr,
      EmployeeName: r.employee?.name || 'Employee',
      Department: r.employee?.department || '',
      BiometricID: r.biometricId || r.employee?.biometricId || '',
      Status: r.status,
      PunchIn: r.firstInAt ? timeFmt.format(new Date(r.firstInAt)) : '—',
      PunchOut: r.lastOutAt ? timeFmt.format(new Date(r.lastOutAt)) : '—',
      WorkingHours: `${Math.floor((r.totalWorkingMinutes || 0) / 60)}h ${(r.totalWorkingMinutes || 0) % 60}m`,
      WorkingMinutes: r.totalWorkingMinutes || 0,
      LateArrival: r.isLate ? `Yes (${r.lateByMinutes}m)` : 'No',
      MissingPunch: r.missingPunch ? (r.missingPunchReason || 'Yes') : 'No'
    }));

    res.status(200).json({
      success: true,
      count: rows.length,
      startDate,
      endDate,
      data: rows
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    List Unassigned Biometric IDs found in synced punches
 * @route   GET /api/attendance/unmapped
 * @access  Private (attendance:edit or Admin)
 */
exports.getUnmappedBiometricIds = async (req, res) => {
  try {
    const companyKey = resolveCompanyKey(req.user);
    if (!isAdminUser(req.user)) {
      return res.status(403).json({ success: false, message: 'Only Admin can view or manage biometric ID mappings.' });
    }

    const unmapped = await AttendancePunch.aggregate([
      { $match: { companyKey, employee: null } },
      {
        $group: {
          _id: { deviceId: '$deviceId', deviceUserId: '$deviceUserId' },
          punchCount: { $sum: 1 },
          firstPunchAt: { $min: '$punchedAt' },
          lastPunchAt: { $max: '$punchedAt' },
          punchCodes: { $addToSet: '$rawPunchCode' }
        }
      },
      { $sort: { lastPunchAt: -1 } }
    ]);

    const data = unmapped.map((u) => ({
      deviceId: u._id.deviceId,
      biometricId: u._id.deviceUserId,
      punchCount: u.punchCount,
      firstPunchAt: u.firstPunchAt,
      lastPunchAt: u.lastPunchAt,
      punchCodes: u.punchCodes
    }));

    res.status(200).json({ success: true, count: data.length, data });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Map a Biometric Machine ID to a CRM Employee & Backfill Unmapped Punches
 * @route   POST /api/attendance/map-employee
 * @access  Private (attendance:edit or Admin)
 */
exports.mapEmployeeBiometricId = async (req, res) => {
  try {
    const companyKey = resolveCompanyKey(req.user);
    if (!isAdminUser(req.user)) {
      return res.status(403).json({ success: false, message: 'Only Admin can map employee biometric IDs.' });
    }

    const { employeeId, biometricId, deviceId = 'k45-main' } = req.body;
    if (!employeeId || !mongoose.Types.ObjectId.isValid(employeeId)) {
      return res.status(400).json({ success: false, message: 'Valid employeeId is required.' });
    }

    const cleanBioId = biometricId !== undefined && biometricId !== null ? String(biometricId).trim() : '';

    if (cleanBioId) {
      const duplicate = await User.findOne({
        _id: { $ne: employeeId },
        companyKey,
        biometricDeviceId: deviceId,
        biometricId: cleanBioId
      }).lean();

      if (duplicate) {
        return res.status(409).json({
          success: false,
          message: `Biometric ID '${cleanBioId}' is already mapped to employee '${duplicate.name}'.`
        });
      }
    }

    const updatedUser = await User.findByIdAndUpdate(
      employeeId,
      {
        $set: {
          companyKey,
          biometricId: cleanBioId || null,
          biometricDeviceId: deviceId
        }
      },
      { new: true }
    ).select('-password').lean();

    if (!updatedUser) {
      return res.status(404).json({ success: false, message: 'Employee not found.' });
    }

    invalidateUserAuthCache(employeeId);

    // Backfill existing unmapped punches matching this biometricId and recompute affected daily summaries
    let summariesRecalculated = 0;
    if (cleanBioId) {
      await AttendancePunch.updateMany(
        { companyKey, deviceId, deviceUserId: cleanBioId },
        { $set: { employee: employeeId } }
      );

      const affectedDates = await AttendancePunch.distinct('localDateStr', {
        companyKey,
        employee: employeeId
      });

      const pairs = affectedDates.map((dateStr) => ({
        employeeId: String(employeeId),
        dateStr,
        biometricId: cleanBioId
      }));
      summariesRecalculated = await recalculateDailySummaries({ companyKey, employeeDatePairs: pairs });
    }

    res.status(200).json({
      success: true,
      message: cleanBioId
        ? `Mapped Biometric ID '${cleanBioId}' to ${updatedUser.name}.`
        : `Cleared Biometric ID mapping for ${updatedUser.name}.`,
      summariesRecalculated,
      data: updatedUser
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ success: false, message: 'Duplicate Biometric ID mapping detected.' });
    }
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Get / Update Configurable Shift & Punch Settings
 * @route   GET/PUT /api/attendance/settings
 */
exports.getAttendanceSettings = async (req, res) => {
  try {
    const companyKey = resolveCompanyKey(req.user);
    const settings = await getOrCreateSettings(companyKey);
    if (!isAdminUser(req.user)) {
      const sanitized = { ...settings };
      delete sanitized.salaryBasis;
      delete sanitized.halfDayDeductionPct;
      delete sanitized.fullDayDeductionPct;
      delete sanitized.lateFreeCountPerMonth;
      delete sanitized.latePenaltyDeductionPct;
      delete sanitized.paidLeavesPerMonth;
      delete sanitized.freeHalfDaysPerMonth;
      delete sanitized.consecutiveLeaveThresholdDays;
      delete sanitized.consecutiveLeaveDeductionPct;
      delete sanitized.consecutiveLeaveApplyMode;
      delete sanitized.sundaySandwichEnabled;
      return res.status(200).json({ success: true, data: sanitized });
    }
    res.status(200).json({ success: true, data: settings });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.updateAttendanceSettings = async (req, res) => {
  try {
    const companyKey = resolveCompanyKey(req.user);
    if (!isAdminUser(req.user)) {
      return res.status(403).json({ success: false, message: 'Only Admin can modify attendance settings.' });
    }

    const allowedFields = [
      'shiftStartTime',
      'shiftEndTime',
      'saturdayShortShiftEnabled',
      'saturdayShiftStartTime',
      'saturdayShiftEndTime',
      'saturdayHalfDayThresholdMinutes',
      'lateGraceMinutes',
      'halfDayThresholdMinutes',
      'debounceSeconds',
      'workingDays',
      'breakMode',
      'punchCodeStrategy',
      'punchCodeMap',
      'syncIntervalSeconds',
      'salaryBasis',
      'halfDayDeductionPct',
      'fullDayDeductionPct',
      'lateFreeCountPerMonth',
      'latePenaltyDeductionPct',
      'paidLeavesPerMonth',
      'freeHalfDaysPerMonth',
      'consecutiveLeaveThresholdDays',
      'consecutiveLeaveDeductionPct',
      'consecutiveLeaveApplyMode',
      'sundaySandwichEnabled'
    ];
    const updatePayload = {};
    for (const k of allowedFields) {
      if (req.body[k] !== undefined) updatePayload[k] = req.body[k];
    }

    const updated = await AttendanceSettings.findOneAndUpdate(
      { companyKey },
      { $set: updatePayload },
      { new: true, upsert: true, runValidators: true }
    ).lean();

    // Optionally recompute current month summaries when shift or rules change
    if (req.body.recalculateRecent !== false) {
      const todayStr = getLocalDateStr(new Date(), updated.timezone || 'Asia/Kolkata');
      const monthStart = `${todayStr.slice(0, 7)}-01`;
      const recentSummaries = await AttendanceDailySummary.find(
        { companyKey, dateStr: { $gte: monthStart, $lte: todayStr } },
        'employee dateStr biometricId'
      ).lean();

      await recalculateDailySummaries({
        companyKey,
        employeeDatePairs: recentSummaries.map((s) => ({
          employeeId: String(s.employee),
          dateStr: s.dateStr,
          biometricId: s.biometricId
        }))
      });
    }

    res.status(200).json({ success: true, data: updated });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Get / Update Per-Employee Individual Shift & Payroll Rules (Admin Only)
 * @route   GET/PUT /api/attendance/employee-rules/:employeeId
 * @access  Private (Admin Only)
 */
exports.getEmployeeRuleConfig = async (req, res) => {
  try {
    if (!isAdminUser(req.user)) {
      return res.status(403).json({ success: false, message: 'Only Admin can view individual payroll & shift rules.' });
    }
    const { employeeId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(employeeId)) {
      return res.status(400).json({ success: false, message: 'Invalid employeeId.' });
    }

    const companyKey = resolveCompanyKey(req.user);
    const [companyDefaults, emp] = await Promise.all([
      getOrCreateSettings(companyKey),
      User.findById(employeeId, '_id name email department biometricId monthlySalary attendanceOverrides').lean()
    ]);

    if (!emp) {
      return res.status(404).json({ success: false, message: 'Employee not found.' });
    }

    res.status(200).json({
      success: true,
      employee: emp,
      companyDefaults,
      resolved: resolveEmployeeAttendanceSettings(companyDefaults, emp)
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.updateEmployeeRuleConfig = async (req, res) => {
  try {
    if (!isAdminUser(req.user)) {
      return res.status(403).json({ success: false, message: 'Only Admin can modify individual payroll & shift rules.' });
    }
    const { employeeId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(employeeId)) {
      return res.status(400).json({ success: false, message: 'Invalid employeeId.' });
    }

    const companyKey = resolveCompanyKey(req.user);
    const emp = await User.findById(employeeId);
    if (!emp) {
      return res.status(404).json({ success: false, message: 'Employee not found.' });
    }

    if (req.body.monthlySalary !== undefined) {
      const parsedSal = Number(req.body.monthlySalary);
      emp.monthlySalary = Number.isFinite(parsedSal) && parsedSal >= 0 ? parsedSal : 0;
    }

    if (req.body.resetToDefault) {
      emp.attendanceOverrides = {
        enabled: false,
        shiftStartTime: null,
        shiftEndTime: null,
        saturdayShortShiftEnabled: null,
        saturdayShiftStartTime: null,
        saturdayShiftEndTime: null,
        saturdayHalfDayThresholdMinutes: null,
        lateGraceMinutes: null,
        halfDayThresholdMinutes: null,
        workingDays: null,
        salaryBasis: null,
        halfDayDeductionPct: null,
        fullDayDeductionPct: null,
        lateFreeCountPerMonth: null,
        latePenaltyDeductionPct: null,
        paidLeavesPerMonth: null,
        freeHalfDaysPerMonth: null,
        sundaySandwichEnabled: null
      };
    } else {
      const allowedOverrideKeys = [
        'shiftStartTime',
        'shiftEndTime',
        'saturdayShortShiftEnabled',
        'saturdayShiftStartTime',
        'saturdayShiftEndTime',
        'saturdayHalfDayThresholdMinutes',
        'lateGraceMinutes',
        'halfDayThresholdMinutes',
        'workingDays',
        'salaryBasis',
        'halfDayDeductionPct',
        'fullDayDeductionPct',
        'lateFreeCountPerMonth',
        'latePenaltyDeductionPct',
        'paidLeavesPerMonth',
        'freeHalfDaysPerMonth',
        'sundaySandwichEnabled'
      ];
      const nextOverrides = { ...(emp.attendanceOverrides?.toObject ? emp.attendanceOverrides.toObject() : emp.attendanceOverrides || {}), enabled: true };
      for (const k of allowedOverrideKeys) {
        if (req.body[k] !== undefined) {
          nextOverrides[k] = req.body[k];
        }
      }
      emp.attendanceOverrides = nextOverrides;
    }

    await emp.save();

    // Immediately recompute this employee's recent summaries in the current month
    const companyDefaults = await getOrCreateSettings(companyKey);
    const todayStr = getLocalDateStr(new Date(), companyDefaults.timezone || 'Asia/Kolkata');
    const monthStart = `${todayStr.slice(0, 7)}-01`;
    const punchDates = await AttendancePunch.distinct('localDateStr', {
      companyKey,
      employee: emp._id,
      localDateStr: { $gte: monthStart, $lte: todayStr }
    });
    if (punchDates.length > 0) {
      await recalculateDailySummaries({
        companyKey,
        employeeDatePairs: punchDates.map((dateStr) => ({
          employeeId: String(emp._id),
          dateStr,
          biometricId: emp.biometricId || ''
        }))
      });
    }

    const updatedLean = emp.toObject();
    res.status(200).json({
      success: true,
      message: req.body.resetToDefault
        ? `${emp.name} reset to Company Default rules.`
        : `Individual rules & salary saved for ${emp.name} and recent attendance recalculated.`,
      employee: {
        _id: updatedLean._id,
        name: updatedLean.name,
        biometricId: updatedLean.biometricId,
        monthlySalary: updatedLean.monthlySalary,
        attendanceOverrides: updatedLean.attendanceOverrides
      },
      resolved: resolveEmployeeAttendanceSettings(companyDefaults, updatedLean)
    });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Admin Manual Day Override (Mark Paid Leave / Half-Day / Present / Absent / Reset to Biometric)
 * @route   PUT /api/attendance/day-override
 * @access  Private (Admin Only)
 */
exports.setEmployeeDayOverride = async (req, res) => {
  try {
    if (!isAdminUser(req.user)) {
      return res.status(403).json({ success: false, message: 'Only Admin can mark Paid Leave or Half-Day overrides.' });
    }
    const { employeeId, dateStr, status, note = '' } = req.body || {};
    if (!mongoose.Types.ObjectId.isValid(employeeId)) {
      return res.status(400).json({ success: false, message: 'Invalid employeeId.' });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ''))) {
      return res.status(400).json({ success: false, message: 'Valid dateStr (YYYY-MM-DD) is required.' });
    }

    const companyKey = resolveCompanyKey(req.user);
    const emp = await User.findById(employeeId, '_id name biometricId').lean();
    if (!emp) {
      return res.status(404).json({ success: false, message: 'Employee not found.' });
    }

    if (status === 'RESET') {
      await AttendanceDailySummary.updateOne(
        { companyKey, employee: emp._id, dateStr },
        { $set: { manualOverride: false, overrideNote: '' } }
      );
      await recalculateDailySummaries({
        companyKey,
        employeeDatePairs: [{ employeeId: String(emp._id), dateStr, biometricId: emp.biometricId || '' }]
      });
      return res.status(200).json({
        success: true,
        message: `Reset ${emp.name} (${dateStr}) back to biometric punch calculation.`
      });
    }

    const allowedStatuses = ['Paid Leave', 'Paid Half-Day', 'Half-Day', 'Present', 'Absent'];
    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid override status.' });
    }

    const existing = await AttendanceDailySummary.findOne({ companyKey, employee: emp._id, dateStr }).lean();
    const updated = await AttendanceDailySummary.findOneAndUpdate(
      { companyKey, employee: emp._id, dateStr },
      {
        $set: {
          biometricId: emp.biometricId || existing?.biometricId || '',
          status,
          manualOverride: true,
          overrideNote: String(note || '').trim(),
          overriddenBy: req.user._id,
          overriddenAt: new Date(),
          isLate: status === 'Paid Leave' || status === 'Paid Half-Day' || status === 'Absent' ? false : Boolean(existing?.isLate),
          missingPunch: status === 'Paid Leave' || status === 'Paid Half-Day' || status === 'Present' || status === 'Half-Day' ? false : Boolean(existing?.missingPunch),
          missingPunchReason: status === 'Paid Leave' || status === 'Paid Half-Day' || status === 'Present' || status === 'Half-Day' ? '' : (existing?.missingPunchReason || ''),
          lastCalculatedAt: new Date()
        }
      },
      { upsert: true, new: true }
    ).lean();

    res.status(200).json({
      success: true,
      message: `Marked ${emp.name} (${dateStr}) as '${status}'.`,
      data: updated
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Get Device Status & Recent Sync Logs
 * @route   GET /api/attendance/device/status
 * @access  Private (attendance:view)
 */
exports.getDeviceStatus = async (req, res) => {
  try {
    const companyKey = resolveCompanyKey(req.user);
    const device = await BiometricDevice.findOne({ companyKey, deviceId: 'k45-main' }).lean();
    const recentLogs = await AttendanceSyncLog.find({ companyKey, deviceId: 'k45-main' })
      .sort({ createdAt: -1 })
      .limit(15)
      .lean();

    res.status(200).json({
      success: true,
      device: device || {
        deviceId: 'k45-main',
        name: 'Main Office ZKTeco K45 Pro/ID',
        brand: 'ZKTeco',
        model: 'K45 Pro/ID',
        platform: 'ZLM60_TFT',
        status: 'unknown'
      },
      directLanEnabled: process.env.BIOMETRIC_DIRECT_POLL_ENABLED === 'true',
      recentLogs
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Test Device Connection (Direct LAN or Connector Heartbeat Check)
 * @route   POST /api/attendance/device/test
 * @access  Private (attendance:edit or Admin)
 */
exports.testDeviceConnection = async (req, res) => {
  try {
    const companyKey = resolveCompanyKey(req.user);
    if (!isAdminUser(req.user)) {
      return res.status(403).json({ success: false, message: 'Only Admin can test device connections.' });
    }

    if (process.env.BIOMETRIC_DIRECT_POLL_ENABLED === 'true' && process.env.K45_IP) {
      const { readAttendance } = await loadK45Reader();
      const rows = await readAttendance({
        ip: process.env.K45_IP,
        port: Number(process.env.K45_PORT || 4370),
        commKey: Number(process.env.K45_COMM_KEY || 0)
      });

      const codeCounts = {};
      for (const r of rows) {
        const k = String(r.punchCode);
        codeCounts[k] = (codeCounts[k] || 0) + 1;
      }

      await BiometricDevice.findOneAndUpdate(
        { companyKey, deviceId: 'k45-main' },
        {
          $set: {
            ip: process.env.K45_IP,
            port: Number(process.env.K45_PORT || 4370),
            connectionMode: 'direct_lan',
            status: 'online',
            lastHeartbeatAt: new Date(),
            lastDeviceLogCount: rows.length,
            lastError: ''
          }
        },
        { upsert: true }
      );

      return res.status(200).json({
        success: true,
        mode: 'direct_lan',
        message: `Connected to K45 (${process.env.K45_IP}). Machine currently holds ${rows.length} attendance logs.`,
        logCount: rows.length,
        punchCodeDistribution: codeCounts
      });
    }

    // Cloud Connector Mode: check connector heartbeat freshness & K45 LAN reachability
    const dev = await BiometricDevice.findOne({ companyKey, deviceId: 'k45-main' }).lean();
    const hbAgeMs = dev?.lastHeartbeatAt ? (Date.now() - new Date(dev.lastHeartbeatAt).getTime()) : Infinity;
    const isFresh = hbAgeMs < 4 * 60 * 1000;
    const isHardwareOnline = isFresh && dev?.status !== 'offline' && dev?.status !== 'error';
    const lastSeenLabel = dev?.lastHeartbeatAt
      ? (hbAgeMs < 60000
          ? `${Math.max(1, Math.round(hbAgeMs / 1000))}s ago`
          : `${Math.round(hbAgeMs / 60000)}m ago`)
      : 'never';

    const statusMessage = isHardwareOnline
      ? `Office biometric connector & K45 device are online (last heartbeat ${lastSeenLabel}).`
      : isFresh
        ? `Office PC connector is running (heartbeat ${lastSeenLabel}), but cannot reach the K45 machine (${process.env.K45_IP || '192.168.1.70'}:4370). Check that the PC is on the office LAN/Wi-Fi and the K45 machine is powered on.`
        : `Office biometric connector is currently offline (last seen ${lastSeenLabel}). Ensure the Office PC is powered on and connected to the internet.`;

    return res.status(200).json({
      success: isHardwareOnline,
      mode: 'connector',
      status: dev?.status || 'unknown',
      lastHeartbeatAt: dev?.lastHeartbeatAt || null,
      lastSyncAt: dev?.lastSyncAt || null,
      message: statusMessage
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Manual Sync Now (Direct LAN execution OR Queue Request for Office Connector)
 * @route   POST /api/attendance/sync-now
 * @access  Private (attendance:add or attendance:edit)
 */
exports.triggerSyncNow = async (req, res) => {
  try {
    const companyKey = resolveCompanyKey(req.user);

    if (process.env.BIOMETRIC_DIRECT_POLL_ENABLED === 'true' && process.env.K45_IP) {
      const result = await pullFromDirectLanDevice({
        companyKey,
        deviceId: 'k45-main',
        triggerType: 'manual'
      });
      return res.status(200).json({
        success: true,
        mode: 'direct_lan',
        message: `Manual sync completed: ${result.newPunchesInserted} new punches added (${result.duplicatesSkipped} duplicates skipped).`,
        data: result
      });
    }

    // Cloud mode: set syncRequestedAt flag picked up by the office connector heartbeat
    await BiometricDevice.findOneAndUpdate(
      { companyKey, deviceId: 'k45-main' },
      { $set: { syncRequestedAt: new Date(), connectionMode: 'connector' } },
      { upsert: true }
    );

    res.status(200).json({
      success: true,
      mode: 'connector',
      message: 'Sync request queued for the Office LAN Connector. New punches will appear within ~15 seconds.'
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Controlled Historical Import (Confirmation-Gated)
 * @route   POST /api/attendance/historical-import
 * @access  Private (Super Admin only)
 */
exports.triggerHistoricalImport = async (req, res) => {
  try {
    const companyKey = resolveCompanyKey(req.user);
    const { confirmHistoricalImport, fromDate, toDate } = req.body;

    if (confirmHistoricalImport !== true) {
      return res.status(400).json({
        success: false,
        message: 'Explicit confirmation (confirmHistoricalImport: true) is required for historical backfill.'
      });
    }

    if (process.env.BIOMETRIC_DIRECT_POLL_ENABLED === 'true' && process.env.K45_IP) {
      const result = await pullFromDirectLanDevice({
        companyKey,
        deviceId: 'k45-main',
        triggerType: 'historical_import',
        includeHistorical: true,
        fromDate: fromDate || null,
        toDate: toDate || null
      });
      return res.status(200).json({
        success: true,
        mode: 'direct_lan',
        message: `Historical import completed: ${result.newPunchesInserted} inserted, ${result.duplicatesSkipped} duplicates skipped.`,
        data: result
      });
    }

    return res.status(400).json({
      success: false,
      message: 'In cloud mode, run `node src/connector.mjs --historical --confirm` from the office LAN PC to upload historical batches safely.'
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/* ======================================================================
   OFFICE LAN CONNECTOR ENDPOINTS (HMAC-SHA256 Authenticated)
   ====================================================================== */

exports.connectorCheckpoint = async (req, res) => {
  try {
    const companyKey = String(req.query.companyKey || 'default').trim();
    const deviceId = String(req.query.deviceId || 'k45-main').trim();

    const [device, settings] = await Promise.all([
      BiometricDevice.findOne({ companyKey, deviceId }).lean(),
      getOrCreateSettings(companyKey)
    ]);

    res.status(200).json({
      success: true,
      companyKey,
      deviceId,
      lastSuccessfulPunchAt: device?.lastSuccessfulPunchAt || null,
      lastSyncAt: device?.lastSyncAt || null,
      syncRequestedAt: device?.syncRequestedAt || null,
      syncIntervalSeconds: settings.syncIntervalSeconds || 60,
      timezone: settings.timezone || 'Asia/Kolkata'
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.connectorHeartbeat = async (req, res) => {
  try {
    const {
      companyKey = 'default',
      deviceId = 'k45-main',
      status = 'online',
      lastDeviceLogCount,
      lastError = '',
      ip = '',
      port = 4370,
      connectorVersion = ''
    } = req.body || {};

    const dev = await BiometricDevice.findOneAndUpdate(
      { companyKey, deviceId },
      {
        $set: {
          connectionMode: 'connector',
          status,
          lastHeartbeatAt: new Date(),
          ...(lastDeviceLogCount !== undefined ? { lastDeviceLogCount: Number(lastDeviceLogCount) } : {}),
          ...(ip ? { ip } : {}),
          ...(port ? { port: Number(port) } : {}),
          ...(connectorVersion ? { connectorVersion } : {}),
          lastError: String(lastError || '')
        }
      },
      { new: true, upsert: true }
    ).lean();

    res.status(200).json({
      success: true,
      syncRequestedAt: dev.syncRequestedAt || null,
      lastSuccessfulPunchAt: dev.lastSuccessfulPunchAt || null
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

exports.connectorIngest = async (req, res) => {
  try {
    const {
      companyKey = 'default',
      deviceId = 'k45-main',
      punches = [],
      triggerType = 'auto',
      source = 'auto',
      deviceInfo = {}
    } = req.body || {};

    const result = await ingestPunchesBatch({
      companyKey,
      deviceId,
      punches,
      triggerType,
      source,
      deviceInfo: { ...deviceInfo, connectionMode: 'connector' }
    });

    res.status(200).json({
      success: true,
      data: result
    });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
};

/* ======================================================================
   FIELD / REMOTE SALES ATTENDANCE (Today-Only Admin Access + Anti-Cheat)
   ====================================================================== */

const resolveRequestClientIp = (req) => {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.ip || req.connection?.remoteAddress || '';
};

/**
 * @desc    Get Current Employee's Today-Only Field Attendance Status & Today's Field Punches
 * @route   GET /api/attendance/field-punch/status
 * @access  Private (attendance:view)
 */
exports.getFieldPunchStatus = async (req, res) => {
  try {
    const companyKey = resolveCompanyKey(req.user);
    const settings = await getOrCreateSettings(companyKey);
    const todayStr = getLocalDateStr(new Date(), settings.timezone);

    const [userDoc, todayPunches, myTodaySummary, myRecentHistory] = await Promise.all([
      User.findById(
        req.user._id,
        '_id name biometricId fieldPunchEnabled fieldPunchApprovedDate fieldPunchApprovedNote fieldPunchApprovedAt fieldPunchApprovedBy'
      ).populate('fieldPunchApprovedBy', 'name').lean(),
      AttendancePunch.find({
        companyKey,
        employee: req.user._id,
        localDateStr: todayStr,
        'fieldProof.rejected': { $ne: true }
      }).sort({ punchedAt: 1 }).lean(),
      AttendanceDailySummary.findOne({
        companyKey,
        employee: req.user._id,
        dateStr: todayStr
      }).lean(),
      AttendanceDailySummary.find({
        companyKey,
        employee: req.user._id
      }).sort({ dateStr: -1 }).limit(10).lean()
    ]);

    const approvedForToday = Boolean(
      userDoc &&
      (userDoc.fieldPunchEnabled === true ||
        (userDoc.fieldPunchEnabled !== false && String(userDoc.fieldPunchApprovedDate || '') === todayStr))
    );
    const fieldPunches = todayPunches.filter((p) => p.source === 'field_remote');
    const hasFieldIn = fieldPunches.some((p) => p.resolvedDirection === 'IN');
    const hasFieldOut = fieldPunches.some((p) => p.resolvedDirection === 'OUT');
    const visitLogsCount = fieldPunches.filter((p) => p.resolvedDirection === 'VISIT_LOG').length;
    const hasAnyInToday = todayPunches.length > 0;

    let nextAction = null;
    if (approvedForToday) {
      if (!hasFieldIn && !hasAnyInToday) nextAction = 'IN';
      else if (!hasFieldOut) nextAction = 'OUT';
    }
    const canLogVisitUpdate = Boolean(approvedForToday && (hasFieldIn || hasAnyInToday) && !hasFieldOut);

    res.status(200).json({
      success: true,
      data: {
        todayStr,
        fieldPunchEnabled: approvedForToday,
        approvedForToday,
        approvedDate: userDoc?.fieldPunchApprovedDate || null,
        approvedNote: approvedForToday ? (userDoc?.fieldPunchApprovedNote || '') : '',
        approvedByName: approvedForToday ? (userDoc?.fieldPunchApprovedBy?.name || 'Admin') : '',
        hasFieldIn,
        hasFieldOut,
        visitLogsCount,
        canLogVisitUpdate,
        hasAnyInToday,
        nextAction,
        myTodaySummary: myTodaySummary
          ? {
              status: myTodaySummary.status,
              firstInAt: myTodaySummary.firstInAt,
              lastOutAt: myTodaySummary.lastOutAt,
              totalWorkingMinutes: myTodaySummary.totalWorkingMinutes || 0,
              lateByMinutes: myTodaySummary.lateByMinutes || 0,
              isLate: Boolean(myTodaySummary.isLate),
              punchesCount: myTodaySummary.punchesCount || 0
            }
          : {
              status: 'Absent',
              firstInAt: null,
              lastOutAt: null,
              totalWorkingMinutes: 0,
              lateByMinutes: 0,
              isLate: false,
              punchesCount: 0
            },
        myTodayPunches: todayPunches.map((p) => ({
          _id: p._id,
          punchedAt: p.punchedAt,
          source: p.source,
          resolvedDirection: p.resolvedDirection,
          latitude: p.fieldProof?.latitude ?? null,
          longitude: p.fieldProof?.longitude ?? null,
          accuracyMeters: p.fieldProof?.accuracyMeters ?? null,
          visitNote: p.fieldProof?.visitNote || '',
          selfieDataUrl: p.fieldProof?.selfieDataUrl || ''
        })),
        myRecentHistory: myRecentHistory.map((h) => ({
          dateStr: h.dateStr,
          status: h.status,
          firstInAt: h.firstInAt,
          lastOutAt: h.lastOutAt,
          totalWorkingMinutes: h.totalWorkingMinutes || 0,
          isLate: Boolean(h.isLate),
          lateByMinutes: h.lateByMinutes || 0,
          punchesCount: h.punchesCount || 0
        })),
        fieldPunches: fieldPunches.map((p) => ({
          _id: p._id,
          punchedAt: p.punchedAt,
          resolvedDirection: p.resolvedDirection,
          latitude: p.fieldProof?.latitude ?? null,
          longitude: p.fieldProof?.longitude ?? null,
          accuracyMeters: p.fieldProof?.accuracyMeters ?? null,
          visitNote: p.fieldProof?.visitNote || '',
          selfieDataUrl: p.fieldProof?.selfieDataUrl || ''
        }))
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Submit Verified Field Check-In or Check-Out (Requires Today-Only Admin Grant + Live Selfie + GPS + Note)
 * @route   POST /api/attendance/field-punch
 * @access  Private (attendance:view + Admin Today-Only Approval)
 */
exports.submitFieldPunch = async (req, res) => {
  try {
    const companyKey = resolveCompanyKey(req.user);
    const settings = await getOrCreateSettings(companyKey);
    const now = new Date();
    const todayStr = getLocalDateStr(now, settings.timezone);

    const [userDoc, todayValidPunches] = await Promise.all([
      User.findById(
        req.user._id,
        '_id name biometricId fieldPunchEnabled fieldPunchApprovedDate fieldPunchApprovedBy fieldPunchApprovedNote'
      ).lean(),
      AttendancePunch.find({
        companyKey,
        employee: req.user._id,
        localDateStr: todayStr,
        'fieldProof.rejected': { $ne: true }
      }).sort({ punchedAt: 1 }).lean()
    ]);

    const validation = validateFieldPunchRequest({
      user: userDoc,
      todayStr,
      payload: req.body || {},
      todayValidPunches
    });

    if (!validation.ok) {
      return res.status(validation.status || 400).json({
        success: false,
        message: validation.message
      });
    }

    const clientIp = resolveRequestClientIp(req);
    const userAgent = String(req.headers['user-agent'] || '').slice(0, 260);

    const visitLogIndex = todayValidPunches.filter((p) => p.resolvedDirection === 'VISIT_LOG').length;
    const rawCodeForPunch = validation.punchType === 'OUT'
      ? 1
      : (validation.punchType === 'VISIT_LOG' ? 2 + visitLogIndex : 0);

    const punch = await AttendancePunch.create({
      companyKey,
      deviceId: 'field-remote',
      deviceUserId: String(req.user._id),
      employee: req.user._id,
      punchedAt: now, // Always server-authoritative UTC timestamp converted to Asia/Kolkata
      localDateStr: todayStr,
      rawPunchCode: rawCodeForPunch,
      resolvedDirection: validation.punchType,
      source: 'field_remote',
      syncBatchId: `field-${todayStr}-${Date.now()}`,
      fieldProof: {
        selfieDataUrl: validation.selfieDataUrl,
        latitude: validation.latitude,
        longitude: validation.longitude,
        accuracyMeters: validation.accuracyMeters,
        visitNote: validation.visitNote,
        clientIp,
        userAgent,
        approvedBy: userDoc.fieldPunchApprovedBy || null,
        rejected: false
      }
    });

    await Promise.all([
      recalculateDailySummaries({
        companyKey,
        employeeDatePairs: [{
          employeeId: String(req.user._id),
          dateStr: todayStr,
          biometricId: String(userDoc.biometricId || '')
        }]
      }),
      User.updateOne(
        { _id: req.user._id },
        {
          $set: {
            fieldLiveLocation: {
              latitude: validation.latitude,
              longitude: validation.longitude,
              dateStr: todayStr,
              updatedAt: now
            }
          }
        }
      )
    ]);

    const labelMsg = validation.punchType === 'IN'
      ? 'Field Check-In recorded with Live Selfie & GPS verification.'
      : validation.punchType === 'VISIT_LOG'
        ? 'Live Field Location & Visit Remark saved with Selfie & GPS proof.'
        : 'Field Check-Out recorded with Live Selfie & GPS verification.';

    res.status(201).json({
      success: true,
      message: labelMsg,
      data: {
        _id: punch._id,
        punchedAt: punch.punchedAt,
        localDateStr: punch.localDateStr,
        resolvedDirection: punch.resolvedDirection
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Update Active Field Employee's Live GPS Coordinates (Background Ping while CRM is open)
 * @route   PUT /api/attendance/field-location
 * @access  Private (Today-Only Approved + Checked In)
 */
exports.updateFieldLiveLocation = async (req, res) => {
  try {
    const companyKey = resolveCompanyKey(req.user);
    const settings = await getOrCreateSettings(companyKey);
    const now = new Date();
    const todayStr = getLocalDateStr(now, settings.timezone);

    const [userDoc, todayValidPunches] = await Promise.all([
      User.findById(req.user._id, '_id fieldPunchEnabled fieldPunchApprovedDate').lean(),
      AttendancePunch.find(
        {
          companyKey,
          employee: req.user._id,
          localDateStr: todayStr,
          'fieldProof.rejected': { $ne: true }
        },
        'source resolvedDirection'
      ).lean()
    ]);

    const validation = validateLiveLocationPing({
      user: userDoc,
      todayStr,
      payload: req.body || {},
      todayValidPunches
    });

    if (!validation.ok) {
      return res.status(validation.status || 400).json({ success: false, message: validation.message });
    }

    await User.updateOne(
      { _id: req.user._id },
      {
        $set: {
          fieldLiveLocation: {
            latitude: validation.latitude,
            longitude: validation.longitude,
            dateStr: todayStr,
            updatedAt: now
          }
        }
      }
    );

    res.status(200).json({
      success: true,
      data: {
        latitude: validation.latitude,
        longitude: validation.longitude,
        updatedAt: now
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Admin List of Employees & Persistent Field Access ON/OFF Status
 * @route   GET /api/attendance/field-access
 * @access  Private (Admin Only + attendance:edit)
 */
exports.getFieldAccessList = async (req, res) => {
  try {
    if (!isAdminUser(req.user)) {
      return res.status(403).json({ success: false, message: 'Only Admin can manage Field Attendance access.' });
    }
    const companyKey = resolveCompanyKey(req.user);
    const settings = await getOrCreateSettings(companyKey);
    const todayStr = getLocalDateStr(new Date(), settings.timezone);

    const employees = await User.find(
      { companyKey, isActive: true },
      '_id name email department designation biometricId fieldPunchEnabled fieldPunchApprovedDate fieldPunchApprovedNote fieldPunchApprovedAt fieldPunchApprovedBy'
    )
      .populate('fieldPunchApprovedBy', 'name')
      .sort({ name: 1 })
      .lean();

    const data = employees.map((emp) => {
      const isEnabled = Boolean(
        emp.fieldPunchEnabled === true ||
        (emp.fieldPunchEnabled !== false && String(emp.fieldPunchApprovedDate || '') === todayStr)
      );
      return {
        employeeId: String(emp._id),
        name: emp.name,
        email: emp.email,
        department: emp.department || 'Sales',
        designation: emp.designation || 'Executive',
        biometricId: emp.biometricId || '',
        fieldPunchEnabled: isEnabled,
        approvedForToday: isEnabled,
        approvedDate: emp.fieldPunchApprovedDate || null,
        approvedNote: isEnabled ? (emp.fieldPunchApprovedNote || '') : '',
        approvedAt: isEnabled ? emp.fieldPunchApprovedAt : null,
        approvedByName: isEnabled ? (emp.fieldPunchApprovedBy?.name || 'Admin') : ''
      };
    });

    res.status(200).json({ success: true, todayStr, data });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Admin Toggle Persistent Field Attendance ON or OFF for an Employee
 * @route   PUT /api/attendance/field-access/:employeeId
 * @access  Private (Admin Only + attendance:edit)
 */
exports.setFieldAccess = async (req, res) => {
  try {
    if (!isAdminUser(req.user)) {
      return res.status(403).json({ success: false, message: 'Only Admin can grant or revoke Field Attendance access.' });
    }
    const companyKey = resolveCompanyKey(req.user);
    const { employeeId } = req.params;
    const { enabled, allowToday, note = '' } = req.body || {};
    const isEnabled = Boolean(enabled !== undefined ? enabled : allowToday);

    if (!mongoose.Types.ObjectId.isValid(employeeId)) {
      return res.status(400).json({ success: false, message: 'Valid employeeId is required.' });
    }

    const settings = await getOrCreateSettings(companyKey);
    const todayStr = getLocalDateStr(new Date(), settings.timezone);

    const update = isEnabled
      ? {
          fieldPunchEnabled: true,
          fieldPunchApprovedDate: todayStr,
          fieldPunchApprovedBy: req.user._id,
          fieldPunchApprovedNote: String(note || '').trim().slice(0, 200),
          fieldPunchApprovedAt: new Date()
        }
      : {
          fieldPunchEnabled: false,
          fieldPunchApprovedDate: null,
          fieldPunchApprovedBy: null,
          fieldPunchApprovedNote: '',
          fieldPunchApprovedAt: null
        };

    const updated = await User.findOneAndUpdate(
      { _id: employeeId, companyKey },
      { $set: update },
      { new: true, select: '_id name fieldPunchEnabled fieldPunchApprovedDate fieldPunchApprovedNote fieldPunchApprovedAt' }
    ).lean();

    if (!updated) {
      return res.status(404).json({ success: false, message: 'Employee not found.' });
    }

    invalidateUserAuthCache(String(updated._id));

    res.status(200).json({
      success: true,
      message: isEnabled
        ? `Field Attendance turned ON for ${updated.name}. Stays active day-by-day until turned OFF.`
        : `Field Attendance turned OFF for ${updated.name}.`,
      data: {
        employeeId: String(updated._id),
        fieldPunchEnabled: Boolean(updated.fieldPunchEnabled),
        approvedForToday: Boolean(updated.fieldPunchEnabled),
        approvedDate: updated.fieldPunchApprovedDate,
        approvedNote: updated.fieldPunchApprovedNote
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Admin Reject a Suspicious / Fake Field Punch for a Day and Mark Unpaid Absent
 * @route   POST /api/attendance/field-punch/reject
 * @access  Private (Admin Only + attendance:edit)
 */
exports.rejectFieldPunch = async (req, res) => {
  try {
    if (!isAdminUser(req.user)) {
      return res.status(403).json({ success: false, message: 'Only Admin can reject field punches.' });
    }
    const companyKey = resolveCompanyKey(req.user);
    const { employeeId, dateStr, reason = 'Rejected suspicious field attendance punch' } = req.body || {};

    if (!employeeId || !dateStr || !mongoose.Types.ObjectId.isValid(employeeId)) {
      return res.status(400).json({ success: false, message: 'Valid employeeId and dateStr are required.' });
    }

    const cleanReason = String(reason || '').trim().slice(0, 250) || 'Rejected by Admin';

    const punchUpdate = await AttendancePunch.updateMany(
      {
        companyKey,
        employee: employeeId,
        localDateStr: String(dateStr),
        source: 'field_remote',
        'fieldProof.rejected': { $ne: true }
      },
      {
        $set: {
          'fieldProof.rejected': true,
          'fieldProof.rejectedReason': cleanReason,
          'fieldProof.rejectedBy': req.user._id,
          'fieldProof.rejectedAt': new Date()
        }
      }
    );

    if (!punchUpdate.modifiedCount) {
      return res.status(404).json({ success: false, message: 'No active field punches found for this employee on that date.' });
    }

    // Also turn OFF field access if rejecting today's punch
    const settings = await getOrCreateSettings(companyKey);
    const todayStr = getLocalDateStr(new Date(), settings.timezone);
    if (String(dateStr) === todayStr) {
      await User.updateOne(
        { _id: employeeId, companyKey },
        {
          $set: {
            fieldPunchEnabled: false,
            fieldPunchApprovedDate: null,
            fieldPunchApprovedBy: null,
            fieldPunchApprovedNote: '',
            fieldPunchApprovedAt: null
          }
        }
      );
      invalidateUserAuthCache(String(employeeId));
    }

    const emp = await User.findOne({ _id: employeeId, companyKey }, '_id biometricId').lean();
    const remainingValidPunches = await AttendancePunch.countDocuments({
      companyKey,
      employee: employeeId,
      localDateStr: String(dateStr),
      'fieldProof.rejected': { $ne: true }
    });

    if (remainingValidPunches === 0) {
      await AttendanceDailySummary.findOneAndUpdate(
        { companyKey, employee: employeeId, dateStr: String(dateStr) },
        {
          $set: {
            biometricId: emp?.biometricId || '',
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
            manualOverride: true,
            overrideNote: `Field Punch Rejected: ${cleanReason}`,
            overriddenBy: req.user._id,
            overriddenAt: new Date(),
            lastCalculatedAt: new Date()
          }
        },
        { new: true, upsert: true }
      );
    } else {
      await recalculateDailySummaries({
        companyKey,
        employeeDatePairs: [{
          employeeId: String(employeeId),
          dateStr: String(dateStr),
          biometricId: String(emp?.biometricId || '')
        }]
      });
    }

    res.status(200).json({
      success: true,
      message: `Field punch rejected for ${dateStr} and attendance updated.`,
      data: { modifiedPunches: punchUpdate.modifiedCount }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};


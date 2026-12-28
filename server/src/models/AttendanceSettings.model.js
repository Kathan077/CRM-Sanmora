const mongoose = require('mongoose');

const attendanceSettingsSchema = new mongoose.Schema(
  {
    companyKey: {
      type: String,
      trim: true,
      default: 'default',
      unique: true
    },
    timezone: {
      type: String,
      default: 'Asia/Kolkata'
    },
    shiftStartTime: {
      type: String,
      default: '09:30' // HH:mm 24h in Asia/Kolkata
    },
    shiftEndTime: {
      type: String,
      default: '18:30'
    },
    saturdayShortShiftEnabled: {
      type: Boolean,
      default: true
    },
    saturdayShiftStartTime: {
      type: String,
      default: '10:00'
    },
    saturdayShiftEndTime: {
      type: String,
      default: '16:00'
    },
    saturdayHalfDayThresholdMinutes: {
      type: Number,
      default: 180,
      min: 30
    },
    lateGraceMinutes: {
      type: Number,
      default: 15,
      min: 0
    },
    halfDayThresholdMinutes: {
      type: Number,
      default: 240,
      min: 30
    },
    debounceSeconds: {
      type: Number,
      default: 120,
      min: 0
    },
    workingDays: {
      type: [Number],
      default: [1, 2, 3, 4, 5, 6] // 0 = Sun, 1 = Mon ... 6 = Sat
    },
    breakMode: {
      type: String,
      enum: ['multi_punch_gaps', 'explicit_punch_codes', 'none'],
      default: 'none'
    },
    // Verified on live ZKTeco K45 Pro/ID (192.168.1.70): hardware emits same punchCode for IN and OUT
    punchCodeStrategy: {
      type: String,
      enum: ['chronological_first_in_last_out', 'explicit_codes'],
      default: 'chronological_first_in_last_out'
    },
    punchCodeMap: {
      checkIn: { type: [Number], default: [] },
      checkOut: { type: [Number], default: [] },
      breakOut: { type: [Number], default: [] },
      breakIn: { type: [Number], default: [] }
    },
    syncIntervalSeconds: {
      type: Number,
      default: 60,
      min: 15
    },
    // Payroll & Deduction Calculation Master (Admin-only visibility)
    salaryBasis: {
      type: String,
      enum: ['working_days', 'fixed_26_days', 'actual_month_days'],
      default: 'working_days'
    },
    halfDayDeductionPct: {
      type: Number,
      default: 50,
      min: 0,
      max: 200
    },
    fullDayDeductionPct: {
      type: Number,
      default: 100,
      min: 0,
      max: 300
    },
    lateFreeCountPerMonth: {
      type: Number,
      default: 3,
      min: 0,
      max: 31
    },
    latePenaltyDeductionPct: {
      type: Number,
      default: 50,
      min: 0,
      max: 200
    },
    paidLeavesPerMonth: {
      type: Number,
      default: 0,
      min: 0,
      max: 31
    },
    freeHalfDaysPerMonth: {
      type: Number,
      default: 0,
      min: 0,
      max: 31
    },
    consecutiveLeaveThresholdDays: {
      type: Number,
      default: 0,
      min: 0,
      max: 31
    },
    consecutiveLeaveDeductionPct: {
      type: Number,
      default: 100,
      min: 100,
      max: 500
    },
    consecutiveLeaveApplyMode: {
      type: String,
      enum: ['all_streak_days', 'days_after_threshold'],
      default: 'all_streak_days'
    },
    sundaySandwichEnabled: {
      type: Boolean,
      default: true
    }
  },
  {
    timestamps: true
  }
);

module.exports = mongoose.model('AttendanceSettings', attendanceSettingsSchema);


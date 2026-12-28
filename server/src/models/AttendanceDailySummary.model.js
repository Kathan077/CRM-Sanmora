const mongoose = require('mongoose');

const attendanceDailySummarySchema = new mongoose.Schema(
  {
    companyKey: {
      type: String,
      trim: true,
      default: 'default',
      index: true
    },
    employee: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    biometricId: {
      type: String,
      trim: true,
      default: ''
    },
    dateStr: {
      type: String,
      required: true,
      trim: true,
      index: true // YYYY-MM-DD in Asia/Kolkata
    },
    status: {
      type: String,
      enum: ['Present', 'Absent', 'Half-Day', 'Missing Punch', 'Paid Leave', 'Paid Half-Day'],
      default: 'Absent',
      index: true
    },
    manualOverride: {
      type: Boolean,
      default: false
    },
    overrideNote: {
      type: String,
      trim: true,
      default: ''
    },
    overriddenBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    },
    overriddenAt: {
      type: Date,
      default: null
    },
    firstInAt: {
      type: Date,
      default: null
    },
    lastOutAt: {
      type: Date,
      default: null
    },
    totalWorkingMinutes: {
      type: Number,
      default: 0
    },
    breakMinutes: {
      type: Number,
      default: 0
    },
    lateByMinutes: {
      type: Number,
      default: 0
    },
    isLate: {
      type: Boolean,
      default: false,
      index: true
    },
    missingPunch: {
      type: Boolean,
      default: false
    },
    missingPunchReason: {
      type: String,
      default: ''
    },
    punchesCount: {
      type: Number,
      default: 0
    },
    lastCalculatedAt: {
      type: Date,
      default: Date.now
    }
  },
  {
    timestamps: true
  }
);

attendanceDailySummarySchema.index(
  { companyKey: 1, employee: 1, dateStr: 1 },
  { unique: true }
);
attendanceDailySummarySchema.index({ companyKey: 1, dateStr: 1, status: 1 });

module.exports = mongoose.model('AttendanceDailySummary', attendanceDailySummarySchema);


const mongoose = require('mongoose');

const attendancePunchSchema = new mongoose.Schema(
  {
    companyKey: {
      type: String,
      trim: true,
      default: 'default',
      index: true
    },
    deviceId: {
      type: String,
      required: true,
      trim: true,
      default: 'k45-main'
    },
    deviceUserId: {
      type: String,
      required: true,
      trim: true
    },
    employee: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true
    },
    punchedAt: {
      type: Date,
      required: true,
      index: true
    },
    localDateStr: {
      type: String,
      required: true,
      trim: true,
      index: true // YYYY-MM-DD in Asia/Kolkata
    },
    rawPunchCode: {
      type: Number,
      default: null
    },
    resolvedDirection: {
      type: String,
      enum: ['IN', 'OUT', 'BREAK_OUT', 'BREAK_IN', 'VISIT_LOG', 'UNKNOWN'],
      default: 'UNKNOWN'
    },
    source: {
      type: String,
      enum: ['auto', 'manual', 'historical_import', 'field_remote'],
      default: 'auto'
    },
    syncBatchId: {
      type: String,
      default: ''
    },
    fieldProof: {
      selfieDataUrl: { type: String, default: '' },
      latitude: { type: Number, default: null },
      longitude: { type: Number, default: null },
      accuracyMeters: { type: Number, default: null },
      visitNote: { type: String, trim: true, default: '' },
      clientIp: { type: String, default: '' },
      userAgent: { type: String, default: '' },
      approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      rejected: { type: Boolean, default: false },
      rejectedReason: { type: String, trim: true, default: '' },
      rejectedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      rejectedAt: { type: Date, default: null }
    }
  },
  {
    timestamps: true
  }
);

// Hard database-level duplicate prevention across retries & historical re-reads
attendancePunchSchema.index(
  { companyKey: 1, deviceId: 1, deviceUserId: 1, punchedAt: 1, rawPunchCode: 1 },
  { unique: true }
);
attendancePunchSchema.index({ companyKey: 1, localDateStr: 1, employee: 1 });
attendancePunchSchema.index({ companyKey: 1, deviceUserId: 1, punchedAt: -1 });

module.exports = mongoose.model('AttendancePunch', attendancePunchSchema);


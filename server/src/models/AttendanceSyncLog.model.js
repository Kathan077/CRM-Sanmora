const mongoose = require('mongoose');

const attendanceSyncLogSchema = new mongoose.Schema(
  {
    companyKey: {
      type: String,
      trim: true,
      default: 'default',
      index: true
    },
    deviceId: {
      type: String,
      trim: true,
      default: 'k45-main'
    },
    triggerType: {
      type: String,
      enum: ['auto', 'manual', 'historical_import'],
      default: 'auto'
    },
    status: {
      type: String,
      enum: ['success', 'partial', 'failed'],
      default: 'success'
    },
    startedAt: {
      type: Date,
      default: Date.now
    },
    finishedAt: {
      type: Date,
      default: Date.now
    },
    recordsScanned: {
      type: Number,
      default: 0
    },
    newPunchesInserted: {
      type: Number,
      default: 0
    },
    duplicatesSkipped: {
      type: Number,
      default: 0
    },
    unmappedPunchCount: {
      type: Number,
      default: 0
    },
    errorMessage: {
      type: String,
      default: ''
    }
  },
  {
    timestamps: true
  }
);

attendanceSyncLogSchema.index({ companyKey: 1, createdAt: -1 });
attendanceSyncLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

module.exports = mongoose.model('AttendanceSyncLog', attendanceSyncLogSchema);


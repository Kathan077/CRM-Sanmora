const mongoose = require('mongoose');

const biometricDeviceSchema = new mongoose.Schema(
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
    name: {
      type: String,
      trim: true,
      default: 'Main Office ZKTeco K45 Pro/ID'
    },
    brand: {
      type: String,
      trim: true,
      default: 'ZKTeco'
    },
    model: {
      type: String,
      trim: true,
      default: 'K45 Pro/ID'
    },
    platform: {
      type: String,
      trim: true,
      default: 'ZLM60_TFT'
    },
    ip: {
      type: String,
      trim: true,
      default: ''
    },
    port: {
      type: Number,
      default: 4370
    },
    connectionMode: {
      type: String,
      enum: ['connector', 'direct_lan'],
      default: 'connector'
    },
    status: {
      type: String,
      enum: ['online', 'offline', 'error', 'unknown'],
      default: 'unknown'
    },
    lastHeartbeatAt: {
      type: Date,
      default: null
    },
    lastSyncAt: {
      type: Date,
      default: null
    },
    lastSuccessfulPunchAt: {
      type: Date,
      default: null
    },
    lastDeviceLogCount: {
      type: Number,
      default: 0
    },
    lastError: {
      type: String,
      default: ''
    },
    syncRequestedAt: {
      type: Date,
      default: null
    },
    connectorVersion: {
      type: String,
      default: ''
    }
  },
  {
    timestamps: true
  }
);

biometricDeviceSchema.index({ companyKey: 1, deviceId: 1 }, { unique: true });

module.exports = mongoose.model('BiometricDevice', biometricDeviceSchema);


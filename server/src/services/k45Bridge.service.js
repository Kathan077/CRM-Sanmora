const path = require('path');
const { pathToFileURL } = require('url');
const crypto = require('crypto');
const User = require('../models/User.model');
const BiometricDevice = require('../models/BiometricDevice.model');
const AttendancePunch = require('../models/AttendancePunch.model');
const AttendanceSyncLog = require('../models/AttendanceSyncLog.model');
const { isAdminUser } = require('../middleware/rbac.middleware');
const {
  getLocalDateStr,
  getOrCreateSettings,
  recalculateDailySummaries
} = require('./biometricCalculator.service');

let directPollTimer = null;
let directPollInFlight = false;

/**
 * Resolves the authorized User ObjectId list for Attendance RBAC:
 * - Admin: all active users in companyKey
 * - Manager: self + full reportingTo subtree
 * - Employee: self only
 */
const getScopedAttendanceEmployeeIds = async (callerUser, companyKey = 'default') => {
  const callerId = String(callerUser._id || callerUser.id || '');
  if (!callerId) return [];

  const allCompanyUsers = await User.find(
    { companyKey: companyKey || 'default' },
    '_id name email department designation reportingTo biometricId biometricDeviceId isActive'
  ).lean();

  if (isAdminUser(callerUser)) {
    return allCompanyUsers.map((u) => String(u._id));
  }

  const adj = new Map();
  for (const u of allCompanyUsers) {
    const repId = u.reportingTo ? String(u.reportingTo._id || u.reportingTo) : '';
    if (repId) {
      if (!adj.has(repId)) adj.set(repId, []);
      adj.get(repId).push(String(u._id));
    }
  }

  const allowed = new Set([callerId]);
  const queue = [callerId];
  while (queue.length > 0) {
    const curr = queue.shift();
    const subs = adj.get(curr) || [];
    for (const sId of subs) {
      if (!allowed.has(sId)) {
        allowed.add(sId);
        queue.push(sId);
      }
    }
  }

  return Array.from(allowed);
};

/**
 * Ingests a batch of normalized punches idempotently (unique index prevents duplicates),
 * maps deviceUserId -> employee, and recalculates affected daily attendance summaries.
 */
const ingestPunchesBatch = async ({
  companyKey = 'default',
  deviceId = 'k45-main',
  punches = [],
  triggerType = 'auto',
  source = 'auto',
  deviceInfo = {}
}) => {
  const startedAt = new Date();
  const settings = await getOrCreateSettings(companyKey);
  const timeZone = settings.timezone || 'Asia/Kolkata';
  const batchId = `sync-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;

  if (!Array.isArray(punches)) {
    throw new Error('Punches payload must be an array.');
  }

  // Ensure device metadata exists
  await BiometricDevice.findOneAndUpdate(
    { companyKey, deviceId },
    {
      $setOnInsert: {
        name: deviceInfo.name || 'Main Office ZKTeco K45 Pro/ID',
        brand: deviceInfo.brand || 'ZKTeco',
        model: deviceInfo.model || 'K45 Pro/ID',
        platform: deviceInfo.platform || 'ZLM60_TFT'
      },
      $set: {
        ...(deviceInfo.ip ? { ip: deviceInfo.ip } : {}),
        ...(deviceInfo.port ? { port: Number(deviceInfo.port) } : {}),
        ...(deviceInfo.connectionMode ? { connectionMode: deviceInfo.connectionMode } : {}),
        ...(deviceInfo.connectorVersion ? { connectorVersion: deviceInfo.connectorVersion } : {}),
        status: 'online',
        lastHeartbeatAt: new Date(),
        lastError: ''
      }
    },
    { upsert: true }
  );

  if (punches.length === 0) {
    await BiometricDevice.updateOne(
      { companyKey, deviceId },
      { $set: { lastSyncAt: new Date(), syncRequestedAt: null } }
    );
    await AttendanceSyncLog.create({
      companyKey,
      deviceId,
      triggerType,
      status: 'success',
      startedAt,
      finishedAt: new Date(),
      recordsScanned: 0,
      newPunchesInserted: 0,
      duplicatesSkipped: 0,
      unmappedPunchCount: 0
    });
    return {
      recordsScanned: 0,
      newPunchesInserted: 0,
      duplicatesSkipped: 0,
      unmappedPunchCount: 0,
      summariesUpdated: 0
    };
  }

  // Load mapped employees for this company & device (matching exact trimmed string biometricId)
  const mappedEmployees = await User.find(
    {
      companyKey,
      biometricId: { $type: 'string', $gt: '' },
      $or: [{ biometricDeviceId: deviceId }, { biometricDeviceId: null }, { biometricDeviceId: '' }]
    },
    '_id biometricId'
  ).lean();

  const empByBioId = new Map();
  for (const emp of mappedEmployees) {
    if (emp.biometricId) {
      empByBioId.set(String(emp.biometricId).trim(), String(emp._id));
    }
  }

  const docs = [];
  let latestBatchPunchDate = null;
  let unmappedPunchCount = 0;

  for (const raw of punches) {
    const deviceUserId = String(raw?.deviceUserId ?? '').trim();
    const punchedDate = new Date(raw?.punchedAt);
    if (!deviceUserId || !Number.isFinite(punchedDate.getTime())) continue;

    const localDateStr = getLocalDateStr(punchedDate, timeZone);
    if (!localDateStr) continue;

    const employeeId = empByBioId.get(deviceUserId) || null;
    if (!employeeId) unmappedPunchCount++;

    const rawPunchCode = Number.isInteger(raw?.punchCode)
      ? raw.punchCode
      : (raw?.punchCode !== null && raw?.punchCode !== undefined && Number.isInteger(Number(raw.punchCode))
        ? Number(raw.punchCode)
        : null);

    docs.push({
      companyKey,
      deviceId,
      deviceUserId,
      employee: employeeId,
      punchedAt: punchedDate,
      localDateStr,
      rawPunchCode,
      resolvedDirection: 'UNKNOWN',
      source,
      syncBatchId: batchId
    });

    if (!latestBatchPunchDate || punchedDate > latestBatchPunchDate) {
      latestBatchPunchDate = punchedDate;
    }
  }

  let newPunchesInserted = 0;
  let duplicatesSkipped = 0;

  if (docs.length > 0) {
    try {
      const inserted = await AttendancePunch.insertMany(docs, { ordered: false });
      newPunchesInserted = inserted.length;
    } catch (err) {
      if (err && (err.code === 11000 || Array.isArray(err.writeErrors) || err.name === 'MongoBulkWriteError')) {
        const dupErrors = Array.isArray(err.writeErrors)
          ? err.writeErrors.filter((e) => e.code === 11000).length
          : 0;
        const insertedCount = typeof err.insertedDocs?.length === 'number'
          ? err.insertedDocs.length
          : Math.max(0, docs.length - dupErrors);
        newPunchesInserted = insertedCount;
        duplicatesSkipped = Math.max(0, docs.length - insertedCount);
      } else {
        throw err;
      }
    }
  }

  // Recompute daily summaries for any mapped employee dates present in this batch
  const affectedPairs = [];
  for (const d of docs) {
    if (d.employee) {
      affectedPairs.push({
        employeeId: String(d.employee),
        dateStr: d.localDateStr,
        biometricId: d.deviceUserId
      });
    }
  }

  const summariesUpdated = await recalculateDailySummaries({
    companyKey,
    employeeDatePairs: affectedPairs
  });

  // Update device sync checkpoint cleanly
  const deviceUpdate = {
    lastSyncAt: new Date(),
    syncRequestedAt: null,
    status: 'online',
    lastError: ''
  };
  if (latestBatchPunchDate) {
    const existingDevice = await BiometricDevice.findOne({ companyKey, deviceId }, 'lastSuccessfulPunchAt').lean();
    if (!existingDevice?.lastSuccessfulPunchAt || latestBatchPunchDate > new Date(existingDevice.lastSuccessfulPunchAt)) {
      deviceUpdate.lastSuccessfulPunchAt = latestBatchPunchDate;
    }
  }
  await BiometricDevice.updateOne({ companyKey, deviceId }, { $set: deviceUpdate });

  await AttendanceSyncLog.create({
    companyKey,
    deviceId,
    triggerType,
    status: 'success',
    startedAt,
    finishedAt: new Date(),
    recordsScanned: docs.length,
    newPunchesInserted,
    duplicatesSkipped,
    unmappedPunchCount
  });

  return {
    recordsScanned: docs.length,
    newPunchesInserted,
    duplicatesSkipped,
    unmappedPunchCount,
    summariesUpdated
  };
};

/**
 * Loads K45-Node/attendance.mjs dynamically (works from CommonJS backend).
 */
const loadK45Reader = async () => {
  const k45Path = path.resolve(__dirname, '../../../K45-Node/attendance.mjs');
  return import(pathToFileURL(k45Path).href);
};

/**
 * Reads directly from ZKTeco K45 on office LAN (for local development or LAN-hosted backend).
 */
const pullFromDirectLanDevice = async ({
  companyKey = 'default',
  deviceId = 'k45-main',
  triggerType = 'auto',
  includeHistorical = false,
  fromDate = null,
  toDate = null
} = {}) => {
  const ip = String(process.env.K45_IP || '').trim();
  const port = Number(process.env.K45_PORT || 4370);
  const commKey = Number(process.env.K45_COMM_KEY || 0);

  if (!ip) {
    throw new Error('K45_IP is not configured in server environment variables.');
  }

  const startedAt = new Date();
  try {
    const { readAttendance } = await loadK45Reader();
    const allPunches = await readAttendance({ ip, port, commKey });

    let filtered = allPunches;
    if (includeHistorical) {
      if (fromDate || toDate) {
        const startTs = fromDate ? new Date(`${fromDate}T00:00:00+05:30`).getTime() : 0;
        const endTs = toDate ? new Date(`${toDate}T23:59:59+05:30`).getTime() : Number.MAX_SAFE_INTEGER;
        filtered = allPunches.filter((p) => {
          const ts = new Date(p.punchedAt).getTime();
          return ts >= startTs && ts <= endTs;
        });
      }
    } else {
      // Delta watermark: never re-upload all 17,555 historical logs during routine polling
      const dev = await BiometricDevice.findOne({ companyKey, deviceId }, 'lastSuccessfulPunchAt').lean();
      const overlapMs = 15 * 60 * 1000;
      const defaultLookbackMs = 24 * 60 * 60 * 1000;
      const cutoffTs = dev?.lastSuccessfulPunchAt
        ? (new Date(dev.lastSuccessfulPunchAt).getTime() - overlapMs)
        : (Date.now() - defaultLookbackMs);
      filtered = allPunches.filter((p) => new Date(p.punchedAt).getTime() >= cutoffTs);
    }

    await BiometricDevice.findOneAndUpdate(
      { companyKey, deviceId },
      {
        $set: {
          ip,
          port,
          connectionMode: 'direct_lan',
          lastDeviceLogCount: allPunches.length
        }
      },
      { upsert: true }
    );

    // Chunk into 500-punch batches cleanly
    let totals = {
      recordsScanned: filtered.length,
      newPunchesInserted: 0,
      duplicatesSkipped: 0,
      unmappedPunchCount: 0,
      summariesUpdated: 0
    };

    const CHUNK_SIZE = 500;
    if (filtered.length === 0) {
      await ingestPunchesBatch({
        companyKey,
        deviceId,
        punches: [],
        triggerType,
        source: includeHistorical ? 'historical_import' : triggerType,
        deviceInfo: { ip, port, connectionMode: 'direct_lan' }
      });
    } else {
      for (let i = 0; i < filtered.length; i += CHUNK_SIZE) {
        const chunk = filtered.slice(i, i + CHUNK_SIZE);
        const res = await ingestPunchesBatch({
          companyKey,
          deviceId,
          punches: chunk,
          triggerType,
          source: includeHistorical ? 'historical_import' : triggerType,
          deviceInfo: { ip, port, connectionMode: 'direct_lan' }
        });
        totals.newPunchesInserted += res.newPunchesInserted;
        totals.duplicatesSkipped += res.duplicatesSkipped;
        totals.unmappedPunchCount += res.unmappedPunchCount;
        totals.summariesUpdated += res.summariesUpdated;
      }
    }

    return {
      totalDeviceRecords: allPunches.length,
      ...totals
    };
  } catch (err) {
    await BiometricDevice.findOneAndUpdate(
      { companyKey, deviceId },
      {
        $set: {
          status: 'error',
          lastError: err.message,
          lastHeartbeatAt: new Date()
        }
      },
      { upsert: true }
    );
    await AttendanceSyncLog.create({
      companyKey,
      deviceId,
      triggerType,
      status: 'failed',
      startedAt,
      finishedAt: new Date(),
      errorMessage: err.message
    });
    throw err;
  }
};

/**
 * Starts optional in-process LAN polling loop only when BIOMETRIC_DIRECT_POLL_ENABLED=true.
 */
const startDirectLanPollerIfEnabled = () => {
  if (process.env.BIOMETRIC_DIRECT_POLL_ENABLED !== 'true') {
    return;
  }
  if (directPollTimer) return;

  const intervalMs = Math.max(15000, Number(process.env.BIOMETRIC_POLL_INTERVAL_MS || 60000));
  console.log(`[Biometric] Direct LAN polling enabled (interval: ${intervalMs}ms)`);

  const runTick = async () => {
    if (directPollInFlight) return;
    directPollInFlight = true;
    try {
      await pullFromDirectLanDevice({ triggerType: 'auto' });
    } catch (err) {
      console.warn('[Biometric Direct Poll Warning]:', err.message);
    } finally {
      directPollInFlight = false;
    }
  };

  setTimeout(runTick, 3000);
  directPollTimer = setInterval(runTick, intervalMs);
};

module.exports = {
  getScopedAttendanceEmployeeIds,
  ingestPunchesBatch,
  loadK45Reader,
  pullFromDirectLanDevice,
  startDirectLanPollerIfEnabled
};


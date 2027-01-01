import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { StateStore } from './stateStore.mjs';

process.env.TZ = process.env.TZ || 'Asia/Kolkata';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONNECTOR_VERSION = '1.0.0';

export function loadLocalEnv(envFilePath = path.resolve(__dirname, '../.env')) {
  if (!fs.existsSync(envFilePath)) return;
  const lines = fs.readFileSync(envFilePath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0) {
      const k = trimmed.slice(0, eq).trim();
      const v = trimmed.slice(eq + 1).trim();
      if (!process.env[k]) process.env[k] = v;
    }
  }
}

export function signRequest(secret, timestamp, rawBody = '') {
  return crypto
    .createHmac('sha256', String(secret))
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');
}

export function chunkArray(arr, size = 500) {
  const chunks = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

/**
 * Filters punches to avoid repeatedly uploading all 17,555+ historical logs.
 */
export function filterIncrementalPunches(allPunches, {
  lastSyncedPunchAt = null,
  overlapLookbackMinutes = 15,
  historicalMode = false,
  fromDate = null,
  toDate = null
} = {}) {
  if (!Array.isArray(allPunches) || allPunches.length === 0) return [];

  if (historicalMode) {
    const startTs = fromDate ? new Date(`${fromDate}T00:00:00+05:30`).getTime() : 0;
    const endTs = toDate ? new Date(`${toDate}T23:59:59+05:30`).getTime() : Number.MAX_SAFE_INTEGER;
    return allPunches
      .filter((p) => {
        const ts = new Date(p.punchedAt).getTime();
        return ts >= startTs && ts <= endTs;
      })
      .sort((a, b) => new Date(a.punchedAt).getTime() - new Date(b.punchedAt).getTime());
  }

  const overlapMs = Math.max(0, Number(overlapLookbackMinutes) || 15) * 60 * 1000;
  // On brand-new connector start without historical mode, fetch last 24h delta only
  const defaultLookbackMs = 24 * 60 * 60 * 1000;
  const cutoffTs = lastSyncedPunchAt
    ? (new Date(lastSyncedPunchAt).getTime() - overlapMs)
    : (Date.now() - defaultLookbackMs);

  return allPunches
    .filter((p) => new Date(p.punchedAt).getTime() >= cutoffTs)
    .sort((a, b) => new Date(a.punchedAt).getTime() - new Date(b.punchedAt).getTime());
}

export async function signedApiFetch(baseUrl, endpoint, { method = 'GET', body = null, connectorId, secret }) {
  const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
  const url = `${cleanBase}${endpoint}`;
  const timestamp = String(Date.now());
  const rawBody = body && method !== 'GET' ? JSON.stringify(body) : '';
  const signature = signRequest(secret, timestamp, rawBody);

  const res = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Connector-Id': connectorId,
      'X-Timestamp': timestamp,
      'X-Signature': signature
    },
    ...(rawBody ? { body: rawBody } : {})
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || `CRM API error ${res.status}`);
  }
  return data;
}

export async function flushPendingBatches(store, cfg) {
  while (store.state.pendingBatches.length > 0) {
    const nextBatch = store.state.pendingBatches[0];
    await signedApiFetch(cfg.crmApiUrl, '/attendance/connector/ingest', {
      method: 'POST',
      connectorId: cfg.connectorId,
      secret: cfg.connectorSecret,
      body: {
        companyKey: cfg.companyKey,
        deviceId: cfg.deviceId,
        punches: nextBatch.punches,
        triggerType: nextBatch.triggerType || 'auto',
        source: nextBatch.source || 'auto',
        deviceInfo: {
          ip: cfg.ip,
          port: cfg.port,
          connectorVersion: CONNECTOR_VERSION
        }
      }
    });

    // Update watermark only after CRM acknowledges 200 OK
    const maxTs = nextBatch.punches.reduce(
      (max, p) => (p.punchedAt > max ? p.punchedAt : max),
      store.state.lastSyncedPunchAt || ''
    );
    if (maxTs) store.state.lastSyncedPunchAt = maxTs;
    store.state.lastSyncSuccessAt = new Date().toISOString();
    store.state.pendingBatches.shift();
    await store.save();
  }
}

export async function runSyncCycle({ store, cfg, readAttendanceFn, triggerType = 'auto', historicalMode = false, fromDate = null, toDate = null }) {
  // 1. Flush any spooled offline batches first
  if (store.state.pendingBatches.length > 0) {
    try {
      await flushPendingBatches(store, cfg);
    } catch (err) {
      console.warn(`[Connector] Pending queue flush deferred: ${err.message}`);
    }
  }

  // 2. Sync authoritative checkpoint from CRM backend
  let remoteCheckpoint = null;
  try {
    const cp = await signedApiFetch(
      cfg.crmApiUrl,
      `/attendance/connector/checkpoint?companyKey=${encodeURIComponent(cfg.companyKey)}&deviceId=${encodeURIComponent(cfg.deviceId)}`,
      { method: 'GET', connectorId: cfg.connectorId, secret: cfg.connectorSecret }
    );
    remoteCheckpoint = cp.lastSuccessfulPunchAt || null;
  } catch (err) {
    console.warn(`[Connector] Checkpoint fetch skipped (${err.message}); using local state.`);
  }

  const effectiveCheckpoint =
    remoteCheckpoint && (!store.state.lastSyncedPunchAt || remoteCheckpoint > store.state.lastSyncedPunchAt)
      ? remoteCheckpoint
      : store.state.lastSyncedPunchAt;

  // 3. Read ZKTeco K45 via existing read-only K45-Node library
  const allPunches = await readAttendanceFn({ ip: cfg.ip, port: cfg.port, commKey: cfg.commKey });
  store.state.lastDeviceLogCount = allPunches.length;

  const delta = filterIncrementalPunches(allPunches, {
    lastSyncedPunchAt: effectiveCheckpoint,
    overlapLookbackMinutes: cfg.overlapLookbackMinutes,
    historicalMode,
    fromDate,
    toDate
  });

  if (delta.length === 0) {
    await signedApiFetch(cfg.crmApiUrl, '/attendance/connector/ingest', {
      method: 'POST',
      connectorId: cfg.connectorId,
      secret: cfg.connectorSecret,
      body: {
        companyKey: cfg.companyKey,
        deviceId: cfg.deviceId,
        punches: [],
        triggerType,
        source: historicalMode ? 'historical_import' : triggerType,
        deviceInfo: { ip: cfg.ip, port: cfg.port, connectorVersion: CONNECTOR_VERSION }
      }
    }).catch(() => {});
    store.state.lastSyncSuccessAt = new Date().toISOString();
    await store.save();
    return { scannedDeviceLogs: allPunches.length, uploadedDelta: 0, newInserted: 0, duplicatesSkipped: 0 };
  }

  const chunks = chunkArray(delta, cfg.batchSize);
  let totalInserted = 0;
  let totalDuplicates = 0;

  for (const chunk of chunks) {
    try {
      const resp = await signedApiFetch(cfg.crmApiUrl, '/attendance/connector/ingest', {
        method: 'POST',
        connectorId: cfg.connectorId,
        secret: cfg.connectorSecret,
        body: {
          companyKey: cfg.companyKey,
          deviceId: cfg.deviceId,
          punches: chunk,
          triggerType,
          source: historicalMode ? 'historical_import' : triggerType,
          deviceInfo: { ip: cfg.ip, port: cfg.port, connectorVersion: CONNECTOR_VERSION }
        }
      });
      totalInserted += resp?.data?.newPunchesInserted || 0;
      totalDuplicates += resp?.data?.duplicatesSkipped || 0;

      const maxTs = chunk[chunk.length - 1]?.punchedAt;
      if (maxTs && (!store.state.lastSyncedPunchAt || maxTs > store.state.lastSyncedPunchAt)) {
        store.state.lastSyncedPunchAt = maxTs;
      }
      store.state.lastSyncSuccessAt = new Date().toISOString();
      await store.save();
    } catch (uploadErr) {
      // Spool failed batch to local queue for automatic retry on next run
      store.state.pendingBatches.push({
        punches: chunk,
        triggerType,
        source: historicalMode ? 'historical_import' : triggerType,
        queuedAt: new Date().toISOString()
      });
      await store.save();
      throw new Error(`Upload failed (queued offline for recovery): ${uploadErr.message}`);
    }
  }

  return {
    scannedDeviceLogs: allPunches.length,
    uploadedDelta: delta.length,
    newInserted: totalInserted,
    duplicatesSkipped: totalDuplicates
  };
}

// CLI Entrypoint
const isDirectRun = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isDirectRun) {
  loadLocalEnv();
  const args = process.argv.slice(2);
  const runOnce = args.includes('--once');
  const historicalMode = args.includes('--historical');
  const confirmHistorical = args.includes('--confirm');

  if (historicalMode && !confirmHistorical) {
    console.error('Refusing historical backfill without --confirm flag.');
    process.exit(1);
  }

  const getArgVal = (flag) => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : null;
  };

  const cfg = {
    ip: process.env.K45_IP || '192.168.1.70',
    port: Number(process.env.K45_PORT || 4370),
    commKey: Number(process.env.K45_COMM_KEY || 0),
    crmApiUrl: process.env.CRM_API_URL || 'http://localhost:5000/api',
    connectorId: process.env.CONNECTOR_ID || 'office-pc-main',
    connectorSecret: process.env.CONNECTOR_SECRET || '',
    companyKey: process.env.COMPANY_KEY || 'default',
    deviceId: process.env.DEVICE_ID || 'k45-main',
    pollIntervalMs: Math.max(15000, Number(process.env.POLL_INTERVAL_MS || 60000)),
    heartbeatIntervalMs: Math.max(10000, Number(process.env.HEARTBEAT_INTERVAL_MS || 15000)),
    overlapLookbackMinutes: Number(process.env.OVERLAP_LOOKBACK_MINUTES || 15),
    batchSize: Number(process.env.BATCH_SIZE || 500)
  };

  if (!cfg.connectorSecret) {
    console.error('[Connector Error] CONNECTOR_SECRET is required in biometric-connector/.env');
    process.exit(1);
  }

  const { readAttendance } = await import('../../K45-Node/attendance.mjs');
  const store = new StateStore(path.resolve(__dirname, '../sync-state.json'));
  await store.load();

  let syncing = false;
  let consecutiveFailures = 0;

  const executePoll = async (triggerType = 'auto') => {
    if (syncing) return;
    syncing = true;
    try {
      const stats = await runSyncCycle({
        store,
        cfg,
        readAttendanceFn: readAttendance,
        triggerType,
        historicalMode,
        fromDate: getArgVal('--from'),
        toDate: getArgVal('--to')
      });
      consecutiveFailures = 0;
      console.log(`[Connector ${new Date().toISOString()}] Scanned=${stats.scannedDeviceLogs} Delta=${stats.uploadedDelta} Inserted=${stats.newInserted} Dupes=${stats.duplicatesSkipped}`);
    } catch (err) {
      consecutiveFailures++;
      console.error(`[Connector Error #${consecutiveFailures}]: ${err.message}`);
      await signedApiFetch(cfg.crmApiUrl, '/attendance/connector/heartbeat', {
        method: 'POST',
        connectorId: cfg.connectorId,
        secret: cfg.connectorSecret,
        body: {
          companyKey: cfg.companyKey,
          deviceId: cfg.deviceId,
          status: 'error',
          lastDeviceLogCount: store.state.lastDeviceLogCount,
          lastError: err.message,
          ip: cfg.ip,
          port: cfg.port,
          connectorVersion: CONNECTOR_VERSION
        }
      }).catch(() => {});
    } finally {
      syncing = false;
    }
  };

  if (runOnce || historicalMode) {
    await executePoll(historicalMode ? 'historical_import' : 'manual');
    process.exit(consecutiveFailures > 0 ? 1 : 0);
  }

  console.log(`[Sanmora Biometric Connector v${CONNECTOR_VERSION}] Active -> Device ${cfg.ip}:${cfg.port} => ${cfg.crmApiUrl}`);

  const sendHeartbeat = async () => {
    try {
      const hb = await signedApiFetch(cfg.crmApiUrl, '/attendance/connector/heartbeat', {
        method: 'POST',
        connectorId: cfg.connectorId,
        secret: cfg.connectorSecret,
        body: {
          companyKey: cfg.companyKey,
          deviceId: cfg.deviceId,
          status: consecutiveFailures > 0 ? 'offline' : 'online',
          lastDeviceLogCount: store.state.lastDeviceLogCount,
          ip: cfg.ip,
          port: cfg.port,
          connectorVersion: CONNECTOR_VERSION
        }
      });
      if (hb?.syncRequestedAt && !syncing) {
        console.log('[Connector] Remote Sync Now requested from CRM UI. Triggering sync...');
        await executePoll('manual');
      }
    } catch {
      // Transient CRM network outage
    }
  };

  // Start heartbeat immediately & independently so CRM always sees connector status even if K45 TCP poll is slow
  sendHeartbeat();
  setInterval(sendHeartbeat, cfg.heartbeatIntervalMs);

  await executePoll('auto');

  // Scheduled sync loop with backoff protection
  const scheduleNext = () => {
    const backoffMultiplier = Math.min(4, Math.pow(2, Math.max(0, consecutiveFailures - 1)));
    const delay = consecutiveFailures > 0 ? Math.min(180000, 15000 * backoffMultiplier) : cfg.pollIntervalMs;
    setTimeout(async () => {
      await executePoll('auto');
      scheduleNext();
    }, delay);
  };
  scheduleNext();
}


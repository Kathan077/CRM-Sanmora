import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { StateStore } from './stateStore.mjs';
import { filterIncrementalPunches, signRequest, chunkArray } from './connector.mjs';

test('filters out historical records before watermark minus overlap window', () => {
  const rows = [
    { deviceUserId: '1', punchedAt: '2026-01-01T04:00:00.000Z', punchCode: 0 },
    { deviceUserId: '1', punchedAt: '2026-12-25T04:00:00.000Z', punchCode: 0 },
    { deviceUserId: '2', punchedAt: '2026-12-25T09:50:00.000Z', punchCode: 1 }
  ];

  const delta = filterIncrementalPunches(rows, {
    lastSyncedPunchAt: '2026-12-25T09:30:00.000Z',
    overlapLookbackMinutes: 15
  });

  assert.equal(delta.length, 1);
  assert.equal(delta[0].deviceUserId, '2');
});

test('historicalMode includes date-bounded backfill records', () => {
  const rows = [
    { deviceUserId: '1', punchedAt: '2026-08-03T04:53:02.000Z', punchCode: 1 },
    { deviceUserId: '1', punchedAt: '2026-12-25T04:53:02.000Z', punchCode: 0 }
  ];

  const hist = filterIncrementalPunches(rows, {
    historicalMode: true,
    fromDate: '2026-12-01',
    toDate: '2026-12-31'
  });

  assert.equal(hist.length, 1);
  assert.equal(hist[0].punchCode, 0);
});

test('chunks large batches cleanly and generates deterministic HMAC signatures', () => {
  const chunks = chunkArray(new Array(1200).fill(1), 500);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].length, 500);
  assert.equal(chunks[2].length, 200);

  const sig1 = signRequest('my_secret', '1700000000000', '{"ok":true}');
  const sig2 = signRequest('my_secret', '1700000000000', '{"ok":true}');
  const sig3 = signRequest('other_secret', '1700000000000', '{"ok":true}');
  assert.equal(sig1, sig2);
  assert.notEqual(sig1, sig3);
});

test('StateStore persists checkpoints atomically to disk', async () => {
  const tmpFile = path.join(os.tmpdir(), `k45-state-test-${Date.now()}.json`);
  const store = new StateStore(tmpFile);
  await store.load();
  store.state.lastSyncedPunchAt = '2026-12-25T09:50:00.000Z';
  store.state.lastDeviceLogCount = 17557;
  await store.save();

  const store2 = new StateStore(tmpFile);
  await store2.load();
  assert.equal(store2.state.lastSyncedPunchAt, '2026-12-25T09:50:00.000Z');
  assert.equal(store2.state.lastDeviceLogCount, 17557);
  await fs.unlink(tmpFile).catch(() => {});
});


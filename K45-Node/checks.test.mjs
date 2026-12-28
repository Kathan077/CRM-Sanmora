import { test } from 'node:test'
import assert from 'node:assert/strict'
import { encodeAttendancesBuffer, ZKTecoClient } from '@graphland/zkteco'
import { readAttendance, deviceOptions, normalizePunch } from './attendance.mjs'

const opts = { ip: '192.168.1.201' }
const example = { deviceUserId: '0007', recordTime: new Date(2025, 2, 12, 9, 20, 5), punch: 0 }

// Use the actual library and its TCP record decoder, with an in-memory transport.
function simulate(rows, count, calls) {
  return class SimulatedK45 extends ZKTecoClient {
    constructor(options) {
      super(options)
      this.tcp = {
        connect: async () => { calls.push('connect') },
        getInfo: async () => { calls.push('count'); return { logCounts: count } },
        getAttendances: async () => {
          calls.push('read')
          return { data: encodeAttendancesBuffer(rows, 40) }
        },
        disconnect: async () => { calls.push('close') }
      }
    }
  }
}

test('decodes a test punch, keeps zeros and closes the connection', async () => {
  const calls = []
  const rows = await readAttendance(opts, simulate([example], 1, calls))
  assert.deepEqual(rows, [{
    deviceUserId: '0007', punchedAt: example.recordTime.toISOString(), punchCode: 0
  }])
  assert.deepEqual(calls, ['connect','count','count','read','close'])
})

test('empty attendance list does not trigger a full download', async () => {
  const calls = []
  assert.deepEqual(await readAttendance(opts, simulate([], 0, calls)), [])
  assert.deepEqual(calls, ['connect','count','count','close'])
})

test('rejects partial downloads and still disconnects', async () => {
  const calls = []
  await assert.rejects(readAttendance(opts, simulate([example], 2, calls)), /Incomplete/)
  assert.equal(calls.at(-1), 'close')
})

test('accepts a private address, a custom port and an existing key', () => {
  assert.equal(deviceOptions(opts).port, 4370)
  assert.equal(deviceOptions({ip: '10.0.0.10', port: '4580', commKey: '123'}).port, 4580)
  for (const bad of [{ip:'192.168.99.999'}, {ip:'203.0.113.4'}, {port:'0'}, {port:'65536'}, {commKey:'x'}]) {
    assert.throws(() => deviceOptions({...opts, ...bad}))
  }
})

test('does not guess direction or admit invalid punches', () => {
  assert.equal(normalizePunch({...example,punch:255}).punchCode, 255)
  assert.equal(normalizePunch({...example,punch:undefined}).punchCode, null)
  assert.throws(() => normalizePunch({...example,deviceUserId:''}))
  assert.throws(() => normalizePunch({...example,recordTime:new Date(NaN)}))
})

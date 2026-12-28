import { isIPv4 } from 'node:net'
import { ZKTecoClient } from '@graphland/zkteco'

// Set the host's time zone to the time zone used by the attendance machine.
// The terminal supplies wall-clock values without a UTC offset.
export function deviceOptions({ ip, port = 4370, commKey = 0 }) {
  if (!isIPv4(ip)) throw Error('Enter the LAN IPv4 address shown on the machine.')
  const [a, b] = ip.split('.').map(Number)
  const isPrivate = a === 10 || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  if (!isPrivate) throw Error('Use the private office IP from the machine, e.g. 192.168.1.201.')
  if (!/^\d{1,5}$/.test(String(port)) || Number(port) < 1 || Number(port) > 65535)
    throw Error('Check the TCP port on the machine. The usual value is 4370.')
  if (!/^\d{1,6}$/.test(String(commKey)))
    throw Error('Use the numeric device Comm Key supplied by your administrator.')
  return { ip, port: Number(port), timeout: 12000, commKey: Number(commKey) }
}

export function normalizePunch(record) {
  const id = String(record.deviceUserId ?? '').trim()
  const date = record.recordTime
  if (!id || /[\x00-\x1f\x7f]/.test(id) || !(date instanceof Date) ||
      !Number.isFinite(date.getTime()) || date.getFullYear() < 2000 ||
      date.getFullYear() > new Date().getFullYear() + 1) {
    throw Error('Unexpected attendance format or device clock. Verify the raw record on the device.')
  }
  return {
    deviceUserId: id,
    punchedAt: date.toISOString(),
    // Preserve the code. Check the unit's IN and OUT settings before mapping it.
    punchCode: Number.isInteger(record.punch) ? record.punch : null
  }
}

// One read, one disconnect. No user lists, fingerprint templates or writes.
export async function readAttendance(options, Client = ZKTecoClient) {
  const zk = new Client(deviceOptions(options))
  try {
    await zk.connect()
    const { logCounts } = await zk.getInfo()
    if (!Number.isSafeInteger(logCounts) || logCounts < 0)
      throw Error('Could not verify the attendance count.')
    if (logCounts === 0) return []
    const data = await zk.getAttendances()
    if (!Array.isArray(data) || data.length < logCounts)
      throw Error('Incomplete download. Retry once and compare with the device attendance count.')
    return data.map(normalizePunch)
  } finally {
    if (zk.isConnected) await zk.disconnect()
  }
}

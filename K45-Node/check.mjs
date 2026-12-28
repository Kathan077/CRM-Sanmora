import { readAttendance } from './attendance.mjs'

// --key reads an existing device key in the terminal without echoing or saving it.
async function askKey() {
  const input = process.stdin
  if (!input.isTTY || !input.setRawMode) throw Error('Open an interactive terminal to use --key.')
  process.stdout.write('Device Comm Key (hidden). Press Enter when done. ')
  const previousMode = !!input.isRaw
  input.setRawMode(true)
  input.resume()
  try {
    return await new Promise((resolve, reject) => {
      let key = ''
      function finish(error) {
        input.off('data', receive)
        if (error) reject(Error(error))
        else resolve(key)
      }
      function receive(bytes) {
        for (const ch of bytes.toString()) {
          if (ch === '\u0003' || ch === '\u0004') return finish('Cancelled.')
          if (ch === '\r' || ch === '\n') return finish(key ? null : 'Comm Key missing.')
          if (ch === '\b' || ch === '\u007f') key = key.slice(0, -1)
          else if (/\d/.test(ch)) key += ch
          else return finish('Comm Key must be numeric.')
        }
      }
      input.on('data', receive)
    })
  } finally {
    input.setRawMode(previousMode)
    input.pause()
    process.stdout.write('\n')
  }
}

const args = process.argv.slice(2)
const [ip, port = '4370', extra] = args.filter(x => x !== '--key')
if (!ip || extra || args.includes('--help')) {
  console.log('Usage: node check.mjs DEVICE_IP [PORT] [--key]')
  console.log('Example: node check.mjs 192.168.1.201 4370')
  process.exitCode = args.includes('--help') ? 0 : 1
} else {
  let watchdog
  try {
    const commKey = args.includes('--key') ? await askKey() : 0
    console.log('Reading attendance locally. No records will be uploaded or deleted.')
    watchdog = setTimeout(() => {
      console.error('Timed out. Check the LAN, device IP, port and PC communication settings.')
      process.exit(1)
    }, 90000)
    const punches = await readAttendance({ ip, port, commKey })
    console.log('CONNECTED | Attendance records read: ' + punches.length)
    if (punches.length) {
      const last = punches.reduce((a, b) => a.punchedAt >= b.punchedAt ? a : b)
      const local = new Intl.DateTimeFormat('en-IN', {
        dateStyle: 'medium', timeStyle: 'medium', hour12: true
      })
      console.log('Latest punch (PC local time): ' + local.format(new Date(last.punchedAt)))
      console.log('Raw punch code: ' + (last.punchCode ?? 'not reported'))
      console.log('Check this time against the terminal. Verify IN/OUT codes before mapping them.')
    } else console.log('No punches yet. Try one authorised test punch and run again.')
  } catch (error) {
    process.exitCode = 1
    const msg = String(error.message || 'Read failed')
    if (/commkey|communication key|unauth/i.test(msg)) {
      console.error('Check the existing Comm Key with the device administrator. Run with --key.')
    } else if (/refused|timeout|time out|timed out|ECONN|EHOST|ENET|EADDR|reply|socket/i.test(msg)) {
      console.error('Read failed. Verify the office network, machine IP and TCP port. Check PC Connection.')
      console.error(msg)
    } else console.error('Read failed. ' + msg)
  } finally {
    clearTimeout(watchdog)
  }
}

# Read punches from a ZKTeco K45 Pro/ID

Use this starter on an authorised office computer that can reach the machine on its local network. The included command runs a single read. It does not write to the terminal, retrieve fingerprint templates, save employee files or send punches to a website. It uses the community Node.js package @graphland/zkteco version 0.1.0.

## First connection

1. Check that the machine is connected to the office network by Ethernet. The PC can use office Wi-Fi if it can reach the same private network. Check the PC and the machine use the same time zone. In India the PC time zone should be Asia/Kolkata.
2. On the terminal, go back to the main menu. Open COMM. and look under Ethernet or Network. Copy the IPv4 address and TCP COMM Port privately. Leave the existing settings unchanged. The usual port is 4370. The address below is an example.
3. Install a current Node.js LTS release from https://nodejs.org/ if needed. Extract the ZIP. On Windows, open the folder that contains check.mjs, type cmd in the File Explorer address bar and press Enter.
4. Run these commands. The first installs the pinned dependency once and needs internet access. Replace the example IP and port in the second command with the values on the machine.

```sh
npm ci --ignore-scripts
node check.mjs 192.168.1.201 4370
```

If the administrator set a nonzero Comm Key under PC Connection, use the command below instead of the second command. Enter the existing key at the hidden prompt. Never post it, save it in source code or reset it to make the test work.

```sh
node check.mjs 192.168.1.201 4370 --key
```

**Success** means the console shows CONNECTED and a record count. Have an authorised test user make a single punch on the machine. After it accepts the punch, rerun the second command. Compare the count and most recent time against the machine. A test punch is a real attendance event. Use a test employee or check the next scheduled punch.

## Connect your own HRMS

Use the exported function in attendance.mjs on the office PC or a server that has private access to the device. Call it from your backend or a scheduled task. Keep device credentials out of browser code. Your own application supplies the configuration below from its environment.

```js
import { readAttendance } from './attendance.mjs'

const punches = await readAttendance({
  ip: process.env.K45_IP,
  port: process.env.K45_PORT ?? 4370,
  commKey: process.env.K45_COMM_KEY ?? 0
})
```

Each item contains the terminal user ID as a string, the time in UTC and the raw punch code. A sample item looks like this.

```json
{"deviceUserId":"0007","punchedAt":"2026-12-24T04:00:00.000Z","punchCode":0}
```

- Map the terminal ID to your employee record within the correct company and device. Keep leading zeros. Check a known IN and OUT before assigning meanings to the codes. Some devices send the same value for every punch.
- The package reads all stored punches in one download. Import only new events. A practical duplicate check uses company, device, device user ID, timestamp and raw code. Avoid overlapping reads. Test the download time before scheduling repeated runs.
- For a cloud HRMS, an office PC can send new records to your authenticated HTTPS API. Keep the PC running when sync is needed. Retry failed requests and mark events as sent only after your API acknowledges them. Keep the machine's communication port private.
- The test has no background schedule, database or cloud destination. You supply the API or database code in your own backend. There is no need to change cloud settings for this LAN test.

## Troubleshooting

- **Timeout** — Recheck the machine IP, port and cable. A guest Wi-Fi network may block access. Ask the office network administrator to confirm the PC can reach the device privately.
- **Authentication error** — Use the existing Comm Key via --key. It is separate from the employee PIN.
- **Partial results or an incorrect time** — Stop the import and compare an authorised punch against the device log. Check both clocks and the PC time zone. Check the firmware with the installer if the log format differs.
- **Local tests** — Run npm test after installation. The tests simulate a terminal in memory and do not contact hardware.

## References

- [ZKTeco India product specifications](https://zkteco.in/classic/biometric-attendance-system-k45-pro)
- [BioAttend compatibility report for the K45 Pro/ID](https://github.com/sousvkeet/Biometric-attendence-system)
- [Node.js client documentation](https://github.com/graphland-dev/zkteco-client-app/blob/main/packages/zkteco/README.md)

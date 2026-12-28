import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.TZ = process.env.TZ || 'Asia/Kolkata';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.resolve(__dirname, '../.env');
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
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

const { readAttendance } = await import('../../K45-Node/attendance.mjs');

const ip = process.env.K45_IP || '192.168.1.70';
const port = Number(process.env.K45_PORT || 4370);
const commKey = Number(process.env.K45_COMM_KEY || 0);

console.log(`[Audit] Reading ZKTeco K45 Pro/ID at ${ip}:${port} (Read-Only, TZ=${process.env.TZ})...`);
const rows = await readAttendance({ ip, port, commKey });

const codeDist = {};
for (const r of rows) {
  const k = r.punchCode === null || r.punchCode === undefined ? 'null' : String(r.punchCode);
  codeDist[k] = (codeDist[k] || 0) + 1;
}

const fmt = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  dateStyle: 'medium',
  timeStyle: 'medium',
  hour12: true
});

console.log(`Total Records Read: ${rows.length}`);
console.log(`Raw punchCode Distribution: ${JSON.stringify(codeDist)}`);
console.log('Latest 10 Raw Punches (Asia/Kolkata):');
for (const r of rows.slice(-10)) {
  console.log(`  User=${r.deviceUserId} | Time=${fmt.format(new Date(r.punchedAt))} | RawCode=${r.punchCode}`);
}


# Sanmora Office LAN Biometric Connector

Lightweight Node.js (`>=18`) agent that reads attendance logs from your **ZKTeco K45 Pro/ID** (`192.168.1.70:4370`) on the private office LAN using `../K45-Node/attendance.mjs` and pushes only incremental new punches over authenticated HTTPS to your CRM backend.

Port `4370` stays **100% private** on your office network.

## Setup (Office PC)

1. Install K45-Node's dependency once:
   ```sh
   cd ../K45-Node && npm ci --ignore-scripts
   ```
2. Copy `.env.example` to `.env` inside `biometric-connector/`:
   - Set `CRM_API_URL` (e.g. `https://your-crm-backend.onrender.com/api` or `http://localhost:5000/api`)
   - Set `CONNECTOR_SECRET` to match `BIOMETRIC_CONNECTOR_SECRET` on your CRM server.
3. Verify raw machine punch codes (read-only):
   ```sh
   npm run audit
   ```
4. Run incremental sync daemon (auto-polls every 60s, heartbeats every 15s, responds to **Sync Now** from CRM UI):
   ```sh
   npm start
   ```
5. Optional controlled historical import (only when explicitly needed):
   ```sh
   node src/connector.mjs --historical --confirm --from 2026-12-01 --to 2026-12-31
   ```


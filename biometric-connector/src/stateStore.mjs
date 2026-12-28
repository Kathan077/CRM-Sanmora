import fs from 'node:fs/promises';
import path from 'node:path';

export class StateStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.state = {
      lastSyncedPunchAt: null,
      lastDeviceLogCount: 0,
      lastSyncSuccessAt: null,
      pendingBatches: []
    };
  }

  async load() {
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        this.state = {
          lastSyncedPunchAt: parsed.lastSyncedPunchAt || null,
          lastDeviceLogCount: Number(parsed.lastDeviceLogCount) || 0,
          lastSyncSuccessAt: parsed.lastSyncSuccessAt || null,
          pendingBatches: Array.isArray(parsed.pendingBatches) ? parsed.pendingBatches : []
        };
      }
    } catch {
      // Initial run: default empty state
    }
    return this.state;
  }

  async save() {
    const dir = path.dirname(this.filePath);
    await fs.mkdir(dir, { recursive: true });
    const tmpPath = `${this.filePath}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(this.state, null, 2), 'utf8');
    await fs.rename(tmpPath, this.filePath);
  }
}


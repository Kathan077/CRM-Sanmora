const { exportFullCrmSnapshot, executeSafeBackupImport } = require('../services/backup.service');

/**
 * @desc    Export Complete CRM Snapshot (Customers, Follow-Ups, Ledger Khata, Tasks)
 * @route   GET /api/backup/export
 * @access  Private (Super Admin only)
 */
exports.exportBackup = async (req, res) => {
  try {
    const snapshot = await exportFullCrmSnapshot();
    res.status(200).json({
      success: true,
      data: snapshot
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

/**
 * @desc    Non-Destructive Restore from CRM Excel Backup (Dry-Run Preview or Insert Missing Only)
 * @route   POST /api/backup/import
 * @access  Private (Super Admin only)
 */
exports.importBackup = async (req, res) => {
  try {
    const {
      dryRun = true,
      customers = [],
      followups = [],
      ledgers = [],
      tasks = []
    } = req.body || {};

    if (!Array.isArray(customers) || !Array.isArray(followups) || !Array.isArray(ledgers) || !Array.isArray(tasks)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid backup payload structure. Expected sheet arrays for customers, followups, ledgers, and tasks.'
      });
    }

    const result = await executeSafeBackupImport({
      incoming: { customers, followups, ledgers, tasks },
      dryRun: dryRun !== false
    });

    res.status(200).json({
      success: true,
      message: result.dryRun
        ? 'Dry-run analysis completed safely (no existing data touched).'
        : `Restore completed safely: ${result.inserted.customers} customers, ${result.inserted.followups} follow-ups, ${result.inserted.ledgers} ledgers, ${result.inserted.tasks} tasks restored.`,
      data: result
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};


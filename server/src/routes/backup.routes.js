const express = require('express');
const router = express.Router();
const { exportBackup, importBackup } = require('../controllers/backup.controller');
const { protect } = require('../middleware/auth.middleware');
const { requireSuperAdmin } = require('../middleware/rbac.middleware');

router.use(protect, requireSuperAdmin);

router.get('/export', exportBackup);
router.post('/import', importBackup);

module.exports = router;


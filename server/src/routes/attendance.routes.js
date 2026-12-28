const express = require('express');
const router = express.Router();
const {
  getTodayAttendance,
  getAttendanceHistory,
  getEmployeeDayPunches,
  getMonthlyReport,
  exportAttendance,
  getUnmappedBiometricIds,
  mapEmployeeBiometricId,
  getAttendanceSettings,
  updateAttendanceSettings,
  getEmployeeRuleConfig,
  updateEmployeeRuleConfig,
  setEmployeeDayOverride,
  getFieldPunchStatus,
  submitFieldPunch,
  updateFieldLiveLocation,
  getFieldAccessList,
  setFieldAccess,
  rejectFieldPunch,
  getDeviceStatus,
  testDeviceConnection,
  triggerSyncNow,
  triggerHistoricalImport,
  connectorCheckpoint,
  connectorHeartbeat,
  connectorIngest
} = require('../controllers/attendance.controller');
const { protect } = require('../middleware/auth.middleware');
const { protectConnector } = require('../middleware/connectorAuth.middleware');
const { hasPermission, hasAnyPermission, requireSuperAdmin } = require('../middleware/rbac.middleware');
const { SYSTEM_PERMISSIONS } = require('../constants/permissions');

// Office LAN Connector endpoints (authenticated via HMAC-SHA256 signature)
router.get('/connector/checkpoint', protectConnector, connectorCheckpoint);
router.post('/connector/heartbeat', protectConnector, connectorHeartbeat);
router.post('/connector/ingest', protectConnector, connectorIngest);

// Authenticated CRM Web/App endpoints
router.use(protect);

router.get('/today', hasPermission(SYSTEM_PERMISSIONS.ATTENDANCE_VIEW), getTodayAttendance);
router.get('/history', hasPermission(SYSTEM_PERMISSIONS.ATTENDANCE_VIEW), getAttendanceHistory);
router.get('/punches', hasPermission(SYSTEM_PERMISSIONS.ATTENDANCE_VIEW), getEmployeeDayPunches);
router.get('/monthly', hasPermission(SYSTEM_PERMISSIONS.ATTENDANCE_VIEW), getMonthlyReport);
router.get('/export', hasPermission(SYSTEM_PERMISSIONS.ATTENDANCE_VIEW), exportAttendance);
router.get('/device/status', hasPermission(SYSTEM_PERMISSIONS.ATTENDANCE_VIEW), getDeviceStatus);
router.get('/settings', hasPermission(SYSTEM_PERMISSIONS.ATTENDANCE_VIEW), getAttendanceSettings);

router.get('/unmapped', hasPermission(SYSTEM_PERMISSIONS.ATTENDANCE_EDIT), getUnmappedBiometricIds);
router.post('/map-employee', hasPermission(SYSTEM_PERMISSIONS.ATTENDANCE_EDIT), mapEmployeeBiometricId);
router.put('/settings', hasPermission(SYSTEM_PERMISSIONS.ATTENDANCE_EDIT), updateAttendanceSettings);
router.get('/employee-rules/:employeeId', hasPermission(SYSTEM_PERMISSIONS.ATTENDANCE_EDIT), getEmployeeRuleConfig);
router.put('/employee-rules/:employeeId', hasPermission(SYSTEM_PERMISSIONS.ATTENDANCE_EDIT), updateEmployeeRuleConfig);
router.put('/day-override', hasPermission(SYSTEM_PERMISSIONS.ATTENDANCE_EDIT), setEmployeeDayOverride);

// Remote Field Sales Attendance (Today-Only Admin Access + Anti-Cheat Proof; accessible to any logged-in employee granted today)
router.get('/field-punch/status', getFieldPunchStatus);
router.post('/field-punch', submitFieldPunch);
router.put('/field-location', updateFieldLiveLocation);
router.get('/field-access', hasPermission(SYSTEM_PERMISSIONS.ATTENDANCE_EDIT), getFieldAccessList);
router.put('/field-access/:employeeId', hasPermission(SYSTEM_PERMISSIONS.ATTENDANCE_EDIT), setFieldAccess);
router.post('/field-punch/reject', hasPermission(SYSTEM_PERMISSIONS.ATTENDANCE_EDIT), rejectFieldPunch);

router.post('/device/test', hasPermission(SYSTEM_PERMISSIONS.ATTENDANCE_EDIT), testDeviceConnection);
router.post('/sync-now', hasAnyPermission(SYSTEM_PERMISSIONS.ATTENDANCE_ADD, SYSTEM_PERMISSIONS.ATTENDANCE_EDIT), triggerSyncNow);
router.post('/historical-import', requireSuperAdmin, triggerHistoricalImport);

module.exports = router;


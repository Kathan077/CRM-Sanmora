
import { apiRequest } from './api';

export const attendanceService = {
  getTodayAttendance: async () => {
    return apiRequest('/attendance/today', 'GET');
  },

  getHistory: async (params = {}) => {
    const query = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') query.set(k, String(v));
    });
    const qs = query.toString();
    return apiRequest(`/attendance/history${qs ? `?${qs}` : ''}`, 'GET');
  },

  getEmployeeDayPunches: async (employeeId, dateStr) => {
    const qs = new URLSearchParams({ employeeId, dateStr }).toString();
    return apiRequest(`/attendance/punches?${qs}`, 'GET');
  },

  getMonthlyReport: async ({ year, month, search = '' } = {}) => {
    const query = new URLSearchParams();
    if (year) query.set('year', String(year));
    if (month) query.set('month', String(month));
    if (search) query.set('search', search);
    const qs = query.toString();
    return apiRequest(`/attendance/monthly${qs ? `?${qs}` : ''}`, 'GET');
  },

  exportAttendance: async ({ startDate, endDate } = {}) => {
    const query = new URLSearchParams();
    if (startDate) query.set('startDate', startDate);
    if (endDate) query.set('endDate', endDate);
    const qs = query.toString();
    return apiRequest(`/attendance/export${qs ? `?${qs}` : ''}`, 'GET');
  },

  getUnmappedIds: async () => {
    return apiRequest('/attendance/unmapped', 'GET');
  },

  mapEmployee: async (payload) => {
    return apiRequest('/attendance/map-employee', 'POST', payload);
  },

  getSettings: async () => {
    return apiRequest('/attendance/settings', 'GET');
  },

  updateSettings: async (payload) => {
    return apiRequest('/attendance/settings', 'PUT', payload);
  },

  getEmployeeRules: async (employeeId) => {
    return apiRequest(`/attendance/employee-rules/${employeeId}`, 'GET');
  },

  updateEmployeeRules: async (employeeId, payload) => {
    return apiRequest(`/attendance/employee-rules/${employeeId}`, 'PUT', payload);
  },

  setDayOverride: async (payload) => {
    return apiRequest('/attendance/day-override', 'PUT', payload);
  },

  getDeviceStatus: async () => {
    return apiRequest('/attendance/device/status', 'GET');
  },

  testDeviceConnection: async () => {
    return apiRequest('/attendance/device/test', 'POST', {});
  },

  syncNow: async () => {
    return apiRequest('/attendance/sync-now', 'POST', {});
  },

  triggerHistoricalImport: async (payload) => {
    return apiRequest('/attendance/historical-import', 'POST', payload);
  },

  getFieldPunchStatus: async () => {
    return apiRequest('/attendance/field-punch/status', 'GET');
  },

  submitFieldPunch: async (payload) => {
    return apiRequest('/attendance/field-punch', 'POST', payload);
  },

  updateFieldLiveLocation: async (payload) => {
    return apiRequest('/attendance/field-location', 'PUT', payload);
  },

  getFieldAccessList: async () => {
    return apiRequest('/attendance/field-access', 'GET');
  },

  setFieldAccess: async (employeeId, payload) => {
    return apiRequest(`/attendance/field-access/${employeeId}`, 'PUT', payload);
  },

  rejectFieldPunch: async (payload) => {
    return apiRequest('/attendance/field-punch/reject', 'POST', payload);
  }
};

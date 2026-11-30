import { apiRequest } from './api';

const USER_CACHE_TTL_MS = 10000;
let _allUsersCache = { data: null, timestamp: 0, promise: null };
let _directoryCache = { data: null, timestamp: 0, promise: null };

export const clearUserServiceCache = () => {
  _allUsersCache = { data: null, timestamp: 0, promise: null };
  _directoryCache = { data: null, timestamp: 0, promise: null };
};

export const userService = {
  async getAllUsers(params = {}) {
    const queryString = new URLSearchParams(params).toString();
    const isUnfiltered = !queryString;

    if (isUnfiltered) {
      const now = Date.now();
      if (_allUsersCache.data && (now - _allUsersCache.timestamp) < USER_CACHE_TTL_MS) {
        return _allUsersCache.data;
      }
      if (_allUsersCache.promise) {
        return _allUsersCache.promise;
      }
    }

    const fetchPromise = (async () => {
      try {
        const endpoint = queryString ? `/users?${queryString}` : '/users';
        const res = await apiRequest(endpoint, 'GET');
        if (isUnfiltered && res && res.success) {
          _allUsersCache = { data: res, timestamp: Date.now(), promise: null };
        }
        return res;
      } catch (err) {
        if (err.status === 403) {
          // Fall back to staff directory for non-admin employees needing dropdown / hierarchy data
          try {
            const dirRes = await this.getStaffDirectory();
            if (isUnfiltered && dirRes && dirRes.success) {
              _allUsersCache = { data: dirRes, timestamp: Date.now(), promise: null };
            }
            return dirRes;
          } catch (dirErr) {
            return { success: false, data: [], message: err.message };
          }
        }
        throw err;
      } finally {
        if (isUnfiltered) _allUsersCache.promise = null;
      }
    })();

    if (isUnfiltered) _allUsersCache.promise = fetchPromise;
    return fetchPromise;
  },

  async getStaffDirectory() {
    const now = Date.now();
    if (_directoryCache.data && (now - _directoryCache.timestamp) < USER_CACHE_TTL_MS) {
      return _directoryCache.data;
    }
    if (_directoryCache.promise) {
      return _directoryCache.promise;
    }

    const fetchPromise = (async () => {
      try {
        const res = await apiRequest('/users/directory', 'GET');
        if (res && res.success) {
          _directoryCache = { data: res, timestamp: Date.now(), promise: null };
        }
        return res;
      } catch (err) {
        return { success: false, data: [], message: err.message };
      } finally {
        _directoryCache.promise = null;
      }
    })();

    _directoryCache.promise = fetchPromise;
    return fetchPromise;
  },

  async getUserById(id) {
    return await apiRequest(`/users/${id}`, 'GET');
  },

  async createUser(userData) {
    const res = await apiRequest('/users', 'POST', userData);
    clearUserServiceCache();
    return res;
  },

  async updateUser(id, userData) {
    const res = await apiRequest(`/users/${id}`, 'PUT', userData);
    clearUserServiceCache();
    return res;
  },

  async toggleUserStatus(id) {
    const res = await apiRequest(`/users/${id}/toggle-status`, 'PATCH');
    clearUserServiceCache();
    return res;
  },

  async deleteUser(id) {
    const res = await apiRequest(`/users/${id}`, 'DELETE');
    clearUserServiceCache();
    return res;
  },

  async getUserActivityLogs(params = {}) {
    try {
      const queryString = new URLSearchParams(params).toString();
      const endpoint = queryString ? `/users/activity-logs?${queryString}` : '/users/activity-logs';
      return await apiRequest(endpoint, 'GET');
    } catch (err) {
      console.warn('[User Service] getUserActivityLogs error:', err.message);
      return { success: false, data: [], message: err.message, status: err.status };
    }
  },

  async getUserAttendanceCalendar(userId, params = {}) {
    try {
      const queryString = new URLSearchParams(params).toString();
      const endpoint = queryString ? `/users/${userId}/attendance-calendar?${queryString}` : `/users/${userId}/attendance-calendar`;
      return await apiRequest(endpoint, 'GET');
    } catch (err) {
      console.warn('[User Service] getUserAttendanceCalendar error:', err.message);
      return { success: false, data: null, message: err.message, status: err.status };
    }
  },

  async setUserMonthlyTarget(userId, data) {
    const res = await apiRequest(`/users/${userId}/monthly-target`, 'POST', data);
    clearUserServiceCache();
    return res;
  }
};

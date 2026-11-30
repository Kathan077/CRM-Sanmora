import { apiRequest } from './api';

const ANN_CACHE_TTL_MS = 30000;
let _activeAnnCache = { data: null, timestamp: 0, promise: null };

export const clearAnnouncementCache = () => {
  _activeAnnCache = { data: null, timestamp: 0, promise: null };
};

export const announcementService = {
  // Get active non-expired announcements (with in-flight dedup & 30s TTL)
  getActiveAnnouncements: async () => {
    const now = Date.now();
    if (_activeAnnCache.data && (now - _activeAnnCache.timestamp) < ANN_CACHE_TTL_MS) {
      return _activeAnnCache.data;
    }
    if (_activeAnnCache.promise) {
      return _activeAnnCache.promise;
    }
    const fetchPromise = apiRequest('/announcements/active', 'GET')
      .then((res) => {
        if (res && res.success) {
          _activeAnnCache = { data: res, timestamp: Date.now(), promise: null };
        }
        return res;
      })
      .finally(() => {
        _activeAnnCache.promise = null;
      });
    _activeAnnCache.promise = fetchPromise;
    return fetchPromise;
  },

  // Get all announcements for admin management
  getAllAnnouncements: async () => {
    return apiRequest('/announcements', 'GET');
  },

  // Create / Publish new announcement
  createAnnouncement: async (announcementData) => {
    const res = await apiRequest('/announcements', 'POST', announcementData);
    clearAnnouncementCache();
    return res;
  },

  // Update announcement
  updateAnnouncement: async (id, announcementData) => {
    const res = await apiRequest(`/announcements/${id}`, 'PUT', announcementData);
    clearAnnouncementCache();
    return res;
  },

  // Delete / deactivate announcement
  deleteAnnouncement: async (id) => {
    const res = await apiRequest(`/announcements/${id}`, 'DELETE');
    clearAnnouncementCache();
    return res;
  }
};

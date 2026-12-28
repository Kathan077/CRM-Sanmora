import { apiRequest } from './api';

export const googleContactsService = {
  getStatus: async () => {
    return apiRequest('/google-contacts/status', 'GET');
  },

  getAuthUrl: async (frontendOrigin = '') => {
    const qs = frontendOrigin ? `?frontendOrigin=${encodeURIComponent(frontendOrigin)}` : '';
    return apiRequest(`/google-contacts/auth-url${qs}`, 'GET');
  },

  syncAll: async () => {
    return apiRequest('/google-contacts/sync-all', 'POST', {});
  },

  disconnect: async () => {
    return apiRequest('/google-contacts/disconnect', 'DELETE');
  }
};


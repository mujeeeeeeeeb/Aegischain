import { request } from './api.js';

export const adminService = {
  listUsers: ({ page = 1, limit = 10 } = {}) =>
    request(`/admin/users?page=${encodeURIComponent(page)}&limit=${encodeURIComponent(limit)}`, {
      auth: true,
    }),

  updateUserRole: (userId, role) =>
    request(`/admin/users/${encodeURIComponent(userId)}/role`, {
      method: 'PATCH',
      body: { role },
      auth: true,
    }),

  listIdentities: ({ page = 1, limit = 10 } = {}) =>
    request(`/admin/identities?page=${encodeURIComponent(page)}&limit=${encodeURIComponent(limit)}`, {
      auth: true,
    }),

  getExpectedCommitment: (identityId) =>
    request(`/admin/identities/${encodeURIComponent(identityId)}/expected-commitment`, {
      auth: true,
    }),
};

import { request } from './api.js';

export const walletService = {
  requestChallenge: (walletAddress) =>
    request('/wallet/challenge', { method: 'POST', body: { walletAddress }, auth: true }),
  verifyChallenge: ({ challengeId, signature }) =>
    request('/wallet/verify', { method: 'POST', body: { challengeId, signature }, auth: true }),
  getCommitmentSalt: () =>
    request('/wallet/commitment-salt', { auth: true }),
  saveCommitmentSalt: (salt) =>
    request('/wallet/commitment-salt', { method: 'PUT', body: { salt }, auth: true }),
};

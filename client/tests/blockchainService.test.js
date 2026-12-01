import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';

import IDENTITY_REGISTRY_ABI from '../src/contracts/IdentityRegistry.abi.json';
import {
  inspectAddressIdentity,
  verifyLinkedIdentityOnChain,
} from '../src/services/blockchainService.js';

const iface = new ethers.Interface(IDENTITY_REGISTRY_ABI);
const TEST_WALLET = '0x2222222222222222222222222222222222222222';
const TEST_DID = 'did:aegischain:blockchain-service-test-uuid';
const TEST_COMMITMENT = ethers.keccak256(ethers.toUtf8Bytes(TEST_DID));

describe('blockchainService RPC Error Handling & Log Hygiene', () => {
  let originalWindow;
  let originalDebug;

  beforeEach(() => {
    originalWindow = globalThis.window;
    originalDebug = console.debug;
  });

  afterEach(() => {
    globalThis.window = originalWindow;
    console.debug = originalDebug;
  });

  it('1. inspectAddressIdentity() returns clean unregistered result on 0xaba47339 NotRegistered revert', async () => {
    globalThis.window = {
      ethereum: {
        request: async ({ method, params }) => {
          if (method === 'eth_chainId') return '0xaa36a7';
          if (method === 'eth_call') {
            const data = params[0]?.data || '';
            if (data.startsWith(iface.getFunction('verifyIdentity').selector)) {
              return iface.encodeFunctionResult('verifyIdentity', [false]);
            }
            if (data.startsWith(iface.getFunction('getIdentity').selector)) {
              const err = new Error('execution reverted');
              err.data = '0xaba47339';
              throw err;
            }
          }
          return null;
        },
      },
    };

    const res = await inspectAddressIdentity(TEST_WALLET);
    assert.deepEqual(res, {
      address: TEST_WALLET,
      registered: false,
      verified: false,
      commitment: null,
      registeredAt: null,
      revoked: false,
    });
  });

  it('2. inspectAddressIdentity() handles RPC providers that strip revert data when verifyIdentity() is false', async () => {
    globalThis.window = {
      ethereum: {
        request: async ({ method, params }) => {
          if (method === 'eth_chainId') return '0xaa36a7';
          if (method === 'eth_call') {
            const data = params[0]?.data || '';
            if (data.startsWith(iface.getFunction('verifyIdentity').selector)) {
              return iface.encodeFunctionResult('verifyIdentity', [false]);
            }
            if (data.startsWith(iface.getFunction('getIdentity').selector)) {
              // Simulate ethers CALL_EXCEPTION with missing revert data (data: "0x")
              const err = new Error('missing revert data');
              err.code = 'CALL_EXCEPTION';
              err.data = '0x';
              throw err;
            }
          }
          return null;
        },
      },
    };

    const res = await inspectAddressIdentity(TEST_WALLET);
    assert.equal(res.registered, false);
    assert.equal(res.verified, false);
    assert.equal(res.revoked, false);
  });

  it('3. inspectAddressIdentity() rethrows unrelated network or RPC errors instead of treating them as unregistered', async () => {
    globalThis.window = {
      ethereum: {
        request: async ({ method, params }) => {
          if (method === 'eth_chainId') return '0xaa36a7';
          if (method === 'eth_call') {
            const data = params[0]?.data || '';
            if (data.startsWith(iface.getFunction('verifyIdentity').selector)) {
              return iface.encodeFunctionResult('verifyIdentity', [false]);
            }
            if (data.startsWith(iface.getFunction('getIdentity').selector)) {
              const err = new Error('RPC upstream connection failed');
              err.code = 'NETWORK_ERROR';
              throw err;
            }
          }
          return null;
        },
      },
    };

    await assert.rejects(
      () => inspectAddressIdentity(TEST_WALLET),
      (err) => err.code === 'CALL_EXCEPTION' && /missing revert data/i.test(err.message)
    );
  });

  it('4. inspectAddressIdentity() preserves registered active and revoked identity responses', async () => {
    let isRevoked = false;
    globalThis.window = {
      ethereum: {
        request: async ({ method, params }) => {
          if (method === 'eth_chainId') return '0xaa36a7';
          if (method === 'eth_call') {
            const data = params[0]?.data || '';
            if (data.startsWith(iface.getFunction('verifyIdentity').selector)) {
              return iface.encodeFunctionResult('verifyIdentity', [!isRevoked]);
            }
            if (data.startsWith(iface.getFunction('getIdentity').selector)) {
              return iface.encodeFunctionResult('getIdentity', [
                TEST_COMMITMENT,
                1700000000n,
                isRevoked,
              ]);
            }
          }
          return null;
        },
      },
    };

    const activeRes = await inspectAddressIdentity(TEST_WALLET);
    assert.equal(activeRes.registered, true);
    assert.equal(activeRes.verified, true);
    assert.equal(activeRes.revoked, false);

    isRevoked = true;
    const revokedRes = await inspectAddressIdentity(TEST_WALLET);
    assert.equal(revokedRes.registered, true);
    assert.equal(revokedRes.verified, false);
    assert.equal(revokedRes.revoked, true);
  });

  it('5. verifyLinkedIdentityOnChain() does not log expected or actual commitment values', async () => {
    const debugCalls = [];
    console.debug = (...args) => debugCalls.push(JSON.stringify(args));

    globalThis.window = {
      ethereum: {
        request: async ({ method, params }) => {
          if (method === 'eth_chainId') return '0xaa36a7';
          if (method === 'eth_call') {
            const data = params[0]?.data || '';
            if (data.startsWith(iface.getFunction('verifyIdentity').selector)) {
              return iface.encodeFunctionResult('verifyIdentity', [true]);
            }
            if (data.startsWith(iface.getFunction('getIdentity').selector)) {
              return iface.encodeFunctionResult('getIdentity', [
                TEST_COMMITMENT,
                1700000000n,
                false,
              ]);
            }
          }
          return null;
        },
      },
    };

    const result = await verifyLinkedIdentityOnChain({
      identityId: TEST_DID,
      walletAddress: TEST_WALLET,
    });

    assert.equal(result.status, 'VERIFIED');
    assert.equal(result.verified, true);
    const allLogs = debugCalls.join('\n');
    assert.equal(allLogs.includes('IdentityVerificationEngine'), false);
    assert.equal(allLogs.includes(TEST_COMMITMENT), false);
  });
});

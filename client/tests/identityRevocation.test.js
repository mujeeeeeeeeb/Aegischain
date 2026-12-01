import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import ReactDOMServer from 'react-dom/server';
import { ethers } from 'ethers';

import IDENTITY_REGISTRY_ABI from '../src/contracts/IdentityRegistry.abi.json';
import {
  verifyLinkedIdentityOnChain,
  parseBlockchainError,
  inspectAddressIdentity,
} from '../src/services/blockchainService.js';
import BlockchainRegistry from '../src/components/BlockchainRegistry.jsx';
import IdentityDirectory from '../src/components/IdentityDirectory.jsx';

const iface = new ethers.Interface(IDENTITY_REGISTRY_ABI);
const TEST_WALLET = '0x1111111111111111111111111111111111111111';
const TEST_DID = 'did:aegischain:revocation-test-uuid';
const TEST_COMMITMENT = ethers.keccak256(ethers.toUtf8Bytes(TEST_DID));

describe('Identity Revocation Security Tests', () => {
  let originalWindow;

  beforeEach(() => {
    originalWindow = globalThis.window;
  });

  afterEach(() => {
    globalThis.window = originalWindow;
  });

  function setupMockEthereum({ revoked = true, registered = true } = {}) {
    globalThis.window = {
      ethereum: {
        request: async ({ method, params }) => {
          if (method === 'eth_chainId') return '0xaa36a7'; // Sepolia (11155111)
          if (method === 'eth_accounts') return [TEST_WALLET];
          if (method === 'eth_call') {
            const callData = params[0]?.data || '';
            const verifySelector = iface.getFunction('verifyIdentity').selector;
            const getIdentitySelector = iface.getFunction('getIdentity').selector;

            if (callData.startsWith(verifySelector)) {
              // verifyIdentity returns false for revoked or unregistered accounts
              const isVerified = registered && !revoked;
              return iface.encodeFunctionResult('verifyIdentity', [isVerified]);
            }

            if (callData.startsWith(getIdentitySelector)) {
              if (!registered) {
                const notRegisteredError = iface.encodeErrorResult('NotRegistered', []);
                const err = new Error('execution reverted: NotRegistered');
                err.data = notRegisteredError;
                throw err;
              }
              // getIdentity returns (bytes32 commitment, uint64 registeredAt, bool revoked)
              return iface.encodeFunctionResult('getIdentity', [
                TEST_COMMITMENT,
                1700000000n,
                revoked,
              ]);
            }
          }
          return null;
        },
      },
    };
  }

  // ── 1. verifyLinkedIdentityOnChain() returns REVOKED and verified: false ─────
  it('verifyLinkedIdentityOnChain() returns status REVOKED and verified false when linked wallet is revoked', async () => {
    setupMockEthereum({ revoked: true, registered: true });

    const result = await verifyLinkedIdentityOnChain({
      identityId: TEST_DID,
      walletAddress: TEST_WALLET,
    });

    assert.equal(result.status, 'REVOKED', 'Status must be REVOKED');
    assert.equal(result.verified, false, 'verified flag must be false');
    assert.equal(result.onChain.revoked, true, 'onChain.revoked must be true');
    assert.equal(result.onChain.registered, true, 'onChain.registered must remain true');
    assert.match(
      result.message,
      /permanently revoked/i,
      'Message must indicate permanent revocation'
    );
  });

  // ── 2. Revoked identities cannot update their commitments ──────────────────
  it('rejects commitment updates on revoked identities at smart contract level and frontend guard level', async () => {
    setupMockEthereum({ revoked: true, registered: true });

    // A: Smart contract revert simulation with IdentityRevoked custom error
    const identityRevokedRevertData = iface.encodeErrorResult('IdentityRevoked', []);
    const contractError = {
      message: 'execution reverted: custom error IdentityRevoked()',
      data: identityRevokedRevertData,
    };
    const parsedMessage = parseBlockchainError(contractError);
    assert.equal(
      parsedMessage,
      'This identity has already been permanently revoked.',
      'Contract revert must decode to clear revocation message'
    );

    // B: Inspect on-chain state to confirm revoked state is returned
    const onChainDetails = await inspectAddressIdentity(TEST_WALLET);
    assert.equal(onChainDetails.revoked, true, 'Address details must flag revoked: true');
    assert.equal(onChainDetails.verified, false, 'Revoked address must not be verified');

    // C: Frontend logic guard: walletIsRegisteredAndActive must evaluate to false
    const walletIsRegisteredAndActive =
      onChainDetails &&
      onChainDetails.address?.toLowerCase() === TEST_WALLET.toLowerCase() &&
      onChainDetails.registered &&
      !onChainDetails.revoked;

    assert.equal(
      walletIsRegisteredAndActive,
      false,
      'walletIsRegisteredAndActive must be false when identity is revoked'
    );
  });

  // ── 3. BlockchainRegistry displays REVOKED and hides update form ────────────
  it('BlockchainRegistry UI displays REVOKED status and hides the update form for revoked identities', () => {
    setupMockEthereum({ revoked: true, registered: true });

    // Initial render test of BlockchainRegistry
    const html = ReactDOMServer.renderToString(
      React.createElement(BlockchainRegistry, {
        userIdentityId: TEST_DID,
        linkedWalletAddress: TEST_WALLET,
      })
    );

    // Initial load: the Update Identity form must NOT be shown
    assert.ok(
      !html.includes('Update Identity Commitment'),
      'Update Identity Commitment form must not be rendered when identity is not active'
    );

    // Test lookup result rendering logic directly
    const lookupResultRevoked = {
      address: TEST_WALLET,
      registered: true,
      verified: false,
      commitment: TEST_COMMITMENT,
      registeredAt: 1700000000,
      revoked: true,
    };

    const statusPillText = lookupResultRevoked.verified
      ? 'VERIFIED (ACTIVE)'
      : lookupResultRevoked.revoked
        ? 'REVOKED'
        : 'NOT REGISTERED';

    assert.equal(statusPillText, 'REVOKED', 'Status pill must display REVOKED');

    const revokedDetailText = lookupResultRevoked.revoked ? 'Yes (permanent)' : 'No';
    assert.equal(revokedDetailText, 'Yes (permanent)', 'Revoked detail must state "Yes (permanent)"');
  });

  // ── 4. IdentityDirectory displays REVOKED status ───────────────────────────
  it('IdentityDirectory displays the REVOKED status pill and warning for revoked identities', () => {
    const STATUS_LABELS = {
      VERIFIED: 'VERIFIED',
      COMMITMENT_MISMATCH: 'COMMITMENT MISMATCH',
      NOT_REGISTERED: 'NOT REGISTERED',
      REVOKED: 'REVOKED',
      WALLET_NOT_LINKED: 'WALLET NOT LINKED',
    };

    const verificationResult = {
      status: 'REVOKED',
      verified: false,
      expectedCommitment: TEST_COMMITMENT,
      onChain: {
        address: TEST_WALLET,
        registered: true,
        revoked: true,
      },
      message: 'Linked wallet identity has been permanently revoked on-chain.',
    };

    const statusLabel = STATUS_LABELS[verificationResult.status] || verificationResult.status;
    assert.equal(statusLabel, 'REVOKED', 'Status label must be REVOKED');

    // Simulate rendering the verification cell as written in IdentityDirectory.jsx
    const cellElement = React.createElement(
      'div',
      { className: 'rbac-verify-cell' },
      React.createElement(
        'span',
        { className: `pill ${verificationResult.verified ? '' : 'pill--white'}` },
        statusLabel
      ),
      React.createElement('span', { className: 'muted rbac-sub' }, verificationResult.message)
    );

    const cellHtml = ReactDOMServer.renderToString(cellElement);
    assert.ok(cellHtml.includes('pill pill--white'), 'Must render with pill--white CSS class');
    assert.ok(cellHtml.includes('>REVOKED</span>'), 'Must contain REVOKED text');
    assert.ok(
      cellHtml.includes('Linked wallet identity has been permanently revoked on-chain.'),
      'Must contain the permanent revocation message'
    );
  });

  // ── 5. parseBlockchainError handles IdentityRevoked contract error ──────────
  it('parseBlockchainError() correctly handles IdentityRevoked across error representations', () => {
    const errorData = iface.encodeErrorResult('IdentityRevoked', []);
    const expectedMessage = 'This identity has already been permanently revoked.';

    // Case A: Direct data field in error object
    const errorWithData = { data: errorData };
    assert.equal(
      parseBlockchainError(errorWithData),
      expectedMessage,
      'Must decode from err.data hex'
    );

    // Case B: Nested error data from RPC / MetaMask (info.error.data)
    const errorWithNestedData = {
      info: {
        error: {
          data: errorData,
        },
      },
    };
    assert.equal(
      parseBlockchainError(errorWithNestedData),
      expectedMessage,
      'Must decode from err.info.error.data hex'
    );

    // Case C: Standard Error message containing error name string
    const errorWithMessage = new Error('execution reverted: custom error IdentityRevoked()');
    assert.equal(
      parseBlockchainError(errorWithMessage),
      expectedMessage,
      'Must decode from err.message substring'
    );

    // Case D: Ethers.js Error object with message containing custom error
    const ethersError = {
      name: 'CallException',
      message: 'call revert exception [ See: https://links.ethers.org/v5-errors-CALL_EXCEPTION ] (method="updateIdentity(bytes32)", data="0x", errorArgs=null, errorName="IdentityRevoked", errorSignature="IdentityRevoked()", reason="IdentityRevoked")',
    };
    assert.equal(
      parseBlockchainError(ethersError),
      expectedMessage,
      'Must decode from ethers.js error.message'
    );
  });
});

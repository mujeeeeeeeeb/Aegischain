import { ethers } from 'ethers';
import IDENTITY_REGISTRY_ABI from '../contracts/IdentityRegistry.abi.json';

// ── Contract configuration ────────────────────────────────────────────────────
// v1 (original deployment, do NOT use for new interactions):
export const IDENTITY_REGISTRY_ADDRESS_V1 = '0x6691D13BE3B81a8BF4550e2eeADE11ED620C0D68';

// v2 (upgraded contract with updateIdentity support):
// Replace PENDING_DEPLOYMENT with the address printed by Remix after you deploy.
export const IDENTITY_REGISTRY_ADDRESS_V2 = '0xd9Cf1Cb6807021756E36a7f6bD6b422Ff7E3F874';

// Active address used by all contract calls. Switch to V2 after deployment.
export const IDENTITY_REGISTRY_ADDRESS = IDENTITY_REGISTRY_ADDRESS_V2;

export const SEPOLIA_CHAIN_ID = 11155111;
export const SEPOLIA_CHAIN_ID_HEX = '0xaa36a7';

// ── Custom error messages (mirrors contract custom errors) ────────────────────
const CONTRACT_ERROR_MESSAGES = {
  AlreadyRegistered: 'This wallet address has already registered an on-chain identity commitment.',
  EmptyCommitment: 'Commitment cannot be zero (0x000...000). Provide a valid non-zero bytes32 hash.',
  IdentityRevoked: 'This identity has already been permanently revoked.',
  NotOwner: 'Only the IdentityRegistry contract owner can perform this action.',
  NotRegistered: 'No on-chain identity is registered for this address.',
  ZeroAddress: 'The target Ethereum address cannot be the zero address.',
};

const registryInterface = new ethers.Interface(IDENTITY_REGISTRY_ABI);

// ── Helpers ───────────────────────────────────────────────────────────────────

export function isMetaMaskAvailable() {
  return typeof window !== 'undefined' && typeof window.ethereum !== 'undefined';
}

export function getBrowserProvider() {
  if (!isMetaMaskAvailable()) {
    throw new Error('MetaMask (or an EIP-1193 browser wallet) was not detected.');
  }
  return new ethers.BrowserProvider(window.ethereum);
}

export function formatNetworkName(chainId, rawName) {
  if (Number(chainId) === SEPOLIA_CHAIN_ID) return 'Ethereum Sepolia';
  if (!rawName || rawName === 'unknown') return `Chain ID ${chainId}`;
  return `${rawName} (Chain ID ${chainId})`;
}

/**
 * Decodes MetaMask, ethers.js, and IdentityRegistry custom errors into clear messages.
 */
export function parseBlockchainError(err) {
  if (!err) return 'An unknown blockchain error occurred.';

  if (err.code === 'ACTION_REJECTED' || err.code === 4001) {
    return 'Wallet confirmation was rejected. No transaction was sent.';
  }
  if (err.code === 'INSUFFICIENT_FUNDS') {
    return 'Insufficient SepoliaETH to pay for gas fees. Get test ETH from a Sepolia faucet and try again.';
  }

  const revertData = err?.data || err?.info?.error?.data;
  if (revertData && typeof revertData === 'string' && revertData.startsWith('0x')) {
    try {
      const decoded = registryInterface.parseError(revertData);
      if (decoded && CONTRACT_ERROR_MESSAGES[decoded.name]) {
        return CONTRACT_ERROR_MESSAGES[decoded.name];
      }
    } catch {
      // Fall through to generic parsing if error data doesn't match ABI
    }
  }

  for (const [key, message] of Object.entries(CONTRACT_ERROR_MESSAGES)) {
    if (err.message?.includes(key)) return message;
  }

  return err.shortMessage || err.reason || err.message || 'Blockchain request failed.';
}

// ── Wallet state ──────────────────────────────────────────────────────────────

export async function getWalletState() {
  const provider = getBrowserProvider();
  const accounts = await provider.send('eth_accounts', []);
  if (!accounts || accounts.length === 0) return null;

  const network = await provider.getNetwork();
  const chainId = Number(network.chainId);
  return {
    address: ethers.getAddress(accounts[0]),
    chainId,
    networkName: formatNetworkName(chainId, network.name),
    isSepolia: chainId === SEPOLIA_CHAIN_ID,
  };
}

export async function connectWallet() {
  const provider = getBrowserProvider();
  const accounts = await provider.send('eth_requestAccounts', []);
  if (!accounts || accounts.length === 0) {
    throw new Error('No wallet account was authorized.');
  }

  const network = await provider.getNetwork();
  const chainId = Number(network.chainId);
  return {
    address: ethers.getAddress(accounts[0]),
    chainId,
    networkName: formatNetworkName(chainId, network.name),
    isSepolia: chainId === SEPOLIA_CHAIN_ID,
  };
}

export async function switchToSepolia() {
  if (!isMetaMaskAvailable()) throw new Error('MetaMask was not detected.');
  try {
    await window.ethereum.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: SEPOLIA_CHAIN_ID_HEX }],
    });
  } catch (err) {
    if (err.code === 4902) {
      await window.ethereum.request({
        method: 'wallet_addEthereumChain',
        params: [{
          chainId: SEPOLIA_CHAIN_ID_HEX,
          chainName: 'Sepolia',
          nativeCurrency: { name: 'SepoliaETH', symbol: 'ETH', decimals: 18 },
          rpcUrls: ['https://rpc.sepolia.org'],
          blockExplorerUrls: ['https://sepolia.etherscan.io'],
        }],
      });
      return;
    }
    throw err;
  }
}

// ── Contract factory helpers ──────────────────────────────────────────────────

function getReadOnlyContract(provider) {
  return new ethers.Contract(IDENTITY_REGISTRY_ADDRESS, IDENTITY_REGISTRY_ABI, provider);
}

async function getSignerContract() {
  const provider = getBrowserProvider();
  const network = await provider.getNetwork();
  if (Number(network.chainId) !== SEPOLIA_CHAIN_ID) {
    throw new Error(
      'Switch your wallet network to Ethereum Sepolia (Chain ID 11155111) before sending transactions.'
    );
  }
  const signer = await provider.getSigner();
  return new ethers.Contract(IDENTITY_REGISTRY_ADDRESS, IDENTITY_REGISTRY_ABI, signer);
}

// ── Utilities ─────────────────────────────────────────────────────────────────

/**
 * Generates a cryptographically secure 32-byte random salt (bytes32 hex).
 * Never uses Math.random().
 */
export function generateRandomSalt() {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== 'function') {
    throw new Error('Secure cryptographic random generator is unavailable in this browser.');
  }
  const bytes = new Uint8Array(32);
  cryptoObj.getRandomValues(bytes);
  return ethers.hexlify(bytes);
}

/**
 * Computes a keccak256 bytes32 commitment from an opaque AegisChain DID.
 * When a 32-byte salt is provided, uses unambiguous ABI encoding of (string, bytes32).
 * When salt is null/omitted, preserves legacy deterministic hashing for backward compatibility.
 * Never pass personal information (name, email, passwords) here.
 */
export function hashOpaqueIdToCommitment(opaqueId, salt = null) {
  if (!salt) {
    return ethers.keccak256(ethers.toUtf8Bytes(opaqueId));
  }
  if (!ethers.isHexString(salt, 32) || salt.toLowerCase() === ethers.ZeroHash) {
    throw new Error('Commitment salt must be a non-zero 32-byte hex string.');
  }
  const encoded = ethers.AbiCoder.defaultAbiCoder().encode(['string', 'bytes32'], [opaqueId, salt]);
  return ethers.keccak256(encoded);
}

export function isValidBytes32(value) {
  return ethers.isHexString(value, 32) && value !== ethers.ZeroHash;
}

export function isValidAddress(value) {
  return ethers.isAddress(value);
}

// ── Read-only contract calls ──────────────────────────────────────────────────

export async function fetchContractOwner() {
  const provider = getBrowserProvider();
  const contract = getReadOnlyContract(provider);
  const owner = await contract.owner();
  return ethers.getAddress(owner);
}

const NOT_REGISTERED_SELECTOR = '0xaba47339';

function isNotRegisteredError(err, isVerified) {
  if (!err) return false;
  if (parseBlockchainError(err) === CONTRACT_ERROR_MESSAGES.NotRegistered) {
    return true;
  }

  const revertData = err?.data || err?.info?.error?.data || err?.error?.data;
  if (
    typeof revertData === 'string' &&
    revertData.toLowerCase().startsWith(NOT_REGISTERED_SELECTOR)
  ) {
    return true;
  }

  // Some RPC providers strip custom-error revert data on eth_call (returning data: "0x").
  // getIdentity() only reverts on unregistered addresses (verifyIdentity() === false),
  // whereas upstream network/RPC failures in BrowserProvider produce data: null ("missing revert data").
  const msg = String(err?.shortMessage || err?.message || '').toLowerCase();
  if (
    isVerified === false &&
    err?.code === 'CALL_EXCEPTION' &&
    revertData === '0x' &&
    (!err?.errorName || err.errorName === 'NotRegistered') &&
    /execution reverted/.test(msg)
  ) {
    return true;
  }

  return false;
}

/**
 * Read-only verification and identity lookup for any Ethereum address on Sepolia.
 */
export async function inspectAddressIdentity(account) {
  if (!ethers.isAddress(account)) {
    throw new Error('Enter a valid Ethereum address (0x...).');
  }

  const normalized = ethers.getAddress(account);
  const provider = getBrowserProvider();
  const contract = getReadOnlyContract(provider);

  const isVerified = await contract.verifyIdentity(normalized);

  try {
    const [commitment, registeredAt, revoked] = await contract.getIdentity(normalized);
    return {
      address: normalized,
      registered: true,
      verified: Boolean(isVerified),
      commitment,
      registeredAt: Number(registeredAt),
      revoked: Boolean(revoked),
    };
  } catch (err) {
    if (isNotRegisteredError(err, Boolean(isVerified))) {
      return {
        address: normalized,
        registered: false,
        verified: false,
        commitment: null,
        registeredAt: null,
        revoked: false,
      };
    }
    throw err;
  }
}

// ── State-changing contract calls ─────────────────────────────────────────────

export async function submitRegisterIdentity(commitment) {
  if (!isValidBytes32(commitment)) {
    throw new Error('Commitment must be a non-zero 32-byte hex string (0x followed by 64 hex characters).');
  }
  const contract = await getSignerContract();
  return contract.registerIdentity(commitment);
}

/**
 * Updates the caller's existing identity commitment.
 * The wallet that owns the identity must sign this transaction.
 * The contract enforces that the wallet is registered and not revoked.
 */
export async function submitUpdateIdentity(newCommitment) {
  if (!isValidBytes32(newCommitment)) {
    throw new Error('New commitment must be a non-zero 32-byte hex string (0x followed by 64 hex characters).');
  }
  const contract = await getSignerContract();
  return contract.updateIdentity(newCommitment);
}

export async function submitRevokeIdentity(account) {
  if (!ethers.isAddress(account)) {
    throw new Error('Enter a valid Ethereum address (0x...) to revoke.');
  }
  const contract = await getSignerContract();
  return contract.revokeIdentity(ethers.getAddress(account));
}

// ── Off-chain challenge signing & Identity Verification Engine ────────────────

/**
 * Signs an EIP-191 challenge message using the currently connected MetaMask account.
 * No gas or on-chain transaction is required.
 */
export async function signChallengeMessage(message) {
  if (typeof message !== 'string' || !message) {
    throw new Error('Challenge message is required for signing.');
  }
  const provider = getBrowserProvider();
  const signer = await provider.getSigner();
  const address = ethers.getAddress(await signer.getAddress());
  const signature = await signer.signMessage(message);
  return { address, signature };
}

/**
 * Phase 3 Identity Verification Engine:
 * Compares the expected commitment derived from the authenticated user's DID
 * against the on-chain IdentityRegistry V2 record for their linked wallet.
 */
export async function verifyLinkedIdentityOnChain({
  identityId,
  walletAddress,
  salt = null,
  expectedCommitmentOverride = null,
}) {
  if (!identityId) {
    return {
      status: 'MISSING_DID',
      verified: false,
      expectedCommitment: null,
      onChain: null,
      message: 'No AegisChain DID found for this account.',
    };
  }

  const expectedCommitment = expectedCommitmentOverride || hashOpaqueIdToCommitment(identityId, salt);

  if (!walletAddress || !ethers.isAddress(walletAddress)) {
    return {
      status: 'WALLET_NOT_LINKED',
      verified: false,
      expectedCommitment,
      onChain: null,
      message: 'Link an Ethereum wallet to your AegisChain account to verify your on-chain identity.',
    };
  }

  const normalizedWallet = ethers.getAddress(walletAddress);
  const onChain = await inspectAddressIdentity(normalizedWallet);

  if (!onChain.registered) {
    return {
      status: 'NOT_REGISTERED',
      verified: false,
      expectedCommitment,
      onChain,
      message: 'Linked wallet has no identity commitment registered on IdentityRegistry V2.',
    };
  }

  if (onChain.revoked) {
    return {
      status: 'REVOKED',
      verified: false,
      expectedCommitment,
      onChain,
      message: 'Linked wallet identity has been permanently revoked on-chain.',
    };
  }

  const normalizedExpected = String(expectedCommitment ?? '').trim().toLowerCase();
  const normalizedActual = String(onChain.commitment ?? '').trim().toLowerCase();
  const commitmentMatches =
    normalizedExpected.length === 66 &&
    normalizedActual.length === 66 &&
    normalizedActual === normalizedExpected;

  if (!commitmentMatches) {
    return {
      status: 'COMMITMENT_MISMATCH',
      verified: false,
      expectedCommitment,
      onChain,
      message: 'On-chain commitment for the linked wallet does not match your AegisChain DID.',
    };
  }

  return {
    status: 'VERIFIED',
    verified: true,
    expectedCommitment,
    onChain,
    message: 'On-chain identity verified: linked wallet commitment matches your AegisChain DID.',
  };
}

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  IDENTITY_REGISTRY_ADDRESS,
  IDENTITY_REGISTRY_ADDRESS_V1,
  SEPOLIA_CHAIN_ID,
  connectWallet,
  fetchContractOwner,
  generateRandomSalt,
  getWalletState,
  hashOpaqueIdToCommitment,
  inspectAddressIdentity,
  isMetaMaskAvailable,
  isValidAddress,
  isValidBytes32,
  parseBlockchainError,
  signChallengeMessage,
  submitRegisterIdentity,
  submitRevokeIdentity,
  submitUpdateIdentity,
  switchToSepolia,
  verifyLinkedIdentityOnChain,
} from '../services/blockchainService.js';
import { walletService } from '../services/walletService.js';
import Alert from './Alert.jsx';
import Button from './Button.jsx';
import CopyButton from './CopyButton.jsx';
import TextField from './TextField.jsx';

// Helper: Etherscan tx link
function EtherscanLink({ txHash }) {
  if (!txHash) return null;
  return (
    <>
      {' '}
      <a href={`https://sepolia.etherscan.io/tx/${txHash}`} target="_blank" rel="noreferrer">
        View on Etherscan
      </a>
    </>
  );
}

export default function BlockchainRegistry({ userIdentityId, linkedWalletAddress, onWalletLinked }) {
  const [wallet, setWallet]               = useState(null);
  const [contractOwner, setContractOwner] = useState(null);
  const [connecting, setConnecting]       = useState(false);
  const [switching, setSwitching]         = useState(false);
  const [walletError, setWalletError]     = useState('');

  // Wallet linking (Phase 3)
  const [linkStatus, setLinkStatus]         = useState(null);

  // Verification engine (Phase 3)
  const [engineResult, setEngineResult]     = useState(null);
  const [engineLoading, setEngineLoading]   = useState(false);
  const [engineError, setEngineError]       = useState('');
  const engineRequestIdRef                  = useRef(0);

  // Register panel
  const [commitmentInput, setCommitmentInput]   = useState('');
  const [pendingRegisterSalt, setPendingRegisterSalt] = useState(null);
  const [registerStatus, setRegisterStatus]     = useState(null);

  // Update panel
  const [updateInput, setUpdateInput]           = useState('');
  const [pendingUpdateSalt, setPendingUpdateSalt] = useState(null);
  const [updateStatus, setUpdateStatus]         = useState(null);

  // Persisted salt for verification engine
  const [persistedSalt, setPersistedSalt]       = useState(null);
  const [saltLoaded, setSaltLoaded]             = useState(false);

  // Verify & inspect panel
  const [lookupAddress, setLookupAddress]       = useState('');
  const [lookupResult, setLookupResult]         = useState(null);
  const [lookupLoading, setLookupLoading]       = useState(false);
  const [lookupError, setLookupError]           = useState('');

  // Revoke panel (owner only)
  const [revokeAddress, setRevokeAddress]       = useState('');
  const [revokeStatus, setRevokeStatus]         = useState(null);

  const metaMaskAvailable = isMetaMaskAvailable();
  const isOwner = Boolean(
    wallet?.isSepolia &&
    wallet?.address &&
    contractOwner &&
    wallet.address.toLowerCase() === contractOwner.toLowerCase()
  );

  // ── Context loader ──────────────────────────────────────────────────────────

  useEffect(() => {
    let active = true;
    if (!userIdentityId) {
      setPersistedSalt(null);
      setSaltLoaded(true);
      return undefined;
    }
    setSaltLoaded(false);
    walletService
      .getCommitmentSalt()
      .then((data) => {
        if (!active) return;
        setPersistedSalt(data?.salt || null);
      })
      .catch(() => {
        if (!active) return;
        setPersistedSalt(null);
      })
      .finally(() => {
        if (active) setSaltLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [userIdentityId]);

  const runVerificationEngine = useCallback(async (saltOverride = undefined) => {
    const requestId = ++engineRequestIdRef.current;
    if (!linkedWalletAddress || !wallet?.isSepolia) {
      setEngineResult(null);
      return;
    }
    setEngineLoading(true);
    setEngineError('');
    try {
      const activeSalt = saltOverride !== undefined ? saltOverride : persistedSalt;
      const result = await verifyLinkedIdentityOnChain({
        identityId: userIdentityId,
        walletAddress: linkedWalletAddress,
        salt: activeSalt,
      });
      if (requestId !== engineRequestIdRef.current) return;
      setEngineResult(result);
    } catch (err) {
      if (requestId !== engineRequestIdRef.current) return;
      setEngineError(parseBlockchainError(err));
    } finally {
      if (requestId === engineRequestIdRef.current) {
        setEngineLoading(false);
      }
    }
  }, [linkedWalletAddress, persistedSalt, userIdentityId, wallet?.isSepolia]);

  const loadSepoliaContext = useCallback(async (walletState) => {
    if (!walletState?.isSepolia) {
      setContractOwner(null);
      setLookupResult(null);
      setEngineResult(null);
      return;
    }
    try {
      const owner = await fetchContractOwner();
      setContractOwner(owner);
    } catch {
      setContractOwner(null);
    }

    setLookupLoading(true);
    setLookupError('');
    try {
      const details = await inspectAddressIdentity(walletState.address);
      setLookupResult(details);
    } catch (err) {
      setLookupError(parseBlockchainError(err));
    } finally {
      setLookupLoading(false);
    }
  }, []);

  useEffect(() => {
    if (wallet?.isSepolia && linkedWalletAddress && saltLoaded) {
      runVerificationEngine();
    } else if (!wallet?.isSepolia || !linkedWalletAddress) {
      setEngineResult(null);
    }
  }, [wallet?.isSepolia, linkedWalletAddress, saltLoaded, runVerificationEngine]);

  // ── MetaMask event listeners ────────────────────────────────────────────────

  useEffect(() => {
    if (!metaMaskAvailable) return undefined;

    let active = true;
    getWalletState()
      .then((state) => {
        if (!active || !state) return;
        setWallet(state);
        setLookupAddress((prev) => prev || state.address);
        loadSepoliaContext(state);
      })
      .catch(() => {});

    const handleAccountsChanged = async () => {
      try {
        const state = await getWalletState();
        if (!active) return;
        setWallet(state);
        setRegisterStatus(null);
        setUpdateStatus(null);
        setRevokeStatus(null);
        if (state) {
          setLookupAddress(state.address);
          loadSepoliaContext(state);
        } else {
          setContractOwner(null);
          setLookupResult(null);
        }
      } catch {
        if (active) setWallet(null);
      }
    };

    const handleChainChanged = async () => {
      try {
        const state = await getWalletState();
        if (!active) return;
        setWallet(state);
        setWalletError('');
        if (state) loadSepoliaContext(state);
      } catch {
        if (active) setWallet(null);
      }
    };

    window.ethereum.on?.('accountsChanged', handleAccountsChanged);
    window.ethereum.on?.('chainChanged', handleChainChanged);
    return () => {
      active = false;
      window.ethereum.removeListener?.('accountsChanged', handleAccountsChanged);
      window.ethereum.removeListener?.('chainChanged', handleChainChanged);
    };
  }, [metaMaskAvailable, loadSepoliaContext]);

  // ── Wallet actions ──────────────────────────────────────────────────────────

  async function handleConnect() {
    setWalletError('');
    setConnecting(true);
    try {
      const state = await connectWallet();
      setWallet(state);
      setLookupAddress(state.address);
      await loadSepoliaContext(state);
    } catch (err) {
      setWalletError(parseBlockchainError(err));
    } finally {
      setConnecting(false);
    }
  }

  async function handleSwitchSepolia() {
    setWalletError('');
    setSwitching(true);
    try {
      await switchToSepolia();
      const state = await getWalletState();
      setWallet(state);
      if (state) await loadSepoliaContext(state);
    } catch (err) {
      setWalletError(parseBlockchainError(err));
    } finally {
      setSwitching(false);
    }
  }

  async function handleLinkWallet() {
    if (!wallet?.address) return;
    setLinkStatus({ type: 'pending', message: 'Requesting verification challenge from server...' });
    try {
      const challenge = await walletService.requestChallenge(wallet.address);
      setLinkStatus({ type: 'pending', message: 'Waiting for MetaMask signature (no gas required)...' });
      const { signature } = await signChallengeMessage(challenge.message);
      setLinkStatus({ type: 'pending', message: 'Verifying signature on AegisChain server...' });
      await walletService.verifyChallenge({ challengeId: challenge.challengeId, signature });
      await onWalletLinked?.();
      setLinkStatus({ type: 'success', message: `Wallet ${wallet.address} verified and linked to your AegisChain DID.` });
    } catch (err) {
      setLinkStatus({ type: 'error', message: parseBlockchainError(err) });
    }
  }

  // ── Commitment helpers ──────────────────────────────────────────────────────

  function handleGenerateCommitment() {
    if (!userIdentityId) return;
    const newSalt = generateRandomSalt();
    setPendingRegisterSalt(newSalt);
    setCommitmentInput(hashOpaqueIdToCommitment(userIdentityId, newSalt));
    setRegisterStatus(null);
  }

  function handleGenerateUpdateCommitment() {
    if (!userIdentityId) return;
    const newSalt = generateRandomSalt();
    setPendingUpdateSalt(newSalt);
    setUpdateInput(hashOpaqueIdToCommitment(userIdentityId, newSalt));
    setUpdateStatus(null);
  }

  // ── Register ────────────────────────────────────────────────────────────────

  async function handleRegister(e) {
    e.preventDefault();
    const trimmed = commitmentInput.trim();
    if (!isValidBytes32(trimmed)) {
      setRegisterStatus({ type: 'error', message: 'Enter a valid non-zero bytes32 hex value (0x followed by 64 hex characters).' });
      return;
    }
    setRegisterStatus({ type: 'pending', message: 'Waiting for MetaMask wallet confirmation...' });
    try {
      const tx = await submitRegisterIdentity(trimmed);
      setRegisterStatus({ type: 'pending', message: 'Transaction submitted. Waiting for Sepolia block confirmation...', txHash: tx.hash });
      await tx.wait();

      let nextSalt = persistedSalt;
      if (
        pendingRegisterSalt &&
        hashOpaqueIdToCommitment(userIdentityId, pendingRegisterSalt).toLowerCase() === trimmed.toLowerCase()
      ) {
        const saved = await walletService.saveCommitmentSalt(pendingRegisterSalt);
        nextSalt = saved.salt;
        setPersistedSalt(nextSalt);
        setPendingRegisterSalt(null);
      }

      setRegisterStatus({ type: 'success', message: 'Randomized identity commitment registered on Ethereum Sepolia.', txHash: tx.hash });
      if (wallet?.address) {
        const details = await inspectAddressIdentity(wallet.address);
        setLookupResult(details);
        setLookupAddress(wallet.address);
      }
      await onWalletLinked?.();
      await runVerificationEngine(nextSalt);
    } catch (err) {
      setRegisterStatus({ type: 'error', message: parseBlockchainError(err) });
    }
  }

  // ── Update ──────────────────────────────────────────────────────────────────

  async function handleUpdate(e) {
    e.preventDefault();
    const trimmed = updateInput.trim();
    if (!isValidBytes32(trimmed)) {
      setUpdateStatus({ type: 'error', message: 'Enter a valid non-zero bytes32 hex value (0x followed by 64 hex characters).' });
      return;
    }
    if (!linkedWalletAddress) {
      setUpdateStatus({ type: 'error', message: 'Link your MetaMask wallet to your AegisChain account before rotating your commitment.' });
      return;
    }
    if (wallet?.address?.toLowerCase() !== linkedWalletAddress.toLowerCase()) {
      setUpdateStatus({
        type: 'error',
        message: `Switch MetaMask to your linked wallet (${linkedWalletAddress}) to rotate your commitment.`,
      });
      return;
    }
    // UX guard: block if unregistered or revoked (contract is the security authority)
    if (lookupResult?.address?.toLowerCase() === wallet?.address?.toLowerCase()) {
      if (!lookupResult.registered) {
        setUpdateStatus({ type: 'error', message: 'Your wallet has no registered on-chain identity. Register first.' });
        return;
      }
      if (lookupResult.revoked) {
        setUpdateStatus({ type: 'error', message: 'Your identity has been revoked. Updates are not permitted.' });
        return;
      }
    }
    setUpdateStatus({ type: 'pending', message: 'Waiting for MetaMask wallet confirmation...' });
    try {
      const tx = await submitUpdateIdentity(trimmed);
      setUpdateStatus({ type: 'pending', message: 'Update transaction submitted. Waiting for Sepolia block confirmation...', txHash: tx.hash });
      await tx.wait();

      let nextSalt = persistedSalt;
      if (
        pendingUpdateSalt &&
        hashOpaqueIdToCommitment(userIdentityId, pendingUpdateSalt).toLowerCase() === trimmed.toLowerCase()
      ) {
        const saved = await walletService.saveCommitmentSalt(pendingUpdateSalt);
        nextSalt = saved.salt;
        setPersistedSalt(nextSalt);
        setPendingUpdateSalt(null);
      }

      setUpdateStatus({ type: 'success', message: 'Randomized identity commitment updated on Ethereum Sepolia. Your DID and original registration timestamp are preserved.', txHash: tx.hash });
      if (wallet?.address) {
        const details = await inspectAddressIdentity(wallet.address);
        setLookupResult(details);
        setLookupAddress(wallet.address);
      }
      await onWalletLinked?.();
      await runVerificationEngine(nextSalt);
    } catch (err) {
      setUpdateStatus({ type: 'error', message: parseBlockchainError(err) });
    }
  }

  // ── Inspect ─────────────────────────────────────────────────────────────────

  async function handleInspect(e) {
    e.preventDefault();
    const target = lookupAddress.trim();
    if (!isValidAddress(target)) {
      setLookupError('Enter a valid Ethereum address (0x...).');
      return;
    }
    setLookupError('');
    setLookupLoading(true);
    try {
      const details = await inspectAddressIdentity(target);
      setLookupResult(details);
    } catch (err) {
      setLookupError(parseBlockchainError(err));
    } finally {
      setLookupLoading(false);
    }
  }

  // ── Revoke (owner only) ─────────────────────────────────────────────────────

  async function handleRevoke(e) {
    e.preventDefault();
    const target = revokeAddress.trim();
    if (!isValidAddress(target)) {
      setRevokeStatus({ type: 'error', message: 'Enter a valid Ethereum address (0x...) to revoke.' });
      return;
    }
    setRevokeStatus({ type: 'pending', message: 'Waiting for MetaMask wallet confirmation...' });
    try {
      const tx = await submitRevokeIdentity(target);
      setRevokeStatus({ type: 'pending', message: 'Revocation submitted. Waiting for Sepolia confirmation...', txHash: tx.hash });
      await tx.wait();
      setRevokeStatus({ type: 'success', message: `Identity permanently revoked for ${target}.`, txHash: tx.hash });
      if (lookupResult?.address?.toLowerCase() === target.toLowerCase()) {
        const details = await inspectAddressIdentity(target);
        setLookupResult(details);
      }
      await runVerificationEngine();
    } catch (err) {
      setRevokeStatus({ type: 'error', message: parseBlockchainError(err) });
    }
  }

  // ── Derived state ───────────────────────────────────────────────────────────

  const registerBusy = registerStatus?.type === 'pending';
  const updateBusy   = updateStatus?.type === 'pending';
  const revokeBusy   = revokeStatus?.type === 'pending';
  const linkBusy     = linkStatus?.type === 'pending';

  const walletMatchesLinked = Boolean(
    wallet?.address &&
    linkedWalletAddress &&
    wallet.address.toLowerCase() === linkedWalletAddress.toLowerCase()
  );

  // Show Update panel only when wallet identity is registered and not revoked
  const walletIsRegisteredAndActive =
    lookupResult &&
    lookupResult.address?.toLowerCase() === wallet?.address?.toLowerCase() &&
    lookupResult.registered &&
    !lookupResult.revoked;

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <section className="card card--lg chain-card" aria-labelledby="chain-heading">
      {/* Header */}
      <div className="chain-card__head">
        <div>
          <span className="badge">ETHEREUM SEPOLIA • CHAIN ID {SEPOLIA_CHAIN_ID}</span>
          <h2 id="chain-heading">ON-CHAIN IDENTITY REGISTRY</h2>
        </div>
        {!wallet ? (
          <Button type="button" variant="yellow" onClick={handleConnect} disabled={!metaMaskAvailable || connecting}>
            {connecting ? 'CONNECTING...' : 'CONNECT WALLET'}
          </Button>
        ) : (
          <div className="chain-wallet-pills">
            <span className="pill">{wallet.isSepolia ? 'SEPOLIA' : 'WRONG NETWORK'}</span>
            {isOwner && <span className="pill pill--white">CONTRACT OWNER</span>}
          </div>
        )}
      </div>

      {/* Info note */}
      <p className="muted chain-card__note">
        Contract (v2): <code>{IDENTITY_REGISTRY_ADDRESS}</code> &nbsp;|&nbsp; v1 (read-only history):{' '}
        <code>{IDENTITY_REGISTRY_ADDRESS_V1}</code>. Registration, updates, and revocation are on-chain
        transactions requiring <strong>SepoliaETH</strong> for gas. Verification and reading details
        are <strong>read-only</strong> (no gas). Never store personal information or passwords
        on-chain—only a public <code>bytes32</code> commitment hash.
      </p>

      {/* MetaMask alert */}
      {!metaMaskAvailable && (
        <Alert type="error" title="MetaMask not detected">
          Install or unlock the MetaMask browser extension, then reload this page.
        </Alert>
      )}

      {walletError && <Alert type="error" title="Wallet error">{walletError}</Alert>}

      {/* Wallet info */}
      {wallet && (
        <div className="chain-wallet-box">
          <dl className="details chain-wallet-box__grid">
            <div>
              <dt>Connected Wallet</dt>
              <dd className="chain-mono wrap"><code>{wallet.address}</code></dd>
            </div>
            <div>
              <dt>Network</dt>
              <dd>{wallet.networkName}</dd>
            </div>
            <div>
              <dt>Linked Account Wallet</dt>
              <dd className="chain-mono wrap">
                {linkedWalletAddress ? <code>{linkedWalletAddress}</code> : 'Not Linked'}
              </dd>
            </div>
          </dl>
          <CopyButton value={wallet.address} />
        </div>
      )}

      {/* Phase 3: Wallet Linking (off-chain signature) */}
      {wallet && (
        <div className="card chain-panel chain-panel--full">
          <h3>Link Wallet to AegisChain DID</h3>
          {!linkedWalletAddress ? (
            <>
              <p className="muted chain-panel__desc">
                Cryptographically prove ownership of <code>{wallet.address}</code> by signing a
                single-use server challenge in MetaMask. No gas or on-chain transaction required.
              </p>
              <div className="chain-panel__actions">
                <Button type="button" variant="yellow" size="sm" onClick={handleLinkWallet} disabled={linkBusy}>
                  {linkBusy ? 'VERIFYING SIGNATURE...' : 'LINK WALLET TO AEGISCHAIN ID'}
                </Button>
              </div>
            </>
          ) : (
            <p className="muted chain-panel__desc">
              {walletMatchesLinked
                ? 'Your connected MetaMask wallet is verified and linked to this AegisChain account.'
                : `This AegisChain account is linked to ${linkedWalletAddress}. Switch MetaMask to that account to manage its on-chain identity.`}
            </p>
          )}
          {linkStatus && (
            <Alert
              type={linkStatus.type === 'error' ? 'error' : 'success'}
              title={
                linkStatus.type === 'pending'
                  ? 'Verification Pending'
                  : linkStatus.type === 'success'
                    ? 'Wallet Linked'
                    : 'Wallet Linking Failed'
              }
            >
              {linkStatus.message}
            </Alert>
          )}
        </div>
      )}

      {/* Wrong network banner */}
      {wallet && !wallet.isSepolia && (
        <div className="chain-wrong-net">
          <Alert type="error" title="Switch to Ethereum Sepolia">
            Your wallet is on <strong>{wallet.networkName}</strong>. This contract requires{' '}
            <strong>Ethereum Sepolia (Chain ID {SEPOLIA_CHAIN_ID})</strong>. Open MetaMask, enable{' '}
            <em>Show test networks</em> if needed, and select <strong>Sepolia</strong>—or click below.
          </Alert>
          <Button type="button" variant="yellow" size="sm" onClick={handleSwitchSepolia} disabled={switching}>
            {switching ? 'SWITCHING...' : 'SWITCH TO SEPOLIA'}
          </Button>
        </div>
      )}

      {wallet && wallet.isSepolia && (
        <div className="chain-grid">

          {/* ── Phase 3: Identity Verification Engine ─────────────────────── */}
          <div className="card chain-panel chain-panel--full">
            <h3>Identity Verification Engine</h3>
            <p className="muted chain-panel__desc">
              Verifies your AegisChain DID against your linked wallet&apos;s on-chain commitment on
              IdentityRegistry V2 (read-only, no gas).
            </p>
            {!linkedWalletAddress ? (
              <Alert type="error" title="Wallet Not Linked">
                Link your Ethereum wallet above to run end-to-end DID verification.
              </Alert>
            ) : (
              <>
                <div className="chain-panel__actions">
                  <Button type="button" variant="white" size="sm" onClick={runVerificationEngine} disabled={engineLoading}>
                    {engineLoading ? 'VERIFYING...' : 'RUN VERIFICATION ENGINE'}
                  </Button>
                </div>
                {engineError && <Alert type="error" title="Verification Error">{engineError}</Alert>}
                {engineResult && (
                  <div className="chain-result">
                    <div className="chain-result__status">
                      <span className="label">Engine Status</span>
                      <span className="pill">{engineResult.status}</span>
                    </div>
                    <p className="muted chain-panel__desc">{engineResult.message}</p>
                    <dl className="details chain-result__details">
                      <div><dt>Linked Wallet</dt><dd className="wrap"><code>{linkedWalletAddress}</code></dd></div>
                      <div><dt>Expected DID Commitment</dt><dd className="wrap"><code>{engineResult.expectedCommitment}</code></dd></div>
                      {engineResult.onChain?.registered && (
                        <>
                          <div><dt>On-Chain Commitment</dt><dd className="wrap"><code>{engineResult.onChain.commitment}</code></dd></div>
                          <div><dt>Revoked</dt><dd>{engineResult.onChain.revoked ? 'Yes (permanent)' : 'No'}</dd></div>
                        </>
                      )}
                    </dl>
                  </div>
                )}
              </>
            )}
          </div>

          {/* ── Register ─────────────────────────────────────────────────── */}
          <form className="card chain-panel" onSubmit={handleRegister}>
            <h3>Register Identity Commitment</h3>
            <p className="muted chain-panel__desc">
              Generate a randomized <code>bytes32</code> commitment from your AegisChain DID and a
              secure 32-byte salt, or enter one manually (once per address). Requires SepoliaETH.
            </p>
            <TextField
              id="chain-commitment"
              label="Commitment (bytes32)"
              placeholder="0x..."
              value={commitmentInput}
              onChange={(e) => setCommitmentInput(e.target.value)}
              disabled={registerBusy}
            />
            <div className="chain-panel__actions">
              <Button type="button" variant="white" size="sm" onClick={handleGenerateCommitment}
                disabled={registerBusy || !userIdentityId}>
                HASH AEGISCHAIN ID
              </Button>
              <Button type="submit" variant="yellow" size="sm" disabled={registerBusy}>
                {registerBusy ? 'PENDING...' : 'REGISTER COMMITMENT'}
              </Button>
            </div>
            {registerStatus && (
              <Alert
                type={registerStatus.type === 'error' ? 'error' : 'success'}
                title={registerStatus.type === 'pending' ? 'Transaction Pending' : registerStatus.type === 'success' ? 'Registered' : 'Registration Failed'}
              >
                {registerStatus.message}<EtherscanLink txHash={registerStatus.txHash} />
              </Alert>
            )}
          </form>

          {/* ── Verify & Inspect ─────────────────────────────────────────── */}
          <form className="card chain-panel" onSubmit={handleInspect}>
            <h3>Verify &amp; Read Identity</h3>
            <p className="muted chain-panel__desc">
              Read-only lookup on Sepolia. Calls <code>verifyIdentity</code> and <code>getIdentity</code>—no gas cost.
            </p>
            <TextField
              id="chain-lookup-address"
              label="Ethereum Address"
              placeholder="0x..."
              value={lookupAddress}
              onChange={(e) => setLookupAddress(e.target.value)}
              disabled={lookupLoading}
            />
            <div className="chain-panel__actions">
              <Button type="button" variant="white" size="sm" onClick={() => setLookupAddress(wallet.address)} disabled={lookupLoading}>
                USE MY WALLET
              </Button>
              <Button type="submit" size="sm" disabled={lookupLoading}>
                {lookupLoading ? 'CHECKING...' : 'VERIFY ADDRESS'}
              </Button>
            </div>
            {lookupError && <Alert type="error" title="Lookup Failed">{lookupError}</Alert>}
            {lookupResult && (
              <div className="chain-result">
                <div className="chain-result__status">
                  <span className="label">Verification Status</span>
                  <span className="pill">
                    {lookupResult.verified ? 'VERIFIED (ACTIVE)' : lookupResult.revoked ? 'REVOKED' : 'NOT REGISTERED'}
                  </span>
                </div>
                {lookupResult.registered ? (
                  <dl className="details chain-result__details">
                    <div><dt>Address</dt><dd className="wrap"><code>{lookupResult.address}</code></dd></div>
                    <div><dt>Commitment (bytes32)</dt><dd className="wrap"><code>{lookupResult.commitment}</code></dd></div>
                    <div><dt>Registered At</dt><dd>{new Date(lookupResult.registeredAt * 1000).toLocaleString()}</dd></div>
                    <div><dt>Revoked</dt><dd>{lookupResult.revoked ? 'Yes (permanent)' : 'No'}</dd></div>
                  </dl>
                ) : (
                  <p className="muted chain-result__empty">
                    No identity commitment is registered for <code>{lookupResult.address}</code>.
                  </p>
                )}
              </div>
            )}
          </form>

          {/* ── Update (only when wallet identity is registered & active) ── */}
          {walletIsRegisteredAndActive && (
            <form className="card chain-panel chain-panel--full" onSubmit={handleUpdate}>
              <h3>Update Identity Commitment</h3>
              <p className="muted chain-panel__desc">
                Generating a new commitment creates a fresh randomized <code>bytes32</code> commitment
                for your <strong>same AegisChain DID</strong> using a new 32-byte salt. Your original
                registration timestamp is preserved. Only your linked wallet can rotate this commitment.
                Requires SepoliaETH.
              </p>
              {lookupResult && (
                <div className="chain-result chain-result--compact">
                  <span className="label">Current Commitment</span>
                  <code className="wrap">{lookupResult.commitment}</code>
                </div>
              )}
              <TextField
                id="chain-update-commitment"
                label="New Commitment (bytes32)"
                placeholder="0x..."
                value={updateInput}
                onChange={(e) => setUpdateInput(e.target.value)}
                disabled={updateBusy}
              />
              <div className="chain-panel__actions">
                <Button type="button" variant="white" size="sm" onClick={handleGenerateUpdateCommitment}
                  disabled={updateBusy || !userIdentityId}>
                  HASH AEGISCHAIN ID
                </Button>
                <Button type="submit" variant="yellow" size="sm" disabled={updateBusy}>
                  {updateBusy ? 'PENDING...' : 'UPDATE COMMITMENT'}
                </Button>
              </div>
              {updateStatus && (
                <Alert
                  type={updateStatus.type === 'error' ? 'error' : 'success'}
                  title={updateStatus.type === 'pending' ? 'Transaction Pending' : updateStatus.type === 'success' ? 'Commitment Updated' : 'Update Failed'}
                >
                  {updateStatus.message}<EtherscanLink txHash={updateStatus.txHash} />
                </Alert>
              )}
            </form>
          )}

          {/* ── Revoke (owner only) ───────────────────────────────────────── */}
          {isOwner && (
            <form className="card card--yellow chain-panel chain-panel--full" onSubmit={handleRevoke}>
              <h3>Owner Action: Revoke Identity</h3>
              <p className="chain-panel__desc">
                Visible only to the contract owner (<code>{contractOwner}</code>). Revocation is permanent
                and requires SepoliaETH.
              </p>
              <TextField
                id="chain-revoke-address"
                label="Target Ethereum Address to Revoke"
                placeholder="0x..."
                value={revokeAddress}
                onChange={(e) => setRevokeAddress(e.target.value)}
                disabled={revokeBusy}
              />
              <div className="chain-panel__actions">
                {lookupResult?.registered && !lookupResult?.revoked && (
                  <Button type="button" variant="white" size="sm"
                    onClick={() => setRevokeAddress(lookupResult.address)} disabled={revokeBusy}>
                    USE INSPECTED ADDRESS
                  </Button>
                )}
                <Button type="submit" size="sm" disabled={revokeBusy}>
                  {revokeBusy ? 'REVOKING...' : 'REVOKE IDENTITY'}
                </Button>
              </div>
              {revokeStatus && (
                <Alert
                  type={revokeStatus.type === 'error' ? 'error' : 'success'}
                  title={revokeStatus.type === 'pending' ? 'Transaction Pending' : revokeStatus.type === 'success' ? 'Revoked' : 'Revocation Failed'}
                >
                  {revokeStatus.message}<EtherscanLink txHash={revokeStatus.txHash} />
                </Alert>
              )}
            </form>
          )}
        </div>
      )}
    </section>
  );
}

import { useCallback, useEffect, useState } from 'react';
import {
  IDENTITY_REGISTRY_ADDRESS,
  SEPOLIA_CHAIN_ID,
  connectWallet,
  fetchContractOwner,
  getWalletState,
  hashOpaqueIdToCommitment,
  inspectAddressIdentity,
  isMetaMaskAvailable,
  isValidAddress,
  isValidBytes32,
  parseBlockchainError,
  submitRegisterIdentity,
  submitRevokeIdentity,
  switchToSepolia,
} from '../services/blockchainService.js';
import Alert from './Alert.jsx';
import Button from './Button.jsx';
import CopyButton from './CopyButton.jsx';
import TextField from './TextField.jsx';

export default function BlockchainRegistry({ userIdentityId }) {
  const [wallet, setWallet] = useState(null);
  const [contractOwner, setContractOwner] = useState(null);
  const [connecting, setConnecting] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [walletError, setWalletError] = useState('');

  const [commitmentInput, setCommitmentInput] = useState('');
  const [registerStatus, setRegisterStatus] = useState(null); // { type: 'pending' | 'success' | 'error', message, txHash }

  const [lookupAddress, setLookupAddress] = useState('');
  const [lookupResult, setLookupResult] = useState(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState('');

  const [revokeAddress, setRevokeAddress] = useState('');
  const [revokeStatus, setRevokeStatus] = useState(null);

  const metaMaskAvailable = isMetaMaskAvailable();
  const isOwner = Boolean(
    wallet?.isSepolia &&
      wallet?.address &&
      contractOwner &&
      wallet.address.toLowerCase() === contractOwner.toLowerCase()
  );

  const loadSepoliaContext = useCallback(async (walletState) => {
    if (!walletState?.isSepolia) {
      setContractOwner(null);
      setLookupResult(null);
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

  // Sync with already-connected MetaMask session and subscribe to account/network changes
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

  function handleGenerateCommitment() {
    if (!userIdentityId) return;
    setCommitmentInput(hashOpaqueIdToCommitment(userIdentityId));
    setRegisterStatus(null);
  }

  async function handleRegister(e) {
    e.preventDefault();
    const trimmed = commitmentInput.trim();
    if (!isValidBytes32(trimmed)) {
      setRegisterStatus({
        type: 'error',
        message: 'Enter a valid non-zero bytes32 hex value (0x followed by 64 hex characters).',
      });
      return;
    }

    setRegisterStatus({
      type: 'pending',
      message: 'Waiting for MetaMask wallet confirmation...',
    });

    try {
      const tx = await submitRegisterIdentity(trimmed);
      setRegisterStatus({
        type: 'pending',
        message: 'Transaction submitted. Waiting for Ethereum Sepolia block confirmation...',
        txHash: tx.hash,
      });

      await tx.wait();
      setRegisterStatus({
        type: 'success',
        message: 'Identity commitment registered on Ethereum Sepolia.',
        txHash: tx.hash,
      });

      if (wallet?.address) {
        setLookupAddress(wallet.address);
        const details = await inspectAddressIdentity(wallet.address);
        setLookupResult(details);
      }
    } catch (err) {
      setRegisterStatus({
        type: 'error',
        message: parseBlockchainError(err),
      });
    }
  }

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

  async function handleRevoke(e) {
    e.preventDefault();
    const target = revokeAddress.trim();
    if (!isValidAddress(target)) {
      setRevokeStatus({
        type: 'error',
        message: 'Enter a valid Ethereum address (0x...) to revoke.',
      });
      return;
    }

    setRevokeStatus({
      type: 'pending',
      message: 'Waiting for MetaMask wallet confirmation...',
    });

    try {
      const tx = await submitRevokeIdentity(target);
      setRevokeStatus({
        type: 'pending',
        message: 'Revocation transaction submitted. Waiting for Sepolia confirmation...',
        txHash: tx.hash,
      });

      await tx.wait();
      setRevokeStatus({
        type: 'success',
        message: `Identity permanently revoked for ${target}.`,
        txHash: tx.hash,
      });

      if (lookupResult?.address?.toLowerCase() === target.toLowerCase()) {
        const details = await inspectAddressIdentity(target);
        setLookupResult(details);
      }
    } catch (err) {
      setRevokeStatus({
        type: 'error',
        message: parseBlockchainError(err),
      });
    }
  }

  const registerBusy = registerStatus?.type === 'pending';
  const revokeBusy = revokeStatus?.type === 'pending';

  return (
    <section className="card card--lg chain-card" aria-labelledby="chain-heading">
      <div className="chain-card__head">
        <div>
          <span className="badge">ETHEREUM SEPOLIA • CHAIN ID {SEPOLIA_CHAIN_ID}</span>
          <h2 id="chain-heading">ON-CHAIN IDENTITY REGISTRY</h2>
        </div>

        {!wallet ? (
          <Button
            type="button"
            variant="yellow"
            onClick={handleConnect}
            disabled={!metaMaskAvailable || connecting}
          >
            {connecting ? 'CONNECTING...' : 'CONNECT WALLET'}
          </Button>
        ) : (
          <div className="chain-wallet-pills">
            <span className="pill">{wallet.isSepolia ? 'SEPOLIA' : 'WRONG NETWORK'}</span>
            {isOwner && <span className="pill pill--white">CONTRACT OWNER</span>}
          </div>
        )}
      </div>

      <p className="muted chain-card__note">
        Contract: <code>{IDENTITY_REGISTRY_ADDRESS}</code>. Registration and revocation are on-chain
        transactions that require <strong>SepoliaETH</strong> for gas. Verifying an address and reading
        identity details are <strong>read-only</strong> calls (no gas required). Never store personal
        information or passwords on-chain—only a public <code>bytes32</code> commitment hash is stored.
      </p>

      {!metaMaskAvailable && (
        <Alert type="error" title="MetaMask not detected">
          Install or unlock the MetaMask browser extension, then reload this page to connect your wallet.
        </Alert>
      )}

      {walletError && <Alert type="error" title="Wallet error">{walletError}</Alert>}

      {wallet && (
        <div className="chain-wallet-box">
          <dl className="details chain-wallet-box__grid">
            <div>
              <dt>Connected Wallet</dt>
              <dd className="chain-mono wrap">
                <code>{wallet.address}</code>
              </dd>
            </div>
            <div>
              <dt>Network</dt>
              <dd>{wallet.networkName}</dd>
            </div>
          </dl>
          <CopyButton value={wallet.address} />
        </div>
      )}

      {wallet && !wallet.isSepolia && (
        <div className="chain-wrong-net">
          <Alert type="error" title="Switch to Ethereum Sepolia">
            Your wallet is currently on <strong>{wallet.networkName}</strong>. This contract only runs on{' '}
            <strong>Ethereum Sepolia (Chain ID {SEPOLIA_CHAIN_ID})</strong>. Open MetaMask, click the network
            selector at the top, enable <em>Show test networks</em> if needed, and choose <strong>Sepolia</strong>—or
            click below.
          </Alert>
          <Button
            type="button"
            variant="yellow"
            size="sm"
            onClick={handleSwitchSepolia}
            disabled={switching}
          >
            {switching ? 'SWITCHING...' : 'SWITCH TO SEPOLIA'}
          </Button>
        </div>
      )}

      {wallet && wallet.isSepolia && (
        <div className="chain-grid">
          {/* Register Identity Commitment */}
          <form className="card chain-panel" onSubmit={handleRegister}>
            <h3>Register Identity Commitment</h3>
            <p className="muted chain-panel__desc">
              Submit a non-zero <code>bytes32</code> commitment for your connected wallet (once per address).
              Requires SepoliaETH.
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
              <Button
                type="button"
                variant="white"
                size="sm"
                onClick={handleGenerateCommitment}
                disabled={registerBusy || !userIdentityId}
              >
                HASH AEGISCHAIN ID
              </Button>
              <Button type="submit" variant="yellow" size="sm" disabled={registerBusy}>
                {registerBusy ? 'PENDING...' : 'REGISTER COMMITMENT'}
              </Button>
            </div>

            {registerStatus && (
              <Alert
                type={registerStatus.type === 'error' ? 'error' : 'success'}
                title={
                  registerStatus.type === 'pending'
                    ? 'Transaction Pending'
                    : registerStatus.type === 'success'
                      ? 'Registered'
                      : 'Registration Failed'
                }
              >
                {registerStatus.message}
                {registerStatus.txHash && (
                  <>
                    {' '}
                    <a
                      href={`https://sepolia.etherscan.io/tx/${registerStatus.txHash}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      View on Etherscan
                    </a>
                  </>
                )}
              </Alert>
            )}
          </form>

          {/* Verify & Inspect Identity */}
          <form className="card chain-panel" onSubmit={handleInspect}>
            <h3>Verify &amp; Read Identity</h3>
            <p className="muted chain-panel__desc">
              Read-only lookup on Sepolia. Checks <code>verifyIdentity</code> and <code>getIdentity</code> with
              no gas cost.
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
              <Button
                type="button"
                variant="white"
                size="sm"
                onClick={() => setLookupAddress(wallet.address)}
                disabled={lookupLoading}
              >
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
                    {lookupResult.verified
                      ? 'VERIFIED (ACTIVE)'
                      : lookupResult.revoked
                        ? 'REVOKED'
                        : 'NOT REGISTERED'}
                  </span>
                </div>

                {lookupResult.registered ? (
                  <dl className="details chain-result__details">
                    <div>
                      <dt>Address</dt>
                      <dd className="wrap"><code>{lookupResult.address}</code></dd>
                    </div>
                    <div>
                      <dt>Commitment (bytes32)</dt>
                      <dd className="wrap"><code>{lookupResult.commitment}</code></dd>
                    </div>
                    <div>
                      <dt>Registered At</dt>
                      <dd>{new Date(lookupResult.registeredAt * 1000).toLocaleString()}</dd>
                    </div>
                    <div>
                      <dt>Revoked</dt>
                      <dd>{lookupResult.revoked ? 'Yes (permanent)' : 'No'}</dd>
                    </div>
                  </dl>
                ) : (
                  <p className="muted chain-result__empty">
                    No identity commitment is registered for <code>{lookupResult.address}</code>.
                  </p>
                )}
              </div>
            )}
          </form>

          {/* Owner-only Revocation */}
          {isOwner && (
            <form className="card card--yellow chain-panel chain-panel--full" onSubmit={handleRevoke}>
              <h3>Owner Action: Revoke Identity</h3>
              <p className="chain-panel__desc">
                Visible only to the contract owner (<code>{contractOwner}</code>). Revocation is permanent and
                requires SepoliaETH for gas.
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
                  <Button
                    type="button"
                    variant="white"
                    size="sm"
                    onClick={() => setRevokeAddress(lookupResult.address)}
                    disabled={revokeBusy}
                  >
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
                  title={
                    revokeStatus.type === 'pending'
                      ? 'Transaction Pending'
                      : revokeStatus.type === 'success'
                        ? 'Revoked'
                        : 'Revocation Failed'
                  }
                >
                  {revokeStatus.message}
                  {revokeStatus.txHash && (
                    <>
                      {' '}
                      <a
                        href={`https://sepolia.etherscan.io/tx/${revokeStatus.txHash}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        View on Etherscan
                      </a>
                    </>
                  )}
                </Alert>
              )}
            </form>
          )}
        </div>
      )}
    </section>
  );
}

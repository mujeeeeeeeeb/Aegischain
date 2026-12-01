# AegisChain

Secure digital identity creation and authentication, styled as a Neo-Brutalist SaaS product.

AegisChain registers users, gives each a project-specific identifier (`did:aegischain:<UUID>`), authenticates them with bcrypt + JWT, exposes a protected identity dashboard, enables cryptographic wallet linking via single-use EIP-191 challenges, and integrates with the on-chain **IdentityRegistry** smart contract on Ethereum Sepolia for verifiable public identity commitments — including registration, updating, verification, revocation, and automated on-chain DID verification.

> **Note on identity & blockchain**: User authentication (bcrypt + JWT + MongoDB) is kept separate from public on-chain identity commitments. The smart contract (`IdentityRegistry`) anchors public `bytes32` commitments on Ethereum Sepolia via browser wallets (MetaMask) without ever storing personal identifiable information (PII) or passwords on-chain.

## 1. Objectives implemented

1. **Secure digital identity creation and management**: registration, unique `did:aegischain:<UUID>`, MongoDB persistence with timestamps.
2. **Secure authentication and identity verification**: bcrypt hashing, JWT, auth middleware, protected routes, rate limiting, Helmet headers, login/logout, current-user verification.

3. **On-chain public identity registry**: connects via MetaMask and `ethers.js` to the **IdentityRegistry v2** smart contract on Ethereum Sepolia (`0xd9Cf1Cb6807021756E36a7f6bD6b422Ff7E3F874` — see §18), enabling registration of public `bytes32` identity commitments, **updating** existing commitments, read-only identity verification/lookup, and owner-only revocation.  
   The original v1 contract (`0x6691D13BE3B81a8BF4550e2eeADE11ED620C0D68`) remains deployed and unchanged on Sepolia.
4. **Cryptographic wallet linking & Identity Verification Engine**: links an authenticated user's AegisChain account (DID) to their Ethereum wallet via a single-use EIP-191 challenge verified server-side with `ethers.js`, and verifies that the linked wallet's on-chain commitment matches the user's DID.

Authentication (who are you?) is kept separate from public commitments. No passwords, private keys, or PII are ever stored on-chain.

## 2. Architecture

```
Browser (React + Vite)  --/api (Vite proxy in dev)-->  Express API  -->  MongoDB
  AuthContext + api.js                                  routes -> middleware -> controllers -> models

Browser (React + Vite)  -->  MetaMask (window.ethereum)  -->  ethers.js  -->  IdentityRegistry v2 (Sepolia)
  BlockchainRegistry.jsx      blockchainService.js            IdentityRegistry.abi.json
```

- The frontend keeps the JWT in `sessionStorage` and sends `Authorization: Bearer <token>`. All token handling is in `client/src/services/api.js` and `context/AuthContext.jsx`.
- Every login and page reload is verified against `GET /api/auth/me`; the server is the source of truth.
- `JWT_SECRET` exists only in `server/.env`. The client has no environment variables.

## 3. Technology stack

React 18, Vite, React Router 6, plain CSS (design tokens), ethers.js v6 / Node.js, Express 4, MongoDB, Mongoose, bcryptjs, jsonwebtoken, dotenv, helmet, express-rate-limit, cors. Smart contract: Solidity 0.8.x on Ethereum Sepolia (Hardhat for local compile + test).

## 4. Folder structure

```
aegischain/
├── client/
│   ├── src/
│   │   ├── components/ (Alert, Button, BlockchainRegistry, Logo, etc.)
│   │   ├── contracts/IdentityRegistry.abi.json   ← v2 ABI (includes updateIdentity)
│   │   ├── services/ (api.js, authService.js, blockchainService.js, walletService.js)
│   │   ├── pages/ (Dashboard, Landing, Login, Register, NotFound)
│   │   ├── context/AuthContext.jsx
│   │   ├── styles/{global,landing}.css
│   │   ├── App.jsx, main.jsx, config.js
│   ├── index.html, vite.config.js, package.json
├── server/
│   ├── config/{env,db}.js
│   ├── controllers/{authController,walletController}.js
│   ├── middleware/{auth,errorHandler,rateLimiter}.js
│   ├── models/{User,WalletChallenge}.js
│   ├── routes/{authRoutes,healthRoutes,walletRoutes}.js
│   ├── tests/walletLinking.test.js
│   ├── app.js, server.js, .env.example, package.json
└── README.md
```

## 5. Prerequisites

- Node.js 18+ (`node -v`)
- MongoDB Community Server running locally (or a MongoDB Atlas URI)

## 6. Installation (Windows PowerShell)

```powershell
cd aegischain\server
npm install

cd ..\client
npm install
```

## 7. MongoDB setup

Install MongoDB Community Server (the installer can register it as a Windows service, so it starts automatically). Check it is running:

```powershell
Get-Service MongoDB
# If stopped:
net start MongoDB
```

The default connection string is `mongodb://127.0.0.1:27017/aegischain`. The database and `users` collection are created automatically on first registration.

## 8. Environment configuration

```powershell
cd aegischain\server
Copy-Item .env.example .env

# Generate a strong secret and paste it into JWT_SECRET in .env
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

```env
PORT=5050
MONGODB_URI=mongodb://127.0.0.1:27017/aegischain
JWT_SECRET=<paste the generated secret>
JWT_EXPIRES_IN=1h
```

The server refuses to start if `JWT_SECRET` is missing or shorter than 32 characters. `.env` is git-ignored. (Port `5050` is used by default to prevent conflicts with macOS AirPlay Receiver on port `5000`).

## 9. Start the backend

```powershell
cd aegischain\server
npm run dev
```

Expect `MongoDB connected` (or in-memory MongoDB fallback) and `AegisChain API listening on http://localhost:5050`.

## 10. Start the frontend

In a second PowerShell window:

```powershell
cd aegischain\client
npm run dev
```

Open http://localhost:5173.

## 11. API endpoints

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/api/auth/register` | no | Create an identity |
| POST | `/api/auth/login` | no | Verify credentials, return JWT |
| GET | `/api/auth/me` | Bearer | Verify JWT, return safe profile (including linked wallet) |
| GET | `/api/health` | no | API + database health |
| POST | `/api/wallet/challenge` | Bearer | Request single-use EIP-191 signing challenge |
| POST | `/api/wallet/verify` | Bearer | Verify signature, consume challenge, link wallet |

Errors always look like `{ "error": { "code": "...", "message": "...", "fields": { } } }`.

## 12. Registration testing

In the browser: **Create Identity** → fill the form (password 12–128 characters) → you should see **IDENTITY CREATED** and your `did:aegischain:...` ID.

Or from PowerShell:

```powershell
$body = @{ name = "Example User"; email = "user@example.com"; password = "SecurePassword123!" } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri http://localhost:5050/api/auth/register -ContentType "application/json" -Body $body
```

Registering the same email again returns HTTP 409.

## 13. Login testing

```powershell
$body = @{ email = "user@example.com"; password = "SecurePassword123!" } | ConvertTo-Json
$login = Invoke-RestMethod -Method Post -Uri http://localhost:5050/api/auth/login -ContentType "application/json" -Body $body
$login.token
```

A wrong password and an unknown email both return the same `401 Invalid email or password.`

## 14. Protected-route testing

```powershell
# With the token: 200 and your profile
Invoke-RestMethod -Uri http://localhost:5050/api/auth/me -Headers @{ Authorization = "Bearer $($login.token)" }

# Without a token: 401 MISSING_TOKEN
Invoke-RestMethod -Uri http://localhost:5050/api/auth/me
```

In the browser, opening `/dashboard` while logged out redirects to `/login`. To check expiry quickly, set `JWT_EXPIRES_IN=20s`, restart the API, log in and wait.

Inspect stored data (no `passwordHash` should ever appear in API responses; in the database it is a `$2a$12$...` bcrypt hash):

```powershell
mongosh aegischain --eval "db.users.find({}, {passwordHash: 1, identityId: 1, email: 1})"
```

## 15. Security design

- **bcrypt (cost 12)**: passwords are salted and hashed; plaintext is never stored or logged. Passwords are capped at 128 characters.
- **JWT (HS256, 1h default)**: payload holds `sub` (MongoDB `_id`) and `identityId` only. A JWT is *signed, not encrypted*; anyone holding it can read its payload.
- **Middleware**: verifies signature/expiry (algorithm pinned to HS256), reads the user id from `sub`, confirms the user still exists, rejects with 401 otherwise. The client never supplies a user id.
- **Generic login errors** and a dummy-hash comparison for unknown emails reduce account enumeration (via message and timing).
- **Input handling**: all inputs must be strings (blocks NoSQL operator injection), emails normalized, body size limited to 10 kB.
- **Rate limiting**: 30 requests / 15 min / IP on register and login.
- **Helmet** security headers; `x-powered-by` disabled; CORS limited to `CLIENT_ORIGIN`.
- **Errors**: stack traces and database internals stay in server logs.
- **Secrets**: only in `server/.env`, never in the client bundle.

## 16. Current limitations

- Logout only clears the token on the device. There is no token revocation list, so a copied token stays valid until it expires.
- Tokens live in `sessionStorage`, which any XSS could read. A production app would use httpOnly cookies plus CSRF protection and refresh tokens.
- No email verification, password reset, MFA or account lockout.
- Rate limiting is per IP and in-memory (resets on restart, not shared between instances). Behind a proxy, configure `trust proxy`.
- Footer "Documentation" link points to a placeholder in `client/src/config.js`; set your repository URL.

## 17. Blockchain Integration (IdentityRegistry on Ethereum Sepolia)

AegisChain integrates with the **IdentityRegistry v2** smart contract on Ethereum Sepolia testnet (see §18 for deployment instructions and address):

- **Contract Address (v2)**: `0xd9Cf1Cb6807021756E36a7f6bD6b422Ff7E3F874` (deployed on Ethereum Sepolia)
- **Contract Address (v1 — historical, unchanged)**: `0x6691D13BE3B81a8BF4550e2eeADE11ED620C0D68`
- **Network**: Ethereum Sepolia (Chain ID: `11155111`, Hex: `0xaa36a7`)
- **Web3 Library**: `ethers.js` v6 connecting through browser wallet extensions (MetaMask) via `window.ethereum`

### Capabilities & Usage:

1. **Connect Wallet**: Click "Connect Wallet" on `/dashboard` to authorize MetaMask. The interface displays the connected wallet address and verified network.
2. **Network Validation**: If the wallet is on any network other than Sepolia, the app prompts and provides a one-click "Switch to Sepolia" action.
3. **Register Identity Commitment (`bytes32`)**:
   - Submits a commitment hash via `registerIdentity(bytes32 commitment)`.
   - You can manually enter any `bytes32` hash, or click **"Hash AegisChain ID"** to generate a deterministic keccak256 hash of your opaque `did:aegischain:<UUID>`.
   - *Requires SepoliaETH* for transaction gas fees.
4. **Update Identity Commitment (`bytes32`)** *(new in v2)*:
   - Submits a new commitment hash via `updateIdentity(bytes32 newCommitment)`.
   - Only the wallet that originally registered the identity can update it.
   - Only available when your identity is registered and active (not revoked).
   - *Requires SepoliaETH* for transaction gas fees.
5. **Verify & Inspect Address (Read-only)**:
   - Calls `verifyIdentity(address)` and `getIdentity(address)`.
   - Displays whether the address is verified active, revoked, or not registered, along with the commitment hash and registration timestamp.
   - *Free / No gas required*.
6. **Revoke Identity (Owner-Only)**:
   - When connected as the contract owner (`owner()`), an administrative revocation panel is revealed to permanently revoke an identity via `revokeIdentity(address)`.
   - *Requires SepoliaETH*.

### Security & Privacy Rules:
- **No Private Keys in App**: The frontend never requires, accesses, or stores private keys or seed phrases. All transaction signing occurs exclusively in the user's browser wallet (MetaMask).
- **No PII on Blockchain**: Personal details (name, email, password hashes) are never written to the blockchain — only opaque, irreversible `bytes32` commitment hashes.

---

## 18. Smart Contract v2 — Changes & Deployment

### New functionality in v2

#### `updateIdentity(bytes32 newCommitment)`

```solidity
function updateIdentity(bytes32 newCommitment) external
```

- **Caller restriction**: Only the wallet that registered the identity (`msg.sender`) can update it.
- **Revocation check**: Revoked identities cannot be updated. Revocation is permanent.
- **Existence check**: Reverts with `IdentityNotFound` if the wallet has never registered.
- **Zero-value check**: Reverts with `InvalidCommitment` if `newCommitment == bytes32(0)`.
- **Timestamp preservation**: The original `registeredAt` field is kept unchanged — only the stored commitment is replaced.
- **Multi-update**: An active registered wallet can call `updateIdentity` as many times as needed.

#### `IdentityUpdated` event

```solidity
event IdentityUpdated(address indexed account, bytes32 newCommitment, uint256 timestamp);
```

Emitted on every successful `updateIdentity` call. Historical update events remain permanently accessible on-chain even after further updates.

#### v1 contract — unchanged

The original v1 contract (`0x6691D13BE3B81a8BF4550e2eeADE11ED620C0D68`) remains deployed as-is. No changes have been made to it, and all v1 transactions remain queryable on Etherscan/Sepolia.

---

### Deploy the v2 contract (Remix + MetaMask — manual step)

> You must do this manually. The app will not function for blockchain calls until you deploy and fill in the address.

1. Open **https://remix.ethereum.org**.
2. Create a new file `contracts/IdentityRegistry.sol` and paste the full v2 Solidity source from:  
   `aegischain-blockchain/contracts/IdentityRegistry.sol`
3. In the **Solidity Compiler** tab: select compiler version **`0.8.24`**, enable optimization (200 runs), click **Compile IdentityRegistry.sol**.
4. In the **Deploy & Run Transactions** tab: set Environment to **Injected Provider - MetaMask**.
5. MetaMask will open — confirm it shows **Sepolia** (Chain ID 11155111). Switch if needed.
6. Click **Deploy** and confirm the transaction in MetaMask. Wait for the transaction to be mined.
7. After deployment, copy the contract address shown under "Deployed Contracts" in Remix.

### Configure the frontend after deployment

8. Open `client/src/services/blockchainService.js`.
9. Replace the `PENDING_DEPLOYMENT` placeholder with your new contract address:
   ```js
   // Before:
   const IDENTITY_REGISTRY_ADDRESS_V2 = 'PENDING_DEPLOYMENT';
   // After:
   const IDENTITY_REGISTRY_ADDRESS_V2 = '0xYourNewAddressHere';
   ```
10. Rebuild the client to verify there are no errors:
    ```bash
    cd client
    npm run build
    ```
11. The ABI file (`client/src/contracts/IdentityRegistry.abi.json`) is already up to date — no changes needed.
12. Commit and push:
    ```bash
    git add client/src/services/blockchainService.js
    git commit -m "chore: set IdentityRegistry v2 deployed address on Sepolia"
    git push origin main
    ```

---

## 19. Frontend Usage (Blockchain Dashboard)

All blockchain actions are accessible from `/dashboard` after logging in.

### Connect MetaMask

1. Click **Connect Wallet** in the Blockchain Registry panel.
2. MetaMask will request account access — approve it.
3. The panel shows your wallet address and the detected network.
4. If you are not on Sepolia, click **Switch to Sepolia** and approve in MetaMask.

### Register an identity commitment

1. In the **Register Identity** panel, enter a `bytes32` hex value (e.g. `0xabc...`) **or** click **Hash AegisChain ID** to auto-generate one from your `did:aegischain:...` ID.
2. Click **Register Identity**.
3. MetaMask opens — review and confirm the transaction.
4. Wait for the confirmation message. The transaction requires SepoliaETH for gas.

### Update your identity commitment *(new in v2)*

> This panel is only visible when your wallet is registered and active (not revoked).

1. In the **Update Identity Commitment** panel, your current commitment is shown.
2. Enter a new `bytes32` hex value or click **Hash AegisChain ID** to regenerate from your AegisChain ID.
3. Click **Update Identity Commitment**.
4. MetaMask opens — review and confirm the transaction.
5. The panel refreshes with the new commitment after the transaction is confirmed. The original registration timestamp is preserved.

### Verify an address (read-only, free)

1. In the **Verify / Inspect** panel, enter any Ethereum address.
2. Click **Verify Address** or **Get Identity Details**.
3. Results show immediately — no MetaMask prompt, no gas required.

### View your own details (read-only, free)

After registering, click **Load My Identity** (or equivalent) to see your stored commitment hash and original registration timestamp.

### Revoke an identity (contract owner only)

1. If your connected wallet is the contract owner, the **Revoke Identity** panel is visible.
2. Enter the address to revoke and click **Revoke**.
3. Confirm in MetaMask. Revocation is permanent — it cannot be undone, and the wallet cannot register or update afterwards.

---

## 20. Testing

### Backend Security Test Suite (Node.js test runner)

Automated integration tests for authentication and Phase 3 wallet linking:

```bash
cd server
npm test
```

All 6 scenarios passed (`node --test tests/*.test.js`, **6 passing — 6.5 s**):

| # | Scenario | Result |
|---|---|---|
| 1 | Unauthenticated requests to `/api/wallet/*` endpoints are rejected (`401 MISSING_TOKEN`) | ✅ Pass |
| 2 | Invalid Ethereum address in challenge request is rejected (`400 VALIDATION_ERROR`) | ✅ Pass |
| 3 | Invalid signature rejected without consuming challenge; valid EIP-191 signature succeeds with checksummed storage and updates `/api/auth/me` | ✅ Pass |
| 4 | Concurrent replay attack rejected; second-wallet linking on same account rejected (`409 ACCOUNT_ALREADY_LINKED`) | ✅ Pass |
| 5 | Expired challenge is rejected (`400 CHALLENGE_EXPIRED`) | ✅ Pass |
| 6 | Cross-user challenge verification rejected (`404`); duplicate wallet linking rejected (`409 WALLET_ALREADY_LINKED` + DB unique index `11000`) | ✅ Pass |

### Smart Contract Test Suite (Hardhat)

The Hardhat project lives at `aegischain-blockchain/` (a sibling of the web app directory).

```bash
cd aegischain-blockchain
npm install
npx hardhat test
```

All 15 tests passed in a single run (`npx hardhat test`, **15 passing — 817 ms**):

| # | Scenario | Result |
|---|---|---|
| 1 | Register an identity successfully | ✅ Pass |
| 2 | Reject duplicate registration (same wallet) | ✅ Pass |
| 3 | Update an existing active identity successfully | ✅ Pass |
| 4 | Update the same identity multiple times | ✅ Pass |
| 5 | Reject update from an unregistered wallet | ✅ Pass |
| 6 | Reject update after identity is revoked | ✅ Pass |
| 7 | Reject zero-value commitment in `updateIdentity` | ✅ Pass |
| 8 | `getIdentity()` returns updated commitment | ✅ Pass |
| 9 | Original `registeredAt` timestamp preserved after update | ✅ Pass |
| 10 | `IdentityUpdated` event emitted with correct args | ✅ Pass |
| 11 | Another wallet cannot update a different wallet's identity | ✅ Pass |
| 12–15 | Existing verification, revocation, and owner tests | ✅ Pass |

---

## 21. Phase 3 — Cryptographic Wallet Linking & Identity Verification Engine

### Cryptographic Wallet Linking Flow (Off-Chain, No Gas)

AegisChain enables linking an authenticated user's digital identity (`did:aegischain:<UUID>`) to an Ethereum wallet:

1. **Challenge Request**: The authenticated frontend calls `POST /api/wallet/challenge` with `walletAddress`.
2. **Challenge Construction**: The server verifies that neither the account nor the wallet is already linked, generates a 256-bit cryptographically secure nonce, sets a 5-minute TTL (`expiresAt`), and creates a structured EIP-191 message binding:
   - Application domain
   - User's AegisChain DID
   - Checksummed wallet address
   - Unique nonce
   - Issued timestamp
   - Expiry timestamp
3. **Off-Chain Signing**: MetaMask prompts the user to sign the message (`personal_sign` / EIP-191). This requires **no gas** and sends no transaction to the blockchain.
4. **Signature Verification & Atomic Consumption**:
   - The frontend sends the challenge ID and signature to `POST /api/wallet/verify`.
   - The server verifies the signature using `ethers.verifyMessage` **before** consuming the challenge.
   - The challenge is consumed atomically (`usedAt: new Date()`) using a conditional MongoDB update to prevent concurrent replay.
   - The checksummed address is stored on `User.walletAddress`, backed by a database-level partial unique index.

### Identity Verification Engine

The client-side Verification Engine bridges off-chain identity with on-chain commitments:

1. Retrieves the user's AegisChain DID (`did:aegischain:...`).
2. Calculates the expected commitment hash using `hashOpaqueIdToCommitment(did)`.
3. Queries the on-chain IdentityRegistry V2 contract (`0xd9Cf1Cb6807021756E36a7f6bD6b422Ff7E3F874`) via `inspectAddressIdentity(linkedWallet)`.
4. Checks that the identity is registered and not revoked.
5. Performs normalized comparison (`String.trim().toLowerCase()`) between the expected DID commitment and the on-chain stored commitment.
6. Returns an unambiguous status:
   - `VERIFIED`: Linked wallet's on-chain commitment matches user's DID.
   - `COMMITMENT_MISMATCH`: Wallet has an active commitment, but it does not match the current DID.
   - `NOT_REGISTERED`: Linked wallet has not registered a commitment on-chain yet.
   - `REVOKED`: Identity was permanently revoked on-chain.
   - `WALLET_NOT_LINKED`: No wallet linked to the AegisChain account.

---

## 22. Security considerations

- **No PII or passwords on-chain**: The blockchain stores only opaque `bytes32` hashes. Names, emails, and passwords never leave the backend.
- **No private keys in the app**: All signing is done by MetaMask in the user's browser. The frontend has no access to private keys or seed phrases.
- **Wallet-ownership enforcement**: Only the wallet that registered an identity can call `updateIdentity`. The smart contract enforces this via `msg.sender` — frontend guards are UX only.
- **Revocation is permanent**: A revoked identity cannot register, update, or be re-activated. This is enforced at the contract level.
- **Historical data is immutable**: Updating a commitment replaces the current on-chain value, but all previous `IdentityUpdated` and `IdentityRegistered` events remain permanently on-chain.
- **Gas fees required**: `registerIdentity` and `updateIdentity` are on-chain write transactions that require SepoliaETH. `verifyIdentity` and `getIdentity` are read-only and free.
- **v1 contract unchanged**: The original deployed contract (`0x6691D13BE3B81a8BF4550e2eeADE11ED620C0D68`) is immutable and unmodified. Any wallets that interacted with v1 are unaffected.
- **Sepolia only**: The app enforces Chain ID `11155111` and prompts the user to switch networks if MetaMask is on any other chain.

---

## 23. Production Database Requirements

- **Replica Set Required in Production**: Production deployments (`NODE_ENV=production`) must connect over TLS (`tls: true` is enforced automatically) to **MongoDB Atlas** or another **MongoDB Replica Set** (never an in-memory fallback).
- **Standalone MongoDB for Local Development/Testing Only**: Single-node standalone `mongod` instances are supported only for local development and automated tests.
- **Admin Role-Change Transaction Guarantee**: Multi-document ACID transactions used to protect the last remaining administrator (`PATCH /api/admin/users/:id/role`) require a Replica Set or sharded cluster; the non-transactional standalone fallback does not provide equivalent concurrency guarantees.

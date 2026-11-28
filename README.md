# AegisChain

Secure digital identity creation and authentication, styled as a Neo-Brutalist SaaS product.

AegisChain registers users, gives each a project-specific identifier (`did:aegischain:<UUID>`), authenticates them with bcrypt + JWT, exposes a protected identity dashboard, and integrates with the on-chain **IdentityRegistry** smart contract on Ethereum Sepolia for verifiable public identity commitments.

> **Note on identity & blockchain**: User authentication (bcrypt + JWT + MongoDB) is kept separate from public on-chain identity commitments. The smart contract (`IdentityRegistry`) anchors public `bytes32` commitments on Ethereum Sepolia via browser wallets (MetaMask) without ever storing personal identifiable information (PII) or passwords on-chain.

## 1. Objectives implemented

1. **Secure digital identity creation and management**: registration, unique `did:aegischain:<UUID>`, MongoDB persistence with timestamps.
2. **Secure authentication and identity verification**: bcrypt hashing, JWT, auth middleware, protected routes, rate limiting, Helmet headers, login/logout, current-user verification.

3. **On-chain public identity registry**: connects via MetaMask and `ethers.js` to the `IdentityRegistry` smart contract on Ethereum Sepolia (`0x6691D13BE3B81a8BF4550e2eeADE11ED620C0D68`), enabling registration of public `bytes32` identity commitments, read-only identity verification/lookup, and owner-only revocation.

Authentication (who are you?) is kept separate from public commitments. No passwords, private keys, or PII are ever stored on-chain.

## 2. Architecture

```
Browser (React + Vite)  --/api (Vite proxy in dev)-->  Express API  -->  MongoDB
  AuthContext + api.js                                  routes -> middleware -> controllers -> models
```

- The frontend keeps the JWT in `sessionStorage` and sends `Authorization: Bearer <token>`. All token handling is in `client/src/services/api.js` and `context/AuthContext.jsx`.
- Every login and page reload is verified against `GET /api/auth/me`; the server is the source of truth.
- `JWT_SECRET` exists only in `server/.env`. The client has no environment variables.

## 3. Technology stack

React 18, Vite, React Router 6, plain CSS (design tokens), ethers.js v6 / Node.js, Express 4, MongoDB, Mongoose, bcryptjs, jsonwebtoken, dotenv, helmet, express-rate-limit, cors. Smart contract: Solidity on Ethereum Sepolia.

## 4. Folder structure

```
aegischain/
├── client/
│   ├── src/
│   │   ├── components/ (Alert, Button, BlockchainRegistry, Logo, etc.)
│   │   ├── contracts/IdentityRegistry.abi.json
│   │   ├── services/ (api.js, authService.js, blockchainService.js)
│   │   ├── pages/ (Dashboard, Landing, Login, Register, NotFound)
│   │   ├── context/AuthContext.jsx
│   │   ├── styles/{global,landing}.css
│   │   ├── App.jsx, main.jsx, config.js
│   ├── index.html, vite.config.js, package.json
├── server/
│   ├── config/{env,db}.js
│   ├── controllers/authController.js
│   ├── middleware/{auth,errorHandler,rateLimiter}.js
│   ├── models/User.js
│   ├── routes/{authRoutes,healthRoutes}.js
│   ├── server.js, .env.example, package.json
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
| GET | `/api/auth/me` | Bearer | Verify JWT, return safe profile |
| GET | `/api/health` | no | API + database health |

Errors always look like `{ "error": { "code": "...", "message": "...", "fields": { } } }`.

## 12. Registration testing

In the browser: **Create Identity** → fill the form (password 12–128 characters) → you should see **IDENTITY CREATED** and your `did:aegischain:...` ID.

Or from PowerShell:

```powershell
$body = @{ name = "Example User"; email = "user@example.com"; password = "SecurePassword123!" } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri http://localhost:5000/api/auth/register -ContentType "application/json" -Body $body
```

Registering the same email again returns HTTP 409.

## 13. Login testing

```powershell
$body = @{ email = "user@example.com"; password = "SecurePassword123!" } | ConvertTo-Json
$login = Invoke-RestMethod -Method Post -Uri http://localhost:5000/api/auth/login -ContentType "application/json" -Body $body
$login.token
```

A wrong password and an unknown email both return the same `401 Invalid email or password.`

## 14. Protected-route testing

```powershell
# With the token: 200 and your profile
Invoke-RestMethod -Uri http://localhost:5000/api/auth/me -Headers @{ Authorization = "Bearer $($login.token)" }

# Without a token: 401 MISSING_TOKEN
Invoke-RestMethod -Uri http://localhost:5000/api/auth/me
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
- No automated test suite yet.
- Footer "Documentation" link points to a placeholder in `client/src/config.js`; set your repository URL.

## 17. Blockchain Integration (IdentityRegistry on Ethereum Sepolia)

AegisChain integrates with the pre-deployed **IdentityRegistry** smart contract on Ethereum Sepolia testnet:

- **Contract Address**: `0x6691D13BE3B81a8BF4550e2eeADE11ED620C0D68`
- **Network**: Ethereum Sepolia (Chain ID: `11155111`, Hex: `0xaa36a7`)
- **Web3 Library**: `ethers.js` v6 connecting through browser wallet extensions (MetaMask) via `window.ethereum`

### Capabilities & Usage:
1. **Connect Wallet**: Click "Connect Wallet" on `/dashboard` to authorize MetaMask. The interface displays the connected wallet address and verified network.
2. **Network Validation**: If the wallet is on any network other than Sepolia, the app prompts and provides a one-click "Switch to Sepolia" action.
3. **Register Identity Commitment (`bytes32`)**:
   - Submits a commitment hash via `registerIdentity(bytes32 commitment)`.
   - You can manually enter any `bytes32` hash, or click **"Hash AegisChain ID"** to generate a deterministic keccak256 hash of your opaque `did:aegischain:<UUID>`.
   - *Requires SepoliaETH* for transaction gas fees.
4. **Verify & Inspect Address (Read-only)**:
   - Calls `verifyIdentity(address)` and `getIdentity(address)`.
   - Displays whether the address is verified active, revoked, or not registered, along with the commitment hash and registration timestamp.
   - *Free / No gas required*.
5. **Revoke Identity (Owner-Only)**:
   - When connected as the contract owner (`owner()`), an administrative revocation panel is revealed to permanently revoke an identity via `revokeIdentity(address)`.
   - *Requires SepoliaETH*.

### Security & Privacy Rules:
- **No Private Keys in App**: The frontend never requires, accesses, or stores private keys or seed phrases. All transaction signing occurs exclusively in the user's browser wallet (MetaMask).
- **No PII on Blockchain**: Personal details (name, email, password hashes) are never written to the blockchain—only opaque, irreversible `bytes32` commitment hashes.

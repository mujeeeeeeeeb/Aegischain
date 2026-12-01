# AegisChain

Secure digital identity, role-based access control (RBAC), on-chain commitment verification, and encrypted IPFS document storage, styled as a Neo-Brutalist SaaS product.

AegisChain registers users with a project-specific identifier (`did:aegischain:<UUID>`), authenticates them with `bcrypt` + HS256 JWT, enforces RBAC (`user`, `verifier`, `admin`), links Ethereum wallets via single-use EIP-191 challenges, anchors randomized salted `bytes32` commitments on Ethereum Sepolia (`IdentityRegistry` V2), and stores AES-256-GCM encrypted identity documents on IPFS via Pinata Files API v3.

> **Security boundary**: Personal identifiable information (name, email, password hashes, commitment salts, wrapped DEKs, and plaintext documents) never leaves the off-chain backend/MongoDB boundary. Only opaque, salted `bytes32` commitment hashes are written to Ethereum Sepolia, and only AES-256-GCM ciphertext is uploaded to Pinata IPFS.

---

## 1. Implemented Capabilities

1. **Digital Identity & Authentication**:
   - User registration with unique `did:aegischain:<UUID>`, `bcrypt` (12 rounds) password hashing, and short-lived HS256 JWT sessions (`sessionStorage` + `/api/auth/me` verification).
2. **Role-Based Access Control (RBAC)**:
   - Roles: `user`, `verifier`, `admin`.
   - Public registration strictly assigns `user`.
   - Admin dashboard (`UserManagementTable.jsx`) for listing users and updating roles with self-demotion and last-admin protection (`PATCH /api/admin/users/:id/role`).
   - CLI scripts for admin provisioning (`npm run seed:admin`) and password recovery (`npm run reset:admin`).
3. **Cryptographic Wallet Linking & Randomized Commitment Rotation**:
   - Single-use, 5-minute TTL EIP-191 challenges (`POST /api/wallet/challenge`, `POST /api/wallet/verify`) with atomic consumption and a partial unique index on `User.walletAddress`.
   - Randomized 32-byte salt generation (`GET/PUT /api/wallet/commitment-salt`, `select: false` in MongoDB) for rotating `bytes32` commitments (`keccak256(abi.encode(identityId, salt))`) while preserving the user's DID and original on-chain registration timestamp.
4. **On-Chain IdentityRegistry V2 (Ethereum Sepolia)**:
   - Deployed at `0xd9Cf1Cb6807021756E36a7f6bD6b422Ff7E3F874` (verified exact match on Sourcify v2; legacy v1 at `0x6691D13BE3B81a8BF4550e2eeADE11ED620C0D68` unchanged).
   - Supports `registerIdentity(bytes32)`, `updateIdentity(bytes32)`, read-only `verifyIdentity(address)` / `getIdentity(address)` (including `0xaba47339` `NotRegistered` and stripped-revert RPC handling), and owner-only permanent `revokeIdentity(address)`.
   - Identity Verification Engine (`blockchainService.js` + `IdentityDirectory.jsx`) compares linked wallets' on-chain commitments against server-computed expected commitments (`VERIFIED`, `COMMITMENT_MISMATCH`, `NOT_REGISTERED`, `REVOKED`, `WALLET_NOT_LINKED`).
5. **Encrypted Document Vault (IPFS + Pinata Files API v3)**:
   - Upload (`POST /api/documents/upload`) with Multer memory storage (`5 MB` max, `files: 1`, `fields: 5`), MIME + magic-byte signature validation (`PDF`, `PNG`, `JPEG`, `WEBP`), and per-user upload rate limiting (`15 / 15 min`).
   - Envelope encryption (`encryptionService.js`): unique 32-byte DEK and 12-byte IV per document using `aes-256-gcm`, AAD context binding (`identityId`, `ownerId`, `envelopeVersion`), versioned master keyring (`v1`/`v2` + previous keys + legacy v1 backward compatibility), and pre-encryption SHA-256 integrity hash.
   - Pinata Files API v3 (`pinataService.js`): uploads ciphertext only with opaque UUID filenames (`aegis-<uuid>.enc`), persists `pinataFileId` (`select: false` in MongoDB), retrieves ciphertext via HTTPS Pinata gateway (`redirect: 'error'`), and unpins directly by `pinataFileId` (with CID lookup fallback deleting all matching file records for legacy documents).
   - Integrity verification (`GET /api/documents/:id/verify`) persists `verificationStatus` (`verified` / `rejected`) in MongoDB without altering status on Pinata network/gateway errors, and updates `DocumentVault.jsx` / `IdentityDirectory.jsx` immediately.
   - Secure streaming download (`GET /api/documents/:id/download` with `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`) and owner/admin-only deletion (`DELETE /api/documents/:id`; Verifiers blocked with `403`) that preserves MongoDB metadata if Pinata unpinning fails or returns `404`.

---

## 2. Architecture

```
Browser (React 18 + Vite)  --/api (Vite proxy in dev)-->  Express API  -->  MongoDB Atlas (TLS + Replica Set)
  AuthContext + api.js                                    Helmet, CORS,     User, WalletChallenge,
  Dashboard, DocumentVault,                               RateLimiters,     IdentityDocument (select:false secrets)
  IdentityDirectory, UserManagementTable                  requireAuth/Role
                                                            |
                                                            +--> Pinata Files API v3 & Gateway (AES-256-GCM ciphertext only)

Browser (React 18 + Vite)  -->  MetaMask (window.ethereum)  -->  ethers.js v6  -->  IdentityRegistry V2 (Sepolia)
  BlockchainRegistry.jsx        blockchainService.js            IdentityRegistry.abi.json
```

---

## 3. Technology Stack

- **Frontend**: React 18, Vite 5, React Router 6, `ethers.js` v6, plain CSS (Neo-Brutalist design tokens).
- **Backend**: Node.js 22+, Express 4, Mongoose 8, MongoDB Atlas, `bcryptjs`, `jsonwebtoken`, `multer`, `helmet`, `express-rate-limit`, `cors`, `dotenv`.
- **Storage & Encryption**: Pinata IPFS (Files API v3), Node.js `node:crypto` (`AES-256-GCM` + `SHA-256`).
- **Smart Contract**: Solidity `0.8.24` on Ethereum Sepolia.

---

## 4. Folder Structure

```
aegischain/
├── client/
│   ├── src/
│   │   ├── components/
│   │   │   ├── Alert.jsx, Button.jsx, CopyButton.jsx, Footer.jsx, Icons.jsx
│   │   │   ├── Logo.jsx, Navbar.jsx, PasswordField.jsx, ProtectedRoute.jsx
│   │   │   ├── RoleBadge.jsx, TextField.jsx, UserManagementTable.jsx
│   │   │   ├── BlockchainRegistry.jsx, DocumentVault.jsx, IdentityDirectory.jsx
│   │   │   └── landing/
│   │   ├── contracts/IdentityRegistry.abi.json
│   │   ├── context/AuthContext.jsx
│   │   ├── pages/ (Dashboard, Landing, Login, Register, NotFound)
│   │   ├── services/ (api.js, authService.js, adminService.js, walletService.js, documentService.js, blockchainService.js)
│   │   ├── styles/ (global.css, landing.css)
│   │   ├── App.jsx, config.js, main.jsx
│   ├── tests/
│   │   ├── apiTimeouts.test.js, blockchainService.test.js
│   │   ├── documentVault.test.js, identityRevocation.test.js
│   │   └── loader.mjs, register.mjs
│   ├── index.html, package.json, vite.config.js
├── server/
│   ├── config/ (db.js, env.js)
│   ├── controllers/ (authController.js, adminController.js, walletController.js, documentController.js)
│   ├── middleware/ (auth.js, errorHandler.js, rateLimiter.js)
│   ├── models/ (User.js, WalletChallenge.js, IdentityDocument.js)
│   ├── routes/ (authRoutes.js, adminRoutes.js, walletRoutes.js, documentRoutes.js, healthRoutes.js)
│   ├── scripts/ (migrateUserRoles.js, seedAdmin.js, resetAdminPassword.js)
│   ├── services/ (encryptionService.js, pinataService.js)
│   ├── tests/
│   │   ├── commitmentRotation.test.js, dbConfig.test.js, documentStorage.test.js
│   │   ├── encryptionService.test.js, identityDocument.test.js, pinataService.test.js
│   │   ├── rbacStep1.test.js, rbacStep2.test.js, resetAdminPassword.test.js
│   │   └── seedAdmin.test.js, walletLinking.test.js
│   ├── app.js, server.js, .env.example, package.json
└── README.md
```

---

## 5. Installation & Environment Configuration

### Prerequisites
- Node.js 20+ (tested on Node 22)
- MongoDB Atlas (or local MongoDB for development)
- Pinata account + API JWT (`Files WRITE`, Admin OFF) and Dedicated Gateway URL
- MetaMask browser extension configured for Ethereum Sepolia (`Chain ID 11155111`)

### Install Dependencies
```bash
cd server && npm install
cd ../client && npm install
```

### Configure `server/.env`
Copy `server/.env.example` to `server/.env` (never commit `.env`):

```env
PORT=5050
MONGODB_URI=mongodb://127.0.0.1:27017/aegischain
JWT_SECRET=<96-char-hex-secret>
JWT_EXPIRES_IN=1h
CLIENT_ORIGIN=http://localhost:5173
ALLOW_MEMORY_DB=false

# Phase 4: Pinata IPFS & Document Encryption (server-only)
PINATA_JWT=<your-pinata-v3-jwt>
PINATA_GATEWAY_URL=https://<your-gateway>.mypinata.cloud
DOCUMENT_ENCRYPTION_KEY=<64-char-hex-32-byte-key>
# Optional key rotation settings:
# DOCUMENT_ENCRYPTION_KEY_VERSION=v1
# DOCUMENT_ENCRYPTION_KEY_PREVIOUS=v1:<old-hex-key>
```

Generate strong secrets:
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"  # JWT_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"  # DOCUMENT_ENCRYPTION_KEY
```

---

## 6. Running the Application

```bash
# Terminal 1 — Backend API (http://localhost:5050)
cd server
npm run dev

# Terminal 2 — Frontend Vite Dev Server (http://localhost:5173)
cd client
npm run dev
```

Verify backend health:
```bash
curl http://localhost:5050/api/health
```

### Admin CLI Utilities (`server/`)
- Provision initial admin: `npm run seed:admin`
- Reset admin password: `npm run reset:admin`
- Migrate legacy users without roles: `npm run migrate:roles`

---

## 7. Testing & Build Verification

### Backend Test Suite (`88/88` passing)
```bash
cd server
npm test
```
Covers: `commitmentRotation.test.js` (3), `dbConfig.test.js` (4), `documentStorage.test.js` (15), `encryptionService.test.js` (10), `identityDocument.test.js` (8), `pinataService.test.js` (12), `rbacStep1.test.js` (6), `rbacStep2.test.js` (11), `resetAdminPassword.test.js` (5), `seedAdmin.test.js` (8), `walletLinking.test.js` (6).

### Frontend Test Suite (`21/21` passing)
```bash
cd client
npm test
```
Covers: `apiTimeouts.test.js` (5), `blockchainService.test.js` (5), `documentVault.test.js` (6), `identityRevocation.test.js` (5).

### Frontend Production Build
```bash
cd client
npm run build
```

---

## 8. Production Database & Security Considerations

- **Replica Set Required in Production**: Production deployments (`NODE_ENV=production`) enforce `tls: true` and must connect to **MongoDB Atlas** or another **MongoDB Replica Set** (in-memory fallback is strictly disabled in production). Multi-document ACID transactions protecting the last remaining admin require a Replica Set; standalone `mongod` is supported only for local development/testing.
- **No Secrets on Frontend or On-Chain**: `PINATA_JWT`, `DOCUMENT_ENCRYPTION_KEY`, `JWT_SECRET`, and `MONGODB_URI` exist exclusively in `server/.env` and are never bundled into `client/dist/` or written on-chain.
- **Stateless JWT Trade-Off**: JWTs are stored in `sessionStorage` (cleared on tab close and `401`) and expire after `1h`; there is no server-side token revocation list on logout.
- **Public IPFS Pinning**: Files uploaded to Pinata (`network=public`) are AES-256-GCM ciphertext only; external IPFS nodes that cache a CID cannot decrypt it without MongoDB's `wrappedDek` and the server's `DOCUMENT_ENCRYPTION_KEY`.

---

## 9. Limitations & Future Enhancements

- **Document Hash Anchoring**: Document `integrityHash` values are currently verified off-chain against MongoDB + Pinata; a separate `DocumentRegistry.sol` contract can be added in a future phase without modifying `IdentityRegistry` V2.
- **Document Pagination UI**: The backend paginates `/api/documents/mine` and `/api/documents/user/:identityId` at `20` items per page; the frontend currently displays page 1.
- **Server-Side Token Revocation**: Adding a Redis/MongoDB token denylist or `HttpOnly` refresh-token cookies is a planned future enhancement.

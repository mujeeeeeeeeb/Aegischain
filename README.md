# AegisChain

Secure digital identity creation and authentication, styled as a Neo-Brutalist SaaS product.

AegisChain registers users, gives each a project-specific identifier (`did:aegischain:<UUID>`), authenticates them with bcrypt + JWT, and exposes a protected identity dashboard.

> **Honesty note:** `did:aegischain:<UUID>` is a *DID-style identifier used by this project*. It is not a standards-compliant W3C DID, it is not resolvable, and nothing is anchored on a blockchain. The system is a conventional centralized web app today, structured so blockchain features can be added later.

## 1. Objectives implemented

1. **Secure digital identity creation and management**: registration, unique `did:aegischain:<UUID>`, MongoDB persistence with timestamps.
2. **Secure authentication and identity verification**: bcrypt hashing, JWT, auth middleware, protected routes, rate limiting, Helmet headers, login/logout, current-user verification.

Authentication (who are you?) is kept separate from authorization (what may you do?). No authorization or blockchain logic exists yet.

## 2. Architecture

```
Browser (React + Vite)  --/api (Vite proxy in dev)-->  Express API  -->  MongoDB
  AuthContext + api.js                                  routes -> middleware -> controllers -> models
```

- The frontend keeps the JWT in `sessionStorage` and sends `Authorization: Bearer <token>`. All token handling is in `client/src/services/api.js` and `context/AuthContext.jsx`.
- Every login and page reload is verified against `GET /api/auth/me`; the server is the source of truth.
- `JWT_SECRET` exists only in `server/.env`. The client has no environment variables.

## 3. Technology stack

React 18, Vite, React Router 6, plain CSS (design tokens) / Node.js, Express 4, MongoDB, Mongoose, bcryptjs, jsonwebtoken, dotenv, helmet, express-rate-limit, cors.

## 4. Folder structure

```
aegischain/
├── client/
│   ├── src/{components,pages,context,services,styles}, App.jsx, main.jsx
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
PORT=5000
MONGODB_URI=mongodb://127.0.0.1:27017/aegischain
JWT_SECRET=<paste the generated secret>
JWT_EXPIRES_IN=1h
```

The server refuses to start if `JWT_SECRET` is missing or shorter than 32 characters. `.env` is git-ignored.

## 9. Start the backend

```powershell
cd aegischain\server
npm run dev
```

Expect `MongoDB connected` and `AegisChain API listening on http://localhost:5000`.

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
- The identifier is not a W3C DID and nothing is on a blockchain.
- Footer "Documentation" link points to a placeholder in `client/src/config.js`; set your repository URL.

## 17. Future blockchain integration

The auth layer is deliberately independent of the identity layer, so later objectives can add:

- Anchoring identity hashes or DID documents on-chain (the immutable `identityId` is the stable key).
- Wallet linking as an extra credential alongside, not instead of, the existing login.
- Smart-contract access control as a separate authorization step after authentication.
- W3C-style Verifiable Credentials issued to an identity.

None of these exist in this version.

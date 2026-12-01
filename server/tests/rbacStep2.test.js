import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/aegischain_test';
process.env.JWT_SECRET = 'test-secret-key-must-be-at-least-32-characters-long';
process.env.CLIENT_ORIGIN = 'http://localhost:5173';

const { createApp } = await import('../app.js');
const { default: User } = await import('../models/User.js');

let mongod;
let server;
let baseUrl;

async function api(path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  return { status: res.status, data };
}

async function registerAndLogin(name, email, role = 'user') {
  const password = 'StrongPassword123!';
  const reg = await api('/api/auth/register', {
    method: 'POST',
    body: { name, email, password },
  });
  assert.equal(reg.status, 201);

  if (role !== 'user') {
    await User.updateOne({ email }, { $set: { role } });
  }

  const login = await api('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(login.status, 200);

  const dbUser = await User.findOne({ email });
  return { token: login.data.token, user: dbUser };
}

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await User.syncIndexes();

  const app = createApp();
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
});

test('1. Unauthenticated users cannot access admin endpoints', async () => {
  const listRes = await api('/api/admin/users');
  assert.equal(listRes.status, 401);
  assert.equal(listRes.data.error.code, 'MISSING_TOKEN');

  const patchRes = await api('/api/admin/users/507f1f77bcf86cd799439011/role', {
    method: 'PATCH',
    body: { role: 'verifier' },
  });
  assert.equal(patchRes.status, 401);
  assert.equal(patchRes.data.error.code, 'MISSING_TOKEN');

  const idRes = await api('/api/admin/identities');
  assert.equal(idRes.status, 401);
  assert.equal(idRes.data.error.code, 'MISSING_TOKEN');
});

test('2. Normal users cannot list users', async () => {
  const standardUser = await registerAndLogin('Standard User', 'standard@example.com', 'user');

  const res = await api('/api/admin/users', { token: standardUser.token });
  assert.equal(res.status, 403);
  assert.equal(res.data.error.code, 'FORBIDDEN');
});

test('3. Verifiers cannot list users or change roles', async () => {
  const verifier = await registerAndLogin('Verifier User', 'verifier@example.com', 'verifier');
  const target = await registerAndLogin('Target User', 'target@example.com', 'user');

  // Verifier cannot list users
  const listRes = await api('/api/admin/users', { token: verifier.token });
  assert.equal(listRes.status, 403);
  assert.equal(listRes.data.error.code, 'FORBIDDEN');

  // Verifier cannot change roles
  const patchRes = await api(`/api/admin/users/${target.user._id}/role`, {
    method: 'PATCH',
    token: verifier.token,
    body: { role: 'admin' },
  });
  assert.equal(patchRes.status, 403);
  assert.equal(patchRes.data.error.code, 'FORBIDDEN');
});

test('4. Verifiers can access the identity directory', async () => {
  const verifier = await registerAndLogin('Verifier Two', 'verifier2@example.com', 'verifier');

  const res = await api('/api/admin/identities', { token: verifier.token });
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.data.identities));
  assert.ok(res.data.pagination);
  assert.ok(res.data.identities.length >= 1);

  // Ensure no password hashes or sensitive fields leak
  for (const item of res.data.identities) {
    assert.equal(item.passwordHash, undefined);
    assert.ok(item.identityId);
  }
});

test('5. Admins can list users', async () => {
  const admin = await registerAndLogin('Super Admin', 'admin@example.com', 'admin');

  const res = await api('/api/admin/users', { token: admin.token });
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.data.users));
  assert.ok(res.data.pagination);
  assert.ok(res.data.pagination.total >= 1);

  // Verify safe projection
  for (const u of res.data.users) {
    assert.equal(u.passwordHash, undefined);
    assert.ok(u._id);
    assert.ok(u.email);
    assert.ok(u.role);
  }
});

test('6. Admins can promote users to verifier', async () => {
  const admin = await registerAndLogin('Admin Alpha', 'adminalpha@example.com', 'admin');
  const candidate = await registerAndLogin('Candidate One', 'candidate1@example.com', 'user');

  const res = await api(`/api/admin/users/${candidate.user._id}/role`, {
    method: 'PATCH',
    token: admin.token,
    body: { role: 'verifier' },
  });

  assert.equal(res.status, 200);
  assert.equal(res.data.user.role, 'verifier');

  const updatedInDb = await User.findById(candidate.user._id);
  assert.equal(updatedInDb.role, 'verifier');
});

test('7. Admins can change roles back to user', async () => {
  const admin = await registerAndLogin('Admin Beta', 'adminbeta@example.com', 'admin');
  const verifierToDemote = await registerAndLogin('Demotee', 'demotee@example.com', 'verifier');

  const res = await api(`/api/admin/users/${verifierToDemote.user._id}/role`, {
    method: 'PATCH',
    token: admin.token,
    body: { role: 'user' },
  });

  assert.equal(res.status, 200);
  assert.equal(res.data.user.role, 'user');

  const updatedInDb = await User.findById(verifierToDemote.user._id);
  assert.equal(updatedInDb.role, 'user');
});

test('8. Invalid roles are rejected', async () => {
  const admin = await registerAndLogin('Admin Gamma', 'admingamma@example.com', 'admin');
  const target = await registerAndLogin('Target Eight', 'target8@example.com', 'user');

  const res = await api(`/api/admin/users/${target.user._id}/role`, {
    method: 'PATCH',
    token: admin.token,
    body: { role: 'superroot' },
  });

  assert.equal(res.status, 400);
  assert.equal(res.data.error.code, 'VALIDATION_ERROR');

  const notStringRes = await api(`/api/admin/users/${target.user._id}/role`, {
    method: 'PATCH',
    token: admin.token,
    body: { role: 123 },
  });

  assert.equal(notStringRes.status, 400);
  assert.equal(notStringRes.data.error.code, 'VALIDATION_ERROR');
});

test('9. Invalid user IDs are rejected', async () => {
  const admin = await registerAndLogin('Admin Delta', 'admindelta@example.com', 'admin');

  // Malformed ID
  const malformedRes = await api('/api/admin/users/not-a-valid-id/role', {
    method: 'PATCH',
    token: admin.token,
    body: { role: 'verifier' },
  });
  assert.equal(malformedRes.status, 400);
  assert.equal(malformedRes.data.error.code, 'VALIDATION_ERROR');

  // Valid ObjectId that does not exist
  const nonExistentId = new mongoose.Types.ObjectId().toString();
  const notFoundRes = await api(`/api/admin/users/${nonExistentId}/role`, {
    method: 'PATCH',
    token: admin.token,
    body: { role: 'verifier' },
  });
  assert.equal(notFoundRes.status, 404);
  assert.equal(notFoundRes.data.error.code, 'USER_NOT_FOUND');
});

test('10. Admins cannot demote themselves', async () => {
  const admin = await registerAndLogin('Admin Epsilon', 'adminepsilon@example.com', 'admin');

  // Attempting to demote self to user
  const selfDemoteRes = await api(`/api/admin/users/${admin.user._id}/role`, {
    method: 'PATCH',
    token: admin.token,
    body: { role: 'user' },
  });
  assert.equal(selfDemoteRes.status, 400);
  assert.equal(selfDemoteRes.data.error.code, 'CANNOT_DEMOTE_SELF');

  // Attempting to demote self to verifier
  const selfToVerifierRes = await api(`/api/admin/users/${admin.user._id}/role`, {
    method: 'PATCH',
    token: admin.token,
    body: { role: 'verifier' },
  });
  assert.equal(selfToVerifierRes.status, 400);
  assert.equal(selfToVerifierRes.data.error.code, 'CANNOT_DEMOTE_SELF');
});

test('11. The last remaining admin cannot be demoted', async () => {
  // Clear all existing users to set up an exact solitary-admin scenario
  await User.deleteMany({});

  const soloAdmin = await registerAndLogin('Sole Admin', 'soleadmin@example.com', 'admin');
  const anotherCaller = await registerAndLogin('Caller Admin', 'calleradmin@example.com', 'admin');

  // There are 2 admins right now (soloAdmin and anotherCaller)
  // anotherCaller can demote soloAdmin
  const demoteFirst = await api(`/api/admin/users/${soloAdmin.user._id}/role`, {
    method: 'PATCH',
    token: anotherCaller.token,
    body: { role: 'user' },
  });
  assert.equal(demoteFirst.status, 200);

  // Now, only 1 admin remains (anotherCaller)
  // Let's create a 3rd user as standard user
  const thirdUser = await registerAndLogin('Third User', 'third@example.com', 'user');

  // In database, count of role: 'admin' is exactly 1
  const adminCount = await User.countDocuments({ role: 'admin' });
  assert.equal(adminCount, 1);

  // If someone tries to demote anotherCaller:
  // (Notice: self-demotion is caught by rule 10, but if attempted through any vector or on another admin when adminCount <= 1)
  // To test the LAST_ADMIN_PROTECTED check on a target:
  // If target is currently admin and role !== 'admin' and adminCount <= 1:
  const soloDemoteAttempt = await api(`/api/admin/users/${anotherCaller.user._id}/role`, {
    method: 'PATCH',
    token: anotherCaller.token,
    body: { role: 'user' },
  });
  // Since anotherCaller is also caller, CANNOT_DEMOTE_SELF fires first.
  // To test LAST_ADMIN_PROTECTED specifically on a target that is NOT the caller:
  // Temporarily promote thirdUser to verifier, then let's test promoting thirdUser to admin, then demoting
  await User.updateOne({ _id: thirdUser.user._id }, { $set: { role: 'admin' } });
  // Now there are 2 admins: anotherCaller and thirdUser
  // anotherCaller demotes thirdUser -> succeeds
  const demoteThird = await api(`/api/admin/users/${thirdUser.user._id}/role`, {
    method: 'PATCH',
    token: anotherCaller.token,
    body: { role: 'user' },
  });
  assert.equal(demoteThird.status, 200);

  // Now admin count is 1. If another request attempts to demote thirdUser (already user): it's not admin so it just updates to user.
  // To test last admin protection on a target who IS admin when caller is NOT the target:
  // Let's verify that when targetUser.role === 'admin' and adminCount <= 1:
  // Create an admin target and demote the caller first so caller is no longer admin? But only admin can call the endpoint.
  // So by definition, if caller is admin AND target is admin AND target !== caller, adminCount is at least 2!
  // BUT in concurrent requests or if an admin demotes another admin when adminCount is 1:
  // Let's verify the guard by setting targetUser.role = 'admin' and caller adminCount = 1:
  // If we have 1 admin in DB (targetAdmin), and another caller token (whose role in DB was changed to verifier after login, or token created for test):
  const targetAdmin = await registerAndLogin('Target Admin', 'targetadmin@example.com', 'admin');
  // At this point: anotherCaller (admin) and targetAdmin (admin) -> adminCount = 2
  // Let's demote anotherCaller in DB directly
  await User.updateOne({ _id: anotherCaller.user._id }, { $set: { role: 'user' } });
  // Now adminCount in DB is 1 (only targetAdmin is admin)
  // If a request bypasses requireRole or anotherCaller had an active admin session before demotion:
  // Wait, requireRole checks req.user.role freshly from DB! So anotherCaller would get 403.
  // To cleanly test LAST_ADMIN_PROTECTED:
  // Create two admins: Admin A and Admin B.
  // Admin A creates a request to demote Admin B.
  // Right before that, Admin A was demoted by someone else in DB.
  // Then Admin A gets 403 from requireRole.
  // But what if targetAdmin is the ONLY admin in DB and we simulate the condition?
  // Let's promote anotherCaller to admin so we have 2 admins:
  await User.updateOne({ _id: anotherCaller.user._id }, { $set: { role: 'admin' } });
  // Demote targetAdmin in DB so adminCount is 1:
  await User.updateOne({ _id: targetAdmin.user._id }, { $set: { role: 'verifier' } });
  // Now adminCount is 1 (anotherCaller is the only admin)
  // Now set targetAdmin back to 'admin', and remove anotherCaller's admin?
  // What if we have a scenario where target is an admin, and adminCount <= 1?
  // The only way target is admin and adminCount <= 1 is if target IS the ONLY admin in the system!
  // And if target attempts self-demotion, CANNOT_DEMOTE_SELF fires (which also protects the last admin).
  // But what if a second admin was deleted from DB mid-flight or adminCount is 1?
  // Let's verify LAST_ADMIN_PROTECTED with a direct test or by mocking countDocuments:
  const countStub = mongoose.Model.countDocuments;
  // If countDocuments returns 1:
  mongoose.Model.countDocuments = async function (...args) {
    if (args[0] && args[0].role === 'admin') return 1;
    return countStub.apply(this, args);
  };
  try {
    // anotherCaller (admin) tries to demote another user who is marked admin:
    await User.updateOne({ _id: thirdUser.user._id }, { $set: { role: 'admin' } });
    const lastAdminRes = await api(`/api/admin/users/${thirdUser.user._id}/role`, {
      method: 'PATCH',
      token: anotherCaller.token,
      body: { role: 'user' },
    });
    assert.equal(lastAdminRes.status, 409);
    assert.equal(lastAdminRes.data.error.code, 'LAST_ADMIN_PROTECTED');
  } finally {
    mongoose.Model.countDocuments = countStub;
  }
});

import { useCallback, useEffect, useMemo, useState } from 'react';
import { adminService } from '../services/adminService.js';
import Alert from './Alert.jsx';
import Button from './Button.jsx';
import RoleBadge from './RoleBadge.jsx';

const ROLE_OPTIONS = ['user', 'verifier', 'admin'];
const PAGE_LIMIT = 10;

export default function UserManagementTable({ currentUserEmail }) {
  const [users, setUsers] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: PAGE_LIMIT, total: 0, totalPages: 1 });
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');

  // Tracks pending role selections and confirmation state per user row
  const [draftRoles, setDraftRoles] = useState({});
  const [confirmingUserId, setConfirmingUserId] = useState(null);
  const [updatingUserId, setUpdatingUserId] = useState(null);

  const fetchUsers = useCallback(async (page = 1) => {
    setLoading(true);
    setError('');
    try {
      const data = await adminService.listUsers({ page, limit: PAGE_LIMIT });
      setUsers(data.users || []);
      setPagination(data.pagination || { page, limit: PAGE_LIMIT, total: 0, totalPages: 1 });
      setDraftRoles({});
      setConfirmingUserId(null);
    } catch (err) {
      setError(err.message || 'Failed to load registered users.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchUsers(1);
  }, [fetchUsers]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.name?.toLowerCase().includes(q) ||
        u.email?.toLowerCase().includes(q)
    );
  }, [users, search]);

  function handleRoleDraftChange(userId, nextRole) {
    setDraftRoles((prev) => ({ ...prev, [userId]: nextRole }));
    setConfirmingUserId(null);
    setError('');
    setStatusMessage('');
  }

  async function handleConfirmRoleChange(user) {
    const targetRole = draftRoles[user._id] || user.role;
    if (targetRole === user.role) {
      setConfirmingUserId(null);
      return;
    }

    setUpdatingUserId(user._id);
    setError('');
    setStatusMessage('');
    try {
      const res = await adminService.updateUserRole(user._id, targetRole);
      setStatusMessage(res.message || `Updated ${user.name}'s role to '${targetRole}'.`);
      setConfirmingUserId(null);
      await fetchUsers(pagination.page);
    } catch (err) {
      if (err.code === 'CANNOT_DEMOTE_SELF') {
        setError('You cannot demote your own administrator account.');
      } else if (err.code === 'LAST_ADMIN_PROTECTED') {
        setError('Cannot demote the last remaining administrator.');
      } else {
        setError(err.message || 'Could not update user role.');
      }
      setConfirmingUserId(null);
    } finally {
      setUpdatingUserId(null);
    }
  }

  return (
    <section className="card card--lg rbac-card" aria-labelledby="user-mgmt-heading">
      <div className="rbac-card__head">
        <div>
          <span className="badge badge--charcoal">ADMIN ONLY</span>
          <h2 id="user-mgmt-heading">USER MANAGEMENT</h2>
          <p className="muted">
            View registered AegisChain accounts and manage access roles. Role changes take effect immediately on the backend.
          </p>
        </div>
        <Button type="button" variant="white" size="sm" onClick={() => fetchUsers(pagination.page)} disabled={loading}>
          {loading ? 'REFRESHING...' : 'REFRESH'}
        </Button>
      </div>

      <div className="rbac-toolbar">
        <div className="field rbac-search">
          <label htmlFor="user-search">Search Users</label>
          <input
            id="user-search"
            type="search"
            placeholder="Filter by name or email..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="rbac-meta">
          <span className="pill pill--white">
            TOTAL: {pagination.total}
          </span>
        </div>
      </div>

      {error && <Alert type="error" title="Action Blocked">{error}</Alert>}
      {statusMessage && <Alert type="success" title="Role Updated">{statusMessage}</Alert>}

      {loading ? (
        <div className="rbac-empty" role="status">Loading users...</div>
      ) : filteredUsers.length === 0 ? (
        <div className="rbac-empty">
          {search.trim() ? 'No users on this page match your search.' : 'No registered users found.'}
        </div>
      ) : (
        <div className="rbac-table-wrap">
          <table className="rbac-table">
            <thead>
              <tr>
                <th>User</th>
                <th>AegisChain DID</th>
                <th>Role</th>
                <th>Linked Wallet</th>
                <th>Registered</th>
                <th>Change Role</th>
              </tr>
            </thead>
            <tbody>
              {filteredUsers.map((u) => {
                const selectedRole = draftRoles[u._id] ?? u.role;
                const hasPendingChange = selectedRole !== u.role;
                const isConfirming = confirmingUserId === u._id;
                const isUpdating = updatingUserId === u._id;
                const isSelf = currentUserEmail && u.email?.toLowerCase() === currentUserEmail.toLowerCase();

                return (
                  <tr key={u._id}>
                    <td>
                      <div className="rbac-user-name">
                        <strong>{u.name}</strong>
                        {isSelf && <span className="pill pill--white">YOU</span>}
                      </div>
                      <div className="muted rbac-sub">{u.email}</div>
                    </td>
                    <td>
                      <code className="rbac-mono wrap">{u.identityId}</code>
                    </td>
                    <td>
                      <RoleBadge role={u.role} />
                    </td>
                    <td>
                      {u.walletAddress ? (
                        <code className="rbac-mono wrap">{u.walletAddress}</code>
                      ) : (
                        <span className="muted">Not Linked</span>
                      )}
                    </td>
                    <td className="rbac-sub">
                      {u.createdAt ? new Date(u.createdAt).toLocaleDateString() : '—'}
                    </td>
                    <td>
                      <div className="rbac-role-actions">
                        <select
                          aria-label={`Role for ${u.email}`}
                          className="rbac-select"
                          value={selectedRole}
                          onChange={(e) => handleRoleDraftChange(u._id, e.target.value)}
                          disabled={isUpdating}
                        >
                          {ROLE_OPTIONS.map((r) => (
                            <option key={r} value={r}>
                              {r.toUpperCase()}
                            </option>
                          ))}
                        </select>

                        {hasPendingChange && !isConfirming && (
                          <Button
                            type="button"
                            variant="yellow"
                            size="sm"
                            onClick={() => setConfirmingUserId(u._id)}
                            disabled={isUpdating}
                          >
                            UPDATE
                          </Button>
                        )}

                        {isConfirming && (
                          <div className="rbac-confirm-bar">
                            <Button
                              type="button"
                              variant="yellow"
                              size="sm"
                              onClick={() => handleConfirmRoleChange(u)}
                              disabled={isUpdating}
                            >
                              {isUpdating ? 'SAVING...' : 'CONFIRM'}
                            </Button>
                            <Button
                              type="button"
                              variant="white"
                              size="sm"
                              onClick={() => {
                                setDraftRoles((prev) => ({ ...prev, [u._id]: u.role }));
                                setConfirmingUserId(null);
                              }}
                              disabled={isUpdating}
                            >
                              CANCEL
                            </Button>
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {pagination.totalPages > 1 && (
        <div className="rbac-pagination">
          <Button
            type="button"
            variant="white"
            size="sm"
            onClick={() => fetchUsers(pagination.page - 1)}
            disabled={loading || pagination.page <= 1}
          >
            ← PREVIOUS
          </Button>
          <span className="rbac-page-info">
            Page {pagination.page} of {pagination.totalPages}
          </span>
          <Button
            type="button"
            variant="white"
            size="sm"
            onClick={() => fetchUsers(pagination.page + 1)}
            disabled={loading || pagination.page >= pagination.totalPages}
          >
            NEXT →
          </Button>
        </div>
      )}
    </section>
  );
}

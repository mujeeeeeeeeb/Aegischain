const ROLE_CONFIG = {
  admin: { label: 'ADMIN', className: 'pill pill--charcoal' },
  verifier: { label: 'VERIFIER', className: 'pill pill--sage' },
  user: { label: 'USER', className: 'pill' },
};

export default function RoleBadge({ role }) {
  const normalized = typeof role === 'string' ? role.trim().toLowerCase() : '';
  const config = ROLE_CONFIG[normalized] || {
    label: normalized ? normalized.toUpperCase() : 'UNKNOWN',
    className: 'pill pill--white',
  };

  return <span className={config.className}>{config.label}</span>;
}

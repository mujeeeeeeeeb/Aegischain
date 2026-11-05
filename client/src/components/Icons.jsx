// Small inline SVG icon set. All icons inherit color via currentColor and are decorative (aria-hidden).
const base = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 3, strokeLinecap: 'square', strokeLinejoin: 'miter', 'aria-hidden': true, focusable: 'false' };

export const CheckIcon = ({ size = 22 }) => (<svg {...base} width={size} height={size}><path d="M4 12.500l5 5L20 6.500" /></svg>);
export const XIcon = ({ size = 22 }) => (<svg {...base} width={size} height={size}><path d="M5 5l14 14M19 5L5 19" /></svg>);
export const MenuIcon = ({ size = 26 }) => (<svg {...base} width={size} height={size}><path d="M3 6h18M3 12h18M3 18h18" /></svg>);
export const CloseIcon = XIcon;
export const EyeIcon = ({ size = 20 }) => (<svg {...base} strokeWidth={2.500} width={size} height={size}><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>);
export const EyeOffIcon = ({ size = 20 }) => (<svg {...base} strokeWidth={2.500} width={size} height={size}><path d="M2 12s4-7 10-7c2 0 3.800.6 5.300 1.500M22 12s-4 7-10 7c-2 0-3.800-.6-5.300-1.500M4 4l16 16" /></svg>);
export const CopyIcon = ({ size = 18 }) => (<svg {...base} strokeWidth={2.500} width={size} height={size}><rect x="8" y="8" width="12" height="12" /><path d="M16 8V4H4v12h4" /></svg>);
export const ShieldIcon = ({ size = 30 }) => (<svg {...base} strokeWidth={2.500} width={size} height={size}><path d="M12 3l8 3v6c0 5-3.400 8-8 9-4.600-1-8-4-8-9V6z" /></svg>);
export const FingerprintIcon = ({ size = 30 }) => (<svg {...base} strokeWidth={2.500} width={size} height={size}><path d="M6 10a6 6 0 0112 0v3M9 20c1-2 1.500-4 1.500-7a1.500 1.500 0 013 0c0 3-.5 6-2 8M6 14v2c0 2-.5 3-1.500 4M15 20c1-2 1.500-4 1.500-6" /></svg>);
export const UserCheckIcon = ({ size = 30 }) => (<svg {...base} strokeWidth={2.500} width={size} height={size}><circle cx="9" cy="8" r="4" /><path d="M2 21c0-4 3-7 7-7s7 3 7 7M16 11l2.500 2.500L23 9" /></svg>);
export const KeyIcon = ({ size = 30 }) => (<svg {...base} strokeWidth={2.500} width={size} height={size}><circle cx="8" cy="15" r="4" /><path d="M11 12l9-9M16 7l3 3" /></svg>);
export const LockIcon = ({ size = 30 }) => (<svg {...base} strokeWidth={2.500} width={size} height={size}><rect x="4" y="11" width="16" height="10" /><path d="M8 11V7a4 4 0 018 0v4" /></svg>);
export const ChainIcon = ({ size = 30 }) => (<svg {...base} strokeWidth={2.500} width={size} height={size}><path d="M10 14a4 4 0 005.600 0l3-3a4 4 0 00-5.600-5.600l-1 1M14 10a4 4 0 00-5.600 0l-3 3a4 4 0 005.600 5.600l1-1" /></svg>);

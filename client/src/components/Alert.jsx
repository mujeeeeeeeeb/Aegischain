import { CheckIcon, XIcon } from './Icons.jsx';

// Neo-Brutalist alert box (replaces window.alert). Includes an icon + text label, not just color.
export default function Alert({ type = 'error', title, children }) {
  return (
    <div className={`alert alert--${type}`} role={type === 'error' ? 'alert' : 'status'}>
      <span className="alert__icon">{type === 'error' ? <XIcon size={18} /> : <CheckIcon size={18} />}</span>
      <div>
        <strong>{title || (type === 'error' ? 'Error' : 'Success')}</strong>
        <p>{children}</p>
      </div>
    </div>
  );
}

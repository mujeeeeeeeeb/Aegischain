import { useEffect, useRef, useState } from 'react';
import { CopyIcon } from './Icons.jsx';

export default function CopyButton({ value, label = 'Copy identity ID' }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setFailed(false);
    } catch {
      setFailed(true); // Clipboard API needs https or localhost and user permission
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { setCopied(false); setFailed(false); }, 2000);
  }

  return (
    <button type="button" className="btn btn--yellow btn--sm copy-btn" onClick={handleCopy} aria-label={label}>
      <CopyIcon />
      <span aria-live="polite">{copied ? 'COPIED!' : failed ? 'COPY FAILED' : 'COPY'}</span>
    </button>
  );
}

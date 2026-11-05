import { Link } from 'react-router-dom';

/**
 * Reusable Neo-Brutalist button.
 * variant: 'primary' (black) | 'yellow' | 'white' | 'sage'
 * Renders a <Link> when `to` is passed, otherwise a <button>.
 */
export default function Button({ to, variant = 'primary', size = 'md', className = '', children, ...rest }) {
  const classes = `btn btn--${variant} btn--${size} ${className}`.trim();
  if (to) return <Link to={to} className={classes} {...rest}>{children}</Link>;
  return <button className={classes} {...rest}>{children}</button>;
}

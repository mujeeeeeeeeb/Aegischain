const WORDS = ['DIGITAL IDENTITY', 'AUTHENTICATION', 'VERIFICATION', 'PRIVACY', 'ACCESS CONTROL', 'BLOCKCHAIN READY'];

export default function TrustBar() {
  // The list is rendered twice so the -50% translate loops seamlessly. The copy is hidden from screen readers.
  const items = (hidden) => (
    <ul className="marquee__group" aria-hidden={hidden || undefined}>
      {WORDS.map((w) => (<li key={w}>{w} •</li>))}
    </ul>
  );
  return (
    <section className="trust on-dark" aria-label="Core concepts">
      <div className="marquee">
        <div className="marquee__track">{items(false)}{items(true)}</div>
      </div>
    </section>
  );
}

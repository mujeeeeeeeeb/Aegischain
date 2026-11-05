const PERSONAS = [
  { tag: 'Individuals', cls: 'sage', text: 'Maintain a consistent digital identity for secure platform access.' },
  { tag: 'Organizations', cls: 'yellow', text: 'Build secure authentication and identity verification into digital services.' },
  { tag: 'Developers', cls: 'charcoal', text: 'Build applications on top of an identity layer designed for future decentralized integrations.' },
];

export default function Personas() {
  return (
    <section className="section section--white" id="about">
      <div className="container">
        <h2 className="section__title">Who it is for</h2>
        <div className="grid-3">
          {PERSONAS.map((p) => (
            <article className={`card card--lg persona persona--${p.cls} ${p.cls === 'charcoal' ? 'on-dark' : ''}`} key={p.tag}>
              <span className="pill pill--white">{p.tag}</span>
              <h3>{p.tag}</h3>
              <p>{p.text}</p>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

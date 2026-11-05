const STEPS = [
  { n: '01', color: 'sage', title: 'Create Identity', text: 'User provides their name, email and secure password.' },
  { n: '02', color: 'yellow', title: 'Secure Authentication', text: 'Password is hashed and authentication credentials are verified.' },
  { n: '03', color: 'white', title: 'Verify & Access', text: 'A JWT allows authenticated users to access protected AegisChain resources.' },
];

export default function HowItWorks() {
  return (
    <section className="section section--charcoal on-dark" id="how-it-works">
      <div className="container">
        <h2 className="section__title">How it works</h2>
        <ol className="steps">
          {STEPS.map((s) => (
            <li className="step" key={s.n}>
              <span className={`step__circle step__circle--${s.color}`}>{s.n}</span>
              <h3>{s.title}</h3>
              <p>{s.text}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

import Button from '../Button.jsx';

export default function FinalCta() {
  return (
    <section className="section section--yellow dots cta">
      <div className="container cta__inner">
        <h2>Own Your Digital Identity.</h2>
        <p>Create your AegisChain identity and experience secure authentication.</p>
        <div className="hero__cta hero__cta--center">
          <Button to="/register">Create Identity</Button>
          <Button to="/login" variant="white">Login</Button>
        </div>
      </div>
    </section>
  );
}

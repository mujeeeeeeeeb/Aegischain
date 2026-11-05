import { CheckIcon, XIcon } from '../Icons.jsx';

const PROBLEMS = ['Centralized identity silos', 'Reused credentials', 'Weak identity verification', 'Fragmented authentication', 'Limited user control'];
const SOLUTIONS = ['Unique digital identity', 'Secure password hashing', 'Token-based authentication', 'Identity verification', 'Blockchain-ready architecture'];

export default function ProblemSolution() {
  return (
    <section className="section section--white">
      <div className="container split-cards">
        <article className="card card--lg card--muted">
          <h2>Traditional Identity Systems</h2>
          <ul className="icon-list">
            {PROBLEMS.map((p) => (<li key={p}><span className="icon-list__mark icon-list__mark--x"><XIcon size={16} /></span>{p}</li>))}
          </ul>
        </article>
        <article className="card card--lg card--yellow">
          <h2>AegisChain Identity Layer</h2>
          <ul className="icon-list">
            {SOLUTIONS.map((s) => (<li key={s}><span className="icon-list__mark icon-list__mark--check"><CheckIcon size={16} /></span>{s}</li>))}
          </ul>
        </article>
      </div>
    </section>
  );
}

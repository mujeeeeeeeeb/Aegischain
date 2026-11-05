import FinalCta from '../components/landing/FinalCta.jsx';
import Features from '../components/landing/Features.jsx';
import Hero from '../components/landing/Hero.jsx';
import HowItWorks from '../components/landing/HowItWorks.jsx';
import Personas from '../components/landing/Personas.jsx';
import ProblemSolution from '../components/landing/ProblemSolution.jsx';
import SecuritySection from '../components/landing/SecuritySection.jsx';
import TrustBar from '../components/landing/TrustBar.jsx';
import Footer from '../components/Footer.jsx';
import Navbar from '../components/Navbar.jsx';
import '../styles/landing.css';

// Yellow hero > Charcoal trust bar > White problem/solution > Yellow features > Charcoal how-it-works
// > White personas > Sage security > Yellow CTA > Charcoal footer
export default function Landing() {
  return (
    <>
      <Navbar />
      <main>
        <Hero />
        <TrustBar />
        <ProblemSolution />
        <Features />
        <HowItWorks />
        <Personas />
        <SecuritySection />
        <FinalCta />
      </main>
      <Footer />
    </>
  );
}

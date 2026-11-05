import Button from '../components/Button.jsx';
import Navbar from '../components/Navbar.jsx';

export default function NotFound() {
  return (
    <>
      <Navbar />
      <main className="fullpage-msg">
        <h1>404</h1>
        <p>That page does not exist.</p>
        <Button to="/">Back to home</Button>
      </main>
    </>
  );
}

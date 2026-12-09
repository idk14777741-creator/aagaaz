import { Link } from 'react-router-dom';

export function NotFound() {
  return (
    <div className="screen" data-world="gateway">
      <span className="kicker">404</span>
      <h1>This path leads nowhere.</h1>
      <p>The page you followed is not part of AAGAAZ.</p>
      <Link className="btn" to="/">
        Return to the gate
      </Link>
    </div>
  );
}

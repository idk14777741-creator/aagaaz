import { Link } from 'react-router-dom';
import { EVENT } from '../../shared/event-config';

/**
 * The standing header for every act of the experience: the mark, the date of
 * the evening, and the quiet way out to the organiser console.
 */
export function SceneChrome() {
  return (
    <header className="chrome">
      <Link className="chrome__mark" to="/" aria-label="AAGAAZ home">
        AAGAAZ
      </Link>
      <nav className="chrome__nav" aria-label="Secondary">
        <span className="chrome__date" aria-hidden="true">
          {EVENT.dateShort}
        </span>
        <Link className="chrome__link" to="/admin">
          Organisers
        </Link>
      </nav>
    </header>
  );
}

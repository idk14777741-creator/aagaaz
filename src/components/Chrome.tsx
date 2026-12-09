import { Link } from 'react-router-dom';
import { EVENT } from '../../shared/event-config';

/**
 * The standing header for every act of the experience: the mark, the date of
 * the evening, and the two quiet ways out (find a pass, organisers).
 */
export function SceneChrome({ onFind }: { onFind: () => void }) {
  return (
    <header className="chrome">
      <Link className="chrome__mark" to="/" aria-label="AAGAAZ home">
        AAGAAZ
      </Link>
      <nav className="chrome__nav" aria-label="Secondary">
        <span className="chrome__date" aria-hidden="true">
          {EVENT.dateShort}
        </span>
        <button type="button" className="chrome__link" onClick={onFind}>
          Find my invitation
        </button>
        <Link className="chrome__link" to="/admin">
          Organisers
        </Link>
      </nav>
    </header>
  );
}

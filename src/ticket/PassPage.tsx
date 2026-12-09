import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import QRCode from 'qrcode';
import gsap from 'gsap';
import { EVENT, THEMES } from '../../shared/event-config';
import type { TicketView } from '../../shared/types';
import { api, ApiError, errorMessage } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { prefersReducedMotion } from '../lib/motion';
import { InvitationCanvas } from '../components/InvitationCanvas';
import {
  downloadInvitationPdf,
  downloadInvitationPng,
  downloadInvitationShare,
} from '../lib/invitation/download';
import type { InvitationData } from '../lib/invitation/render';

type State =
  | { status: 'loading' }
  | { status: 'ready'; view: TicketView }
  | { status: 'invalid'; message: string };

function TicketQr({ url }: { url: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    // 4-module quiet zone and 2× the display size keep this scannable from
    // another phone's screen.
    // The stylesheet owns the displayed size; writing inline dimensions here
    // would stretch the canvas across the rail and crush the copy beside it.
    QRCode.toCanvas(canvas, url, {
      errorCorrectionLevel: 'M',
      margin: 4,
      width: 560,
      color: { dark: '#0b0a09', light: '#ffffff' },
    })
      .then(() => {
        // qrcode writes inline pixel dimensions; clearing them lets the layout
        // keep the code square on every screen instead of letting max-width
        // squash it out of proportion.
        canvas.style.removeProperty('width');
        canvas.style.removeProperty('height');
      })
      .catch(() => undefined);
  }, [url]);

  return <canvas ref={ref} aria-label="QR code for this pass" role="img" />;
}

export function PassPage() {
  const { token = '' } = useParams();
  const [params] = useSearchParams();
  const fresh = params.get('reveal') === '1';
  const [state, setState] = useState<State>({ status: 'loading' });
  const [download, setDownload] = useState<'idle' | 'png' | 'pdf' | 'share'>('idle');
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading' });
    api<TicketView>(`/api/t/${encodeURIComponent(token)}`, { signal: controller.signal })
      .then((view) => setState({ status: 'ready', view }))
      .catch((error) => {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setState({
          status: 'invalid',
          message:
            error instanceof ApiError && error.status === 404
              ? 'This pass does not exist. Check the link, or use “Find my invitation” to have your pass emailed to you.'
              : errorMessage(error),
        });
      });
    return () => controller.abort();
  }, [token]);

  useEffect(() => {
    if (state.status !== 'ready' || !fresh || prefersReducedMotion()) return;
    const root = rootRef.current;
    if (!root) return;
    const context = gsap.context(() => {
      gsap.from('[data-reveal-pass]', {
        y: 26,
        opacity: 0,
        duration: 1.2,
        stagger: 0.1,
        ease: 'power3.out',
        delay: 0.15,
      });
    }, root);
    return () => context.revert();
  }, [state.status, fresh]);

  if (state.status === 'loading') {
    return (
      <div className="screen" data-world="gateway">
        <span className="kicker">Pass</span>
        <h1>Opening your invitation</h1>
        <span className="spinner" aria-label="Loading" />
      </div>
    );
  }

  if (state.status === 'invalid') {
    return (
      <div className="screen" data-world="gateway">
        <span className="kicker">AAGAAZ</span>
        <h1>We cannot open that pass.</h1>
        <p>{state.message}</p>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', justifyContent: 'center' }}>
          <Link className="btn" to="/?step=crossing">
            Return to the gate
          </Link>
          <Link className="btn btn--ghost" to="/">
            Find my pass
          </Link>
        </div>
      </div>
    );
  }

  const view = state.view;
  const world = THEMES[view.theme];
  const url = `${window.location.origin}/t/${token}`;
  const data: InvitationData = {
    name: view.name,
    theme: view.theme,
    ticketCode: view.code,
    ticketUrl: url,
  };

  const runDownload = async (kind: 'png' | 'pdf' | 'share') => {
    setDownload(kind);
    setDownloadError(null);
    try {
      if (kind === 'png') await downloadInvitationPng(data);
      else if (kind === 'pdf') await downloadInvitationPdf(data);
      else await downloadInvitationShare(data);
    } catch (error) {
      setDownloadError(
        error instanceof Error
          ? error.message
          : 'The download did not start. Long-press the artwork to save it instead.',
      );
    } finally {
      setDownload('idle');
    }
  };

  return (
    <div className="pass" data-world={view.theme} ref={rootRef}>
      <div className="pass__bg" aria-hidden="true">
        <img src={world.art.wide} alt="" decoding="async" />
      </div>

      <header className="chrome">
        <Link className="chrome__mark" to="/">
          AAGAAZ
        </Link>
        <nav className="chrome__nav" aria-label="Secondary">
          <span className="chrome__date">{EVENT.dateShort}</span>
          <Link className="chrome__link" to="/">
            Home
          </Link>
        </nav>
      </header>

      <main className="pass__main">
        <div className="pass__art" data-reveal-pass>
          <InvitationCanvas data={data} />
          <div className="pass__actions">
            <button
              type="button"
              className="btn btn--solid"
              onClick={() => void runDownload('png')}
              disabled={download !== 'idle'}
            >
              {download === 'png' ? <span className="spinner" /> : <span className="btn__arrow">↓</span>}
              {download === 'png' ? 'Rendering' : 'Download PNG'}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => void runDownload('pdf')}
              disabled={download !== 'idle'}
            >
              {download === 'pdf' ? <span className="spinner" /> : <span className="btn__arrow">↓</span>}
              {download === 'pdf' ? 'Rendering' : 'Print PDF'}
            </button>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => void runDownload('share')}
              disabled={download !== 'idle'}
            >
              {download === 'share' ? <span className="spinner" /> : <span className="btn__arrow">↓</span>}
              {download === 'share' ? 'Preparing' : 'Share image'}
            </button>
          </div>
          {downloadError && (
            <div className="notice notice--error" role="alert">
              <div>
                <span className="notice__title">Download failed</span>
                {downloadError}
              </div>
            </div>
          )}
          <p className="pass__note">
            PNG is 1728 × 2445 pixels — sharp enough to print at A5 and small enough to keep.
            The PDF is A4 and print-ready. Your QR stays scannable from another phone.
          </p>
        </div>

        <div className="pass__rail">
          <span className="pass__status" data-state={view.state} data-reveal-pass>
            <span className="pass__status-dot" aria-hidden="true" />
            {view.state === 'valid'
              ? 'Valid pass · not yet used'
              : view.state === 'revoked'
                ? 'Revoked by the organisers'
                : 'Checked in at the gate'}
          </span>

          <div data-reveal-pass>
            <span className="kicker">Admit one</span>
            <h1 className="pass__name">{view.name}</h1>
          </div>

          <div className="pass__meta" data-reveal-pass>
            <div>
              <span className="kicker">Date</span>
              <span>
                {EVENT.dateLabel}
                {EVENT.time ? ` · ${EVENT.time}` : ''}
              </span>
            </div>
            <div>
              <span className="kicker">World</span>
              <span>
                {world.name} · {world.place}
              </span>
            </div>
            <div>
              <span className="kicker">Venue</span>
              <span>{EVENT.venue.hall}</span>
            </div>
            <div>
              <span className="kicker">Dress code</span>
              <span>
                {EVENT.dressCode.map((item) => `${item.label} ${item.value}`).join(' · ')}
              </span>
            </div>
          </div>

          <div className="pass__code" data-reveal-pass>
            <span className="kicker">Pass code</span>
            <strong>{view.code}</strong>
          </div>

          <div className="pass__qr" data-reveal-pass>
            <TicketQr url={url} />
            <div className="pass__qr-copy">
              <span className="kicker kicker--accent">At the gate</span>
              <span style={{ fontSize: 12.5, color: 'var(--ivory-70)' }}>
                Present this code to the organizer. It is checked live and can be used once.
              </span>
            </div>
          </div>

          {view.state === 'checked_in' && (
            <div className="notice" data-reveal-pass>
              <div>
                <span className="notice__title">Entry recorded</span>
                {formatDateTime(view.checkedInAt)}
                {view.checkedInBy ? ` · ${view.checkedInBy}` : ''}
              </div>
            </div>
          )}

          {view.state === 'revoked' && (
            <div className="notice notice--error" data-reveal-pass>
              <div>
                <span className="notice__title">This pass was revoked</span>
                The organisers have voided this ticket. Speak to them at the desk if this is a
                mistake.
              </div>
            </div>
          )}

          <p className="pass__note" data-reveal-pass>
            This link is your pass. Anyone holding it can view it, so keep it to yourself. If you
            change devices, open this same link — your pass is never re-issued.
          </p>
        </div>
      </main>

      <footer className="foot">
        <span className="foot__copy">{EVENT.hosts}</span>
        <span className="foot__copy">
          {EVENT.venue.line} · {EVENT.tagline}
        </span>
      </footer>
    </div>
  );
}

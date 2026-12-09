import { useEffect, useRef, useState } from 'react';
import type { Html5Qrcode } from 'html5-qrcode';
import type { CheckInResult } from '../../shared/types';
import { api, errorMessage } from '../lib/api';
import { formatTime, themeLabel } from '../lib/format';

type Camera = 'off' | 'starting' | 'on' | 'denied' | 'unavailable';

const READER_ID = 'aagaaz-reader';
const SOUND_KEY = 'aagaaz:scanner-sound';

function cameraMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  if (/NotAllowed|Permission|denied/i.test(raw)) {
    return 'Camera permission was refused. Allow camera access in your browser settings, then press Start again — or type the pass code below.';
  }
  if (/NotFound|Requested device not found|no camera/i.test(raw)) {
    return 'No camera was found on this device. Use manual entry below.';
  }
  if (/NotReadable|TrackStart/i.test(raw)) {
    return 'The camera is busy in another app. Close it and try again, or use manual entry.';
  }
  return `The camera could not start (${raw.slice(0, 120)}). Use manual entry below.`;
}

function playTone(ok: boolean): void {
  try {
    const AudioCtor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return;
    const context = new AudioCtor();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = ok ? 880 : 240;
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.12, context.currentTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + (ok ? 0.18 : 0.32));
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + (ok ? 0.2 : 0.34));
    oscillator.onended = () => void context.close().catch(() => undefined);
  } catch {
    /* sound is a nicety, never a failure */
  }
}

interface HistoryEntry {
  id: string;
  outcome: CheckInResult['outcome'];
  label: string;
  at: string;
}

export function Scanner() {
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const pausedUntil = useRef(0);
  const lastScan = useRef<{ text: string; at: number } | null>(null);
  const mounted = useRef(true);

  const [camera, setCamera] = useState<Camera>('off');
  const [cameraNote, setCameraNote] = useState<string | null>(null);
  const [devices, setDevices] = useState<{ id: string; label: string }[]>([]);
  const [deviceIndex, setDeviceIndex] = useState(0);
  const [result, setResult] = useState<CheckInResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [manual, setManual] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const [sound, setSound] = useState(() => {
    try {
      return localStorage.getItem(SOUND_KEY) !== 'off';
    } catch {
      return true;
    }
  });
  const [history, setHistory] = useState<HistoryEntry[]>([]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const scanner = scannerRef.current;
      scannerRef.current = null;
      if (scanner?.isScanning) void scanner.stop().catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(SOUND_KEY, sound ? 'on' : 'off');
    } catch {
      /* private mode */
    }
  }, [sound]);

  const verify = async (code: string) => {
    setChecking(true);
    setManualError(null);
    try {
      const response = await api<CheckInResult>('/api/admin/tickets/checkin', {
        method: 'POST',
        json: { code },
      });
      if (!mounted.current) return;
      setResult(response);
      setHistory((entries) =>
        [
          {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            outcome: response.outcome,
            label: response.attendee?.name ?? code.slice(0, 18),
            at: new Date().toISOString(),
          },
          ...entries,
        ].slice(0, 8),
      );
      if (sound) playTone(response.outcome === 'new');
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate?.(response.outcome === 'new' ? 55 : [35, 55, 35]);
      }
    } catch (caught) {
      if (!mounted.current) return;
      setManualError(errorMessage(caught));
    } finally {
      if (mounted.current) setChecking(false);
    }
  };

  const onDecoded = (text: string) => {
    const now = Date.now();
    if (now < pausedUntil.current) return;
    const previous = lastScan.current;
    if (previous && previous.text === text && now - previous.at < 8000) return;
    lastScan.current = { text, at: now };
    pausedUntil.current = now + 2500;
    void verify(text);
  };

  const start = async (deviceId?: string) => {
    setCamera('starting');
    setCameraNote(null);
    try {
      const { Html5Qrcode } = await import('html5-qrcode');
      if (!scannerRef.current) {
        scannerRef.current = new Html5Qrcode(READER_ID, { verbose: false });
      }
      await scannerRef.current.start(
        deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'environment' },
        {
          fps: 10,
          qrbox: (viewWidth, viewHeight) => {
            const edge = Math.floor(Math.min(viewWidth, viewHeight) * 0.72);
            return { width: edge, height: edge };
          },
          aspectRatio: 1,
        },
        onDecoded,
        () => undefined,
      );
      if (!mounted.current) return;
      setCamera('on');
      const list = await Html5Qrcode.getCameras().catch(() => []);
      if (mounted.current) {
        setDevices(list.map((item) => ({ id: item.id, label: item.label || 'Camera' })));
      }
    } catch (error) {
      if (!mounted.current) return;
      const message = cameraMessage(error);
      setCamera(/no camera|NotFound/i.test(message) ? 'unavailable' : 'denied');
      setCameraNote(message);
      try {
        scannerRef.current?.clear();
      } catch {
        /* nothing to clear */
      }
      scannerRef.current = null;
    }
  };

  const stop = async () => {
    const scanner = scannerRef.current;
    scannerRef.current = null;
    try {
      if (scanner?.isScanning) await scanner.stop();
      scanner?.clear();
    } catch {
      /* scanner already stopped */
    }
    setCamera('off');
  };

  const switchCamera = async () => {
    if (devices.length < 2) return;
    const next = (deviceIndex + 1) % devices.length;
    setDeviceIndex(next);
    await stop();
    await start(devices[next].id);
  };

  const submitManual = async (event: React.FormEvent) => {
    event.preventDefault();
    if (manual.trim().length < 4) {
      setManualError('Enter a pass code or paste the scanned link.');
      return;
    }
    await verify(manual.trim());
  };

  const outcomeLabel =
    result?.outcome === 'new'
      ? 'Entry recorded'
      : result?.outcome === 'duplicate'
        ? 'Already checked in'
        : result?.outcome === 'revoked'
          ? 'Pass revoked'
          : 'Invalid pass';

  return (
    <div className="admin__body">
      <div className="admin__head">
        <div>
          <span className="kicker">Door control</span>
          <h1>Scanner</h1>
        </div>
        <div className="admin__head-actions scanner__status">
          <span className="net" data-online={online}>
            <span className="net__dot" aria-hidden="true" />
            {online ? 'Online' : 'Offline — check-in will fail'}
          </span>
          <span className="hint-row">
            {camera === 'on' ? 'Camera live' : camera === 'starting' ? 'Starting…' : 'Camera off'}
          </span>
          <button
            type="button"
            className="btn btn--sm"
            aria-pressed={sound}
            onClick={() => setSound((value) => !value)}
          >
            Sound {sound ? 'on' : 'off'}
          </button>
        </div>
      </div>

      {!online && (
        <div className="notice notice--warn" role="alert">
          <div>
            <span className="notice__title">No connection</span>
            Check-ins are verified by the server and cannot be recorded offline. Reconnect, or use
            the printed attendee export for manual admission and reconcile later.
          </div>
        </div>
      )}

      <div className="scanner">
        <div className="panel">
          <div className="panel__head">
            <span className="panel__title">Camera</span>
            <div className="admin__head-actions">
              {camera === 'on' ? (
                <>
                  {devices.length > 1 && (
                    <button type="button" className="btn btn--sm" onClick={() => void switchCamera()}>
                      Switch camera
                    </button>
                  )}
                  <button type="button" className="btn btn--sm" onClick={() => void stop()}>
                    Stop
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn--sm btn--solid"
                  onClick={() => void start()}
                  disabled={camera === 'starting'}
                >
                  {camera === 'starting' ? 'Starting…' : 'Start camera'}
                </button>
              )}
            </div>
          </div>
          <div className="panel__body" style={{ padding: 0 }}>
            <div className="scanner__viewport">
              <div id={READER_ID} />
              {camera !== 'on' && (
                <div className="scanner__placeholder">
                  <span className="kicker">Camera</span>
                  <p>
                    {camera === 'denied' || camera === 'unavailable'
                      ? cameraNote
                      : 'Point the camera at the QR code on a student’s pass. Camera access is required.'}
                  </p>
                </div>
              )}
              {camera === 'on' && <div className="scanner__frame" aria-hidden="true" />}
            </div>
            {cameraNote && camera !== 'on' && (
              <div style={{ padding: 16 }}>
                <div className="notice notice--warn">
                  <div>
                    <span className="notice__title">Camera unavailable</span>
                    {cameraNote}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="panel">
          <div className="panel__head">
            <span className="panel__title">Verification</span>
            {checking && <span className="spinner" aria-label="Checking" />}
          </div>
          <div className="panel__body" style={{ display: 'grid', gap: 16 }}>
            <div
              className="result"
              data-state={result?.state ?? 'idle'}
              data-outcome={result?.outcome ?? 'idle'}
              aria-live="polite"
            >
              {!result && !checking && (
                <>
                  <span className="result__state" style={{ color: 'var(--ivory-38)' }}>
                    Waiting
                  </span>
                  <p className="result__hint">
                    Scanned passes are verified on the server. A used pass is reported as already
                    checked in — it cannot admit a second person, even from another scanner.
                  </p>
                </>
              )}
              {checking && !result && (
                <>
                  <span className="result__state" style={{ color: 'var(--ivory-55)' }}>
                    Checking
                  </span>
                  <p className="result__hint">Verifying the pass against the database…</p>
                </>
              )}
              {result && (
                <>
                  <span className="result__state">{outcomeLabel}</span>
                  {result.attendee ? (
                    <>
                      <span className="result__name">{result.attendee.name}</span>
                      <div className="result__meta">
                        <div>
                          <strong>World</strong>
                          {themeLabel(result.attendee.theme)}
                        </div>
                        <div>
                          <strong>Pass</strong>
                          {result.attendee.ticketCode}
                        </div>
                        <div>
                          <strong>Checked in</strong>
                          {result.checkedInAt ? formatTime(result.checkedInAt) : '—'}
                        </div>
                        <div>
                          <strong>Ticket</strong>
                          {result.state === 'revoked' ? 'Revoked' : 'Issued'}
                        </div>
                      </div>
                    </>
                  ) : (
                    <p className="result__hint">{result.message}</p>
                  )}
                  {result.outcome === 'duplicate' && (
                    <p className="result__hint">
                      Do not admit a second time. If this is a mistake, correct the entry from the
                      attendee record.
                    </p>
                  )}
                  <div className="admin__head-actions">
                    <button
                      type="button"
                      className="btn btn--sm btn--solid"
                      onClick={() => {
                        setResult(null);
                        pausedUntil.current = 0;
                      }}
                    >
                      Scan next
                    </button>
                  </div>
                </>
              )}
            </div>

            <form className="manual-entry" onSubmit={submitManual}>
              <input
                className="input"
                type="text"
                placeholder="Pass code or scanned link"
                value={manual}
                onChange={(event) => setManual(event.target.value)}
                aria-label="Manual pass code"
                autoComplete="off"
                spellCheck={false}
              />
              <button type="submit" className="btn btn--sm" disabled={checking}>
                Check in
              </button>
            </form>
            {manualError && (
              <div className="notice notice--error" role="alert">
                <div>{manualError}</div>
              </div>
            )}
            <p className="hint-row">
              Manual fallback: type the code printed beneath the QR (AAG-XXXX-XXXX) or paste the pass
              link. Every entry is recorded against your organiser account.
            </p>
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel__head">
          <span className="panel__title">This device · recent scans</span>
          <span className="mono">{history.length} shown</span>
        </div>
        <div className="panel__body panel__body--flush">
          {history.length === 0 ? (
            <div className="empty">
              <strong>No scans yet</strong>
              <span>Recent results from this device appear here for quick duplicate checks.</span>
            </div>
          ) : (
            <div className="rows" style={{ padding: '4px 16px 8px' }}>
              {history.map((entry) => (
                <div className="row-line" key={entry.id}>
                  <span>
                    {entry.label}
                    <span className="history__state" data-outcome={entry.outcome}>
                      {entry.outcome === 'new'
                        ? 'admitted'
                        : entry.outcome === 'duplicate'
                          ? 'already inside'
                          : entry.outcome === 'revoked'
                            ? 'revoked'
                            : 'invalid'}
                    </span>
                  </span>
                  <span className="mono">{formatTime(entry.at)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

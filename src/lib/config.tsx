import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { PublicConfig } from '../../shared/types';
import { api, errorMessage } from './api';

const ConfigContext = createContext<PublicConfig | null>(null);

type State =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; config: PublicConfig };

export function ConfigProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ status: 'loading' });

  const load = useCallback(async () => {
    setState({ status: 'loading' });
    try {
      const config = await api<PublicConfig>('/api/config');
      setState({ status: 'ready', config });
    } catch (error) {
      setState({ status: 'error', message: errorMessage(error) });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (state.status === 'loading') {
    return (
      <div className="screen" data-world="gateway">
        <span className="kicker">AAGAAZ</span>
        <h1 className="display" style={{ letterSpacing: '0.2em' }}>
          OPENING THE GATE
        </h1>
        <span className="spinner" aria-label="Loading" />
      </div>
    );
  }

  if (state.status === 'error') {
    return (
      <div className="screen" data-world="gateway">
        <span className="kicker">Connection</span>
        <h1>The gate did not open.</h1>
        <p>{state.message}</p>
        <button type="button" className="btn" onClick={() => void load()}>
          Try again
        </button>
      </div>
    );
  }

  return <ConfigContext.Provider value={state.config}>{children}</ConfigContext.Provider>;
}

export function useConfig(): PublicConfig {
  const config = useContext(ConfigContext);
  if (!config) throw new Error('useConfig must be used inside ConfigProvider');
  return config;
}

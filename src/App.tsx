import { Component, useEffect, useState, type ReactNode } from 'react';
import { Dashboard, Logo } from './components/Dashboard';
import { Studio } from './components/studio/Studio';
import { Toasts } from './components/studio/Toasts';
import { Button, inputClass, Spinner } from './components/ui/primitives';
import { api } from './lib/api';
import { useStudio } from './store/studio';

type Route = { kind: 'dashboard' } | { kind: 'project'; id: string } | { kind: 'share'; token: string };

function parseHash(): Route {
  const h = window.location.hash;
  const p = h.match(/^#\/project\/([\w-]+)/);
  if (p) return { kind: 'project', id: p[1] };
  const s = h.match(/^#\/share\/([\w-]+)/);
  if (s) return { kind: 'share', token: s[1] };
  return { kind: 'dashboard' };
}

export default function App() {
  const [route, setRoute] = useState<Route>(parseHash);
  const [ready, setReady] = useState(false);
  const authRequired = useStudio((s) => s.authRequired);
  const project = useStudio((s) => s.project);

  useEffect(() => {
    const onHash = () => setRoute(parseHash());
    const onAuth = () => useStudio.setState({ authRequired: true });
    window.addEventListener('hashchange', onHash);
    window.addEventListener('bhoomi:auth-required', onAuth);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('bhoomi:auth-required', onAuth);
    };
  }, []);

  useEffect(() => {
    if (route.kind === 'share') {
      setReady(true);
      return;
    }
    useStudio
      .getState()
      .init()
      .finally(() => setReady(true));
  }, [authRequired, route.kind]);

  useEffect(() => {
    if (!ready) return;
    const s = useStudio.getState();
    if (route.kind === 'project' && s.project?.id !== route.id)
      void s.openProject(route.id).catch(async () => {
        // the API may be restarting — try once more before sending the user back to the workspace
        await new Promise((r) => setTimeout(r, 2000));
        try {
          await useStudio.getState().openProject(route.id);
        } catch {
          useStudio.getState().toast('That project could not be opened.', 'error');
          window.location.hash = '';
        }
      });
    if (route.kind === 'share') void s.openShared(route.token);
    if (route.kind === 'dashboard' && s.project) s.closeProject();
  }, [route, ready]);

  return (
    <>
      {authRequired && route.kind !== 'share' ? (
        <PasscodeGate />
      ) : !ready ? (
        <Splash />
      ) : route.kind === 'dashboard' ? (
        <Dashboard />
      ) : project ? (
        <ErrorBoundary>
          <Studio />
        </ErrorBoundary>
      ) : (
        <Splash />
      )}
      <Toasts />
    </>
  );
}

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    console.error('Studio crashed', error);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="max-w-sm text-center">
          <Logo size={36} />
          <h1 className="mt-4 text-[17px] font-semibold">The studio hit an unexpected problem</h1>
          <p className="mt-2 text-[12.5px] text-ink-2">Your project autosaves, so reopening it restores your last saved state.</p>
          <pre className="mt-3 max-h-24 overflow-auto rounded-lg bg-paper p-2 text-left text-[11px] text-ink-3">{this.state.error.message}</pre>
          <div className="mt-4 flex justify-center gap-2">
            <Button onClick={() => (window.location.hash = '')}>Workspace</Button>
            <Button variant="primary" onClick={() => window.location.reload()}>
              Reload
            </Button>
          </div>
        </div>
      </div>
    );
  }
}

function Splash() {
  return (
    <div className="flex h-full items-center justify-center gap-3 text-ink-3">
      <Logo size={28} />
      <Spinner />
    </div>
  );
}

function PasscodeGate() {
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  return (
    <div className="flex h-full items-center justify-center p-6">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api.auth(code);
            useStudio.setState({ authRequired: false });
          } catch (x) {
            setErr((x as Error).message);
          }
        }}
        className="w-full max-w-xs text-center"
      >
        <div className="mb-4 flex justify-center">
          <Logo size={44} />
        </div>
        <h1 className="mb-1 text-[18px] font-semibold">Bhoomi</h1>
        <p className="mb-4 text-[12.5px] text-ink-3">Enter the studio passcode</p>
        <input type="password" autoFocus value={code} onChange={(e) => setCode(e.target.value)} className={inputClass} aria-label="Passcode" />
        {err && <p className="mt-2 text-[12px] text-danger">{err}</p>}
        <Button type="submit" variant="primary" className="mt-3 w-full">
          Unlock
        </Button>
      </form>
    </div>
  );
}

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { commandState, STATUS_FRESH_MS } from '../lib/lock-state.mjs';
import { validateDeviceCommand, commandLabel } from '../lib/device-commands.mjs';
import ComponentControls from './components/ComponentControls';
import { Icon } from './components/RemoteIcons';

async function api(path, options) {
  const response = await fetch(path, { cache: 'no-store', ...options });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error || 'Request failed.'), { status: response.status });
  return data;
}

export default function Home() {
  const [session, setSession] = useState(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [report, setReport] = useState(null);
  const [demoState, setDemoState] = useState('LOCKED');
  const [demoOpenedAt, setDemoOpenedAt] = useState(null);
  const [demoOccupied, setDemoOccupied] = useState(false);
  const [requested, setRequested] = useState(null);
  const [events, setEvents] = useState([]);
  const [now, setNow] = useState(Date.now());
  const inFlight = useRef(false);
  const pollInFlight = useRef(false);
  const demo = session?.mode === 'demo';
  const brokerName = session?.mode === 'emqx' ? 'EMQX' : 'AWS IoT';
  const fresh = !!report?.fresh && !!report.updatedAt && now - Date.parse(report.updatedAt) <= STATUS_FRESH_MS;
  const reported = demo ? demoState : report?.status;
  const expired = requested && now - Date.parse(requested.acceptedAt) > 15000;
  const pending = !demo && requested && !expired && (!fresh || Date.parse(report.updatedAt) + 999 < Date.parse(requested.acceptedAt));
  const displayed = demo ? demoState : fresh ? reported : pending ? commandState(requested.command) : reported;
  const unlocked = displayed === 'UNLOCKED';
  const openDemoGate = useCallback(() => {
    setDemoState('UNLOCKED');
    setDemoOpenedAt(current => current ?? Date.now());
  }, []);

  useEffect(() => {
    if (!demo || demoState !== 'UNLOCKED' || demoOpenedAt === null || demoOccupied) return;
    const timer = setTimeout(() => {
      setDemoState('LOCKED');
      setDemoOpenedAt(null);
    }, Math.max(0, 10000 - (Date.now() - demoOpenedAt)));
    return () => clearTimeout(timer);
  }, [demo, demoState, demoOpenedAt, demoOccupied]);

  const loadReport = useCallback(async () => {
    if (pollInFlight.current) return;
    pollInFlight.current = true;
    setRefreshing(true);
    try {
      const next = await api('/api/lock');
      setReport(previous => next.updatedAt || !previous?.updatedAt ? next : { ...previous, statusError: next.statusError });
    }
    catch (err) { if (err.status === 401) setSession(s => ({ ...s, authenticated: false })); setError(err.message); }
    finally { pollInFlight.current = false; setRefreshing(false); }
  }, []);

  useEffect(() => {
    api('/api/session').then(setSession).catch(err => setError(err.message));
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!session?.authenticated) return;
    loadReport();
    if (demo) return;
    const timer = setInterval(loadReport, 2000);
    return () => clearInterval(timer);
  }, [session?.authenticated, demo, loadReport]);

  async function login(event) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      setSession(await api('/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) }));
      setPassword('');
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  async function send(command) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError('');
    try {
      const payload = validateDeviceCommand(typeof command === 'string' ? { command } : command);
      const result = await api('/api/lock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      if (commandState(result.command)) {
        setRequested(result);
        if (result.mode === 'demo') {
          if (result.command === 'unlock') openDemoGate();
          else {
            setDemoState('LOCKED');
            setDemoOpenedAt(null);
          }
        }
      }
      setEvents(previous => [{ command: result.command, label: commandLabel(payload), mode: result.mode, time: result.acceptedAt }, ...previous].slice(0, 8));
      if (result.mode !== 'demo') void loadReport();
      return result;
    } catch (err) { if (err.status === 401) setSession(s => ({ ...s, authenticated: false })); setError(err.message); return null; }
    finally { inFlight.current = false; setBusy(false); }
  }

  async function logout() {
    try { await api('/api/session', { method: 'DELETE' }); setSession(s => ({ ...s, authenticated: false })); setRequested(null); setReport(null); setEvents([]); }
    catch (err) { setError(err.message); }
  }

  const position = unlocked ? 'Open' : 'Closed';
  const gateStatus = pending && !fresh
    ? `${requested.command === 'unlock' ? 'Open' : 'Close'} requested`
    : displayed ? (!demo && !fresh ? `Last reported ${position.toLowerCase()}` : position) : 'Position unknown';
  const gateMessage = demo ? 'Simulated gate position'
    : pending ? `Command accepted by ${brokerName}`
    : fresh ? 'Gate setting reported by ESP32'
    : report?.updatedAt ? 'No recent update from ESP32'
    : report?.statusError ? 'Status connection unavailable' : 'Waiting for a device report';

  return <div className="remote-shell">
    <header className="remote-header">
      <div className="remote-brand">
        <span className="brand-icon"><Icon name="garage" size={22}/></span>
        <h1>Smart Garage</h1>
      </div>
      <div className="header-actions">
        <span className={`mode-pill ${demo ? 'mode-demo' : ''}`}><i/>{session ? (demo ? 'Demo mode' : brokerName) : 'Connecting'}</span>
        {session?.authenticated && !demo && <button className="quiet-button" onClick={logout} disabled={busy}><Icon name="logout" size={18}/><span>Sign out</span></button>}
      </div>
    </header>

    <main aria-label="Garage remote">
      {error && <div className="alert" role="alert"><span>{error}</span><button className="quiet-button" onClick={() => setError('')} aria-label="Dismiss error"><Icon name="x" size={18}/></button></div>}
      {!session && !error && <p className="loading" role="status">Loading garage controls…</p>}
      {session && !session.authenticated && <section className="remote-panel login-card" aria-labelledby="login-title">
        <span className="control-icon"><Icon name="lock"/></span>
        <h2 id="login-title">Unlock your remote</h2>
        <form onSubmit={login}>
          <label htmlFor="password">Access password</label>
          <input id="password" type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} required/>
          <button type="submit" className="primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        </form>
      </section>}
      {session?.authenticated && <>
        <div className="remote-grid">
          <section className="remote-panel gate-panel" aria-labelledby="gate-title">
            <div className="panel-heading">
              <div className="panel-title"><span className="control-icon"><Icon name="garage" size={20}/></span><h2 id="gate-title">Entrance gate</h2></div>
              {!demo && <button className="quiet-button refresh-button" aria-label="Refresh device report" title="Refresh device report" disabled={refreshing} onClick={loadReport}><Icon name="refresh" size={19}/></button>}
            </div>
            <div className={`gate-dial ${unlocked ? 'is-open' : ''} ${!demo && !fresh ? 'is-unknown' : ''}`}>
              <div className="dial-face">
                <div className="garage-door" aria-hidden="true"><div className="door-shutter"/><span className="door-floor"/></div>
                <span className="dial-position" role="status">{gateStatus}</span>
                <span className="dial-caption">{gateMessage}</span>
              </div>
            </div>
            {report?.statusError && !demo && <p className="field-help gate-status-note">{report.statusError}</p>}
            <div className="gate-actions">
              <button type="button" className="gate-key open-key" disabled={busy} onClick={() => send('unlock')}>
                <span className="key-icon"><Icon name="up" size={25}/></span><span>Open · 90°</span>
              </button>
              <button type="button" className="gate-key close-key" disabled={busy} onClick={() => send('lock')}>
                <span className="key-icon"><Icon name="down" size={25}/></span><span>Close · 0°</span>
              </button>
            </div>
          </section>
          <ComponentControls brokerName={brokerName} key={session.mode} demo={demo} busy={busy} onCommand={send} manualRequest={requested} onDemoOpen={openDemoGate} onDemoOccupied={setDemoOccupied} device={fresh ? report?.components : null}/>
        </div>

        <details className="remote-panel history-panel">
          <summary><span className="panel-title"><span className="control-icon"><Icon name="activity" size={19}/></span><strong>Recent commands</strong></span><span className="history-meta">{events.length > 0 && <span>{events.length}</span>}<Icon name="down" size={17}/></span></summary>
          {events.length ? <ul className="events">{events.map((event, index) => <li key={`${event.time}-${index}`}>
            <span>{event.command === 'unlock' ? 'Open gate' : event.command === 'lock' ? 'Close gate' : event.label}<small>{event.mode === 'demo' ? 'Simulated' : `Accepted by ${brokerName}`}</small></span>
            <time dateTime={event.time}>{new Date(event.time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>
          </li>)}</ul> : <p className="history-empty">No commands sent this session.</p>}
        </details>
      </>}
    </main>
  </div>;
}

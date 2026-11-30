'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { commandState, nextLockCommand } from '../lib/lock-state.mjs';
import { validateDeviceCommand, commandLabel } from '../lib/device-commands.mjs';
import ComponentControls from './components/ComponentControls';

function Icon({ name = 'lock', size = 24, ...props }) {
  const paths = {
    lock: <><rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/></>,
    unlock: <><rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 7.5-2M12 14v3"/></>,
    grid: <><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></>,
    chip: <><rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 1v5m6-5v5M9 18v5m6-5v5M1 9h5m-5 6h5m12-6h5m-5 6h5M10 10h4v4h-4z"/></>,
    arrow: <path d="m9 5 7 7-7 7"/>,
    check: <path d="m5 12 4 4L19 6"/>,
    activity: <path d="M2 12h5l3-8 4 16 3-8h5"/>,
    refresh: <><path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 7a7 7 0 0 1 12-1l2 6M4 12l2 6a7 7 0 0 0 12-1"/></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>{paths[name]}</svg>;
}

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
  const [requested, setRequested] = useState(null);
  const [events, setEvents] = useState([]);
  const [now, setNow] = useState(Date.now());
  const [setup, setSetup] = useState(false);
  const inFlight = useRef(false);
  const pollInFlight = useRef(false);
  const demo = session?.mode === 'demo';
  const fresh = !!report?.fresh && !!report.updatedAt && now - Date.parse(report.updatedAt) < 60000;
  const reported = demo ? demoState : report?.status;
  const confirmed = !demo && fresh && requested && report?.status === commandState(requested.command)
    && Date.parse(report.updatedAt) >= Date.parse(requested.acceptedAt);
  const expired = requested && now - Date.parse(requested.acceptedAt) > 15000;
  const displayed = demo ? demoState : (commandState(requested?.command) || reported);
  const unlocked = displayed === 'UNLOCKED';
  const openDemoGate = useCallback(() => setDemoState('UNLOCKED'), []);

  const loadReport = useCallback(async () => {
    if (pollInFlight.current) return;
    pollInFlight.current = true;
    setRefreshing(true);
    try { setReport(await api('/api/lock')); }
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
    const timer = setInterval(loadReport, 5000);
    return () => clearInterval(timer);
  }, [session?.authenticated, loadReport]);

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
        if (result.mode === 'demo') setDemoState(commandState(result.command));
      }
      setEvents(previous => [{ command: result.command, label: commandLabel(payload), mode: result.mode, time: result.acceptedAt }, ...previous].slice(0, 8));
      if (result.mode === 'aws') await loadReport();
      return result;
    } catch (err) { if (err.status === 401) setSession(s => ({ ...s, authenticated: false })); setError(err.message); return null; }
    finally { inFlight.current = false; setBusy(false); }
  }

  async function logout() {
    try { await api('/api/session', { method: 'DELETE' }); setSession(s => ({ ...s, authenticated: false })); setRequested(null); setReport(null); setEvents([]); }
    catch (err) { setError(err.message); }
  }

  return <div className="shell">
    <aside className="sidebar">
      <a className="brand" href="/" aria-label="Latch home"><span className="brand-icon"><Icon size={23}/></span> latch<span className="brand-dot">.</span></a>
      <div className="workspace-label">YOUR WORKSPACE</div>
      <nav aria-label="Main navigation"><button className={!setup ? 'nav-item active' : 'nav-item'} onClick={() => setSetup(false)}><Icon name="grid" size={19}/>Overview</button><button className={setup ? 'nav-item active' : 'nav-item'} onClick={() => setSetup(true)}><Icon name="chip" size={19}/>Connection guide</button></nav>
      <div className="side-bottom"><span className="avatar">M</span><div><strong>Medalla project</strong><small>ESP32 smart lock</small></div></div>
    </aside>
    <div className="main-wrap">
      <header className="topbar"><span>Workspace <Icon name="arrow" size={13}/> {setup ? 'Connection guide' : 'Overview'}</span><div className="top-actions"><span className={`mode-pill ${demo ? '' : 'live'}`}>{session ? (demo ? 'DEMO MODE' : 'AWS MODE') : 'CONNECTING'}</span>{session?.authenticated && !demo && <button className="text-button" onClick={logout}>Sign out</button>}</div></header>
      <main>
        <div className="page-heading"><div><div className="eyebrow">SMART ACCESS, SIMPLIFIED</div><h1>{setup ? 'Make the connection.' : 'Your space. In control.'}</h1><p>{setup ? 'From a local preview to your physical ESP32.' : 'Control your entrance, lighting, and proximity warning from one place.'}</p></div><span className="project-tag"><Icon name="chip" size={16}/> CAPSTONE / 01</span></div>
        {error && <div className="alert" role="alert">{error}<button className="text-button" onClick={() => setError('')}>Dismiss</button></div>}
        {!session && <div className="notice">{error ? 'Update the server configuration and reload this page.' : 'Preparing your control room…'}</div>}
        {session && !session.authenticated && <section className="login-card"><span className="small-icon"><Icon/></span><h2>Welcome back.</h2><p>Enter your access password to control your device.</p><form onSubmit={login}><label htmlFor="password">Access password</label><input id="password" type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required/><button className="primary" disabled={busy}>{busy ? 'Signing in…' : 'Open control room'}</button></form></section>}
        {setup ? <section className="guide card"><h2>Three steps to hardware control</h2><ol><li><strong>Try the demo</strong><p>The default mode simulates the lock. No credentials or hardware required.</p></li><li><strong>Configure your connection</strong><p>Copy <code>.env.example</code> to <code>.env.local</code> in the web folder. Add your IoT endpoint, certificate and private key file paths, access password, and session secret. No IAM access keys are needed. Set <code>CONTROL_MODE=aws</code> and restart the server.</p></li><li><strong>Power up and test</strong><p>Connect the ESP32 to your real Wi-Fi. Wait for “AWS MQTT connected” in its Serial Monitor, then send a command here. Keep the Wokwi simulation stopped if it shares the same MQTT client ID.</p></li></ol><div className="notice">Your current firmware supports commands. This connection sends commands only. Verify the servo in person or in the Serial Monitor; see README.md for details.</div><button className="primary" onClick={() => setSetup(false)}>Back to overview</button></section> : session?.authenticated && <>
          <div className="notice"><span className="notice-mark">i</span><div><strong>{demo ? 'A safe space to try things out.' : 'Connected through AWS IoT Core.'}</strong> {demo ? 'This is a simulation. Your physical lock will not move.' : 'Commands are sent to your device. Check its Serial Monitor to verify movement.'}</div><button className="text-button" onClick={() => setSetup(true)}>Setup guide</button></div>
          <div className="dashboard-grid">
            <section className={`lock-card card ${unlocked ? 'is-unlocked' : ''}`}>
              <div className="card-top"><span className="section-label">YOUR DEVICE</span><span className="device-badge">{demo ? 'Simulated device' : fresh ? 'Recent device report' : 'Status unverified'}</span></div>
              <div className="lock-orbit"><div className="orbit-inner"><Icon name={unlocked ? 'unlock' : 'lock'} size={65}/></div><span className="orbit-node"><Icon name={demo || confirmed ? 'check' : 'activity'} size={15}/></span></div>
              <h2>Entrance gate</h2><p className="device-id">BEC038 · Medalla</p>
              <div className="state-label">{demo ? (unlocked ? 'Unlocked' : 'Locked') : requested ? (confirmed ? `Device reports ${unlocked ? 'unlocked' : 'locked'}` : `${unlocked ? 'Unlock' : 'Lock'} requested`) : (fresh && reported ? `Device reports ${reported.toLowerCase()}` : 'State unknown')}</div>
              <p className="state-description" aria-live="polite">{busy ? 'Sending your command…' : demo ? 'Preview how your lock responds to a command.' : requested && !confirmed ? (expired ? 'No device confirmation. Check your hardware.' : 'Sent to AWS. Device confirmation pending.') : fresh ? 'Firmware report received; bolt position is not measured.' : 'The device has not provided a recent state report.'}</p>
              <div className="control-row"><div><strong>{unlocked ? 'Unlock' : 'Lock'}</strong><small>{demo ? 'Simulated control' : 'Requested setting'}</small></div><button className="toggle" type="button" role="switch" aria-label="Unlock smart lock" aria-checked={unlocked} disabled={busy} onClick={() => send(nextLockCommand(displayed))}><span><Icon name={unlocked ? 'unlock' : 'lock'} size={17}/></span></button></div>
              {!demo && !displayed && <button className="text-button initial-lock" disabled={busy} onClick={() => send('lock')}>Send lock command</button>}
              <div className="card-foot"><Icon name="lock" size={13}/>{demo ? 'Demo only · no hardware commands' : 'Authenticated access · encrypted in transit'}</div>
            </section>
            <div className="right-column"><section className="card connection-card"><div className="card-top"><h2>Connection</h2><button className="icon-button" aria-label="Refresh device status" disabled={refreshing} onClick={loadReport}><Icon name="refresh" size={17}/></button></div><div className="connection-route"><span><Icon name="grid" size={19}/></span><i/><span><Icon name="activity" size={19}/></span><i/><span><Icon name="chip" size={19}/></span></div><div className="route-labels"><span>Website</span><span>{demo ? 'Demo' : 'AWS IoT'}</span><span>ESP32</span></div><dl><div><dt>Environment</dt><dd>{demo ? 'Local simulation' : 'AWS IoT Core'}</dd></div><div><dt>Device state</dt><dd>{demo ? 'Simulated' : fresh ? 'Recently reported' : 'Unverified'}</dd></div><div><dt>Last device report</dt><dd>{report?.updatedAt ? new Date(report.updatedAt).toLocaleTimeString() : 'Not available'}</dd></div></dl></section>
            <section className="tip-card"><span className="small-icon"><Icon name="chip" size={20}/></span><h3>One lock. Two ways in.</h3><p>Your physical button keeps working alongside remote commands. Local access is always within reach.</p><button className="text-button" onClick={() => setSetup(true)}>View connection guide</button></section></div>
          </div>
          <ComponentControls key={session.mode} demo={demo} busy={busy} onCommand={send} manualRequest={requested} onDemoOpen={openDemoGate}/>
          <section className="card activity-card"><div className="card-top"><div><h2>Recent commands</h2><p>This browser session</p></div><Icon name="activity" size={20}/></div>{events.length ? <ul className="events">{events.map((event, index) => <li key={`${event.time}-${index}`}><span className="event-icon"><Icon name={event.command === 'lock' ? 'lock' : event.command === 'unlock' ? 'unlock' : 'chip'} size={18}/></span><div><strong>{event.label} {event.mode === 'demo' ? 'simulated' : 'sent to AWS'}</strong><small>{event.mode === 'demo' ? 'Demo interaction' : 'Delivery and physical position are not confirmed here'}</small></div><time dateTime={event.time}>{new Date(event.time).toLocaleTimeString()}</time></li>)}</ul> : <div className="empty-state"><Icon name="activity" size={24}/><div><strong>A fresh start.</strong><p>Your gate, lighting, and buzzer commands will appear here.</p></div></div>}</section>
        </>}
        <footer><span>latch<span className="brand-dot">.</span> <span className="footer-divider">/</span> Built for a more connected space.</span><span>ESP32 SMART LOCK PROJECT</span></footer>
      </main>
    </div>
  </div>;
}

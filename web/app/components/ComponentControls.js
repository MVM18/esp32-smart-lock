'use client';

import { useEffect, useState } from 'react';
import { Icon } from './RemoteIcons';
import {
  DEFAULT_GATE, DEFAULT_LIGHTING, DEFAULT_WARNING, DISTANCE_MIN_CM, DISTANCE_MAX_CM,
  DISTANCE_STEP_CM, TEST_BUZZER_MS, simulateComponents,
} from '../../lib/device-commands.mjs';

function Choices({ label, value, options, onChange, disabled }) {
  return <div className="choice-group" role="group" aria-label={label}>
    {options.map(([option, text]) => <button key={option} type="button" aria-pressed={value === option}
      disabled={disabled} className={value === option ? 'selected' : ''} onClick={() => onChange(option)}>{text}</button>)}
  </div>;
}

function Saved({ value, demo, brokerName }) {
  return <p className="saved-setting" role="status">{value ? (demo ? 'Applied in demo' : `Sent to ${brokerName} · awaiting device confirmation`) : 'Changes apply when you press Save.'}</p>;
}

function ControlPanel({ icon, title, summary, tone, initiallyOpen, children }) {
  return <details className={`remote-panel control-panel tone-${tone}`} open={initiallyOpen}>
    <summary>
      <span className="panel-title"><span className="control-icon"><Icon name={icon} size={21}/></span><span><strong>{title}</strong><small>{summary}</small></span></span>
      <Icon name="down" size={18}/>
    </summary>
    <div className="control-content">{children}</div>
  </details>;
}

export default function ComponentControls({ demo, brokerName, busy, onCommand, manualRequest, onDemoOpen, onDemoOccupied, device }) {
  const [gate, setGate] = useState({ ...DEFAULT_GATE });
  const [lighting, setLighting] = useState({ ...DEFAULT_LIGHTING });
  const [warning, setWarning] = useState({ ...DEFAULT_WARNING });
  const [applied, setApplied] = useState({ gate: { ...DEFAULT_GATE }, lighting: { ...DEFAULT_LIGHTING }, warning: { ...DEFAULT_WARNING } });
  const [saved, setSaved] = useState({});
  const [inputs, setInputs] = useState({ entranceCm: 100, warningCm: 100, lightPercent: 70, potPercent: 50 });
  const [buzzerUntil, setBuzzerUntil] = useState(0);
  const [muteUntil, setMuteUntil] = useState(0);
  const [now, setNow] = useState(0);
  const preview = simulateComponents(applied, inputs);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!manualRequest) return;
    setGate(previous => ({ ...previous, mode: 'manual' }));
    setApplied(previous => ({ ...previous, gate: { ...previous.gate, mode: 'manual' } }));
    setSaved(previous => ({ ...previous, gate: manualRequest.acceptedAt }));
  }, [manualRequest]);

  useEffect(() => { if (demo && preview.shouldOpen) onDemoOpen(); }, [demo, preview.shouldOpen, onDemoOpen]);
  useEffect(() => {
    if (demo) onDemoOccupied(preview.entranceDetected);
  }, [demo, preview.entranceDetected, onDemoOccupied]);

  async function apply(event, group, settings, command) {
    event.preventDefault();
    const result = await onCommand({ command, ...settings });
    if (!result) return;
    setApplied(previous => ({ ...previous, [group]: { ...settings } }));
    setSaved(previous => ({ ...previous, [group]: result.acceptedAt }));
  }

  async function buzzerAction(command, durationMs) {
    const result = await onCommand({ command, durationMs });
    if (result && demo) {
      const time = Date.now(); setNow(time);
      if (command === 'test_buzzer') { setBuzzerUntil(time + durationMs); setMuteUntil(0); }
      else { setMuteUntil(time + durationMs); setBuzzerUntil(0); }
    }
  }

  const previewBeep = muteUntil > now ? `Muted · ${Math.ceil((muteUntil - now) / 1000)}s` : buzzerUntil > now ? 'Test beep' : preview.beep;

  return <section className="component-section" aria-label="Garage settings">
    <ControlPanel icon="sensor" title="Automatic gate" tone="cyan"
      summary={demo ? (applied.gate.mode === 'auto' ? `Opens within ${applied.gate.distanceCm} cm` : 'Manual control')
        : device?.gateMode ? `${device.gateMode === 'auto' ? 'Automatic' : 'Manual'} · ${device.entranceCm === null ? 'No distance reading' : `${device.entranceCm} cm at entrance`}` : 'Entrance detection settings'}>
      {!demo && device?.gateThreshold !== null && device?.gateThreshold !== undefined && <p className="live-reading">Reported entrance threshold {device.gateThreshold} cm</p>}
      <form onSubmit={event => apply(event, 'gate', gate, 'set_gate_mode')}>
        <fieldset disabled={busy}><legend className="sr-only">Gate settings</legend>
          <span className="field-label">Control mode</span>
          <Choices label="Gate control mode" value={gate.mode} options={[['manual', 'Manual'], ['auto', 'Automatic']]} onChange={mode => setGate(previous => ({ ...previous, mode }))}/>
          <label className="field-label" htmlFor="gate-distance">Open within <span>{DISTANCE_MIN_CM}–{DISTANCE_MAX_CM} cm</span></label>
          <input id="gate-distance" className="number-input" type="number" min={DISTANCE_MIN_CM} max={DISTANCE_MAX_CM} step={DISTANCE_STEP_CM} required value={gate.distanceCm} onChange={event => setGate(previous => ({ ...previous, distanceCm: event.target.value === '' ? '' : Number(event.target.value) }))}/>
          <p className="field-help">The gate closes 10 seconds after opening if the entrance is clear.</p>
          <button className="primary" type="submit">Save gate settings</button>
        </fieldset>
        <Saved value={saved.gate} demo={demo} brokerName={brokerName}/>
      </form>
    </ControlPanel>

    <ControlPanel icon="light" title="Garage lights" tone="yellow" initiallyOpen
      summary={demo ? `${preview.brightness}% output · ${preview.dark ? 'Dark' : 'Bright'} environment`
        : device?.brightness != null ? `${device.brightness}% output · ${device.lightPercent ?? '–'}% ambient light` : 'Lighting mode and brightness'}>
      {!demo && device?.lightMode && <p className="live-reading">Reported mode {device.lightMode} · Knob {device.potBrightness ?? '–'}% · {device.brightnessSource === 'pot' ? 'Physical knob' : 'Remote'} controls brightness</p>}
      <form onSubmit={event => apply(event, 'lighting', lighting, 'set_lighting')}>
        <fieldset disabled={busy}><legend className="sr-only">Lighting settings</legend>
          <span className="field-label">Lighting mode</span>
          <Choices label="Lighting mode" value={lighting.mode} options={[['auto', 'Auto'], ['on', 'On'], ['off', 'Off']]} onChange={mode => setLighting(previous => ({ ...previous, mode }))}/>
          {lighting.mode === 'auto' && <div>
            <label className="field-label" htmlFor="dark-threshold">Turn on below <output>{lighting.darkThreshold}% light</output></label>
            <input id="dark-threshold" type="range" min="1" max="99" step="1" value={lighting.darkThreshold} onChange={event => setLighting(previous => ({ ...previous, darkThreshold: Number(event.target.value) }))}/>
          </div>}
          <span className="field-label">Brightness source</span>
          <Choices label="Brightness source" value={lighting.brightnessSource} options={[['pot', 'Physical knob'], ['web', 'Remote']]} onChange={brightnessSource => setLighting(previous => ({ ...previous, brightnessSource }))}/>
          {lighting.brightnessSource === 'web' && <Choices label="Website brightness percent" value={lighting.brightness} options={[0, 25, 50, 75, 100].map(value => [value, value + '%'])} onChange={brightness => setLighting(previous => ({ ...previous, brightness }))}/>}
          <button className="primary" type="submit">Save lighting</button>
        </fieldset>
        <Saved value={saved.lighting} demo={demo} brokerName={brokerName}/>
      </form>
    </ControlPanel>

    <ControlPanel icon="alarm" title="Proximity alarm" tone="pink"
      summary={demo ? `Buzzer preview · ${previewBeep}`
        : device?.alarm ? `${{ silent: 'Silent', warning: 'Warning active', test: 'Test beep', muted: 'Muted' }[device.alarm]} · ${device.proximityCm === null ? 'No distance reading' : `${device.proximityCm} cm`}` : 'Warning distance and buzzer controls'}>
      {!demo && device?.warningThreshold != null && <p className="live-reading">Automatic warning {device.warningEnabled ? 'enabled' : 'disabled'} · Threshold {device.warningThreshold} cm</p>}
      <form onSubmit={event => apply(event, 'warning', warning, 'set_warning')}>
        <fieldset disabled={busy}><legend className="sr-only">Proximity warning settings</legend>
          <span className="field-label">Automatic warning</span>
          <Choices label="Automatic warning" value={warning.enabled} options={[[true, 'Enabled'], [false, 'Disabled']]} onChange={enabled => setWarning(previous => ({ ...previous, enabled }))}/>
          <label className="field-label" htmlFor="warning-distance">Beep within <span>{DISTANCE_MIN_CM}–{DISTANCE_MAX_CM} cm</span></label>
          <input id="warning-distance" className="number-input" type="number" min={DISTANCE_MIN_CM} max={DISTANCE_MAX_CM} step={DISTANCE_STEP_CM} required value={warning.distanceCm} onChange={event => setWarning(previous => ({ ...previous, distanceCm: event.target.value === '' ? '' : Number(event.target.value) }))}/>
          <button className="primary" type="submit">Save alarm settings</button>
          <div className="buzzer-actions"><button className="secondary" type="button" onClick={() => buzzerAction('test_buzzer', TEST_BUZZER_MS)}>Test buzzer ({TEST_BUZZER_MS / 1000}s)</button><button className="secondary" type="button" onClick={() => buzzerAction('mute_buzzer', 30000)}>Mute for 30s</button></div>
        </fieldset>
        <Saved value={saved.warning} demo={demo} brokerName={brokerName}/>
      </form>
    </ControlPanel>

    {demo && <ControlPanel icon="activity" title="Demo sensors" tone="violet" summary="Adjust simulated inputs">
      <div className="demo-input-grid">
        {[['entranceCm', 'Entrance distance', 2, 250, 'cm'], ['warningCm', 'Proximity distance', 2, 250, 'cm'], ['lightPercent', 'Ambient light', 0, 100, '%'], ['potPercent', 'Potentiometer position', 0, 100, '%']].map(([key, label, min, max, unit]) => <div key={key}>
          <label className="field-label" htmlFor={'demo-' + key}>{label}<output>{inputs[key]}{unit}</output></label>
          <input id={'demo-' + key} type="range" min={min} max={max} value={inputs[key]} onChange={event => setInputs(previous => ({ ...previous, [key]: Number(event.target.value) }))}/>
        </div>)}
      </div>
    </ControlPanel>}
  </section>;
}

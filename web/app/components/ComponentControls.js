'use client';

import { useEffect, useState } from 'react';
import { DEFAULT_GATE, DEFAULT_LIGHTING, DEFAULT_WARNING, simulateComponents } from '../../lib/device-commands.mjs';

function Choices({ label, value, options, onChange, disabled }) {
  return <div className="choice-group" role="group" aria-label={label}>
    {options.map(([option, text]) => <button key={option} type="button" aria-pressed={value === option}
      disabled={disabled} className={value === option ? 'selected' : ''} onClick={() => onChange(option)}>{text}</button>)}
  </div>;
}

function SensorValue({ label, value, unit, demo }) {
  return <div className="sensor-value"><span>{label}</span><strong>{demo ? value : '—'}{demo && <small>{unit}</small>}</strong><small>{demo ? 'Simulated input' : 'No device telemetry'}</small></div>;
}

function Saved({ value, demo }) {
  return <p className="saved-setting" role="status">{value ? `${demo ? 'Simulated' : 'Sent to AWS'} at ${new Date(value).toLocaleTimeString()}. ${demo ? '' : 'Device application is unconfirmed.'}` : 'Draft settings. Nothing sent yet.'}</p>;
}

export default function ComponentControls({ demo, busy, onCommand, manualRequest, onDemoOpen }) {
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
  return <section className="component-section" aria-labelledby="components-title">
    <div className="section-heading"><div><div className="eyebrow">PARKING & LIGHTING</div><h2 id="components-title">Make your space respond.</h2><p>Set the entrance, lighting, and proximity warning independently.</p></div><span className="device-badge">{demo ? 'Interactive preview' : 'Commands only'}</span></div>
    {!demo && <div className="firmware-note"><strong>Run the updated parking firmware to use these controls.</strong> Verify the sensors and outputs in Wokwi or the Serial Monitor. Settings sent to AWS are requests, not device confirmation. Readings stay unavailable until device reporting is connected.</div>}
    <div className="sensor-strip">
      <SensorValue label="Entrance distance" value={inputs.entranceCm} unit="cm" demo={demo}/>
      <SensorValue label="Warning distance" value={inputs.warningCm} unit="cm" demo={demo}/>
      <SensorValue label="Ambient light" value={inputs.lightPercent} unit="%" demo={demo}/>
      <SensorValue label="Potentiometer" value={inputs.potPercent} unit="%" demo={demo}/>
    </div>
    <div className="component-grid">
      <form className="card component-card" onSubmit={event => apply(event, 'gate', gate, 'set_gate_mode')}>
        <div className="card-top"><span className="component-number">ENTRANCE</span><span className="pin-tag">HC-SR04 + SERVO</span></div>
        <h3>Automatic gate</h3><p className="component-description">Open the barrier when an object enters the detection zone.</p>
        <fieldset disabled={busy}><legend className="sr-only">Gate settings</legend>
          <label className="field-label">Control mode</label>
          <Choices label="Gate control mode" value={gate.mode} options={[["manual", "Manual"], ["auto", "Automatic"]]} onChange={mode => setGate(previous => ({ ...previous, mode }))}/>
          <label className="field-label" htmlFor="gate-distance">Open within <span>cm</span></label>
          <input id="gate-distance" className="number-input" type="number" min="5" max="200" step="1" required value={gate.distanceCm} onChange={event => setGate(previous => ({ ...previous, distanceCm: event.target.value === '' ? '' : Number(event.target.value) }))}/>
          <p className="field-help">5–200 cm. Automatic mode opens and holds; closing remains manual. Use the main gate switch for manual opening and closing.</p>
          <button className="primary" type="submit">{busy ? 'Please wait…' : demo ? 'Apply to preview' : 'Send gate settings'}</button>
        </fieldset><Saved value={saved.gate} demo={demo}/>
        {demo && <div className="preview-result"><span>Entrance preview</span><strong>{preview.shouldOpen ? 'Object detected · gate opened' : applied.gate.mode === 'auto' ? 'Waiting for an object' : 'Manual control'}</strong></div>}
      </form>

      <form className="card component-card lighting-controls" onSubmit={event => apply(event, 'lighting', lighting, 'set_lighting')}>
        <div className="card-top"><span className="component-number">LIGHTING</span><span className="pin-tag">LDR + POTENTIOMETER</span></div>
        <h3>Light, just when you need it.</h3><p className="component-description">Let darkness switch the lights on, and choose who sets the brightness.</p>
        <fieldset disabled={busy}><legend className="sr-only">Lighting settings</legend>
          <label className="field-label">Lighting mode</label>
          <Choices label="Lighting mode" value={lighting.mode} options={[["auto", "Auto"], ["on", "On"], ["off", "Off"]]} onChange={mode => setLighting(previous => ({ ...previous, mode }))}/>
          <label className="field-label" htmlFor="dark-threshold">Turn on below <output>{lighting.darkThreshold}% light</output></label>
          <input id="dark-threshold" type="range" min="1" max="99" step="1" value={lighting.darkThreshold} onChange={event => setLighting(previous => ({ ...previous, darkThreshold: Number(event.target.value) }))}/>
          <p className="field-help">Relative light level, not lux. Used in Auto mode; calibrate with your LDR.</p>
          <label className="field-label">Brightness control</label>
          <Choices label="Brightness source" value={lighting.brightnessSource} options={[["pot", "Potentiometer"], ["web", "Website"]]} onChange={brightnessSource => setLighting(previous => ({ ...previous, brightnessSource }))}/>
          <label className="field-label">Website brightness</label>
          <Choices label="Website brightness percent" value={lighting.brightness} options={[0, 25, 50, 75, 100].map(value => [value, value + '%'])} disabled={lighting.brightnessSource !== 'web'} onChange={brightness => setLighting(previous => ({ ...previous, brightness }))}/>
          <p className="field-help">Potentiometer mode uses the physical knob in five steps. Website mode uses the selected percentage. Off mode always keeps the lights off.</p>
          <button className="primary" type="submit">{busy ? 'Please wait…' : demo ? 'Apply to preview' : 'Send lighting settings'}</button>
        </fieldset><Saved value={saved.lighting} demo={demo}/>
        {demo && <div className="preview-result"><span className="lamp-preview" style={{ opacity: 0.15 + preview.brightness / 100 * 0.85 }} aria-hidden="true">☀</span><div><span>Lighting preview</span><strong>{preview.brightness}% brightness · {preview.dark ? 'dark' : 'bright'} environment</strong></div></div>}
      </form>

      <form className="card component-card" onSubmit={event => apply(event, 'warning', warning, 'set_warning')}>
        <div className="card-top"><span className="component-number">PROXIMITY</span><span className="pin-tag">HC-SR04 + BUZZER</span></div>
        <h3>A little warning.</h3><p className="component-description">Make the buzzer beep faster as an object gets closer.</p>
        <fieldset disabled={busy}><legend className="sr-only">Proximity warning settings</legend>
          <label className="field-label">Automatic warning</label>
          <Choices label="Automatic warning" value={warning.enabled} options={[[true, "Enabled"], [false, "Disabled"]]} onChange={enabled => setWarning(previous => ({ ...previous, enabled }))}/>
          <label className="field-label" htmlFor="warning-distance">Start beeping within <span>cm</span></label>
          <input id="warning-distance" className="number-input" type="number" min="5" max="200" step="1" required value={warning.distanceCm} onChange={event => setWarning(previous => ({ ...previous, distanceCm: event.target.value === '' ? '' : Number(event.target.value) }))}/>
          <p className="field-help">5–200 cm. Supports an active buzzer with timed beeps; no pitch setting is required.</p>
          <button className="primary" type="submit">{busy ? 'Please wait…' : demo ? 'Apply to preview' : 'Send warning settings'}</button>
          <div className="buzzer-actions"><button className="secondary" type="button" onClick={() => buzzerAction('test_buzzer', 1000)}>Test · 1 second</button><button className="secondary" type="button" onClick={() => buzzerAction('mute_buzzer', 30000)}>Mute · 30 seconds</button></div>
          <p className="field-help">Test is a short manual pulse. Mute pauses the warning temporarily; it resumes only if enabled and an object is still near.</p>
        </fieldset><Saved value={saved.warning} demo={demo}/>
        {demo && <div className="preview-result"><span>Buzzer preview · visual only</span><strong>{previewBeep}</strong></div>}
      </form>
    </div>
    {demo && <details className="card demo-inputs" open><summary>Try the sensors <span>Simulated inputs only</span></summary><p>Change these sliders after applying settings. Nothing is sent to physical hardware.</p><div className="demo-input-grid">
      {[["entranceCm", "Entrance distance", 2, 250, "cm"], ["warningCm", "Proximity distance", 2, 250, "cm"], ["lightPercent", "Ambient light", 0, 100, "%"], ["potPercent", "Potentiometer position", 0, 100, "%"]].map(([key, label, min, max, unit]) => <label key={key} htmlFor={'demo-' + key}>{label}<output>{inputs[key]}{unit}</output><input id={'demo-' + key} type="range" min={min} max={max} value={inputs[key]} onChange={event => setInputs(previous => ({ ...previous, [key]: Number(event.target.value) }))}/></label>)}
    </div></details>}
  </section>;
}

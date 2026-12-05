/* hugozap.com: subtle synthesized sound effects (WebAudio, no files).
   Everything goes through one quiet master bus with a lowpass, so nothing is sharp or loud.
   Browsers block audio until the first click/key on a page; sounds start after that.
   Footer switch (localStorage hz.sound) turns them off. */
(function () {
  'use strict';
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } },
  };
  const AC = window.AudioContext || window.webkitAudioContext;
  let ac = null, master = null, on = store.get('hz.sound') !== '0';
  // A minor pentatonic, the game's key
  const PENTA = [220, 261.63, 293.66, 329.63, 392, 440, 523.25, 587.33, 659.25, 783.99, 880, 1046.5];

  function ctx() {
    if (!AC || !on) return null;
    if (!ac) {
      ac = new AC();
      const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 5200;
      const comp = ac.createDynamicsCompressor(); comp.threshold.value = -24; comp.ratio.value = 3;
      master = ac.createGain(); master.gain.value = 0.5;
      master.connect(lp); lp.connect(comp); comp.connect(ac.destination);
    }
    if (ac.state === 'suspended') ac.resume().catch(() => {});
    return ac.state === 'running' ? ac : null;
  }
  // unlock on the first real gesture
  const unlock = () => { ctx(); };
  ['pointerdown', 'keydown', 'touchend'].forEach(e => addEventListener(e, unlock, { passive: true, capture: true }));

  function tone(freq, { type = 'sine', t = 0, dur = 0.12, gain = 0.05, attack = 0.004, slide = 0, detune = 0 } = {}) {
    const a = ctx(); if (!a) return;
    const t0 = a.currentTime + t;
    const o = a.createOscillator(), g = a.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t0); o.detune.value = detune;
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(gain, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(master); o.start(t0); o.stop(t0 + dur + 0.05);
  }
  function noise({ t = 0, dur = 0.05, gain = 0.03, freq = 2000, q = 1 } = {}) {
    const a = ctx(); if (!a) return;
    const t0 = a.currentTime + t, n = Math.floor(a.sampleRate * dur);
    const buf = a.createBuffer(1, n, a.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const s = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
    s.buffer = buf; f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q; g.gain.value = gain;
    s.connect(f); f.connect(g); g.connect(master); s.start(t0);
  }
  // a soft bell: sine + quiet octave, slow decay
  function bell(freq, t = 0, gain = 0.045) { tone(freq, { t, dur: 0.9, gain, attack: 0.006 }); tone(freq * 2, { t, dur: 0.35, gain: gain * 0.25, attack: 0.004 }); }

  let lastHover = 0;
  const Sfx = {
    get enabled() { return on; },
    set(v) { on = v; store.set('hz.sound', v ? '1' : '0'); if (v) { ctx(); Sfx.toggle(true); } },
    hover() { const now = performance.now(); if (now - lastHover < 70) return; lastHover = now; tone(1760, { type: 'square', dur: 0.025, gain: 0.006 }); },
    select() { tone(660, { type: 'triangle', dur: 0.07, gain: 0.04 }); tone(990, { type: 'triangle', t: 0.055, dur: 0.1, gain: 0.035 }); },
    toggle(up) { tone(up ? 140 : 110, { dur: 0.12, gain: 0.07, slide: 0.45 }); noise({ dur: 0.02, gain: 0.025, freq: 3000 }); },
    bulb(i) { bell(PENTA[Math.min(PENTA.length - 1, 3 + i)]); },
    complete() { [0, 2, 4, 7].forEach((k, n) => bell(PENTA[3 + k] || 880, n * 0.11, 0.04)); tone(220, { type: 'triangle', t: 0.3, dur: 1.6, gain: 0.025, attack: 0.3 }); },
    signalLost() { tone(392, { type: 'sawtooth', dur: 0.7, gain: 0.018, slide: 0.35, detune: 8 }); tone(392, { type: 'sawtooth', dur: 0.7, gain: 0.018, slide: 0.36, detune: -8 }); noise({ t: 0.05, dur: 0.6, gain: 0.02, freq: 1200, q: 0.4 }); },
  };
  window.HZSound = Sfx;
})();

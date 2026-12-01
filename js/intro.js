/**
 * CineJoy — 3D Cinematic Brand Intro Controller
 * Exact authoritative CineJoy clapperboard-ticket mascot SVG & wordmark +
 * original Web Audio API cinematic audio identity.
 */
const CineJoyIntro = (() => {
  const SESSION_KEY = "cinejoy_startup_intro_played";
  const MUTE_KEY = "streamx_muted";
  const OVERLAY_ID = "cinejoy-intro-overlay";

  // Authoritative CineJoy Clapperboard Ticket SVG path & artwork (verbatim from index.html & cinejoy-icon.svg)
  const TICKET_SILHOUETTE_PATH =
    "M22 16 C16 16 12 20 12 26 L12 42 C16 42 19 45 19 50 C19 55 16 58 12 58 L12 74 C12 80 16 84 22 84 L78 84 C84 84 88 80 88 74 L88 58 C84 58 81 55 81 50 C81 45 84 42 88 42 L88 26 C88 20 84 16 78 16 Z";

  const EXTRUSION_COLORS = [
    "#a80b1c", // d1
    "#8f0917", // d2
    "#750713", // d3
    "#5c060f", // d4
    "#47040b", // d5
    "#330308", // d6
    "#220205", // d7
    "#140103"  // d8
  ];

  const ICON_UNMUTED_SVG = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
  const ICON_MUTED_SVG = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`;

  let _activeIntro = null;
  let _playbackSeq = 0;
  let _audioCtx = null;
  let _activeAudioSession = null;

  function _isReducedMotion() {
    try {
      if (document.documentElement.getAttribute("data-reduce-motion") === "true") return true;
      if (document.body && document.body.classList.contains("reduce-motion")) return true;
      if (localStorage.getItem("streamx_reduce_motion") === "true") return true;
      if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        return true;
      }
    } catch (_) {}
    return false;
  }

  function _isMobileViewport() {
    try {
      return window.innerWidth <= 768;
    } catch (_) {
      return false;
    }
  }

  function isMuted() {
    try {
      return localStorage.getItem(MUTE_KEY) === "true";
    } catch (_) {
      return false;
    }
  }

  function _setMutedPref(muted) {
    try {
      localStorage.setItem(MUTE_KEY, muted ? "true" : "false");
    } catch (_) {}
  }

  function _markSessionPlayed() {
    try {
      sessionStorage.setItem(SESSION_KEY, "1");
    } catch (_) {}
  }

  function hasPlayedStartupThisSession() {
    try {
      return sessionStorage.getItem(SESSION_KEY) === "1";
    } catch (_) {
      return true;
    }
  }

  function _getDurationMs(mode) {
    if (_isReducedMotion()) {
      return mode === "startup" ? 420 : 250;
    }
    if (_isMobileViewport()) {
      return mode === "startup" ? 2100 : 1050;
    }
    return mode === "startup" ? 2650 : 1250;
  }

  // ── Original CineJoy Web Audio Synthesis ─────────────────────────────────
  function _getAudioContextCtor() {
    if (typeof window === "undefined") return null;
    return window.AudioContext || window.webkitAudioContext || null;
  }

  function _ensureAudioContext() {
    const Ctor = _getAudioContextCtor();
    if (!Ctor) return null;
    if (!_audioCtx || _audioCtx.state === "closed") {
      _audioCtx = new Ctor();
    }
    return _audioCtx;
  }

  function _stopAudioImmediately() {
    const sess = _activeAudioSession;
    if (!sess) return;
    _activeAudioSession = null;

    if (sess.autoplayCheckTimer) clearTimeout(sess.autoplayCheckTimer);

    try {
      if (sess.masterGain && sess.ctx && sess.ctx.state !== "closed") {
        const now = sess.ctx.currentTime;
        sess.masterGain.gain.cancelScheduledValues(now);
        sess.masterGain.gain.setTargetAtTime(0, now, 0.012);
      }
    } catch (_) {}

    for (const node of sess.nodes) {
      try {
        if (typeof node.stop === "function") node.stop();
      } catch (_) {}
      try {
        node.disconnect();
      } catch (_) {}
    }

    try {
      if (sess.masterGain) sess.masterGain.disconnect();
      if (sess.compressor) sess.compressor.disconnect();
    } catch (_) {}
  }

  function _createNoiseBuffer(ctx, durationSec) {
    const sampleRate = ctx.sampleRate || 44100;
    const length = Math.max(1, Math.floor(sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.96300 * b1 + white * 0.2965164;
      b2 = 0.57000 * b2 + white * 1.0526913;
      data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.16;
    }
    return buffer;
  }

  function _scheduleCinematicAudio(ctx, masterGain, nodes, mode, reduced) {
    const t0 = ctx.currentTime + 0.015;
    const isStartup = mode === "startup";

    if (reduced) {
      // Soft brief harmonic chime for reduced-motion accessibility
      const dur = isStartup ? 0.42 : 0.25;
      const notes = isStartup ? [261.63, 392.0, 587.33] : [392.0, 587.33];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, t0);
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(0.11 / (idx + 1), t0 + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        osc.connect(g);
        g.connect(masterGain);
        osc.start(t0);
        osc.stop(t0 + dur + 0.02);
        nodes.push(osc, g);
      });
      return;
    }

    if (isStartup) {
      // 1. Deep atmospheric opening tone (0.00s -> 1.45s)
      const bedOsc1 = ctx.createOscillator();
      const bedOsc2 = ctx.createOscillator();
      const bedFilter = ctx.createBiquadFilter();
      const bedGain = ctx.createGain();

      bedOsc1.type = "sine";
      bedOsc1.frequency.setValueAtTime(65.41, t0); // C2
      bedOsc2.type = "triangle";
      bedOsc2.frequency.setValueAtTime(98.0, t0); // G2

      bedFilter.type = "lowpass";
      bedFilter.frequency.setValueAtTime(110, t0);
      bedFilter.frequency.exponentialRampToValueAtTime(420, t0 + 1.05);

      bedGain.gain.setValueAtTime(0.0001, t0);
      bedGain.gain.linearRampToValueAtTime(0.24, t0 + 0.28);
      bedGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.55);

      bedOsc1.connect(bedFilter);
      bedOsc2.connect(bedFilter);
      bedFilter.connect(bedGain);
      bedGain.connect(masterGain);
      bedOsc1.start(t0);
      bedOsc2.start(t0);
      bedOsc1.stop(t0 + 1.6);
      bedOsc2.stop(t0 + 1.6);
      nodes.push(bedOsc1, bedOsc2, bedFilter, bedGain);

      // 2. Subtle rising cinematic whoosh (0.22s -> 1.18s)
      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = _createNoiseBuffer(ctx, 1.15);
      const whooshFilter = ctx.createBiquadFilter();
      const whooshGain = ctx.createGain();

      whooshFilter.type = "bandpass";
      whooshFilter.Q.setValueAtTime(2.4, t0 + 0.22);
      whooshFilter.frequency.setValueAtTime(180, t0 + 0.22);
      whooshFilter.frequency.exponentialRampToValueAtTime(1650, t0 + 1.12);

      whooshGain.gain.setValueAtTime(0.0001, t0 + 0.22);
      whooshGain.gain.linearRampToValueAtTime(0.22, t0 + 0.92);
      whooshGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.24);

      noiseSrc.connect(whooshFilter);
      whooshFilter.connect(whooshGain);
      whooshGain.connect(masterGain);
      noiseSrc.start(t0 + 0.22);
      noiseSrc.stop(t0 + 1.28);
      nodes.push(noiseSrc, whooshFilter, whooshGain);

      // 3. Controlled low-frequency impact at lockup (1.08s -> 1.75s)
      const subImpact = ctx.createOscillator();
      const subGain = ctx.createGain();
      subImpact.type = "sine";
      subImpact.frequency.setValueAtTime(92, t0 + 1.08);
      subImpact.frequency.exponentialRampToValueAtTime(41, t0 + 1.48);

      subGain.gain.setValueAtTime(0.0001, t0 + 1.08);
      subGain.gain.linearRampToValueAtTime(0.42, t0 + 1.11);
      subGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.82);

      subImpact.connect(subGain);
      subGain.connect(masterGain);
      subImpact.start(t0 + 1.08);
      subImpact.stop(t0 + 1.85);
      nodes.push(subImpact, subGain);

      // 4. Signature CineJoy C-add9 chord + metallic shimmering tail (1.10s -> 2.58s)
      const chimeFreqs = [
        { f: 261.63, type: "triangle", peak: 0.16, end: 2.35 }, // C4
        { f: 392.00, type: "sine",     peak: 0.14, end: 2.45 }, // G4
        { f: 587.33, type: "sine",     peak: 0.11, end: 2.52 }, // D5
        { f: 659.25, type: "sine",     peak: 0.09, end: 2.55 }, // E5
        { f: 783.99, type: "sine",     peak: 0.06, end: 2.58 }, // G5 shimmer
        { f: 1174.66, type: "sine",    peak: 0.035, end: 2.58 } // D6 airy tail
      ];
      const tailFilter = ctx.createBiquadFilter();
      tailFilter.type = "lowpass";
      tailFilter.frequency.setValueAtTime(3400, t0 + 1.10);
      tailFilter.frequency.exponentialRampToValueAtTime(950, t0 + 2.55);
      tailFilter.connect(masterGain);
      nodes.push(tailFilter);

      chimeFreqs.forEach((voice) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = voice.type;
        osc.frequency.setValueAtTime(voice.f, t0 + 1.10);
        g.gain.setValueAtTime(0.0001, t0 + 1.10);
        g.gain.linearRampToValueAtTime(voice.peak, t0 + 1.15);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + voice.end);
        osc.connect(g);
        g.connect(tailFilter);
        osc.start(t0 + 1.10);
        osc.stop(t0 + voice.end + 0.02);
        nodes.push(osc, g);
      });
    } else {
      // Short Playback Intro (~1.25s): quick rising whoosh + crisp impact + short shimmer decay
      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = _createNoiseBuffer(ctx, 0.56);
      const whooshFilter = ctx.createBiquadFilter();
      const whooshGain = ctx.createGain();
      whooshFilter.type = "bandpass";
      whooshFilter.Q.setValueAtTime(2.2, t0);
      whooshFilter.frequency.setValueAtTime(220, t0);
      whooshFilter.frequency.exponentialRampToValueAtTime(1900, t0 + 0.45);
      whooshGain.gain.setValueAtTime(0.0001, t0);
      whooshGain.gain.linearRampToValueAtTime(0.18, t0 + 0.34);
      whooshGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.54);
      noiseSrc.connect(whooshFilter);
      whooshFilter.connect(whooshGain);
      whooshGain.connect(masterGain);
      noiseSrc.start(t0);
      noiseSrc.stop(t0 + 0.56);
      nodes.push(noiseSrc, whooshFilter, whooshGain);

      const subImpact = ctx.createOscillator();
      const subGain = ctx.createGain();
      subImpact.type = "sine";
      subImpact.frequency.setValueAtTime(96, t0 + 0.43);
      subImpact.frequency.exponentialRampToValueAtTime(44, t0 + 0.69);
      subGain.gain.setValueAtTime(0.0001, t0 + 0.43);
      subGain.gain.linearRampToValueAtTime(0.36, t0 + 0.46);
      subGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.88);
      subImpact.connect(subGain);
      subGain.connect(masterGain);
      subImpact.start(t0 + 0.43);
      subImpact.stop(t0 + 0.90);
      nodes.push(subImpact, subGain);

      const tailVoices = [
        { f: 392.0, peak: 0.14, end: 1.18 },
        { f: 587.33, peak: 0.10, end: 1.20 },
        { f: 783.99, peak: 0.055, end: 1.22 }
      ];
      tailVoices.forEach((v) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(v.f, t0 + 0.44);
        g.gain.setValueAtTime(0.0001, t0 + 0.44);
        g.gain.linearRampToValueAtTime(v.peak, t0 + 0.48);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + v.end);
        osc.connect(g);
        g.connect(masterGain);
        osc.start(t0 + 0.44);
        osc.stop(t0 + v.end + 0.02);
        nodes.push(osc, g);
      });
    }
  }

  function _updateMuteButtonUI(state) {
    if (!state || !state.el) return;
    const btn = state.el.querySelector("#cj-intro-mute-btn");
    if (!btn) return;
    const muted = isMuted();
    const blocked = state.audioBlocked && !muted;
    btn.setAttribute("aria-pressed", muted ? "true" : "false");
    btn.setAttribute("data-audio-state", muted ? "muted" : (blocked ? "blocked" : "playing"));

    if (muted) {
      btn.setAttribute("aria-label", "Unmute intro sound");
      btn.innerHTML = `${ICON_MUTED_SVG}<span>Muted</span>`;
    } else if (blocked) {
      btn.setAttribute("aria-label", "Enable intro sound");
      btn.innerHTML = `${ICON_MUTED_SVG}<span>Sound</span>`;
    } else {
      btn.setAttribute("aria-label", "Mute intro sound");
      btn.innerHTML = `${ICON_UNMUTED_SVG}<span>Sound</span>`;
    }
  }

  function _startIntroAudio(state, fromUserGesture = false) {
    _stopAudioImmediately();
    if (!state || state.settled) return;

    if (isMuted()) {
      state.audioBlocked = false;
      _updateMuteButtonUI(state);
      return;
    }

    try {
      const ctx = _ensureAudioContext();
      if (!ctx) return;

      const reduced = _isReducedMotion();
      const targetVol = reduced ? 0.34 : 0.72;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.setValueAtTime(-16, ctx.currentTime);
      compressor.ratio.setValueAtTime(4, ctx.currentTime);

      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(targetVol, ctx.currentTime);
      masterGain.connect(compressor);
      compressor.connect(ctx.destination);

      const nodes = [];
      const sess = {
        ctx,
        masterGain,
        compressor,
        nodes,
        scheduled: false,
        autoplayCheckTimer: null
      };
      _activeAudioSession = sess;

      const attemptScheduleIfRunning = () => {
        if (_activeAudioSession !== sess || state.settled || isMuted()) return;
        if (ctx.state === "running" && !sess.scheduled) {
          sess.scheduled = true;
          state.audioBlocked = false;
          _scheduleCinematicAudio(ctx, masterGain, nodes, state.mode, reduced);
          _updateMuteButtonUI(state);
        }
      };

      if (ctx.state === "running") {
        attemptScheduleIfRunning();
        return;
      }

      if (typeof ctx.resume === "function") {
        ctx.resume().then(() => {
          attemptScheduleIfRunning();
        }).catch(() => {});
      }

      // If browser blocks autoplay (remains suspended), do not schedule phantom audio or claim it played
      sess.autoplayCheckTimer = setTimeout(() => {
        if (_activeAudioSession === sess && !sess.scheduled && ctx.state !== "running") {
          state.audioBlocked = true;
          _updateMuteButtonUI(state);
          _stopAudioImmediately();
        }
      }, 90);
    } catch (_) {
      // Never block visual intro or playback if Web Audio fails
    }
  }

  function _toggleMute(state) {
    const currentlyMuted = isMuted();
    if (state.audioBlocked && !currentlyMuted) {
      // Autoplay was blocked by browser; first click acts as gesture to enable sound cleanly
      state.audioBlocked = false;
      _setMutedPref(false);
      _startIntroAudio(state, true);
      return;
    }

    const nextMuted = !currentlyMuted;
    _setMutedPref(nextMuted);

    if (nextMuted) {
      _stopAudioImmediately();
    } else if (_activeIntro === state && !state.settled) {
      _startIntroAudio(state, true);
    }
    _updateMuteButtonUI(state);
  }

  // ── Exact Brand SVG Builder ──────────────────────────────────────────────
  function _renderExactMascotDepthLayers() {
    // 8 depth silhouettes rendered deepest-first (d8 -> d1) behind the exact white ticket SVG
    return EXTRUSION_COLORS.map((hex, i) => {
      const depthNum = i + 1;
      return `
        <div class="cj-mascot-layer cj-mascot-depth--d${depthNum}" aria-hidden="true">
          <svg class="cj-mascot-svg" viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="${TICKET_SILHOUETTE_PATH}" fill="${hex}"/>
          </svg>
        </div>
      `;
    }).reverse().join("");
  }

  function _renderExactMascotFrontSVG() {
    return `
      <svg class="cj-mascot-svg brand-logo-svg" viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <path d="${TICKET_SILHOUETTE_PATH}" fill="#ffffff"/>
        <path d="M26 16 L36 30 M46 16 L56 30 M66 16 L76 30" stroke="#090a10" stroke-width="4" stroke-linecap="round"/>
        <line x1="16" y1="30" x2="84" y2="30" stroke="#090a10" stroke-width="3"/>
        <polygon points="36,44 36,58 48,51" fill="#090a10"/>
        <path d="M58 52 Q66 42 74 52" stroke="#090a10" stroke-width="4.5" stroke-linecap="round" fill="none"/>
        <path d="M42 66 Q55 76 68 66" stroke="#090a10" stroke-width="4.5" stroke-linecap="round" fill="none"/>
      </svg>
    `;
  }

  function _buildOverlayDOM(mode) {
    const existing = document.getElementById(OVERLAY_ID);
    if (existing) existing.remove();

    const el = document.createElement("div");
    el.id = OVERLAY_ID;
    el.className = "cinejoy-intro-overlay";
    el.setAttribute("data-mode", mode);
    el.setAttribute("data-reduced-motion", _isReducedMotion() ? "true" : "false");
    el.setAttribute("data-mobile", _isMobileViewport() ? "true" : "false");
    el.setAttribute("role", "presentation");
    el.setAttribute("aria-label", mode === "startup" ? "CineJoy Welcome Intro" : "CineJoy Playback Intro");

    el.innerHTML = `
      <div class="cj-intro-atmosphere" aria-hidden="true"></div>
      <div class="cj-intro-horizon" aria-hidden="true"></div>
      <div class="cj-intro-stage" aria-hidden="true">
        <div class="cj-intro-rig">
          <div class="cj-mascot-3d">
            ${_renderExactMascotDepthLayers()}
            <div class="cj-mascot-layer cj-mascot-face">
              ${_renderExactMascotFrontSVG()}
              <div class="cj-mascot-sweep"></div>
            </div>
          </div>

          <div class="cj-wordmark-3d">
            <span class="cj-word-layer cj-word-layer--depth cj-word-layer--d6">CineJoy</span>
            <span class="cj-word-layer cj-word-layer--depth cj-word-layer--d5">CineJoy</span>
            <span class="cj-word-layer cj-word-layer--depth cj-word-layer--d4">CineJoy</span>
            <span class="cj-word-layer cj-word-layer--depth cj-word-layer--d3">CineJoy</span>
            <span class="cj-word-layer cj-word-layer--depth cj-word-layer--d2">CineJoy</span>
            <span class="cj-word-layer cj-word-layer--depth cj-word-layer--d1">CineJoy</span>
            <span class="cj-word-layer cj-word-layer--front">
              Cine<span class="cj-brand-accent">Joy</span>
              <span class="cj-word-sweep"></span>
            </span>
          </div>

          <div class="cj-intro-subtitle">MOVIES &bull; TV SHOWS &bull; ANIME</div>

          <div class="cj-intro-reflection">
            <div class="cj-wordmark-3d">
              <span class="cj-word-layer cj-word-layer--front">Cine<span class="cj-brand-accent">Joy</span></span>
            </div>
          </div>
        </div>
        <div class="cj-intro-floor-shadow"></div>
      </div>

      <div class="cj-intro-controls">
        <button
          type="button"
          id="cj-intro-mute-btn"
          class="cj-intro-mute-btn"
          aria-label="Mute intro sound"
          aria-pressed="false">
          ${ICON_UNMUTED_SVG}<span>Sound</span>
        </button>
        <button
          type="button"
          id="cj-intro-skip-btn"
          class="cj-intro-skip-btn"
          aria-label="${mode === "startup" ? "Skip startup intro" : "Skip playback intro"}">
          <span>${mode === "startup" ? "Skip Intro" : "Skip"}</span>
          <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true">
            <path d="M5 4l10 8-10 8V4zm11 0h3v16h-3V4z"/>
          </svg>
        </button>
      </div>
    `;

    return el;
  }

  function _finishActive(reason = "completed") {
    const cur = _activeIntro;
    if (!cur || cur.settled) return;
    cur.settled = true;
    _activeIntro = null;

    _stopAudioImmediately();

    if (cur.timer) clearTimeout(cur.timer);
    if (cur.hardTimer) clearTimeout(cur.hardTimer);
    if (cur.keyHandler) {
      document.removeEventListener("keydown", cur.keyHandler, true);
    }

    const cancelled = reason === "cancelled";
    const skipped = reason === "skipped";

    if (cur.mode === "startup") {
      try { document.documentElement.classList.remove("cj-startup-pending"); } catch (_) {}
    }

    try {
      if (cur.el && cur.el.parentNode) {
        if (cancelled) {
          cur.el.remove();
        } else {
          cur.el.classList.add("is-exiting");
          const removeDelay = skipped ? 180 : 280;
          setTimeout(() => {
            try { cur.el.remove(); } catch (_) {}
          }, removeDelay);
        }
      }
    } catch (_) {}

    cur.resolve({
      completed: !cancelled && !skipped,
      skipped,
      cancelled,
      mode: cur.mode
    });
  }

  function skip() {
    if (_activeIntro) {
      _finishActive("skipped");
      return true;
    }
    return false;
  }

  function cancel(targetMode = null) {
    if (!targetMode || targetMode === "playback") {
      _playbackSeq++;
    }
    if (_activeIntro && (!targetMode || _activeIntro.mode === targetMode)) {
      _finishActive("cancelled");
    }
  }

  function toggleMute() {
    if (_activeIntro && !_activeIntro.settled) {
      _toggleMute(_activeIntro);
      return isMuted();
    }
    const nextMuted = !isMuted();
    _setMutedPref(nextMuted);
    return nextMuted;
  }

  function _runIntro(mode, options = {}) {
    return new Promise((resolve) => {
      try {
        if (!document.body) {
          resolve({ completed: false, skipped: false, cancelled: false, mode, fallback: true });
          return;
        }

        if (_activeIntro) {
          _finishActive("cancelled");
        }

        const seq = options.seq || _playbackSeq;
        const durationMs = _getDurationMs(mode);
        const el = _buildOverlayDOM(mode);

        const state = {
          mode,
          seq,
          el,
          settled: false,
          audioBlocked: false,
          timer: null,
          hardTimer: null,
          keyHandler: null,
          resolve
        };

        const muteBtn = el.querySelector("#cj-intro-mute-btn");
        if (muteBtn) {
          muteBtn.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (_activeIntro === state) {
              _toggleMute(state);
            }
          };
        }

        const skipBtn = el.querySelector("#cj-intro-skip-btn");
        if (skipBtn) {
          skipBtn.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (_activeIntro === state) {
              _finishActive("skipped");
            }
          };
        }

        state.keyHandler = (e) => {
          if (_activeIntro !== state) return;
          if (e.key === "Escape" || e.key === " " || e.key === "Enter") {
            e.preventDefault();
            e.stopPropagation();
            _finishActive("skipped");
          } else if (e.key === "m" || e.key === "M") {
            e.preventDefault();
            e.stopPropagation();
            _toggleMute(state);
          }
        };
        document.addEventListener("keydown", state.keyHandler, true);

        _activeIntro = state;
        document.body.appendChild(el);
        _updateMuteButtonUI(state);
        _startIntroAudio(state, mode === "playback");

        state.timer = setTimeout(() => {
          if (_activeIntro === state) {
            _finishActive("completed");
          }
        }, durationMs);

        state.hardTimer = setTimeout(() => {
          if (_activeIntro === state) {
            _finishActive("completed");
          }
        }, durationMs + 700);
      } catch (err) {
        console.warn("[CineJoyIntro] Falling back cleanly after error:", err);
        _stopAudioImmediately();
        resolve({ completed: false, skipped: false, cancelled: false, mode, fallback: true });
      }
    });
  }

  function playStartupIntro(options = {}) {
    try {
      const hash = (window.location.hash || "").toLowerCase();
      if (!options.force && (hash.startsWith("#/play") || hash.startsWith("#/watch"))) {
        _markSessionPlayed();
        try { document.documentElement.classList.remove("cj-startup-pending"); } catch (_) {}
        return Promise.resolve({ completed: false, skipped: true, cancelled: false, mode: "startup", bypassedForDeepLink: true });
      }
      if (!options.force && hasPlayedStartupThisSession()) {
        try { document.documentElement.classList.remove("cj-startup-pending"); } catch (_) {}
        return Promise.resolve({ completed: false, skipped: true, cancelled: false, mode: "startup", alreadyPlayed: true });
      }
      _markSessionPlayed();
      return _runIntro("startup", options);
    } catch (_) {
      try { document.documentElement.classList.remove("cj-startup-pending"); } catch (_) {}
      return Promise.resolve({ completed: false, skipped: false, cancelled: false, mode: "startup", fallback: true });
    }
  }

  function playPlaybackIntro(options = {}) {
    try {
      if (options.skip) {
        return Promise.resolve({ completed: false, skipped: true, cancelled: false, mode: "playback" });
      }
      const mySeq = ++_playbackSeq;
      return _runIntro("playback", { ...options, seq: mySeq }).then((res) => {
        if (mySeq !== _playbackSeq) {
          return { ...res, cancelled: true, superseded: true };
        }
        return res;
      });
    } catch (_) {
      return Promise.resolve({ completed: false, skipped: false, cancelled: false, mode: "playback", fallback: true });
    }
  }

  return {
    SESSION_KEY,
    MUTE_KEY,
    playStartupIntro,
    playPlaybackIntro,
    skip,
    cancel,
    toggleMute,
    isMuted,
    hasPlayedStartupThisSession,
    isActive: () => Boolean(_activeIntro && !_activeIntro.settled),
    getActiveMode: () => (_activeIntro ? _activeIntro.mode : null),
    hasActiveAudio: () => Boolean(_activeAudioSession),
    getAudioState: () => {
      if (!_activeIntro) return "idle";
      if (isMuted()) return "muted";
      if (_activeIntro.audioBlocked) return "blocked";
      return _activeAudioSession?.scheduled ? "playing" : "pending";
    }
  };
})();

if (typeof window !== "undefined") {
  window.CineJoyIntro = CineJoyIntro;
}

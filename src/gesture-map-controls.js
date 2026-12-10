/*!
 * EcoTwin · Control del mapa 3D por gestos de las manos
 * ------------------------------------------------------
 * Módulo aislado (script clásico, sin bundler) que permite orbitar, acercar/alejar
 * y expandir/reducir el mapa 3D usando la cámara y la detección de manos de
 * MediaPipe Tasks Vision (HandLandmarker), cargada bajo demanda desde un CDN.
 *
 * Privacidad: la cámara SOLO se solicita después de que la persona pulse el botón.
 * Los cuadros se procesan localmente en el navegador; no se graba ni se transmite video.
 *
 * Uso mínimo (después de app.js, cuando ya existen `camera` y `orbit`):
 *
 *   <link rel="stylesheet" href="src/gesture-map-controls.css" />
 *   <script src="src/gesture-map-controls.js"></script>
 *   <script>
 *     const gestures = GestureMapControls.create({
 *       camera: camera,                                   // THREE.PerspectiveCamera
 *       controls: orbit,                                  // THREE.OrbitControls
 *       container: document.querySelector('.map-stage'),  // donde se monta la UI
 *       onExpandChange: () => resize3D()                  // reajustar el renderer
 *     });
 *   </script>
 *
 * Gestos:
 *   ✋ Mano abierta + mover      → orbitar la cámara (como arrastrar con el ratón)
 *   🤏 Pinza (pulgar+índice) + subir/bajar → acercar / alejar
 *   🙌 Ambas palmas abiertas ~0,7 s → activar / desactivar mapa expandido
 *   ✊ Puño u otra pose          → pausa (permite reubicar la mano sin mover el mapa)
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.GestureMapControls = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  const VERSION = '1.0.0';
  const MEDIAPIPE_VERSION = '0.10.14';

  const DEFAULTS = {
    // --- Integración con Three.js ---
    camera: null,          // THREE.Camera (requerido salvo que se pase onOrbit/onZoom)
    controls: null,        // THREE.OrbitControls (se usa su target, límites y update())
    container: null,       // Elemento donde se monta la UI (p. ej. .map-stage)
    expandTarget: null,    // Elemento que se expande (por defecto = container)
    mountUI: true,         // false → no crea la UI; usa enable()/disable() desde tu propia UI

    // --- Callbacks opcionales ---
    onOrbit: null,         // (dTheta, dPhi) => void  — reemplaza la órbita por defecto
    onZoom: null,          // (factor) => void         — factor < 1 acerca, > 1 aleja
    onExpandChange: null,  // (expanded:boolean) => void
    onGesture: null,       // (gesture: 'move'|'zoom'|'expand'|'idle'|'none') => void
    onStatus: null,        // ({ state, message }) => void
    onError: null,         // ({ code, message, error }) => void

    // --- Sensibilidad y estabilización ---
    rotateSpeed: 2.4,      // radianes por ancho completo de imagen recorrido
    zoomSpeed: 3.2,        // exponente por alto completo de imagen recorrido
    smoothing: 0.4,        // EMA 0..1 (más bajo = más suave, más lento)
    deadzone: 0.0035,      // movimiento mínimo (fracción de imagen) que se considera intencional
    confirmFrames: 4,      // cuadros seguidos con el mismo gesto antes de activarlo
    lostFrames: 6,         // cuadros sin manos antes de dar el gesto por terminado
    pinchEnter: 0.3,       // distancia pulgar-índice / tamaño de mano para entrar en pinza
    pinchExit: 0.45,       // ... y para salir (histéresis)
    expandHoldMs: 700,     // tiempo con ambas palmas abiertas para alternar el modo expandido
    expandCooldownMs: 1200,// espera mínima entre dos alternancias
    maxFps: 30,            // límite de inferencias por segundo
    showPreview: true,     // mostrar miniatura (espejada) de la cámara con los puntos de la mano

    // --- Librería de detección (se descarga solo al activar) ---
    visionModuleUrl: `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/vision_bundle.mjs`,
    wasmBaseUrl: `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`,
    modelAssetUrl: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
    loadTimeoutMs: 20000
  };

  const GESTURE_LABELS = {
    none: 'Sin manos a la vista',
    idle: 'En pausa · abre la mano para mover',
    move: '✋ Moviendo el mapa',
    zoom: '🤏 Zoom · sube para acercar, baja para alejar',
    expand: '🙌 Mantén ambas palmas…'
  };

  const MESSAGES = {
    insecure: 'La cámara requiere abrir la página por HTTPS o desde localhost.',
    unsupported: 'Este navegador no permite usar la cámara. Sigue usando ratón, teclado o pantalla táctil.',
    denied: 'Permiso de cámara denegado. Puedes habilitarlo en el candado de la barra de direcciones. Los controles normales siguen activos.',
    notFound: 'No se encontró ninguna cámara. Los controles normales siguen activos.',
    busy: 'La cámara está en uso por otra aplicación. Ciérrala e inténtalo de nuevo.',
    library: 'No se pudo cargar la detección de manos (requiere conexión a internet). Los controles normales siguen activos.',
    generic: 'No se pudo activar el control por manos. Los controles normales siguen activos.'
  };

  // ---------------------------------------------------------------------------
  // Utilidades geométricas y de clasificación (puras, exportadas para pruebas)
  // ---------------------------------------------------------------------------
  const TIP = [4, 8, 12, 16, 20];
  const PIP = [3, 6, 10, 14, 18];
  const PALM = [0, 5, 9, 13, 17];

  function dist(a, b) {
    const dx = a.x - b.x, dy = a.y - b.y, dz = (a.z || 0) - (b.z || 0);
    return Math.sqrt(dx * dx + dy * dy + dz * dz * 0.25);
  }
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  function palmCenter(lm) {
    let x = 0, y = 0;
    for (const i of PALM) { x += lm[i].x; y += lm[i].y; }
    return { x: x / PALM.length, y: y / PALM.length };
  }

  /** Tamaño de referencia de la mano: muñeca → nudillo medio. */
  function handSize(lm) { return dist(lm[0], lm[9]) || 1e-6; }

  /** Cuántos dedos (índice…meñique) están extendidos. Independiente de la rotación. */
  function extendedFingers(lm) {
    let n = 0;
    for (let f = 1; f < 5; f++) {
      if (dist(lm[0], lm[TIP[f]]) > dist(lm[0], lm[PIP[f]]) * 1.12) n++;
    }
    return n;
  }

  function pinchRatio(lm) { return dist(lm[4], lm[8]) / handSize(lm); }

  /**
   * Describe una mano: { open, pinch, ratio, size, center }.
   * `wasPinching` aplica histéresis para que la pinza no parpadee.
   */
  function describeHand(lm, opts, wasPinching) {
    const o = opts || DEFAULTS;
    const ratio = pinchRatio(lm);
    const pinch = ratio < (wasPinching ? o.pinchExit : o.pinchEnter);
    const fingers = extendedFingers(lm);
    return { open: !pinch && fingers >= 4, pinch, ratio, fingers, size: handSize(lm), center: palmCenter(lm) };
  }

  /**
   * Clasifica el cuadro completo. Devuelve { gesture, primary, hands }.
   * gesture ∈ 'none' | 'idle' | 'move' | 'zoom' | 'expand'
   */
  function classifyFrame(handsLandmarks, opts, wasPinching) {
    if (!handsLandmarks || !handsLandmarks.length) return { gesture: 'none', primary: null, hands: [] };
    const hands = handsLandmarks.map(lm => describeHand(lm, opts, wasPinching));
    if (hands.length >= 2 && hands[0].open && hands[1].open) return { gesture: 'expand', primary: null, hands };
    // Mano principal = la más grande (la más cercana a la cámara).
    let primary = hands[0];
    for (const h of hands) if (h.size > primary.size) primary = h;
    const gesture = primary.pinch ? 'zoom' : primary.open ? 'move' : 'idle';
    return { gesture, primary, hands };
  }

  // ---------------------------------------------------------------------------
  // Movimiento de cámara por defecto (sin depender de THREE: matemática esférica)
  // ---------------------------------------------------------------------------
  function orbitCamera(camera, controls, dTheta, dPhi) {
    const t = controls && controls.target ? controls.target : { x: 0, y: 0, z: 0 };
    const p = camera.position;
    const ox = p.x - t.x, oy = p.y - t.y, oz = p.z - t.z;
    const r = Math.sqrt(ox * ox + oy * oy + oz * oz) || 1e-6;
    let theta = Math.atan2(ox, oz) + dTheta;
    let phi = Math.acos(clamp(oy / r, -1, 1)) + dPhi;
    const EPS = 1e-4;
    const minPolar = controls && isFinite(controls.minPolarAngle) ? controls.minPolarAngle : 0;
    const maxPolar = controls && isFinite(controls.maxPolarAngle) ? controls.maxPolarAngle : Math.PI;
    phi = clamp(phi, Math.max(EPS, minPolar), Math.min(Math.PI - EPS, maxPolar));
    if (controls && isFinite(controls.minAzimuthAngle) && isFinite(controls.maxAzimuthAngle)) {
      theta = clamp(theta, controls.minAzimuthAngle, controls.maxAzimuthAngle);
    }
    const s = Math.sin(phi);
    p.x = t.x + r * s * Math.sin(theta);
    p.y = t.y + r * Math.cos(phi);
    p.z = t.z + r * s * Math.cos(theta);
    camera.lookAt(t.x, t.y, t.z);
    if (controls && typeof controls.update === 'function') controls.update();
  }

  function zoomCamera(camera, controls, factor) {
    const t = controls && controls.target ? controls.target : { x: 0, y: 0, z: 0 };
    const p = camera.position;
    const ox = p.x - t.x, oy = p.y - t.y, oz = p.z - t.z;
    const r = Math.sqrt(ox * ox + oy * oy + oz * oz) || 1e-6;
    const minD = controls && isFinite(controls.minDistance) ? controls.minDistance : 0.01;
    const maxD = controls && isFinite(controls.maxDistance) ? controls.maxDistance : Infinity;
    const nr = clamp(r * factor, minD, maxD);
    const k = nr / r;
    p.x = t.x + ox * k; p.y = t.y + oy * k; p.z = t.z + oz * k;
    if (controls && typeof controls.update === 'function') controls.update();
  }

  // ---------------------------------------------------------------------------
  // Controlador
  // ---------------------------------------------------------------------------
  function create(userOptions) {
    const o = Object.assign({}, DEFAULTS, userOptions || {});
    const hasDom = typeof document !== 'undefined';

    const state = {
      status: 'off',        // off | loading | active | error
      session: 0,           // invalida cargas en curso si se apaga antes de terminar
      stream: null,
      landmarker: null,
      rafId: 0,
      lastVideoTime: -1,
      lastInfer: 0,
      expanded: false,
      destroyed: false,
      // estabilización
      candidate: 'none', candidateCount: 0, active: 'none', noHandFrames: 0,
      pinching: false,
      smooth: null, prevSmooth: null,
      expandStart: 0, expandLocked: false, lastExpandToggle: -Infinity
    };

    let ui = null;
    const cleanups = [];

    function on(target, type, fn, opt) {
      if (!target || !target.addEventListener) return;
      target.addEventListener(type, fn, opt);
      cleanups.push(() => target.removeEventListener(type, fn, opt));
    }

    function emit(name, payload) {
      const fn = o[name];
      if (typeof fn === 'function') { try { fn(payload); } catch (e) { console.error('[GestureMapControls]', e); } }
    }

    function setStatus(status, message) {
      state.status = status;
      if (ui) renderUI(message);
      emit('onStatus', { state: status, message: message || '' });
    }

    // ---------------- UI ----------------
    function buildUI() {
      if (!hasDom || !o.mountUI || !o.container) return null;
      const el = document.createElement('div');
      el.className = 'gmc';
      el.innerHTML = `
        <button type="button" class="gmc-toggle" aria-pressed="false">
          <span class="gmc-toggle-icon" aria-hidden="true">✋</span>
          <span class="gmc-toggle-label">Activar control por manos</span>
        </button>
        <div class="gmc-panel" hidden>
          <div class="gmc-preview">
            <video class="gmc-video" playsinline muted autoplay></video>
            <canvas class="gmc-canvas" aria-hidden="true"></canvas>
            <span class="gmc-rec" title="La imagen se procesa solo en este dispositivo">● Local</span>
          </div>
          <div class="gmc-gesture" aria-live="polite"></div>
          <div class="gmc-progress" aria-hidden="true"><span></span></div>
          <ul class="gmc-guide">
            <li><b>✋</b><span>Mano abierta y muévela para <strong>girar</strong></span></li>
            <li><b>🤏</b><span>Pinza y sube/baja para <strong>acercar/alejar</strong></span></li>
            <li><b>🙌</b><span>Ambas palmas abiertas para <strong>expandir/reducir</strong></span></li>
            <li><b>✊</b><span>Puño para <strong>pausar</strong> y reubicar la mano</span></li>
          </ul>
          <p class="gmc-privacy">Video procesado solo en tu navegador. No se graba ni se envía.</p>
        </div>
        <p class="gmc-status" role="status" aria-live="polite"></p>`;
      o.container.appendChild(el);
      const q = s => el.querySelector(s);
      const refs = {
        root: el, toggle: q('.gmc-toggle'), label: q('.gmc-toggle-label'), icon: q('.gmc-toggle-icon'),
        panel: q('.gmc-panel'), preview: q('.gmc-preview'), video: q('.gmc-video'), canvas: q('.gmc-canvas'),
        gesture: q('.gmc-gesture'), progress: q('.gmc-progress > span'), status: q('.gmc-status')
      };
      if (!o.showPreview) refs.preview.hidden = true;
      on(refs.toggle, 'click', () => { state.status === 'off' || state.status === 'error' ? enable() : disable(); });
      return refs;
    }

    function renderUI(message) {
      if (!ui) return;
      const s = state.status;
      ui.root.dataset.state = s;
      ui.toggle.setAttribute('aria-pressed', String(s === 'active' || s === 'loading'));
      ui.toggle.disabled = false;
      ui.label.textContent = s === 'loading' ? 'Cancelar (cargando…)' : s === 'active' ? 'Apagar cámara' : s === 'error' ? 'Reintentar control por manos' : 'Activar control por manos';
      ui.icon.textContent = s === 'active' ? '■' : '✋';
      ui.panel.hidden = s !== 'active';
      ui.status.textContent = message || (s === 'loading' ? 'Solicitando cámara y cargando la detección de manos…' : '');
      ui.status.hidden = !ui.status.textContent;
      ui.status.classList.toggle('gmc-status-error', s === 'error');
      if (s !== 'active') { ui.gesture.textContent = ''; setProgress(0); }
    }

    function setProgress(p) { if (ui) ui.progress.style.transform = `scaleX(${clamp(p, 0, 1)})`; }

    // ---------------- Cámara y librería ----------------
    function videoEl() {
      if (ui) return ui.video;
      if (!state._video && hasDom) {
        state._video = document.createElement('video');
        state._video.playsInline = true; state._video.muted = true;
      }
      return state._video;
    }

    function withTimeout(promise, ms, code) {
      let timer;
      return Promise.race([
        promise,
        new Promise((_, rej) => { timer = setTimeout(() => rej(Object.assign(new Error('timeout'), { gmcCode: code })), ms); })
      ]).finally(() => clearTimeout(timer));
    }

    // Se reutiliza entre activaciones para no descargar el modelo otra vez.
    let landmarkerPromise = null;
    function loadLandmarker() {
      if (state.landmarker) return Promise.resolve(state.landmarker);
      if (!landmarkerPromise) {
        landmarkerPromise = withTimeout((async () => {
          const vision = await import(/* webpackIgnore: true */ o.visionModuleUrl);
          const fileset = await vision.FilesetResolver.forVisionTasks(o.wasmBaseUrl);
          const base = { modelAssetPath: o.modelAssetUrl };
          try {
            return await vision.HandLandmarker.createFromOptions(fileset, {
              baseOptions: Object.assign({ delegate: 'GPU' }, base), runningMode: 'VIDEO', numHands: 2,
              minHandDetectionConfidence: 0.6, minHandPresenceConfidence: 0.6, minTrackingConfidence: 0.5
            });
          } catch (gpuErr) { // Sin WebGL2/GPU → CPU
            return await vision.HandLandmarker.createFromOptions(fileset, {
              baseOptions: Object.assign({ delegate: 'CPU' }, base), runningMode: 'VIDEO', numHands: 2,
              minHandDetectionConfidence: 0.6, minHandPresenceConfidence: 0.6, minTrackingConfidence: 0.5
            });
          }
        })(), o.loadTimeoutMs, 'library').then(lm => { state.landmarker = lm; return lm; })
          .catch(err => { landmarkerPromise = null; if (!err.gmcCode) err.gmcCode = 'library'; throw err; });
      }
      return landmarkerPromise;
    }

    function cameraErrorCode(err) {
      const n = err && err.name;
      if (n === 'NotAllowedError' || n === 'SecurityError' || n === 'PermissionDeniedError') return 'denied';
      if (n === 'NotFoundError' || n === 'OverconstrainedError' || n === 'DevicesNotFoundError') return 'notFound';
      if (n === 'NotReadableError' || n === 'AbortError' || n === 'TrackStartError') return 'busy';
      return 'generic';
    }

    async function openCamera() {
      try {
        return await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30, max: 30 } }
        });
      } catch (err) { err.gmcCode = cameraErrorCode(err); throw err; }
    }

    function stopStream() {
      if (state.stream) { state.stream.getTracks().forEach(t => { try { t.stop(); } catch (_) {} }); state.stream = null; }
      const v = state._video || (ui && ui.video);
      if (v) { try { v.pause(); } catch (_) {} v.srcObject = null; }
    }

    /** Activa la cámara. Debe llamarse desde un gesto explícito de la persona (clic). */
    async function enable() {
      if (state.destroyed || state.status === 'active' || state.status === 'loading') return;
      if (!hasDom || typeof navigator === 'undefined') return fail('unsupported');
      if (typeof window !== 'undefined' && window.isSecureContext === false) return fail('insecure');
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return fail('unsupported');

      const session = ++state.session;
      setStatus('loading');
      // Cámara y librería en paralelo; ambas solo tras el clic.
      const camP = openCamera();
      const libP = loadLandmarker();
      let stream;
      try {
        stream = await camP;
        if (session !== state.session) { stream.getTracks().forEach(t => t.stop()); return; }
        state.stream = stream;
        const v = videoEl();
        v.srcObject = stream;
        await v.play().catch(() => {});
        await libP;
        if (session !== state.session) { stopStream(); return; }
      } catch (err) {
        libP.catch(() => {}); // evitar promesa rechazada sin manejar
        if (session !== state.session) return;
        stopStream();
        return fail(err.gmcCode || 'generic', err);
      }
      resetTracking();
      setStatus('active', '');
      loop();
    }

    function fail(code, error) {
      const message = MESSAGES[code] || MESSAGES.generic;
      setStatus('error', message);
      emit('onError', { code, message, error: error || null });
    }

    /** Apaga la cámara y detiene la detección. Los controles normales siguen intactos. */
    function disable() {
      state.session++;
      if (state.rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(state.rafId);
      state.rafId = 0;
      stopStream();
      resetTracking();
      if (state.status !== 'off') setStatus('off', '');
      emit('onGesture', 'none');
    }

    // ---------------- Bucle de detección ----------------
    function loop() {
      if (state.status !== 'active') return;
      state.rafId = requestAnimationFrame(loop);
      const v = videoEl();
      if (!v || v.readyState < 2 || !state.landmarker) return;
      const now = performance.now();
      if (now - state.lastInfer < 1000 / o.maxFps) return;
      if (v.currentTime === state.lastVideoTime) return;
      state.lastVideoTime = v.currentTime;
      state.lastInfer = now;
      let result;
      try { result = state.landmarker.detectForVideo(v, now); } catch (err) { console.warn('[GestureMapControls]', err); return; }
      const hands = (result && result.landmarks) || [];
      drawPreview(hands);
      processHands(hands, now);
    }

    function resetTracking() {
      Object.assign(state, {
        candidate: 'none', candidateCount: 0, active: 'none', noHandFrames: 0, pinching: false,
        smooth: null, prevSmooth: null, expandStart: 0, expandLocked: false, lastVideoTime: -1
      });
      setProgress(0);
    }

    /**
     * Procesa los puntos de las manos de un cuadro. Es público para poder usar otro
     * detector o hacer pruebas: `hands` = arreglo de manos, cada una con 21 puntos
     * {x,y,z} normalizados (0..1) como los entrega MediaPipe (imagen SIN espejar).
     */
    function processHands(hands, now) {
      now = now == null ? (typeof performance !== 'undefined' ? performance.now() : Date.now()) : now;
      const frame = classifyFrame(hands, o, state.pinching);
      state.pinching = !!(frame.primary && frame.primary.pinch);

      // 1) Tolerancia a pérdidas breves de detección.
      let g = frame.gesture;
      if (g === 'none') {
        state.noHandFrames++;
        if (state.noHandFrames < o.lostFrames) return; // mantener el estado actual unos cuadros
      } else state.noHandFrames = 0;

      // 2) Confirmación: el gesto debe repetirse N cuadros seguidos.
      if (g === state.candidate) state.candidateCount++;
      else { state.candidate = g; state.candidateCount = 1; }
      const confirmNeeded = g === 'none' ? 1 : o.confirmFrames;
      if (state.candidateCount >= confirmNeeded && g !== state.active) {
        state.active = g;
        state.smooth = state.prevSmooth = null; // nuevo ancla: sin saltos
        if (g !== 'expand') { state.expandStart = 0; state.expandLocked = false; setProgress(0); }
        if (ui) ui.gesture.textContent = GESTURE_LABELS[g] || '';
        if (ui) ui.root.dataset.gesture = g;
        emit('onGesture', g);
      }

      // 3) Acción según el gesto activo (solo si el cuadro actual coincide).
      const act = state.active;
      if (act === 'expand' && g === 'expand') return handleExpand(now);
      if ((act === 'move' || act === 'zoom') && g === act && frame.primary) return handleDrag(act, frame.primary.center);
    }

    function handleDrag(kind, c) {
      const a = o.smoothing;
      state.smooth = state.smooth ? { x: state.smooth.x + (c.x - state.smooth.x) * a, y: state.smooth.y + (c.y - state.smooth.y) * a } : { x: c.x, y: c.y };
      if (!state.prevSmooth) { state.prevSmooth = state.smooth; return; }
      // Imagen sin espejar: mover la mano a SU derecha reduce x → invertimos para que coincida con la vista espejo.
      let dx = -(state.smooth.x - state.prevSmooth.x);
      let dy = state.smooth.y - state.prevSmooth.y;
      if (kind === 'move') {
        if (Math.abs(dx) < o.deadzone) dx = 0;
        if (Math.abs(dy) < o.deadzone) dy = 0;
        if (!dx && !dy) return;
        state.prevSmooth = state.smooth;
        // Igual que arrastrar con el ratón en OrbitControls: derecha → theta disminuye; abajo → phi disminuye.
        applyOrbit(-dx * o.rotateSpeed, -dy * o.rotateSpeed);
      } else {
        if (Math.abs(dy) < o.deadzone) return;
        state.prevSmooth = state.smooth;
        applyZoom(Math.exp(dy * o.zoomSpeed)); // subir (dy<0) → factor<1 → acercar
      }
    }

    function handleExpand(now) {
      if (state.expandLocked) return;
      if (!state.expandStart) state.expandStart = now;
      const p = (now - state.expandStart) / o.expandHoldMs;
      setProgress(p);
      if (p >= 1 && now - state.lastExpandToggle >= o.expandCooldownMs) {
        state.expandLocked = true;      // hay que bajar las manos antes de volver a alternar
        state.lastExpandToggle = now;
        setProgress(0);
        setExpanded(!state.expanded);
        if (ui) ui.gesture.textContent = state.expanded ? '🙌 Mapa expandido · repite para reducir' : '🙌 Mapa reducido';
      }
    }

    function applyOrbit(dTheta, dPhi) {
      if (typeof o.onOrbit === 'function') return o.onOrbit(dTheta, dPhi);
      if (!o.camera) return;
      if (o.controls && o.controls.enabled === false) return;
      if (o.controls && o.controls.enableRotate === false) return;
      orbitCamera(o.camera, o.controls, dTheta, dPhi);
    }

    function applyZoom(factor) {
      if (typeof o.onZoom === 'function') return o.onZoom(factor);
      if (!o.camera) return;
      if (o.controls && (o.controls.enabled === false || o.controls.enableZoom === false)) return;
      zoomCamera(o.camera, o.controls, factor);
    }

    // ---------------- Modo expandido ----------------
    function setExpanded(value) {
      const next = !!value;
      if (next === state.expanded) return;
      state.expanded = next;
      const target = o.expandTarget || o.container;
      if (target && target.classList) target.classList.toggle('gmc-expanded', next);
      if (hasDom && document.body) document.body.classList.toggle('gmc-has-expanded', next);
      emit('onExpandChange', next);
      // Que el renderer se reajuste aunque no se haya pasado onExpandChange.
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
      }
    }

    // ---------------- Vista previa ----------------
    const CONNECTIONS = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];
    function drawPreview(hands) {
      if (!ui || !o.showPreview) return;
      const cv = ui.canvas, v = ui.video;
      const w = v.videoWidth || 320, h = v.videoHeight || 240;
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
      const ctx = cv.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, w, h);
      ctx.lineWidth = Math.max(2, w / 160);
      const color = state.active === 'zoom' ? '#f5b867' : state.active === 'expand' ? '#7cc7ff' : '#5ee0a2';
      ctx.strokeStyle = color; ctx.fillStyle = color;
      for (const lm of hands) {
        ctx.beginPath();
        for (const [a, b] of CONNECTIONS) { ctx.moveTo(lm[a].x * w, lm[a].y * h); ctx.lineTo(lm[b].x * w, lm[b].y * h); }
        ctx.stroke();
        for (const p of lm) { ctx.beginPath(); ctx.arc(p.x * w, p.y * h, ctx.lineWidth * 1.2, 0, Math.PI * 2); ctx.fill(); }
      }
    }

    // ---------------- Ciclo de vida ----------------
    /** Desmonta el módulo: apaga la cámara, libera el detector y elimina la UI. */
    function destroy() {
      if (state.destroyed) return;
      disable();
      setExpanded(false);
      state.destroyed = true;
      cleanups.splice(0).forEach(fn => fn());
      if (state.landmarker && typeof state.landmarker.close === 'function') { try { state.landmarker.close(); } catch (_) {} }
      state.landmarker = null; landmarkerPromise = null;
      if (ui && ui.root.parentNode) ui.root.parentNode.removeChild(ui.root);
      ui = null;
    }

    if (hasDom) {
      ui = buildUI();
      renderUI('');
      // Apagar la cámara al abandonar la página (incluye bfcache en móviles).
      on(window, 'pagehide', disable);
      on(window, 'beforeunload', disable);
      // Esc reduce el mapa si se expandió con gestos.
      on(document, 'keydown', e => { if (e.key === 'Escape' && state.expanded) setExpanded(false); });
    }

    return {
      enable, disable, destroy,
      toggle: () => (state.status === 'active' || state.status === 'loading' ? disable() : enable()),
      setExpanded, toggleExpanded: () => setExpanded(!state.expanded),
      isActive: () => state.status === 'active',
      isExpanded: () => state.expanded,
      getStatus: () => state.status,
      getGesture: () => state.active,
      processHands,
      /** Cambia sensibilidad/umbrales en caliente, p. ej. setOptions({ rotateSpeed: 3 }). */
      setOptions: patch => Object.assign(o, patch || {}),
      get element() { return ui ? ui.root : null; }
    };
  }

  return {
    version: VERSION,
    defaults: Object.freeze(Object.assign({}, DEFAULTS)),
    create,
    // Utilidades puras (útiles para pruebas o para otro detector)
    classifyFrame, describeHand, extendedFingers, pinchRatio, palmCenter, orbitCamera, zoomCamera
  };
});

(() => {
  const app = document.getElementById('faceApp');
  if (!app) return;
  const mode = app.dataset.mode;                       // manage | login | transaction
  const purpose = mode === 'manage' ? 'test' : mode;
  const csrf = document.querySelector('meta[name="csrf-token"]').content;
  const $ = id => document.getElementById(id);
  const video = $('faceVideo'), canvas = $('faceCanvas'), status = $('faceStatus'), banner = $('faceBanner');
  const startBtn = $('startCamera'), stopBtn = $('stopCamera'), enrollBtn = $('enrollBtn'), verifyBtn = $('verifyBtn');
  const placeholder = $('cameraPlaceholder'), consent = $('consent');
  let stream = null, busy = false;

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const V = () => window.SVBVoice;
  // Shows the text AND speaks it (when the Voice Guide is on). Returns a promise that resolves when speech ends,
  // so the head-turn capture never starts while the guide is still talking.
  const say = (text, big) => {
    status.textContent = text;
    if (big) { banner.textContent = big; banner.hidden = false; } else { banner.hidden = true; }
    return V() ? V().speak(text) : Promise.resolve();
  };
  const cue = () => { if (V()) V().beep(820, 140); };

  function setBusy(v) {
    busy = v;
    [enrollBtn, verifyBtn].forEach(b => { if (b) b.disabled = v || !stream; });
  }

  function grab() {
    const scale = Math.min(1, 480 / video.videoWidth);
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);   // not mirrored: the server expects raw frames
    return canvas.toDataURL('image/jpeg', 0.72);
  }

  async function burst(count, gap) {
    const frames = [];
    for (let i = 0; i < count; i++) { frames.push(grab()); await sleep(gap); }
    return frames;
  }

  async function post(url, body) {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: JSON.stringify(body) });
    let data = {};
    try { data = await res.json(); } catch (_) { data = { ok: false, message: 'Unexpected server response (' + res.status + ').' }; }
    return data;
  }

  async function startCamera() {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
      video.srcObject = stream;
      await video.play().catch(() => {});
      placeholder.hidden = true; startBtn.disabled = true; stopBtn.disabled = false;
      setBusy(false);
      say(mode === 'manage' ? 'Camera on. Hold the device at arm’s length, facing you, in good light. Say I consent, then say enrol, or say verify to test.' : 'Camera on. Hold the device at arm’s length, facing you, in good light. Say verify when you are ready.');
    } catch (e) {
      say('Camera unavailable or permission denied. Allow camera access in your browser, then say start camera again.');
    }
  }

  function stopCamera() {
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = null; video.srcObject = null; placeholder.hidden = false;
    startBtn.disabled = false; stopBtn.disabled = true; banner.hidden = true;
    [enrollBtn, verifyBtn].forEach(b => { if (b) b.disabled = true; });
  }

  async function enroll() {
    if (busy) return;
    if (!consent.checked) { say('Please say I consent first, or tick the consent box.'); return; }
    setBusy(true);
    let frames = [];
    await say('Look straight at the camera and hold still. A beep means I am capturing.', 'Look straight');
    cue(); await sleep(300); frames = frames.concat(await burst(4, 450));
    await say('Turn your head slightly to your left and hold.', '← Slightly left');
    cue(); await sleep(300); frames = frames.concat(await burst(2, 450));
    await say('Now slightly to your right and hold.', 'Slightly right →');
    cue(); await sleep(300); frames = frames.concat(await burst(2, 450));
    say('Saving your face template…');
    const out = await post('/face/enroll', { frames, consent: true });
    await say(out.ok ? (out.message || 'Face enrolled.') : (out.message || 'Enrolment failed.') + ' Say enrol to try again.', out.ok ? '✓ Enrolled' : null);
    if (out.ok) location.reload(); else setBusy(false);
  }

  async function verify() {
    if (busy) return;
    setBusy(true);
    say('Preparing a random liveness challenge…');
    const ch = await fetch('/face/challenge?purpose=' + purpose).then(r => r.json()).catch(() => ({ ok: false }));
    if (!ch.ok) { say('Could not start the check. Please log in again.'); setBusy(false); return; }
    let frames = [];
    await say('Look straight at the camera and hold still. A beep means I am capturing.', 'Look straight');
    cue(); await sleep(300); frames = frames.concat(await burst(3, 400));
    const side = ch.direction;                         // the user's own left/right
    await say('Now turn your head to YOUR ' + side + ' and hold.', side === 'left' ? '← Turn to YOUR left' : 'Turn to YOUR right →');
    cue(); await sleep(400); frames = frames.concat(await burst(5, 400));
    say('Checking…');
    const out = await post('/face/verify', { frames, nonce: ch.nonce, purpose });
    const retry = (!out.ok && !out.redirect) ? ' Say verify to try again.' : '';
    await say((out.message || 'Verification failed.') + retry, out.ok ? '✓ Verified' : null);
    if (out.redirect && (out.ok || out.ok === false)) { location.href = out.redirect; return; }
    setBusy(false);
  }

  startBtn.addEventListener('click', startCamera);
  stopBtn.addEventListener('click', stopCamera);
  enrollBtn?.addEventListener('click', enroll);
  verifyBtn?.addEventListener('click', verify);
  // Voice commands for this page (checked before the global ones).
  const needCam = () => { if (!stream) { say('The camera is off. Say start camera first.'); return true; } return false; };
  if (V()) V().addCommands([
    { match: c => /(start|enable|open|turn on).*(camera|cam)|camera (on|start)|கேமரா|कैमरा/.test(c), run: () => (stream ? say('The camera is already on.') : startCamera()) },
    { match: c => /(stop|close|turn off).*(camera|cam)|camera (off|stop)/.test(c), run: () => { stopCamera(); return say('Camera off.'); } },
    { match: c => /\b(i consent|consent|i agree)\b|ஒப்புக்கொள்|सहमत/.test(c) && !!consent,
      run: () => { consent.checked = true; consent.dispatchEvent(new Event('change', { bubbles: true })); return say('Consent recorded. Say enrol when you are ready.'); } },
    { match: c => /\b(enrol|enroll|re-enrol|register my face)\b/.test(c) && !!enrollBtn, run: () => (needCam() ? null : enroll()) },
    { match: c => /\b(verify|verification|check my face|ready|test)\b/.test(c) && !!verifyBtn, run: () => (needCam() ? null : verify()) }
  ]);
  window.addEventListener('beforeunload', () => { if (stream) stream.getTracks().forEach(t => t.stop()); });
})();

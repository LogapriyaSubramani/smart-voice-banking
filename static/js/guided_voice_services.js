/* Pay & Recharge: guided voice payments. "Say the service, answer a few questions, review, confirm."
   The generic form engine in voice_guide.js asks each field, reads back email / mobile / account
   numbers for confirmation, validates against each field's own rules, and never speaks the PIN
   (the next screen asks for it on the keyboard). Nothing is paid until the PIN is verified. */
(() => {
  const V = window.SVBVoice;
  const forms = [...document.querySelectorAll('main form')].filter(f => f.querySelector('[name="kind"]'));
  if (!V || !forms.length) return;
  const startButton = document.getElementById('guidedVoiceStart');
  const stopButton = document.getElementById('guidedVoiceStop');
  const formFor = kind => forms.find(f => f.querySelector('[name="kind"]').value === kind);
  const setIf = (form, name, value) => { const el = form.querySelector(`[name="${name}"]`); if (el && value && !el.value) { el.value = value; } };

  async function run(kind, hints) {
    const form = formFor(kind);
    if (!form) { await V.speak(V.t('serviceUnknown')); return; }
    form.scrollIntoView({ block: 'center' });
    if (hints) { setIf(form, 'amount', hints.amount); setIf(form, 'mobile', hints.mobile); }
    await V.fillForm(form, { skipFilled: true });
  }
  async function choose() {
    for (let i = 0; i < 2; i++) {
      let r;
      try { r = await V.ask(V.t('chooseService'), { lang: 'en-IN' }); } catch (_) { return; }
      const kind = r.alts.map(V.serviceKind).find(Boolean);
      if (kind) return run(kind, V.classify(r.text, { auth: true }));
      await V.speak(V.t('serviceUnknown'));
    }
  }

  V.hooks.guided = (kind, hints) => (kind ? run(kind, hints) : choose());
  V.hooks.pageReady = async () => {
    const q = new URLSearchParams(location.search), kind = q.get('kind');
    if (!kind || !formFor(kind) || !V.enabled()) return false;
    await run(kind, { amount: q.get('amount'), mobile: q.get('mobile') });
    return true;
  };
  V.addCommands([{ match: c => /^(start|begin) (guided|payment)/.test(c), run: () => choose() }]);
  startButton?.addEventListener('click', () => { if (!V.enabled()) V.setEnabled(true); V.silence(); choose(); });
  stopButton?.addEventListener('click', () => V.abortFlow());
})();

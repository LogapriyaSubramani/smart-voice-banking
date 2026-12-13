// Drives the real voice_guide.js form engine with a fake browser (speech + microphone + DOM),
// so the dictation / confirmation / secret-typing / submit logic is regression-tested without a browser.
const test = require('node:test');
const assert = require('node:assert/strict');

const spoken = [], answers = [];
let nextAnswer = () => answers.shift();
class FakeUtterance { constructor(t) { this.text = t; } }
global.SpeechSynthesisUtterance = FakeUtterance;
global.speechSynthesis = { getVoices: () => [], cancel() {}, speak(u) { spoken.push(u.text); setTimeout(() => u.onend && u.onend(), 0); } };
class FakeRec {
  start() { setTimeout(() => {
    const a = nextAnswer();
    if (a === undefined) { this.onerror && this.onerror({ error: 'no-speech' }); }
    else this.onresult && this.onresult({ results: [[{ transcript: a }]] });
    this.onend && this.onend();
  }, 0); }
  abort() {} stop() {}
}
global.SpeechRecognition = FakeRec;
const ls = { svbVoiceSecrets: '0' };
global.localStorage = { getItem: k => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); } };
global.window = global;
global.addEventListener = () => {};
global.document = {
  readyState: 'complete', body: { dataset: { auth: '1' } },
  getElementById: () => null, addEventListener() {}, querySelectorAll: () => [],
  querySelector: sel => (sel === '[data-voice-nolisten]' ? {} : null)   // announce() then stays quiet
};

function field(o) {
  const L = {};
  const el = {
    tagName: o.tag || 'INPUT', type: o.type || 'text', name: o.name, value: o.value || '', required: !!o.required, pattern: o.pattern || '',
    disabled: false, readOnly: false, maxLength: o.maxLength === undefined ? -1 : o.maxLength, willValidate: true, validationMessage: '', options: o.options,
    min: o.min || '', max: o.max || '',
    checkValidity() { return !(this.required && !this.value) && !(this.pattern && this.value && !new RegExp('^(?:' + this.pattern + ')$').test(this.value)); },
    closest(sel) { return sel === 'label' ? { cloneNode() { return { querySelectorAll: () => [], textContent: o.label }; } } : null; },
    addEventListener(t, f) { (L[t] = L[t] || []).push(f); }, removeEventListener(t, f) { L[t] = (L[t] || []).filter(x => x !== f); },
    dispatchEvent(ev) { (L[ev.type] || []).forEach(f => f(ev)); return true; }, focus() {},
    listening: t => (L[t] || []).length > 0
  };
  return el;
}
function form(fields, quick) {
  const f = { elements: fields, submitted: false, hasAttribute: n => !!quick && n === 'data-voice-quick',
    querySelector: sel => (/submit|button/.test(sel) ? { textContent: 'Go' } : null), closest: () => null,
    requestSubmit() { this.submitted = true; }, checkValidity() { return fields.every(x => x.checkValidity()); } };
  return f;
}
async function typeInto(el, text) {                        // the user typing a secret and pressing Enter
  while (!el.listening('keydown')) await new Promise(r => setTimeout(r, 5));
  el.value = text; el.dispatchEvent({ type: 'keydown', key: 'Enter', preventDefault() {} });
}

require('../../static/js/voice_guide.js');
const V = global.SVBVoice;
const reset = () => { spoken.length = 0; answers.length = 0; };

test('login: email by voice (read back and confirmed), password typed and never spoken', async () => {
  reset();
  const email = field({ name: 'email', type: 'email', label: 'Email address', required: true });
  const pass = field({ name: 'password', type: 'password', label: 'Password', required: true });
  const f = form([email, pass], true);
  answers.push('john two three at gmail dot com', 'yes');
  const run = V.fillForm(f, { quiet: true });
  await typeInto(pass, 'S3cretPass!');
  await run;
  assert.equal(email.value, 'john23@gmail.com');
  assert.equal(f.submitted, true);
  assert.ok(spoken.some(s => /I heard john 2 3 at gmail dot com/.test(s)));
  assert.ok(spoken.some(s => /Type your Password on the keyboard/.test(s)));
  assert.ok(!spoken.join(' ').includes('S3cretPass'));
});

test('recharge: mobile digits, operator and plan by voice, then review and confirm', async () => {
  reset();
  const mobile = field({ name: 'mobile', type: 'tel', label: 'Mobile number', required: true, pattern: '[0-9]{10}', maxLength: 10 });
  const operator = field({ name: 'operator', tag: 'SELECT', label: 'Operator (demo)', required: true,
    options: [{ value: '', text: 'Choose operator' }, ...['Jio', 'Airtel', 'Vi', 'BSNL'].map(x => ({ value: x, text: x }))] });
  const plan = field({ name: 'amount', tag: 'SELECT', label: 'Plan amount (₹)', required: true,
    options: [{ value: '', text: 'Choose demo plan' }, ...['149', '199', '299', '399'].map(x => ({ value: x, text: '₹' + x + ' · Demo plan' }))] });
  const f = form([mobile, operator, plan]);
  answers.push('one two three', 'nine eight seven six five four three two one zero', 'yes', 'airtel', 'one ninety nine'.replace('one ninety nine', '199'), 'confirm');
  await V.fillForm(f, { quiet: true });
  assert.equal(mobile.value, '9876543210');
  assert.equal(operator.value, 'Airtel');
  assert.equal(plan.value, '199');
  assert.equal(f.submitted, true);
  assert.ok(spoken.some(s => /could not understand that as Mobile number/.test(s)), 'a short number is rejected by the pattern');
  assert.ok(spoken.some(s => /Please review\..*Mobile number: 9 8 7 6 5 4 3 2 1 0.*Plan amount: 199 rupees/.test(s)));
});

test('saying cancel stops the flow and submits nothing', async () => {
  reset();
  const amount = field({ name: 'amount', type: 'number', label: 'Amount (₹)', required: true, min: '1', max: '100000' });
  const f = form([amount]);
  answers.push('cancel');
  await V.fillForm(f, { quiet: true });
  assert.equal(f.submitted, false);
  assert.ok(spoken.some(s => /Cancelled\. Nothing was submitted/.test(s)));
});

test('amounts outside the allowed range are rejected; review lets the user change a field', async () => {
  reset();
  const amount = field({ name: 'amount', type: 'number', label: 'Amount (₹)', required: true, min: '1', max: '100000' });
  const f = form([amount]);
  answers.push('five hundred thousand', 'five hundred', 'change amount', 'two thousand', 'confirm');
  await V.fillForm(f, { quiet: true });
  assert.equal(amount.value, '2000');
  assert.equal(f.submitted, true);
});

test('router: language switch and help are spoken in the chosen language', async () => {
  reset();
  await V.route('speak hindi');
  assert.equal(V.getLang(), 'hi-IN');
  assert.ok(spoken.some(s => s.includes('भाषा')));
  await V.route('help');
  assert.ok(spoken.some(s => s.includes('बैलेंस')));
  await V.setLang('en-IN');
});

test('voice PIN mode (opt-in): digits are dictated, never repeated, shown or spoken back', async () => {
  reset();
  V.setSecrets(true, true);
  const pass = field({ name: 'password', type: 'password', label: 'Password', required: true, minLength: 8, autocomplete: 'new-password' });
  const pin = field({ name: 'pin', type: 'password', label: 'Create 6-digit banking PIN', required: true, pattern: '[0-9]{6}', maxLength: 6 });
  const pin2 = field({ name: 'pin_confirm', type: 'password', label: 'Confirm PIN', required: true, pattern: '[0-9]{6}', maxLength: 6 });
  Object.assign(pass, { minLength: 8, autocomplete: 'new-password' });
  const f = form([pass, pin, pin2]);
  answers.push('blue river seven lamp', 'blue river seven lamp',          // password said twice (no confirm field)
               'four eight three', 'four eight three nine two zero',      // first try is too short
               'four eight three nine two zero');
  await V.fillForm(f, { quiet: true });
  assert.equal(pass.value, 'blueriver7lamp');
  assert.equal(pin.value, '483920');
  assert.equal(pin2.value, '483920');
  const said = spoken.join(' | ');
  for (const secret of ['483920', '4 8 3', 'four eight', 'blueriver', 'blue river seven']) assert.ok(!said.includes(secret) || /for example blue river seven lamp/.test(said) && secret === 'blue river seven', secret);
  assert.ok(!said.includes('483920') && !said.includes('4 8 3 9'));
  assert.ok(spoken.some(s => /did not get exactly 6 digits/.test(s)));
  assert.equal(f.submitted, false, 'nobody confirmed the review, so nothing is submitted');
  assert.ok(!spoken.join(' ').includes('blueriver'));
});

test('voice PIN mode: mismatching password confirmation is rejected', async () => {
  reset();
  V.setSecrets(true, true);
  const pass = field({ name: 'password', type: 'password', label: 'Password', required: true });
  Object.assign(pass, { minLength: 8, autocomplete: 'new-password' });
  const f = form([pass], true);
  answers.push('blue river seven lamp', 'green river seven lamp', 'blue river seven lamp', 'blue river seven lamp');
  await V.fillForm(f, { quiet: true });
  assert.equal(pass.value, 'blueriver7lamp');
  assert.ok(spoken.some(s => /did not match/.test(s)));
  V.setSecrets(false, true);
});

test('typed mode still never speaks or asks for secrets aloud', async () => {
  reset();
  V.setSecrets(false, true);
  const pass = field({ name: 'password', type: 'password', label: 'Password', required: true });
  const f = form([pass], true);
  const run = V.fillForm(f, { quiet: true });
  await typeInto(pass, 'Typed#Pass1');
  await run;
  assert.ok(spoken.some(s => /Type your Password on the keyboard/.test(s)));
  assert.equal(answers.length, 0);
});

test('immediate reply: the microphone stops as soon as a simple command is recognised', async () => {
  const start = FakeRec.prototype.start, stop = FakeRec.prototype.stop;
  let stopped = 0;
  FakeRec.prototype.stop = function () { stopped++; };
  FakeRec.prototype.start = function () { setTimeout(() => { this.onresult({ results: [[{ transcript: 'balance' }]] }); setTimeout(() => this.onend(), 0); }, 0); };
  try {
    const quick = await V.listen({ early: t => V.classify(t, { auth: true }).intent === 'balance' });
    assert.equal(quick.text, 'balance');
    assert.equal(stopped, 1, 'recognition was stopped early');
    await V.listen({});
    assert.equal(stopped, 1, 'without an early rule the recogniser is left to finish by itself');
  } finally { FakeRec.prototype.start = start; FakeRec.prototype.stop = stop; }
});

// Run with:  node --test tests/js
const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../../static/js/voice_guide.js');

test('parseAmount understands digits, words and spoken digits', () => {
  const cases = { '500': '500', '1,500 rupees': '1500', 'five hundred': '500', 'five zero zero': '500', '5 0 0': '500',
    'one thousand five hundred': '1500', 'two thousand': '2000', 'twenty five': '25', 'rupees 199': '199', 'one lakh': '100000',
    '5 hundred': '500', 'double five zero': '550', '१५०': '150', '௨௦௦': '200' };
  for (const [said, want] of Object.entries(cases)) assert.equal(V.parseAmount(said), want, said);
  for (const bad of ['', 'hello', 'zero', '-5', 'five apples']) assert.equal(V.parseAmount(bad), null, bad);
});

test('spokenDigits handles double/triple and loose words', () => {
  assert.equal(V.spokenDigits('nine eight seven six five four three two one zero'), '9876543210');
  assert.equal(V.spokenDigits('double nine eight triple seven'), '998777');
  assert.equal(V.spokenDigits('98765 43210'), '9876543210');
  assert.equal(V.spokenDigits('nine oh five'), '905');
});

test('parseEmail turns speech into an address', () => {
  assert.equal(V.parseEmail('john two three at gmail dot com'), 'john23@gmail.com');
  assert.equal(V.parseEmail('priya underscore k at the rate of example dot co dot in'), 'priya_k@example.co.in');
  assert.equal(V.parseEmail('j o h n at gmail dot com'), 'john@gmail.com');
  assert.equal(V.parseEmail('john at gmail'), null);
  assert.equal(V.parseEmail('just some words'), null);
  assert.equal(V.spokenEmail('john23@gmail.com'), 'john 2 3 at gmail dot com');
});

test('parseCode spells account numbers and IFSC codes', () => {
  assert.equal(V.parseCode('S B I N zero zero zero one two three'), 'SBIN000123');
  assert.equal(V.parseCode('S V B double zero zero one'), 'SVB0001');
  assert.equal(V.parseCode('S V B triple zero two'), 'SVB0002');
  assert.equal(V.parseCode('1 2 3 4'), '1234');
});

test('yes / no / skip in four languages', () => {
  for (const y of ['yes', 'Yes, correct', 'sari', 'aama', 'haan', 'ஆம்', 'हाँ', 'okay']) assert.ok(V.isYes(y), y);
  for (const n of ['no', 'not correct', 'illa', 'venam', 'nahi', 'இல்லை', 'नहीं', 'cancel']) assert.ok(V.isNo(n) && !V.isYes(n), n);
  assert.ok(V.isSkip('skip it'));
});

test('prepareSpeech reads long numbers (mobile numbers) digit by digit', () => {
  assert.equal(V.prepareSpeech('mobile 9876543210'), 'mobile 9 8 7 6 5 4 3 2 1 0');
  assert.equal(V.prepareSpeech('Pay 500000 rupees'), 'Pay 500000 rupees');
});

test('prepareSpeech reads rupees and drops symbols', () => {
  assert.equal(V.prepareSpeech('Balance ₹10,000.00 → done'), 'Balance 10,000 rupees done');
  assert.equal(V.prepareSpeech('A/c SVB00000002 · Savings'), 'account SVB00000002 , Savings');
});

const auth = { auth: true }, guest = { auth: false };
test('classify: navigation and utilities across languages', () => {
  const want = [
    ['check balance', 'balance'], ['enna iruppu', 'balance'], ['balance sollu', 'balance'], ['பேலன்ஸ் சொல்லு', 'balance'], ['बैलेंस बताओ', 'balance'],
    ['show transactions', 'transactions'], ['read my transactions', 'transactions'], ['பரிவர்த்தனை படி', 'transactions'],
    ['download statement', 'statement'], ['open face security', 'face'], ['security settings', 'security'], ['change pin', 'security'],
    ['go to dashboard', 'dashboard'], ['home', 'dashboard'], ['open payments', 'payments'], ['voice assistant', 'voicePage'],
    ['help', 'help'], ['உதவி', 'help'], ['मदद', 'help'], ['repeat', 'repeat'], ['read page', 'readPage'], ['go back', 'back'],
    ['logout', 'logout'], ['log out please', 'logout'], ['लॉगआउट', 'logout'], ['stop listening', 'stop'], ['fill form', 'fill'],
    ['speak tamil', 'language'], ['speak hindi', 'language'], ['switch to tanglish', 'language'], ['voice guide off', 'guideOff']
  ];
  for (const [said, intent] of want) assert.equal(V.classify(said, auth).intent, intent, said);
  assert.equal(V.classify('speak tamil', auth).lang, 'ta-IN');
  assert.equal(V.classify('speak hindi', auth).lang, 'hi-IN');
  assert.equal(V.classify('speak english', auth).lang, 'en-IN');
});

test('classify: services, with the IMPS-vs-transfer bug fixed', () => {
  const k = s => V.classify(s, auth);
  assert.equal(k('IMPS transfer').kind, 'imps');
  assert.equal(k('i m p s').kind, 'imps');
  assert.equal(k('send money').kind, 'transfer');
  assert.equal(k('bank transfer').kind, 'transfer');
  assert.equal(k('mobile recharge').kind, 'recharge');
  assert.equal(k('electricity bill').kind, 'electricity');
  assert.equal(k('QR payment').kind, 'qrpay');
  assert.equal(k('deposit money').kind, 'deposit');
  assert.equal(k('withdraw cash').kind, 'withdraw');
  assert.deepEqual(k('recharge 9876543210 for 199'), { intent: 'service', kind: 'recharge', amount: '199', mobile: '9876543210' });
  assert.equal(k('transfer 500').amount, '500');
  assert.equal(V.serviceKind('IMPS transfer'), 'imps');
});

test('classify: logged-out users only get login/register/help style commands', () => {
  assert.equal(V.classify('login', guest).intent, 'login');
  assert.equal(V.classify('create account', guest).intent, 'register');
  assert.equal(V.classify('check balance', guest).intent, 'unknown');
  assert.equal(V.classify('help', guest).intent, 'help');
  assert.equal(V.classify('', guest).intent, 'none');
});

test('parsePassphrase: spoken words become one stable lowercase string', () => {
  assert.equal(V.parsePassphrase('Blue River seven lamp'), 'blueriver7lamp');
  assert.equal(V.parsePassphrase('blue-river 7 LAMP!'), 'blueriver7lamp');
  assert.equal(V.parsePassphrase('one two three four five six seven eight'), '12345678');
});

test('classify: voice PIN switch', () => {
  assert.equal(V.classify('voice pin on', { auth: true }).intent, 'secretsOn');
  assert.equal(V.classify('speak my pin', { auth: false }).intent, 'secretsOn');
  assert.equal(V.classify('voice pin off', { auth: true }).intent, 'secretsOff');
  assert.equal(V.classify('type my pin', { auth: true }).intent, 'secretsOff');
});

test('Lakshmi: her name is a wake word and is stripped from the command', () => {
  assert.equal(V.classify('Lakshmi check balance', auth).intent, 'balance');
  assert.equal(V.classify('hey lakshmi, show transactions', auth).intent, 'transactions');
  assert.equal(V.classify('lakshmi', auth).intent, 'wake');
  assert.equal(V.classify('Hello Lakshmi', guest).intent, 'wake');
  assert.equal(V.classify('லட்சுமி இருப்பு', auth).intent, 'balance');
  assert.equal(V.classify('लक्ष्मी मदद', auth).intent, 'help');
  assert.deepEqual(V.stripWake('lakshmi recharge'), { cmd: 'recharge', woke: true });
  assert.deepEqual(V.stripWake('recharge'), { cmd: 'recharge', woke: false });
});

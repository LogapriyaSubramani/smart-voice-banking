/* Smart Voice Banking - global Voice Guide.
   One script, loaded on every page, that makes the whole app usable by voice from the first
   page to the last: it announces each page, listens for commands (English, Tamil, Tanglish,
   Hindi), fills forms by dictation, reads transactions and balance aloud, and speaks every
   message. SECRETS ARE NEVER SPOKEN: the PIN and passwords are typed on the keyboard, with a
   click sound per digit. The pure helpers at the top are unit-tested with Node. */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ pure helpers */
  const ASCII_DIGIT_MAPS = [[0x0966, 0x096F], [0x0BE6, 0x0BEF]];        // Devanagari, Tamil digits
  function toAsciiDigits(s) {
    return String(s || '').replace(/[\u0966-\u096F\u0BE6-\u0BEF]/g, ch => {
      const c = ch.charCodeAt(0);
      for (const [lo, hi] of ASCII_DIGIT_MAPS) if (c >= lo && c <= hi) return String(c - lo);
      return ch;
    });
  }
  function normalise(raw) {
    return toAsciiDigits(String(raw || '')).toLowerCase().normalize('NFKC')
      .replace(/[’']/g, '').replace(/[.,!?।;:"()]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function hasAny(cmd, list) {
    return list.some(kw => /^[a-z0-9 ]+$/.test(kw) ? new RegExp('(^| )' + kw + '( |$)').test(cmd) : cmd.includes(kw));
  }

  const LOOSE_DIGITS = { zero: '0', oh: '0', o: '0', one: '1', won: '1', two: '2', to: '2', too: '2', three: '3', tree: '3',
    four: '4', for: '4', five: '5', six: '6', seven: '7', eight: '8', ate: '8', nine: '9' };
  const STRICT_DIGITS = { zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9' };

  // "nine eight double seven ..." or "9876543210" -> "98877..."
  function spokenDigits(text) {
    const s = toAsciiDigits(String(text || '').toLowerCase()).replace(/[^a-z0-9\s]/g, ' ');
    let out = '', rep = 1;
    for (const t of s.split(/\s+/).filter(Boolean)) {
      if (t === 'double') { rep = 2; continue; }
      if (t === 'triple') { rep = 3; continue; }
      let d = null;
      if (/^\d+$/.test(t)) d = t; else if (LOOSE_DIGITS[t] !== undefined) d = LOOSE_DIGITS[t];
      if (d !== null) out += d.length === 1 ? d.repeat(rep) : d;
      rep = 1;
    }
    return out;
  }

  const UNITS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11,
    twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
  const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
  function cleanNumber(str) {
    const n = Number(str);
    if (!isFinite(n) || n <= 0) return null;
    return String(n);
  }
  // "500", "five hundred", "five zero zero", "one thousand five hundred", "1,500 rupees" -> "500" ...
  function parseAmount(text) {
    if (/-\s*\d/.test(String(text || ''))) return null;                 // never accept negative amounts
    let s = toAsciiDigits(String(text || '').toLowerCase()).replace(/(\d),(\d)/g, '$1$2').replace(/₹/g, ' ')
      .replace(/\b(rupees?|rs|only|please|amount|inr)\b/g, ' ').replace(/[^a-z0-9.\s]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!s) return null;
    if (/^\d+(\.\d{1,2})?$/.test(s)) return cleanNumber(s);
    const tokens = s.split(' ');
    if (tokens.length > 1 && tokens.every(t => /^\d$/.test(t) || LOOSE_DIGITS[t] !== undefined || t === 'double' || t === 'triple')) {
      return cleanNumber(spokenDigits(s));
    }
    let total = 0, cur = 0, seen = false;
    for (const t of tokens) {
      if (t === 'and') continue;
      if (/^\d+$/.test(t)) { cur += Number(t); seen = true; }
      else if (UNITS[t] !== undefined) { cur += UNITS[t]; seen = true; }
      else if (TENS[t] !== undefined) { cur += TENS[t]; seen = true; }
      else if (t === 'hundred') { cur = (cur || 1) * 100; seen = true; }
      else if (t === 'thousand') { total += (cur || 1) * 1000; cur = 0; seen = true; }
      else if (t === 'lakh' || t === 'lakhs' || t === 'lac') { total += (cur || 1) * 100000; cur = 0; seen = true; }
      else return null;
    }
    return seen ? cleanNumber(total + cur) : null;
  }

  // "john two three at gmail dot com" -> "john23@gmail.com"
  function parseEmail(text) {
    let s = toAsciiDigits(String(text || '').toLowerCase())
      .replace(/\bat the rate( of)?\b/g, '@').replace(/\bat sign\b/g, '@').replace(/\bat\b/g, '@')
      .replace(/\b(dot|period|full stop|point)\b/g, '.').replace(/\b(underscore|under score)\b/g, '_')
      .replace(/\b(dash|hyphen|minus)\b/g, '-');
    for (const [w, d] of Object.entries(STRICT_DIGITS)) s = s.replace(new RegExp('\\b' + w + '\\b', 'g'), d);
    s = s.replace(/\s+/g, '').replace(/\.+$/, '');
    return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s) ? s : null;
  }
  function spokenEmail(e) {
    return String(e).replace('@', ' at ').replace(/\./g, ' dot ').replace(/_/g, ' underscore ').replace(/-/g, ' dash ')
      .replace(/\d/g, d => ' ' + d + ' ').replace(/\s+/g, ' ').trim();
  }
  // Letters and digits one by one: "S V B zero zero zero two" -> "SVB0002"
  function parseCode(text) {
    let rep = 1, out = '';
    for (const t of toAsciiDigits(String(text || '').toLowerCase()).split(/[\s,.\-]+/).filter(Boolean)) {
      if (t === 'double') { rep = 2; continue; }
      if (t === 'triple') { rep = 3; continue; }
      let piece;
      if (STRICT_DIGITS[t] !== undefined) piece = STRICT_DIGITS[t]; else piece = t.replace(/[^a-z0-9]/g, '');
      out += piece.length === 1 ? piece.repeat(rep) : piece;
      rep = 1;
    }
    return out.toUpperCase();
  }

  const YES = ['yes', 'yeah', 'yep', 'yup', 'correct', 'right', 'confirm', 'confirmed', 'ok', 'okay', 'sure', 'proceed', 'continue',
    'sari', 'aama', 'aam', 'haan', 'ha', 'theek', 'sahi', 'ஆம்', 'சரி', 'ஆமா', 'हाँ', 'हां', 'सही', 'ठीक', 'जी'];
  const NO = ['no', 'not', 'nope', 'wrong', 'incorrect', 'cancel', 'stop', 'illa', 'illai', 'venam', 'nahi', 'nahin',
    'இல்லை', 'இல்ல', 'வேண்டாம்', 'नहीं', 'नही', 'गलत', 'रद्द'];
  const words = s => normalise(s).split(' ').filter(Boolean);
  const isNo = s => words(s).some(w => NO.includes(w));
  const isYes = s => !isNo(s) && words(s).some(w => YES.includes(w));
  const isSkip = s => words(s).some(w => ['skip', 'next', 'blank', 'none', 'vidu', 'chodo', 'விடு', 'छोड़ो'].includes(w));

  // "Blue River seven lamp" -> "blueriver7lamp": spoken passwords are normalised the same way at sign-up and login.
  function parsePassphrase(text) {
    let s = toAsciiDigits(String(text || '').toLowerCase());
    for (const [w, d] of Object.entries(STRICT_DIGITS)) s = s.replace(new RegExp('\\b' + w + '\\b', 'g'), d);
    return s.replace(/[^a-z0-9]/g, '');
  }

  function prepareSpeech(text) {
    return String(text || '').replace(/₹\s*([\d,]+(?:\.\d+)?)/g, (m, n) => n.replace(/\.00$/, '') + ' rupees')
      .replace(/\b\d{8,}\b/g, m => m.split('').join(' ')).replace(/\bA\/c\b/g, 'account').replace(/[•→✓✦]/g, ' ').replace(/[—·]/g, ', ').replace(/…/g, '.').replace(/\s+/g, ' ').trim();
  }

  /* ---------------------------------------------------------------- command classifier */
  const K = {
    stop: ['stop listening', 'stop', 'pause', 'be quiet', 'quiet', 'silence', 'niruthu', 'nirutthu', 'podhum', 'pothum', 'நிறுத்து', 'நிறுத்துங்க', 'போதும்', 'बंद करो', 'रुको', 'बस'],
    guideOff: ['voice guide off', 'turn off voice guide', 'disable voice guide', 'guide off'],
    guideOn: ['voice guide on', 'turn on voice guide', 'enable voice guide', 'guide on'],
    help: ['help', 'what can i say', 'commands', 'udhavi', 'enna solla', 'உதவி', 'मदद', 'सहायता', 'madad'],
    repeat: ['repeat', 'say again', 'again', 'marubadiyum', 'thirumba sollu', 'meendum sollu', 'மீண்டும்', 'திரும்ப சொல்', 'दोबारा', 'फिर से बोलो'],
    readPage: ['read page', 'read this page', 'read the page', 'where am i', 'what is on this page', 'page padi', 'padi kaattu', 'பக்கத்தை படி', 'பக்கம் படி', 'पेज पढ़ो', 'पृष्ठ पढ़ो'],
    back: ['go back', 'back', 'previous page', 'pinnadi po', 'back po', 'பின்னால்', 'திரும்பிப் போ', 'पीछे', 'वापस जाओ'],
    logout: ['logout', 'log out', 'sign out', 'signout', 'logout pannu', 'veliya po', 'வெளியேறு', 'லாகவுட்', 'लॉगआउट', 'लॉग आउट', 'बाहर निकलो'],
    login: ['login', 'log in', 'sign in', 'signin', 'login pannu', 'உள்நுழை', 'லாகின்', 'लॉगिन', 'लॉग इन'],
    register: ['create account', 'register', 'sign up', 'signup', 'new account', 'open account', 'account create', 'pudhu account', 'register pannu', 'கணக்கு உருவாக்கு', 'புதிய கணக்கு', 'பதிவு', 'खाता बनाओ', 'रजिस्टर', 'नया खाता'],
    balance: ['balance', 'account balance', 'how much money', 'iruppu', 'irupu', 'kanakku evlo', 'paisa kitna', 'बैलेंस', 'खाता शेष', 'இருப்பு', 'பேலன்ஸ்'],
    transactions: ['transaction', 'transactions', 'history', 'parivarthanai', 'passbook', 'लेन-देन', 'लेनदेन', 'பரிவர்த்தனை', 'வரலாறு'],
    statement: ['statement', 'download', 'அறிக்கை', 'பதிவிறக்க', 'स्टेटमेंट', 'डाउनलोड'],
    face: ['face', 'mugam', 'முகம்', 'चेहरा'],
    security: ['security', 'change pin', 'reset pin', 'change password', 'settings', 'பாதுகாப்பு', 'सुरक्षा'],
    voice: ['voice assistant', 'lakshmi'],
    admin: ['admin'],
    dashboard: ['dashboard', 'home', 'main page', 'mugappu', 'முகப்பு', 'முதன்மை பக்கம்', 'होम', 'डैशबोर्ड'],
    payments: ['payment', 'payments'],
    fill: ['fill form', 'fill the form', 'fill this form', 'form fill pannu', 'form', 'படிவம்', 'फॉर्म']
  };
  const SERVICE_KEYS = [
    ['imps', ['imps', 'i m p s']],
    ['recharge', ['recharge', 'top up', 'ரீசார்ஜ்', 'रिचार्ज']],
    ['electricity', ['electricity', 'electric', 'current bill', 'eb bill', 'light bill', 'bill', 'min kattanam', 'மின்சார', 'बिजली', 'बिल']],
    ['qrpay', ['qr', 'merchant', 'scan and pay']],
    ['transfer', ['transfer', 'send money', 'send rupees', 'panam anuppu', 'paisa anuppu', 'பணம் அனுப்பு', 'पैसे भेज', 'पैसे ट्रांसफर']],
    ['deposit', ['deposit', 'add money', 'வைப்பு', 'जमा']],
    ['withdraw', ['withdraw', 'withdrawal', 'take money', 'panam edu', 'பணம் எடு', 'निकालना', 'nikalna']]
  ];
  function serviceKind(raw) {
    const cmd = normalise(raw);
    for (const [kind, list] of SERVICE_KEYS) if (hasAny(cmd, list)) return kind;
    return null;
  }
  const LANG_NAMES = [['en-IN', ['english', 'angilam', 'இங்கிலீஷ்', 'अंग्रेज़ी', 'अंग्रेजी']], ['ta-IN', ['tamil', 'thamizh', 'தமிழ்', 'तमिल']],
    ['en-IN-tanglish', ['tanglish', 'thanglish']], ['hi-IN', ['hindi', 'ஹிந்தி', 'हिन्दी', 'हिंदी']]];

  // "Lakshmi, check balance" / "hey Lakshmi" -> the command without the name; the name alone means "I am listening".
  const WAKE = ['lakshmi', 'laxmi', 'லட்சுமி', 'லக்ஷ்மி', 'लक्ष्मी'], WAKE_PRE = ['', 'hey ', 'hi ', 'hello ', 'ok ', 'okay ', 'ஹே ', 'हे '];
  function stripWake(cmd) {
    for (const pre of WAKE_PRE) for (const w of WAKE) {
      const head = pre + w;
      if (cmd === head || cmd.startsWith(head + ' ')) return { cmd: cmd.slice(head.length).trim(), woke: true };
    }
    return { cmd, woke: false };
  }
  function classify(raw, ctx) {
    ctx = ctx || { auth: true };
    const sw = stripWake(normalise(raw));
    const cmd = sw.cmd;
    if (!cmd) return { intent: sw.woke ? 'wake' : 'none' };
    if (hasAny(cmd, K.guideOff)) return { intent: 'guideOff' };
    if (hasAny(cmd, K.guideOn)) return { intent: 'guideOn' };
    if (hasAny(cmd, ['voice pin off', 'type my pin', 'keyboard pin', 'disable voice pin', 'stop speaking pin'])) return { intent: 'secretsOff' };
    if (hasAny(cmd, ['voice pin on', 'voice pin', 'speak my pin', 'say my pin', 'enable voice pin', 'voice password'])) return { intent: 'secretsOn' };
    if (hasAny(cmd, ['speak', 'language', 'switch', 'pesu', 'pesungal', 'மொழி', 'भाषा', 'बोलो'])) {
      for (const [code, names] of LANG_NAMES) if (hasAny(cmd, names)) return { intent: 'language', lang: code };
    }
    if (hasAny(cmd, K.help)) return { intent: 'help' };
    if (hasAny(cmd, K.readPage)) return { intent: 'readPage' };
    if (hasAny(cmd, K.repeat)) return { intent: 'repeat' };
    if (hasAny(cmd, K.stop) && cmd.split(' ').length <= 4) return { intent: 'stop' };
    if (hasAny(cmd, K.back) && cmd.split(' ').length <= 4) return { intent: 'back' };
    if (hasAny(cmd, K.logout)) return { intent: 'logout' };
    if (hasAny(cmd, K.register)) return { intent: 'register' };
    if (hasAny(cmd, K.login)) return { intent: 'login' };
    if (!ctx.auth) return hasAny(cmd, K.fill) ? { intent: 'fill' } : { intent: 'unknown' };
    if (hasAny(cmd, K.balance)) return { intent: 'balance' };
    if (hasAny(cmd, K.transactions) && !serviceKind(cmd)) return { intent: 'transactions' };
    const kind = serviceKind(cmd);
    if (kind) {
      const flat = cmd.replace(/\s(?=\d)/g, ' ');
      const mobile = (flat.match(/\b[6-9]\d{9}\b/) || [])[0] || '';
      const rest = flat.replace(/\b\d{10}\b/g, ' ');
      const amount = (rest.match(/\b(\d{1,6}(?:\.\d{1,2})?)\b/) || [])[1] || '';
      return { intent: 'service', kind, amount, mobile };
    }
    if (hasAny(cmd, K.statement)) return { intent: 'statement' };
    if (hasAny(cmd, K.face)) return { intent: 'face' };
    if (hasAny(cmd, K.voice)) return { intent: 'voicePage' };
    if (hasAny(cmd, K.security)) return { intent: 'security' };
    if (hasAny(cmd, K.admin)) return { intent: 'admin' };
    if (hasAny(cmd, K.dashboard)) return { intent: 'dashboard' };
    if (hasAny(cmd, K.payments)) return { intent: 'payments' };
    if (hasAny(cmd, K.fill)) return { intent: 'fill' };
    return { intent: 'unknown' };
  }

  const pure = { toAsciiDigits, normalise, spokenDigits, parseAmount, parseEmail, spokenEmail, parseCode, parsePassphrase, isYes, isNo, isSkip,
    prepareSpeech, classify, serviceKind, stripWake };
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    if (typeof module !== 'undefined') module.exports = pure;
    return;
  }

  /* --------------------------------------------------------------- spoken text, 4 languages */
  const M = {
    en: {
      intro: 'Hello, I am Lakshmi, your voice guide. Say help to hear what you can say. Press Alt and V any time to talk.',
      tapToStart: 'Press any key or tap the screen to start voice guidance.',
      noSpeech: 'I did not hear anything. Press Alt and V when you want to talk.',
      unknown: 'Sorry, I did not understand. Say help to hear what you can say.',
      opening: 'Opening {0}.', pageIs: 'You are on the {0}.',
      helpAuth: 'You can say: login, or create account. Say read page to hear this page again.',
      helpMain: 'You can say: check balance, read transactions, send money, mobile recharge, electricity bill, QR payment, deposit, withdraw, download statement, face security, security settings, go back, repeat, read page, or logout. To change language say speak Tamil, Hindi, Tanglish or English.',
      loggedOut: 'Logging you out. Goodbye.', needLogin: 'Please log in first. Say login.',
      pinAsk: 'Type your six digit PIN on the keyboard. I will not say it aloud.',
      balanceIs: 'Your balance is {0}.', balanceFail: 'Balance not shown. The PIN was not verified.',
      noTx: 'You have no transactions yet.', txIntro: 'Your last {0} transactions.', txNone: 'There are no transactions on this page. Say show transactions.',
      fillIntro: 'I will fill this form with you. Say cancel any time.', askField: 'Please say your {0}.', askOptional: 'Say your {0}, or say skip.',
      askSelect: 'Choose {0}: {1}.', askConsent: '{0} Say yes or no.',
      typeSecret: 'Type your {0} on the keyboard, then press Enter. I will not say it aloud.',
      heard: 'I heard {0}. Is that correct? Say yes or no.', yesNo: 'Please say yes or no.',
      notUnderstood: 'Sorry, I could not understand that as {0}.', giveUp: 'Let us type this one instead. Type it, then press Enter.',
      reviewIntro: 'Please review.', reviewAsk: 'Say confirm to continue, change followed by a field name, or cancel.',
      cancelled: 'Cancelled. Nothing was submitted.', submitting: 'Submitting.', invalid: 'Something is missing or invalid: {0}.',
      whichForm: 'Which form? {0}.', micDenied: 'The microphone is blocked. Allow microphone access in your browser, then press Alt and V.',
      noRecog: 'Voice recognition is not supported in this browser. Please use Chrome or Edge. You can still use the keyboard.',
      stopped: 'Listening paused. Press Alt and V when you want to talk.', guideOff: 'Lakshmi is off.', guideOnNow: 'Lakshmi is on.',
      langSet: 'Language changed to {0}.', langNoVoice: 'No {0} voice is installed on this device, so I will speak Tanglish instead.',
      noPage: 'There is nothing to read on this page.', backNone: 'There is no previous page.', flash: 'Message: {0}',
      chooseService: 'Which service do you want? Say bank transfer, IMPS, mobile recharge, electricity bill, QR payment, deposit, or withdrawal.',
      serviceUnknown: 'Sorry, I could not identify the service. Say it again.', pinTyping: 'Checking your PIN.',
      secretsAsk: 'Do you want to say your PIN and password aloud instead of typing them? Anyone near you could hear them, so use headphones in a private place. Say yes or no.',
      secretsOn: 'Voice PIN is on. I will ask you to say your PIN and password. I will never repeat them.', secretsOff: 'Voice PIN is off. You will type your PIN and password on the keyboard.',
      sayPin: 'Say your {0}, one digit at a time. I will not repeat it.', pinRetry: 'I did not get exactly {0} digits. Say it again.', secretOk: 'Got it.',
      sayPassword: 'Say your {0} as a few easy words and numbers, for example blue river seven lamp. Use the same words every time. I will not repeat it.',
      sayPasswordAgain: 'Say it once more to confirm.', passwordMismatch: 'Those did not match. Let us try again.', passwordShort: 'That is too short. Use at least {0} characters, for example four easy words.',
      cancelPin: 'Cancelled.', wake: 'Yes, I am listening.',
      page: { home: 'home page', login: 'login page', register: 'create account page', dashboard: 'dashboard', transactions: 'transactions page', payments: 'deposit and withdraw page', services: 'pay and recharge page', voice: 'voice assistant', security: 'security settings', 'face-manage': 'face security page', 'face-login': 'face check for login', 'face-transaction': 'face check for payment', authorize: 'payment approval page', statement: 'statement page', pinsetup: 'set your PIN page', admin: 'admin dashboard', error: 'error page' },
      hint: { home: 'Say login to sign in, or create account to register.', login: 'I will ask your email by voice. You will type your password on the keyboard.', register: 'I will ask your name, email and mobile number by voice. You will type your password and PIN on the keyboard.', dashboard: 'Say check balance, read transactions, send money, or help.', transactions: 'Say read transactions to hear your history, or say dashboard.', payments: 'Say deposit or withdraw, and I will ask the amount.', services: 'Say the service you want: bank transfer, IMPS, mobile recharge, electricity bill, QR payment, deposit or withdraw.', voice: 'Press the microphone button or Alt and V, then say a command. Say help for the list.', security: 'Say fill form to change your PIN or password. I will guide you.', 'face-manage': 'Say start camera. Then say I consent, and enrol my face.', 'face-login': 'Face check needed. Say start camera, then verify.', 'face-transaction': 'Face check needed for this payment. Say start camera, then verify.', authorize: '', statement: '', pinsetup: '', admin: 'This is the admin dashboard.', error: 'Say dashboard or home to go back.' }
    },
    tg: {
      intro: 'Vanakkam, naan Lakshmi, ungal voice guide. Enna solla mudiyum nu theriya help nu sollunga. Pesa Alt and V press pannunga.',
      tapToStart: 'Voice guidance aarambikka ethavadhu oru key press pannunga illa screen-ah tap pannunga.',
      noSpeech: 'Onnum kekkala. Pesanum na Alt and V press pannunga.', unknown: 'Sorry, puriyala. Enna solla mudiyum nu theriya help nu sollunga.',
      opening: '{0} open panren.', pageIs: 'Neenga {0}-la irukeenga.',
      helpAuth: 'Login illa create account nu sollalaam. Page-ah thirumba kekka read page nu sollunga.',
      helpMain: 'Check balance, read transactions, send money, mobile recharge, electricity bill, QR payment, deposit, withdraw, download statement, face security, security settings, go back, repeat, read page, illa logout nu sollalaam. Language maatha speak Tamil, Hindi, Tanglish illa English nu sollunga.',
      loggedOut: 'Logout panren. Nandri.', needLogin: 'Mudhalla login pannunga. Login nu sollunga.',
      pinAsk: 'Unga aaru ilakka PIN-ah keyboard-la type pannunga. Naan sollave maatten.',
      balanceIs: 'Unga balance {0}.', balanceFail: 'Balance kaattala. PIN verify aagala.',
      noTx: 'Innum transactions illa.', txIntro: 'Unga kadaisi {0} transactions.', txNone: 'Indha page-la transactions illa. Show transactions nu sollunga.',
      fillIntro: 'Indha form-ah ungaloda serndhu fill panren. Cancel nu sonna niruthidalaam.', askField: 'Unga {0} sollunga.', askOptional: 'Unga {0} sollunga, illa skip nu sollunga.',
      askSelect: '{0} therndhedunga: {1}.', askConsent: '{0} Yes illa no nu sollunga.',
      typeSecret: 'Unga {0}-ah keyboard-la type pannitu Enter press pannunga. Naan sollave maatten.',
      heard: 'Naan kettadhu {0}. Sariya? Yes illa no nu sollunga.', yesNo: 'Yes illa no nu sollunga.',
      notUnderstood: 'Sorry, adha {0}-aa purinjukka mudiyala.', giveUp: 'Idhai type pannidalaam. Type pannitu Enter press pannunga.',
      reviewIntro: 'Review pannunga.', reviewAsk: 'Continue panna confirm, maatha change and field peru, illa cancel nu sollunga.',
      cancelled: 'Cancel aachu. Edhuvum submit aagala.', submitting: 'Submit panren.', invalid: 'Edho illa illa thappa irukku: {0}.',
      whichForm: 'Edhu form? {0}.', micDenied: 'Microphone block aagi irukku. Browser-la allow pannitu Alt and V press pannunga.',
      noRecog: 'Indha browser-la voice recognition illa. Chrome illa Edge use pannunga. Keyboard-um use pannalaam.',
      stopped: 'Kekradhu niruthiten. Pesanum na Alt and V press pannunga.', guideOff: 'Voice guide off.', guideOnNow: 'Voice guide on.',
      langSet: 'Language {0}-ku maaritchu.', langNoVoice: 'Indha device-la {0} voice illa, adhunaala Tanglish-la pesuren.',
      noPage: 'Indha page-la padikka onnum illa.', backNone: 'Pinnadi page illa.', flash: 'Message: {0}',
      chooseService: 'Edhu service venum? Bank transfer, IMPS, mobile recharge, electricity bill, QR payment, deposit, illa withdraw nu sollunga.',
      serviceUnknown: 'Sorry, service puriyala. Marubadiyum sollunga.', pinTyping: 'PIN check panren.',
      secretsAsk: 'PIN, password-ah type pannama sollalaama? Pakkathula irukkavanga kekka vaaippu irukku, so headphones use pannunga. Yes illa no nu sollunga.',
      secretsOn: 'Voice PIN on. PIN, password-ah sollunga nu kekkuren. Naan thirumba sollave maatten.', secretsOff: 'Voice PIN off. PIN, password-ah keyboard-la type pannunga.',
      sayPin: 'Unga {0}-ah oru oru ilakkama sollunga. Naan thirumba sollave maatten.', pinRetry: 'Sariya {0} ilakkam kekkala. Marubadiyum sollunga.', secretOk: 'Sari, kedaichiduchu.',
      sayPassword: 'Unga {0}-ah konjam easy words and numbers-aa sollunga, example blue river seven lamp. Ovvoru thadavaiyum athe words sollunga. Naan thirumba sollave maatten.',
      sayPasswordAgain: 'Confirm panna oru thadava sollunga.', passwordMismatch: 'Rendum match aagala. Marubadiyum try pannalaam.', passwordShort: 'Romba short. Kuraindhadhu {0} characters venum, nalu easy words sollunga.',
      cancelPin: 'Cancel aachu.', wake: 'Sollunga, naan kekkuren.',
      page: { home: 'home page', login: 'login page', register: 'create account page', dashboard: 'dashboard', transactions: 'transactions page', payments: 'deposit and withdraw page', services: 'pay and recharge page', voice: 'voice assistant', security: 'security settings', 'face-manage': 'face security page', 'face-login': 'login face check', 'face-transaction': 'payment face check', authorize: 'payment approval page', statement: 'statement page', pinsetup: 'PIN setup page', admin: 'admin dashboard', error: 'error page' },
      hint: { home: 'Login nu sonna sign in, create account nu sonna register aagalaam.', login: 'Unga email-ah naan voice-la kekkuren. Password-ah keyboard-la type pannanum.', register: 'Peru, email, mobile number voice-la kekkuren. Password and PIN keyboard-la type pannanum.', dashboard: 'Check balance, read transactions, send money, illa help nu sollunga.', transactions: 'History kekka read transactions nu sollunga, illa dashboard nu sollunga.', payments: 'Deposit illa withdraw nu sollunga, amount naan kekkuren.', services: 'Edhu service venumnu sollunga: bank transfer, IMPS, mobile recharge, electricity bill, QR payment, deposit, withdraw.', voice: 'Microphone button illa Alt and V press pannitu command sollunga. List kekka help nu sollunga.', security: 'PIN illa password maatha fill form nu sollunga. Naan guide panren.', 'face-manage': 'Start camera nu sollunga. Appuram I consent, enrol my face nu sollunga.', 'face-login': 'Face check venum. Start camera, appuram verify nu sollunga.', 'face-transaction': 'Indha payment-ku face check venum. Start camera, appuram verify nu sollunga.', authorize: '', statement: '', pinsetup: '', admin: 'Idhu admin dashboard.', error: 'Dashboard illa home nu sonna pinnadi pogalaam.' }
    },
    ta: {
      intro: 'வணக்கம், நான் லட்சுமி, உங்கள் குரல் வழிகாட்டி. என்ன சொல்லலாம் என்று அறிய உதவி என்று சொல்லுங்கள். பேச Alt மற்றும் V அழுத்துங்கள்.',
      tapToStart: 'குரல் வழிகாட்டுதலைத் தொடங்க ஏதாவது ஒரு விசையை அழுத்துங்கள் அல்லது திரையைத் தொடுங்கள்.',
      noSpeech: 'எதுவும் கேட்கவில்லை. பேச Alt மற்றும் V அழுத்துங்கள்.', unknown: 'மன்னிக்கவும், புரியவில்லை. உதவி என்று சொல்லுங்கள்.',
      opening: '{0} திறக்கிறேன்.', pageIs: 'நீங்கள் {0} பக்கத்தில் இருக்கிறீர்கள்.',
      helpAuth: 'உள்நுழை அல்லது கணக்கு உருவாக்கு என்று சொல்லலாம். பக்கத்தை படி என்று சொன்னால் மீண்டும் கேட்கலாம்.',
      helpMain: 'இருப்பு பார்க்க, பரிவர்த்தனைகள் படி, பணம் அனுப்பு, மொபைல் ரீசார்ஜ், மின்சார கட்டணம், QR பணம், வைப்பு, பணம் எடு, அறிக்கை பதிவிறக்க, முகம் பாதுகாப்பு, பாதுகாப்பு அமைப்புகள், பின்னால், மீண்டும், அல்லது வெளியேறு என்று சொல்லலாம்.',
      loggedOut: 'வெளியேறுகிறேன். நன்றி.', needLogin: 'முதலில் உள்நுழையுங்கள். உள்நுழை என்று சொல்லுங்கள்.',
      pinAsk: 'உங்கள் ஆறு இலக்க PIN-ஐ விசைப்பலகையில் தட்டச்சு செய்யுங்கள். நான் சத்தமாகச் சொல்ல மாட்டேன்.',
      balanceIs: 'உங்கள் இருப்பு {0}.', balanceFail: 'இருப்பு காட்டப்படவில்லை. PIN சரிபார்க்கப்படவில்லை.',
      noTx: 'இன்னும் பரிவர்த்தனைகள் இல்லை.', txIntro: 'உங்கள் கடைசி {0} பரிவர்த்தனைகள்.', txNone: 'இந்தப் பக்கத்தில் பரிவர்த்தனைகள் இல்லை. பரிவர்த்தனை என்று சொல்லுங்கள்.',
      fillIntro: 'இந்தப் படிவத்தை உங்களுடன் நிரப்புகிறேன். எப்போது வேண்டுமானாலும் நிறுத்து என்று சொல்லலாம்.', askField: 'உங்கள் {0} சொல்லுங்கள்.', askOptional: 'உங்கள் {0} சொல்லுங்கள், அல்லது விடு என்று சொல்லுங்கள்.',
      askSelect: '{0} தேர்ந்தெடுங்கள்: {1}.', askConsent: '{0} ஆம் அல்லது இல்லை என்று சொல்லுங்கள்.',
      typeSecret: 'உங்கள் {0}-ஐ விசைப்பலகையில் தட்டச்சு செய்து Enter அழுத்துங்கள். நான் சத்தமாகச் சொல்ல மாட்டேன்.',
      heard: 'நான் கேட்டது {0}. சரியா? ஆம் அல்லது இல்லை என்று சொல்லுங்கள்.', yesNo: 'ஆம் அல்லது இல்லை என்று சொல்லுங்கள்.',
      notUnderstood: 'மன்னிக்கவும், {0} என்று புரியவில்லை.', giveUp: 'இதை தட்டச்சு செய்யுங்கள். பிறகு Enter அழுத்துங்கள்.',
      reviewIntro: 'சரிபார்க்கவும்.', reviewAsk: 'தொடர சரி, மாற்ற மாற்று என்று புலத்தின் பெயர், அல்லது நிறுத்து என்று சொல்லுங்கள்.',
      cancelled: 'ரத்து செய்யப்பட்டது. எதுவும் சமர்ப்பிக்கப்படவில்லை.', submitting: 'சமர்ப்பிக்கிறேன்.', invalid: 'ஏதோ விடுபட்டுள்ளது அல்லது தவறு: {0}.',
      whichForm: 'எந்தப் படிவம்? {0}.', micDenied: 'மைக்ரோஃபோன் தடுக்கப்பட்டுள்ளது. உலாவியில் அனுமதித்து Alt மற்றும் V அழுத்துங்கள்.',
      noRecog: 'இந்த உலாவியில் குரல் அறிதல் இல்லை. Chrome அல்லது Edge பயன்படுத்துங்கள்.',
      stopped: 'கேட்பதை நிறுத்தினேன். பேச Alt மற்றும் V அழுத்துங்கள்.', guideOff: 'வாய்ஸ் கைடு அணைக்கப்பட்டது.', guideOnNow: 'வாய்ஸ் கைடு இயக்கப்பட்டது.',
      langSet: 'மொழி {0} ஆக மாற்றப்பட்டது.', langNoVoice: 'இந்தச் சாதனத்தில் {0} குரல் இல்லை, அதனால் Tanglish-ல் பேசுகிறேன்.',
      noPage: 'இந்தப் பக்கத்தில் படிக்க எதுவும் இல்லை.', backNone: 'முந்தைய பக்கம் இல்லை.', flash: 'செய்தி: {0}',
      chooseService: 'எந்த சேவை வேண்டும்? வங்கி பரிமாற்றம், IMPS, மொபைல் ரீசார்ஜ், மின்சார கட்டணம், QR கட்டணம், வைப்பு அல்லது பணம் எடு என்று சொல்லுங்கள்.',
      serviceUnknown: 'மன்னிக்கவும், சேவை புரியவில்லை. மீண்டும் சொல்லுங்கள்.', pinTyping: 'PIN சரிபார்க்கிறேன்.',
      secretsAsk: 'PIN மற்றும் கடவுச்சொல்லை தட்டச்சு செய்யாமல் சத்தமாகச் சொல்ல விரும்புகிறீர்களா? அருகில் இருப்பவர்களுக்குக் கேட்கலாம், ஹெட்போன் பயன்படுத்துங்கள். ஆம் அல்லது இல்லை என்று சொல்லுங்கள்.',
      secretsOn: 'குரல் PIN இயக்கப்பட்டது. PIN மற்றும் கடவுச்சொல்லைச் சொல்லச் சொல்வேன். நான் திரும்பச் சொல்ல மாட்டேன்.', secretsOff: 'குரல் PIN அணைக்கப்பட்டது. PIN மற்றும் கடவுச்சொல்லை தட்டச்சு செய்யுங்கள்.',
      sayPin: 'உங்கள் {0}-ஐ ஒவ்வொரு இலக்கமாகச் சொல்லுங்கள். நான் திரும்பச் சொல்ல மாட்டேன்.', pinRetry: 'சரியாக {0} இலக்கங்கள் கேட்கவில்லை. மீண்டும் சொல்லுங்கள்.', secretOk: 'சரி, பதிவாகிவிட்டது.',
      sayPassword: 'உங்கள் {0}-ஐ சில எளிய சொற்களாகவும் எண்களாகவும் சொல்லுங்கள், உதாரணம் blue river seven lamp. ஒவ்வொரு முறையும் அதே சொற்களைச் சொல்லுங்கள். நான் திரும்பச் சொல்ல மாட்டேன்.',
      sayPasswordAgain: 'உறுதிப்படுத்த ஒரு முறை மீண்டும் சொல்லுங்கள்.', passwordMismatch: 'இரண்டும் பொருந்தவில்லை. மீண்டும் முயல்வோம்.', passwordShort: 'மிகக் குறுகியது. குறைந்தது {0} எழுத்துகள் வேண்டும்.',
      cancelPin: 'ரத்து செய்யப்பட்டது.', wake: 'சொல்லுங்கள், கேட்கிறேன்.',
      page: { home: 'முகப்பு', login: 'உள்நுழைவு', register: 'கணக்கு உருவாக்கும்', dashboard: 'டாஷ்போர்டு', transactions: 'பரிவர்த்தனைகள்', payments: 'வைப்பு மற்றும் எடுப்பு', services: 'கட்டணம் மற்றும் ரீசார்ஜ்', voice: 'குரல் உதவியாளர்', security: 'பாதுகாப்பு அமைப்புகள்', 'face-manage': 'முகப் பாதுகாப்பு', 'face-login': 'உள்நுழைவு முகச் சரிபார்ப்பு', 'face-transaction': 'கட்டண முகச் சரிபார்ப்பு', authorize: 'கட்டண ஒப்புதல்', statement: 'அறிக்கை', pinsetup: 'PIN அமைக்கும்', admin: 'நிர்வாக டாஷ்போர்டு', error: 'பிழை' },
      hint: { home: 'உள்நுழை அல்லது கணக்கு உருவாக்கு என்று சொல்லுங்கள்.', login: 'உங்கள் மின்னஞ்சலை குரலில் கேட்பேன். கடவுச்சொல்லை விசைப்பலகையில் தட்டச்சு செய்யுங்கள்.', register: 'பெயர், மின்னஞ்சல், மொபைல் எண்ணை குரலில் கேட்பேன். கடவுச்சொல் மற்றும் PIN-ஐ விசைப்பலகையில் தட்டச்சு செய்யுங்கள்.', dashboard: 'இருப்பு, பரிவர்த்தனைகள், பணம் அனுப்பு அல்லது உதவி என்று சொல்லுங்கள்.', transactions: 'வரலாறு கேட்க பரிவர்த்தனைகள் என்று சொல்லுங்கள்.', payments: 'வைப்பு அல்லது பணம் எடு என்று சொல்லுங்கள்.', services: 'தேவையான சேவையைச் சொல்லுங்கள்.', voice: 'மைக் பொத்தானை அல்லது Alt மற்றும் V அழுத்தி கட்டளை சொல்லுங்கள்.', security: 'PIN அல்லது கடவுச்சொல் மாற்ற படிவம் என்று சொல்லுங்கள்.', 'face-manage': 'கேமரா தொடங்கு என்று சொல்லுங்கள்.', 'face-login': 'முகச் சரிபார்ப்பு தேவை. start camera, பிறகு verify என்று சொல்லுங்கள்.', 'face-transaction': 'இந்தக் கட்டணத்திற்கு முகச் சரிபார்ப்பு தேவை. start camera, பிறகு verify என்று சொல்லுங்கள்.', authorize: '', statement: '', pinsetup: '', admin: 'இது நிர்வாக டாஷ்போர்டு.', error: 'டாஷ்போர்டு என்று சொல்லுங்கள்.' }
    },
    hi: {
      intro: 'नमस्ते, मैं लक्ष्मी हूँ, आपकी वॉइस गाइड। क्या बोल सकते हैं यह जानने के लिए मदद बोलिए। बोलने के लिए Alt और V दबाइए।',
      tapToStart: 'आवाज़ मार्गदर्शन शुरू करने के लिए कोई भी कुंजी दबाइए या स्क्रीन छुइए।',
      noSpeech: 'कुछ सुनाई नहीं दिया। बोलने के लिए Alt और V दबाइए।', unknown: 'माफ़ कीजिए, समझ नहीं आया। मदद बोलिए।',
      opening: '{0} खोल रही हूँ।', pageIs: 'आप {0} पर हैं।',
      helpAuth: 'आप लॉगिन या खाता बनाओ बोल सकते हैं। पेज दोबारा सुनने के लिए पेज पढ़ो बोलिए।',
      helpMain: 'बैलेंस, लेन-देन पढ़ो, पैसे भेजो, मोबाइल रिचार्ज, बिजली बिल, QR भुगतान, जमा, निकालना, स्टेटमेंट डाउनलोड, चेहरा सुरक्षा, सुरक्षा सेटिंग, पीछे, दोबारा, या लॉगआउट बोल सकते हैं।',
      loggedOut: 'लॉगआउट कर रही हूँ। धन्यवाद।', needLogin: 'पहले लॉगिन कीजिए। लॉगिन बोलिए।',
      pinAsk: 'अपना छह अंकों का PIN कीबोर्ड पर टाइप कीजिए। मैं इसे ज़ोर से नहीं बोलूँगी।',
      balanceIs: 'आपका बैलेंस {0} है।', balanceFail: 'बैलेंस नहीं दिखाया गया। PIN सत्यापित नहीं हुआ।',
      noTx: 'अभी कोई लेन-देन नहीं है।', txIntro: 'आपके आख़िरी {0} लेन-देन।', txNone: 'इस पेज पर कोई लेन-देन नहीं है। लेन-देन बोलिए।',
      fillIntro: 'मैं आपके साथ यह फ़ॉर्म भरूँगी। कभी भी रद्द बोल सकते हैं।', askField: 'अपना {0} बोलिए।', askOptional: 'अपना {0} बोलिए, या छोड़ो बोलिए।',
      askSelect: '{0} चुनिए: {1}।', askConsent: '{0} हाँ या नहीं बोलिए।',
      typeSecret: 'अपना {0} कीबोर्ड पर टाइप करके Enter दबाइए। मैं इसे ज़ोर से नहीं बोलूँगी।',
      heard: 'मैंने सुना {0}। क्या यह सही है? हाँ या नहीं बोलिए।', yesNo: 'हाँ या नहीं बोलिए।',
      notUnderstood: 'माफ़ कीजिए, इसे {0} के रूप में नहीं समझ पाई।', giveUp: 'इसे टाइप कर दीजिए, फिर Enter दबाइए।',
      reviewIntro: 'कृपया जाँच लीजिए।', reviewAsk: 'जारी रखने के लिए सही, बदलने के लिए बदलो और फ़ील्ड का नाम, या रद्द बोलिए।',
      cancelled: 'रद्द किया गया। कुछ जमा नहीं हुआ।', submitting: 'जमा कर रही हूँ।', invalid: 'कुछ छूटा है या गलत है: {0}।',
      whichForm: 'कौन सा फ़ॉर्म? {0}।', micDenied: 'माइक्रोफ़ोन बंद है। ब्राउज़र में अनुमति दीजिए, फिर Alt और V दबाइए।',
      noRecog: 'इस ब्राउज़र में आवाज़ पहचान नहीं है। Chrome या Edge इस्तेमाल कीजिए।',
      stopped: 'सुनना रोक दिया। बोलने के लिए Alt और V दबाइए।', guideOff: 'वॉइस गाइड बंद।', guideOnNow: 'वॉइस गाइड चालू।',
      langSet: 'भाषा {0} कर दी गई।', langNoVoice: 'इस डिवाइस में {0} आवाज़ नहीं है, इसलिए मैं Tanglish में बोलूँगी।',
      noPage: 'इस पेज पर पढ़ने के लिए कुछ नहीं है।', backNone: 'पिछला पेज नहीं है।', flash: 'संदेश: {0}',
      chooseService: 'कौन सी सेवा चाहिए? बैंक ट्रांसफर, IMPS, मोबाइल रिचार्ज, बिजली बिल, QR भुगतान, जमा, या निकालना बोलिए।',
      serviceUnknown: 'माफ़ कीजिए, सेवा समझ नहीं आई। फिर से बोलिए।', pinTyping: 'PIN जाँच रही हूँ।',
      secretsAsk: 'क्या आप PIN और पासवर्ड टाइप करने की जगह बोलकर बताना चाहते हैं? पास के लोग सुन सकते हैं, इसलिए हेडफ़ोन इस्तेमाल कीजिए। हाँ या नहीं बोलिए।',
      secretsOn: 'वॉइस PIN चालू है। मैं PIN और पासवर्ड बोलने को कहूँगी। मैं उन्हें दोहराऊँगी नहीं।', secretsOff: 'वॉइस PIN बंद है। PIN और पासवर्ड कीबोर्ड पर टाइप कीजिए।',
      sayPin: 'अपना {0} एक-एक अंक करके बोलिए। मैं इसे दोहराऊँगी नहीं।', pinRetry: 'ठीक {0} अंक नहीं सुनाई दिए। फिर से बोलिए।', secretOk: 'ठीक है, मिल गया।',
      sayPassword: 'अपना {0} कुछ आसान शब्दों और अंकों में बोलिए, जैसे blue river seven lamp। हर बार वही शब्द बोलिए। मैं इसे दोहराऊँगी नहीं।',
      sayPasswordAgain: 'पुष्टि के लिए एक बार फिर बोलिए।', passwordMismatch: 'दोनों मेल नहीं खाए। फिर कोशिश करते हैं।', passwordShort: 'बहुत छोटा है। कम से कम {0} अक्षर चाहिए।',
      cancelPin: 'रद्द किया गया।', wake: 'जी, मैं सुन रही हूँ।',
      page: { home: 'होम पेज', login: 'लॉगिन पेज', register: 'खाता बनाने का पेज', dashboard: 'डैशबोर्ड', transactions: 'लेन-देन पेज', payments: 'जमा और निकासी पेज', services: 'भुगतान और रिचार्ज पेज', voice: 'वॉइस असिस्टेंट', security: 'सुरक्षा सेटिंग', 'face-manage': 'चेहरा सुरक्षा पेज', 'face-login': 'लॉगिन चेहरा जाँच', 'face-transaction': 'भुगतान चेहरा जाँच', authorize: 'भुगतान स्वीकृति पेज', statement: 'स्टेटमेंट पेज', pinsetup: 'PIN सेट करने का पेज', admin: 'एडमिन डैशबोर्ड', error: 'त्रुटि पेज' },
      hint: { home: 'लॉगिन या खाता बनाओ बोलिए।', login: 'मैं आपका ईमेल आवाज़ से पूछूँगी। पासवर्ड कीबोर्ड पर टाइप कीजिए।', register: 'मैं नाम, ईमेल और मोबाइल नंबर आवाज़ से पूछूँगी। पासवर्ड और PIN कीबोर्ड पर टाइप कीजिए।', dashboard: 'बैलेंस, लेन-देन, पैसे भेजो, या मदद बोलिए।', transactions: 'इतिहास सुनने के लिए लेन-देन बोलिए।', payments: 'जमा या निकालना बोलिए।', services: 'जो सेवा चाहिए वह बोलिए।', voice: 'माइक बटन या Alt और V दबाकर आदेश बोलिए।', security: 'PIN या पासवर्ड बदलने के लिए फॉर्म बोलिए।', 'face-manage': 'start camera बोलिए।', 'face-login': 'चेहरा जाँच ज़रूरी है। start camera, फिर verify बोलिए।', 'face-transaction': 'इस भुगतान के लिए चेहरा जाँच ज़रूरी है। start camera, फिर verify बोलिए।', authorize: '', statement: '', pinsetup: '', admin: 'यह एडमिन डैशबोर्ड है।', error: 'डैशबोर्ड बोलिए।' }
    }
  };
  const LANGS = {
    'en-IN': { s: 'en', name: 'English', tts: 'en-IN', rec: 'en-IN' },
    'ta-IN': { s: 'ta', name: 'தமிழ்', tts: 'ta-IN', rec: 'ta-IN' },
    'en-IN-tanglish': { s: 'tg', name: 'Tanglish', tts: 'en-IN', rec: 'en-IN' },
    'hi-IN': { s: 'hi', name: 'हिन्दी', tts: 'hi-IN', rec: 'hi-IN' }
  };

  /* ------------------------------------------------------------------------- state */
  const store = {
    get: k => { try { return localStorage.getItem(k); } catch (_) { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch (_) {} },
    sget: k => { try { return sessionStorage.getItem(k); } catch (_) { return null; } },
    sset: (k, v) => { try { sessionStorage.setItem(k, v); } catch (_) {} },
    sdel: k => { try { sessionStorage.removeItem(k); } catch (_) {} }
  };
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const synth = window.speechSynthesis;
  let enabled = store.get('svbGuide') !== 'off';
  let srMode = store.get('svbSR') === '1';
  let voiceSecrets = store.get('svbVoiceSecrets') === '1';          // opt-in: speak PIN / password instead of typing
  let langCode = LANGS[store.get('svbLang')] ? store.get('svbLang') : 'en-IN';
  let currentRec = null, loopOn = false, loopStop = false, navigating = false, lastSpoken = '', listening = false;
  let epoch = 0, queue = Promise.resolve();
  const listeners = [], pageCommands = [], hooks = {};
  const flow = { aborted: false, waiters: [] };

  const $ = id => document.getElementById(id);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const L = () => LANGS[langCode];
  const dict = () => M[L().s];
  function t(key, ...args) {
    const path = key.split('.');
    let v = path.reduce((o, k) => (o ? o[k] : undefined), dict());
    if (v === undefined) v = path.reduce((o, k) => (o ? o[k] : undefined), M.en);
    return String(v === undefined ? '' : v).replace(/\{(\d)\}/g, (m, i) => (args[i] === undefined ? '' : args[i]));
  }
  const isAuth = () => document.body.dataset.auth === '1';
  const pageKey = () => document.querySelector('main')?.dataset.voicePage || '';
  function emit(extra) { const s = Object.assign({ listening, caption: lastSpoken, enabled }, extra || {}); listeners.forEach(f => { try { f(s); } catch (_) {} }); }
  function caption(text, kind) { const el = $('svbCaption'); if (el) el.textContent = (kind ? kind + ' ' : '') + text; emit({ caption: text }); }

  /* ---------------------------------------------------------------------- sound cues */
  let audioCtx = null;
  function beep(freq, ms) {
    if (!enabled || srMode) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = freq || 600; g.gain.value = 0.06; o.connect(g); g.connect(audioCtx.destination);
      o.start(); o.stop(audioCtx.currentTime + (ms || 80) / 1000);
    } catch (_) {}
  }

  /* ---------------------------------------------------------------------- speaking */
  function hasVoiceFor(prefix) {
    const voices = synth ? synth.getVoices() : [];
    return !voices.length || voices.some(v => (v.lang || '').toLowerCase().startsWith(prefix));
  }
  let gestureWaiters = [];
  function waitGesture() {
    const banner = $('svbBanner');
    if (banner) { banner.textContent = t('tapToStart'); banner.hidden = false; }
    return new Promise(res => gestureWaiters.push(res));
  }
  ['keydown', 'pointerdown', 'touchstart', 'click'].forEach(ev => document.addEventListener(ev, () => {
    if (!gestureWaiters.length) return;
    const w = gestureWaiters; gestureWaiters = []; const b = $('svbBanner'); if (b) b.hidden = true; w.forEach(f => f());
  }, true));

  // Prefer a natural female voice for Lakshmi when the device has one.
  function pickVoice(tag) {
    const voices = (synth && synth.getVoices && synth.getVoices()) || [];
    const ok = voices.filter(v => (v.lang || '').toLowerCase().replace('_', '-').startsWith(tag.toLowerCase()));
    return ok.find(v => /female|veena|heera|neerja|swara|pallavi|lekha|kalpana|google/i.test(v.name)) || ok[0] || null;
  }
  function speakNow(text) {
    return new Promise(resolve => {
      const attempt = () => {
        let done = false;
        const u = new SpeechSynthesisUtterance(text);
        u.lang = L().tts; u.rate = 1.0;
        const v = pickVoice(L().tts) || pickVoice(L().tts.slice(0, 2)); if (v) u.voice = v;
        const fin = () => { if (!done) { done = true; clearTimeout(guard); resolve(); } };
        const guard = setTimeout(fin, 5000 + text.length * 90);
        u.onend = fin;
        u.onerror = e => {
          if (e.error === 'not-allowed') { done = true; clearTimeout(guard); waitGesture().then(attempt); }
          else fin();
        };
        try { synth.speak(u); } catch (_) { fin(); }
      };
      attempt();
    });
  }
  function speak(text) {
    text = prepareSpeech(text);
    if (!text) return Promise.resolve();
    lastSpoken = text; caption(text);
    if (!enabled) return Promise.resolve();
    if (srMode || !synth) {                                   // screen-reader users: let the reader speak it
      const live = $('svbLive'); if (live) { live.textContent = ''; setTimeout(() => { live.textContent = text; }, 30); }
      return sleep(Math.min(5000, 400 + text.length * 45));
    }
    const mine = epoch;
    const p = queue.then(() => (mine === epoch ? speakNow(text) : null));
    queue = p.catch(() => {});
    return p;
  }
  function silence() { epoch++; try { synth && synth.cancel(); } catch (_) {} }

  /* -------------------------------------------------------------------- listening */
  function abortRec() { if (currentRec) { try { currentRec.abort(); } catch (_) {} currentRec = null; } }
  function setListening(v) {
    listening = v;
    const b = $('svbTalk'); if (b) { b.classList.toggle('listening', v); b.setAttribute('aria-pressed', v ? 'true' : 'false'); b.firstElementChild.textContent = v ? '🎙 Listening…' : '🎙 Talk to Lakshmi'; }
    emit();
  }
  function listen(opts) {
    opts = opts || {};
    return new Promise(resolve => {
      if (!SR) { resolve({ text: '', alts: [], error: 'unsupported' }); return; }
      abortRec();
      const rec = new SR();
      rec.lang = opts.lang || L().rec; rec.interimResults = !!opts.early; rec.continuous = false; rec.maxAlternatives = 5;
      let alts = [], err = '', finished = false;
      const timer = setTimeout(() => { try { rec.stop(); } catch (_) {} }, opts.ms || 10000);
      const finish = () => {
        if (finished) return; finished = true; clearTimeout(timer);
        if (currentRec === rec) currentRec = null; setListening(false);
        resolve({ text: alts[0] || '', alts, error: err });
      };
      rec.onresult = e => {
        const r = e.results[e.results.length - 1]; alts = [...r].map(x => (x.transcript || '').trim()).filter(Boolean);
        if (opts.early && alts[0] && opts.early(alts[0])) { try { rec.stop(); } catch (_) {} }
      };
      rec.onerror = e => { err = e.error || 'error'; };
      rec.onend = finish;
      beep(700, 70);
      try { currentRec = rec; rec.start(); setListening(true); } catch (_) { err = 'busy'; finish(); }
    });
  }
  const firstParsed = (alts, parser) => { for (const a of alts) { const v = parser(a); if (v) return v; } return null; };

  /* ---------------------------------------------------------------------- flows */
  function abortFlow() { flow.aborted = true; abortRec(); silence(); flow.waiters.splice(0).forEach(f => f()); }
  const checkAbort = () => { if (flow.aborted) throw new Error('abort'); };
  function micProblem(r) {
    if (r.error === 'not-allowed' || r.error === 'service-not-allowed') return t('micDenied');
    if (r.error === 'unsupported') return t('noRecog');
    return '';
  }
  async function ask(prompt, opts) {                           // speak, then listen once
    await speak(prompt); checkAbort();
    const r = await listen(opts); checkAbort();
    const problem = micProblem(r);
    if (problem) { await speak(problem); throw new Error('abort'); }
    return r;
  }
  async function askYesNo(prompt) {
    for (let i = 0; i < 3; i++) {
      const r = await ask(i ? t('yesNo') : prompt);
      if (r.alts.some(isYes)) return true;
      if (r.alts.some(isNo)) return false;
    }
    return false;
  }

  function nav(url, say) {
    navigating = true; loopStop = true; abortRec(); silence();      // go now; the next page speaks first
    if (say) caption(say);
    window.location.href = url;
  }

  /* ----- form helpers */
  function labelOf(el) {
    const lab = el.closest('label') || (el.id && document.querySelector('label[for="' + el.id + '"]'));
    let txt = '';
    if (lab) { const c = lab.cloneNode(true); c.querySelectorAll('input,select,textarea').forEach(n => n.remove()); txt = c.textContent; }
    return (txt || el.getAttribute('aria-label') || el.placeholder || el.name || 'field').replace(/\(.*?\)/g, '').replace(/\s+/g, ' ').trim();
  }
  function fieldKind(el) {
    const name = (el.name || '').toLowerCase(), type = (el.type || '').toLowerCase();
    if (type === 'password' || /(^|_)pin($|_)/.test(name) || name.includes('password')) return 'secret';
    if (el.tagName === 'SELECT') return 'select';
    if (type === 'checkbox') return 'checkbox';
    if (type === 'email') return 'email';
    if (type === 'tel' || name.includes('mobile')) return 'digits';
    if (type === 'number' || name === 'amount') return 'amount';
    if (name === 'beneficiary_account' || name === 'ifsc') return 'code';
    return 'text';
  }
  function fillableFields(form) {
    return [...form.elements].filter(el => el.name && !el.disabled && !el.readOnly && !['hidden', 'submit', 'button', 'reset', 'file'].includes(el.type) && el.name !== 'csrf_token')
      .map(el => ({ el, label: labelOf(el), kind: fieldKind(el), optional: !el.required }));
  }
  function setValue(el, v) {
    if (el.type === 'checkbox') el.checked = !!v; else el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  function waitTyped(el) {
    return new Promise(res => {
      const done = () => { el.removeEventListener('keydown', onKey); el.removeEventListener('input', onInput); el.removeEventListener('blur', onBlur); res(); };
      const onKey = e => { if (e.key === 'Enter') { e.preventDefault(); if (el.value) done(); } };
      const onInput = () => { if (el.maxLength > 0 && el.value.length >= el.maxLength) setTimeout(done, 200); };
      const onBlur = () => { if (el.value) done(); };
      el.addEventListener('keydown', onKey); el.addEventListener('input', onInput); el.addEventListener('blur', onBlur);
      flow.waiters.push(done); el.focus();
    });
  }
  function selectOptions(el) { return [...el.options].filter(o => o.value).map(o => ({ value: o.value, text: o.text.replace(/·.*$/, '').trim() })); }
  function matchOption(el, said) {
    const n = normalise(said), amt = parseAmount(said);
    const opts = selectOptions(el);
    return opts.find(o => hasAny(n, [normalise(o.text)].filter(x => /^[a-z0-9 ]+$/.test(x)))) ||
      opts.find(o => amt && o.value === amt) || opts.find(o => n.includes(normalise(o.text))) ||
      (/\bvi\b|vodafone|idea/.test(n) ? opts.find(o => o.text === 'Vi') : null);
  }
  function parserFor(f) {
    const { el, kind } = f;
    const pat = el.pattern ? new RegExp('^(?:' + el.pattern + ')$') : null;
    const ok = v => (v && (!pat || pat.test(v)) ? v : null);
    if (kind === 'email') return parseEmail;
    if (kind === 'digits') return s => { const d = spokenDigits(s); return ok(d); };
    if (kind === 'code') return s => ok(parseCode(s));
    if (kind === 'amount') return s => {
      const v = parseAmount(s); if (!v) return null;
      const lo = el.min ? Number(el.min) : 0, hi = el.max ? Number(el.max) : Infinity;
      return Number(v) >= lo && Number(v) <= hi ? v : null;
    };
    return s => (/^[\s\p{P}]*$/u.test(s) ? null : s.trim());
  }
  function spokenValue(f, v) {
    if (f.kind === 'digits' || f.kind === 'code') return String(v).split('').join(' ');
    if (f.kind === 'email') return spokenEmail(v);
    if (f.kind === 'amount' || f.el.name === 'amount') return v + ' rupees';
    return v;
  }
  async function askSelect(f) {
    const opts = selectOptions(f.el);
    for (let i = 0; i < 3; i++) {
      const r = await ask(t('askSelect', f.label, opts.map(o => o.text).join(', ')), { lang: 'en-IN' });
      const o = firstParsed(r.alts, s => matchOption(f.el, s));
      if (o) { setValue(f.el, o.value); return; }
      if (r.alts.some(isNo)) throw new Error('abort');
      await speak(t('notUnderstood', f.label));
    }
    await speak(t('giveUp')); await waitTyped(f.el);
  }
  async function askText(f) {
    const parse = parserFor(f);
    const dictLang = (f.kind === 'text' && f.el.name === 'name') ? undefined : (f.kind === 'text' ? undefined : 'en-IN');
    for (let i = 0; i < 3; i++) {
      const r = await ask(f.optional && f.kind === 'text' ? t('askOptional', f.label) : t('askField', f.label), { lang: dictLang });
      if (r.alts.some(w => /^(cancel|stop)$/i.test(normalise(w)))) throw new Error('abort');
      if (f.optional && r.alts.some(isSkip)) { setValue(f.el, ''); return; }
      const v = firstParsed(r.alts, parse);
      if (!v) { await speak(t('notUnderstood', f.label)); continue; }
      let value = v;
      if (f.el.name === 'name') value = v.replace(/\b\w/g, c => c.toUpperCase());
      if (['email', 'digits', 'code'].includes(f.kind)) {
        if (!(await askYesNo(t('heard', spokenValue(f, value))))) continue;
      }
      setValue(f.el, value); return;
    }
    await speak(t('giveUp')); await waitTyped(f.el);
  }
  const isPinField = el => /(^|_)pin($|_)/.test((el.name || '').toLowerCase());
  // Spoken PIN: only digits are accepted, nothing is repeated, shown in the caption or stored.
  async function askPin(el, label) {
    const len = el.maxLength > 0 ? el.maxLength : 6;
    for (let i = 0; i < 3; i++) {
      const r = await ask(i ? t('pinRetry', len) : t('sayPin', label), { lang: 'en-IN', ms: 12000 });
      if (r.alts.some(w => /^(cancel|stop)$/.test(normalise(w)))) throw new Error('abort');
      const d = firstParsed(r.alts, x => { const g = spokenDigits(x); return g.length === len ? g : null; });
      if (d) { setValue(el, d); await speak(t('secretOk')); return; }
    }
    await speak(t('giveUp')); await waitTyped(el);
  }
  async function askPassword(f) {
    const min = f.el.minLength > 0 ? f.el.minLength : 8, confirm = /new-password/.test(f.el.autocomplete || '');
    for (let i = 0; i < 3; i++) {
      const r = await ask(t('sayPassword', f.label), { lang: 'en-IN', ms: 14000 });
      if (r.alts.some(w => /^(cancel|stop)$/.test(normalise(w)))) throw new Error('abort');
      const p = parsePassphrase(r.alts[0] || '');
      if (p.length < min) { await speak(t('passwordShort', min)); continue; }
      if (confirm) {
        const r2 = await ask(t('sayPasswordAgain'), { lang: 'en-IN', ms: 14000 });
        if (parsePassphrase(r2.alts[0] || '') !== p) { await speak(t('passwordMismatch')); continue; }
      }
      setValue(f.el, p); await speak(t('secretOk')); return;
    }
    await speak(t('giveUp')); await waitTyped(f.el);
  }
  async function askField(f) {
    if (f.kind === 'secret' && voiceSecrets) { await (isPinField(f.el) ? askPin(f.el, f.label) : askPassword(f)); checkAbort(); return; }
    if (f.kind === 'secret') { await speak(t('typeSecret', f.label)); await waitTyped(f.el); checkAbort(); beep(900, 120); return; }
    if (f.kind === 'select') return askSelect(f);
    if (f.kind === 'checkbox') { setValue(f.el, await askYesNo(t('askConsent', f.label))); return; }
    return askText(f);
  }
  function formTitle(form) {
    const h = form.querySelector('h2,h3');
    let n = form.previousElementSibling;
    while (!h && n) { if (/^H[23]$/.test(n.tagName)) return n.textContent.trim(); n = n.previousElementSibling; }
    return (h && h.textContent.trim()) || form.closest('.panel')?.querySelector('h2')?.textContent.trim() ||
      (form.querySelector('[type=submit],button:not([type])')?.textContent || 'form').replace(/[→]/g, '').trim();
  }

  async function fillForm(form, opts) {
    opts = opts || {};
    flow.aborted = false; loopStop = true; busyFlow = true; navigating = false;
    try {
      const fields = fillableFields(form);
      if (!fields.length) return;
      if (!opts.quiet) await speak(t('fillIntro'));
      for (const f of fields) { checkAbort(); if (opts.skipFilled && f.el.value && f.kind !== 'secret') continue; await askField(f); }
      const quick = form.hasAttribute('data-voice-quick');
      let silent = 0;
      for (;;) {
        checkAbort();
        const bad = [...form.elements].find(e => e.willValidate && !e.checkValidity());
        if (bad) {
          await speak(t('invalid', labelOf(bad) + (bad.validationMessage ? ': ' + bad.validationMessage : '')));
          await askField({ el: bad, label: labelOf(bad), kind: fieldKind(bad), optional: !bad.required }); continue;
        }
        if (!quick) {
          const lines = fields.filter(f => f.kind !== 'secret' && f.el.value).map(f => f.label + ': ' + spokenValue(f, f.el.type === 'checkbox' ? (f.el.checked ? 'yes' : 'no') : f.el.value));
          const r = await ask(t('reviewIntro') + ' ' + formTitle(form) + '. ' + lines.join('. ') + '. ' + t('reviewAsk'));
          if (!r.alts.length) { if (++silent >= 3) { await speak(t('cancelled')); return; } continue; }   // nobody answering: stop, never loop forever
          silent = 0;
          const said = r.alts.join(' | ');
          if (r.alts.some(w => isNo(w))) { await speak(t('cancelled')); return; }
          const ch = normalise(said).match(/(?:change|badal(?:o)?|maatru|maattru|மாற்று|बदलो)\s+(.+)/);
          if (ch) {
            const target = fields.find(f => normalise(f.label).split(' ').some(w => w.length > 2 && ch[1].includes(w)));
            if (target) { await askField(target); } else await speak(t('notUnderstood', ch[1]));
            continue;
          }
          if (!r.alts.some(isYes)) continue;
        }
        await speak(t('submitting'));
        navigating = true;
        const submitter = form.querySelector('[type=submit],button:not([type])');
        if (form.requestSubmit) form.requestSubmit(submitter || undefined); else form.submit();
        return;
      }
    } catch (e) {
      if (e.message !== 'abort') throw e;
      flow.aborted = false;
      if (!navigating) await speak(t('cancelled'));
    } finally { busyFlow = false; }
  }
  let busyFlow = false;

  function voiceForms() {
    return [...document.querySelectorAll('main form')].filter(f => !f.hasAttribute('data-pinpad') && !f.closest('[data-voice-skip]') && fillableFields(f).length);
  }
  async function startFill() {
    const forms = voiceForms();
    if (!forms.length) { await speak(t('noPage')); return; }
    if (forms.length === 1) return fillForm(forms[0]);
    const names = forms.map(formTitle);
    const r = await ask(t('whichForm', names.join(', ')));
    const said = normalise(r.alts.join(' '));
    const ordinal = ['first', 'second', 'third', 'fourth'].findIndex(o => said.includes(o));
    let idx = ordinal >= 0 && ordinal < forms.length ? ordinal : -1;
    if (idx < 0) {
      const scores = names.map(n => normalise(n).split(' ').filter(w => w.length > 2 && said.includes(w)).length);
      const best = Math.max(...scores); if (best > 0) idx = scores.indexOf(best);
    }
    if (idx < 0) { await speak(t('unknown')); return; }
    return fillForm(forms[idx]);
  }

  /* ----- reading things aloud */
  function readableTransactions() {
    const table = document.querySelector('[data-voice-tx]');
    if (!table) return null;
    const heads = [...table.querySelectorAll('thead th')].map(h => h.textContent.trim().toLowerCase());
    const idx = names => heads.findIndex(h => names.includes(h));
    const iT = idx(['type', 'activity']), iD = idx(['date']), iA = idx(['amount']), iS = idx(['status']);
    return [...table.querySelectorAll('tbody tr')].filter(r => r.children.length >= 4).slice(0, 5).map(r => {
      const c = r.children;
      const date = (c[iD]?.textContent || '').trim();
      let when = date;
      const d = new Date(date.replace(' ', 'T') + ':00Z');
      if (!isNaN(d)) when = d.toLocaleString(({ en: 'en-IN', tg: 'en-IN', ta: 'ta-IN', hi: 'hi-IN' })[L().s], { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });
      const type = (c[iT]?.querySelector('strong')?.textContent || c[iT]?.textContent || '').trim();
      return [type, (c[iA]?.textContent || '').trim(), (c[iS]?.textContent || '').trim(), when].filter(Boolean).join(', ') + '.';
    });
  }
  async function readTransactions() {
    const rows = readableTransactions();
    if (rows === null) { nav('/transactions', t('opening', t('page.transactions'))); store.sset('svbNext', 'readTx'); return; }
    if (!rows.length) { await speak(t('noTx')); return; }
    await speak(t('txIntro', rows.length));
    for (const r of rows) { checkQuiet(); await speak(r); }
  }
  const checkQuiet = () => {};
  const waitFor = (fn, ms) => new Promise(res => { const t0 = Date.now(); const id = setInterval(() => { const v = fn(); if (v || Date.now() - t0 > (ms || 6000)) { clearInterval(id); res(v); } }, 100); });
  async function checkBalance() {
    if (!window.SVBBalance) return;
    if (!voiceSecrets) await speak(t('pinAsk'));
    const pending = window.SVBBalance.reveal();
    if (voiceSecrets) {
      for (let i = 0; i < 3; i++) {
        const input = await waitFor(() => document.querySelector('.pin-modal .pin-input'));
        if (!input) break;
        try { await askPin(input, 'PIN'); } catch (_) { document.querySelector('.pin-modal .pin-cancel')?.click(); break; }
        await waitFor(() => !document.querySelector('.pin-modal') || document.querySelector('.pin-error')?.textContent, 9000);
        if (!document.querySelector('.pin-modal')) break;
      }
    }
    const b = await pending;
    await speak(b ? t('balanceIs', b) : t('balanceFail'));
  }
  async function readPage() {
    const main = document.querySelector('main'); if (!main) return;
    const c = main.cloneNode(true);
    c.querySelectorAll('[data-voice-skip],script,style,.demo-banner,button,[data-balance-value],.pin-keys,.pin-dots,.stat-foot,.sr-only').forEach(n => n.remove());
    const text = c.textContent.replace(/\s+/g, ' ').trim().slice(0, 1400);
    await speak(text || t('noPage'));
  }

  /* ----- command router */
  const PAGES = { dashboard: '/dashboard', transactions: '/transactions', payments: '/payments', services: '/services', security: '/security', face: '/face-verification', voicePage: '/voice', statement: '/statement.pdf', admin: '/admin', login: '/login', register: '/register' };
  const NAMES = { dashboard: 'dashboard', transactions: 'transactions', payments: 'payments', security: 'security', face: 'face-manage', voicePage: 'voice', statement: 'statement', admin: 'admin', login: 'login', register: 'register', services: 'services' };
  async function route(raw) {
    const cmd = normalise(raw);
    caption(raw, '👂'); beep(520, 35);
    for (const pc of pageCommands) if (pc.match(cmd)) { await pc.run(cmd, raw); return true; }
    const c = classify(raw, { auth: isAuth() });
    switch (c.intent) {
      case 'stop': loopStop = true; abortRec(); await speak(t('stopped')); return false;
      case 'guideOff': setEnabled(false); return false;
      case 'wake': await speak(t('wake')); return true;
      case 'guideOn': setEnabled(true); await speak(t('guideOnNow')); return true;
      case 'secretsOn': await setSecrets(true); return true;
      case 'secretsOff': await setSecrets(false); return true;
      case 'help': await speak(isAuth() ? t('helpMain') : t('helpAuth')); return true;
      case 'repeat': await speak(lastSpoken); return true;
      case 'readPage': await readPage(); return true;
      case 'back': if (history.length > 1) { navigating = true; loopStop = true; history.back(); } else await speak(t('backNone')); return false;
      case 'language': await setLang(c.lang); return true;
      case 'logout': nav('/logout', t('loggedOut')); return false;
      case 'login': case 'register': nav(PAGES[c.intent], t('opening', t('page.' + NAMES[c.intent]))); return false;
      case 'balance': await checkBalance(); return true;
      case 'transactions': await readTransactions(); return true;
      case 'service':
        if (hooks.guided && location.pathname === '/services') { await hooks.guided(c.kind, c); return true; }
        { const p = new URLSearchParams({ kind: c.kind }); if (c.amount) p.set('amount', c.amount); if (c.mobile) p.set('mobile', c.mobile);
          nav('/services?' + p, t('opening', t('page.services'))); return false; }
      case 'fill': await startFill(); return true;
      case 'unknown': await speak(isAuth() || /^(login|register)$/.test(pageKey()) || pageKey() === 'home' ? t('unknown') : t('needLogin')); return true;
      case 'none': return true;
      default:
        if (PAGES[c.intent]) {
          if (!isAuth() && !['login', 'register'].includes(c.intent)) { await speak(t('needLogin')); return true; }
          nav(PAGES[c.intent], t('opening', t('page.' + NAMES[c.intent]))); return false;
        }
        return true;
    }
  }

  const EARLY = new Set(['balance', 'transactions', 'help', 'logout', 'repeat', 'readPage']);   // safe to act on before the user finishes
  async function commandLoop() {
    if (loopOn || busyFlow || !enabled || !SR) return;
    loopOn = true; loopStop = false; flow.aborted = false;
    try {
      let silent = 0;
      while (!loopStop && !navigating && enabled) {
        const r = await listen({ early: txt => EARLY.has(classify(txt, { auth: isAuth() }).intent) });
        if (loopStop || navigating) break;
        const problem = micProblem(r);
        if (problem) { await speak(problem); break; }
        if (!r.text) { if (++silent >= 2) { await speak(t('noSpeech')); break; } continue; }
        silent = 0;
        let keep;
        try { keep = await route(r.alts.length > 1 ? r.alts.find(a => classify(a, { auth: isAuth() }).intent !== 'unknown') || r.text : r.text); }
        catch (e) { if (e.message !== 'abort') throw e; keep = false; }
        if (keep === false) break;
      }
    } finally { loopOn = false; setListening(false); }
  }
  function talkToggle() {
    if (loopOn || listening) { loopStop = true; abortFlow(); setListening(false); return; }
    if (!enabled) setEnabled(true, true);
    silence(); commandLoop();
  }

  /* ----- settings */
  function setEnabled(on, quiet) {
    enabled = on; store.set('svbGuide', on ? 'on' : 'off');
    const b = $('svbGuideToggle'); if (b) { b.setAttribute('aria-pressed', on ? 'true' : 'false'); b.textContent = on ? '🔊 Lakshmi: On' : '🔇 Lakshmi: Off'; }
    if (!on) { silence(); loopStop = true; abortRec(); const live = $('svbLive'); if (live) live.textContent = t('guideOff'); }
    emit();
  }
  function setSecrets(on, quiet) {
    voiceSecrets = !!on; store.set('svbVoiceSecrets', on ? '1' : '0');
    const c = $('svbVoiceSecrets'); if (c) c.checked = voiceSecrets;
    return quiet ? Promise.resolve() : speak(on ? t('secretsOn') : t('secretsOff'));
  }
  async function setLang(code) {
    if (!LANGS[code]) return;
    const prefix = LANGS[code].tts.slice(0, 2);
    if (prefix !== 'en' && !hasVoiceFor(prefix)) { langCode = 'en-IN-tanglish'; store.set('svbLang', langCode); await speak(t('langNoVoice', LANGS[code].name)); }
    else { langCode = code; store.set('svbLang', code); await speak(t('langSet', L().name)); }
    const sel = $('voiceLanguage'); if (sel) sel.value = langCode;
    emit();
  }

  /* ----- page announcement, then hands-free listening */
  async function announce() {
    if (!enabled) return;
    const main = document.querySelector('main'); const key = pageKey();
    const parts = [];
    if (!store.sget('svbIntro')) { parts.push(t('intro')); store.sset('svbIntro', '1'); }
    document.querySelectorAll('.flash').forEach(f => parts.push(f.textContent.trim()));
    const summary = main?.querySelector('[data-voice-summary]')?.dataset.voiceSummary;
    if (summary) parts.push(summary);
    let seen = []; try { seen = JSON.parse(store.sget('svbSeen') || '[]'); } catch (_) {}
    const firstVisit = !seen.includes(key);
    if (firstVisit) { seen.push(key); store.sset('svbSeen', JSON.stringify(seen)); }
    if (key && !summary) parts.push(firstVisit ? t('pageIs', t('page.' + key)) : t('page.' + key));
    const hint = key && firstVisit ? t('hint.' + key) : '';
    if (hint) parts.push(hint);
    const pinPage = document.querySelector('[data-voice-nolisten]');
    if (pinPage && !voiceSecrets) parts.push(t('pinAsk'));
    for (const p of parts) await speak(p);
    if (store.get('svbVoiceSecrets') === null && SR) await askSecretsPreference();
    const next = store.sget('svbNext'); store.sdel('svbNext');
    if (next === 'readTx') { await readTransactions(); }
    if (hooks.pageReady && await hooks.pageReady()) { commandLoop(); return; }
    const auto = document.querySelector('form[data-voice-autofill]');
    if (auto) { await fillForm(auto); if (!navigating) commandLoop(); return; }
    if (pinPage) { if (voiceSecrets) await voicePinPage(); return; }
    commandLoop();
  }
  async function askSecretsPreference() {
    try {
      for (let i = 0; i < 2; i++) {
        const r = await ask(i ? t('yesNo') : t('secretsAsk'));
        if (r.alts.some(isYes)) { await setSecrets(true); return; }
        if (r.alts.some(isNo)) { await setSecrets(false); return; }
      }
      await setSecrets(false, true);
    } catch (_) { /* microphone blocked: ask again on the next page */ }
  }
  async function voicePinPage() {
    const input = document.querySelector('form[data-pinpad] .pin-input'); if (!input) return;
    try { await askPin(input, 'PIN'); }
    catch (e) { if (e.message !== 'abort') throw e; const a = document.querySelector('a.form-foot'); if (a) nav(a.href, t('cancelPin')); }
  }

  /* ----- build the control bar, hotkeys, hooks for other scripts */
  function wire() {
    $('svbBar')?.removeAttribute('hidden');
    $('svbTalk')?.addEventListener('click', talkToggle);
    $('svbRepeat')?.addEventListener('click', () => { silence(); speak(lastSpoken); });
    $('svbGuideToggle')?.addEventListener('click', () => setEnabled(!enabled));
    const sr = $('svbSR'); if (sr) { sr.checked = srMode; sr.addEventListener('change', () => { srMode = sr.checked; store.set('svbSR', srMode ? '1' : '0'); silence(); }); }
    const vs = $('svbVoiceSecrets'); if (vs) { vs.checked = voiceSecrets; vs.addEventListener('change', () => setSecrets(vs.checked)); }
    setEnabled(enabled, true);
    document.addEventListener('keydown', e => {
      if (e.altKey && (e.code === 'KeyV' || /^v$/i.test(e.key))) { e.preventDefault(); talkToggle(); }
      else if (e.altKey && (e.code === 'KeyR' || /^r$/i.test(e.key))) { e.preventDefault(); silence(); speak(lastSpoken); }
      else if (e.key === 'Escape') { loopStop = true; abortFlow(); setListening(false); }
    });
    document.addEventListener('input', e => {                    // a click per PIN digit, never the digit itself
      const el = e.target;
      if (el.matches && el.matches('input[type=password][inputmode=numeric]') && el.value) beep(el.maxLength > 0 && el.value.length >= el.maxLength ? 900 : 520, 45);
    });
    document.addEventListener('submit', e => { if (e.target.matches && e.target.matches('form[data-statement]')) speak(t('pinTyping')); navigating = true; }, true);
    if (synth) synth.onvoiceschanged = () => {};
    window.addEventListener('pageshow', e => { if (e.persisted) { navigating = false; } });
  }

  window.SVBVoice = {
    speak, say: speak, listen, ask, askYesNo, fillForm, route, classify, serviceKind, abortFlow, silence, hooks, t,
    addCommands: list => pageCommands.push(...list), onChange: fn => listeners.push(fn), beep,
    enabled: () => enabled, setEnabled, setSecrets, voiceSecrets: () => voiceSecrets, getLang: () => langCode, setLang, talk: talkToggle, stopTalking: () => { loopStop = true; abortFlow(); setListening(false); },
    util: pure
  };
  // Wire the controls now; speak the moment every script has loaded (DOMContentLoaded), with no artificial delay.
  wire();
  if (document.readyState === 'complete') announce(); else document.addEventListener('DOMContentLoaded', () => announce());
})();

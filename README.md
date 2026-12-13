# Smart Voice-Based Banking System

A polished academic simulation of a voice-first banking experience using Flask, SQLite, HTML/CSS/JavaScript, browser speech recognition, speech synthesis, **real face verification with a live head-turn check**, GPay-style PIN security, transaction history, explainable risk rules, admin analytics, and PDF statements.

## Important safety note
This is a **simulation only**. It is not connected to any bank, UPI network, payment gateway, or real money. Do not use real banking credentials or deploy publicly with demo settings.

## Requirements
- Python 3.10 – 3.13 (64-bit; Windows, macOS or Linux)
- Chrome or Edge recommended for browser speech recognition
- A webcam for face security (works on `http://127.0.0.1:5000`; other hosts need HTTPS)
- Internet access is not required after dependencies are installed (`pip install` needs it once; it downloads ~110 MB because of the face model package)

## Setup (Windows)
1. Extract the ZIP.
2. Open the project folder in VS Code.
3. Open Terminal and run:

   ```bash
   python -m venv .venv
   .venv\Scripts\activate
   pip install -r requirements.txt
   python app.py
   ```

4. Open `http://127.0.0.1:5000`.

## Setup (macOS/Linux)
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python app.py
```

Then open `http://127.0.0.1:5000`.

## Demo administrator
- Email: `admin@smartbank.demo`
- Password: `Admin@12345`

Change these demo credentials before any deployment. The database is created automatically in `instance/banking.db`.

## Recommended demo sequence
1. Register a normal user with an email you control and a password of at least 8 characters.
2. Log in and show the dashboard.
3. Open Voice Assistant and try “check balance”, “show transactions”, or “open payments”.
4. Open Face Security → tick consent → **Enrol my face**, then log out and log in again to see the face step. Open Pay & Recharge and test deposit/withdrawal, a demo recharge, electricity bill, QR payment and transfer. Debits of ₹5,000+ first ask for a face check, then your PIN.
5. Register a second demo user and test a transfer using their registered email.
6. Download the PDF statement.
7. Log in with the demo administrator to show user, transaction, and flagged-event summaries.

## Voice browser support
The voice input uses the browser's Web Speech API (`SpeechRecognition`/`webkitSpeechRecognition`), which is supported mainly by Chrome-based browsers and may require microphone permission and an internet connection. You can still use the application through buttons/forms if voice recognition is unavailable.

## Look and feel (GPay / PhonePe style) and Lakshmi
- **Theme:** purple brand colour, white rounded cards, pill buttons (`static/css/gpay.css`, loaded after `style.css`).
- **Home:** a balance card with the "Check balance" button (the balance is still never in the page until the PIN is verified) and a **Pay** grid: Send money, IMPS, Recharge, Bills, QR pay, Deposit, Withdraw and Lakshmi. Each tile jumps to its card on the Pay & Recharge page.
- **Transactions:** rows with a direction icon (green down arrow for money in) and a coloured amount. It is still a real table underneath, so screen readers and Lakshmi can read it.
- **Phone:** a bottom navigation bar (Home, Pay, History, Lakshmi, Security).
- **Lakshmi** is the voice guide's name. Say "Lakshmi, check balance" or just "Lakshmi" to get her attention. She introduces herself, answers with no artificial pauses (speaks the moment the page is ready, navigates without waiting for her own speech, stops listening as soon as a simple command such as "balance" is recognised, speaks at normal speed with a natural female voice when the device has one) and keeps repeat visits short: the long hints are spoken only the first time you open a page in a session.
- The settings (switch Lakshmi off, screen-reader mode, spoken PIN) are behind the gear button in the Lakshmi bar.

## Voice-first accessibility (start to end by voice)
A global **Voice Guide** (`static/js/voice_guide.js`) runs on every page so a visually impaired user can go from the first page to logout without looking at the screen.

| Step | What happens |
|---|---|
| Open any page | The guide reads flash messages, the page name and what you can say, then listens (a beep means "speak now"). |
| Login / register | It asks your email, name and mobile number by voice, **reads them back for a yes/no**, then asks you to type the password and PIN on the keyboard. |
| Commands | "check balance", "read transactions", "send money", "IMPS", "mobile recharge", "electricity bill", "QR payment", "deposit", "withdraw", "download statement", "face security", "security settings", "go back", "repeat", "read page", "logout", "speak Tamil / Hindi / Tanglish / English". |
| Payments | Say the service, answer the questions, listen to the review, say "confirm". Nothing is paid until the PIN is typed on the next screen. |
| Face check | Spoken instructions, a beep when capture starts, voice commands "start camera", "I consent", "enrol", "verify". |
| Keyboard | **Alt+V** talk / stop, **Alt+R** repeat, **Esc** stop everything. Skip link, labelled PIN keypad, `aria-live` messages. |
| Screen reader users | Tick "I use a screen reader" in the voice bar: the guide stops speaking aloud and only updates the live region. |

**Voice PIN and voice password (opt-in, asked on first use).** For users who cannot type comfortably, the guide offers to take the PIN and password **by voice**. Say "voice PIN on" / "voice PIN off" at any time, or use the checkbox in the voice bar.
- PIN: say the six digits one by one; only exactly six digits are accepted.
- Password: say a few easy words and numbers (for example "blue river seven lamp"); it is stored as `blueriver7lamp` (lowercase, no spaces), so say the same words at every login. At sign-up it is asked twice.
- The guide **never repeats, captions, reviews or stores** a secret; the review before submitting leaves secrets out. The microphone is used only for the digits.
- If voice PIN is off (default for anyone who answers "no"), the PIN and password are typed with a click sound per digit and the microphone is off on the PIN screen.
- Honest risk: anyone nearby can hear a spoken PIN, speech recognition can mishear a digit (a wrong PIN counts toward the 3-try lock), and a recorded voice is not authentication. Use headphones and a private place; this is a demo, not a bank-grade design.

Known limits: browsers may ask for one key press or tap per session before they allow speech (autoplay policy); voice recognition needs Chrome or Edge and an internet connection; Tamil/Hindi speech needs an installed voice (otherwise the guide falls back to Tanglish); the head-turn face check still depends on the camera framing the face, so it is guided by sound but not fully hands-free for a blind user.

Tests: `python -m unittest discover -s tests` and `node --test tests/js/voice_guide.test.js tests/js/voice_flow.test.js` (parsers, command matching in four languages, and the dictation / confirm / typed-secret form engine against a fake browser).

## Extended showcase features
- Mobile number captured at registration (10-digit validation).
- All-in-one services page: demo bank transfer, mobile recharge plans, electricity bill, QR/merchant payment simulation, deposit and withdrawal.
- Deposit/withdrawal and all demo service transactions go through a pending review, then must be approved with your **6-digit banking PIN** (like the UPI PIN in GPay).
- Voice payment commands can extract simple amounts and a 10-digit mobile number and prefill the service form; the app never submits a payment automatically from speech. User review and PIN are still required.
- Risky debit/transfer demo transactions are held by the rule-based fraud check instead of being flagged while funds still move.
- **Face Security** (see section below): enrol your face, then a live face check + random head-turn is required at login and for debits of ₹5,000 or more, before the PIN step.
- Voice shortcuts for recharge, electricity, transfer and QR services route to the service flow.
- Existing SQLite databases are migrated to add the mobile field automatically.

## Banking security (GPay-style)
| Protection | What it does |
|---|---|
| **Banking PIN** | 6 digits, set at registration. Stored only as a salted scrypt hash of HMAC(server secret, user+PIN). Weak PINs (111111, 123456, 121212, last digits of your mobile) are refused. |
| **Hidden balance** | Balance is never in the page HTML. "Check balance" asks for the PIN, fetches the balance from `/api/balance`, shows it for 30 s, then hides it again (also on tab switch / Back button). |
| **Voice balance** | "Check balance" opens the PIN pad. The PIN is typed, never spoken; the balance is read out only after it is verified. |
| **PIN on every payment** | All debits/deposits/transfers need the PIN (after the face check for ₹5,000+). |
| **PIN lockout** | 3 wrong PINs lock the PIN for 30 min. Counters are in the database, so clearing cookies or switching browser does not reset them. Reset needs the account password. |
| **Account lockout** | 5 wrong passwords lock the account for 15 min (persistent, independent of IP). |
| **Statement PDF** | Needs a fresh PIN each time (it contains the balance). |
| **Idle auto-logout** | 5 minutes of inactivity (`IDLE_TIMEOUT_SECONDS`), enforced on the server and in the browser. |
| **Daily debit limit** | ₹1,00,000 per day (`DAILY_DEBIT_LIMIT`), like UPI. |
| **Per-transaction limits** | ₹1,00,000 for most services (`MAX_TX_AMOUNT`); **IMPS allows up to ₹5,00,000** per transaction (`IMPS_LIMIT`), like real IMPS. |
| **Deposit / withdrawal mobile number** | Deposit and withdrawal (on both the Deposit/Withdraw and Pay & Recharge pages) need a 10-digit mobile number. It is shown on the approval screen and saved in the transaction description. |
| **Browser hardening** | Content-Security-Policy, `X-Frame-Options: DENY`, `no-store` caching on every page, `nosniff`, no referrer. |
| **Security centre** (`/security`) | Change PIN, forgot-PIN reset, change password, last login, recent security events. |
| **Older accounts** | Users created before this update are forced to create a PIN (password required) on next login. |

**Limits work in layers:** the per-transaction limit (₹5,00,000 for IMPS, ₹1,00,000 for others) is checked first, then the daily debit limit, then the demo fraud rule that holds debits of ₹20,000 or more. Raising the IMPS limit alone does not let a large IMPS complete; to demo a big IMPS, also raise `DAILY_DEBIT_LIMIT` and change the threshold in `services/fraud_detection.py`.

**Honest limits:** a 6-digit PIN has only 1,000,000 combinations, so the lockout is what protects it. This is a simulation: no real device binding, SIM binding, SMS, or bank-grade fraud engine.

## Face security (how it really works)
1. **Enrol** (Face Security page): consent box → 8 guided frames (straight, slightly left, slightly right). The server detects exactly one face per frame, turns it into a 128-number embedding with dlib's pretrained model (via `dlib-bin`, no C++ compiler needed), checks the frames agree with each other, and stores **only the embeddings** in `face_templates`. No photo is saved anywhere.
2. **Login**: after a correct password, enrolled users are *not* logged in yet. They must pass a face check on `/face/login`. Admin accounts use password only (demo).
3. **Payments**: an enrolled user's debit of `FACE_TX_THRESHOLD` (default ₹5,000) or more goes **face check → PIN → daily-limit & fraud rules**. Smaller payments use PIN only.
4. **Liveness**: every check issues a one-time random challenge (turn to YOUR left / right). The server requires a front-facing frame followed by a frame turned the requested way, and *every* frame must match the enrolled face (threshold 0.50). A still photo cannot turn its head.
5. **Safeguards**: 90-second one-time challenges, 5 failed attempts cancel the sign-in, CSRF-protected endpoints, audit log of every enrol/pass/fail/delete, users can delete their own data (password required), admins can reset a user's face data.

**Honest limits (say this in your viva):** this stops photo spoofing, but not video replay, 3-D masks or deepfakes, and it is not certified biometrics. Head-turn thresholds were tuned from landmark geometry and unit-tested with scripted poses; test with your own camera/lighting and adjust `FRONT_RANGE` / `TURN_DELTA` in `services/face_service.py` if turns are too easy or too hard to pass. Use good light and keep only one face in view.

**If the camera fails during a demo:** start the app with `FACE_FALLBACK=1` (PowerShell: `$env:FACE_FALLBACK=1; python app.py`). A bypass button then appears on the face screens, and every use is written to the audit log. Leave it off otherwise because it bypasses the face factor.

**Settings** (environment variables): `FACE_TX_THRESHOLD` (default 5000), `FACE_FALLBACK` (default 0), `SECRET_KEY`, `BANKING_DATABASE`, `COOKIE_SECURE`.

## Also fixed in this version
- CSRF protection on every POST form and JSON endpoint.
- Login lockout after 5 wrong passwords in 5 minutes (per IP + email).
- Stable session key saved in `instance/secret_key` (sessions no longer reset on every restart).
- Voice command bug: a spoken mobile number was being read as the payment amount.
- Admin "successful volume" no longer double-counts transfers.
- Duplicate OTP code paths merged; failed/held payments now clear the pending state; held payments are audit-logged.
- Proper email format check at registration.

## Main modules
- `app.py`: Flask routes and sessions
- `database.py`: SQLite schema and demo admin setup
- `services/banking_service.py`: account operations and transfer transactions
- `services/fraud_detection.py`: transparent demonstration rules
- `services/statement_service.py`: PDF statement generation
- `templates/`: server-rendered pages
- `services/face_service.py`: face detection, matching and liveness decision
- `static/js/voice.js`: voice command parsing and spoken response
- `static/js/face.js`: camera capture and the guided enrol / verify steps
- `tests/`: automated tests

## Security and payment limitations
This project does not send SMS and does not connect to UPI, banks, telecom operators, electricity boards, or real QR payment rails. Recharge, bills and QR payments are simulated records. Never enter real bank passwords, OTPs, card data or account credentials.

## Limitations and next steps
This is an academic simulation, not production banking software. The source has been syntax-checked, but full Flask/browser integration tests must be run on a machine with dependencies installed. A production system needs professional security review, secure key management, robust ledger accounting, monitoring, certified biometric authentication, and compliant integration with a licensed financial institution.


## Architecture coverage checklist

| Architecture block | Current implementation |
|---|---|
| Speech recognition / voice response | Browser Web Speech API + speech synthesis (browser support varies) |
| Intent detection / command routing | Client-side command rules; payment commands prefill forms and require manual review |
| Password authentication | Werkzeug password hashing and Flask session login |
| Face authentication | Server-side face matching (dlib embeddings) + random head-turn liveness; used at login and for large debits |
| Payment approval | 6-digit PIN (hashed, server-side lockout) |
| Risk scoring / fraud detection | Explainable threshold rules; not a trained ML model |
| Device detection / duplicate detection | Not implemented as production-grade modules |
| Banking services | Simulated deposits, withdrawals, transfers, recharge, bill and QR records |
| Data layer | SQLite users, accounts, transactions and audit logs |
| Statement / admin dashboard | PDF statement endpoint and demo admin analytics |

## Test and health checks

Install dependencies with `pip install -r requirements.txt`, then run `python -m unittest discover -s tests -v` (78 Python tests; the 22 JavaScript tests run with `node --test tests/js/voice_guide.test.js tests/js/voice_flow.test.js`). The photo-based face tests need `pip install -r requirements-dev.txt` (scikit-image supplies a sample photo); without it they are skipped. The app itself does not need it. Once the app is running locally, `http://127.0.0.1:5000/health` returns a non-sensitive status response. Browser microphone/camera behaviour should be tested manually in Chrome or Edge.

## Security boundary

This code is an educational simulation, not a real financial product. Do not use real credentials or deploy it publicly as-is. Before any production use, add and independently review server-side OTP delivery and verification, transaction PIN enrollment, certified biometric matching with anti-spoofing (video/deepfake resistant), distributed rate limiting, idempotency/duplicate detection, device risk signals, a proper double-entry ledger, secrets management, monitoring, and integrations through authorised payment providers. The default admin account is for local demonstration only.

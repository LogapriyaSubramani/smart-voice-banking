import os
import re
import secrets
import time
from collections import defaultdict
from datetime import datetime
from functools import wraps
from io import BytesIO

from flask import (Flask, abort, flash, jsonify, redirect, render_template, request,
                   send_file, session, url_for)
from werkzeug.security import check_password_hash, generate_password_hash

from config import Config
from database import get_db, init_db
from services import face_service, security_service
from services.banking_service import create_transaction, get_account, list_transactions, transfer_funds, imps_transfer
from services.fraud_detection import check_transaction
from services.statement_service import create_statement_pdf

DEBIT_KINDS = {"withdraw", "transfer", "imps", "recharge", "electricity", "qrpay"}
ALL_KINDS = DEBIT_KINDS | {"deposit"}

app = Flask(__name__)
os.makedirs("instance", exist_ok=True)


def _stable_secret_key():
    """Use SECRET_KEY if set, otherwise persist a random key so sessions survive restarts."""
    if os.environ.get("SECRET_KEY"):
        return os.environ["SECRET_KEY"]
    path = os.path.join("instance", "secret_key")
    try:
        with open(path) as fh:
            key = fh.read().strip()
            if key:
                return key
    except OSError:
        pass
    key = secrets.token_hex(32)
    with open(path, "w") as fh:
        fh.write(key)
    try:
        os.chmod(path, 0o600)   # owner-only (no effect on Windows)
    except OSError:
        pass
    return key


app.config["SECRET_KEY"] = _stable_secret_key()
app.config["DATABASE"] = Config.DATABASE
app.config["SESSION_COOKIE_HTTPONLY"] = True
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
app.config["SESSION_COOKIE_SECURE"] = Config.COOKIE_SECURE
app.config["MAX_CONTENT_LENGTH"] = 4 * 1024 * 1024  # face frames are sent as JSON
init_db(app.config["DATABASE"])

_failed_logins = defaultdict(list)


# --------------------------------------------------------------------------- helpers
def db_path():
    return app.config["DATABASE"]


def csrf_token():
    if "csrf_token" not in session:
        session["csrf_token"] = secrets.token_hex(16)
    return session["csrf_token"]


PIN_EXEMPT = {"pin_setup", "logout", "static", "health", "index", "login", "register"}


def _wants_json():
    return request.path.startswith("/api/") or request.is_json or request.path.startswith("/face/")


@app.before_request
def security_gate():
    """Runs before every request: idle auto-logout, CSRF, and 'you must have a PIN'."""
    if request.endpoint == "static":
        return None
    now = time.time()
    if "user_id" in session:
        if now - float(session.get("last_seen", now)) > Config.IDLE_TIMEOUT_SECONDS:
            session.clear()
            if _wants_json():
                return jsonify(ok=False, message="Logged out after inactivity.", redirect=url_for("login")), 401
            flash("You were logged out after inactivity to keep your account safe.", "warning")
            return redirect(url_for("login"))
        session["last_seen"] = now
    if request.method in ("POST", "PUT", "PATCH", "DELETE"):
        sent = request.form.get("csrf_token") or request.headers.get("X-CSRF-Token", "")
        expected = session.get("csrf_token", "")
        if not expected or not secrets.compare_digest(sent, expected):
            abort(400)
    # Customers must have a PIN before they can use anything (older accounts are migrated here).
    if ("user_id" in session and session.get("role") != "admin" and not session.get("pin_set")
            and request.endpoint not in PIN_EXEMPT):
        if _wants_json():
            return jsonify(ok=False, message="Set your PIN first.", redirect=url_for("pin_setup")), 403
        return redirect(url_for("pin_setup"))
    return None


CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
       "font-src https://fonts.gstatic.com; "
       "img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; "
       "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'")


@app.after_request
def add_security_headers(resp):
    resp.headers.setdefault("Content-Security-Policy", CSP)
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("X-Frame-Options", "DENY")
    resp.headers.setdefault("Referrer-Policy", "no-referrer")
    resp.headers.setdefault("Permissions-Policy", "camera=(self), microphone=(self), geolocation=()")
    if request.endpoint != "static":
        # Never let the browser (or its Back button) keep a copy of banking pages.
        resp.headers["Cache-Control"] = "no-store, max-age=0"
        resp.headers["Pragma"] = "no-cache"
    return resp


def login_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        if "user_id" not in session:
            flash("Please log in to continue.", "warning")
            return redirect(url_for("login"))
        return view(*args, **kwargs)
    return wrapped


def admin_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        if "user_id" not in session:
            return redirect(url_for("login"))
        if session.get("role") != "admin":
            abort(403)
        return view(*args, **kwargs)
    return wrapped


@app.context_processor
def inject_globals():
    return {"current_year": datetime.now().year, "csrf_token": csrf_token, "Config": Config}


@app.template_filter("mask_account")
def inr(amount):
    """Indian digit grouping: 500000 -> ₹5,00,000."""
    s = str(int(round(float(amount))))
    if len(s) > 3:
        head, tail, parts = s[:-3], s[-3:], []
        while len(head) > 2:
            parts.insert(0, head[-2:]); head = head[:-2]
        if head:
            parts.insert(0, head)
        s = ",".join(parts + [tail])
    return "₹" + s


app.jinja_env.filters["inr"] = inr


def tx_limit(kind):
    """Largest amount allowed in ONE transaction: IMPS has its own, higher limit."""
    return Config.IMPS_LIMIT if kind == "imps" else Config.MAX_TX_AMOUNT


def clean_mobile(value):
    return re.sub(r"\D", "", value or "")[:10]


def mask_account(number):
    number = str(number or "")
    return f"{number[:3]}••••{number[-4:]}" if len(number) > 7 else "••••"


def audit(user_id, action, details=""):
    db = get_db(db_path())
    try:
        db.execute("INSERT INTO audit_logs(user_id,action,details) VALUES(?,?,?)", (user_id, action, details))
        db.commit()
    finally:
        db.close()


def get_face_template(user_id):
    db = get_db(db_path())
    row = db.execute("SELECT encodings FROM face_templates WHERE user_id=?", (user_id,)).fetchone()
    db.close()
    return row["encodings"] if row else None


def start_session(user):
    session.clear()
    session["user_id"] = user["id"]
    session["name"] = user["name"]
    session["role"] = user["role"]
    session["last_seen"] = time.time()
    session["pin_set"] = user["role"] == "admin" or security_service.pin_is_set(db_path(), user["id"])
    security_service.record_login(db_path(), user["id"])


def get_user(user_id):
    db = get_db(db_path())
    row = db.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
    db.close()
    return row


def password_problem(password):
    if len(password) < 8:
        return "Password must be at least 8 characters."
    if not re.search(r"[A-Za-z]", password) or not re.search(r"\d", password):
        return "Password must contain at least one letter and one number."
    return ""


def start_pending(pending):
    """Store a transaction that is waiting for the user's PIN (and face, if required)."""
    pending["id"] = secrets.token_hex(8)
    pending["created"] = time.time()
    session["pending_tx"] = pending
    session.pop("face_tx_ok", None)
    session.pop("face_attempts", None)


def clear_pending():
    for key in ("pending_tx", "face_tx_ok", "face_challenge"):
        session.pop(key, None)


def check_pin(purpose):
    """Verify the PIN posted with this request. Returns (ok, message, locked) and audits failures."""
    pin = request.form.get("pin", "") or (request.get_json(silent=True) or {}).get("pin", "")
    ok, message, locked = security_service.verify_pin(db_path(), app.config["SECRET_KEY"],
                                                      session["user_id"], str(pin))
    if not ok:
        audit(session["user_id"], "PIN_LOCKED" if locked else "PIN_FAIL", purpose)
    return ok, message, locked


def face_required_for(pending):
    return (face_service.FACE_AVAILABLE
            and pending["kind"] in DEBIT_KINDS
            and float(pending["amount"]) >= Config.FACE_TX_THRESHOLD
            and bool(get_face_template(session["user_id"])))


# --------------------------------------------------------------------------- public pages / auth
@app.route("/")
def index():
    if "user_id" in session:
        return redirect(url_for("dashboard"))
    return render_template("index.html")


@app.route("/register", methods=["GET", "POST"])
def register():
    if request.method == "POST":
        name = request.form.get("name", "").strip()
        email = request.form.get("email", "").strip().lower()
        password = request.form.get("password", "")
        mobile = re.sub(r"\D", "", request.form.get("mobile", ""))
        pin, pin_confirm = request.form.get("pin", ""), request.form.get("pin_confirm", "")
        if not name or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email) or len(mobile) != 10:
            flash("Enter your name, a valid email and a 10-digit mobile number.", "danger")
            return render_template("register.html")
        problem = password_problem(password) or security_service.weak_reason(pin, mobile)
        if not problem and pin != pin_confirm:
            problem = "The two PIN entries do not match."
        if not problem and pin in password:
            problem = "Your password must not contain your PIN."
        if problem:
            flash(problem, "danger")
            return render_template("register.html")
        db = get_db(db_path())
        try:
            cur = db.execute("INSERT INTO users(name,email,mobile,password_hash,role) VALUES(?,?,?,?,?)",
                             (name, email, mobile, generate_password_hash(password), "user"))
            user_id = cur.lastrowid
            db.execute("UPDATE users SET pin_hash=? WHERE id=?",
                       (security_service.hash_pin(app.config["SECRET_KEY"], user_id, pin), user_id))
            db.execute("INSERT INTO accounts(user_id, account_number, balance) VALUES(?,?,?)",
                       (user_id, f"SVB{user_id:08d}", 10000.00))
            db.commit()
            db.close()
            audit(user_id, "PIN_SET", "PIN created at registration")
            flash("Registration successful. Log in, then enrol your face under Face Security. "
                  "A demo account with ₹10,000 was created.", "success")
            return redirect(url_for("login"))
        except Exception:
            db.rollback()
            flash("That email may already be registered. Try logging in or use another email.", "danger")
        finally:
            db.close()
    return render_template("register.html")


@app.route("/login", methods=["GET", "POST"])
def login():
    if request.method == "POST":
        email = request.form.get("email", "").strip().lower()
        password = request.form.get("password", "")
        bucket = (request.remote_addr, email)
        now = time.time()
        _failed_logins[bucket] = [t for t in _failed_logins[bucket] if now - t < Config.LOGIN_WINDOW_SECONDS]
        if len(_failed_logins[bucket]) >= Config.LOGIN_MAX_FAILS:
            flash("Too many failed attempts. Please wait a few minutes and try again.", "danger")
            return render_template("login.html"), 429
        db = get_db(db_path())
        user = db.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
        db.close()
        if user and user["login_locked_until"] > now:
            flash("Too many failed attempts. Please wait a few minutes and try again.", "danger")
            return render_template("login.html"), 429
        if user and check_password_hash(user["password_hash"], password):
            _failed_logins.pop(bucket, None)
            # Second factor: enrolled customers must pass a face check before the session starts.
            if user["role"] != "admin" and face_service.FACE_AVAILABLE and get_face_template(user["id"]):
                session.clear()
                session["face_pending"] = {"id": user["id"], "name": user["name"], "role": user["role"], "t": now}
                return redirect(url_for("face_login"))
            start_session(user)
            audit(user["id"], "LOGIN", "password")
            flash(f"Welcome back, {user['name']}!", "success")
            return redirect(url_for("admin_dashboard" if user["role"] == "admin" else "dashboard"))
        _failed_logins[bucket].append(now)
        if user:  # persistent, per-account counter (cannot be dodged by changing IP or clearing cookies)
            fails = user["login_failed"] + 1
            locked_until = now + Config.ACCOUNT_LOCK_SECONDS if fails >= Config.ACCOUNT_LOCK_FAILS else 0
            db = get_db(db_path())
            db.execute("UPDATE users SET login_failed=?, login_locked_until=? WHERE id=?",
                       (0 if locked_until else fails, locked_until, user["id"]))
            db.commit()
            db.close()
            audit(user["id"], "LOGIN_LOCKED" if locked_until else "LOGIN_FAIL", request.remote_addr or "")
        flash("Invalid email or password.", "danger")
    return render_template("login.html")


@app.route("/logout")
def logout():
    session.clear()
    flash("You have been logged out.", "info")
    return redirect(url_for("index"))


# --------------------------------------------------------------------------- banking pages
@app.route("/dashboard")
@login_required
def dashboard():
    account = get_account(db_path(), session["user_id"])
    transactions = list_transactions(db_path(), session["user_id"], limit=6)
    user = get_user(session["user_id"])
    return render_template("dashboard.html", account=account, transactions=transactions,
                           prev_login=user["prev_login"] if user else "",
                           face_enrolled=bool(get_face_template(session["user_id"])),
                           face_available=face_service.FACE_AVAILABLE)


@app.route("/voice")
@login_required
def voice():
    return render_template("voice_assistant.html", account=get_account(db_path(), session["user_id"]))


@app.route("/transactions")
@login_required
def transactions():
    rows = list_transactions(db_path(), session["user_id"], limit=100)
    return render_template("transactions.html", transactions=rows)


@app.route("/payments", methods=["GET", "POST"])
@login_required
def payments():
    account = get_account(db_path(), session["user_id"])
    if request.method == "POST":
        action = request.form.get("action")
        try:
            amount = round(float(request.form.get("amount", "0")), 2)
        except ValueError:
            amount = 0
        description = request.form.get("description", "").strip()[:100]
        mobile = clean_mobile(request.form.get("mobile", ""))
        if action not in ("deposit", "withdraw") or amount <= 0 or amount > Config.MAX_TX_AMOUNT:
            flash(f"Enter a valid amount (up to {inr(Config.MAX_TX_AMOUNT)}) and operation.", "danger")
        elif len(mobile) != 10:
            flash("Enter a valid 10-digit mobile number for this deposit or withdrawal.", "danger")
        elif action == "withdraw" and amount > account["balance"]:
            flash("Insufficient demo balance.", "danger")
        else:
            base = "Demo deposit" if action == "deposit" else "Demo withdrawal"
            tail = f" · mobile {mobile}"
            label = base + tail
            start_pending({"kind": action, "amount": amount, "description": (description or base)[:100 - len(tail)] + tail,
                           "recipient": "", "mobile": mobile, "consumer": "", "operator": "", "label": label})
            return redirect(url_for("authorize"))
    return render_template("payments.html", account=get_account(db_path(), session["user_id"]),
                           max_tx=Config.MAX_TX_AMOUNT)


@app.route("/transfer", methods=["POST"])
@login_required
def transfer():
    recipient = request.form.get("recipient", "").strip().lower()
    description = request.form.get("description", "Demo transfer").strip()[:100]
    try:
        amount = round(float(request.form.get("amount", "0")), 2)
    except ValueError:
        amount = 0
    account = get_account(db_path(), session["user_id"])
    if not recipient or amount <= 0 or amount > Config.MAX_TX_AMOUNT:
        flash("Enter a recipient email and valid amount.", "danger")
        return redirect(url_for("dashboard"))
    if amount > account["balance"]:
        flash("Insufficient demo balance.", "danger")
        return redirect(url_for("dashboard"))
    start_pending({"kind": "transfer", "amount": amount, "description": description or "Demo transfer",
                   "recipient": recipient, "label": f"Demo transfer to {recipient}",
                   "mobile": "", "consumer": "", "operator": ""})
    return redirect(url_for("authorize"))


@app.route("/services", methods=["GET", "POST"])
@login_required
def services():
    if request.method == "POST":
        kind = request.form.get("kind", "").strip().lower()
        try:
            amount = round(float(request.form.get("amount", "0")), 2)
        except ValueError:
            amount = 0
        mobile = clean_mobile(request.form.get("mobile", ""))
        recipient = request.form.get("recipient", "").strip().lower()
        consumer = request.form.get("consumer", "").strip()[:40]
        operator = request.form.get("operator", "").strip()[:40]
        description = request.form.get("description", "").strip()[:100]
        beneficiary_account = re.sub(r"[^A-Za-z0-9]", "", request.form.get("beneficiary_account", "")).upper()[:18]
        ifsc = request.form.get("ifsc", "").strip().upper()[:11]
        if kind not in ALL_KINDS or amount <= 0 or amount > tx_limit(kind):
            flash(f"Choose a service and enter an amount between ₹1 and {inr(tx_limit(kind))}.", "danger")
            return redirect(url_for("services"))
        if kind == "recharge" and len(mobile) != 10:
            flash("Enter a valid 10-digit demo mobile number.", "danger")
            return redirect(url_for("services"))
        if kind in ("deposit", "withdraw") and len(mobile) != 10:
            flash("Enter a valid 10-digit mobile number for this deposit or withdrawal.", "danger")
            return redirect(url_for("services"))
        if kind == "electricity" and not consumer:
            flash("Enter the demo electricity consumer number.", "danger")
            return redirect(url_for("services"))
        if kind == "transfer" and not recipient:
            flash("Enter the recipient's registered demo email.", "danger")
            return redirect(url_for("services"))
        if kind == "imps":
            if not 8 <= len(beneficiary_account) <= 18:
                flash("Enter the beneficiary account number (8 to 18 characters, e.g. SVB00000002).", "danger")
                return redirect(url_for("services"))
            if not re.fullmatch(r"[A-Z]{4}0[A-Z0-9]{6}", ifsc):
                flash("Enter a valid 11-character IFSC code (example: SBIN0001234).", "danger")
                return redirect(url_for("services"))
        account = get_account(db_path(), session["user_id"])
        if kind in DEBIT_KINDS and amount > account["balance"]:
            flash("Insufficient demo balance.", "danger")
            return redirect(url_for("services"))
        label = {"deposit": f"Demo deposit · mobile {mobile}", "withdraw": f"Demo withdrawal · mobile {mobile}",
                 "transfer": f"Demo transfer to {recipient}",
                 "imps": f"Demo IMPS to A/c {mask_account(beneficiary_account)} · {ifsc}",
                 "recharge": f"Mobile recharge {mobile} · {operator or 'operator not selected'}",
                 "electricity": f"Electricity bill · consumer {consumer}",
                 "qrpay": f"Demo QR payment · {description or 'merchant payment'}"}[kind]
        if kind in ("deposit", "withdraw"):
            tail = f" · mobile {mobile}"
            description = ((description or label.split(" · ")[0])[:100 - len(tail)]) + tail
        start_pending({"kind": kind, "amount": amount, "description": description or label, "mobile": mobile,
                       "recipient": recipient, "consumer": consumer, "operator": operator, "label": label,
                       "beneficiary_account": beneficiary_account, "ifsc": ifsc})
        return redirect(url_for("authorize"))
    voice_prefill = {"kind": request.args.get("kind", ""), "amount": request.args.get("amount", ""),
                     "mobile": request.args.get("mobile", ""), "beneficiary_account": ""}
    if voice_prefill["kind"] not in ALL_KINDS:
        voice_prefill["kind"] = ""
    return render_template("services.html", account=get_account(db_path(), session["user_id"]),
                           voice_prefill=voice_prefill, imps_limit=Config.IMPS_LIMIT, max_tx=Config.MAX_TX_AMOUNT)


@app.route("/authorize", methods=["GET", "POST"])
@login_required
def authorize():
    """Final approval of a pending payment: face (large amounts) then the user's PIN, like GPay."""
    pending = session.get("pending_tx")
    if not pending:
        flash("No pending transaction. Start a service first.", "warning")
        return redirect(url_for("services"))
    if time.time() - float(pending.get("created", 0)) > 300:
        clear_pending()
        flash("This payment request expired after 5 minutes. Please start it again.", "warning")
        return redirect(url_for("services"))
    # Step 1 for large debits by face-enrolled users: live face check before the PIN step.
    if face_required_for(pending) and session.get("face_tx_ok") != pending.get("id"):
        flash("This payment needs a face check first.", "info")
        return redirect(url_for("face_transaction"))
    if request.method == "POST":
        ok, message, locked = check_pin("payment")
        if not ok:
            if locked:
                clear_pending()
                flash(message, "danger")
                return redirect(url_for("dashboard"))
            flash(message, "danger")
            return redirect(url_for("authorize"))
        kind, amount = pending["kind"], float(pending["amount"])
        try:
            if kind in DEBIT_KINDS:
                used = security_service.daily_debit_total(db_path(), session["user_id"])
                if used + amount > Config.DAILY_DEBIT_LIMIT:
                    clear_pending()
                    audit(session["user_id"], "LIMIT", f"{kind} {amount:.2f} refused; used today {used:.2f}")
                    if amount > Config.DAILY_DEBIT_LIMIT:
                        flash(f"This amount is above your daily limit of {inr(Config.DAILY_DEBIT_LIMIT)}. "
                              "Choose a smaller amount.", "danger")
                    else:
                        flash(f"Daily limit of ₹{Config.DAILY_DEBIT_LIMIT:,.0f} reached. "
                              f"You have used ₹{used:,.2f} today.", "danger")
                    return redirect(url_for("services"))
            alert = check_transaction(amount, kind)
            if alert and kind in DEBIT_KINDS:
                clear_pending()
                audit(session["user_id"], "HELD", f"{kind} {amount:.2f}: {alert}")
                flash("Transaction held and not processed by demo fraud rules: " + alert, "warning")
                return redirect(url_for("services"))
            if kind == "transfer":
                result = transfer_funds(db_path(), session["user_id"], pending["recipient"], amount,
                                        pending["description"])
                if not result["ok"]:
                    raise ValueError(result["error"])
            elif kind == "imps":
                result = imps_transfer(db_path(), session["user_id"], pending["beneficiary_account"],
                                       pending["ifsc"], amount, pending["description"])
                if not result["ok"]:
                    raise ValueError(result["error"])
            elif kind == "deposit":
                create_transaction(db_path(), session["user_id"], "deposit", amount, pending["description"])
            else:
                db = get_db(db_path())
                try:
                    db.execute("BEGIN IMMEDIATE")
                    row = db.execute("SELECT balance FROM accounts WHERE user_id=?", (session["user_id"],)).fetchone()
                    if not row or row["balance"] < amount:
                        raise ValueError("Insufficient demo balance.")
                    db.execute("UPDATE accounts SET balance=balance-? WHERE user_id=?", (amount, session["user_id"]))
                    db.execute("INSERT INTO transactions(user_id,type,amount,description,status,note) VALUES(?,?,?,?,?,?)",
                               (session["user_id"], kind.upper(), amount, pending["label"], "SUCCESS",
                                "Simulated service; no real payment was made."))
                    verified = "PIN+face verified" if session.get("face_tx_ok") else "PIN verified"
                    db.execute("INSERT INTO audit_logs(user_id,action,details) VALUES(?,?,?)",
                               (session["user_id"], kind.upper(), f"{amount:.2f}; simulated; {verified}"))
                    db.commit()
                except Exception:
                    db.rollback()
                    raise
                finally:
                    db.close()
            clear_pending()
            flash(f"Demo {kind} completed for ₹{amount:,.2f}. No real money or bill payment was processed.", "success")
            return redirect(url_for("dashboard"))
        except Exception as exc:
            clear_pending()
            flash(str(exc), "danger")
            return redirect(url_for("services"))
    return render_template("pin_prompt.html", mode="payment", pending=pending,
                           face_done=session.get("face_tx_ok") == pending.get("id"),
                           pin_locked=security_service.pin_lock_state(db_path(), session["user_id"]))


# --------------------------------------------------------------------------- PIN, balance & security centre
@app.route("/api/balance", methods=["POST"])
def api_balance():
    """Balance is only ever sent after a correct PIN, and is never put in the page HTML."""
    if "user_id" not in session:
        return jsonify(ok=False, message="Please log in.", redirect=url_for("login")), 401
    ok, message, locked = check_pin("balance")
    if not ok:
        return jsonify(ok=False, message=message, locked=locked), (423 if locked else 403)
    account = get_account(db_path(), session["user_id"])
    if not account:
        return jsonify(ok=False, message="No account."), 400
    audit(session["user_id"], "BALANCE_VIEW", "PIN verified")
    return jsonify(ok=True, balance=f"₹{account['balance']:,.2f}", hide_after=Config.BALANCE_REVEAL_SECONDS)


@app.route("/pin/setup", methods=["GET", "POST"])
@login_required
def pin_setup():
    """One-time PIN creation for accounts made before PINs existed. Needs the account password."""
    if session.get("pin_set"):
        return redirect(url_for("security"))
    if request.method == "POST":
        user = get_user(session["user_id"])
        pin, confirm = request.form.get("pin", ""), request.form.get("pin_confirm", "")
        problem = ""
        if not check_password_hash(user["password_hash"], request.form.get("password", "")):
            problem = "Password is incorrect."
        else:
            problem = security_service.weak_reason(pin, user["mobile"])
            if not problem and pin != confirm:
                problem = "The two PIN entries do not match."
        if problem:
            flash(problem, "danger")
        else:
            security_service.set_pin(db_path(), app.config["SECRET_KEY"], user["id"], pin)
            session["pin_set"] = True
            audit(user["id"], "PIN_SET", "PIN created for existing account")
            flash("Your PIN is set. You will need it to view balance and approve payments.", "success")
            return redirect(url_for("dashboard"))
    return render_template("pin_form.html", mode="setup")


@app.route("/security")
@login_required
def security():
    user = get_user(session["user_id"])
    db = get_db(db_path())
    events = db.execute("""SELECT action, details, created_at FROM audit_logs WHERE user_id=? AND action IN
                           ('LOGIN','LOGIN_FAIL','LOGIN_LOCKED','PIN_SET','PIN_CHANGE','PIN_RESET','PIN_FAIL',
                            'PIN_LOCKED','PASSWORD_CHANGE','BALANCE_VIEW','LIMIT','FACE_ENROLL','FACE_OK',
                            'FACE_FAIL','FACE_DELETE') ORDER BY id DESC LIMIT 15""",
                        (session["user_id"],)).fetchall()
    db.close()
    return render_template("security.html", user=user, events=events,
                           face_enrolled=bool(get_face_template(session["user_id"])),
                           face_available=face_service.FACE_AVAILABLE,
                           pin_locked=security_service.pin_lock_state(db_path(), session["user_id"]),
                           used_today=security_service.daily_debit_total(db_path(), session["user_id"]))


@app.route("/security/change-pin", methods=["POST"])
@login_required
def change_pin():
    user = get_user(session["user_id"])
    new_pin, confirm = request.form.get("new_pin", ""), request.form.get("new_pin_confirm", "")
    problem = security_service.weak_reason(new_pin, user["mobile"])
    if not problem and new_pin != confirm:
        problem = "The two new PIN entries do not match."
    if problem:
        flash(problem, "danger")
        return redirect(url_for("security"))
    ok, message, _ = security_service.verify_pin(db_path(), app.config["SECRET_KEY"], user["id"],
                                                 request.form.get("pin", ""))
    if not ok:
        audit(user["id"], "PIN_FAIL", "change PIN")
        flash(message, "danger")
        return redirect(url_for("security"))
    security_service.set_pin(db_path(), app.config["SECRET_KEY"], user["id"], new_pin)
    audit(user["id"], "PIN_CHANGE", "PIN changed with current PIN")
    flash("PIN changed.", "success")
    return redirect(url_for("security"))


@app.route("/security/reset-pin", methods=["POST"])
@login_required
def reset_pin():
    """Forgot PIN: re-prove identity with the account password, then choose a new PIN."""
    user = get_user(session["user_id"])
    new_pin, confirm = request.form.get("new_pin", ""), request.form.get("new_pin_confirm", "")
    if not check_password_hash(user["password_hash"], request.form.get("password", "")):
        audit(user["id"], "PIN_FAIL", "reset PIN: wrong password")
        flash("Password incorrect. PIN was not reset.", "danger")
        return redirect(url_for("security"))
    problem = security_service.weak_reason(new_pin, user["mobile"])
    if not problem and new_pin != confirm:
        problem = "The two new PIN entries do not match."
    if problem:
        flash(problem, "danger")
        return redirect(url_for("security"))
    security_service.set_pin(db_path(), app.config["SECRET_KEY"], user["id"], new_pin)
    audit(user["id"], "PIN_RESET", "PIN reset with account password")
    flash("PIN reset. Any lock on your PIN has been cleared.", "success")
    return redirect(url_for("security"))


@app.route("/security/change-password", methods=["POST"])
@login_required
def change_password():
    user = get_user(session["user_id"])
    new = request.form.get("new_password", "")
    if not check_password_hash(user["password_hash"], request.form.get("password", "")):
        audit(user["id"], "LOGIN_FAIL", "change password: wrong current password")
        flash("Current password is incorrect.", "danger")
        return redirect(url_for("security"))
    problem = password_problem(new)
    if not problem and new != request.form.get("new_password_confirm", ""):
        problem = "The two new password entries do not match."
    if problem:
        flash(problem, "danger")
        return redirect(url_for("security"))
    db = get_db(db_path())
    db.execute("UPDATE users SET password_hash=? WHERE id=?", (generate_password_hash(new), user["id"]))
    db.commit()
    db.close()
    audit(user["id"], "PASSWORD_CHANGE", "password changed")
    flash("Password changed.", "success")
    return redirect(url_for("security"))


@app.route("/statement/auth", methods=["GET", "POST"])
@login_required
def statement_auth():
    """A statement shows the balance, so it needs a fresh PIN each time."""
    if request.method == "POST":
        ok, message, _ = check_pin("statement")
        if not ok:
            flash(message, "danger")
            return redirect(url_for("statement_auth"))
        session["statement_ok"] = time.time()
        return redirect(url_for("statement_pdf"))
    return render_template("pin_prompt.html", mode="statement",
                           pin_locked=security_service.pin_lock_state(db_path(), session["user_id"]))


# --------------------------------------------------------------------------- face security
def _face_page(mode, **extra):
    return render_template("face_verification.html", mode=mode, face_available=face_service.FACE_AVAILABLE,
                           fallback=Config.FACE_FALLBACK, face_threshold=Config.FACE_TX_THRESHOLD, **extra)


@app.route("/face-verification")
@login_required
def face_verification():
    return _face_page("manage", enrolled=bool(get_face_template(session["user_id"])))


@app.route("/face/login")
def face_login():
    pending = session.get("face_pending")
    if not pending or time.time() - pending["t"] > 300:
        session.pop("face_pending", None)
        flash("Face check expired. Please log in again.", "warning")
        return redirect(url_for("login"))
    return _face_page("login", enrolled=True, who=pending["name"])


@app.route("/face/transaction")
@login_required
def face_transaction():
    pending = session.get("pending_tx")
    if not pending:
        return redirect(url_for("services"))
    return _face_page("transaction", enrolled=True, pending=pending)


def _face_subject(purpose):
    """Return the user id a face request applies to, or None if not allowed."""
    if purpose == "login":
        pending = session.get("face_pending")
        return pending["id"] if pending and time.time() - pending["t"] <= 300 else None
    return session.get("user_id")


@app.route("/face/challenge")
def face_challenge():
    purpose = request.args.get("purpose", "test")
    if purpose not in ("login", "transaction", "test") or _face_subject(purpose) is None:
        return jsonify(ok=False, message="Not allowed."), 403
    challenge = face_service.new_challenge()
    session["face_challenge"] = challenge
    return jsonify(ok=True, nonce=challenge["nonce"], direction=challenge["direction"])


@app.route("/face/enroll", methods=["POST"])
@login_required
def face_enroll():
    data = request.get_json(silent=True) or {}
    if not data.get("consent"):
        return jsonify(ok=False, message="Please tick the consent box first."), 400
    if not face_service.FACE_AVAILABLE:
        return jsonify(ok=False, message="Face library is not installed on the server."), 503
    try:
        encodings = face_service.enroll(data.get("frames") or [])
    except face_service.FaceError as exc:
        return jsonify(ok=False, message=str(exc)), 400
    db = get_db(db_path())
    try:
        db.execute("INSERT INTO face_templates(user_id,encodings) VALUES(?,?) "
                   "ON CONFLICT(user_id) DO UPDATE SET encodings=excluded.encodings, created_at=CURRENT_TIMESTAMP",
                   (session["user_id"], encodings))
        db.commit()
    finally:
        db.close()
    audit(session["user_id"], "FACE_ENROLL", "template stored (embeddings only, no images)")
    return jsonify(ok=True, message="Face enrolled. It will now be required at login and for large payments.")


@app.route("/face/verify", methods=["POST"])
def face_verify():
    data = request.get_json(silent=True) or {}
    purpose = data.get("purpose", "test")
    if purpose not in ("login", "transaction", "test"):
        return jsonify(ok=False, message="Not allowed."), 403
    user_id = _face_subject(purpose)
    if user_id is None:
        return jsonify(ok=False, message="Session expired. Please log in again.", redirect=url_for("login")), 403
    challenge = session.pop("face_challenge", None)  # one use only
    if (not challenge or challenge["nonce"] != data.get("nonce")
            or time.time() - challenge["issued"] > face_service.CHALLENGE_TTL):
        return jsonify(ok=False, message="The head-turn challenge expired. Please try again."), 400
    attempts = int(session.get("face_attempts", 0))
    if attempts >= Config.FACE_MAX_ATTEMPTS:
        session.pop("face_pending", None)
        return jsonify(ok=False, message="Too many failed face checks. Please log in again.",
                       redirect=url_for("login")), 429
    template = get_face_template(user_id)
    if not template:
        return jsonify(ok=False, message="No face is enrolled for this account."), 400
    try:
        ok, message = face_service.verify(template, data.get("frames") or [], challenge)
    except face_service.FaceError as exc:
        return jsonify(ok=False, message=str(exc)), 400
    if not ok:
        session["face_attempts"] = attempts + 1
        audit(user_id, "FACE_FAIL", f"{purpose}: {message}")
        left = Config.FACE_MAX_ATTEMPTS - attempts - 1
        return jsonify(ok=False, message=f"{message} ({left} attempts left)")
    session.pop("face_attempts", None)
    audit(user_id, "FACE_OK", purpose)
    if purpose == "login":
        pending = session["face_pending"]
        db = get_db(db_path())
        user = db.execute("SELECT * FROM users WHERE id=?", (pending["id"],)).fetchone()
        db.close()
        start_session(user)
        return jsonify(ok=True, message="Face verified. Logging you in…", redirect=url_for("dashboard"))
    if purpose == "transaction":
        pending_tx = session.get("pending_tx")
        if not pending_tx:
            return jsonify(ok=False, message="No pending transaction."), 400
        session["face_tx_ok"] = pending_tx["id"]
        return jsonify(ok=True, message="Face verified. Continue to PIN.", redirect=url_for("authorize"))
    return jsonify(ok=True, message="Face verified. Live check passed.")


@app.route("/face/fallback", methods=["POST"])
def face_fallback():
    """Demo-only bypass, disabled unless FACE_FALLBACK=1 is set."""
    if not Config.FACE_FALLBACK:
        abort(403)
    purpose = request.form.get("purpose")
    if purpose == "login" and session.get("face_pending"):
        pending = session["face_pending"]
        db = get_db(db_path())
        user = db.execute("SELECT * FROM users WHERE id=?", (pending["id"],)).fetchone()
        db.close()
        start_session(user)
        audit(user["id"], "FACE_BYPASS", "login fallback used")
        return redirect(url_for("dashboard"))
    if purpose == "transaction" and session.get("user_id") and session.get("pending_tx"):
        session["face_tx_ok"] = session["pending_tx"]["id"]
        audit(session["user_id"], "FACE_BYPASS", "transaction fallback used")
        return redirect(url_for("authorize"))
    abort(400)


@app.route("/face/delete", methods=["POST"])
@login_required
def face_delete():
    db = get_db(db_path())
    user = db.execute("SELECT password_hash FROM users WHERE id=?", (session["user_id"],)).fetchone()
    if not check_password_hash(user["password_hash"], request.form.get("password", "")):
        db.close()
        flash("Password incorrect. Face data was not removed.", "danger")
        return redirect(url_for("face_verification"))
    db.execute("DELETE FROM face_templates WHERE user_id=?", (session["user_id"],))
    db.commit()
    db.close()
    audit(session["user_id"], "FACE_DELETE", "user removed own face template")
    flash("Your face data has been deleted.", "success")
    return redirect(url_for("face_verification"))


# --------------------------------------------------------------------------- statement / admin
@app.route("/statement.pdf")
@login_required
def statement_pdf():
    if time.time() - float(session.pop("statement_ok", 0)) > Config.STATEMENT_AUTH_SECONDS:
        return redirect(url_for("statement_auth"))
    account = get_account(db_path(), session["user_id"])
    txns = list_transactions(db_path(), session["user_id"], limit=1000)
    pdf = create_statement_pdf(session.get("name", "Customer"), account, txns)
    return send_file(BytesIO(pdf), mimetype="application/pdf", as_attachment=True,
                     download_name="smart_voice_banking_statement.pdf")


@app.route("/admin")
@admin_required
def admin_dashboard():
    db = get_db(db_path())
    users = db.execute("""SELECT u.id,u.name,u.email,u.role,u.created_at,
                                 (f.user_id IS NOT NULL) AS face_enrolled
                          FROM users u LEFT JOIN face_templates f ON f.user_id=u.id ORDER BY u.id DESC""").fetchall()
    txns = db.execute("""SELECT t.*,u.name AS user_name,u.email FROM transactions t
                         JOIN users u ON u.id=t.user_id ORDER BY t.id DESC LIMIT 100""").fetchall()
    events = db.execute("""SELECT a.*,u.email FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id
                           WHERE a.action LIKE 'FACE%' ORDER BY a.id DESC LIMIT 15""").fetchall()
    stats = {
        "users": db.execute("SELECT COUNT(*) FROM users").fetchone()[0],
        "transactions": db.execute("SELECT COUNT(*) FROM transactions").fetchone()[0],
        "flagged": db.execute("SELECT COUNT(*) FROM transactions WHERE status='FLAGGED'").fetchone()[0],
        # TRANSFER_IN/IMPS_IN mirror the matching *_OUT row, so counting both would double the volume.
        "volume": db.execute("SELECT COALESCE(SUM(amount),0) FROM transactions "
                             "WHERE status='SUCCESS' AND type NOT IN ('TRANSFER_IN','IMPS_IN')").fetchone()[0],
        "face_users": db.execute("SELECT COUNT(*) FROM face_templates").fetchone()[0],
    }
    db.close()
    return render_template("admin_dashboard.html", users=users, transactions=txns, stats=stats, events=events)


@app.route("/admin/face-reset/<int:user_id>", methods=["POST"])
@admin_required
def admin_face_reset(user_id):
    db = get_db(db_path())
    db.execute("DELETE FROM face_templates WHERE user_id=?", (user_id,))
    db.commit()
    db.close()
    audit(session["user_id"], "FACE_RESET", f"admin reset face data for user #{user_id}")
    flash(f"Face data for user #{user_id} was reset.", "success")
    return redirect(url_for("admin_dashboard"))


@app.errorhandler(400)
def bad_request(_):
    return render_template("error.html", code=400,
                           message="Your session expired or the request was invalid. Go back and try again."), 400


@app.errorhandler(403)
def forbidden(_):
    return render_template("error.html", code=403, message="Access denied."), 403


@app.errorhandler(404)
def not_found(_):
    return render_template("error.html", code=404, message="The page you requested was not found."), 404


@app.route("/health")
def health():
    """Minimal local health endpoint for setup checks; exposes no account data."""
    return {"status": "ok", "application": "Smart Voice Banking", "mode": "simulation",
            "face_engine": face_service.FACE_AVAILABLE}, 200


if __name__ == "__main__":
    # Local academic demo only. Debug mode is intentionally disabled by default.
    app.run(host="127.0.0.1", port=int(os.environ.get("PORT", "5000")), debug=False)

"""PIN handling for the banking app (the equivalent of the UPI PIN in GPay).

Design notes
------------
* The PIN is NEVER stored. We store a salted scrypt hash (werkzeug) of
  HMAC-SHA256(server secret, "<user_id>:<pin>"). The HMAC "pepper" means a leaked
  database file alone is not enough to brute-force the 1,000,000 possible PINs.
* A 6-digit PIN is small, so the real protection is the SERVER-SIDE lockout:
  3 wrong PINs lock it for 30 minutes. The counters live in the database (not in the
  cookie), so deleting cookies or opening a new browser does not reset them.
"""
import hashlib
import hmac
import re
import time

from werkzeug.security import check_password_hash, generate_password_hash

from config import Config
from database import get_db


def _material(secret_key, user_id, pin):
    key = secret_key.encode() if isinstance(secret_key, str) else secret_key
    return hmac.new(key, f"{user_id}:{pin}".encode(), hashlib.sha256).hexdigest()


def hash_pin(secret_key, user_id, pin):
    return generate_password_hash(_material(secret_key, user_id, pin))


def format_ok(pin):
    return bool(re.fullmatch(rf"\d{{{Config.PIN_LENGTH}}}", pin or ""))


def weak_reason(pin, mobile=""):
    """Return a human reason if the PIN is too guessable, else ''."""
    if not format_ok(pin):
        return f"PIN must be exactly {Config.PIN_LENGTH} digits."
    if len(set(pin)) == 1:
        return "PIN cannot be the same digit repeated (like 111111)."
    digits = "0123456789"
    if pin in digits or pin in digits[::-1] or pin in (digits + digits):
        return "PIN cannot be a simple sequence (like 123456)."
    if len(set(pin[i:i + 2] for i in range(0, len(pin), 2))) == 1:
        return "PIN cannot be a repeating pattern (like 121212)."
    if mobile and len(mobile) >= Config.PIN_LENGTH and pin == mobile[-Config.PIN_LENGTH:]:
        return "PIN cannot be the last digits of your mobile number."
    return ""


def pin_is_set(database_path, user_id):
    db = get_db(database_path)
    row = db.execute("SELECT pin_hash FROM users WHERE id=?", (user_id,)).fetchone()
    db.close()
    return bool(row and row["pin_hash"])


def set_pin(database_path, secret_key, user_id, pin):
    db = get_db(database_path)
    try:
        db.execute("UPDATE users SET pin_hash=?, pin_failed=0, pin_locked_until=0 WHERE id=?",
                   (hash_pin(secret_key, user_id, pin), user_id))
        db.commit()
    finally:
        db.close()


def verify_pin(database_path, secret_key, user_id, pin):
    """Check a PIN with lockout. Returns (ok, message, locked).

    Counters are updated atomically in SQLite so parallel guesses cannot dodge the limit.
    """
    now = time.time()
    db = get_db(database_path)
    try:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT pin_hash, pin_failed, pin_locked_until FROM users WHERE id=?",
                         (user_id,)).fetchone()
        if not row or not row["pin_hash"]:
            db.rollback()
            return False, "Set your PIN first.", False
        if row["pin_locked_until"] > now:
            db.rollback()
            minutes = int((row["pin_locked_until"] - now) // 60) + 1
            return False, f"PIN locked for security. Try again in {minutes} minute(s), or reset it with your password.", True
        if format_ok(pin) and check_password_hash(row["pin_hash"], _material(secret_key, user_id, pin)):
            db.execute("UPDATE users SET pin_failed=0, pin_locked_until=0 WHERE id=?", (user_id,))
            db.commit()
            return True, "", False
        failed = row["pin_failed"] + 1
        if failed >= Config.PIN_MAX_FAILS:
            db.execute("UPDATE users SET pin_failed=0, pin_locked_until=? WHERE id=?",
                       (now + Config.PIN_LOCK_SECONDS, user_id))
            db.commit()
            minutes = Config.PIN_LOCK_SECONDS // 60
            return False, f"Too many wrong PINs. PIN locked for {minutes} minutes.", True
        db.execute("UPDATE users SET pin_failed=? WHERE id=?", (failed, user_id))
        db.commit()
        left = Config.PIN_MAX_FAILS - failed
        return False, f"Incorrect PIN. {left} attempt(s) left before it locks.", False
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def pin_lock_state(database_path, user_id):
    db = get_db(database_path)
    row = db.execute("SELECT pin_locked_until FROM users WHERE id=?", (user_id,)).fetchone()
    db.close()
    return bool(row and row["pin_locked_until"] > time.time())


def daily_debit_total(database_path, user_id):
    """Sum of successful debits since 00:00 UTC today (UPI-style daily cap)."""
    db = get_db(database_path)
    row = db.execute(
        "SELECT COALESCE(SUM(amount),0) FROM transactions WHERE user_id=? AND status='SUCCESS' "
        "AND type IN ('WITHDRAW','TRANSFER_OUT','IMPS_OUT','RECHARGE','ELECTRICITY','QRPAY') "
        "AND date(created_at)=date('now')", (user_id,)).fetchone()
    db.close()
    return float(row[0])


def record_login(database_path, user_id):
    """Remember this login and keep the previous one so the user can spot strangers."""
    db = get_db(database_path)
    try:
        db.execute("UPDATE users SET prev_login=last_login, last_login=datetime('now'), "
                   "login_failed=0, login_locked_until=0 WHERE id=?", (user_id,))
        db.commit()
    finally:
        db.close()

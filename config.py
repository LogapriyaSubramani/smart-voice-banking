import os


def _flag(name, default="0"):
    return os.environ.get(name, default) == "1"


class Config:
    """Central place for tunable settings (all can be overridden by env vars)."""
    DATABASE = os.environ.get("BANKING_DATABASE", "instance/banking.db")
    COOKIE_SECURE = _flag("COOKIE_SECURE")
    # Debits at or above this amount need a fresh face check (for enrolled users).
    FACE_TX_THRESHOLD = float(os.environ.get("FACE_TX_THRESHOLD", "5000"))
    # Demo escape hatch if a camera is broken. OFF by default because it
    # bypasses the face factor. Set FACE_FALLBACK=1 only for a stage demo.
    FACE_FALLBACK = _flag("FACE_FALLBACK")
    FACE_MAX_ATTEMPTS = 5
    LOGIN_MAX_FAILS = 5
    LOGIN_WINDOW_SECONDS = 300

    # ---- GPay-style security settings -------------------------------------
    PIN_LENGTH = 6
    PIN_MAX_FAILS = 3                 # wrong PINs before the PIN is locked
    PIN_LOCK_SECONDS = 30 * 60        # how long the PIN stays locked
    ACCOUNT_LOCK_FAILS = 5            # wrong passwords before the ACCOUNT is locked (persistent)
    ACCOUNT_LOCK_SECONDS = 15 * 60
    IDLE_TIMEOUT_SECONDS = int(os.environ.get("IDLE_TIMEOUT_SECONDS", "300"))   # auto-logout when idle
    BALANCE_REVEAL_SECONDS = 30       # balance auto-hides again after this long
    MAX_TX_AMOUNT = float(os.environ.get("MAX_TX_AMOUNT", "100000"))           # per transaction, most services (₹1 lakh)
    IMPS_LIMIT = float(os.environ.get("IMPS_LIMIT", "500000"))                 # per IMPS transaction (₹5 lakh, like real IMPS)
    DAILY_DEBIT_LIMIT = float(os.environ.get("DAILY_DEBIT_LIMIT", "100000"))    # like the UPI daily cap
    STATEMENT_AUTH_SECONDS = 60       # PIN check for a statement is valid this long, once

import sqlite3
from pathlib import Path

def get_db(database_path):
    db = sqlite3.connect(database_path)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    return db

def init_db(database_path):
    Path(database_path).parent.mkdir(parents=True, exist_ok=True)
    db = get_db(database_path)
    db.executescript("""
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        mobile TEXT NOT NULL DEFAULT '',
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'user',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS accounts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL UNIQUE,
        account_number TEXT NOT NULL UNIQUE,
        balance REAL NOT NULL DEFAULT 0 CHECK(balance >= 0),
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        type TEXT NOT NULL,
        amount REAL NOT NULL CHECK(amount > 0),
        description TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'SUCCESS',
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(user_id) REFERENCES users(id)
    );
    CREATE TABLE IF NOT EXISTS audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        action TEXT NOT NULL,
        details TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS face_templates (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL UNIQUE,
        encodings TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_transactions_user ON transactions(user_id, created_at);
    """)
    # Lightweight schema migration for existing local databases.
    user_columns = {row[1] for row in db.execute("PRAGMA table_info(users)").fetchall()}
    if "mobile" not in user_columns:
        db.execute("ALTER TABLE users ADD COLUMN mobile TEXT NOT NULL DEFAULT ''")
        db.commit()
    # Security columns (PIN, persistent lockouts, login history). Safe to re-run.
    security_columns = {
        "pin_hash": "TEXT NOT NULL DEFAULT ''",
        "pin_failed": "INTEGER NOT NULL DEFAULT 0",
        "pin_locked_until": "REAL NOT NULL DEFAULT 0",
        "login_failed": "INTEGER NOT NULL DEFAULT 0",
        "login_locked_until": "REAL NOT NULL DEFAULT 0",
        "last_login": "TEXT NOT NULL DEFAULT ''",
        "prev_login": "TEXT NOT NULL DEFAULT ''",
    }
    for column, ddl in security_columns.items():
        if column not in user_columns:
            db.execute(f"ALTER TABLE users ADD COLUMN {column} {ddl}")
    db.commit()
    # Demo administrator account; change/remove before any public deployment.
    from werkzeug.security import generate_password_hash
    admin = db.execute("SELECT id FROM users WHERE email=?", ("admin@smartbank.demo",)).fetchone()
    if not admin:
        cur = db.execute("INSERT INTO users(name,email,password_hash,role) VALUES(?,?,?,?)",
                         ("Demo Administrator", "admin@smartbank.demo",
                          generate_password_hash("Admin@12345"), "admin"))
        db.commit()
    db.close()

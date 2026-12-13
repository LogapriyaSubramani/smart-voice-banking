from database import get_db
from services.fraud_detection import check_transaction

def get_account(database_path, user_id):
    db = get_db(database_path)
    row = db.execute("SELECT * FROM accounts WHERE user_id=?", (user_id,)).fetchone()
    db.close()
    return dict(row) if row else None

def list_transactions(database_path, user_id, limit=100):
    db = get_db(database_path)
    rows = db.execute("SELECT * FROM transactions WHERE user_id=? ORDER BY id DESC LIMIT ?",
                      (user_id, limit)).fetchall()
    db.close()
    return [dict(r) for r in rows]

def create_transaction(database_path, user_id, tx_type, amount, description, status="SUCCESS", note=""):
    db = get_db(database_path)
    try:
        db.execute("BEGIN IMMEDIATE")
        account = db.execute("SELECT balance FROM accounts WHERE user_id=?", (user_id,)).fetchone()
        if not account:
            raise ValueError("Account not found.")
        if tx_type in ("withdraw", "transfer") and account["balance"] < amount:
            raise ValueError("Insufficient balance.")
        if tx_type == "deposit":
            db.execute("UPDATE accounts SET balance=balance+? WHERE user_id=?", (amount, user_id))
        elif tx_type in ("withdraw", "transfer"):
            db.execute("UPDATE accounts SET balance=balance-? WHERE user_id=?", (amount, user_id))
        db.execute("INSERT INTO transactions(user_id,type,amount,description,status,note) VALUES(?,?,?,?,?,?)",
                   (user_id, tx_type.upper(), amount, description, status, note))
        db.execute("INSERT INTO audit_logs(user_id,action,details) VALUES(?,?,?)",
                   (user_id, tx_type.upper(), f"{amount:.2f}: {description}; status={status}"))
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()

def transfer_funds(database_path, sender_id, recipient_email, amount, description):
    db = get_db(database_path)
    try:
        db.execute("BEGIN IMMEDIATE")
        sender = db.execute("SELECT balance FROM accounts WHERE user_id=?", (sender_id,)).fetchone()
        recipient = db.execute("SELECT u.id,a.user_id FROM users u JOIN accounts a ON a.user_id=u.id WHERE lower(u.email)=?",
                               (recipient_email.lower(),)).fetchone()
        if not sender:
            return {"ok": False, "error": "Sender account not found."}
        if not recipient:
            return {"ok": False, "error": "Recipient email was not found. Register a second demo user first."}
        if recipient["id"] == sender_id:
            return {"ok": False, "error": "You cannot transfer money to your own account."}
        if amount > sender["balance"]:
            return {"ok": False, "error": "Insufficient demo balance."}
        alert = check_transaction(amount, "transfer")
        if alert:
            db.rollback()
            return {"ok": False, "error": "Transfer held by demo fraud rules and was not processed: " + alert}
        status = "SUCCESS"
        db.execute("UPDATE accounts SET balance=balance-? WHERE user_id=?", (amount, sender_id))
        db.execute("UPDATE accounts SET balance=balance+? WHERE user_id=?", (amount, recipient["id"]))
        db.execute("INSERT INTO transactions(user_id,type,amount,description,status,note) VALUES(?,?,?,?,?,?)",
                   (sender_id, "TRANSFER_OUT", amount, f"To {recipient_email}: {description}", status, alert or ""))
        db.execute("INSERT INTO transactions(user_id,type,amount,description,status,note) VALUES(?,?,?,?,?,?)",
                   (recipient["id"], "TRANSFER_IN", amount, f"From user #{sender_id}: {description}", status, alert or ""))
        db.execute("INSERT INTO audit_logs(user_id,action,details) VALUES(?,?,?)",
                   (sender_id, "TRANSFER", f"{amount:.2f} to {recipient_email}; status={status}"))
        db.commit()
        return {"ok": True, "alert": alert}
    except Exception as exc:
        db.rollback()
        return {"ok": False, "error": "Transfer could not be completed: " + str(exc)}
    finally:
        db.close()


def imps_transfer(database_path, sender_id, beneficiary_account, ifsc, amount, description):
    """Simulated IMPS: instant transfer to another demo account by account number + IFSC.

    The IFSC is only format-checked (this is not a real bank network). The beneficiary
    must be an account that exists in this demo database.
    """
    db = get_db(database_path)
    try:
        db.execute("BEGIN IMMEDIATE")
        sender = db.execute("SELECT balance, account_number FROM accounts WHERE user_id=?", (sender_id,)).fetchone()
        target = db.execute("SELECT user_id FROM accounts WHERE account_number=?", (beneficiary_account,)).fetchone()
        if not sender:
            db.rollback()
            return {"ok": False, "error": "Sender account not found."}
        if not target:
            db.rollback()
            return {"ok": False, "error": "Beneficiary account number was not found in this demo bank."}
        if target["user_id"] == sender_id:
            db.rollback()
            return {"ok": False, "error": "You cannot send IMPS to your own account."}
        if amount > sender["balance"]:
            db.rollback()
            return {"ok": False, "error": "Insufficient demo balance."}
        db.execute("UPDATE accounts SET balance=balance-? WHERE user_id=?", (amount, sender_id))
        db.execute("UPDATE accounts SET balance=balance+? WHERE user_id=?", (amount, target["user_id"]))
        db.execute("INSERT INTO transactions(user_id,type,amount,description,status,note) VALUES(?,?,?,?,?,?)",
                   (sender_id, "IMPS_OUT", amount, f"IMPS to A/c ...{beneficiary_account[-4:]} ({ifsc}): {description}",
                    "SUCCESS", "Simulated IMPS; no real payment was made."))
        db.execute("INSERT INTO transactions(user_id,type,amount,description,status,note) VALUES(?,?,?,?,?,?)",
                   (target["user_id"], "IMPS_IN", amount, f"IMPS from A/c ...{sender['account_number'][-4:]}: {description}",
                    "SUCCESS", "Simulated IMPS; no real payment was made."))
        db.execute("INSERT INTO audit_logs(user_id,action,details) VALUES(?,?,?)",
                   (sender_id, "IMPS", f"{amount:.2f} to ...{beneficiary_account[-4:]} {ifsc}; simulated"))
        db.commit()
        return {"ok": True}
    except Exception as exc:
        db.rollback()
        return {"ok": False, "error": "IMPS could not be completed: " + str(exc)}
    finally:
        db.close()

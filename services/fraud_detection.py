def check_transaction(amount, transaction_type):
    """Simple explainable demo rules; not a real banking fraud model."""
    if amount >= 20000:
        return "Large transaction threshold reached (₹20,000 or more)."
    if amount >= 10000 and transaction_type in ("withdraw", "transfer", "imps"):
        return "High-value debit/transfer requires manual review in this demo."
    return ""

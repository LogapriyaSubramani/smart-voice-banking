# System Architecture

## Layers
1. Presentation layer: Jinja HTML templates, CSS, and JavaScript.
2. Application layer: Flask routes and authentication/session checks.
3. Service layer: banking operations, transaction checks, PDF statement generation.
4. Data layer: SQLite tables for users, accounts, transactions, and audit logs.

## Data flow
User -> Web UI / voice command -> Flask route -> service validation -> SQLite transaction -> response / dashboard update.

## Main tables
- `users`: account identity, password hash, role, creation timestamp.
- `accounts`: one demo account per user and current demo balance.
- `transactions`: activity type, amount, description, status, alert note.
- `audit_logs`: a lightweight record of operations for demonstration (includes face events).
- `face_templates`: one row per enrolled user; JSON list of 128-number face embeddings (no images).

## Security notes
Passwords are stored as Werkzeug password hashes. SQL operations use parameterized statements. Sensitive operations are simulated and should not be connected to real financial systems without a full security and compliance design.

## Face authentication flow
Enrol: browser captures 8 frames -> `/face/enroll` -> `face_service.enroll` (one face per frame, embeddings, consistency check) -> `face_templates`.
Login: password OK -> `face_pending` session -> `/face/login` -> `/face/challenge` (random left/right) -> frames to `/face/verify` -> identity match + head-turn check -> session starts.
Payment (debit >= threshold, enrolled user): service form -> pending transaction -> `/face/transaction` -> `/authorize` (PIN) -> fraud rules -> ledger update.

import base64
import io
import os
import pathlib
import tempfile
import unittest
from unittest import mock

from app import app
from database import init_db
from services import face_service
from services.banking_service import get_account


def _face_frame():
    """A real single-face photo (scikit-image's bundled astronaut, cropped to one face)."""
    from PIL import Image
    from skimage import data
    img = Image.fromarray(data.astronaut()).crop((100, 20, 330, 250))
    buf = io.BytesIO()
    img.save(buf, "JPEG")
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()


PIN = "483920"


class BaseCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.NamedTemporaryFile(delete=False)
        self.tmp.close()
        app.config["TESTING"] = True
        app.config["DATABASE"] = self.tmp.name
        init_db(self.tmp.name)
        self.client = app.test_client()

    def tearDown(self):
        try:
            os.unlink(self.tmp.name)
        except OSError:
            pass

    def token(self):
        with self.client.session_transaction() as sess:
            sess.setdefault("csrf_token", "test-token")
            return sess["csrf_token"]

    def post(self, url, data=None, **kw):
        data = dict(data or {})
        data["csrf_token"] = self.token()
        return self.client.post(url, data=data, **kw)

    def post_json(self, url, payload):
        return self.client.post(url, json=payload, headers={"X-CSRF-Token": self.token()})

    def register_and_login(self, email="test@example.com", mobile="9876543210"):
        self.post("/register", {"name": "Test User", "email": email, "mobile": mobile, "password": "password123", "pin": PIN, "pin_confirm": PIN})
        return self.post("/login", {"email": email, "password": "password123", "pin": PIN, "pin_confirm": PIN})

    def user_id(self):
        with self.client.session_transaction() as sess:
            return sess["user_id"]


class SecurityTests(BaseCase):
    def test_balance_never_in_page_html(self):
        self.register_and_login()
        for url in ("/dashboard", "/voice", "/payments", "/services"):
            self.assertNotIn(b"10,000", self.client.get(url).data, url)

    def test_balance_api_needs_correct_pin(self):
        self.register_and_login()
        bad = self.post_json("/api/balance", {"pin": "000000"})
        self.assertEqual(bad.status_code, 403)
        self.assertNotIn("10,000", bad.get_data(as_text=True))
        good = self.post_json("/api/balance", {"pin": PIN})
        self.assertEqual(good.get_json()["balance"], "₹10,000.00")

    def test_balance_api_requires_login(self):
        self.assertEqual(self.post_json("/api/balance", {"pin": PIN}).status_code, 401)

    def test_pin_locks_after_three_wrong_even_for_correct_pin(self):
        self.register_and_login()
        for _ in range(3):
            self.post_json("/api/balance", {"pin": "111222"})
        r = self.post_json("/api/balance", {"pin": PIN})
        self.assertEqual(r.status_code, 423)
        self.assertNotIn("balance", r.get_json())

    def test_pin_lock_survives_new_session(self):
        self.register_and_login()
        for _ in range(3):
            self.post_json("/api/balance", {"pin": "111222"})
        self.client.get("/logout")
        self.post("/login", {"email": "test@example.com", "password": "password123"})
        self.assertEqual(self.post_json("/api/balance", {"pin": PIN}).status_code, 423)

    def test_reset_pin_with_password_clears_lock(self):
        self.register_and_login()
        for _ in range(3):
            self.post_json("/api/balance", {"pin": "111222"})
        self.post("/security/reset-pin", {"password": "password123", "new_pin": "739150", "new_pin_confirm": "739150"})
        self.assertTrue(self.post_json("/api/balance", {"pin": "739150"}).get_json()["ok"])

    def test_change_pin_needs_current_pin(self):
        self.register_and_login()
        self.post("/security/change-pin", {"pin": "000000", "new_pin": "739150", "new_pin_confirm": "739150"})
        self.assertEqual(self.post_json("/api/balance", {"pin": "739150"}).status_code, 403)

    def test_weak_pins_rejected_at_registration(self):
        for weak in ("111111", "123456", "654321", "121212", "000000"):
            r = self.post("/register", {"name": "W", "email": f"w{weak}@example.com", "mobile": "9876543210",
                                        "password": "password123", "pin": weak, "pin_confirm": weak})
            self.assertEqual(r.status_code, 200, weak)  # form re-shown, no redirect
        self.assertNotEqual(self.post("/login", {"email": "w111111@example.com", "password": "password123"}).status_code, 302)

    def test_weak_password_rejected(self):
        r = self.post("/register", {"name": "W", "email": "wp@example.com", "mobile": "9876543210",
                                    "password": "onlyletters", "pin": PIN, "pin_confirm": PIN})
        self.assertEqual(r.status_code, 200)

    def test_pin_is_not_stored_in_plain(self):
        self.register_and_login()
        import sqlite3
        row = sqlite3.connect(app.config["DATABASE"]).execute("SELECT pin_hash FROM users WHERE email='test@example.com'").fetchone()
        self.assertNotIn(PIN, row[0])
        self.assertTrue(row[0])

    def test_legacy_user_without_pin_is_forced_to_set_one(self):
        self.register_and_login()
        import sqlite3
        con = sqlite3.connect(app.config["DATABASE"]); con.execute("UPDATE users SET pin_hash=''"); con.commit(); con.close()
        self.client.get("/logout")
        self.post("/login", {"email": "test@example.com", "password": "password123"})
        self.assertTrue(self.client.get("/dashboard").location.endswith("/pin/setup"))
        self.post("/pin/setup", {"password": "password123", "pin": "739150", "pin_confirm": "739150"})
        self.assertEqual(self.client.get("/dashboard").status_code, 200)

    def test_idle_session_is_logged_out(self):
        self.register_and_login()
        with self.client.session_transaction() as sess:
            sess["last_seen"] -= 10_000
        r = self.client.get("/dashboard")
        self.assertTrue(r.location.endswith("/login"))
        self.assertEqual(self.client.get("/dashboard").status_code, 302)

    def test_security_headers_and_no_store(self):
        self.register_and_login()
        r = self.client.get("/dashboard")
        self.assertIn("no-store", r.headers["Cache-Control"])
        self.assertIn("script-src 'self'", r.headers["Content-Security-Policy"])
        self.assertEqual(r.headers["X-Frame-Options"], "DENY")

    def test_account_lock_is_persistent_across_ips(self):
        from app import _failed_logins
        _failed_logins.clear()
        self.post("/register", {"name": "T", "email": "p@example.com", "mobile": "9876543210", "password": "password123", "pin": PIN, "pin_confirm": PIN})
        for _ in range(5):
            self.post("/login", {"email": "p@example.com", "password": "bad-pass1"}, environ_overrides={"REMOTE_ADDR": "1.2.3.4"})
        _failed_logins.clear()  # a fresh IP / restarted server must not help the attacker
        r = self.post("/login", {"email": "p@example.com", "password": "password123"}, environ_overrides={"REMOTE_ADDR": "9.9.9.9"})
        self.assertEqual(r.status_code, 429)

    def test_daily_debit_limit(self):
        from config import Config
        self.register_and_login()
        uid = self.user_id()
        import sqlite3
        con = sqlite3.connect(app.config["DATABASE"])
        con.execute("UPDATE accounts SET balance=500000 WHERE user_id=?", (uid,))
        con.execute("INSERT INTO transactions(user_id,type,amount,description) VALUES(?,?,?,?)",
                    (uid, "RECHARGE", Config.DAILY_DEBIT_LIMIT - 100, "earlier today"))
        con.commit(); con.close()
        before = get_account(app.config["DATABASE"], uid)["balance"]
        self.post("/services", {"kind": "qrpay", "amount": "500", "description": "cafe"})
        self.post("/authorize", {"pin": PIN})
        self.assertEqual(get_account(app.config["DATABASE"], uid)["balance"], before)

    def test_security_page_renders(self):
        self.register_and_login()
        self.assertEqual(self.client.get("/security").status_code, 200)


class BankingTests(BaseCase):
    def test_home_loads(self):
        self.assertEqual(self.client.get("/").status_code, 200)

    def test_register_and_login(self):
        r = self.register_and_login()
        self.assertEqual(r.status_code, 302)
        self.assertIn(b"Available balance", self.client.get("/dashboard").data)

    def test_dashboard_requires_login(self):
        self.assertEqual(self.client.get("/dashboard").status_code, 302)

    def test_services_requires_login(self):
        self.assertEqual(self.client.get("/services").status_code, 302)

    def test_post_without_csrf_token_is_rejected(self):
        r = self.client.post("/login", data={"email": "a@b.com", "password": "x"})
        self.assertEqual(r.status_code, 400)

    def test_login_lockout_after_repeated_failures(self):
        from app import _failed_logins
        _failed_logins.clear()
        self.post("/register", {"name": "T", "email": "lock@example.com", "mobile": "9876543210", "password": "password123", "pin": PIN, "pin_confirm": PIN})
        for _ in range(5):
            self.post("/login", {"email": "lock@example.com", "password": "wrong-pass"})
        r = self.post("/login", {"email": "lock@example.com", "password": "password123", "pin": PIN, "pin_confirm": PIN})
        self.assertEqual(r.status_code, 429)
        _failed_logins.clear()

    def test_deposit_requires_pin_before_balance_changes(self):
        self.register_and_login()
        uid = self.user_id()
        before = get_account(app.config["DATABASE"], uid)["balance"]
        r = self.post("/payments", {"mobile": "9876543210", "action": "deposit", "amount": "500", "description": "test"})
        self.assertTrue(r.location.endswith("/authorize"))
        self.assertEqual(get_account(app.config["DATABASE"], uid)["balance"], before)
        self.post("/authorize", {"pin": PIN})
        self.assertEqual(get_account(app.config["DATABASE"], uid)["balance"], before + 500)

    def test_wrong_pin_does_not_change_balance(self):
        self.register_and_login()
        uid = self.user_id()
        before = get_account(app.config["DATABASE"], uid)["balance"]
        self.post("/payments", {"mobile": "9876543210", "action": "withdraw", "amount": "100"})
        r = self.post("/authorize", {"pin": "000000"})
        self.assertEqual(r.status_code, 302)
        self.assertEqual(get_account(app.config["DATABASE"], uid)["balance"], before)

    def test_recharge_debits_balance_after_pin(self):
        self.register_and_login()
        uid = self.user_id()
        before = get_account(app.config["DATABASE"], uid)["balance"]
        self.post("/services", {"kind": "recharge", "mobile": "9876543210", "operator": "Jio", "amount": "199"})
        self.post("/authorize", {"pin": PIN})
        self.assertEqual(get_account(app.config["DATABASE"], uid)["balance"], before - 199)

    def test_transfer_between_users(self):
        self.post("/register", {"name": "B", "email": "b@example.com", "mobile": "9876500000", "password": "password123", "pin": PIN, "pin_confirm": PIN})
        self.register_and_login("a@example.com", "9876511111")
        uid = self.user_id()
        self.post("/transfer", {"recipient": "b@example.com", "amount": "300", "description": "t"})
        self.post("/authorize", {"pin": PIN})
        self.assertEqual(get_account(app.config["DATABASE"], uid)["balance"], 9700)

    def _imps_setup(self):
        self.post("/register", {"name": "B", "email": "b@example.com", "mobile": "9876500000", "password": "password123", "pin": PIN, "pin_confirm": PIN})
        import sqlite3
        con = sqlite3.connect(app.config["DATABASE"])
        acct_b = con.execute("SELECT a.account_number FROM accounts a JOIN users u ON u.id=a.user_id WHERE u.email='b@example.com'").fetchone()[0]
        con.close()
        self.register_and_login("a@example.com", "9876511111")
        return acct_b

    def test_imps_transfer_between_accounts(self):
        acct_b = self._imps_setup()
        uid = self.user_id()
        self.post("/services", {"kind": "imps", "beneficiary_account": acct_b, "ifsc": "sbin0001234", "amount": "400", "description": "fees"})
        self.post("/authorize", {"pin": PIN})
        self.assertEqual(get_account(app.config["DATABASE"], uid)["balance"], 9600)
        import sqlite3
        con = sqlite3.connect(app.config["DATABASE"])
        self.assertEqual(con.execute("SELECT balance FROM accounts WHERE account_number=?", (acct_b,)).fetchone()[0], 10400)
        self.assertEqual(con.execute("SELECT COUNT(*) FROM transactions WHERE type IN ('IMPS_OUT','IMPS_IN')").fetchone()[0], 2)
        con.close()

    def test_imps_rejects_bad_ifsc_and_unknown_account(self):
        acct_b = self._imps_setup()
        uid = self.user_id()
        self.post("/services", {"kind": "imps", "beneficiary_account": acct_b, "ifsc": "BAD", "amount": "400"})
        with self.client.session_transaction() as sess:
            self.assertNotIn("pending_tx", sess)
        self.post("/services", {"kind": "imps", "beneficiary_account": "999999999999", "ifsc": "SBIN0001234", "amount": "400"})
        self.post("/authorize", {"pin": PIN})
        self.assertEqual(get_account(app.config["DATABASE"], uid)["balance"], 10000)

    def test_high_value_debit_is_held_by_fraud_rule(self):
        self.register_and_login()
        uid = self.user_id()
        self.post("/payments", {"mobile": "9876543210", "action": "deposit", "amount": "50000"})
        self.post("/authorize", {"pin": PIN})
        before = get_account(app.config["DATABASE"], uid)["balance"]
        self.post("/payments", {"mobile": "9876543210", "action": "withdraw", "amount": "25000"})
        self.post("/authorize", {"pin": PIN})
        self.assertEqual(get_account(app.config["DATABASE"], uid)["balance"], before)

    def test_statement_pdf(self):
        self.register_and_login()
        self.assertTrue(self.client.get("/statement.pdf").location.endswith("/statement/auth"))
        self.post("/statement/auth", {"pin": PIN})
        r = self.client.get("/statement.pdf")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.data.startswith(b"%PDF"))

    def test_admin_blocked_for_normal_user(self):
        self.register_and_login()
        self.assertEqual(self.client.get("/admin").status_code, 403)

    def test_admin_can_open_dashboard(self):
        self.post("/login", {"email": "admin@smartbank.demo", "password": "Admin@12345"})
        self.assertEqual(self.client.get("/admin").status_code, 200)

    def test_health(self):
        self.assertEqual(self.client.get("/health").status_code, 200)


@unittest.skipUnless(face_service.FACE_AVAILABLE, "face libraries not installed")
class FaceTests(BaseCase):
    def setUp(self):
        try:
            import skimage  # noqa: F401  (only used for a bundled sample photo in tests)
        except ImportError:
            self.skipTest("pip install -r requirements-dev.txt to run the photo-based face tests")
        super().setUp()

    def enroll(self):
        frames = [_face_frame()] * 5
        return self.post_json("/face/enroll", {"frames": frames, "consent": True})

    def test_enroll_requires_consent(self):
        self.register_and_login()
        r = self.post_json("/face/enroll", {"frames": [_face_frame()] * 5, "consent": False})
        self.assertEqual(r.status_code, 400)

    def test_enroll_rejects_image_without_face(self):
        from PIL import Image
        self.register_and_login()
        buf = io.BytesIO()
        Image.new("RGB", (200, 200), (120, 130, 140)).save(buf, "JPEG")
        blank = "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()
        r = self.post_json("/face/enroll", {"frames": [blank] * 5, "consent": True})
        self.assertEqual(r.status_code, 400)

    def test_enroll_stores_embeddings_only(self):
        self.register_and_login()
        r = self.enroll()
        self.assertTrue(r.get_json()["ok"])
        from app import get_face_template
        import json
        stored = json.loads(get_face_template(self.user_id()))
        self.assertEqual(len(stored[0]), 128)

    def test_login_requires_face_after_enrolment(self):
        self.register_and_login()
        self.enroll()
        self.client.get("/logout")
        r = self.post("/login", {"email": "test@example.com", "password": "password123", "pin": PIN, "pin_confirm": PIN})
        self.assertTrue(r.location.endswith("/face/login"))
        self.assertEqual(self.client.get("/dashboard").status_code, 302)  # still not logged in

    def test_login_completes_after_real_face_and_turn(self):
        self.register_and_login()
        self.enroll()
        self.client.get("/logout")
        self.post("/login", {"email": "test@example.com", "password": "password123", "pin": PIN, "pin_confirm": PIN})
        ch = self.client.get("/face/challenge?purpose=login").get_json()
        # Same real face in every frame; pose ratios are scripted (a camera test is manual).
        direction_sign = -1 if ch["direction"] == "right" else 1
        ratios = iter([0.50, 0.50, 0.50, 0.50 + direction_sign * 0.15, 0.50 + direction_sign * 0.15, 0.50 + direction_sign * 0.15])
        real = face_service.analyse_frame

        def scripted(frame):
            info = real(frame)
            info["ratio"] = next(ratios)
            return info

        with mock.patch.object(face_service, "analyse_frame", scripted):
            r = self.post_json("/face/verify", {"frames": [_face_frame()] * 6, "nonce": ch["nonce"], "purpose": "login"})
        self.assertTrue(r.get_json()["ok"], r.get_json())
        self.assertEqual(self.client.get("/dashboard").status_code, 200)

    def test_still_photo_without_turn_is_rejected(self):
        self.register_and_login()
        self.enroll()
        ch = self.client.get("/face/challenge?purpose=test").get_json()
        r = self.post_json("/face/verify", {"frames": [_face_frame()] * 6, "nonce": ch["nonce"], "purpose": "test"})
        body = r.get_json()
        self.assertFalse(body["ok"])
        self.assertIn("Head-turn", body["message"])

    def test_wrong_person_is_rejected(self):
        self.register_and_login()
        self.enroll()
        ch = self.client.get("/face/challenge?purpose=test").get_json()
        real = face_service.analyse_frame

        def other_person(frame):
            info = real(frame)
            info["encoding"] = info["encoding"] + 0.5   # far outside the match threshold
            return info

        with mock.patch.object(face_service, "analyse_frame", other_person):
            body = self.post_json("/face/verify", {"frames": [_face_frame()] * 6, "nonce": ch["nonce"], "purpose": "test"}).get_json()
        self.assertFalse(body["ok"])
        self.assertIn("did not match", body["message"])

    def test_challenge_cannot_be_reused(self):
        self.register_and_login()
        self.enroll()
        ch = self.client.get("/face/challenge?purpose=test").get_json()
        self.post_json("/face/verify", {"frames": [_face_frame()] * 6, "nonce": ch["nonce"], "purpose": "test"})
        again = self.post_json("/face/verify", {"frames": [_face_frame()] * 6, "nonce": ch["nonce"], "purpose": "test"})
        self.assertEqual(again.status_code, 400)

    def test_large_payment_needs_face_before_pin(self):
        self.register_and_login()
        self.enroll()
        self.post("/payments", {"mobile": "9876543210", "action": "withdraw", "amount": "6000"})
        r = self.client.get("/authorize")
        self.assertTrue(r.location.endswith("/face/transaction"))

    def test_small_payment_skips_face_check(self):
        self.register_and_login()
        self.enroll()
        self.post("/payments", {"mobile": "9876543210", "action": "withdraw", "amount": "100"})
        self.assertEqual(self.client.get("/authorize").status_code, 200)

    def test_user_without_enrolment_is_not_forced(self):
        self.register_and_login()
        self.post("/payments", {"mobile": "9876543210", "action": "withdraw", "amount": "6000"})
        self.assertEqual(self.client.get("/authorize").status_code, 200)

    def test_delete_face_requires_password(self):
        self.register_and_login()
        self.enroll()
        self.post("/face/delete", {"password": "wrong"})
        from app import get_face_template
        self.assertIsNotNone(get_face_template(self.user_id()))
        self.post("/face/delete", {"password": "password123", "pin": PIN, "pin_confirm": PIN})
        self.assertIsNone(get_face_template(self.user_id()))

    def test_every_page_renders_for_enrolled_user(self):
        self.register_and_login()
        self.enroll()
        for url in ("/dashboard", "/voice", "/transactions", "/payments", "/services", "/face-verification"):
            self.assertEqual(self.client.get(url).status_code, 200, url)
        self.post("/payments", {"mobile": "9876543210", "action": "withdraw", "amount": "6000"})
        self.assertEqual(self.client.get("/face/transaction").status_code, 200)
        self.client.get("/logout")
        self.post("/login", {"email": "test@example.com", "password": "password123", "pin": PIN, "pin_confirm": PIN})
        self.assertEqual(self.client.get("/face/login").status_code, 200)
        self.client.get("/logout")
        self.post("/login", {"email": "admin@smartbank.demo", "password": "Admin@12345"})
        page = self.client.get("/admin")
        self.assertEqual(page.status_code, 200)
        self.assertIn(b"Face security events", page.data)
        self.assertIn(b"FACE_ENROLL", page.data)

    def test_fallback_route_disabled_by_default(self):
        self.assertEqual(self.post("/face/fallback", {"purpose": "login"}).status_code, 403)


class FaceLogicTests(unittest.TestCase):
    """Liveness decision logic, independent of the camera."""

    def setUp(self):
        if not face_service.FACE_AVAILABLE:
            self.skipTest("face libraries not installed")
        import numpy as np
        self.np = np
        self.enc = np.zeros(128)

    def run_verify(self, ratios, direction):
        import json
        template = json.dumps([self.enc.tolist()])
        infos = iter({"status": "ok", "encoding": self.enc, "ratio": r} for r in ratios)
        with mock.patch.object(face_service, "analyse_frame", lambda f: next(infos)), \
             mock.patch.object(face_service, "_distance", lambda k, c: 0.1):
            return face_service.verify(template, ["x"] * len(ratios), {"direction": direction})

    def test_turn_right_passes(self):
        self.assertTrue(self.run_verify([0.5, 0.5, 0.5, 0.35, 0.34], "right")[0])

    def test_turn_left_passes(self):
        self.assertTrue(self.run_verify([0.5, 0.5, 0.5, 0.66, 0.67], "left")[0])

    def test_wrong_direction_fails(self):
        self.assertFalse(self.run_verify([0.5, 0.5, 0.5, 0.66, 0.67], "right")[0])

    def test_no_movement_fails(self):
        self.assertFalse(self.run_verify([0.5] * 6, "left")[0])

    def test_never_front_facing_fails(self):
        self.assertFalse(self.run_verify([0.3, 0.3, 0.3, 0.2], "right")[0])


class VoiceGuideTests(BaseCase):
    """The global voice guide: markup hooks that let the whole app run by voice, and what must never be spoken."""

    def test_every_page_loads_the_voice_guide_and_accessibility_scaffold(self):
        anon = app.test_client()
        for url in ("/", "/login", "/register"):
            self.assertIn("js/voice_guide.js", anon.get(url).data.decode(), url)
        self.register_and_login()
        for url in ("/dashboard", "/voice", "/transactions", "/payments", "/services", "/security", "/face-verification"):
            html = self.client.get(url).data.decode()
            self.assertIn("js/voice_guide.js", html, url)
            self.assertIn('class="skip-link"', html, url)
            self.assertIn('id="svbBar"', html, url)
            self.assertIn('aria-live="polite"', html, url)
            self.assertRegex(html, r'<main id="main"[^>]*data-voice-page="[a-z-]+"', url)

    def test_logged_out_pages_autostart_the_guided_form(self):
        for url, key in (("/login", "login"), ("/register", "register")):
            html = self.client.get(url).data.decode()
            self.assertIn('data-voice-page="%s"' % key, html)
            self.assertIn("data-voice-autofill", html)
        self.assertIn("data-voice-quick", self.client.get("/login").data.decode())

    def test_transaction_tables_are_marked_for_reading_aloud(self):
        self.register_and_login()
        self.assertIn("data-voice-tx", self.client.get("/transactions").data.decode())
        self.post("/payments", {"mobile": "9876543210", "action": "deposit", "amount": "500", "description": "test"})
        self.post("/authorize", {"pin": PIN})
        self.assertIn("data-voice-tx", self.client.get("/dashboard").data.decode())

    def test_authorize_page_announces_the_payment_but_never_a_pin_or_balance(self):
        self.register_and_login()
        self.post("/payments", {"mobile": "9876543210", "action": "withdraw", "amount": "250", "description": "cash"})
        html = self.client.get("/authorize").data.decode()
        self.assertIn('data-voice-page="authorize"', html)
        self.assertIn("data-voice-nolisten", html)                # the microphone stays off while the PIN is typed
        self.assertIn("Approve payment of 250.00 rupees", html)
        self.assertNotIn(PIN, html)
        self.assertNotIn("10,000", html)
        
    def test_statement_pin_page_is_voice_guided(self):
        self.register_and_login()
        html = self.client.get("/statement.pdf", follow_redirects=True).data.decode()
        self.assertIn('data-voice-page="statement"', html)
        self.assertIn("data-statement", html)

    def test_keypad_and_pin_field_are_accessible(self):
        self.register_and_login()
        self.post("/payments", {"mobile": "9876543210", "action": "deposit", "amount": "100", "description": "t"})
        html = self.client.get("/authorize").data.decode()
        self.assertIn('aria-hidden="true"', html)                 # decorative dots hidden from screen readers
        self.assertIn('for="pinInput"', html)
        js = pathlib.Path("static/js/pinpad.js").read_text(encoding="utf-8")
        self.assertIn("aria-label", js)                           # keypad buttons are labelled

    def test_face_pages_use_pin_wording_not_otp(self):
        self.register_and_login()
        html = self.client.get("/face-verification").data.decode()
        self.assertNotIn("OTP", html)
        self.assertIn('data-voice-page="face-manage"', html)

    def test_spoken_secrets_are_opt_in_and_never_repeated(self):
        js = pathlib.Path("static/js/voice_guide.js").read_text(encoding="utf-8")
        self.assertIn("svbVoiceSecrets", js)                        # an explicit user setting, asked on first use
        self.assertIn("f.kind === 'secret' && voiceSecrets", js)    # secrets are only dictated when it is on
        self.assertIn("waitTyped", js)                              # otherwise they are typed on the keyboard
        self.assertIn("f.kind !== 'secret'", js)                    # the spoken review never contains a secret
        self.assertIn("I will not repeat it", js)
        html = self.client.get("/login").data.decode()
        self.assertIn('id="svbVoiceSecrets"', html)

    def test_authorize_summary_has_no_pin_instruction_wording_leak(self):
        self.register_and_login()
        self.post("/payments", {"mobile": "9876543210", "action": "deposit", "amount": "100", "description": "t"})
        html = self.client.get("/authorize").data.decode()
        self.assertIn("The PIN is checked automatically after the sixth digit", html)
        self.assertNotIn(PIN, html)

    def test_imps_is_not_swallowed_by_the_transfer_matcher(self):
        js = pathlib.Path("static/js/guided_voice_services.js").read_text(encoding="utf-8")
        self.assertNotIn("\\\\b", js)                          # the old double-escaped \\b regex bug is gone


class MobileAndImpsLimitTests(BaseCase):
    """Deposit / withdrawal need a mobile number; IMPS has its own higher limit (Rs 5,00,000)."""
    MOBILE = "9876543210"

    def _set_balance(self, amount):
        import sqlite3
        con = sqlite3.connect(app.config["DATABASE"])
        con.execute("UPDATE accounts SET balance=? WHERE user_id=?", (amount, self.user_id()))
        con.commit(); con.close()

    def _imps(self, amount):
        return self.post("/services", {"kind": "imps", "beneficiary_account": "SVB00000009", "ifsc": "SBIN0001234", "amount": str(amount)})

    def test_deposit_and_withdraw_forms_ask_for_a_mobile_number(self):
        self.register_and_login()
        for url in ("/payments", "/services"):
            html = self.client.get(url).data.decode()
            self.assertGreaterEqual(html.count('name="mobile"'), 2, url)       # deposit + withdraw (+ recharge on /services)
            self.assertIn('pattern="[0-9]{10}"', html)

    def test_payments_page_requires_a_valid_mobile(self):
        self.register_and_login()
        for action in ("deposit", "withdraw"):
            for mobile in ("", "12345", "abcdefghij"):
                r = self.post("/payments", {"action": action, "amount": "100", "mobile": mobile})
                self.assertIn(b"10-digit mobile number", r.data, (action, mobile))
                self.assertEqual(self.client.get("/authorize").status_code, 302)     # nothing pending
                self.assertNotIn("/authorize", self.client.get("/authorize").headers["Location"])

    def test_services_page_requires_a_valid_mobile_for_deposit_and_withdraw(self):
        self.register_and_login()
        for kind in ("deposit", "withdraw"):
            r = self.post("/services", {"kind": kind, "amount": "100", "mobile": "123"})
            self.assertEqual(r.status_code, 302)
            self.assertTrue(r.headers["Location"].endswith("/services"), kind)
            self.assertIn(b"10-digit mobile number", self.client.get("/services").data)

    def test_mobile_is_shown_for_approval_and_saved_with_the_transaction(self):
        self.register_and_login()
        for action, route in (("deposit", "/payments"), ("withdraw", "/services")):
            body = {"amount": "100", "mobile": self.MOBILE, "description": "cash"}
            body.update({"action": action} if route == "/payments" else {"kind": action})
            r = self.post(route, body)
            self.assertTrue(r.headers["Location"].endswith("/authorize"), (action, route))
            page = self.client.get("/authorize").data.decode()
            self.assertIn("mobile " + self.MOBILE, page)
            self.post("/authorize", {"pin": PIN})
        history = self.client.get("/transactions").data.decode()
        self.assertEqual(history.count("mobile " + self.MOBILE), 2)

    def test_imps_limit_is_five_lakh(self):
        from config import Config
        self.assertEqual(Config.IMPS_LIMIT, 500000)
        self.register_and_login()
        self._set_balance(900000)
        ok = self._imps(500000)
        self.assertTrue(ok.headers["Location"].endswith("/authorize"))
        self.client.get("/authorize")                                  # pending exists
        too_much = self._imps(500001)
        self.assertTrue(too_much.headers["Location"].endswith("/services"))
        self.assertIn("₹5,00,000".encode(), self.client.get("/services").data)

    def test_other_services_keep_the_one_lakh_limit(self):
        self.register_and_login()
        self._set_balance(900000)
        for body in ({"kind": "transfer", "recipient": "x@example.com", "amount": "100001"},
                     {"kind": "qrpay", "description": "shop", "amount": "100001"},
                     {"kind": "withdraw", "mobile": self.MOBILE, "amount": "100001"}):
            r = self.post("/services", body)
            self.assertTrue(r.headers["Location"].endswith("/services"), body["kind"])
            self.assertIn("₹1,00,000".encode(), self.client.get("/services").data)

    def test_imps_form_shows_its_limit(self):
        self.register_and_login()
        html = self.client.get("/services").data.decode()
        self.assertIn('max="500000"', html)
        self.assertIn("Limit ₹5,00,000 per IMPS transaction", html)

    def test_big_imps_is_still_stopped_by_the_daily_limit_with_a_clear_message(self):
        self.register_and_login()
        uid = self.user_id()
        self._set_balance(900000)
        self._imps(300000)
        before = get_account(app.config["DATABASE"], uid)["balance"]
        self.post("/authorize", {"pin": PIN})
        self.assertEqual(get_account(app.config["DATABASE"], uid)["balance"], before)
        self.assertIn(b"daily limit", self.client.get("/services").data)

    def test_indian_digit_grouping_helper(self):
        from app import inr
        self.assertEqual(inr(500000), "₹5,00,000")
        self.assertEqual(inr(100000), "₹1,00,000")
        self.assertEqual(inr(999), "₹999")
        self.assertEqual(inr(12345678), "₹1,23,45,678")


class GpayStyleAndLakshmiTests(BaseCase):
    """GPay / PhonePe-style layout, and Lakshmi (the voice guide) answering without artificial delays."""

    def test_new_theme_is_loaded_on_every_page(self):
        for url in ("/", "/login", "/register"):
            self.assertIn("css/gpay.css", self.client.get(url).data.decode(), url)
        self.register_and_login()
        for url in ("/dashboard", "/services", "/transactions", "/voice"):
            self.assertIn("css/gpay.css", self.client.get(url).data.decode(), url)

    def test_dashboard_has_pay_tiles_that_point_at_real_service_cards(self):
        import re
        self.register_and_login()
        dash = self.client.get("/dashboard").data.decode()
        self.assertIn("pay-home", dash)
        targets = re.findall(r'href="/services#(svc-[a-z]+)"', dash)
        self.assertEqual(sorted(targets), sorted(["svc-transfer", "svc-imps", "svc-recharge", "svc-electricity", "svc-qrpay", "svc-deposit", "svc-withdraw"]))
        services = self.client.get("/services").data.decode()
        for t in targets:
            self.assertIn('id="%s"' % t, services, t)

    def test_balance_stays_hidden_on_the_new_home(self):
        self.register_and_login()
        dash = self.client.get("/dashboard").data.decode()
        self.assertIn("Available balance", dash)
        self.assertIn("₹ ••••••", dash)
        self.assertNotIn("10,000", dash)

    def test_bottom_navigation_only_for_signed_in_customers(self):
        self.assertNotIn("bottom-nav", self.client.get("/login").data.decode())
        self.register_and_login()
        html = self.client.get("/dashboard").data.decode()
        self.assertIn('class="bottom-nav"', html)
        for label in (">Home<", ">Pay<", ">History<", ">Lakshmi<", ">Security<"):
            self.assertIn(label.replace(">", ">", 1), html.replace("</span>", "</span>"))
        self.assertIn('class="on"', html)                              # the current tab is highlighted

    def test_transaction_rows_show_direction_and_stay_a_real_table(self):
        self.register_and_login()
        self.post("/payments", {"mobile": "9876543210", "action": "deposit", "amount": "500"})
        self.post("/authorize", {"pin": PIN})
        for url in ("/dashboard", "/transactions"):
            html = self.client.get(url).data.decode()
            self.assertIn("data-voice-tx", html, url)                  # still readable aloud by Lakshmi
            self.assertIn("<th>", html, url)                           # headings kept for screen readers
            self.assertIn("tx-avatar tx-in", html, url)                # a deposit is a credit
            self.assertIn('tx-amount tx-in', html, url)

    def test_lakshmi_bar_is_compact_and_named(self):
        html = self.client.get("/login").data.decode()
        self.assertIn("Talk to Lakshmi", html)
        self.assertIn('class="svb-settings"', html)
        for ident in ("svbGuideToggle", "svbSR", "svbVoiceSecrets", "svbCaption", "svbTalk", "svbRepeat"):
            self.assertIn('id="%s"' % ident, html)

    def test_lakshmi_answers_without_artificial_delays(self):
        js = pathlib.Path("static/js/voice_guide.js").read_text(encoding="utf-8")
        self.assertIn("I am Lakshmi", js)                              # she introduces herself
        self.assertNotIn("setTimeout(announce, 350)", js)              # speaks the moment the page is ready
        self.assertNotIn("}, 120);", js)                               # no pause after the microphone ends
        self.assertNotIn("sleep(2500)", js)                            # navigation no longer waits for speech
        self.assertIn("EARLY", js)                                     # simple commands stop the mic early
        self.assertIn("u.rate = 1.0", js)


if __name__ == "__main__":
    unittest.main()

"""Password reset by email, end to end through the API on a temporary database, and the mail sender on its own. Nothing is sent:
mailer.send is replaced by a list, and the network call is replaced where the sender itself is tested."""
import os
import re
import tempfile
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from server import auth, db, mailer

BASE = "https://detour.example"
ENV = {"DETOUR_MAIL_CONSOLE": "1", "DETOUR_PUBLIC_URL": BASE}
CLEAN = {k: "" for k in ("RESEND_API_KEY", "BREVO_API_KEY", "DETOUR_MAIL_FROM", "DETOUR_MAIL_CONSOLE", "DETOUR_PUBLIC_URL", "RENDER_EXTERNAL_URL")}


def token_in(message):
    """The token inside the reset link of a sent (to, subject, text, html) message."""
    return re.search(r"#reset/([A-Za-z0-9_-]+)", message[2]).group(1)


class ResetApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.patch = mock.patch.object(db, "DB_PATH", Path(cls.tmp.name) / "reset.db")
        cls.patch.start()
        conn = db.connect()
        db.create_schema(conn)
        conn.close()
        from server.app import app
        cls.app = app

    @classmethod
    def tearDownClass(cls):
        cls.patch.stop()
        cls.tmp.cleanup()

    def setUp(self):
        auth._failures.clear()
        auth._reset_asks.clear()
        self.sent = []
        self.env = mock.patch.dict(os.environ, {**CLEAN, **ENV})
        self.env.start()
        self.mail = mock.patch.object(mailer, "send", lambda to, subject, text, html: self.sent.append((to, subject, text, html)))
        self.mail.start()
        self.client = TestClient(self.app)

    def tearDown(self):
        self.mail.stop()
        self.env.stop()

    def register(self, email, client=None, password="correct horse", name="Ana"):
        res = (client or self.client).post("/api/auth/register", json={"email": email, "password": password, "name": name})
        self.assertEqual(res.status_code, 201)

    def forgot(self, email, client=None, **kwargs):
        return (client or TestClient(self.app)).post("/api/auth/forgot", json={"email": email}, **kwargs)

    def reset(self, token, password="a brand new one", client=None):
        return (client or TestClient(self.app)).post("/api/auth/reset", json={"token": token, "password": password})

    # ---- asking for a link ----

    def test_config_says_whether_reset_is_offered(self):
        self.assertEqual(self.client.get("/api/auth/config").json(), {"reset": True})
        with mock.patch.dict(os.environ, CLEAN):
            self.assertEqual(self.client.get("/api/auth/config").json(), {"reset": False})
            res = self.forgot("ana@example.com")
            self.assertEqual(res.status_code, 503)
        with mock.patch.dict(os.environ, {**CLEAN, "DETOUR_MAIL_CONSOLE": "1"}):    # a service but no address to put in links
            self.assertEqual(self.client.get("/api/auth/config").json(), {"reset": False})

    def test_a_link_is_mailed_and_only_its_hash_is_kept(self):
        self.register("link@example.com")
        res = self.forgot("Link@Example.com")
        self.assertEqual((res.status_code, res.json()), (200, {"ok": True}))
        self.assertEqual(len(self.sent), 1)
        to, subject, text, html = self.sent[0]
        self.assertEqual(to, "link@example.com")
        self.assertIn(f"{BASE}/#reset/", text)
        self.assertIn(f"{BASE}/#reset/", html)
        token = token_in(self.sent[0])
        conn = db.connect()
        stored = [r["token_hash"] for r in conn.execute("SELECT token_hash FROM password_resets")]
        conn.close()
        self.assertTrue(stored and all(len(h) == 64 and token not in h for h in stored))

    def test_the_answer_does_not_say_whether_there_is_an_account(self):
        self.register("known@example.com")
        known = self.forgot("known@example.com")
        unknown = self.forgot("nobody@example.com")
        self.assertEqual((known.status_code, known.json()), (unknown.status_code, unknown.json()))
        self.assertEqual([m[0] for m in self.sent], ["known@example.com"])
        self.assertEqual(self.forgot("not an email").status_code, 400)       # only the shape is checked

    def test_the_link_never_follows_the_host_header(self):
        self.register("host@example.com")
        self.forgot("host@example.com", headers={"Host": "evil.example", "X-Forwarded-Host": "evil.example"})
        self.assertNotIn("evil.example", self.sent[0][2] + self.sent[0][3])
        self.assertIn(BASE, self.sent[0][2])

    def test_a_new_request_replaces_the_old_link(self):
        self.register("two@example.com")
        self.forgot("two@example.com")
        self.forgot("two@example.com")
        first, second = token_in(self.sent[0]), token_in(self.sent[1])
        self.assertNotEqual(first, second)
        self.assertEqual(self.reset(first).status_code, 400)
        self.assertEqual(self.reset(second).status_code, 200)

    def test_one_email_gets_a_few_links_an_hour_and_one_address_a_few_requests(self):
        self.register("flood@example.com")
        client = TestClient(self.app)
        codes = [self.forgot("flood@example.com", client=client).status_code for _ in range(5)]
        self.assertEqual(codes, [200] * 5)                       # the page is never told it was cut off ...
        self.assertEqual(len(self.sent), auth.RESET_ASKS_PER_EMAIL)   # ... but only three mails went out
        codes = [self.forgot(f"x{i}@example.com", client=client).status_code for i in range(10)]
        self.assertEqual(codes[:3], [200] * 3)
        self.assertEqual(codes[-1], 429)

    def test_a_mail_that_cannot_be_sent_does_not_change_the_answer(self):
        self.register("down@example.com")
        with mock.patch.object(mailer, "send", side_effect=mailer.MailError("the mail service answered 500")):
            with self.assertLogs("detour", level="WARNING") as logged:
                res = self.forgot("down@example.com")
        self.assertEqual((res.status_code, res.json()), (200, {"ok": True}))
        self.assertIn("could not send mail", logged.output[0])

    # ---- using a link ----

    def test_the_link_sets_a_new_password_and_signs_everything_else_out(self):
        self.register("use@example.com")
        phone = TestClient(self.app)
        phone.post("/api/auth/login", json={"email": "use@example.com", "password": "correct horse"})
        self.assertEqual(phone.get("/api/me").status_code, 200)
        self.forgot("use@example.com")
        token = token_in(self.sent[0])
        browser = TestClient(self.app)
        res = self.reset(token, "a brand new one", client=browser)
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["user"], {"email": "use@example.com", "name": "Ana"})
        self.assertIn("httponly", res.headers["set-cookie"].lower())
        self.assertEqual(browser.get("/api/me").status_code, 200)       # this browser is signed in
        self.assertEqual(phone.get("/api/me").status_code, 401)         # the phone, and the first browser, are not
        self.assertEqual(self.client.get("/api/me").status_code, 401)
        fresh = TestClient(self.app)
        self.assertEqual(fresh.post("/api/auth/login", json={"email": "use@example.com", "password": "correct horse"}).status_code, 401)
        self.assertEqual(fresh.post("/api/auth/login", json={"email": "use@example.com", "password": "a brand new one"}).status_code, 200)
        self.assertEqual(self.sent[-1][1], "Your Detour password was changed")     # the notice

    def test_a_link_works_once(self):
        self.register("once@example.com")
        self.forgot("once@example.com")
        token = token_in(self.sent[0])
        self.assertEqual(self.reset(token).status_code, 200)
        again = self.reset(token, "another password")
        self.assertEqual(again.status_code, 400)
        self.assertIn("expired or was already used", again.json()["detail"])

    def test_an_old_link_does_not_work(self):
        self.register("late@example.com")
        self.forgot("late@example.com")
        token = token_in(self.sent[0])
        conn = db.connect()
        conn.execute("UPDATE password_resets SET expires_at = '2000-01-01T00:00:00+00:00'")
        conn.commit()
        conn.close()
        self.assertEqual(self.reset(token).status_code, 400)

    def test_a_short_password_does_not_use_up_the_link(self):
        self.register("short@example.com")
        self.forgot("short@example.com")
        token = token_in(self.sent[0])
        self.assertEqual(self.reset(token, "short").status_code, 400)
        self.assertEqual(self.reset(token, "long enough now").status_code, 200)

    def test_guessing_links_is_slowed_down(self):
        client = TestClient(self.app)
        codes = [self.reset(f"not-a-real-token-{i}", client=client).status_code for i in range(7)]
        self.assertEqual(codes, [400] * 5 + [429] * 2)

    def test_changing_a_password_in_the_account_mails_a_notice(self):
        self.register("note@example.com")
        res = self.client.post("/api/me/password", json={"current": "correct horse", "new": "a different one"})
        self.assertEqual(res.status_code, 200)
        self.assertEqual([m[0] for m in self.sent], ["note@example.com"])
        self.assertEqual(self.sent[0][1], "Your Detour password was changed")

    def test_without_a_mail_service_nothing_is_sent_and_changing_a_password_still_works(self):
        self.register("quiet@example.com")
        with mock.patch.dict(os.environ, CLEAN):
            res = self.client.post("/api/me/password", json={"current": "correct horse", "new": "a different one"})
        self.assertEqual(res.status_code, 200)
        self.assertEqual(self.sent, [])

    def test_deleting_an_account_removes_its_links(self):
        self.register("gone@example.com")
        self.forgot("gone@example.com")
        self.assertEqual(self.client.request("DELETE", "/api/me", json={"password": "correct horse"}).status_code, 200)
        conn = db.connect()
        left = conn.execute("SELECT COUNT(*) AS n FROM password_resets WHERE user_id NOT IN (SELECT id FROM users)").fetchone()["n"]
        conn.close()
        self.assertEqual(left, 0)


class MailerTests(unittest.TestCase):
    def setUp(self):
        self.env = mock.patch.dict(os.environ, CLEAN)
        self.env.start()
        self.calls = []
        self.post = mock.patch.object(mailer, "_post", lambda url, headers, payload: self.calls.append((url, headers, payload)))
        self.post.start()

    def tearDown(self):
        self.post.stop()
        self.env.stop()

    def test_which_service_is_used(self):
        self.assertIsNone(mailer.provider())
        os.environ["RESEND_API_KEY"] = "re_x"
        self.assertIsNone(mailer.provider())                  # a key needs a sender address
        os.environ["DETOUR_MAIL_FROM"] = "Detour <no-reply@detour.example>"
        self.assertEqual(mailer.provider(), "resend")
        os.environ["RESEND_API_KEY"] = ""
        os.environ["BREVO_API_KEY"] = "xkeysib-x"
        self.assertEqual(mailer.provider(), "brevo")
        os.environ["BREVO_API_KEY"] = ""
        os.environ["DETOUR_MAIL_CONSOLE"] = "1"
        self.assertEqual(mailer.provider(), "console")

    def test_the_address_for_links_comes_from_the_environment(self):
        os.environ["DETOUR_MAIL_CONSOLE"] = "1"
        self.assertIsNone(mailer.public_url("https://evil.example/api/auth/forgot"))
        self.assertEqual(mailer.public_url("http://localhost:8000/api/x"), "http://localhost:8000")     # trying it on this computer
        os.environ["RENDER_EXTERNAL_URL"] = "https://detour.onrender.com/"
        self.assertEqual(mailer.public_url("https://evil.example/"), "https://detour.onrender.com")
        os.environ["DETOUR_PUBLIC_URL"] = "https://detour.example"
        self.assertEqual(mailer.public_url(), "https://detour.example")                                # the explicit one wins
        os.environ["DETOUR_PUBLIC_URL"] = "javascript:alert(1)"
        self.assertEqual(mailer.public_url(), "https://detour.onrender.com")

    def test_resend_request(self):
        os.environ.update(RESEND_API_KEY=" re_secret ", DETOUR_MAIL_FROM="Detour <no-reply@detour.example>")
        mailer.send("ana@example.com", "Hi", "plain", "<p>html</p>")
        url, headers, payload = self.calls[0]
        self.assertEqual(url, "https://api.resend.com/emails")
        self.assertEqual(headers, {"Authorization": "Bearer re_secret"})
        self.assertEqual(payload, {"from": "Detour <no-reply@detour.example>", "to": ["ana@example.com"], "subject": "Hi",
                                   "text": "plain", "html": "<p>html</p>"})

    def test_brevo_request(self):
        os.environ.update(BREVO_API_KEY="xkeysib-secret", DETOUR_MAIL_FROM="Detour <no-reply@detour.example>")
        mailer.send("ana@example.com", "Hi", "plain", "<p>html</p>")
        url, headers, payload = self.calls[0]
        self.assertEqual(url, "https://api.brevo.com/v3/smtp/email")
        self.assertEqual(headers, {"api-key": "xkeysib-secret"})
        self.assertEqual(payload["sender"], {"name": "Detour", "email": "no-reply@detour.example"})
        self.assertEqual(payload["to"], [{"email": "ana@example.com"}])
        self.assertEqual((payload["textContent"], payload["htmlContent"]), ("plain", "<p>html</p>"))
        os.environ["DETOUR_MAIL_FROM"] = "no-reply@detour.example"       # a bare address works too
        mailer.send("ana@example.com", "Hi", "plain", "<p>html</p>")
        self.assertEqual(self.calls[1][2]["sender"], {"name": "Detour", "email": "no-reply@detour.example"})

    def test_console_mode_prints_and_sends_nothing(self):
        os.environ["DETOUR_MAIL_CONSOLE"] = "1"
        with mock.patch("sys.stderr") as err:
            mailer.send("ana@example.com", "Hi", "the text", "<p>x</p>")
        self.assertEqual(self.calls, [])
        self.assertTrue(err.write.called)

    def test_no_service_is_an_error(self):
        with self.assertRaises(mailer.MailError):
            mailer.send("ana@example.com", "Hi", "t", "h")

    def test_what_a_person_typed_is_escaped_in_the_html(self):
        subject, text, body = mailer.reset_message('<script>alert(1)</script> "Ana"', f'{BASE}/#reset/abc"onmouseover="x', 60)
        self.assertNotIn("<script>", body)
        self.assertNotIn('"onmouseover', body)
        self.assertIn("60 minutes", text)
        self.assertIn("&lt;script&gt;", body)
        self.assertEqual(subject, "Reset your Detour password")

    def test_service_errors_become_mail_errors(self):
        self.post.stop()
        try:
            boom = urllib.error.HTTPError("u", 403, "Forbidden", {}, None)
            boom.read = lambda n=-1: b'{"message":"only your own address"}'
            with mock.patch("urllib.request.urlopen", side_effect=boom):
                with self.assertRaises(mailer.MailError) as caught:
                    mailer._post("https://example.invalid", {}, {})
            self.assertIn("403", str(caught.exception))
            self.assertIn("only your own address", str(caught.exception))
            with mock.patch("urllib.request.urlopen", side_effect=urllib.error.URLError("no route")):
                with self.assertRaises(mailer.MailError):
                    mailer._post("https://example.invalid", {}, {})
        finally:
            self.post.start()


if __name__ == "__main__":
    unittest.main()

import json
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

from server import auth, db, reminders

NOW = datetime(2030, 4, 1, 9, 30, tzinfo=timezone.utc)


def item(key, at, **kw):
    return {"key": key, "at": at.isoformat().replace("+00:00", "Z"), "until": "2030-04-03", "title": f"Check in {key}",
            "text": "Online check-in opens 24 hours before.", "to": "/trip/sp/bookings", "trip": "Spain", **kw}


class Clean(unittest.TestCase):
    def test_keeps_only_real_reminders(self):
        out = reminders.clean({"email": True, "list": [
            item("sp:a", NOW),
            {"key": "bad key with spaces", "at": NOW.isoformat(), "until": "2030-04-03"},
            {"key": "sp:b", "at": "not a time", "until": "2030-04-03"},
            item("sp:c", NOW, to="https://evil.example/x", title="x" * 500),
        ]})
        self.assertEqual([r["key"] for r in out["list"]], ["sp:a", "sp:c"])
        self.assertEqual(out["list"][1]["to"], "")
        self.assertEqual(len(out["list"][1]["title"]), 120)
        with self.assertRaises(ValueError):
            reminders.clean(["nope"])

    def test_due_now_not_too_late_not_twice(self):
        store = reminders.clean({"list": [item("a", NOW - timedelta(hours=1)), item("b", NOW + timedelta(hours=2)),
                                          item("c", NOW - timedelta(days=2)), item("d", NOW - timedelta(minutes=5))]})
        self.assertEqual([r["key"] for r in reminders.due(store, {"d"}, NOW)], ["a"])
        self.assertEqual(reminders.due({**store, "email": False}, set(), NOW), [])


class Run(unittest.TestCase):
    def setUp(self):
        self.conn = db.memory()
        db.create_schema(self.conn)
        self.uid = auth.create_user(self.conn, "ana@example.com", "Ana Diaz", "correct horse")
        auth.put_data(self.conn, self.uid, "reminders", {"email": True, "list": [item("sp:a", NOW - timedelta(hours=1)), item("sp:b", NOW - timedelta(minutes=10)), item("sp:c", NOW + timedelta(days=1))]})

    def test_emails_what_came_due_once(self):
        sent = []
        with mock.patch.object(reminders.mailer, "provider", return_value="resend"), \
             mock.patch.object(reminders.mailer, "public_url", return_value="https://detour.example"), \
             mock.patch.object(reminders.mailer, "send", side_effect=lambda *a: sent.append(a)):
            self.assertEqual(reminders.run(self.conn, now=NOW, log=lambda m: None), 1)
            self.assertEqual(reminders.run(self.conn, now=NOW + timedelta(minutes=30), log=lambda m: None), 0)
        to, subject, text, body = sent[0]
        self.assertEqual(to, "ana@example.com")
        self.assertEqual(subject, "2 reminders for your trips")
        self.assertIn("Hi Ana", text)
        self.assertIn("https://detour.example/trip/sp/bookings", body)

    def test_turned_off_sends_nothing(self):
        auth.put_data(self.conn, self.uid, "reminders", {"email": False, "list": [item("sp:a", NOW - timedelta(hours=1))]})
        with mock.patch.object(reminders.mailer, "provider", return_value="resend"), mock.patch.object(reminders.mailer, "send") as send:
            self.assertEqual(reminders.run(self.conn, now=NOW, log=lambda m: None), 0)
        send.assert_not_called()

    def test_kept_through_the_data_api_cleaned(self):
        auth.put_data(self.conn, self.uid, "reminders", {"list": [item("sp:x", NOW, to="javascript:alert(1)")]})
        kept = auth.all_data(self.conn, self.uid)["reminders"]["value"]
        self.assertEqual(kept["list"][0]["to"], "")
        self.assertTrue(kept["email"])
        self.assertEqual(json.loads(json.dumps(kept))["list"][0]["key"], "sp:x")


if __name__ == "__main__":
    unittest.main()

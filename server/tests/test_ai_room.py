"""The AI's daily limits: one for everyone together, and one for each person, so one keen user cannot use up the day."""
import unittest
from unittest import mock

from starlette.requests import Request

from server import app as app_module, db


def asking(cookie=None, ip="1.2.3.4"):
    headers = [(b"cookie", f"{app_module.COOKIE}={cookie}".encode())] if cookie else []
    return Request({"type": "http", "headers": headers, "client": (ip, 1), "method": "GET", "path": "/"})


class AiRoom(unittest.TestCase):
    def setUp(self):
        self.conn = db.connect(path=":memory:")
        db.create_schema(self.conn)
        app_module._ai_people.clear()

    def test_each_person_has_their_own_limit(self):
        with mock.patch.object(app_module, "AI_PER_PERSON_DAILY", 3):
            self.assertEqual([app_module._ai_room(self.conn, asking("ana")) for _ in range(4)], [True, True, True, False])
            self.assertTrue(app_module._ai_room(self.conn, asking("ben")))                 # someone else still can
            self.assertTrue(app_module._ai_room(self.conn, asking(ip="5.6.7.8")))          # and a visitor not signed in

    def test_the_limit_for_everyone_comes_first(self):
        with mock.patch.object(app_module, "CHAT_DAILY_LIMIT", 0):
            self.assertFalse(app_module._ai_room(self.conn, asking("ana")))
        self.assertEqual(app_module._ai_people, {})                                        # and was not counted

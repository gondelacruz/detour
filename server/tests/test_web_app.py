"""The app (web/dist) at the site's root: its files, its screens (any other path gets index.html), the old /v2/ addresses,
and nothing outside web/dist."""
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from server import app as app_module


class WebAppTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        dist = Path(self.tmp.name) / "dist"
        (dist / "assets").mkdir(parents=True)
        (dist / "index.html").write_text("<div id=root></div>")
        (dist / "assets" / "index-abc.js").write_text("console.log(1)")
        (Path(self.tmp.name) / "secret.txt").write_text("no")
        self.patch = mock.patch.object(app_module, "WEB_DIST", dist)
        self.patch.start()
        self.client = TestClient(app_module.app)

    def tearDown(self):
        self.patch.stop()
        self.tmp.cleanup()

    def test_files_and_screens(self):
        js = self.client.get("/assets/index-abc.js")
        self.assertEqual(js.status_code, 200)
        self.assertIn("immutable", js.headers["cache-control"])
        for screen in ("/", "/board", "/trip/abc123/places", "/reset/sometoken123"):
            res = self.client.get(screen)
            self.assertEqual(res.status_code, 200)
            self.assertIn("root", res.text)
            self.assertEqual(res.headers["cache-control"], "no-cache")

    def test_old_v2_addresses_go_to_the_same_screen(self):
        self.assertEqual(self.client.get("/v2", follow_redirects=False).headers["location"], "/")
        self.assertEqual(self.client.get("/v2/", follow_redirects=False).headers["location"], "/")
        self.assertEqual(self.client.get("/v2/trip/abc/schedule", follow_redirects=False).headers["location"], "/trip/abc/schedule")

    def test_the_api_is_never_the_app(self):
        got = self.client.get("/api/no-such-thing")
        self.assertEqual(got.status_code, 404)
        self.assertNotIn("<html", got.text.lower())            # an unknown API path is an error, never the app's page

    def test_nothing_outside_dist(self):
        for path in ("/../secret.txt", "/%2e%2e/secret.txt", "/assets/../../secret.txt", "/server/app.py", "/.git/config"):
            self.assertNotEqual(self.client.get(path).text, "no", path)
            self.assertNotIn("import", self.client.get(path).text[:200], path)

    def test_not_built(self):
        with mock.patch.object(app_module, "WEB_DIST", Path(self.tmp.name) / "missing"):
            self.assertEqual(self.client.get("/board").status_code, 503)


if __name__ == "__main__":
    unittest.main()

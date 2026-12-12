"""The v2 React app at /v2/: its files, its screens (any other path gets index.html) and nothing outside web/dist."""
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from server import app as app_module


class V2AppTests(unittest.TestCase):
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
        self.assertEqual(self.client.get("/v2", follow_redirects=False).headers["location"], "/v2/")
        js = self.client.get("/v2/assets/index-abc.js")
        self.assertEqual(js.status_code, 200)
        self.assertIn("immutable", js.headers["cache-control"])
        for screen in ("/v2/", "/v2/board", "/v2/trip/abc123/places"):
            res = self.client.get(screen)
            self.assertEqual(res.status_code, 200)
            self.assertIn("root", res.text)
            self.assertEqual(res.headers["cache-control"], "no-cache")

    def test_nothing_outside_dist(self):
        for path in ("/v2/../secret.txt", "/v2/%2e%2e/secret.txt", "/v2/assets/../../secret.txt"):
            self.assertNotEqual(self.client.get(path).text, "no", path)

    def test_not_built(self):
        with mock.patch.object(app_module, "WEB_DIST", Path(self.tmp.name) / "missing"):
            self.assertEqual(self.client.get("/v2/board").status_code, 503)


if __name__ == "__main__":
    unittest.main()

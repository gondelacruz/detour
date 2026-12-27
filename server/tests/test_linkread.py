"""Reading a pasted link for a trip's Places: Google Maps names, the guarded fetch, and the places the model may name."""
import json
import socket
import unittest
from unittest import mock

from fastapi.testclient import TestClient

from server import ai_content, linkread
from server import app as app_module


class LinkRead(unittest.TestCase):
    def test_google_maps_names(self):
        self.assertEqual(linkread.maps_place("https://www.google.com/maps/place/Time+Out+Market+Lisboa/@38.7,-9.1,17z"),
                         "Time Out Market Lisboa")
        self.assertEqual(linkread.maps_place("https://maps.google.com/?q=Livraria+Lello"), "Livraria Lello")
        self.assertIsNone(linkread.maps_place("https://maps.google.com/?q=38.7,-9.1"))
        got = linkread.reply("https://www.google.com/maps/place/Pastéis+de+Belém/", [])
        self.assertEqual(got["places"], [{"name": "Pastéis de Belém", "area": "", "note": ""}])

    def test_links_that_are_not_read(self):
        for bad in ("ftp://example.com/x", "https://user:pw@example.com/", "https://example.com:8080/", "x" * 700):
            with self.assertRaises(linkread.LinkError):
                linkread.check_url(bad)
        self.assertEqual(linkread.check_url("example.com/a"), "https://example.com/a")
        self.assertEqual(linkread.check_url("http://example.com/a"), "https://example.com/a")

    def test_private_addresses_are_never_fetched(self):
        for address in ("127.0.0.1", "10.0.0.8", "192.168.1.2", "169.254.169.254", "::1"):
            fake = [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (address, 443))]
            with mock.patch("socket.getaddrinfo", return_value=fake), mock.patch("socket.create_connection") as connect:
                with self.assertRaises(linkread.LinkError):
                    linkread.fetch("https://innocent.example/")
                connect.assert_not_called()

    def test_a_redirect_is_checked_too(self):
        class Res:
            status = 302
            def getheader(self, name, default=None):
                return "https://internal.example/" if name == "Location" else default
        addresses = {"public.example": "93.184.216.34", "internal.example": "10.1.2.3"}

        def resolve(host, *a, **k):
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (addresses[host], 443))]
        with mock.patch("socket.getaddrinfo", side_effect=resolve), \
                mock.patch.object(linkread._PinnedHTTPS, "request"), \
                mock.patch.object(linkread._PinnedHTTPS, "getresponse", return_value=Res()):
            with self.assertRaises(linkread.LinkError):
                linkread.fetch("https://public.example/")

    def test_the_model_names_the_places(self):
        said = {"source": "tiktok", "title": "10 ramen spots in Tokyo #ichiran #afuri", "text": "", "author": "ramenhunter",
                "url": "https://www.tiktok.com/@r/video/1", "maps_name": None}
        answer = json.dumps({"places": [{"name": "Ichiran", "area": "Shibuya", "note": "Solo booths", "kind": "Restaurant"}, {"name": "Afuri", "kind": "spaceship"},
                                        {"name": "ichiran"}, {"name": ""}]})
        got = linkread.reply(said["url"], ["Tokyo"], call=lambda *a, **k: answer, reader=lambda url: said)
        self.assertTrue(got["by_ai"])
        self.assertEqual([p["name"] for p in got["places"]], ["Ichiran", "Afuri"])
        self.assertEqual([p["kind"] for p in got["places"]], ["restaurant", "other"])

    def test_pinterest_links_are_known(self):
        self.assertEqual(linkread.source_of("www.pinterest.co.uk"), "pinterest")
        self.assertEqual(linkread.source_of("pin.it"), "pinterest")

    def test_without_the_model_the_title_is_the_place(self):
        said = {"source": "web", "title": "Café A Brasileira | Lisbon Guide", "text": "A famous café in Chiado.", "author": "",
                "url": "https://x.example/", "maps_name": None}

        def broken(*a, **k):
            raise ai_content.NotConfigured("no")
        got = linkread.reply(said["url"], [], call=broken, reader=lambda url: said)
        self.assertEqual(got["places"][0]["name"], "Café A Brasileira")
        self.assertFalse(got["by_ai"])

    def test_the_posts_own_picture(self):
        cover = "https://p16-sign.tiktokcdn.com/obj/cover.jpeg"
        with mock.patch.object(linkread, "fetch", return_value=("https://www.tiktok.com/oembed", "application/json",
                               json.dumps({"title": "go hungry", "author_name": "madridfood", "thumbnail_url": cover}))):
            got = linkread.preview("https://www.tiktok.com/@madridfood/video/1")
        self.assertEqual((got["image"], got["video"], got["author"]), (cover, True, "madridfood"))
        page = '<html><head><meta property="og:image" content="/img/casa.jpg"><meta property="og:title" content="Casa Lucio"></head></html>'
        with mock.patch.object(linkread, "fetch", return_value=("https://casalucio.es/", "text/html", page)):
            got = linkread.preview("https://casalucio.es/")
        self.assertEqual((got["image"], got["video"]), ("https://casalucio.es/img/casa.jpg", False))
        with mock.patch.object(linkread, "fetch", return_value=("http://x.es/", "text/html", '<meta property="og:image" content="javascript:alert(1)">')):
            self.assertEqual(linkread.preview("https://x.es/")["image"], "")

    def test_where_the_post_plays(self):
        self.assertEqual(linkread.embed_of("https://www.tiktok.com/@madridfood/video/7301234567890123456?lang=en"),
                         "https://www.tiktok.com/player/v1/7301234567890123456")
        self.assertEqual(linkread.embed_of("https://vm.tiktok.com/ZMabc/", "7301234567890123456"), "https://www.tiktok.com/player/v1/7301234567890123456")
        self.assertEqual(linkread.embed_of("https://youtu.be/dQw4w9WgXcQ?t=3"), "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ")
        self.assertEqual(linkread.embed_of("https://www.youtube.com/shorts/dQw4w9WgXcQ"), "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ")
        self.assertEqual(linkread.embed_of("https://www.instagram.com/reel/C9xYz_12AbC/?igsh=1"), "https://www.instagram.com/reel/C9xYz_12AbC/embed/")
        self.assertEqual(linkread.embed_of("https://www.instagram.com/madrid.eats/p/C9xYz_12AbC/"), "https://www.instagram.com/p/C9xYz_12AbC/embed/")
        self.assertEqual(linkread.embed_of("https://casalucio.es/video/12345678"), "")
        self.assertEqual(linkread.embed_of("https://vm.tiktok.com/x/", "1; drop"), "")
        # Instagram's sign-in wall: still a post that plays
        with mock.patch.object(linkread, "fetch", side_effect=linkread.LinkError("blocked")):
            got = linkread.preview("https://www.instagram.com/reel/C9xYz_12AbC/")
        self.assertEqual((got["embed"], got["video"]), ("https://www.instagram.com/reel/C9xYz_12AbC/embed/", True))

    def test_the_endpoint_says_what_is_wrong(self):
        client = TestClient(app_module.app)
        res = client.post("/api/link/places", json={"url": "ftp://nope/x"})
        self.assertEqual(res.status_code, 400)
        ok = client.post("/api/link/places", json={"url": "https://www.google.com/maps/place/Livraria+Lello/"})
        self.assertEqual(ok.json()["places"][0]["name"], "Livraria Lello")


if __name__ == "__main__":
    unittest.main()

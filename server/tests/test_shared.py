"""Shared itineraries (members, merging two saves) and travel documents, through the API on a temporary database."""
import uuid
import copy
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient

from server import auth, db, shared, sharing_routes

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64


def doc(items=(), day_id="d_aaaa1111", trip="Lisbon-demo1"):
    return {"id": trip, "title": "Lisbon", "depart": "2027-03-01", "people": 3, "stops": [{"name": "Lisbon", "nights": 2}],
            "days": [{"id": day_id, "stop": "Lisbon", "title": "Day 1",
                      "items": [{"id": f"i_{k:08d}", "when": "Morning", "kind": "sight", "name": n, "source": "manual"}
                                for k, n in enumerate(items, 1)]},
                     {"id": "d_bbbb2222", "stop": "Lisbon", "title": "Day 2", "items": []}]}


def names(d, day=0):
    return [i["name"] for i in d["days"][day]["items"]]


class MergeTests(unittest.TestCase):
    def test_two_people_add_different_places_to_one_day(self):
        base = doc(["Belem Tower"])
        theirs = copy.deepcopy(base); theirs["days"][0]["items"].append({"id": "i_theirs01", "name": "Alfama", "kind": "walk"})
        mine = copy.deepcopy(base); mine["days"][0]["items"].append({"id": "i_mine0001", "name": "Time Out Market", "kind": "food"})
        out = shared.merge(base, theirs, mine)
        self.assertEqual(sorted(names(out)), ["Alfama", "Belem Tower", "Time Out Market"])

    def test_a_change_only_they_made_survives_an_untouched_save(self):
        base = doc(["A"])
        theirs = copy.deepcopy(base); theirs["title"] = "Lisbon with friends"
        out = shared.merge(base, theirs, copy.deepcopy(base))
        self.assertEqual(out["title"], "Lisbon with friends")

    def test_same_field_changed_by_both_the_saver_wins(self):
        base = doc()
        theirs = copy.deepcopy(base); theirs["title"] = "Theirs"
        mine = copy.deepcopy(base); mine["title"] = "Mine"
        self.assertEqual(shared.merge(base, theirs, mine)["title"], "Mine")

    def test_removed_by_one_and_edited_by_the_other_keeps_the_edit_but_my_removal_wins(self):
        base = doc(["A", "B"])
        theirs = copy.deepcopy(base); del theirs["days"][0]["items"][0]               # they removed A
        mine = copy.deepcopy(base); mine["days"][0]["items"][0]["note"] = "book ahead"   # I edited A
        self.assertEqual(names(shared.merge(base, theirs, mine)), ["A", "B"])
        mine2 = copy.deepcopy(base); del mine2["days"][0]["items"][1]                  # I removed B, they did not touch it
        self.assertEqual(names(shared.merge(base, theirs, mine2)), [])

    def test_one_adds_a_day_while_another_edits_a_place(self):
        base = doc(["A"])
        theirs = copy.deepcopy(base); theirs["days"][0]["items"][0]["note"] = "go early"
        mine = copy.deepcopy(base); mine["days"].append({"id": "d_cccc3333", "stop": "Lisbon", "title": "Day 3", "items": []})
        out = shared.merge(base, theirs, mine)
        self.assertEqual(len(out["days"]), 3)
        self.assertEqual(out["days"][0]["items"][0]["note"], "go early")

    def test_summary_says_what_changed(self):
        self.assertEqual(shared.summarize(doc(["A"]), doc(["A", "B"])), "added B")
        self.assertEqual(shared.summarize(doc(["A", "B"]), doc(["A"])), "removed B")
        self.assertEqual(shared.summarize(doc(["A"]), doc(["A", "B", "C"])), "added B and 1 more")

    def test_sniff_decides_by_bytes(self):
        self.assertEqual(shared.sniff(PNG, "x.pdf"), "image/png")
        self.assertEqual(shared.sniff(b"%PDF-1.4 hi", "x.png"), "application/pdf")
        self.assertIsNone(shared.sniff(b"MZ\x90\x00\x03\x00\x00\x00\x04\x00\xff\xff\x00\x00", "x.png"))
        self.assertEqual(shared.sniff(b"Booking ref: ABC123", "note.txt"), "text/plain")


class SharedApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.patch = mock.patch.object(db, "DB_PATH", Path(cls.tmp.name) / "shared.db")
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
        sharing_routes._uploads.clear()

    def person(self, name):
        client = TestClient(self.app)
        res = client.post("/api/auth/register", json={"email": f"{name.lower()}{uuid.uuid4().hex[:10]}@example.com", "password": "correct horse", "name": name})
        self.assertEqual(res.status_code, 201)
        return client

    def start(self, owner, **kw):
        res = owner.post("/api/shared", json={"doc": doc(**kw)})
        self.assertEqual(res.status_code, 201, res.text)
        return res.json()

    def test_sharing_needs_an_account(self):
        self.assertEqual(TestClient(self.app).post("/api/shared", json={"doc": doc()}).status_code, 401)

    def test_start_invite_join_and_both_see_each_other(self):
        ana, omar = self.person("Ana"), self.person("Omar")
        started = self.start(ana, items=["Belem Tower"])
        self.assertEqual(started["role"], "owner")
        preview = TestClient(self.app).get(f"/api/shared/invite/{started['invite']}")      # no sign-in needed to look
        self.assertEqual(preview.json()["owner"], "Ana")
        self.assertEqual(omar.get(f"/api/shared/{started['id']}").status_code, 404)          # not in it yet
        joined = omar.post(f"/api/shared/invite/{started['invite']}").json()
        self.assertEqual(joined["role"], "editor")
        self.assertEqual([m["name"] for m in joined["members"]], ["Ana", "Omar"])
        self.assertEqual(names(joined["doc"]), ["Belem Tower"])
        self.assertNotIn("shared", joined["doc"])

    def test_two_saves_from_the_same_version_are_merged(self):
        ana, omar = self.person("Ana"), self.person("Omar")
        s = self.start(ana, items=["Belem Tower"])
        omar.post(f"/api/shared/invite/{s['invite']}")
        base = ana.get(f"/api/shared/{s['id']}").json()
        mine, theirs = copy.deepcopy(base["doc"]), copy.deepcopy(base["doc"])
        mine["days"][0]["items"].append({"id": "i_ana00001", "name": "Alfama", "kind": "walk"})
        theirs["days"][0]["items"].append({"id": "i_omar0001", "name": "Pasteis", "kind": "food"})
        first = ana.put(f"/api/shared/{s['id']}", json={"doc": mine, "base_version": base["version"]}).json()
        self.assertFalse(first["merged"])
        second = omar.put(f"/api/shared/{s['id']}", json={"doc": theirs, "base_version": base["version"]}).json()
        self.assertTrue(second["merged"])
        self.assertEqual(sorted(names(second["doc"])), ["Alfama", "Belem Tower", "Pasteis"])
        again = ana.get(f"/api/shared/{s['id']}", params={"since": first["version"]}).json()
        self.assertTrue(again["changed"])
        self.assertEqual(sorted(names(again["doc"])), ["Alfama", "Belem Tower", "Pasteis"])
        quiet = ana.get(f"/api/shared/{s['id']}", params={"since": again["version"]}).json()
        self.assertFalse(quiet["changed"])
        self.assertNotIn("doc", quiet)
        self.assertTrue(any("added" in a["text"] for a in quiet["activity"]))

    def test_someone_who_is_not_in_the_trip_cannot_save_or_read(self):
        ana, eve = self.person("Ana"), self.person("Eve")
        s = self.start(ana)
        self.assertEqual(eve.put(f"/api/shared/{s['id']}", json={"doc": doc(), "base_version": 1}).status_code, 404)
        self.assertEqual(eve.get(f"/api/trips/s:{s['id']}/files").status_code, 404)

    def test_owner_controls(self):
        ana, omar = self.person("Ana"), self.person("Omar")
        s = self.start(ana)
        joined = omar.post(f"/api/shared/invite/{s['invite']}").json()
        omar_id = next(m["id"] for m in joined["members"] if m["name"] == "Omar")
        self.assertEqual(omar.post(f"/api/shared/{s['id']}/invite").status_code, 403)          # only the owner changes the link
        new_link = ana.post(f"/api/shared/{s['id']}/invite").json()["invite"]
        self.assertNotEqual(new_link, s["invite"])
        self.assertEqual(TestClient(self.app).get(f"/api/shared/invite/{s['invite']}").status_code, 404)
        self.assertEqual(omar.delete(f"/api/shared/{s['id']}/members/{omar_id}").status_code, 403)
        self.assertEqual(ana.delete(f"/api/shared/{s['id']}/members/{omar_id}").status_code, 200)
        self.assertEqual(omar.get(f"/api/shared/{s['id']}").status_code, 404)
        omar.post(f"/api/shared/invite/{new_link}")
        self.assertEqual(omar.post(f"/api/shared/{s['id']}/leave").status_code, 200)
        self.assertEqual(ana.post(f"/api/shared/{s['id']}/leave").status_code, 400)             # the owner cannot leave
        self.assertEqual(ana.delete(f"/api/shared/{s['id']}").status_code, 200)
        self.assertEqual(ana.get(f"/api/shared/{s['id']}").status_code, 404)

    def test_documents_private_then_shared(self):
        ana, omar, eve = self.person("Ana"), self.person("Omar"), self.person("Eve")
        up = ana.post("/api/trips/p:Lisbon-demo1/files", content=PNG,
                      headers={"X-File-Name": "boarding%20pass.png", "X-Label": "boarding", "X-Code": "ABC123", "X-Note": "Seat 12A"})
        self.assertEqual(up.status_code, 201, up.text)
        file = up.json()
        self.assertEqual((file["mime"], file["label"], file["code"], file["name"]), ("image/png", "boarding", "ABC123", "boarding pass.png"))
        self.assertEqual(ana.get(f"/api/files/{file['id']}").content, PNG)
        self.assertEqual(omar.get(f"/api/files/{file['id']}").status_code, 404)                 # private: only the owner
        s = self.start(ana)                                                                      # sharing hands the file to the group
        omar.post(f"/api/shared/invite/{s['invite']}")
        self.assertEqual(omar.get(f"/api/files/{file['id']}").content, PNG)
        listed = omar.get(f"/api/trips/s:{s['id']}/files").json()["files"]
        self.assertEqual([f["code"] for f in listed], ["ABC123"])
        self.assertEqual(eve.get(f"/api/files/{file['id']}").status_code, 404)
        res = omar.patch(f"/api/files/{file['id']}", json={"code": "ZZZ999", "label": "ticket"})
        self.assertEqual(res.status_code, 200)
        self.assertEqual(omar.get(f"/api/trips/s:{s['id']}/files").json()["files"][0]["code"], "ZZZ999")
        self.assertEqual(omar.delete(f"/api/files/{file['id']}").status_code, 200)
        self.assertEqual(omar.get(f"/api/files/{file['id']}").status_code, 404)

    def test_files_are_checked(self):
        ana = self.person("Ana")
        bad = ana.post("/api/trips/p:x/files", content=b"MZ\x90\x00\x03\x00\x00\x00\x04\x00\xff\xff\x00\x00\x00", headers={"X-File-Name": "a.png"})
        self.assertEqual(bad.status_code, 415)
        self.assertEqual(ana.post("/api/trips/p:x/files", content=b"", headers={"X-File-Name": "a.png"}).status_code, 400)
        big = ana.post("/api/trips/p:x/files", content=PNG + b"0" * (shared.MAX_FILE_BYTES + 5), headers={"X-File-Name": "a.png"})
        self.assertEqual(big.status_code, 413)
        pdf = ana.post("/api/trips/p:x/files", content=b"%PDF-1.4 hello", headers={"X-File-Name": "../../etc/ticket.pdf"})
        self.assertEqual(pdf.json()["name"], "ticket.pdf")
        got = ana.get(f"/api/files/{pdf.json()['id']}")
        self.assertEqual(got.headers["x-content-type-options"], "nosniff")
        self.assertEqual(TestClient(self.app).get(f"/api/files/{pdf.json()['id']}").status_code, 401)
        html = ana.post("/api/trips/p:x/files", content=b"hello <script>x</script>", headers={"X-File-Name": "a.html"}).json()
        self.assertEqual(html["mime"], "text/plain")                                             # never served as a page
        self.assertIn("sandbox", ana.get(f"/api/files/{html['id']}").headers["content-security-policy"])

    def test_the_browsers_shared_marker_survives_the_account_copy(self):
        from server import itinerary
        d = doc(); d["shared"] = {"id": "abcdef123", "role": "editor", "version": 4, "dirty": True}
        self.assertEqual(itinerary.clean_document(d)["shared"], {"id": "abcdef123", "role": "editor", "version": 4, "dirty": True})
        d["shared"] = {"id": "../x"}
        self.assertNotIn("shared", itinerary.clean_document(d))


if __name__ == "__main__":
    unittest.main()


def trip_doc():
    return {"app": "trip", "id": "t_spain1", "title": "Spain with friends", "people": [{"id": "p1", "name": "Ana", "user": 1}],
            "destination": {"name": "Spain", "kind": "country", "country": "Spain"}, "dates": {"start": "2027-04-01", "end": "2027-04-06", "flexible": False},
            "plan": {"option": "A", "label": "", "stops": [{"name": "Madrid", "nights": 3}, {"name": "Seville", "nights": 2}]},
            "board": {"theme": "paper", "blocks": [{"id": "b1", "type": "note", "size": "full", "items": ["a", "b"]}]},
            "schedule": {"days": [{"id": "d1", "stop": "Madrid", "title": "Prado", "items": [{"id": "i1", "when": "Morning", "kind": "museum", "name": "Prado"}]}],
                         "pool": {}, "stay": [], "tips": [], "ai": [], "made": ""},
            "bookings": [], "expenses": [], "rank": 3, "pinned": "2027", "createdAt": "2026-12-01", "updatedAt": "2026-12-01T10:00:00Z"}


class SharedTripsOfTheApp(SharedApiTests):
    """Trips of the app at / are shared whole: people, bookings, money, places, to dos and the days."""

    def test_a_whole_trip_is_shared_and_merged(self):
        ana, omar = self.person("Ana"), self.person("Omar")
        res = ana.post("/api/shared", json={"doc": trip_doc()})
        self.assertEqual(res.status_code, 201, res.text)
        s = res.json()
        preview = TestClient(self.app).get(f"/api/shared/invite/{s['invite']}").json()
        self.assertEqual(preview["stops"], ["Madrid", "Seville"])
        self.assertEqual(preview["app"], "trip")
        joined = omar.post(f"/api/shared/invite/{s['invite']}").json()
        doc = joined["doc"]
        self.assertNotIn("rank", doc)                     # one person's own order is not shared
        self.assertNotIn("pinned", doc)
        self.assertEqual(doc["board"]["blocks"][0]["items"], ["a", "b"])
        mine, theirs = copy.deepcopy(doc), copy.deepcopy(doc)
        mine["bookings"].append({"id": "bk1", "kind": "stay", "title": "Hotel Madrid"})
        mine["schedule"]["days"][0]["items"].append({"id": "i2", "when": "Afternoon", "kind": "walk", "name": "Retiro"})
        theirs["people"].append({"id": "p2", "name": "Omar", "user": 2})
        theirs["expenses"].append({"id": "e1", "what": "Taxi", "amount": 20, "paidBy": "p2", "split": ["p1", "p2"], "date": "2027-04-01", "category": "Transport"})
        first = ana.put(f"/api/shared/{s['id']}", json={"doc": mine, "base_version": joined["version"]}).json()
        second = omar.put(f"/api/shared/{s['id']}", json={"doc": theirs, "base_version": joined["version"]}).json()
        self.assertTrue(second["merged"])
        got = second["doc"]
        self.assertEqual([b["id"] for b in got["bookings"]], ["bk1"])
        self.assertEqual([e["id"] for e in got["expenses"]], ["e1"])
        self.assertEqual([p["name"] for p in got["people"]], ["Ana", "Omar"])
        self.assertEqual([i["name"] for i in got["schedule"]["days"][0]["items"]], ["Prado", "Retiro"])
        self.assertGreater(second["version"], first["version"])
        log = ana.get(f"/api/shared/{s['id']}").json()["activity"]
        self.assertTrue(any("added" in a["text"] for a in log))

    def test_not_a_trip(self):
        ana = self.person("Ana")
        self.assertEqual(ana.post("/api/shared", json={"doc": {"app": "trip", "id": "x y", "title": "T", "people": []}}).status_code, 400)

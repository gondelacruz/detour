"""A trip deck as a PowerPoint file (16:9), built from the deck JSON that deck.build_deck makes.

The slides are the ones the app shows, in the same order, with the same numbers (they are read from the deck, never
recalculated). Photos come from the viewer, which looked them up and read their credits; this module only downloads
them, and only from Wikimedia, and every photo carries its credit line. A photo that cannot be fetched is left out and its
frame says so.
"""
import io
import json
import math
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlparse

from PIL import Image
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.oxml.ns import qn
from pptx.util import Emu, Inches, Pt

MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation"
PHOTO_HOST = "upload.wikimedia.org"
PHOTO_LIMIT_BYTES = 4_000_000
PHOTO_TIMEOUT = 6
USER_AGENT = "Detour/1.0 (student trip planner; trip deck export)"
OUTLINES = Path(__file__).resolve().parent.parent / "data" / "countries.geo.json"

INK = RGBColor(0x1F, 0x1F, 0x1D)
BOARD = RGBColor(0x1C, 0x26, 0x30)
ACCENT = RGBColor(0x9F, 0xD3, 0xE8)
MUTE = RGBColor(0x7A, 0x78, 0x70)
PAPER = RGBColor(0xF4, 0xF3, 0xEF)
WHITE = RGBColor(0xFF, 0xFF, 0xFF)
RULE = RGBColor(0xDC, 0xDA, 0xD2)
SEA = RGBColor(0xE4, 0xF1, 0xF7)
CHIP = {"free": RGBColor(0xDC, 0xEF, 0xDC), "none": RGBColor(0xDC, 0xEF, 0xDC), "live": RGBColor(0xDC, 0xEF, 0xDC),
        "electronic": RGBColor(0xDB, 0xEA, 0xF5), "cached": RGBColor(0xDB, 0xEA, 0xF5), "published": RGBColor(0xDB, 0xEA, 0xF5),
        "visa": RGBColor(0xFB, 0xEA, 0xCB), "estimate": RGBColor(0xFB, 0xEA, 0xCB),
        "banned": RGBColor(0xF6, 0xD6, 0xD3), "unknown": RGBColor(0xEC, 0xEB, 0xE5)}
BASIS_LABEL = {"live": "Live", "cached": "Cached", "estimate": "Estimate", "published": "Published fee", "none": "Free", "unknown": "Not priced"}

W, H = 13.333, 7.5
MARGIN = 0.6


def euro(n):
    return f"€{round(n):,}"


# ---------------------------------------------------------------- photos

def photo_allowed(url):
    parsed = urlparse(url or "")
    return parsed.scheme == "https" and parsed.hostname == PHOTO_HOST and not parsed.username and not parsed.port


def _fetch_one(item):
    """{"query", "credit", "data"}: data is the image bytes, or None when it could not be fetched or is not an image."""
    out = {"query": item["query"], "credit": item["credit"], "data": None, "size": None}
    if not photo_allowed(item["url"]):
        return out
    try:
        request = urllib.request.Request(item["url"], headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(request, timeout=PHOTO_TIMEOUT) as response:
            data = response.read(PHOTO_LIMIT_BYTES + 1)
        if len(data) > PHOTO_LIMIT_BYTES:
            return out
        image = Image.open(io.BytesIO(data))
        if image.format not in ("JPEG", "PNG"):
            return out
        out["data"], out["size"] = data, image.size
    except Exception:   # a photo is never worth failing the whole deck
        pass
    return out


def fetch_photos(items):
    """Downloads the viewer's photos, a few at a time. Returns {query: {"credit", "data", "size"}}."""
    with ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(_fetch_one, items))
    return {r["query"]: r for r in results}


# ---------------------------------------------------------------- drawing helpers

def _slide(prs):
    return prs.slides.add_slide(prs.slide_layouts[6])


def _flat(shape):
    """Removes the theme style from a shape (and with it the drop shadow some viewers draw); fill and line are set explicitly."""
    style = shape._element.find(qn("p:style"))
    if style is not None:
        shape._element.remove(style)


def _rect(slide, x, y, w, h, fill=None, line=None, shape=MSO_SHAPE.RECTANGLE, radius=None):
    box = slide.shapes.add_shape(shape, Inches(x), Inches(y), Inches(w), Inches(h))
    if radius is not None and shape == MSO_SHAPE.ROUNDED_RECTANGLE:
        box.adjustments[0] = radius
    if fill is None:
        box.fill.background()
    else:
        box.fill.solid()
        box.fill.fore_color.rgb = fill
    if line is None:
        box.line.fill.background()
    else:
        box.line.color.rgb = line
        box.line.width = Pt(0.75)
    box.shadow.inherit = False
    _flat(box)
    return box


def _write(frame, paras, anchor=MSO_ANCHOR.TOP, margin=0.0):
    """paras: [(text, size, bold, color)] or [(text, size, bold, color, space_after_pt)]."""
    frame.word_wrap = True
    frame.vertical_anchor = anchor
    frame.margin_left = frame.margin_right = Inches(margin)
    frame.margin_top = frame.margin_bottom = Inches(margin / 2)
    for i, para in enumerate(paras):
        text, size, bold, color = para[:4]
        p = frame.paragraphs[0] if i == 0 else frame.add_paragraph()
        p.alignment = PP_ALIGN.LEFT
        p.space_after = Pt(para[4] if len(para) > 4 else 2)
        run = p.add_run()
        run.text = text
        run.font.size = Pt(size)
        run.font.bold = bold
        run.font.name = "Calibri"
        run.font.color.rgb = color


def _text(slide, x, y, w, h, paras, anchor=MSO_ANCHOR.TOP):
    box = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    _write(box.text_frame, paras, anchor)
    return box


def _height(paras, width, margin=0.16):
    """About how tall these paragraphs are at this width, in inches (Calibri: roughly 0.5 em per character)."""
    total = 0.0
    for para in paras:
        text, size = para[0], para[1]
        per_line = max(8, (width - 2 * margin) * 144 / size)
        lines = max(1, math.ceil(len(text) / per_line))
        total += lines * size * 1.2 / 72 + (para[4] if len(para) > 4 else 2) / 72
    return total + 2 * margin


def _card(slide, x, y, w, h, paras, fill=WHITE):
    box = _rect(slide, x, y, w, h, fill=fill, line=RULE, shape=MSO_SHAPE.ROUNDED_RECTANGLE, radius=0.05)
    _write(box.text_frame, paras, MSO_ANCHOR.TOP, margin=0.16)
    return box


def _chip(slide, x, y, w, text, group, size=10):
    box = _rect(slide, x, y, w, 0.28, fill=CHIP.get(group, CHIP["unknown"]), shape=MSO_SHAPE.ROUNDED_RECTANGLE, radius=0.5)
    _write(box.text_frame, [(text, size, True, INK)], MSO_ANCHOR.MIDDLE, margin=0.04)
    box.text_frame.paragraphs[0].alignment = PP_ALIGN.CENTER
    return box


def _title(slide, text, sub=None):
    _text(slide, MARGIN, 0.4, W - 2 * MARGIN, 0.7, [(text, 30, False, INK)])
    if sub:
        _text(slide, MARGIN, 1.05, W - 2 * MARGIN, 0.35, [(sub, 12, False, MUTE)])


def _footer(slide, deck, n):
    _text(slide, MARGIN, H - 0.45, W - 2 * MARGIN - 1, 0.3, [(f"Detour · {deck['title']} · amounts are per person, in euros", 9, False, MUTE)])
    _text(slide, W - MARGIN - 1, H - 0.45, 1, 0.3, [(str(n), 9, False, MUTE)])


def _note(slide, x, y, w, text, h=0.5, size=10, color=MUTE):
    _text(slide, x, y, w, h, [(text, size, False, color)])


def _table(slide, x, y, widths, rows, size=12, head=True, row_h=0.42, total=False):
    shape = slide.shapes.add_table(len(rows), len(widths), Inches(x), Inches(y), Inches(sum(widths)), Inches(row_h * len(rows)))
    table = shape.table
    for c, wd in enumerate(widths):
        table.columns[c].width = Inches(wd)
    for r, row in enumerate(rows):
        table.rows[r].height = Inches(row_h)
        for c, value in enumerate(row):
            cell = table.cell(r, c)
            cell.fill.solid()
            header = head and r == 0
            cell.fill.fore_color.rgb = BOARD if header else (PAPER if r % 2 else WHITE)
            cell.margin_left = cell.margin_right = Inches(0.1)
            cell.vertical_anchor = MSO_ANCHOR.MIDDLE
            para = cell.text_frame.paragraphs[0]
            run = para.add_run()
            run.text = str(value)
            run.font.size = Pt(size)
            run.font.name = "Calibri"
            run.font.bold = header or (total and r == len(rows) - 1)
            run.font.color.rgb = WHITE if header else INK
            cell.text_frame.word_wrap = True
            if c == len(widths) - 1 and not header and str(value)[:1] in "€—":
                para.alignment = PP_ALIGN.RIGHT
    return table


def _picture(slide, data, size, x, y, w, h):
    """The picture filling a w by h box, cropped (not squashed) to fit."""
    pic = slide.shapes.add_picture(io.BytesIO(data), Inches(x), Inches(y), Inches(w), Inches(h))
    iw, ih = size
    image, box = iw / ih, w / h
    if image > box:          # wider than the box: show only the middle of the width
        pic.crop_left = pic.crop_right = (1 - box / image) / 2
    else:                    # taller: show only the middle of the height
        pic.crop_top = pic.crop_bottom = (1 - image / box) / 2
    return pic


# ---------------------------------------------------------------- the map

def _projector(points, box):
    """The same projection the viewer uses: a plain map fitted to the points, east to the right, north up."""
    x, y, w, h = box
    lats = [p["lat"] for p in points]
    lons = [p["lon"] for p in points]
    mid = (min(lats) + max(lats)) / 2
    k = max(0.2, math.cos(math.radians(mid)))
    span_w = max((max(lons) - min(lons)) * k, 6)
    span_h = max(max(lats) - min(lats), 6)
    pad_x, pad_y = span_w * 0.18, span_h * 0.22
    x0 = (min(lons) + max(lons)) / 2 * k - span_w / 2 - pad_x
    y0 = mid + span_h / 2 + pad_y
    scale = min(w / (span_w + 2 * pad_x), h / (span_h + 2 * pad_y))
    off_x = x + (w - (span_w + 2 * pad_x) * scale) / 2
    off_y = y + (h - (span_h + 2 * pad_y) * scale) / 2
    return lambda lat, lon: (off_x + (lon * k - x0) * scale, off_y + (y0 - lat) * scale)


def _clip(poly, box):
    """Sutherland-Hodgman: the part of a polygon inside the box, so land never spills over the rest of the slide."""
    x0, y0, x1, y1 = box
    edges = [(lambda p: p[0] >= x0, lambda a, b: (x0, a[1] + (b[1] - a[1]) * (x0 - a[0]) / (b[0] - a[0]))),
             (lambda p: p[0] <= x1, lambda a, b: (x1, a[1] + (b[1] - a[1]) * (x1 - a[0]) / (b[0] - a[0]))),
             (lambda p: p[1] >= y0, lambda a, b: (a[0] + (b[0] - a[0]) * (y0 - a[1]) / (b[1] - a[1]), y0)),
             (lambda p: p[1] <= y1, lambda a, b: (a[0] + (b[0] - a[0]) * (y1 - a[1]) / (b[1] - a[1]), y1))]
    for inside, cut in edges:
        out = []
        for i, cur in enumerate(poly):
            prev = poly[i - 1]
            if inside(cur):
                if not inside(prev):
                    out.append(cut(prev, cur))
                out.append(cur)
            elif inside(prev):
                out.append(cut(prev, cur))
        poly = out
        if not poly:
            break
    return poly


def _land(slide, to, box):
    try:
        features = json.loads(OUTLINES.read_text(encoding="utf-8")).get("features", [])
    except (OSError, ValueError):
        return
    x, y, w, h = box
    frame = (x, y, x + w, y + h)
    for f in features:
        g = f.get("geometry") or {}
        polys = [g["coordinates"]] if g.get("type") == "Polygon" else g.get("coordinates", []) if g.get("type") == "MultiPolygon" else []
        for poly in polys:
            ring = [to(lat, lon) for lon, lat in poly[0]]
            if len(ring) < 3:
                continue
            ring = _clip(ring, frame)
            if len(ring) < 3:
                continue
            builder = slide.shapes.build_freeform(Inches(ring[0][0]), Inches(ring[0][1]))
            builder.add_line_segments([(Inches(px), Inches(py)) for px, py in ring[1:]], close=True)
            shape = builder.convert_to_shape()
            shape.fill.solid()
            shape.fill.fore_color.rgb = PAPER
            shape.line.color.rgb = RGBColor(0xCF, 0xCD, 0xC4)
            shape.line.width = Pt(0.5)
            shape.shadow.inherit = False
            _flat(shape)


def _line(slide, a, b, dashed=False):
    line = slide.shapes.add_connector(1, Inches(a[0]), Inches(a[1]), Inches(b[0]), Inches(b[1]))
    line.line.color.rgb = INK
    line.line.width = Pt(1.5 if dashed else 2)
    if dashed:
        line.line.dash_style = 4   # dash
    _flat(line)
    return line


# ---------------------------------------------------------------- the slides

def _cover(prs, deck, slide_data, photos):
    s = _slide(prs)
    _rect(s, 0, 0, W, H, fill=BOARD)
    first = next((p for p in photos.values() if p["data"]), None)
    text_w = 7.2 if first else W - 2 * MARGIN
    if first:
        _picture(s, first["data"], first["size"], W - 5.4, 0, 5.4, H)
        _rect(s, W - 5.4, H - 0.55, 5.4, 0.55, fill=BOARD)
        _text(s, W - 5.3, H - 0.52, 5.2, 0.5, [(first["credit"], 7, False, RGBColor(0xDD, 0xDD, 0xD8))], MSO_ANCHOR.MIDDLE)
    _text(s, MARGIN, 1.0, text_w, 0.4, [("TRIP DECK", 12, True, ACCENT)])
    _text(s, MARGIN, 1.5, text_w, 2.2, [(slide_data["title"], 44, False, WHITE)], MSO_ANCHOR.TOP)
    _text(s, MARGIN, 3.7, text_w, 0.5, [(slide_data["subtitle"], 18, False, RGBColor(0xDD, 0xDD, 0xD8))])
    for i, fact in enumerate(slide_data["facts"]):
        col, row = i % 2, i // 2
        _text(s, MARGIN + col * 3.5, 4.6 + row * 0.95, 3.4, 0.9,
              [(fact["label"].upper(), 10, True, ACCENT), (fact["value"], 16, False, WHITE)])
    _note(s, MARGIN, H - 0.9, text_w, deck["disclaimer"], size=9, color=RGBColor(0xB5, 0xB5, 0xAE))
    return s


def _route(prs, deck, d):
    s = _slide(prs)
    _title(s, d["title"], " → ".join(p["name"] for p in d["stops"]))
    points = d["starts"] + d["stops"]
    box = (MARGIN, 1.6, 8.2, 4.9)
    _rect(s, *box, fill=SEA)
    if points:
        to = _projector(points, box)
        _land(s, to, box)
        first = d["stops"][0]
        for start in d["starts"]:
            _line(s, to(start["lat"], start["lon"]), to(first["lat"], first["lon"]), dashed=True)
        for a, b in zip(d["stops"], d["stops"][1:]):
            _line(s, to(a["lat"], a["lon"]), to(b["lat"], b["lon"]))
        for start in d["starts"]:
            px, py = to(start["lat"], start["lon"])
            _rect(s, px - 0.09, py - 0.09, 0.18, 0.18, fill=WHITE, line=INK, shape=MSO_SHAPE.OVAL)
            _text(s, px + 0.12, py - 0.13, 1.8, 0.3, [(start["name"], 10, True, INK)])
        for i, stop in enumerate(d["stops"], 1):
            px, py = to(stop["lat"], stop["lon"])
            dot = _rect(s, px - 0.14, py - 0.14, 0.28, 0.28, fill=ACCENT, line=INK, shape=MSO_SHAPE.OVAL)
            _write(dot.text_frame, [(str(i), 10, True, INK)], MSO_ANCHOR.MIDDLE)
            dot.text_frame.paragraphs[0].alignment = PP_ALIGN.CENTER
            _text(s, px + 0.17, py - 0.13, 1.8, 0.3, [(stop["name"], 11, True, INK)])
    paras = []
    for p in d["starts"]:
        paras += [(f"Start: {p['name']}", 14, True, INK, 0), (", ".join(p["travellers"]), 11, False, MUTE, 8)]
    for i, p in enumerate(d["stops"], 1):
        paras += [(f"{i}. {p['name']}", 14, True, INK, 0),
                  (f"{p['country']} · {p['nights']} night{'' if p['nights'] == 1 else 's'}", 11, False, MUTE, 8)]
    _text(s, 9.1, 1.6, W - 9.1 - MARGIN, 4.9, paras)
    _note(s, MARGIN, 6.55, W - 2 * MARGIN, f"{d['note']} The map is to scale; the lines are straight, not flight paths.")
    return s


def _visa(prs, deck, d):
    made = []
    if not d["travellers"]:
        s = _slide(prs)
        _title(s, d["title"])
        _text(s, MARGIN, 1.6, W - 2 * MARGIN, 1, [("Add a passport for each traveller to see their visa rules.", 16, False, INK)])
        _note(s, MARGIN, 6.2, W - 2 * MARGIN, d["disclaimer"])
        return [s]
    for person in d["travellers"]:
        s = _slide(prs)
        _title(s, f"{d['title']}: {person['name']}", f"Flying from {person['from']}")
        rows = [("Place", "Status", "What to do")]
        for r in person["rows"]:
            rows.append((f"{r['place']} ({r['country']})", f"{r['label']}" + (f" · {r['days']} days" if r.get("days") else ""), r["step"]))
        _table(s, MARGIN, 1.6, [2.7, 2.3, W - 2 * MARGIN - 5.0], rows, size=12, row_h=0.55)
        fee = "Visa fees: nothing to pay."
        if person["fee_items"]:
            fee = f"Visa fees: {euro(person['fee_eur'])} in all. " + " ".join(
                f"{i['detail']}, {euro(i['eur'])}" + (f", checked {i['checked']}" if i.get("checked") else "") + (f" ({i['source']})." if i.get("source") else ".")
                for i in person["fee_items"])
        if person["fee_unpriced"]:
            fee += f" Not priced yet: {', '.join(person['fee_unpriced'])}."
        _text(s, MARGIN, 1.6 + 0.55 * len(rows) + 0.25, W - 2 * MARGIN, 1.1, [(fee, 12, False, INK)])
        extra = f"No passport added for {', '.join(d['no_passport'])}, so their visa rules are not shown. " if d["no_passport"] else ""
        _note(s, MARGIN, 6.2, W - 2 * MARGIN, extra + d["disclaimer"], h=0.7)
        made.append(s)
    return made


def _cost(prs, deck, d):
    s = _slide(prs)
    _title(s, d["title"], "Per person, in euros. Each line says how sure it is.")
    rows = [("", "Detail", "How sure", "Per person")]
    for line in d["lines"]:
        rows.append((line["label"], line.get("detail") or "", BASIS_LABEL.get(line["basis"], "Not priced"),
                     "—" if line["eur"] is None else euro(line["eur"])))
    rows.append(("Total" if d["complete"] else "Total so far", "", "", euro(d["total_eur"])))
    _table(s, MARGIN, 1.6, [2.4, 5.4, 2.0, W - 2 * MARGIN - 9.8], rows, size=13, row_h=0.5, total=True)
    y = 1.6 + 0.5 * len(rows) + 0.25
    lines = ([f"Not in the total: {', '.join(d['unpriced'])}."] if not d["complete"] else []) + d["notes"]
    _text(s, MARGIN, y, W - 2 * MARGIN, 1.4, [(t, 11, False, MUTE, 4) for t in lines])
    return s


def _days(prs, deck, d):
    made = []
    per = 3
    for start in range(0, len(d["days"]), per):
        s = _slide(prs)
        chunk = d["days"][start:start + per]
        _title(s, d["title"], f"Days {chunk[0]['n']} to {chunk[-1]['n']} of {len(d['days'])}" if len(d["days"]) > per else None)
        width = (W - 2 * MARGIN - 0.3 * (per - 1)) / per
        cards = []
        for day in chunk:
            head = " · ".join(x for x in (f"DAY {day['n']}", day["date"], day["stop"]) if x)
            paras = [(head, 9, True, MUTE, 2), (day["title"], 16, False, INK, 8)]
            for slot in day["slots"]:
                where = " · ".join(x for x in (slot["area"], f"about {slot['hours']} h" if slot["hours"] else "") if x)
                paras.append((f"{slot['when'].upper()}", 8, True, MUTE, 0))
                paras.append((slot["name"], 12, True, INK, 0))
                if where or slot["note"]:
                    paras.append((" — ".join(x for x in (where, slot["note"]) if x), 9, False, MUTE, 6))
            cards.append(paras)
        tall = min(5.1, max(_height(p, width) for p in cards))
        for i, paras in enumerate(cards):
            _card(s, MARGIN + i * (width + 0.3), 1.5, width, tall, paras)
        _note(s, MARGIN, 1.5 + tall + 0.1, W - 2 * MARGIN, d["note"], h=0.75, size=9)
        made.append(s)
    return made


def _stay(prs, deck, d):
    made = []
    per = 3
    for start in range(0, max(1, len(d["places"])), per):
        s = _slide(prs)
        _title(s, d["title"])
        chunk = d["places"][start:start + per]
        width = (W - 2 * MARGIN - 0.3 * (per - 1)) / per
        cards = []
        for p in chunk:
            paras = [(p["name"], 20, False, INK, 0),
                     (f"{p['nights']} night{'' if p['nights'] == 1 else 's'} · " + (f"about {euro(p['nightly_eur'])} a night (estimate)" if p["nightly_eur"] is not None else "no price estimate for this country yet"), 11, False, MUTE, 10)]
            for a in p["areas"]:
                paras += [(a["area"], 13, True, INK, 0), (a["why"], 11, False, MUTE, 8)]
            paras.append((f"Search Booking.com for {p['book']['checkin']} to {p['book']['checkout']}, {p['book']['adults']} adult{'' if p['book']['adults'] == 1 else 's'}",
                          10, False, MUTE, 0))
            cards.append(paras)
        tall = min(4.7, max(_height(p, width) for p in cards)) if cards else 1.0
        for i, paras in enumerate(cards):
            _card(s, MARGIN + i * (width + 0.3), 1.5, width, tall, paras)
        _note(s, MARGIN, 1.5 + tall + 0.15, W - 2 * MARGIN, d["note"] + (" You have not set dates, so the searches use dates about a month away." if d["assumed_dates"] else ""), h=0.9)
        made.append(s)
    return made


def _photos(prs, deck, d, photos):
    made = []
    per = 6
    for start in range(0, max(1, len(d["items"])), per):
        s = _slide(prs)
        _title(s, d["title"])
        chunk = d["items"][start:start + per]
        width, height = 3.85, 1.7
        for i, item in enumerate(chunk):
            x = MARGIN + (i % 3) * (width + 0.29)
            y = 1.35 + (i // 3) * (height + 0.92)
            found = photos.get(item["query"])
            if found and found["data"]:
                _picture(s, found["data"], found["size"], x, y, width, height)
                credit = found["credit"]
            else:
                box = _rect(s, x, y, width, height, fill=RGBColor(0xEC, 0xEB, 0xE5))
                _write(box.text_frame, [("No photo", 11, False, MUTE)], MSO_ANCHOR.MIDDLE)
                box.text_frame.paragraphs[0].alignment = PP_ALIGN.CENTER
                credit = ""
            _text(s, x, y + height + 0.05, width, 0.9, [(f"{item['name']}, {item['stop']}", 11, True, INK, 1), (credit, 7, False, MUTE)])
        _note(s, MARGIN, 6.6, W - 2 * MARGIN, d["note"], h=0.8, size=9)
        made.append(s)
    return made


def _tips(prs, deck, d):
    s = _slide(prs)
    _title(s, d["title"])
    _text(s, MARGIN, 1.5, 7.4, 5.2, [("•  " + t, 14, False, INK, 10) for t in d["tips"]])
    paras = [("Your saved discounts", 16, False, INK, 8)]
    paras += [("•  " + t, 12, False, INK, 4) for t in d["discounts"]] if d["discounts"] else [("None saved. Add airline and hotel discounts in your Detour account.", 11, False, MUTE, 4)]
    if d["discounts"]:
        paras.append((d["discount_note"], 10, False, MUTE, 0))
    _card(s, 8.4, 1.5, W - 8.4 - MARGIN, min(5.0, max(1.4, _height(paras, W - 8.4 - MARGIN))), paras)
    return s


def _checklist(prs, deck, d):
    s = _slide(prs)
    _title(s, d["title"])
    n = len(d["groups"])
    width = (W - 2 * MARGIN - 0.3 * (n - 1)) / n
    cards = [[(g["title"], 16, False, INK, 8)] + [("☐  " + t, 11, False, INK, 6) for t in g["items"]] for g in d["groups"]]
    tall = min(5.0, max(_height(p, width) for p in cards))
    for i, paras in enumerate(cards):
        _card(s, MARGIN + i * (width + 0.3), 1.5, width, tall, paras)
    _note(s, MARGIN, 1.5 + tall + 0.1, W - 2 * MARGIN, d["note"], h=0.3, size=9)
    return s


def build_pptx(deck, photos=None):
    """The deck as .pptx bytes. photos: {query: {"credit", "data", "size"}} from fetch_photos (or {})."""
    photos = photos or {}
    by_kind = {s["kind"]: s for s in deck["slides"]}
    wanted = {i["query"] for i in by_kind["photos"]["items"]}
    photos = {q: p for q, p in photos.items() if q in wanted}
    prs = Presentation()
    prs.slide_width, prs.slide_height = Inches(W), Inches(H)
    made = [_cover(prs, deck, by_kind["cover"], photos), _route(prs, deck, by_kind["route"])]
    made += _visa(prs, deck, by_kind["visa"])
    made += [_cost(prs, deck, by_kind["cost"])]
    made += _days(prs, deck, by_kind["days"])
    made += _stay(prs, deck, by_kind["stay"])
    made += _photos(prs, deck, by_kind["photos"], photos)
    made += [_tips(prs, deck, by_kind["tips"]), _checklist(prs, deck, by_kind["checklist"])]
    for n, slide in enumerate(made, 1):
        if n > 1:
            _footer(slide, deck, n)
    prs.core_properties.title = f"Trip deck: {deck['title']}"
    prs.core_properties.author = "Detour"
    out = io.BytesIO()
    prs.save(out)
    return out.getvalue()

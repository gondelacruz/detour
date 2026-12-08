"""The AI bar on Explore the map: a question such as "what are the best countries to visit in January" or "where should I go for a
beach holiday" becomes the countries to light up in blue, the month the question is about (the dates in the bar change to it) and a
sentence to show. The model answers when it is set up; without it, or when it fails, a hand-written guide answers: the countries
usually at their best in each month, and the countries known for a kind of trip (beach, skiing, culture...), nearest to the
passengers first. Countries that governments advise against travelling to (country_facts.json, safety 2) are never suggested."""

import json
import math
import re
from datetime import date
from pathlib import Path

from . import ai_content

FACTS = json.loads((Path(__file__).parent / "seed" / "country_facts.json").read_text(encoding="utf-8"))["countries"]

MONTHS = ("january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december")
MONTH_SHORT = tuple(m[:3] for m in MONTHS)

# The countries usually at their best in each month (pleasant weather, dry season, festivals or the snow season), most famous first
BEST_IN = {
    1: ["Thailand", "Sri Lanka", "Maldives", "United Arab Emirates", "Oman", "India", "Vietnam", "Mexico", "Costa Rica", "Egypt",
        "Cambodia", "Philippines", "Brazil", "Argentina", "South Africa", "Australia", "New Zealand", "Austria", "Switzerland"],
    2: ["Thailand", "Sri Lanka", "Maldives", "United Arab Emirates", "Oman", "India", "Vietnam", "Mexico", "Egypt", "Jordan",
        "Morocco", "Kenya", "Tanzania", "Cuba", "Costa Rica", "Argentina", "Chile", "New Zealand", "Austria", "Switzerland"],
    3: ["Japan", "Morocco", "Jordan", "Mexico", "India", "Vietnam", "Thailand", "Egypt", "Oman", "Colombia", "Cuba", "Nepal",
        "United Arab Emirates", "Portugal", "Spain", "Laos"],
    4: ["Japan", "Morocco", "Jordan", "Turkey", "Spain", "Portugal", "Nepal", "Greece", "Netherlands", "South Korea", "Egypt",
        "Italy", "Cyprus", "Uzbekistan", "Mexico"],
    5: ["Greece", "Spain", "Portugal", "Italy", "Croatia", "Turkey", "Morocco", "Japan", "South Korea", "Peru", "Cyprus", "Georgia",
        "France", "Malta", "Albania", "Montenegro"],
    6: ["Iceland", "Norway", "Croatia", "Greece", "Italy", "France", "Montenegro", "Indonesia", "Peru", "Canada", "Kenya", "Tanzania",
        "Portugal", "Spain", "Albania", "Georgia"],
    7: ["Iceland", "Norway", "Finland", "United Kingdom", "Canada", "Indonesia", "Kenya", "Tanzania", "Peru", "Mongolia", "Croatia",
        "Portugal", "Ireland", "Sweden", "Kyrgyzstan"],
    8: ["Norway", "Iceland", "Ireland", "United Kingdom", "Canada", "Indonesia", "Kenya", "South Africa", "Peru", "Ecuador", "Poland",
        "Georgia", "Sweden", "Netherlands", "Mongolia"],
    9: ["Greece", "Italy", "Croatia", "Spain", "Portugal", "Turkey", "Montenegro", "Albania", "Georgia", "Indonesia", "Kenya",
        "France", "Cyprus", "Malta", "Slovenia"],
    10: ["Japan", "Jordan", "Morocco", "Egypt", "Turkey", "Greece", "Cyprus", "Portugal", "Nepal", "India", "Mexico", "Spain",
         "South Korea", "Uzbekistan", "Oman"],
    11: ["India", "Egypt", "Jordan", "Oman", "United Arab Emirates", "Thailand", "Vietnam", "Mexico", "Argentina", "Chile",
         "South Africa", "Australia", "Morocco", "Cambodia", "Sri Lanka"],
    12: ["Thailand", "Sri Lanka", "Maldives", "United Arab Emirates", "Oman", "India", "Mexico", "Costa Rica", "Brazil", "Australia",
         "New Zealand", "South Africa", "Austria", "Switzerland", "Finland", "Egypt"],
}

# Countries known for a kind of trip. A theme that depends on the season has a list for each half of the year.
SUMMER = range(5, 11)    # May to October, the northern summer
THEMES = {
    "beach": {"words": ("beach", "sea", "island", "swim", "sun ", "sunny", "snorkel", "dive", "diving", "coast", "tropical"),
              "summer": ["Greece", "Spain", "Italy", "Croatia", "Portugal", "Turkey", "Cyprus", "Montenegro", "Albania", "Malta",
                         "Indonesia", "France", "Maldives", "Seychelles"],
              "winter": ["Thailand", "Maldives", "Sri Lanka", "Philippines", "Mexico", "Dominican Republic", "Cuba",
                         "United Arab Emirates", "Oman", "Egypt", "Brazil", "Australia", "Mauritius", "Vietnam"],
              "label": "a beach holiday"},
    "ski": {"words": ("ski", "snow", "snowboard", "winter sport"),
            "summer": ["New Zealand", "Chile", "Argentina", "Australia"],
            "winter": ["Austria", "Switzerland", "France", "Italy", "Andorra", "Georgia", "Japan", "Canada", "Norway", "Slovakia"],
            "label": "skiing"},
    "culture": {"words": ("culture", "history", "historic", "museum", "art", "architecture", "ancient", "temple", "ruins"),
                "all": ["Italy", "France", "Spain", "Japan", "Turkey", "Egypt", "Greece", "Czechia", "Morocco", "Mexico", "Peru",
                        "India", "Jordan", "Uzbekistan", "Cambodia"],
                "label": "culture and history"},
    "nature": {"words": ("nature", "hike", "hiking", "trek", "mountain", "national park", "wildlife", "safari", "outdoor"),
               "all": ["Nepal", "New Zealand", "Iceland", "Norway", "Switzerland", "Peru", "Canada", "Georgia", "Costa Rica",
                       "Kenya", "Tanzania", "Kyrgyzstan", "Slovenia", "Chile"],
               "label": "nature and the outdoors"},
    "cheap": {"words": ("cheap", "budget", "affordable", "inexpensive", "low cost", "student"),
              "all": ["Vietnam", "Georgia", "Albania", "India", "Indonesia", "Turkey", "Egypt", "Morocco", "Thailand",
                      "Bosnia and Herzegovina", "North Macedonia", "Mexico", "Nepal", "Sri Lanka", "Laos"],
              "label": "a cheap trip"},
    "food": {"words": ("food", "eat", "cuisine", "culinary", "restaurant"),
             "all": ["Italy", "Japan", "Thailand", "Mexico", "Spain", "France", "Vietnam", "India", "Turkey", "Peru", "Greece",
                     "Georgia", "South Korea", "Malaysia"],
             "label": "food"},
    "party": {"words": ("party", "nightlife", "club", "festival"),
              "all": ["Spain", "Thailand", "Germany", "Netherlands", "Brazil", "Mexico", "Croatia", "Greece", "Hungary", "Colombia"],
              "label": "nightlife"},
}

SYSTEM = """You answer questions typed into the AI bar of Explore the map, a world map in a trip planner for students.
Reply with one JSON object and nothing else:
{"say": "...", "countries": ["..."], "cities": ["..."], "month": null}
- "countries": 3 to 10 countries that best answer the question, best first, as English country names. Think about where the passengers
  fly from (closer is cheaper and quicker, but a famous answer further away is fine), the season and the weather in the month asked
  about. Never suggest a country that governments advise against travelling to (war, conflict, unrest).
  Use [] when the question is not about where to go.
- "cities": up to 6 cities in those countries that fit best, or [].
- "month": the month the question is about as a number 1-12 ("in January" is 1, "next month" is next month's number), or null when
  it names no time.
- "say": one or two short sentences: the answer, naming the top few countries and why. No prices or visa rules as facts.
"""


def km(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(min(1, h)))


def month_in(text, today):
    """The month a question names (1-12), or None: "in January", "jan", "next month", "this month"."""
    t = text.lower()
    if "next month" in t:
        return today.month % 12 + 1
    if "this month" in t:
        return today.month
    for i, name in enumerate(MONTHS):
        if re.search(rf"\b({name}|{MONTH_SHORT[i]}|{name[:4]})\b", t) and not (name == "may" and re.search(r"\bmay (i|we|you|be)\b", t)):
            return i + 1
    if "summer" in t:
        return 7
    if "winter" in t:
        return 1 if today.month >= 9 or today.month <= 1 else 12
    if "spring" in t:
        return 4
    if "autumn" in t or " fall" in t:
        return 10
    return None


def theme_in(text):
    t = f" {text.lower()} "
    for key, theme in THEMES.items():
        if any(w in t for w in theme["words"]):
            return key
    return None


def _country_rows(conn):
    """{lower name: (name, code, (lat, lon) of its best-known city or None)}"""
    out = {}
    points = {}
    for r in conn.execute("SELECT country_code, lat, lon, is_destination FROM places WHERE lat IS NOT NULL AND (is_destination = 1 OR intl = 1) "
                          "ORDER BY is_destination DESC"):
        points.setdefault(r["country_code"], (r["lat"], r["lon"]))
    for r in conn.execute("SELECT code, name FROM countries"):
        out[r["name"].lower()] = (r["name"], r["code"], points.get(r["code"]))
    return out


ALIASES = {"uk": "united kingdom", "england": "united kingdom", "scotland": "united kingdom", "usa": "united states",
           "us": "united states", "america": "united states", "uae": "united arab emirates", "czech republic": "czechia",
           "holland": "netherlands", "korea": "south korea", "bali": "indonesia", "turkiye": "turkey", "türkiye": "turkey"}


def clean_countries(conn, names, rows=None):
    """Known, not advised against, without repeats: the names as the app spells them."""
    rows = rows or _country_rows(conn)
    out = []
    for n in names or []:
        key = ALIASES.get(str(n).strip().lower(), str(n).strip().lower())
        hit = rows.get(key)
        if not hit or hit[0] in out:
            continue
        if (FACTS.get(hit[1].upper()) or {}).get("safety") == 2:
            continue
        out.append(hit[0])
    return out


def _origins(conn, origins):
    """[(lat, lon)] and the set of country names the passengers live in."""
    pts, homes = [], set()
    for name in origins or []:
        r = conn.execute("SELECT p.lat, p.lon, c.name AS country FROM places p JOIN countries c ON c.code = p.country_code "
                         "WHERE lower(p.name) = lower(?) AND p.lat IS NOT NULL", (name,)).fetchone()
        if r:
            pts.append((r["lat"], r["lon"]))
            homes.add(r["country"])
    return pts, homes


def guide(conn, text, origins, today, month_hint=None):
    """The answer without the model: {say, countries, cities, month, theme}."""
    month = month_in(text, today)
    theme = theme_in(text)
    when = month or month_hint or (today.month % 12 + 1)
    if theme:
        t = THEMES[theme]
        listed = t.get("all") or (t["summer"] if when in SUMMER else t["winter"])
    else:
        listed = BEST_IN[when]
    rows = _country_rows(conn)
    homes, home_countries = _origins(conn, origins)
    names = [n for n in clean_countries(conn, listed, rows) if n not in home_countries]   # somewhere else than home
    if homes:
        # nearer is quicker and cheaper: a country 2,500 km further away drops one place
        def score(i_name):
            i, name = i_name
            point = rows[name.lower()][2]
            far = min(km(h, point) for h in homes) if point else 6000
            return i + far / 2500
        names = [n for _, n in sorted(enumerate(names), key=score)]
    names = names[:9]
    if not names:
        return {"say": "", "countries": [], "cities": [], "month": month, "theme": theme}
    what = THEMES[theme]["label"] if theme else "a trip"
    month_name = MONTHS[when - 1].capitalize()
    top = ", ".join(names[:3])
    if theme and theme in ("beach", "ski"):
        say = f"For {what} in {month_name}, try {top}. They are marked in blue."
    elif theme:
        say = f"For {what}, try {top}. They are marked in blue."
    else:
        say = f"{month_name} is a good time for {top}" + (", nearest to you first" if homes else "") + ". They are marked in blue."
    return {"say": say, "countries": names, "cities": [], "month": month, "theme": theme}


def ask(conn, text, origins, today=None, month_hint=None, call=None, use_ai=True):
    """{say, countries, cities, month, by_ai}. The model first when allowed; the guide when it is not, fails or names nothing usable."""
    today = today or date.today()
    if use_ai:
        try:
            lines = [f"Today is {today.isoformat()}.",
                     f"Passengers fly from: {', '.join(origins) if origins else 'not given'}.",
                     f"Question: {text}"]
            answer = (call or ai_content.anthropic_call)([{"role": "user", "content": "\n".join(lines)}], timeout=25,
                                                         system=SYSTEM, max_tokens=600)
            data = ai_content.extract_json(answer)
            home_countries = _origins(conn, origins)[1]
            countries = [n for n in clean_countries(conn, data.get("countries") if isinstance(data.get("countries"), list) else [])
                         if n not in home_countries or len(home_countries) > 1]
            month = data.get("month")
            month = month if isinstance(month, int) and 1 <= month <= 12 else None
            say = str(data.get("say") or "").strip()[:400]
            if countries or say:
                cities = [str(c)[:60] for c in (data.get("cities") or []) if isinstance(c, str)][:6]
                return {"say": say, "countries": countries[:10], "cities": cities, "month": month, "by_ai": True}
        except (ai_content.AiError, ai_content.NotConfigured, ValueError, TypeError, AttributeError):
            pass
    got = guide(conn, text, origins, today, month_hint)
    got.pop("theme", None)
    return {**got, "by_ai": False}

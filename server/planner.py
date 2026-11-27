"""The AI planner chat: a conversation that plans a whole trip with Detour's own numbers.

The model talks to the person and, when it needs a fact, asks one of four tools (below). The tools are read-only and use only what Detour
already holds: cached fares and the country price model, the visa table and the stopover rules. They never start a paid live search; live
prices stay a button the person presses. Every tool also makes a **card**, built here from the tool's own result, and the page draws the
cards under the model's message. So a price, a visa status or a fee that the person sees on a card was never written by the model.

What the model writes is a few plain sentences. They are checked before the page sees them: no markup or links, and an amount of money that
no tool returned (and the person did not say) is not allowed: the model is asked once to rewrite, and a sentence that still has one is dropped.

Nothing is kept here: the page sends the conversation and the people saved in the person's account every time. They are only options: the
model asks who is going and names the travellers to each tool. It sees saved people's first names and cities, never their passports; the
tools read the passports on the server. The model may offer a few short answers as buttons (offer_choices).

  reply(conn, messages, travellers)  ->  {say, cards, choices}
"""
import json
import os
import re
import time
import unicodedata
from datetime import date

from . import ai_content, costs, optimizer, publicdays, stopovers
from .visa import STATUS_GROUP, STATUS_LABEL, traveller_check

MAX_TEXT = 1500            # one message
MAX_TURNS = 20             # messages sent to the model
MAX_TRAVELLERS = 8
MAX_ROUNDS = 6             # requests to the model for one message (each tool round is one)
MAX_TOOLS_PER_ROUND = 4
ME_WORDS = {"me", "i", "myself", "you", "us", "we"}
MAX_CARDS = 2             # a message shows at most two cards
MAX_CHOICES = 5
MAX_PLACES = 4
MAX_SAY = 700              # a message is short
LONG_SAY = 560             # longer than this is sent back once to be shortened
STEP_SECONDS = 45          # one request to the model
TOTAL_SECONDS = 85         # all of them for one message


def planner_model():
    return os.environ.get("DETOUR_AI_PLANNER_MODEL") or ai_content.model()


def planner_effort():
    return os.environ.get("DETOUR_AI_PLANNER_EFFORT", "medium").strip().lower() or "medium"


# ---------------------------------------------------------------- what the model is told and may ask

SYSTEM = """You are the trip planner inside Detour, a trip planner for students and other budget travellers. You talk with the person like a friendly, well-travelled friend who happens to have Detour's numbers. You help them decide and plan, one step at a time, and you never decide for them.

How the conversation goes
- FOLLOW THE THREAD. Keep in mind what you and the person were just talking about. If you offered places and they ask for prices or a comparison, price and compare exactly those places (call find_destinations with `places` set to them); never switch to other places, never ask something unrelated, and never leave a request unanswered. If Detour cannot do something for those places, say exactly what it can do for them instead.
- FOLLOW THE PERSON. Answer what they just said or asked, first, and really answer it. If they ask where to go, name two or three places that fit and say in a few words why each fits (what the place is known for, what the season there is like). If they ask about dates, answer about dates. If they ask about money, about money. Never answer a question with only a question, and never ask for things they have not been asked about yet just because a form would want them.
- After you have answered, you may ask ONE short question that moves what they are talking about forward (for example which kind of place they like, or which of the ideas pulls them). A question is not required. Never more than one question mark.
- Be short: two to four short sentences. No lists, no headings. Keep it natural, the way a person would text back.
- You may suggest places and things to do from general knowledge: what a place is known for, events and seasons (Christmas markets, festivals, beach weather in general terms). Say plainly that you have not priced them yet. Never state prices, visa rules, fees or holiday dates from your own knowledge: those come only from your tools. Detour has no weather data: no temperatures, no forecasts.
- Assume nothing the person has not said about who is going. To PRICE a trip you need only the city each person starts from: people saved in their account (listed below, if any) already have theirs, so never ask for it again, and never ask for a passport, a name you already have, or anything else just to give prices. Passports matter only for visa answers: show the prices first, then offer a visa check ("want me to check visas too? Which passport do you hold?"). Ask for a missing city one question at a time, saying why.
- When the person wants a rough idea ("some averages", "next week", "just to compare"), do not ask first: choose the length yourself (3 or 4 nights for a short trip, a week for a longer one), say in a few words that it is your suggestion, and price it straight away with the tool. Detour's prices are typical fares, not tied to exact dates: say "typical prices for a trip like that", and offer to change the nights or dates afterwards.
- When they pick a place, you can ask how many nights and who is going, then price the trip. Offer visas or a stopover only when it matters.
- Every question that has a few likely answers: call offer_choices with two to five short answers (under 40 characters). Not for open questions such as a name or a city.
- find_destinations and price_trip need evidence.who: the person's own words, copied exactly from their messages, saying who is going (\"me\" and \"me and Ana\" count). evidence.nights only when they said how long; otherwise leave it out and suggest a length. The tools check.
- Use at most ONE of find_destinations, price_trip, check_visa, find_layover in a message, and only when it is the next step the person wants. The app shows a card for it: do not repeat the card's numbers; say what stands out in one sentence.
- Pictures: when the person asks to see pictures or what a place looks like, call show_pictures with the places (name and city). You CAN show pictures this way: never say you cannot. Use it also when it would help them choose between places.
- Public holidays: use the public_holidays tool; never say you do not know them.
- All amounts are in euros per person; flight prices are cached fares or estimates, never live. A place a tool does not know cannot be priced by Detour; say so and offer to talk about it anyway.
- The places Detour can price are listed at the end of these instructions. Suggest from that list first when the person wants prices or a plan; you may mention other places from general knowledge but say Detour cannot price them. A place that is on the list is available: never say Detour lacks it, and never say a place on the list is not priced just because it was not in the last result: ask for it with `places`.
- If a tool refuses because it cannot find the person's words, read their messages again and quote them exactly: they may have said it already, perhaps as "me and Ana" for who or "3 nights" for how long. Ask only when they really have not said it.
- Always write something to the person in every message, even when you also call a tool.
- Answer in the language the person writes in. Plain sentences, no markdown, no links, no emoji. Never write clock times, hotel names or restaurant names. You do not book anything: the person saves a trip with the button on its card."""

_PERSON = {
    "type": "object",
    "properties": {
        "name": {"type": "string", "description": "A first name, for the card"},
        "origin": {"type": "string", "description": "The city or airport they start from"},
        "passports": {"type": "array", "items": {"type": "string"}, "description": "Passport countries, for example Spain"},
    },
    "required": ["name"],
}
_EVIDENCE = {
    "type": "object",
    "description": ("The person's own words, copied exactly from their messages. who: where they said who is going (\"me\" counts). nights: where they said how long "
                    "they go (a number of nights or days, or dates); leave it out when they have not said and you are suggesting the length yourself "
                    "(for a rough idea of prices, say so in your message)."),
    "properties": {"who": {"type": "string"}, "nights": {"type": "string"}},
    "required": ["who"],
}
_TRAVELLERS_NOTE = ("Required: the people who are going, as the person told you. For someone saved in the account (listed above) the first name "
                    "is enough (\"me\" is the person you are talking to). For anyone else give name and origin (the city they start from); give "
                    "passports only when you have them: they are needed for visa answers, not for prices.")
TOOLS = [
    {"name": "find_destinations",
     "description": ("Which of Detour's places a group could visit for a number of nights, cheapest first, with each place's average cost per person "
                     "and the group's visa situation. Uses cached fares: a ranking, not a live price. Shows at most 4 places. With `places` it prices "
                     "and compares exactly those places: use that whenever the person asks for prices or a comparison of options you were discussing."),
     "input_schema": {"type": "object", "properties": {
         "nights": {"type": "integer", "minimum": 1, "maximum": 30},
         "budget_per_person_eur": {"type": "number", "description": "Leave places that cost more per person (flights, stay, food, transport, visa) out"},
         "max_visa": {"type": "string", "enum": ["free", "electronic", "visa"], "description": "free: only visa-free places; electronic: also ETA and e-visa; visa: any (default)"},
         "limit": {"type": "integer", "minimum": 1, "maximum": MAX_PLACES, "description": "How many places to show: 3 unless the person asked for more"},
         "places": {"type": "array", "items": {"type": "string"}, "maxItems": MAX_PLACES, "description": "To price and compare these places and no others (for example the ones you were just discussing), name them from the list of places Detour can price. Leave out to rank the cheapest places."},
         "evidence": _EVIDENCE,
         "travellers": {"type": "array", "items": _PERSON, "maxItems": MAX_TRAVELLERS, "description": _TRAVELLERS_NOTE},
     }, "required": ["nights", "travellers", "evidence"]}},
    {"name": "price_trip",
     "description": ("What one trip costs one person, line by line (flights from each traveller's city, stay, food, local transport, visa fees), and each "
                     "traveller's entry status for every country on it. Shows the trip as a card the person can save. Use it for every route you suggest."),
     "input_schema": {"type": "object", "properties": {
         "stops": {"type": "array", "minItems": 1, "maxItems": 6, "description": "Places in the order they are visited",
                   "items": {"type": "object", "properties": {"name": {"type": "string"}, "nights": {"type": "integer", "minimum": 1, "maximum": 30}},
                             "required": ["name", "nights"]}},
         "evidence": _EVIDENCE,
         "travellers": {"type": "array", "items": _PERSON, "maxItems": MAX_TRAVELLERS, "description": _TRAVELLERS_NOTE},
     }, "required": ["stops", "travellers", "evidence"]}},
    {"name": "check_visa",
     "description": "Whether each traveller can enter a country, how long they may stay and what the visa costs where Detour has priced it. Shows a card.",
     "input_schema": {"type": "object", "properties": {
         "destination": {"type": "string", "description": "A city Detour knows, or a country"},
         "travellers": {"type": "array", "items": _PERSON, "maxItems": MAX_TRAVELLERS, "description": _TRAVELLERS_NOTE},
     }, "required": ["destination", "travellers"]}},
    {"name": "public_holidays",
     "description": ("The next public holidays of a country (for example the UAE), from today on, with their dates. Islamic holidays follow the moon, "
                     "so their dates are estimates that can be a day off."),
     "input_schema": {"type": "object", "properties": {
         "country": {"type": "string", "description": "A country name, for example United Arab Emirates, Spain, Japan"},
         "months": {"type": "integer", "minimum": 1, "maximum": 24, "description": "How far ahead to look (default 12)"},
     }, "required": ["country"]}},
    {"name": "show_pictures",
     "description": ("Show the person pictures of up to four places or sights (a bridge, a square, a market, a neighbourhood, a city). The app finds "
                     "them on Wikipedia and shows them under your message. Use it whenever the person asks to see pictures or what a place looks like: "
                     "never say you cannot show pictures. Name each place as it is usually called and the city it is in."),
     "input_schema": {"type": "object", "properties": {
         "places": {"type": "array", "minItems": 1, "maxItems": MAX_PLACES, "items": {"type": "object", "properties": {
             "name": {"type": "string", "description": "The place or sight, for example Charles Bridge"},
             "town": {"type": "string", "description": "The city it is in, for example Prague"}}, "required": ["name"]}}}, "required": ["places"]}},
    {"name": "offer_choices",
     "description": ("Show the person two to five short answers to the question you just asked, as buttons under your message. They can still "
                     "type anything. Use it for questions with a few likely answers, not for open ones."),
     "input_schema": {"type": "object", "properties": {
         "choices": {"type": "array", "minItems": 2, "maxItems": MAX_CHOICES, "items": {"type": "string", "maxLength": 40}}}, "required": ["choices"]}},
    {"name": "find_layover",
     "description": ("Stops worth breaking a flight at between two places, each as two separate tickets with its risks and what it costs against "
                     "the direct flight. Shows a card with the best three."),
     "input_schema": {"type": "object", "properties": {
         "origin": {"type": "string", "description": "Leave out to use the first traveller's city"},
         "destination": {"type": "string"},
         "nights": {"type": "integer", "minimum": 0, "maximum": 3, "description": "Nights in the stop; 0 for a same-day change"},
         "travellers": {"type": "array", "items": _PERSON, "maxItems": MAX_TRAVELLERS, "description": _TRAVELLERS_NOTE},
     }, "required": ["destination", "travellers"]}},
]
TOOL_NAMES = [t["name"] for t in TOOLS]


# ---------------------------------------------------------------- reading what the page sends

def _plain(value, limit):
    if not isinstance(value, str):
        return ""
    return re.sub(r"\s+", " ", re.sub(r"[<>\x00-\x1f]", " ", value)).strip()[:limit]


def history(messages):
    """The conversation as the model gets it: text only, ending with what the person just said. ValueError says what is wrong."""
    if not isinstance(messages, list) or not messages:
        raise ValueError("Say what you would like to plan.")
    turns = []
    for m in messages[-MAX_TURNS:]:
        if not isinstance(m, dict) or m.get("role") not in ("user", "assistant"):
            raise ValueError("A message must say who wrote it.")
        text = _plain(m.get("text"), MAX_TEXT)
        if not text:
            continue
        if turns and turns[-1]["role"] == m["role"]:
            turns[-1]["text"] = (turns[-1]["text"] + " " + text)[:MAX_TEXT]
        else:
            turns.append({"role": m["role"], "text": text})
    while turns and turns[0]["role"] != "user":
        turns.pop(0)
    if not turns or turns[-1]["role"] != "user":
        raise ValueError("Say what you would like to plan.")
    return turns


def clean_travellers(raw):
    """The people on the trip, as the page knows them: [{name, origin, passports, you}] (`you`: the person using the app). A person with only a
    name is kept: the city and the passports are optional (a price needs the city, a visa answer the passports). Anything else is ignored."""
    if raw is None:
        return []
    if not isinstance(raw, list) or len(raw) > MAX_TRAVELLERS:
        raise ValueError(f"A trip can have at most {MAX_TRAVELLERS} travellers.")
    out = []
    for t in raw:
        if not isinstance(t, dict):
            raise ValueError("A traveller must be an object.")
        name = _plain(t.get("name"), 40)
        origin = _plain(t.get("origin"), 60)
        passports = [_plain(p, 60) for p in (t.get("passports") if isinstance(t.get("passports"), list) else [])[:4]]
        passports = [p for p in passports if p]
        if name or (origin and passports):
            out.append({"name": name, "origin": origin, "passports": passports, "you": t.get("you") is True and not any(o["you"] for o in out)})
    return out


def resolve_people(conn, travellers):
    """The people Detour can use: [{label, origin (a places row, or None when not known), codes, countries, you}] and the ones whose city or
    passport Detour could not match (named, so the model can say so). A city or passport that is not given is simply not known yet."""
    people, unknown = [], []
    for i, t in enumerate(travellers, 1):
        label = t["name"] or f"Traveller {i}"
        try:
            origin = optimizer._place(conn, t["origin"]) if t.get("origin") else None
            codes, countries = optimizer._passport_codes(conn, t["passports"]) if t.get("passports") else ([], {})
        except ValueError:
            unknown.append(label)
            continue
        people.append({"label": label, "origin": origin, "codes": codes, "countries": [countries[c] for c in codes], "you": bool(t.get("you"))})
    return people, unknown


def system_prompt(people, unknown, today=None, places=None):
    today = today or date.today()
    lines = [SYSTEM, "", f"Today is {today.isoformat()}."]
    me = next((p for p in people if p.get("you")), None)
    if people:
        lines.append("People saved in the person's account. They are options to offer, not a list of who is going; when a price or a visa answer is wanted, ask who is going. Refer to them by first name in the tools (what is saved is known to the tools; do not ask for it again):")
        for p in people:
            known = f"starts from {p['origin']['name']}" if p["origin"] else "home city not saved"
            lines.append(f"- {p['label']}, {known}, passport " + ("saved" if p["codes"] else "not saved") + (" (this is the person you are talking to)" if p is me else ""))
        if me:
            lines.append(f"The person you are talking to is {me['label']}: when they say \"me\", \"I\" or \"we\" they mean {me['label']} (plus whoever else they name), so never ask who \"me\" is and never talk about them in the third person. In the quick answers write \"Just me\" and \"Me and <name>\", not their own name. Name them {me['label']} in the tools.")
    else:
        lines.append("Nobody is saved in the person's account. When a price or a visa answer is wanted, ask who is going, where each person starts from and which passport each holds (one question at a time), then give them to the tools.")
    if unknown:
        lines.append("These saved people could not be matched to a place Detour knows, so they are left out: " + ", ".join(unknown) + ".")
    if places:
        lines.append("Places Detour can price (only these; each has fares, a stay and a visa check): " + ", ".join(places) + ".")
    return "\n".join(lines)


# ---------------------------------------------------------------- the tools

def _whole(value, low, high, name, default=None):
    if value is None and default is not None:
        return default
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value != value or not low <= value <= high:
        raise ValueError(f"{name} must be a whole number from {low} to {high}.")
    return int(round(value))


def _filled(conn, person, told):
    """A saved person with the city or passports the person has just told the model (kept for this message only)."""
    filled = dict(person)
    try:
        if told.get("origin") and not person["origin"]:
            filled["origin"] = optimizer._place(conn, _plain(told["origin"], 60))
        if told.get("passports") and not person["codes"]:
            codes, countries = optimizer._passport_codes(conn, [_plain(x, 60) for x in told["passports"][:4] if isinstance(x, str)])
            filled["codes"], filled["countries"] = codes, [countries[c] for c in codes]
    except ValueError:
        pass
    return filled


def _who(conn, args, people, need="origin"):
    """Who a tool is for: the travellers the model names. Someone saved in the account is found by name; anyone else is given with the city they
    start from (and their passports when a visa answer is wanted). `need` is what the tool cannot do without: "origin" (every flight starts
    somewhere) or "passports" (a visa answer). Nobody is ever assumed."""
    raw = args.get("travellers")
    if not isinstance(raw, list) or not raw:
        raise ValueError("Nobody is travelling yet: ask the person who is going (and for anyone new the city they start from), "
                         "then give the travellers to the tool.")
    if len(raw) > MAX_TRAVELLERS:
        raise ValueError(f"A trip can have at most {MAX_TRAVELLERS} travellers.")
    picked, missing = [], []
    for t in raw:
        if not isinstance(t, dict):
            raise ValueError("A traveller must be an object.")
        name = _plain(t.get("name"), 40)
        found = next((p for p in people if name and p["label"].lower() == name.lower()), None)
        if not found and name.lower() in ME_WORDS:
            found = next((p for p in people if p.get("you")), None)       # "me" is the person using the app
        if not found and (t.get("origin") or t.get("passports")):
            given, unknown = resolve_people(conn, clean_travellers([{**t, "name": name or "Traveller"}]))
            if not given:
                missing.append(f"{name or 'a traveller'}: Detour does not know that city or passport")
                continue
            found = given[0]
        if not found:
            missing.append(f"{name or 'a traveller'}: ask where they start from" + (" and which passport they hold" if need == "passports" else ""))
            continue
        if found and (t.get("origin") and not found["origin"] or t.get("passports") and not found["codes"]):
            found = _filled(conn, found, t)                                # the person just told the model what the account lacks
        if need == "origin" and not found["origin"]:
            missing.append(f"{found['label']}: ask which city they start from (nothing else is needed to price flights)")
        elif need == "passports" and not found["codes"]:
            missing.append(f"{found['label']}: ask which country their passport is from")
        else:
            picked.append(found)
    if missing:
        raise ValueError("Cannot plan yet. " + "; ".join(missing) + ".")
    return picked


_NUMBER_WORDS = {w: i for i, w in enumerate("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen".split())}


def _norm(text):
    return " ".join(re.sub(r"[^a-z0-9\u00c0-\u024f]+", " ", (text or "").lower()).split())


def _said(quote, said):
    """True when the words are really in something the person wrote."""
    q = _norm(quote)
    return len(q) >= 2 and any(q in _norm(t) for t in said)


def _lengths(quote):
    """The numbers of nights a quote can mean: 5 nights, five days, a week, 2 weeks, a weekend, a fortnight, 10 to 17 December."""
    text = _norm(quote)
    tokens = text.split()
    found = set()
    for i, tok in enumerate(tokens):
        nxt = tokens[i + 1] if i + 1 < len(tokens) else ""
        value = int(tok) if tok.isdigit() else _NUMBER_WORDS.get(tok)
        if tok in ("a", "an") and nxt in ("week", "fortnight"):
            value = 1
        if value is None:
            if tok == "weekend":
                found.update((2, 3))
            elif tok == "fortnight":
                found.add(14)
            continue
        found.add(value * 7 if nxt.startswith("week") else value * 14 if nxt == "fortnight" else value)
    for low, high in re.findall(r"(\d{1,2})\s*(?:to|until|till|through|-)\s*(\d{1,2})", (quote or "").lower()):
        if int(high) > int(low):
            found.add(int(high) - int(low))
    return found


def _recall(said):
    """The person's own messages, for a refusal: so the model can quote them instead of asking again."""
    text = " | ".join(t.strip() for t in (said or [])[-6:])
    return (" The person's messages so far: " + text[-700:]) if text else ""


def check_evidence(args, nights, said):
    """The person must really have said who is going, in their own words. How long they go they may have said too; when they did not, the
    model's own suggestion is used and the answer says so. Returns True when the nights are the model's suggestion. ValueError tells the model what to do."""
    if said is None:                      # not checked (the tool is run directly)
        return False
    ev = args.get("evidence") if isinstance(args.get("evidence"), dict) else {}
    if not _said(ev.get("who"), said):
        raise ValueError("The person has not said who is going yet. Ask them (one short question), then call this tool again with their own words, "
                         "copied exactly, in evidence.who." + _recall(said))
    if not ev.get("nights"):
        return True
    if not _said(ev.get("nights"), said) or not _lengths(ev.get("nights")):
        raise ValueError("Those words are not in the person's messages. Quote exactly where they said how long, or leave evidence.nights out and say "
                         "that the length is your suggestion." + _recall(said))
    if not any(abs(nights - n) <= 1 for n in _lengths(ev["nights"])):
        raise ValueError(f"The person's words do not say {nights} nights. Use the nights they said, or leave evidence.nights out and say that the length is your suggestion." + _recall(said))
    return False


def _row(conn, name):
    row = conn.execute("SELECT * FROM places WHERE lower(name) = lower(?)", (_plain(name, 80),)).fetchone()
    if not row:
        raise ValueError(f"Detour does not know a place called {_plain(name, 40)!r}.")
    return row


def _country_name(conn, code):
    row = conn.execute("SELECT name FROM countries WHERE code = ?", (code,)).fetchone()
    return row["name"] if row else code


def _eur(value):
    return None if value is None else round(value)


def _basis(prices):
    """cached when every fare behind a price is a real one seen in other people's searches, else estimate."""
    return "estimate" if prices["is_estimate"] or prices.get("total_fares", 0) == 0 else "cached"


def _named_places(conn, raw):
    """The places of Detour's list the model named: (their names, the names Detour does not have). Case does not matter, a '(IATA)' tail is ignored."""
    if raw is None:
        return [], []
    if not isinstance(raw, list) or len(raw) > MAX_PLACES:
        raise ValueError(f"Name at most {MAX_PLACES} places to compare.")
    known = {r["name"].lower(): r["name"] for r in conn.execute("SELECT name FROM places WHERE is_destination = 1")}
    found, missing = [], []
    for name in raw:
        plain = _plain(name, 80)
        hit = known.get(plain.lower()) or known.get(re.sub(r"\s*\([^)]*\)\s*$", "", plain).lower())
        if not hit and plain:
            fold = lambda t: _norm("".join(c for c in unicodedata.normalize("NFD", t) if not unicodedata.combining(c)))
            hit = next((v for k, v in known.items() if fold(k) == fold(plain)), None)      # Krakow / Kraków
        if hit:
            if hit not in found:
                found.append(hit)
        elif plain:
            missing.append(plain)
    if raw and not found:
        raise ValueError("Detour cannot price " + ", ".join(missing or ["those"]) + ". Offer places from the list of places Detour can price.")
    return found, missing


def _find_destinations(conn, args, people, said=None, today=None):
    who = _who(conn, args, people)
    nights = _whole(args.get("nights"), 1, 30, "nights")
    assumed = check_evidence(args, nights, said)
    limit = _whole(args.get("limit"), 1, MAX_PLACES, "limit", default=3)
    max_visa = args.get("max_visa") if args.get("max_visa") in ("free", "electronic", "visa") else "visa"
    budget = args.get("budget_per_person_eur")
    if budget is not None and (isinstance(budget, bool) or not isinstance(budget, (int, float)) or not 0 < budget < 100000):
        raise ValueError("The budget must be an amount in euros.")
    named, unknown_places = _named_places(conn, args.get("places"))
    if named:
        limit = len(named)
    found = optimizer.search(conn, [{"name": p["label"], "passports": p["codes"], "origin": p["origin"]["name"]} for p in who],
                             nights=nights, budget_per_person=budget, max_friction=max_visa, sort="cost", limit=limit, only=named or None, passports_optional=True)
    checked = all(p["codes"] for p in who)               # a visa answer needs everyone's passport; prices do not
    items = []
    for r in found["results"]:
        d, g = r["destination"], r["group"]
        items.append({"name": d["name"], "country": _country_name(conn, d["country_code"]), "country_code": d["country_code"], "wiki": d["wiki"],
                      "lat": d["lat"], "lon": d["lon"], "avg_pp_eur": g["avg_total_pp_eur"], "worst_pp_eur": g["worst_total_pp_eur"],
                      "visa": g["friction"] if checked else "unknown", "visa_label": g["friction_label"] if checked else "Visa not checked", "basis": _basis(r["prices"]),
                      "snapshot_at": r["prices"]["snapshot_at"]})
    if named:
        left_out = [n for n in named if n.lower() not in {i["name"].lower() for i in items}]
    if not items:
        why = "No place fits. Try more nights, a higher budget or allowing visas."
        if named:
            why = "None of those places could be priced for these travellers (no fare from their cities, or someone lives there)."
        return ({"places": [], "note": why, **({"not_known_to_detour": unknown_places} if unknown_places else {})}, None)
    summary = {"nights": nights, **({"nights_are_your_suggestion": True} if assumed else {}), **({} if checked else {"visas": "not checked: nobody was asked for a passport; offer a visa check after the prices"}),
               "travellers": len(who), "per_person_eur_includes": "flights, stay, food, local transport, visa fees where priced",
               "prices_are": "cached fares and estimates, not live",
               "places": [{"name": i["name"], "country": i["country"], "avg_per_person_eur": i["avg_pp_eur"], "worst_per_person_eur": i["worst_pp_eur"],
                           "group_visa": i["visa_label"], "price_basis": i["basis"]} for i in items]}
    if unknown_places:
        summary["not_known_to_detour"] = unknown_places           # name them to the person: Detour cannot price these
    if named and left_out:
        summary["could_not_be_priced"] = left_out
    card = {"type": "destinations", "nights": nights, "travellers": len(who), "items": items,
            "note": ("Typical fares and estimates, not live prices or exact dates." + (f" {nights} nights is a suggestion: tell me yours." if assumed else ""))}
    return summary, card


def _flights_for(conn, people, stops, total_nights, cache):
    """Each traveller's flights to every stop, as the trip cards price them (home to each place, return when there are nights). A traveller
    whose city has no fare to one of the places has no flight price."""
    by_person, kinds, snaps = [], [], []
    for p in people:
        name = p["origin"]["name"]
        if name not in cache:
            cache[name] = optimizer.fares_from(conn, name, total_nights)["fares"]
        legs = [cache[name].get(s["name"]) for s in stops]
        if any(leg is None for leg in legs):
            by_person.append({"name": p["label"], "origin": name, "eur": None, "basis": None})
            continue
        eur = sum(leg["flight"] for leg in legs)
        basis = "cached" if all(leg["kind"] in ("real", "via_hub") for leg in legs) else "estimate"
        kinds.append(basis)
        snaps += [leg["snapshot_at"] for leg in legs if leg.get("snapshot_at")]
        by_person.append({"name": p["label"], "origin": name, "eur": eur, "basis": basis})
    flight = None
    if by_person and all(b["eur"] is not None for b in by_person):
        flight = {"eur": round(sum(b["eur"] for b in by_person) / len(by_person)), "basis": "estimate" if "estimate" in kinds else "cached",
                  "source": "Detour's fare cache", "checked_at": min(snaps) if snaps else None,
                  "detail": "Average of the travellers' flights from their own cities to each place"}
    return by_person, flight


def _price_trip(conn, args, people, said=None, today=None):
    raw = args.get("stops")
    if not isinstance(raw, list) or not 1 <= len(raw) <= 6:
        raise ValueError("A trip needs one to six stops.")
    stops, seen = [], set()
    for s in raw:
        if not isinstance(s, dict):
            raise ValueError("A stop is a place and its nights.")
        row = _row(conn, s.get("name"))
        if row["id"] in seen:
            raise ValueError(f"{row['name']} is in the trip twice.")
        seen.add(row["id"])
        stops.append({"name": row["name"], "nights": _whole(s.get("nights"), 1, 30, "nights"), "country": row["country_code"], "wiki": row["wiki"],
                      "lat": row["lat"], "lon": row["lon"]})
    total_nights = sum(s["nights"] for s in stops)
    who = _who(conn, args, people)
    assumed = check_evidence(args, total_nights, said)
    by_person, flight = _flights_for(conn, who, stops, total_nights, {}) if who else ([], None)
    cost = optimizer.trip_cost(conn, [{"name": s["name"], "nights": s["nights"]} for s in stops], flight,
                               [{"name": p["label"], "passports": p["codes"], "origin": p["origin"]["name"]} for p in who])
    visa = [{"name": t["name"], "items": [{"country": _country_name(conn, i["country"]), "label": i["label"], "status": i["status"],
                                           "eur": _eur(i["eur"]), "detail": i["detail"]} for i in t["items"]]} for t in cost["travellers"]]
    summary = {"stops": [{"name": s["name"], "nights": s["nights"]} for s in stops], "nights": total_nights, "travellers": len(who),
               "total_per_person_eur": cost["total_eur"], "complete": cost["complete"], "not_priced": cost["unpriced"],
               "lines": [{"label": l["label"], "eur": l["eur"], "basis": l["basis"]} for l in cost["lines"]],
               "flights": [{"traveller": b["name"], "from": b["origin"], "eur": b["eur"], "basis": b["basis"]} for b in by_person],
               "entry": [{"traveller": v["name"], "country": i["country"], "status": i["label"], "fee_eur": i["eur"]} for v in visa for i in v["items"]]}
    if assumed:
        summary["nights_are_your_suggestion"] = True
    if any(not p["codes"] for p in who):
        summary["visas"] = "not checked for everyone: no passport was given; offer a visa check after the prices"
    if not who:
        summary["note"] = "No travellers are known, so flights and visas are not priced."
    card = {"type": "trip", "nights": total_nights, "people": len(who),
            "stops": [{"name": s["name"], "country": _country_name(conn, s["country"]), "country_code": s["country"], "wiki": s["wiki"],
                       "lat": s["lat"], "lon": s["lon"], "nights": s["nights"]} for s in stops],
            "travellers": [{"name": b["name"], "origin": b["origin"], "flight_eur": b["eur"], "flight_basis": b["basis"]} for b in by_person],
            "cost": {"lines": cost["lines"], "total_eur": cost["total_eur"], "complete": cost["complete"], "unpriced": cost["unpriced"]},
            "visa": visa}
    return summary, card


def _check_visa(conn, args, people, said=None, today=None):
    who = _who(conn, args, people, need="passports")
    name = _plain(args.get("destination"), 80)
    row = conn.execute("SELECT * FROM places WHERE lower(name) = lower(?)", (name,)).fetchone()
    if row:
        code, place = row["country_code"], row["name"]
    else:
        country = conn.execute("SELECT code, name FROM countries WHERE lower(name) = lower(?) OR code = ?", (name, name.upper())).fetchone()
        if not country:
            raise ValueError(f"Detour does not know a place or country called {name!r}.")
        code, place = country["code"], country["name"]
    rules = optimizer._rules(conn, sorted({c for p in who for c in p["codes"]}))
    rows = []
    for p in who:
        check = traveller_check(rules, p["codes"], code, p["origin"]["country_code"] if p["origin"] else None)
        fee = costs.visa_fee(code, check["status"] if check else None)
        rows.append({"name": p["label"], "passport": p["countries"][p["codes"].index(check["passport"])] if check else p["countries"][0],
                     "status": check["status"] if check else None, "label": fee["label"],
                     "group": STATUS_GROUP.get(check["status"]) if check else None, "days": (check or {}).get("days"), "fee_eur": _eur(fee["eur"]),
                     "detail": fee["detail"], "source": fee.get("source")})
    country = _country_name(conn, code)
    summary = {"destination": place, "country": country,
               "travellers": [{"name": r["name"], "passport": r["passport"], "entry": r["label"], "days_allowed": r["days"], "fee_eur": r["fee_eur"],
                               "note": r["detail"]} for r in rows],
               "note": optimizer.DISCLAIMER}
    card = {"type": "visa", "destination": place, "country": country, "rows": rows, "note": optimizer.DISCLAIMER}
    return summary, card


def _find_layover(conn, args, people, said=None, today=None):
    who = _who(conn, args, people)
    origin = _plain(args.get("origin"), 80) or (who[0]["origin"]["name"] if who else "")
    if not origin:
        raise ValueError("Say where the flight starts.")
    destination = _row(conn, args.get("destination"))["name"]
    nights = _whole(args.get("nights"), 0, 3, "nights", default=1)
    found = optimizer.layover_options(conn, origin, destination, nights, None, [p["codes"][0] for p in who if p["codes"]])
    hubs = list(found["hubs"].items())[:3]
    direct = found["direct"]
    stops = [{"name": name, "flights_eur": h["flights_eur"], "vs_direct_eur": h["vs_direct_eur"], "extra_eur": h["extra_eur"],
              "ticket": h["ticket_label"], "risk": h["risk"], "priced_on": h["priced_on"]} for name, h in hubs]
    summary = {"origin": found["origin"], "destination": found["destination"], "nights_in_stop": nights,
               "direct_flight_eur": direct["flight"] if direct else None,
               "stops": [{"stop": s["name"], "two_flights_eur": s["flights_eur"], "against_direct_eur": s["vs_direct_eur"],
                          "all_in_against_direct_eur": s["extra_eur"], "tickets": s["ticket"], "risk": s["risk"],
                          "prices": "real cached fares" if s["priced_on"] == "real" else "includes estimates"} for s in stops],
               "left_out": [x["text"] for x in found["skipped"][:4]], "notes": found["notes"]}
    if not stops:
        return (dict(summary, note="No stop with prices on both flights."), None)
    card = {"type": "layover", "origin": found["origin"], "destination": found["destination"], "nights": nights,
            "direct_eur": direct["flight"] if direct else None, "stops": stops, "left_out": len(found["skipped"]), "notes": found["notes"]}
    return summary, card


def _public_holidays(conn, args, people, said=None, today=None):
    name = _plain(args.get("country"), 60)
    code = publicdays.country_in(conn, name)
    if not code:
        raise ValueError(f"Detour does not know a country called {name!r}.")
    months = _whole(args.get("months"), 1, 24, "months", default=12)
    got = publicdays.upcoming(conn, code, today, months=months, limit=10)
    if got is None:
        raise ValueError("Detour has no public holiday dates for that country.")
    country = publicdays.country_name(conn, code)
    if not got["holidays"]:
        return {"country": country, "holidays": [], "note": "No public holidays in that time."}, None
    note = "Dates marked estimated follow the moon and can be a day off."
    if got["source"] == "calendarific":
        note = "From Calendarific, refreshed " + (got["updated"] or "")[:10] + "; dates announced later can still change."
    return {"country": country, "holidays": publicdays.describe(got["holidays"]), "note": note}, None


def _show_pictures(conn, args, people, said=None, today=None):
    raw = args.get("places")
    if not isinstance(raw, list) or not raw:
        raise ValueError("Name the places to show.")
    items, seen = [], set()
    for p in raw[:MAX_PLACES]:
        if not isinstance(p, dict):
            raise ValueError("A place is a name and the city it is in.")
        name, town = _plain(p.get("name"), 80), _plain(p.get("town"), 60)
        if name and (name.lower(), town.lower()) not in seen:
            seen.add((name.lower(), town.lower()))
            items.append({"name": name, "town": town})
    if not items:
        raise ValueError("Name the places to show.")
    return ({"shown": [(i["name"] + (", " + i["town"] if i["town"] else "")) for i in items],
             "note": "The app shows the pictures under your message (from Wikipedia; it says when none were found). Do not describe what they look like in detail: "
                     "say in one sentence why these are worth seeing, then ask what the person wants next."},
            {"type": "photos", "items": items})


_RUN = {"public_holidays": _public_holidays, "show_pictures": _show_pictures, "find_destinations": _find_destinations, "price_trip": _price_trip, "check_visa": _check_visa, "find_layover": _find_layover}


def clean_choices(raw, allowed=None):
    """The buttons for the person's next answer: plain short texts, no duplicates, no amount of money that nobody supplied."""
    out = []
    for c in raw if isinstance(raw, list) else []:
        text = tidy(_plain(c, 60))[:40].strip()
        if not text or text.lower() in [o.lower() for o in out]:
            continue
        if allowed is not None and unsupported(text, allowed):
            continue
        out.append(text)
    return out[:MAX_CHOICES] if len(out) >= 2 else []


def run_tool(conn, name, args, people, said=None, today=None):
    """One tool for the model: (what the model is told, the card for the page or None). ValueError says why it cannot be done."""
    if name not in _RUN:
        raise ValueError(f"There is no tool called {name}.")
    if not isinstance(args, dict):
        raise ValueError("The tool's input must be an object.")
    return _RUN[name](conn, args, people, said, today)


# ---------------------------------------------------------------- what the model writes

_AMOUNT = re.compile(r"(?:€|\$|£|\bEUR\b|\bUSD\b|\bGBP\b)\s?(\d[\d.,]*)|(\d[\d.,]*)\s?(?:€|\$|£|\bEUR\b|\bUSD\b|\bGBP\b|\beuros?\b|\bdollars?\b|\bpounds?\b)", re.I)


def _value(text):
    text = text.strip(".,")
    if re.fullmatch(r"\d{1,3}([.,]\d{3})+", text):          # 1,250 or 1.250
        return float(re.sub(r"[.,]", "", text))
    return float(text.replace(",", ".")) if re.fullmatch(r"\d+([.,]\d+)?", text) else None


def amounts(text):
    """The amounts of money in a text, as numbers."""
    out = []
    for m in _AMOUNT.finditer(text):
        v = _value(m.group(1) or m.group(2))
        if v is not None:
            out.append(v)
    return out


def numbers_in(value, into=None):
    """Every number inside a JSON-like value (and every number written in a text), rounded: what an amount in the answer may be."""
    into = set() if into is None else into
    if isinstance(value, bool):
        return into
    if isinstance(value, (int, float)):
        into.add(round(value))
    elif isinstance(value, str):
        into.update(round(float(n.replace(",", ""))) for n in re.findall(r"\d[\d,]*\.?\d*", value) if re.fullmatch(r"\d[\d,]*(\.\d+)?", n))
    elif isinstance(value, dict):
        for v in value.values():
            numbers_in(v, into)
    elif isinstance(value, (list, tuple)):
        for v in value:
            numbers_in(v, into)
    return into


def _supported(amount, allowed):
    slack = max(2, amount * 0.02)                # an amount read off a result may be rounded a little
    return any(abs(amount - a) <= slack for a in allowed)


def unsupported(text, allowed):
    """The amounts of money in `text` that no tool returned and the person did not say."""
    return [a for a in amounts(text) if not _supported(a, allowed)]


def tidy(text):
    """The answer as plain sentences: no markup, links or headings."""
    text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", text or "")
    text = re.sub(r"https?://\S+", "", text)
    text = re.sub(r"[<>*`_]{1,}", "", text)
    text = re.sub(r"^[ \t]*#+[ \t]*", "", text, flags=re.M)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()[:4000]


def without_unsupported(text, allowed):
    """The text with every sentence that holds an unsupported amount taken out."""
    kept = [s for s in re.split(r"(?<=[.!?])\s+", text) if not unsupported(s, allowed)]
    return " ".join(kept).strip()


# ---------------------------------------------------------------- the conversation

CARD_TOOLS = ("find_destinations", "price_trip", "check_visa", "find_layover", "show_pictures")


def _sentences(text):
    return [x for x in re.split(r"(?<=[.!?])\s+", text.strip()) if x]


def problems(text, allowed):
    """What is wrong with a message, as instructions for the model's second try."""
    found = []
    bad = unsupported(text, allowed)
    if bad:
        found.append("An amount in it (" + ", ".join(f"{b:g}" for b in bad[:3]) + ") is not in any tool result: use only amounts the tools returned, or none.")
    if text.count("?") > 1:
        found.append("It has more than one question: ask only one.")
    if len(text) > LONG_SAY:
        found.append("It is too long: one or two short sentences, then one question.")
    return found


def fix(text, allowed):
    """The message made fit when the model did not do it itself: no unsupported amounts, one question, short."""
    text = without_unsupported(text, allowed) or "The cards hold the numbers."
    sentences = _sentences(text)
    question = next((i for i, x in enumerate(sentences) if x.endswith("?")), None)
    if question is not None:
        sentences = sentences[:question + 1]
    if len(" ".join(sentences)) > LONG_SAY:
        ask = sentences[-1] if sentences[-1].endswith("?") else None
        kept, size = [], 0
        for x in sentences[:-1] if ask else sentences:
            if size + len(x) > LONG_SAY - (len(ask) if ask else 0) and kept:
                break
            kept.append(x)
            size += len(x) + 1
        sentences = kept + ([ask] if ask else [])
    return " ".join(sentences)[:MAX_SAY]

def _ask_again(convo, content, note):
    """Adds `note` for the model's next try. An empty answer cannot be sent back, and two messages from the person in a row are joined."""
    if content:
        convo.append({"role": "assistant", "content": content})
    last = convo[-1]
    if last["role"] == "user":
        if isinstance(last["content"], list):
            last["content"] = last["content"] + [{"type": "text", "text": note}]
        else:
            last["content"] = f"{last['content']}\n\n{note}"
    else:
        convo.append({"role": "user", "content": note})


class Busy(ai_content.AiError):
    code = "upstream"


def reply(conn, messages, travellers=None, call=None, today=None):
    """The planner's answer to the conversation: {say, cards}. `messages` is [{role, text}] ending with the person; `travellers` is
    [{name, origin, passports}]. ValueError for a request that is not right; ai_content's errors when the service fails."""
    turns = history(messages)
    people, unknown = resolve_people(conn, clean_travellers(travellers))
    system = system_prompt(people, unknown, today, [r["name"] for r in conn.execute("SELECT name FROM places WHERE is_destination = 1 ORDER BY name")])
    call = call or ai_content.anthropic_turn
    convo = [{"role": t["role"], "content": t["text"]} for t in turns]
    allowed = set()
    for t in turns:
        if t["role"] == "user":
            numbers_in(t["text"], allowed)
    said = [t["text"] for t in turns if t["role"] == "user"]
    cards, seen, corrected, choices, carded = [], set(), False, [], False
    spoken, nudged = "", False             # what the model wrote beside its tool calls, and whether it was asked once to write something
    started = time.monotonic()
    for _ in range(MAX_ROUNDS):
        left = TOTAL_SECONDS - (time.monotonic() - started)
        if left < 5:
            break
        data = call(convo, TOOLS, system, timeout=min(STEP_SECONDS, left), max_tokens=6000, model_name=planner_model(), effort=planner_effort())
        content = [b for b in (data.get("content") or []) if isinstance(b, dict)]
        uses = [b for b in content if b.get("type") == "tool_use"]
        if uses:
            convo.append({"role": "assistant", "content": content})       # unchanged, thinking blocks included
            beside = tidy("".join(b.get("text", "") for b in content if b.get("type") == "text"))
            if beside:
                spoken = beside                                           # it often says its answer in the same turn as a tool call
            results = []
            for use in uses[:MAX_TOOLS_PER_ROUND]:
                if use.get("name") == "offer_choices":
                    given = (use.get("input") or {}).get("choices") if isinstance(use.get("input"), dict) else None
                    choices = clean_choices(given, allowed)
                    results.append({"type": "tool_result", "tool_use_id": use.get("id"), "content": "Shown as buttons." if choices else "Not shown: give two to five short answers.",
                                    **({} if choices else {"is_error": True})})
                    continue
                if use.get("name") in CARD_TOOLS and carded:
                    results.append({"type": "tool_result", "tool_use_id": use.get("id"), "content": "One card per message: do this in your next message, after the person has answered.", "is_error": True})
                    continue
                try:
                    summary, card = run_tool(conn, use.get("name"), use.get("input"), people, said=said, today=today)
                    carded = carded or use.get("name") in CARD_TOOLS
                    numbers_in(summary, allowed)
                    if card:
                        key = json.dumps(card, sort_keys=True)
                        if key not in seen and len(cards) < MAX_CARDS:
                            seen.add(key)
                            cards.append(card)
                    results.append({"type": "tool_result", "tool_use_id": use.get("id"), "content": json.dumps(summary, separators=(",", ":"))})
                except ValueError as err:
                    results.append({"type": "tool_result", "tool_use_id": use.get("id"), "content": str(err), "is_error": True})
            for use in uses[MAX_TOOLS_PER_ROUND:]:
                results.append({"type": "tool_result", "tool_use_id": use.get("id"), "content": "Too many tools at once: ask again.", "is_error": True})
            convo.append({"role": "user", "content": results})
            continue
        text = tidy("".join(b.get("text", "") for b in content if b.get("type") == "text")) or spoken
        if not text:
            if not nudged:                                    # nothing written (only thinking, or the words went with a tool call): ask once
                nudged = True
                _ask_again(convo, content, "Now write your message to the person: answer what they said, in a few short sentences.")
                continue
            if cards:
                return {"say": "The cards hold the numbers. What do you think?", "cards": cards, "choices": clean_choices(choices, allowed)}
            raise ai_content.AiError("The AI service sent no text.")
        found = problems(text, allowed)
        if found and not corrected:
            corrected = True
            convo.append({"role": "assistant", "content": content})
            convo.append({"role": "user", "content": "Write the message again. " + " ".join(found)})
            continue
        if found:
            text = fix(text, allowed)
        return {"say": text, "cards": cards, "choices": clean_choices(choices, allowed)}
    raise Busy("The planner needed too many steps for that. Try a simpler request.")

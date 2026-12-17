"""The AI on every screen of the new app, and the page about one thing to do on a trip.

ask(): the person types in the AI bar about the screen they are on. The page sends the screen's name, a line on what it is for,
what is on it now (a small JSON summary the page builds) and the actions that screen can take (each a name, what it does and its
arguments). The model answers in a few sentences and, when asked for a change, lists actions for the page to run. Only actions the
page offered are passed back; the page checks each one's arguments again before it runs it, so a wrong guess changes nothing.

brief(): what the page about an activity shows: what it is, its highlights, tips, how long it takes, the best time to go, a rough
cost and a few things close by, written by the model from general knowledge (it is told to say "about" for money and never to give
exact opening times as fact). Kept in memory for the life of the server.
"""

import json
from collections import OrderedDict

from . import ai_content

MAX_ACTIONS = 30
MAX_STATE = 30_000


class NoAnswer(Exception):
    pass


def _plain(value, limit):
    return " ".join(str(value or "").split())[:limit]


ASK_SYSTEM = """You are the AI helper inside Detour, a travel app for students and other budget travellers. The person is on one screen of the app and types to you in the bar at the bottom of it. You are given:
- the screen: its name and what it is for,
- what is on it right now (JSON the app made; ids in it are real),
- the actions this screen can take for you (name, what it does, its arguments),
- the recent conversation.

Reply with ONE JSON object and nothing else:
{"say": "...", "actions": [{"name": "...", "args": {...}}]}

- "say": what the person reads, in the language they write in: one to three short sentences, plain text (no markdown, no lists). Never repeat their question back. When you took actions, say plainly what you did, in the past tense ("I moved the museum to Friday morning.").
- "actions": when the person asks for something the screen can do, DO it: list the actions, in order, with their arguments exactly as described. Several actions are fine (up to thirty) when the ask needs them ("remove all the museums" is one remove per museum). Use only the names listed, and only ids that appear in the screen's data. When they only ask a question, "actions" is [].
- Answer questions about the screen from its data first ("which day is the busiest?", "how much have we spent?"). Travel questions (weather, what to see, what to pack, how to get around) you answer from general knowledge, briefly and concretely; say "about" for money, and do not state visa rules or exact opening times as fact.
- When the ask is a whole new trip somewhere ("plan me 10 days in Japan") and "plan_new_trip" is offered, use it with their words.
- When the screen cannot do what they ask but another screen can and "open" is offered, open it and say so.
- If what they want is unclear in a way that matters, ask ONE short question and take no action."""


def _actions_text(actions):
    lines = []
    for a in actions[:MAX_ACTIONS]:
        lines.append(f"- {_plain(a.get('name'), 40)}: {_plain(a.get('does'), 300)} Arguments: {_plain(a.get('args'), 300) or 'none'}.")
    return "\n".join(lines) or "(none: this screen can only answer)"


def _check(data, offered):
    if not isinstance(data, dict):
        raise ValueError("Reply with one JSON object.")
    say = _plain(data.get("say"), 1200)
    raw = data.get("actions") or []
    if not isinstance(raw, list):
        raise ValueError('"actions" must be a list.')
    out = []
    for a in raw[:MAX_ACTIONS]:
        if not isinstance(a, dict) or a.get("name") not in offered:
            raise ValueError(f"Unknown action {a.get('name') if isinstance(a, dict) else a!r}: use only the names listed.")
        args = a.get("args") if isinstance(a.get("args"), dict) else {}
        out.append({"name": a["name"], "args": args})
    if not say and not out:
        raise ValueError('Say something in "say".')
    return {"say": say or "Done.", "actions": out}


def ask(screen, about, state, actions, history, text, today="", call=None):
    """{say, actions: [{name, args}]} for what the person typed on a screen. NoAnswer when the model cannot answer."""
    offered = {_plain(a.get("name"), 40) for a in actions if isinstance(a, dict)}
    state_json = json.dumps(state, ensure_ascii=False, separators=(",", ":"))[:MAX_STATE]
    turns = [t for t in (history or [])[-12:] if isinstance(t, dict) and t.get("role") in ("user", "assistant") and _plain(t.get("text"), 10)]
    talk = "\n".join(f"{'Person' if t['role'] == 'user' else 'You'}: {_plain(t['text'], 600)}" for t in turns) or "(nothing yet)"
    content = "\n\n".join([
        f"Today: {today}." if today else "",
        f"Screen: {_plain(screen, 40)}. {_plain(about, 400)}",
        f"On the screen now: {state_json}",
        f"Actions this screen can take:\n{_actions_text(actions)}",
        f"Conversation so far:\n{talk}",
        f"The person now says: {_plain(text, 1500)}",
    ]).strip()
    messages = [{"role": "user", "content": content}]
    kwargs = {"timeout": 50, "system": ASK_SYSTEM, "max_tokens": 4000, "model_name": ai_content.chat_model()}
    if call is None:
        kwargs["effort"] = "low"
    run = call or ai_content.anthropic_call
    for attempt in range(2):
        try:
            raw = run(messages, **kwargs)
        except ai_content.NotConfigured:
            raise NoAnswer("The AI is not set up on this server yet.")
        except ai_content.AiError:
            raise NoAnswer("The AI did not answer just now. Try again in a moment.")
        try:
            return _check(ai_content.extract_json(raw), offered)
        except (ValueError, TypeError, AttributeError, json.JSONDecodeError) as err:
            if attempt:
                break
            messages = messages + [{"role": "assistant", "content": str(raw)[:4000]},
                                   {"role": "user", "content": f"That reply could not be used: {err} Send the whole JSON object again, corrected."}]
    raise NoAnswer("I couldn't work that out just now. Try saying it another way.")


BRIEF_SYSTEM = """You write the page about one thing to do on a trip, for a travel app for students and budget travellers. Reply with ONE JSON object and nothing else:
{"about": "...", "highlights": ["..."], "tips": ["..."], "how_long": "...", "best_time": "...", "cost": "...", "good_for": ["..."], "nearby": [{"name": "...", "why": "..."}]}
- "about": two or three sentences on what it is and why it is worth it, concrete, no hype.
- "highlights": three to five short lines on what not to miss there (a room, a dish, a view, a detail).
- "tips": two to four practical lines (when to go to avoid queues, tickets, what to wear, a free day, how to get there).
- "how_long": how long people usually spend ("1–2 hours"). "best_time": the best time of day or week to go.
- "cost": a rough cost for a student, with "about" ("about €15, free under 26 in the EU", "free", "about €12 a main"). Never claim it is exact.
- "good_for": two to four short tags (e.g. "rainy day", "photos", "cheap eats", "history").
- "nearby": two or three real places within a short walk worth pairing with it, each with a few words on why.
If you do not know the place, write about the kind of thing it is in that city and keep highlights general. Never give exact opening hours as fact."""

_briefs = OrderedDict()


def brief(name, city, country="", kind="", area="", note="", call=None):
    key = "|".join(_plain(x, 80).lower() for x in (name, city, country))
    if key in _briefs:
        _briefs.move_to_end(key)
        return _briefs[key]
    content = (f"The place: {_plain(name, 100)}, in {_plain(city, 80)}{', ' + _plain(country, 60) if country else ''}."
               f"{' Kind: ' + _plain(kind, 20) + '.' if kind else ''}{' Area: ' + _plain(area, 60) + '.' if area else ''}"
               f"{' What the trip says about it: ' + _plain(note, 240) if note else ''}")
    kwargs = {"timeout": 40, "system": BRIEF_SYSTEM, "max_tokens": 1500, "model_name": ai_content.chat_model()}
    if call is None:
        kwargs["effort"] = "low"
    try:
        data = ai_content.extract_json((call or ai_content.anthropic_call)([{"role": "user", "content": content}], **kwargs))
    except ai_content.NotConfigured:
        raise NoAnswer("The AI is not set up on this server yet.")
    except (ai_content.AiError, ValueError, TypeError, AttributeError, json.JSONDecodeError):
        raise NoAnswer("Couldn't write about it just now.")
    if not isinstance(data, dict):
        raise NoAnswer("Couldn't write about it just now.")

    def lines(v, n, limit):
        return [_plain(x, limit) for x in (v if isinstance(v, list) else []) if _plain(x, limit)][:n]
    out = {
        "about": _plain(data.get("about"), 600),
        "highlights": lines(data.get("highlights"), 5, 160),
        "tips": lines(data.get("tips"), 4, 200),
        "how_long": _plain(data.get("how_long"), 40),
        "best_time": _plain(data.get("best_time"), 80),
        "cost": _plain(data.get("cost"), 80),
        "good_for": lines(data.get("good_for"), 4, 24),
        "nearby": [{"name": _plain(x.get("name"), 80), "why": _plain(x.get("why"), 140)} for x in (data.get("nearby") or [])
                   if isinstance(x, dict) and _plain(x.get("name"), 80)][:3],
    }
    if not out["about"] and not out["highlights"]:
        raise NoAnswer("Couldn't write about it just now.")
    _briefs[key] = out
    while len(_briefs) > 2000:
        _briefs.popitem(last=False)
    return out

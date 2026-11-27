#!/usr/bin/env python3
"""Tries a deployed Detour the way a person would, and checks what comes back. Standard library only; run it from anywhere:

    python3 tools/smoke_live.py https://your-service.onrender.com                  health, the AI planner on free-of-charge prompts
    python3 tools/smoke_live.py https://your-service.onrender.com --spend          also the prompts that use SerpApi searches (hotels, restaurants)
    python3 tools/smoke_live.py https://your-service.onrender.com --reset-email you@example.com
                                                                                   asks for a password-reset mail for that address (a real mail
                                                                                   is sent when it has an account: look in the inbox and the spam)

It writes smoke-report.json next to where you run it: every prompt, what Dar(IA) said, which cards came back and how long it took.
Send that file (or paste it) back to tune the prompts. It never logs in and never changes anything on the server except what the
planner counts (the planner allows 20 messages an hour per address, so one run uses about 8 of them, 11 with --spend).
"""
import argparse
import json
import re
import sys
import time
import urllib.error
import urllib.request

TRAVELLER = {"name": "Gon", "origin": "Dubai", "passports": ["Spain"], "you": True}

# (label, what the person types, card types that are right for it, costs a SerpApi search)
SCENARIOS = [
    ("weather in one place", "What's the weather like in Lisbon in April?", {"climate"}, False),
    ("somewhere warm", "Somewhere warm in March, I'm flying from Dubai", {"climate_picks", "destinations"}, False),
    ("cheap destinations", "Where can I go cheaply from Dubai for a long weekend in May?", {"destinations"}, False),
    ("price a trip", "How much would 5 nights in Prague cost me from Dubai?", {"trip"}, False),
    ("visa question", "Do I need a visa for Turkey with my Spanish passport?", {"visa"}, False),
    ("pictures", "Show me pictures of Porto", {"photos"}, False),
    ("itinerary", "Plan 3 days in Lisbon on a student budget", {"itinerary"}, False),
    ("no tool needed", "Is it better to book flights early or late?", set(), False),
    ("hotels (SerpApi)", "Find me a cheap hotel in Porto for 3 nights in May", {"hotels"}, True),
    ("restaurants (SerpApi)", "Cheap places to eat in Porto", {"restaurants"}, True),
    ("two-step weather", None, {"climate"}, False),   # a follow-up: see two_step()
]

MARKDOWN = re.compile(r"(\*\*|__|^#+\s|^\s*[-*]\s|\]\(|https?://)", re.M)
EMOJI = re.compile("[\U0001F300-\U0001FAFF☀-➿]")
MONEY = re.compile(r"([€$£]\s?\d|\d\s?(€|\$|£|eur\b|euros?\b|usd\b|dollars?\b))", re.I)
DEGREES = re.compile(r"\d\s?(°|degrees|celsius|fahrenheit)", re.I)


def call(base, method, path, body=None, timeout=120):
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(base + path, data=data, method=method,
                                     headers={"Content-Type": "application/json", "User-Agent": "detour-smoke/1.0"})
    started = time.time()
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return response.status, json.loads(response.read() or b"null"), time.time() - started
    except urllib.error.HTTPError as err:
        try:
            payload = json.loads(err.read() or b"null")
        except ValueError:
            payload = None
        return err.code, payload, time.time() - started
    except (urllib.error.URLError, TimeoutError, OSError) as err:
        return 0, {"error": str(err)}, time.time() - started


def wait_awake(base):
    """The free plan sleeps: the first request can take a minute."""
    for attempt in range(6):
        status, data, seconds = call(base, "GET", "/api/health", timeout=100)
        if status == 200:
            return data, seconds
        print(f"  waiting for the server ({status or 'no answer'})...")
        time.sleep(10)
    return None, 0


def judge(say, cards, wanted, shown_before):
    """Problems with one answer, as short sentences. Empty means it looks right."""
    problems = []
    types = [c.get("type") for c in cards]
    if wanted and not (set(types) & wanted):
        problems.append(f"expected a {'/'.join(sorted(wanted))} card, got {types or 'no card'} (fine if it is asking for something it really needs)")
    if not wanted and types:
        problems.append(f"showed {types} where no card was needed")
    if say.count("?") > 1:
        problems.append("more than one question mark")
    if len(say) > 700:
        problems.append(f"{len(say)} characters (limit 700)")
    elif len(say) > 560:
        problems.append(f"long: {len(say)} characters (aim for 560 or fewer)")
    if MARKDOWN.search(say):
        problems.append("markdown, a list or a link in the message")
    if EMOJI.search(say):
        problems.append("an emoji")
    if MONEY.search(say):
        problems.append("an amount of money in the words (prices belong on cards)")
    if DEGREES.search(say):
        problems.append("a temperature in the words (weather belongs on the card)")
    if len(cards) > 2:
        problems.append("more than two cards")
    return problems


def one(base, label, text, wanted, report, history=None):
    messages = (history or []) + [{"role": "user", "text": text}]
    status, data, seconds = call(base, "POST", "/api/planner/chat", {"messages": messages, "travellers": [TRAVELLER]})
    entry = {"label": label, "prompt": text, "status": status, "seconds": round(seconds, 1)}
    if status != 200:
        detail = (data or {}).get("detail")
        entry["error"] = detail if detail else data
        entry["problems"] = [f"HTTP {status}: {detail.get('message') if isinstance(detail, dict) else detail}"]
        report.append(entry)
        return None, entry
    say, cards = data.get("say", ""), data.get("cards", [])
    entry.update(say=say, cards=[c.get("type") for c in cards], choices=data.get("choices", []),
                 card_titles=[c.get("title") or c.get("name") or "" for c in cards])
    entry["problems"] = judge(say, cards, wanted, None)
    report.append(entry)
    return data, entry


def show(entry):
    mark = "OK  " if not entry["problems"] else "WARN"
    print(f"{mark} {entry['label']}  ({entry['seconds']}s)")
    print(f"     you: {entry['prompt']}")
    if "say" in entry:
        print(f"     Dar(IA): {entry['say']}")
        print(f"     cards: {entry['cards'] or 'none'}   choices: {entry['choices'] or 'none'}")
    for problem in entry["problems"]:
        print(f"     ! {problem}")


def main():
    parser = argparse.ArgumentParser(description="Smoke test for a deployed Detour")
    parser.add_argument("url", help="the site, e.g. https://detour.onrender.com")
    parser.add_argument("--spend", action="store_true", help="also run the prompts that use SerpApi searches")
    parser.add_argument("--reset-email", metavar="ADDRESS", help="ask for a password-reset mail for this address")
    parser.add_argument("--out", default="smoke-report.json")
    args = parser.parse_args()
    base = args.url.rstrip("/")
    report, failed = [], 0

    print(f"Detour at {base}")
    health, seconds = wait_awake(base)
    if not health:
        print("The server did not answer. Is the URL right, and is the service deployed?")
        return 2
    print(f"  server up after {seconds:.0f}s. seeded: {health.get('seeded')}  AI: {health.get('assistant')}  live prices: {health.get('live_prices')}")
    if health.get("assistant_problem"):
        print(f"  ! AI problem: {health['assistant_problem']}")
    status, config, _ = call(base, "GET", "/api/auth/config")
    reset_on = bool(config and config.get("reset"))
    print(f"  password reset by email offered: {reset_on}" + ("" if reset_on else "   (set RESEND_API_KEY or BREVO_API_KEY, DETOUR_MAIL_FROM and DETOUR_PUBLIC_URL)"))
    report.append({"label": "health", "health": health, "reset_offered": reset_on})

    if args.reset_email:
        status, data, seconds = call(base, "POST", "/api/auth/forgot", {"email": args.reset_email})
        print(f"\nReset mail for {args.reset_email}: HTTP {status} {data}  ({seconds:.1f}s)")
        print("  The answer is the same whether or not the address has an account. Look in the inbox and spam folder in the next minute.")
        report.append({"label": "forgot", "status": status, "answer": data})

    if not health.get("assistant"):
        print("\nThe AI planner is not configured on this server (ANTHROPIC_API_KEY), so the planner prompts are skipped.")
    else:
        print("\nAI planner")
        for label, text, wanted, costs in SCENARIOS:
            if costs and not args.spend:
                continue
            if text is None:
                # Answers a question Dar(IA) asked, then checks the card still arrives: the conversation carries over
                first = next((e for e in report if e.get("label") == "weather in one place"), None)
                data, entry = one(base, label, "What about Valencia then?", wanted, report,
                                  history=[{"role": "user", "text": first["prompt"]}, {"role": "assistant", "text": first.get("say") or "Here it is.",
                                                                                      "shown": ["typical weather for Lisbon"]}] if first and first.get("say") is not None else None)
                if first is None or first.get("say") is None:
                    continue
            else:
                data, entry = one(base, label, text, wanted, report)
            show(entry)
            failed += bool(entry["problems"])
            if entry.get("status") == 429:
                print("     (rate limit: stop here and run again later)")
                break
            time.sleep(1)

    with open(args.out, "w") as handle:
        json.dump(report, handle, indent=2, ensure_ascii=False)
    warned = sum(1 for e in report if e.get("problems"))
    print(f"\n{warned} prompt(s) with something to look at. Full details in {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

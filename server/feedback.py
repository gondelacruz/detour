"""What people tell the team from the app, and the script errors the app meets on their devices (table feedback).

POST /api/feedback keeps each one. When DETOUR_FEEDBACK_TO is set (an email address) and a mail service is set up (see
mailer.py), each problem or idea is also emailed there, and an error the first time its message is seen that day.

To read the latest from your computer, with the database the site uses:
  DATABASE_URL=... python -m server.feedback            (the last 30; add a number for more)
"""
import os
import sys

from server import auth, mailer

KINDS = {"problem", "idea", "error"}


def keep(conn, kind, text, page="", contact="", agent="", user_id=None):
    """Keeps one; gives True when it should be emailed (see above)."""
    if kind not in KINDS:
        raise ValueError("Unknown kind")
    text = (text or "").strip()[:4000]
    if not text:
        raise ValueError("Say what happened")
    stamp = auth.now().isoformat()
    seen_today = kind == "error" and conn.execute(
        "SELECT 1 FROM feedback WHERE kind = 'error' AND text = ? AND created_at >= ?", (text, stamp[:10])).fetchone()
    conn.execute("INSERT INTO feedback (user_id, kind, text, page, contact, agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                 (user_id, kind, text, (page or "")[:300], (contact or "").strip()[:200], (agent or "")[:300], stamp))
    conn.commit()
    return bool(os.environ.get("DETOUR_FEEDBACK_TO", "").strip()) and not seen_today


def message(kind, text, page, contact, who):
    """(subject, text, html) for the email to the team"""
    label = {"problem": "A problem", "idea": "An idea", "error": "An error in the app"}[kind]
    first = text.splitlines()[0][:70] if text else ""
    lines = [text, f"Page: {page or '?'}", f"From: {who or contact or 'someone not signed in'}"]
    return (f"Detour · {label}: {first}", "\n\n".join(lines),
            mailer._page(label, [p.replace("&", "&amp;").replace("<", "&lt;").replace("\n", "<br>") for p in lines]))


def send(kind, text, page, contact, who):
    try:
        mailer.send(os.environ["DETOUR_FEEDBACK_TO"].strip(), *message(kind, text, page, contact, who))
    except Exception as err:     # the mail service, the network: it is kept in the table anyway
        print(f"could not email feedback: {err}", file=sys.stderr)


def forget_person(conn, user_id):
    """Deleting an account: what they sent stays, without who sent it"""
    conn.execute("UPDATE feedback SET user_id = NULL, contact = '' WHERE user_id = ?", (user_id,))


if __name__ == "__main__":
    from server import db
    c = db.connect()
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 30
    for r in c.execute("SELECT f.*, u.email FROM feedback f LEFT JOIN users u ON u.id = f.user_id ORDER BY f.id DESC LIMIT ?", (n,)):
        print(f"--- {r['created_at'][:16]} · {r['kind']} · {r['page']} · {r['email'] or r['contact'] or 'not signed in'}\n{r['text']}\n")

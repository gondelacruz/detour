"""Sending email, for password resets and the notice that a password changed. No web code in here.

Mail goes out over HTTPS to an email service, never over SMTP: Render's free web services block the SMTP ports (25, 465, 587),
and a small service needs no mail server of its own. Which service is used depends on the environment:

  RESEND_API_KEY + DETOUR_MAIL_FROM   Resend (https://resend.com). It only sends to people other than its owner from an address on a
                                      domain you have verified with them.
  BREVO_API_KEY  + DETOUR_MAIL_FROM   Brevo (https://www.brevo.com). Free plan, 300 a day; the sender address must be one you verified there.
  DETOUR_MAIL_CONSOLE=1               nothing is sent: the message is printed to the server's log. For trying the flow on your own computer.
  DETOUR_MAIL_FROM                    "Detour <no-reply@your-domain.com>" or a bare address.
  DETOUR_PUBLIC_URL                   the site's own address, for links in the mail (Render also provides RENDER_EXTERNAL_URL, used when
                                      this is not set). Links are never built from the request, so a forged Host header cannot point a
                                      reset link at someone else's site.

With none of these set, password reset is switched off and the log-in screen does not offer it.
"""
import html
import json
import os
import sys
import urllib.error
import urllib.request
from email.utils import parseaddr
from urllib.parse import urlparse

TIMEOUT = 12
USER_AGENT = "Detour/1.0 (password mail)"     # some services refuse the default Python one


class MailError(Exception):
    pass


def _sender():
    return os.environ.get("DETOUR_MAIL_FROM", "").strip()


def provider():
    """'resend', 'brevo', 'console', or None when this server cannot send mail."""
    env = os.environ
    if env.get("RESEND_API_KEY", "").strip() and _sender():
        return "resend"
    if env.get("BREVO_API_KEY", "").strip() and _sender():
        return "brevo"
    if env.get("DETOUR_MAIL_CONSOLE") == "1":
        return "console"
    return None


def public_url(request_url=None):
    """The address links in mail start with, without a trailing slash, or None when none can be trusted.
    Only the environment is trusted. The one exception is console mode on this computer, which takes the address of the request
    when it is localhost, so the flow can be tried without setting anything else."""
    for name in ("DETOUR_PUBLIC_URL", "RENDER_EXTERNAL_URL"):
        url = os.environ.get(name, "").strip().rstrip("/")
        if url.startswith(("http://", "https://")):
            return url
    if provider() == "console" and request_url:
        parts = urlparse(request_url)
        if parts.hostname in ("localhost", "127.0.0.1", "::1") and parts.scheme in ("http", "https"):
            return f"{parts.scheme}://{parts.netloc}"
    return None


def can_send(request_url=None):
    return provider() is not None and public_url(request_url) is not None


def _post(url, headers, payload):
    request = urllib.request.Request(url, data=json.dumps(payload).encode(), method="POST",
                                     headers={"Content-Type": "application/json", "Accept": "application/json",
                                              "User-Agent": USER_AGENT, **headers})
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
            return response.status
    except urllib.error.HTTPError as err:
        try:
            detail = err.read(300).decode("utf-8", "replace")
        except Exception:
            detail = ""
        raise MailError(f"the mail service answered {err.code}: {detail}") from None
    except (urllib.error.URLError, TimeoutError, OSError) as err:
        raise MailError(f"the mail service could not be reached ({err})") from None


def send(to, subject, text, body_html):
    """Sends one message. Raises MailError when it could not be sent."""
    kind = provider()
    if kind is None:
        raise MailError("no mail service is set up")
    if kind == "console":
        print(f"\n[detour mail] to: {to}\n[detour mail] subject: {subject}\n{text}\n", file=sys.stderr, flush=True)
        return
    sender = _sender()
    if kind == "resend":
        _post("https://api.resend.com/emails", {"Authorization": f"Bearer {os.environ['RESEND_API_KEY'].strip()}"},
              {"from": sender, "to": [to], "subject": subject, "text": text, "html": body_html})
        return
    name, address = parseaddr(sender)
    if not address:
        raise MailError("DETOUR_MAIL_FROM is not an email address")
    _post("https://api.brevo.com/v3/smtp/email", {"api-key": os.environ["BREVO_API_KEY"].strip()},
          {"sender": {"name": name or "Detour", "email": address}, "to": [{"email": to}], "subject": subject,
           "textContent": text, "htmlContent": body_html})


def _page(heading, paragraphs, button=None):
    """A plain, narrow HTML message; every value that came from a person is escaped."""
    body = "".join(f'<p style="margin:0 0 14px;font-size:15px;line-height:1.5">{p}</p>' for p in paragraphs)
    link = ""
    if button:
        label, url = button
        link = (f'<p style="margin:22px 0"><a href="{html.escape(url, quote=True)}" style="background:#1c2630;color:#ffffff;'
                f'text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:600;font-size:15px">{html.escape(label)}</a></p>')
    return (f'<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1c2630;max-width:460px;margin:0 auto;padding:24px">'
            f'<h2 style="font-size:22px;margin:0 0 16px">{html.escape(heading)}</h2>{body}{link}</div>')


def reset_message(name, link, minutes):
    """(subject, text, html) for the mail that carries a reset link."""
    first = (name or "").strip() or "there"
    subject = "Reset your Detour password"
    text = (f"Hi {first},\n\nSomeone asked to reset the password for your Detour account. To choose a new one, open this link "
            f"within {minutes} minutes:\n\n{link}\n\nIt works once. If this was not you, ignore this message: your password has not changed "
            f"and nobody can use the link without this email.\n\nDetour")
    body = _page("Reset your password", [
        f"Hi {html.escape(first)},",
        f"Someone asked to reset the password for your Detour account. The button below works once, for {minutes} minutes.",
        "If this was not you, ignore this message: your password has not changed.",
    ], ("Choose a new password", link))
    return subject, text, body


def changed_message(name):
    """(subject, text, html) for the notice sent after a password was changed or reset."""
    first = (name or "").strip() or "there"
    subject = "Your Detour password was changed"
    text = (f"Hi {first},\n\nThe password for your Detour account was just changed, and you were signed out on your other devices.\n\n"
            f"If this was you, nothing more to do. If it was not, use \"Forgot password?\" on the log-in screen straight away to choose a new one.\n\nDetour")
    body = _page("Your password was changed", [
        f"Hi {html.escape(first)},",
        "The password for your Detour account was just changed, and you were signed out on your other devices.",
        "If this was you, nothing more to do. If it was not, use &ldquo;Forgot password?&rdquo; on the log-in screen straight away to choose a new one.",
    ])
    return subject, text, body

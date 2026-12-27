"""Reading a link someone pasted into a trip's Places (the v2 app): a TikTok, a YouTube video, an Instagram post, a Google Maps place
or any web page. The answer is what the link is about and the places in it:

  {source, title, text, author, places: [{name, area, note}], by_ai}

- Google Maps: the place's name is in the address itself (/maps/place/<name>/...); a short maps.app.goo.gl link is followed to the
  full address, and only ever to a Google host.
- TikTok and YouTube: their public oEmbed endpoints give the caption or the title (fixed hosts, nothing else is fetched).
- Anything else: the page itself, for its title and description (the og: tags a link preview uses). The fetch is guarded: https only,
  at most 3 redirects, every host checked to resolve to a public address (never this machine or a private network), connected to the
  checked address itself, 6 seconds and 400 KB at most.

With the model set up, it reads the caption or the page text and names the places in it (only places it can see in the text). Without
it, a Google Maps place is still exact, and any other link gives its title as one place to edit."""

import html
import http.client
import ipaddress
import json
import re
import socket
import ssl
from urllib.parse import parse_qs, unquote, urlencode, urljoin, urlparse

from . import ai_content

MAX_BYTES = 400_000
TIMEOUT = 6
MAX_REDIRECTS = 3
USER_AGENT = "Mozilla/5.0 (compatible; DetourLinkReader/1.0)"

SYSTEM = """You read the caption or text of a link that someone pasted into their trip planner, and list the places in it that a
traveller could visit: restaurants, cafes, bars, sights, viewpoints, museums, beaches, neighbourhoods, shops.
Reply with one JSON object and nothing else: {"places": [{"name": "...", "area": "...", "note": "...", "kind": "..."}]}
- Only places named in the text (hashtags count, like #shibuyasky). Never invent one. At most 10.
- "name": the place's proper name. "area": the neighbourhood or city if the text says it, else "". "note": what the text says about
  it in a few words, else "". "kind": what it is, one of restaurant, cafe, bar, sight, museum, nature, beach, shopping, activity,
  neighbourhood, stay, other.
- If the text names no place, reply {"places": []}."""


KINDS = {"restaurant", "cafe", "bar", "sight", "museum", "nature", "beach", "shopping", "activity", "neighbourhood", "stay", "other"}


class LinkError(Exception):
    def __init__(self, message):
        super().__init__(message)
        self.message = message


def _ssl():
    try:
        import certifi
        return ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        return ssl.create_default_context()


def check_url(url):
    """The pasted text as a link Detour may read. LinkError says why not."""
    url = (url or "").strip()
    if len(url) > 600:
        raise LinkError("That link is too long.")
    if re.match(r"^[a-z][a-z0-9+.-]*:", url, re.I) and not re.match(r"^https?://", url, re.I):
        raise LinkError("That does not look like a web link.")
    if not re.match(r"^https?://", url, re.I):
        url = "https://" + url
    parts = urlparse(url)
    if parts.scheme not in ("https", "http") or not parts.hostname or parts.username or parts.password:
        raise LinkError("That does not look like a link.")
    if parts.port not in (None, 80, 443):
        raise LinkError("That link uses a port Detour does not read.")
    if parts.scheme == "http":
        url = "https://" + url[len("http://"):]
    return url


def _public_address(host):
    """The first public address `host` resolves to; LinkError when it resolves to none (or only to private ones)."""
    try:
        infos = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    except socket.gaierror:
        raise LinkError("That website could not be found.")
    for info in infos:
        address = ipaddress.ip_address(info[4][0])
        if address.is_global and not address.is_multicast:
            return str(address)
    raise LinkError("Detour does not read that address.")


class _PinnedHTTPS(http.client.HTTPSConnection):
    """An HTTPS connection to an address checked beforehand, with the certificate checked for the host name."""

    def __init__(self, host, address, **kw):
        super().__init__(host, 443, timeout=TIMEOUT, context=_ssl(), **kw)
        self._address = address

    def connect(self):
        sock = socket.create_connection((self._address, 443), self.timeout)
        self.sock = self._context.wrap_socket(sock, server_hostname=self.host)


def fetch(url, accept="text/html,application/json", follow=MAX_REDIRECTS, allow_host=None):
    """(final url, content type, body text) of an https GET, guarded as the module says."""
    for _ in range(follow + 1):
        parts = urlparse(url)
        if parts.scheme != "https" or not parts.hostname:
            raise LinkError("Detour only reads https links.")
        if allow_host and not allow_host(parts.hostname):
            raise LinkError("That link goes somewhere unexpected.")
        conn = _PinnedHTTPS(parts.hostname, _public_address(parts.hostname))
        path = parts.path or "/"
        if parts.query:
            path += "?" + parts.query
        try:
            conn.request("GET", path, headers={"User-Agent": USER_AGENT, "Accept": accept, "Accept-Language": "en"})
            res = conn.getresponse()
            if res.status in (301, 302, 303, 307, 308) and res.getheader("Location"):
                url = urljoin(url, res.getheader("Location"))
                continue
            if res.status >= 400:
                raise LinkError("That page did not open (it may be private or need a log-in).")
            body = res.read(MAX_BYTES + 1)[:MAX_BYTES]
            kind = res.getheader("Content-Type") or ""
            charset = (re.search(r"charset=([\w-]+)", kind) or [None, "utf-8"])[1]
            try:
                text = body.decode(charset, errors="replace")
            except LookupError:
                text = body.decode("utf-8", errors="replace")
            return url, kind, text
        except (OSError, http.client.HTTPException, ssl.SSLError):
            raise LinkError("That page did not answer.")
        finally:
            conn.close()
    raise LinkError("That link redirects too many times.")


def _google(host):
    host = host.lower()
    return host == "goo.gl" or host.endswith(".goo.gl") or re.search(r"(^|\.)google\.[a-z.]+$", host) is not None


def maps_place(url):
    """The place's name in a Google Maps address, or None."""
    parts = urlparse(url)
    m = re.search(r"/maps/place/([^/@?]+)", parts.path)
    if m:
        return unquote(m.group(1)).replace("+", " ").strip() or None
    q = parse_qs(parts.query).get("q") or parse_qs(parts.query).get("query")
    if q and not re.match(r"^-?\d+(\.\d+)?,\s*-?\d+(\.\d+)?$", q[0]):
        return q[0].strip() or None
    return None


def _meta(page, *names):
    for name in names:
        m = re.search(r'<meta[^>]+(?:property|name)=["\']%s["\'][^>]*content=["\']([^"\']*)' % re.escape(name), page, re.I) \
            or re.search(r'<meta[^>]+content=["\']([^"\']*)["\'][^>]*(?:property|name)=["\']%s["\']' % re.escape(name), page, re.I)
        if m and m.group(1).strip():
            return html.unescape(m.group(1)).strip()
    return ""


def _plain(value, limit):
    return " ".join(html.unescape(str(value or "")).split())[:limit]


def source_of(host):
    host = host.lower()
    for name, needle in (("tiktok", "tiktok.com"), ("instagram", "instagram.com"), ("youtube", "youtube.com"),
                         ("youtube", "youtu.be"), ("pinterest", "pinterest."), ("pinterest", "pin.it"), ("maps", "google.")):
        if needle in host:
            return name
    if host.endswith("goo.gl"):
        return "maps"
    return "web"


def _image(value, base=""):
    """A picture address the page or the video gave (its cover), as an https address, or ""."""
    value = html.unescape(str(value or "")).strip()
    if value and base:
        value = urljoin(base, value)
    return value if value.startswith("https://") and len(value) <= 800 and not re.search(r"[\s<>\"']", value) else ""


_YT_ID = re.compile(r"(?:v=|youtu\.be/|/shorts/|/embed/|/live/)([A-Za-z0-9_-]{11})")
_TT_ID = re.compile(r"/video/(\d{8,25})")
_IG_ID = re.compile(r"instagram\.com/(?:[A-Za-z0-9_.]+/)?(p|reel|reels|tv)/([A-Za-z0-9_-]{5,40})")


def embed_of(url, video_id=""):
    """Where the post plays inside another page: a TikTok, YouTube or Instagram embed address, "" for anything else. Built from
    the post's id only, so it can only ever point at those three players."""
    url = url or ""
    m = _TT_ID.search(url)
    tid = m.group(1) if m else (video_id if re.fullmatch(r"\d{8,25}", video_id or "") else "")
    if tid and ("tiktok.com" in url or video_id):
        return f"https://www.tiktok.com/player/v1/{tid}"
    m = _YT_ID.search(url)
    if m and ("youtube.com" in url or "youtu.be" in url):
        return f"https://www.youtube-nocookie.com/embed/{m.group(1)}"
    m = _IG_ID.search(url)
    if m:
        kind = "p" if m.group(1) == "p" else "reel" if m.group(1) in ("reel", "reels") else "tv"
        return f"https://www.instagram.com/{kind}/{m.group(2)}/embed/"
    return ""


def read(url):
    """What the link says: {source, title, text, author, url, maps_name, image, video, embed}. `embed` is where it plays inside the
    app (a TikTok, YouTube or Instagram player), "" when it does not. `image` is the post's own picture (a
    video's cover, or the picture a page gives for link previews), "" when it has none. LinkError when it cannot be read."""
    url = check_url(url)
    host = urlparse(url).hostname or ""
    source = source_of(host)
    if source == "maps":
        name = maps_place(url)
        if not name:
            final, _, _ = fetch(url, follow=MAX_REDIRECTS, allow_host=_google)
            name = maps_place(final)
            url = final
        if not name:
            raise LinkError("That Google Maps link has no place in it. Open the place itself and share that.")
        return {"source": "maps", "title": name, "text": "", "author": "", "url": url, "maps_name": name, "image": "", "video": False, "embed": ""}
    if source in ("tiktok", "youtube"):
        api = ("https://www.tiktok.com/oembed?" if source == "tiktok" else "https://www.youtube.com/oembed?") \
            + urlencode({"url": url, "format": "json"})
        try:
            _, _, body = fetch(api, accept="application/json", follow=1,
                               allow_host=lambda h: h.endswith("tiktok.com") or h.endswith("youtube.com"))
            data = json.loads(body)
            return {"source": source, "title": _plain(data.get("title"), 600), "text": "", "author": _plain(data.get("author_name"), 80),
                    "url": url, "maps_name": None, "image": _image(data.get("thumbnail_url")), "video": True,
                    "embed": embed_of(url, str(data.get("embed_product_id") or ""))}
        except (LinkError, ValueError):
            pass       # read the page itself instead
    try:
        final, kind, page = fetch(url)
    except LinkError:
        # Instagram shows a sign-in page to apps: the post still plays in its own embed
        if embed_of(url):
            return {"source": source, "title": "", "text": "", "author": "", "url": url, "maps_name": None, "image": "", "video": True,
                    "embed": embed_of(url)}
        raise
    if "html" not in kind.lower():
        raise LinkError("That link is not a web page Detour can read.")
    title = _meta(page, "og:title", "twitter:title") or _plain((re.search(r"<title[^>]*>(.*?)</title>", page, re.I | re.S) or [None, ""])[1], 200)
    text = _meta(page, "og:description", "description", "twitter:description")
    video = bool(re.search(r"video", _meta(page, "og:type", "og:video:type"), re.I))
    return {"source": source, "title": _plain(title, 300), "text": _plain(text, 900), "author": _meta(page, "og:site_name")[:80],
            "url": final, "maps_name": None, "image": _image(_meta(page, "og:image:secure_url", "og:image", "twitter:image"), final),
            "video": video or bool(embed_of(final) or embed_of(url)), "embed": embed_of(final) or embed_of(url)}


def places_in(said, cities, call=None):
    """The places the model finds in what the link says ([] when none)."""
    lines = [f"The trip goes to: {', '.join(cities) if cities else 'not decided'}.",
             f"Link from: {said['source']}" + (f" (by {said['author']})" if said["author"] else ""),
             f"Title or caption: {said['title']}", f"Description: {said['text'] or '(none)'}"]
    answer = (call or ai_content.anthropic_call)([{"role": "user", "content": "\n".join(lines)}], timeout=30, system=SYSTEM,
                                                 max_tokens=800, model_name=ai_content.chat_model())
    data = ai_content.extract_json(answer)
    out, seen = [], set()
    for p in data.get("places") or []:
        if not isinstance(p, dict):
            continue
        name = _plain(p.get("name"), 80)
        if not name or name.lower() in seen:
            continue
        seen.add(name.lower())
        kind = _plain(p.get("kind"), 20).lower()
        out.append({"name": name, "area": _plain(p.get("area"), 60), "note": _plain(p.get("note"), 140), "kind": kind if kind in KINDS else "other"})
    return out[:10]


def _guess(said):
    """Without the model: the page's title, less the site's name, as the one place."""
    title = re.split(r"\s+[|\-–·]\s+", said["title"])[0].strip() if said["title"] else ""
    return [{"name": title[:80], "area": "", "note": said["text"][:140]}] if title else []


SAID = ("source", "title", "text", "author", "url", "image", "video", "embed")


def preview(url, reader=None):
    """What a saved link looks like, for its card: {source, title, author, image, video, embed, url}. No model, no places."""
    said = (reader or read)(url)
    return {k: said.get(k, "" if k != "video" else False) for k in ("source", "title", "author", "image", "video", "embed", "url")}


def reply(url, cities, use_ai=True, call=None, reader=None):
    said = (reader or read)(url)
    said = {"image": "", "video": False, "embed": "", **said}
    if said["maps_name"]:
        return {**{k: said[k] for k in SAID},
                "places": [{"name": said["maps_name"], "area": "", "note": ""}], "by_ai": False}
    if use_ai:
        try:
            places = places_in(said, cities, call)
            return {**{k: said[k] for k in SAID}, "places": places, "by_ai": True}
        except (ai_content.AiError, ai_content.NotConfigured, ValueError, TypeError, AttributeError):
            pass
    return {**{k: said[k] for k in SAID}, "places": _guess(said), "by_ai": False}


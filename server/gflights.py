"""Links into Google Flights.

A Google Flights results page is described completely by the `tfs` address parameter: a protobuf message in
base64url. The shape used here is the one the open-source flight-search libraries use (fast-flights and others):
  field 3  one per leg: date (2), max stops (5), airline codes (6, repeated), from (13) and to (14) as {type 1, airport}
  field 8  one per passenger (1 = adult)      field 9  cabin (1 = economy)      field 19  trip (1 return, 2 one way)
The encoder is checked against a real one-way address in the tests. Filtering by airline and stops does not pick one
flight, but it narrows the page to that airline's flights, so the one that was clicked is easy to find.
"""
import base64
import re
from datetime import date

PAGE = "https://www.google.com/travel/flights/search"


def _varint(n):
    out = bytearray()
    while True:
        low = n & 0x7F
        n >>= 7
        out.append(low | (0x80 if n else 0))
        if not n:
            return bytes(out)


def _int(field, value):
    return _varint(field << 3) + _varint(value)


def _bytes(field, data):
    return _varint(field << 3 | 2) + _varint(len(data)) + data


def _end(airport):
    return _int(1, 1) + _bytes(2, airport.encode())


def leg(day, origin, destination, airlines=(), max_stops=None):
    """One direction of the search, as the bytes of a field-3 entry."""
    body = _bytes(2, day.isoformat().encode())
    if max_stops is not None:
        body += _int(5, max_stops)
    for code in airlines:
        body += _bytes(6, code.encode())
    body += _bytes(13, _end(origin)) + _bytes(14, _end(destination))
    return _bytes(3, body)


def tfs(legs, adults=1, one_way=True):
    data = _int(2, 0) + b"".join(legs) + _int(8, 1) * max(1, adults) + _int(9, 1) + _int(19, 2 if one_way else 1)
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def page(legs, adults=1, one_way=True, currency="EUR"):
    return f"{PAGE}?tfs={tfs(legs, adults, one_way)}&tfu=EgYIABAAGAA&curr={currency}&hl=en"


def airline_code(flight_number):
    """'FZ 153' -> 'FZ' (two letters or digits, then the number), or None."""
    found = re.match(r"^([A-Z0-9]{2})\s?\d{1,4}\b", str(flight_number or "").strip())
    return found.group(1) if found else None


def option_url(option, depart, ret=None, adults=1):
    """The Google Flights page for one live option: its airports, dates, passengers, airlines and number of stops.
    None when the option does not carry plain airport codes."""
    segments = option.get("segments") or []
    if not segments:
        return None
    start, end = segments[0].get("from"), segments[-1].get("to")
    if not all(isinstance(c, str) and re.fullmatch(r"[A-Z]{3}", c) for c in (start, end)):
        return None
    airlines = []
    for seg in segments:
        code = airline_code(seg.get("number"))
        if code and code not in airlines:
            airlines.append(code)
    legs = [leg(depart, start, end, airlines, option.get("stops"))]
    if ret:
        legs.append(leg(ret, end, start))
    return page(legs, adults, one_way=not ret)

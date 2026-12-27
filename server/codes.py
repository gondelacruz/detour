"""Aviasales city/airport codes for the places we have, and link-outs to the live search."""
import os

# Aviasales city/airport code for every place we have. Countries use their main hub.
PLACE_CODES = {
    "Dubai": "DXB", "Abu Dhabi": "AUH", "Istanbul": "IST", "Tbilisi": "TBS", "Yerevan": "EVN", "Baku": "BAK",
    "Cairo": "CAI", "Amman": "AMM", "Athens": "ATH", "Rome": "ROM", "Barcelona": "BCN", "Madrid": "MAD",
    "Lisbon": "LIS", "Porto": "OPO", "Paris": "PAR", "London": "LON", "Berlin": "BER", "Vienna": "VIE",
    "Prague": "PRG", "Budapest": "BUD", "Kraków": "KRK", "Tirana": "TIA", "Sarajevo": "SJJ", "Belgrade": "BEG",
    "Amsterdam": "AMS", "Copenhagen": "CPH", "Bangkok": "BKK", "Tokyo": "TYO", "Kuala Lumpur": "KUL",
    "Almaty": "ALA", "Marrakech": "RAK", "Nairobi": "NBO",
    # Countries as origins: the biggest airport.
    "Spain": "MAD", "United Kingdom": "LON", "Egypt": "CAI", "Turkey": "IST", "Italy": "ROM", "Germany": "BER",
    "France": "PAR", "Jordan": "AMM", "India": "DEL", "Japan": "TYO", "Saudi Arabia": "RUH",
    "United Arab Emirates": "DXB",
}

# Google Flights wants airports, not city codes: these Aviasales codes are cities (or have a second airport).
METRO_AIRPORTS = {"LON": "LHR,LGW,STN,LTN,LCY", "PAR": "CDG,ORY", "ROM": "FCO,CIA", "TYO": "HND,NRT",
                  "BAK": "GYD", "IST": "IST,SAW", "BKK": "BKK,DMK"}


def place_code(place):
    """The code a flight search uses for a place row: the curated Aviasales code, else the airport's own code."""
    code = PLACE_CODES.get(place["name"])
    if code:
        return code
    try:
        return place["iata"]
    except (KeyError, IndexError):
        return None


def airport_ids(code):
    """The airport codes to give a flight search for an Aviasales place code (several, comma separated, for a metro code)."""
    return METRO_AIRPORTS.get(code, code)


def search_link(origin_code, dest_code, departs_on=None, returns_on=None, adults=1):
    """A link to the live Aviasales search (a round trip when there is a way back), or None without a date (the link needs one).
    Set AVIASALES_MARKER to your Travelpayouts partner id to earn commission on bookings."""
    if not departs_on or len(departs_on) < 10:
        return None
    ddmm = departs_on[8:10] + departs_on[5:7]
    back = returns_on[8:10] + returns_on[5:7] if returns_on and len(returns_on) >= 10 else ""
    link = f"https://www.aviasales.com/search/{origin_code}{ddmm}{dest_code}{back}{max(1, min(9, int(adults or 1)))}"
    marker = os.environ.get("AVIASALES_MARKER")
    return f"{link}?marker={marker}" if marker else link

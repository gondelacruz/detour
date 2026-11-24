"""Prints the server's trip cost as JSON, for tools/check_flight_page.js.
    python -m tools.cost_sample          Dubai to Baku, 7 nights, from a live flight price, no passports
    python -m tools.cost_sample trip     Berlin, 3 nights, a Spanish and an Egyptian traveller, cached flights
"""
import json
import sys

from server import costs

if len(sys.argv) > 1 and sys.argv[1] == "trip":
    flight = {"eur": 400, "basis": "cached", "source": "Cheapest tickets seen in recent searches",
              "checked_at": "2026-11-20T10:00:00+00:00", "detail": "Average of everyone's flights"}
    people = [{"name": "Gon", "statuses": {"DE": "F"}}, {"name": "Omar", "statuses": {"DE": "R"}}]
    print(json.dumps(costs.breakdown([{"country": "DE", "name": "Berlin", "nights": 3}], flight, people)))
else:
    flight = {"eur": 342, "basis": "live", "source": "Google Flights, the cheapest flight listed",
              "checked_at": "2026-11-24T14:20:00+00:00", "detail": "Cheapest listed, both ways"}
    print(json.dumps(costs.breakdown([{"country": "AZ", "name": "Baku", "nights": 7}], flight)))

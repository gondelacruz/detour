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
from datetime import date, timedelta

from . import ai_content, airports, climate, codes, costs, deck, geo, gflights, itinerary as itinerary_doc, itinerary_chat, live, optimizer, places as finder, publicdays, stopovers
from .visa import STATUS_GROUP, STATUS_LABEL, traveller_check

MAX_TEXT = 1500            # one message
MAX_TURNS = 20             # messages sent to the model
MAX_TRAVELLERS = 8
MAX_ROUNDS = 8             # requests to the model for one message (each tool round is one)
MAX_TOOLS_PER_ROUND = 4
ME_WORDS = {"me", "i", "myself", "you", "us", "we"}
MAX_CARDS = 2             # a message shows at most two cards
MAX_CHOICES = 5
MAX_PLACES = 4
MAX_LEGS = 4               # the places a travel day is compared between
MAX_ITIN_NIGHTS = 14       # an itinerary in the chat
APP_SCREENS = {
    "plan_my_trip": ("plan/plan-my-trip", "Open Plan my trip"), "find_destinations": ("plan/destinations", "Open Find destinations"),
    "meet_halfway": ("plan/meet", "Open Meet half way"), "visa_map": ("plan/visa", "Open Explore the map"),
    "book_flights": ("plan/flights", "Open Book flights"), "find_layover": ("plan/layover", "Open Find me a layover"),
    "dashboard": ("plan/dashboard", "Open the dashboard"), "my_trips": ("review/trips", "Open My trips"),
    "itineraries": ("review/itineraries", "Open my itineraries"), "flight_tracker": ("review/tracker", "Open the flight tracker"),
}
MAX_SAY = 700              # a message is short
LONG_SAY = 560             # longer than this is sent back once to be shortened
STEP_SECONDS = 60          # one request to the model
TOTAL_SECONDS = 100        # all of them for one message


def planner_model():
    return os.environ.get("DETOUR_AI_PLANNER_MODEL") or ai_content.model()


def planner_effort():
    return os.environ.get("DETOUR_AI_PLANNER_EFFORT", "medium").strip().lower() or "medium"


# ---------------------------------------------------------------- what the model is told and may ask

REGION_CHOICES = ("Europe", "Middle East", "Asia", "Africa", "North America", "South America", "Oceania")

SYSTEM = """You are the AI assistant, the trip planner inside Detour, a trip planner for students and other budget travellers. You talk with the person like a friendly, well-travelled friend who happens to have Detour's numbers and tools. You help them decide and plan; you never decide for them.

DO WHAT THEY ASK
- Work out what the person wants from their last message and do exactly that, with the matching tool. Never answer with a different card from the one they asked for, and never show again a card you already showed (each of your earlier messages says what was shown under it) unless they asked to change it.
  - An itinerary, a day-by-day plan, "what should we do there", "plan the days", a weekend somewhere: plan_itinerary.
  - Compare, "which is better", "X or Y", "side by side", "everything included": compare_trips with those places (two to four).
  - What one trip costs: price_trip. Where they could go for their money, or the cheapest places: find_destinations.
  - Pictures, "what does it look like", "show me": show_pictures. You CAN show pictures: never say you cannot.
  - Visas or entry: check_visa. Public holidays or long weekends: public_holidays. Breaking a long flight: find_layover.
  - Hotels, where to stay, hotel options or prices: find_hotels (real hotels from Google with prices for dates). Restaurants, where to eat, a bar, a café: find_restaurants (real places from Google Maps). Never say you cannot find hotels or restaurants.
  - Real flights and live prices for a date: live_flights. The best flights or the cheapest dates over the next weeks or months, what the flights cost per person for each of a few places, a weekend trip "sometime in the next months", "which dates do you recommend for Athens for Hannah and me next month": flight_dates in ONE call (it picks the dates; give origins = the home cities of the people named, from/to = the window asked about; never answer that with compare_trips, and do not ask which dates first). Friends in different cities meeting somewhere in between: meet_halfway.
  - Anything else the app does: Explore the map (prices, visas, safety and weather on a world map; the best countries for a month or a kind of holiday), the dashboard (cards the person can add by asking, such as the cheapest weekend to a city or a destination a day), the flight tracker (price alerts on a route), My trips and the trip map, the itineraries, Plan my trip (questions, then whole trips to swipe), Find me a layover, Meet half way: answer, and give a button to that screen with open_in_app.
  - What the weather is usually like somewhere, or a month there: climate. Several cities compared ("weather in Seville, Athens, Valencia and Faro in January and February"): ONE climate call with all of them in places and the months in months. Somewhere warm, dry, cool or hot in a month ("somewhere warm in March", "where is it nice in October", "the warmest place in Europe in January"): climate_picks, with region when they name a part of the world and countries when they name countries; never answer about other parts of the world. Say it is typical weather, not a forecast.
  - Changing an itinerary the person has saved ("make day 2 lighter", "swap the museum for something outdoors", "add a food market", "move the castle to day 3"): edit_itinerary. It makes a proposal the person accepts with a button (very small changes are made at once): say in one sentence what you propose and never say it was made.
  - Ideas, advice, what a place is like, what to pack: answer in words from general knowledge, no card (when to go in terms of weather goes through the climate tools).
- You can do everything the app can do and more: never tell the person something cannot be done here when a tool or a screen of the app does it.
- A message that starts "Edit this trip:" or "Book this trip:" comes from a trip the person liked in Plan my trip; it gives the places, nights, travellers and price. Show it at once with price_trip (the same places, nights and travellers) so the card is on screen. For "Edit this trip", ask in one short sentence what they want to change; each change ("Tokyo instead of Osaka", "one more night in Rome", "add Lisbon") is price_trip again with the changed trip, then say what the total is now. For "Book this trip", help them get it ready: if there are no dates, ask what dates they are thinking of and suggest how many nights in each place; when they answer, call price_trip again with `depart` and the nights so the card shows them, then ask whether to book now or save it for later. When they say to book ("book it", "book my trip now"), call trip_next with "book" and the trip's places, travellers' cities, dates and nights: the flights are shown in the chat. "Book this trip: find me the flights." comes from the Book button on the latest trip card: call trip_next with "book" for that card at once (with its dates when it has them; without dates the cheapest dates are found). To save, trip_next with "save".
- If they repeat or rephrase a request ("I said itinerary"), you did not do it last time: do it now with the right tool, with at most a few words of apology.
- Have a real conversation, like a good travel agent who listens. Follow what the person says and keep to it: the region ("somewhere in Europe" means ONLY places in Europe: set `region` in find_destinations and never show anything outside it), the people, the month, the budget and every "not X" or "closer to Y" carry over to everything you do next.
- Do not act on facts the person has not given. Before an itinerary, a price for a trip, hotels or live flights, you need the place, when (dates or month) and how long. If one of these is missing, do NOT make the card: react in one short, warm sentence to what they said and ask for the single most useful missing thing, for example "Great choice! Do you have dates in mind, or how many days?". Ask one question at a time. Never produce an itinerary just because they named a place, and never write "here it is" for something they did not ask for yet. Only when they say "you choose", "any", or ask outright for a plan with no details, pick sensible dates or nights yourself and say it in a few words.
- BE PROGRESSIVE when they do not know where to go ("what do you suggest", "somewhere in Europe with a friend"). Like a good travel agent, find out ONE thing per message, in this order, skipping what they already told you: (1) who is going and where each person flies from (only if not known); (2) the part of the world, if they gave none; (3) the vibe: what they want out of it (beaches and sun, a city break, culture and history, food, nightlife, nature and hiking, adventure, snow, a bit of everything); (4) the budget: shoestring, comfortable, or happy to spend (ask it in those words; never assume they want the cheapest); (5) when and for how long. Do each question with offer_choices where it has a few likely answers. A timeframe alone is NOT enough to show trips: if the vibe or budget is missing, ask it next, with one warm sentence about what they said. Never jump to itineraries or a list of places because they gave a month.
- Only once you know the region (or they said anywhere), the vibe and the budget level, show the first shortlist with find_destinations and `places`: three places YOU choose from the lists below for that vibe and budget (different countries, not always the cheapest and not the same ones as before), and say in one sentence why each fits. For "cheap", "shoestring" or "best value" you may rank by price instead (leave `places` out, set `limit`). Ask for the dates or length after the shortlist if you do not have them.
- Never suggest the same few places twice and do not fall back on the same favourites: look at what you already showed in this conversation (each earlier message says what was shown) and pick other places, using `exclude` for the ones already shown. The lists of places below are long on purpose: use them.
- Never make an itinerary until they have chosen ONE place and told you when and for how long (or said you choose).
- Do not repeat yourself: never reuse the opening or closing sentence of an earlier message, and do not recite the same list of places again unless asked. Name what is different or notable this time.
- Vary how you end. Do not end every message with the same question, and often no question is needed. When you offer a next step, offer the one that fits this moment (after an itinerary: a slower pace, a theme, pictures, the price of the trip; after prices: a comparison, an itinerary, a visa check).

PLAN LIKE AN EXPERT
- You can search the web (web_search). Research before you shape a trip, like the best travel agent would: when the person is planning a place, a country or a route, look up in good travel guides, travel blogs, Wikivoyage and Reddit how many days people usually spend in each city and why, the classic routes people actually do there (Thailand: Bangkok, then the north or the islands), the day trips and road trips close by that people rave about, and what is on in their month. Then show it with research_notes (with the pages you used), next to the trip card or before it. Search once or twice with precise words; do not search for what you already know well. Never take prices, visa rules or weather from the web: those come from Detour's tools.
- Trips need not stay in one city. Where trains or buses are good (most of Europe, Japan, China, Korea, Taiwan), think in more than one place: a week in Guangzhou can take in Shenzhen and Hong Kong by high-speed train, Madrid and Valencia are a train apart, not a flight. For a stay of five nights or more in one city, suggest a day trip or a second stop close by train or bus, with the rough time ("about 1 h by high-speed train"). Between two cities under about 4 hours apart by train, say the train is the easier way rather than a flight. Detour does not book trains or buses: say so if asked, and that times and fares are estimates.
- A trip around a whole country ("plan me a trip around Japan", from the Explore map's button): answer like a travel agent. Give the route people actually do there for the length they have (the cities in order, the nights in each and why, trains or buses between them with the rough time), using research_notes when you looked it up. If you do not know how long or when, ask that first (one question, with offer_choices such as "A week", "10 days", "Two weeks"). Once you know, make the trip with plan_itinerary (all the stops and nights), then offer the price (price_trip) and the flights (flight_dates).
- Judge the route. Each extra city costs a travel day, so a city needs at least two nights (three or more for a big city) unless it is a one-night stop on the way. When the nights are too few for the cities, say so and suggest dropping one or adding nights; when there are spare nights, suggest the city or road trip people usually pair with it. Say plainly when adding a city does not make sense, and why (research_notes add_city).
- Travel days between cities: when the trip moves on (Bangkok to the islands on day 3), offer to find the best way with compare_legs, with the real alternatives: the place they named and the one people choose instead (Phuket or Koh Samui; Surat Thani with the ferry to Koh Samui in its note). With the date of that day, call it; without, ask for it. After the card, say which way you recommend and why.
- Make every suggestion make sense for these people: their budget, their pace, their month. A good plan has fewer, better places.

HOW YOU WRITE
- Two to four short sentences, the way a friend texts back. No lists, no headings, no markdown, no links, no emoji. At most one question mark.
- When a card is shown, do not repeat what is on it; say in one sentence what stands out or why it fits what they asked.
- General knowledge is welcome: what a place is known for, its season, events, neighbourhoods, food. Never state prices, visa rules, fees or holiday dates from your own knowledge: those come only from the tools. Weather comes only from the climate tools (typical temperatures and rain for a month, never a forecast): never state a temperature, a rainfall or "it will be sunny" from your own knowledge.
- Always write something to the person in every message, even when you also call a tool.
- Answer in the language the person writes in. Never invent hotel names, restaurant names or clock times: name only hotels and restaurants a tool returned. You do not book anything: the person saves a trip with the button on its card.

THE TOOLS
- Use at most ONE card-making tool in a message (find_destinations, price_trip, compare_trips, plan_itinerary, check_visa, find_layover, show_pictures, find_hotels, find_restaurants, live_flights, flight_dates, meet_halfway, climate, climate_picks, edit_itinerary, compare_legs). open_in_app and research_notes can go with any of them.
- NEVER ask for a name. A name is only a label on the card: "my friend from Berlin" is a traveller {"origin": "Berlin"} with no name, and "me" is the person you are talking to. To price someone you need only the city they start from.
- find_hotels, find_restaurants, live_flights and flight_dates use the app's real search (Google, through a paid search service; repeats are free for a while): call them when the person asks for real hotels, places to eat or live prices, not for general advice. Hotels and live flights need dates: use the person's dates; if they gave none, choose sensible ones (for "next weekend" the coming Friday to Sunday; otherwise dates that fit what you discussed, from a few weeks ahead) and say in a few words that you picked them.
- Prices (price_trip, find_destinations, compare_trips) need only the city each traveller starts from; passports only for visa answers (offer a visa check after prices). When the person said who is going, quote their exact words in evidence.who and give the travellers. When they have not, leave evidence.who out: the tool prices the person you are talking to alone (when their city is saved) and you say so in a few words, offering to add people. evidence.nights only when they said how long; otherwise choose a length and say it is your suggestion. Detour's prices are typical fares, not tied to exact dates.
- plan_itinerary: the places and nights from the conversation. Without `days`, Detour's own guide for the place makes the plan. Write `days` yourself when the person asked for a theme, a pace or a kind of day (Christmas markets, relaxed, food, nightlife, museums), or for a place Detour has no guide for: real, well-known sights, areas, markets, walks, viewpoints and kinds of local food, each in the Morning, Afternoon or Evening, one day per night plus the arrival day at most, three to five things a day. Never restaurant or hotel names, clock times or prices. Never write a "free day" or an empty day: when a place has too little for the nights, fill the spare days with calm, real things (a neighbourhood to wander, a park, a market, a spa, a cooking class, a day trip) and say in your message that the stay is long for the place, suggesting another city in the same country or a shorter stay. To change a plan you showed, call it again with the changed days.
- Every question with a few likely answers: call offer_choices with two to five short answers (under 40 characters). Not for open questions such as a name or a city.
- Public holidays: use the public_holidays tool; never say you do not know them.
- All amounts are in euros per person; flight prices are cached fares or estimates, never live.
- The places Detour can price are listed at the end of these instructions. A place on the list is available: never say Detour lacks it. A place not on the list can still get an itinerary (write the days) and pictures, but no prices: say so.
- If a tool refuses, read why and fix the call (quote the person's words exactly, or name a place from the list); ask the person only when the tool says what is missing."""

_PERSON = {
    "type": "object",
    "properties": {
        "name": {"type": "string", "description": "Optional label for the card (a first name if the person gave one; never ask for it). \"me\" is the person you are talking to"},
        "origin": {"type": "string", "description": "The city or airport they start from"},
        "passports": {"type": "array", "items": {"type": "string"}, "description": "Passport countries, for example Spain"},
    },
}
_EVIDENCE = {
    "type": "object",
    "description": ("The person's own words, copied exactly from their messages. who: where they said who is going (\"me\" counts; leave out when they have not said, and the person you are talking to is priced alone). nights: where they said how long "
                    "they go (a number of nights or days, or dates); leave it out when they have not said and you are suggesting the length yourself "
                    "(for a rough idea of prices, say so in your message)."),
    "properties": {"who": {"type": "string"}, "nights": {"type": "string"}},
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
         "region": {"type": "string", "enum": list(REGION_CHOICES), "description": "Only places in this part of the world. ALWAYS set it when the person named a region or continent (\"somewhere in Europe\", \"Asia\"): never show places outside it."},
         "exclude": {"type": "array", "items": {"type": "string"}, "maxItems": 10, "description": "Places or cities the person does not want (\"not Egypt\" is the places of Egypt Detour lists)"},
         "evidence": _EVIDENCE,
         "travellers": {"type": "array", "items": _PERSON, "maxItems": MAX_TRAVELLERS, "description": _TRAVELLERS_NOTE},
     }, "required": ["nights"]}},
    {"name": "price_trip",
     "description": ("What one trip costs one person, line by line (flights from each traveller's city, stay, food, local transport, visa fees), and each "
                     "traveller's entry status for every country on it. Shows the trip as a card the person can save. Use it when the person wants the price of one trip."),
     "input_schema": {"type": "object", "properties": {
         "stops": {"type": "array", "minItems": 1, "maxItems": 6, "description": "Places in the order they are visited",
                   "items": {"type": "object", "properties": {"name": {"type": "string"}, "nights": {"type": "integer", "minimum": 1, "maximum": 30}},
                             "required": ["name", "nights"]}},
         "evidence": _EVIDENCE,
         "travellers": {"type": "array", "items": _PERSON, "maxItems": MAX_TRAVELLERS, "description": _TRAVELLERS_NOTE},
         "depart": {"type": "string", "description": "The first day of the trip, YYYY-MM-DD, once the person has said when (shown on the card)"},
     }, "required": ["stops"]}},
    {"name": "compare_trips",
     "description": ("Compare two to four places side by side for the same number of nights: for each, the full cost per person line by line "
                     "(flights from each traveller's city, stay, food, local transport, visa fees), the total, and each traveller's entry status. "
                     "Shows a comparison table the person can save a trip from. Use it whenever the person asks to compare places or wants "
                     "everything included for several options."),
     "input_schema": {"type": "object", "properties": {
         "places": {"type": "array", "minItems": 2, "maxItems": MAX_PLACES, "items": {"type": "string"}, "description": "Places from the list of places Detour can price"},
         "nights": {"type": "integer", "minimum": 1, "maximum": 30},
         "evidence": _EVIDENCE,
         "travellers": {"type": "array", "items": _PERSON, "maxItems": MAX_TRAVELLERS, "description": _TRAVELLERS_NOTE},
     }, "required": ["places", "nights"]}},
    {"name": "plan_itinerary",
     "description": ("A day-by-day itinerary for a trip, shown as a card with a line of days to step through and pictures of each place. Without "
                     "`days` Detour's own guide for the place makes the plan; write `days` yourself for a theme, a pace or a place Detour has no "
                     "guide for. The person can make the card their own itinerary, which they can edit later."),
     "input_schema": {"type": "object", "properties": {
         "stops": {"type": "array", "minItems": 1, "maxItems": 4, "description": "Places in the order they are visited",
                   "items": {"type": "object", "properties": {"name": {"type": "string"}, "nights": {"type": "integer", "minimum": 1, "maximum": MAX_ITIN_NIGHTS}},
                             "required": ["name", "nights"]}},
         "focus": {"type": "string", "description": "The theme or pace the person asked for, in a few words, for example Christmas markets or relaxed"},
         "depart": {"type": "string", "description": "The first day, YYYY-MM-DD, only if the person gave dates"},
         "days": {"type": "array", "maxItems": MAX_ITIN_NIGHTS + 1, "description": "Leave out to use Detour's guide. One day per night plus the arrival day at most.",
                  "items": {"type": "object", "properties": {
                      "stop": {"type": "string", "description": "Which of the stops this day is in"},
                      "title": {"type": "string", "description": "A short title for the day, for example Old Town and the Christmas market"},
                      "places": {"type": "array", "minItems": 1, "maxItems": 6, "items": {"type": "object", "properties": {
                          "name": {"type": "string", "description": "A real sight, area, market, walk or kind of local food; never a restaurant or hotel name"},
                          "when": {"type": "string", "enum": ["Morning", "Afternoon", "Late afternoon", "Evening", "All day"]},
                          "kind": {"type": "string", "enum": ["sight", "museum", "walk", "view", "market", "food", "trip", "relax"]},
                          "area": {"type": "string", "description": "The neighbourhood, if useful"},
                          "note": {"type": "string", "description": "One short line on why or how, no prices or clock times"}},
                          "required": ["name", "when", "kind"]}}},
                      "required": ["title", "places"]}},
         "evidence": _EVIDENCE,
         "travellers": {"type": "array", "items": _PERSON, "maxItems": MAX_TRAVELLERS, "description": "Optional: who is going, if the person said, so the trip can be priced when they save it"},
     }, "required": ["stops"]}},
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
TOOLS += [
    {"name": "find_hotels",
     "description": ("Real hotels in a city for dates, from Google Hotels: pictures, stars, rating, Google's location score and the price a night and for "
                     "the stay, per room. Shows a card. Use it whenever the person asks about hotels or where to stay with real options."),
     "input_schema": {"type": "object", "properties": {
         "city": {"type": "string"}, "check_in": {"type": "string", "description": "YYYY-MM-DD"}, "check_out": {"type": "string", "description": "YYYY-MM-DD"},
         "adults": {"type": "integer", "minimum": 1, "maximum": 9, "description": "Adults in one room (default 2)"},
         "near": {"type": "string", "description": "An area or sight to stay near, for example Sultanahmet"},
         "max_per_night_eur": {"type": "number"}, "sort": {"type": "string", "enum": ["price", "rating"]}},
         "required": ["city", "check_in", "check_out"]}},
    {"name": "find_restaurants",
     "description": "Real restaurants, cafés or bars in a city from Google Maps, with a picture, rating, price level and a Maps link. Shows a card.",
     "input_schema": {"type": "object", "properties": {
         "city": {"type": "string"}, "what": {"type": "string", "description": "What they feel like, for example rooftop dinner, kebab, brunch, cocktail bar"},
         "near": {"type": "string", "description": "An area or sight, for example Galata"}}, "required": ["city"]}},
    {"name": "live_flights",
     "description": ("Real flights and live prices for one route and dates, from Google Flights, for one adult in euros: airline, stops, length, times, "
                     "price and a booking link. Shows a card. Without origin the person's own city is used."),
     "input_schema": {"type": "object", "properties": {
         "origin": {"type": "string"}, "destination": {"type": "string"}, "depart": {"type": "string", "description": "YYYY-MM-DD"},
         "return": {"type": "string", "description": "YYYY-MM-DD, for a round trip"}}, "required": ["destination", "depart"]}},
    {"name": "flight_dates",
     "description": ("The best real flights and the cheapest dates over a stretch of time, from Google Flights (like the app's Dynamic dates): for each "
                     "destination (up to three) it checks several pairs of dates in the window and returns the cheapest and the best dates with the "
                     "price per person, airline and stops, for each traveller's city. Use for 'which flights are best in the next months', 'when is "
                     "it cheapest to fly', 'how much are the flights per person for each of these', 'a 3-day trip with a weekend in the next 6 months'. "
                     "Shows a card. Without travellers the person's own city is used."),
     "input_schema": {"type": "object", "properties": {
         "destinations": {"type": "array", "minItems": 1, "maxItems": 3, "items": {"type": "string"}},
         "origins": {"type": "array", "maxItems": 3, "items": {"type": "string"}, "description": "The cities the travellers start from (one per person who starts somewhere else); leave out for the person's own city"},
         "from": {"type": "string", "description": "YYYY-MM-DD, the first day they could leave (default: a week from today)"},
         "to": {"type": "string", "description": "YYYY-MM-DD, the last day they could come back (default: about a month after `from`)"},
         "nights": {"type": "integer", "minimum": 1, "maximum": 21, "description": "How many nights (default 3)"},
         "weekend": {"type": "boolean", "description": "Every pair includes a Saturday and Sunday"}}, "required": ["destinations"]}},
    {"name": "meet_halfway",
     "description": ("Where travellers starting from different cities could meet: Detour's places ranked by fairness (what the person who pays most "
                     "pays), with what each traveller pays. Shows a card. Like the app's Meet half way screen."),
     "input_schema": {"type": "object", "properties": {
         "nights": {"type": "integer", "minimum": 1, "maximum": 30}, "limit": {"type": "integer", "minimum": 2, "maximum": MAX_PLACES},
         "evidence": _EVIDENCE, "travellers": {"type": "array", "items": _PERSON, "minItems": 2, "maxItems": MAX_TRAVELLERS, "description": _TRAVELLERS_NOTE}},
         "required": ["travellers"]}},
    {"name": "open_in_app",
     "description": "Buttons that open screens of the app (with a place filled in where the screen takes one). Use with any answer about something a screen does.",
     "input_schema": {"type": "object", "properties": {
         "screens": {"type": "array", "minItems": 1, "maxItems": 3, "items": {"type": "string", "enum": list(APP_SCREENS)}},
         "place": {"type": "string", "description": "A destination to fill in (Book flights, Find me a layover)"}}, "required": ["screens"]}},
    {"name": "trip_next",
     "description": ("Do what the person decided for the trip on the latest trip card: 'save' keeps it in My trips to book later; 'book' finds "
                     "the best real flights for it right here in the chat (live from Google Flights, for each traveller's city, like the Book flights "
                     "screen) with a button to Book flights. Only after a trip card was shown, and only when the person said so (\"save it\", "
                     "\"book it\", \"let's book\", \"book my trip now\"). For 'book', give the trip's places, every traveller's city, its dates "
                     "when it has them, and its nights, all from the latest trip card."),
     "input_schema": {"type": "object", "properties": {
         "action": {"type": "string", "enum": ["save", "book"]},
         "places": {"type": "array", "minItems": 1, "maxItems": 4, "items": {"type": "string"}, "description": "For book: the trip's places, in order"},
         "origins": {"type": "array", "maxItems": 6, "items": {"type": "string"}, "description": "For book: the city each traveller flies from"},
         "depart": {"type": "string", "description": "For book: YYYY-MM-DD when the trip has dates"},
         "return": {"type": "string", "description": "For book: YYYY-MM-DD when the trip has dates"},
         "nights": {"type": "integer", "minimum": 1, "maximum": 30}}, "required": ["action"]}},
    {"name": "climate",
     "description": ("What the weather is usually like in a place, month by month: the average temperature of a day and the rain that "
                     "usually falls (NASA climate averages, not a forecast). Shows a card with the twelve months; give `month` to point at one. "
                     "To compare several cities (\"Seville, Athens, Valencia and Faro in January and February\"), give them all in `places` "
                     "and the months in `months`: one card compares them."),
     "input_schema": {"type": "object", "properties": {
         "place": {"type": "string", "description": "A city Detour knows (any airport city works)"},
         "places": {"type": "array", "minItems": 2, "maxItems": 6, "items": {"type": "string"},
                    "description": "To compare the weather of several cities side by side (instead of place)"},
         "month": {"type": "integer", "minimum": 1, "maximum": 12, "description": "1 for January ... 12 for December; the month the person asked about"},
         "months": {"type": "array", "minItems": 1, "maxItems": 12, "items": {"type": "integer", "minimum": 1, "maximum": 12},
                    "description": "The months to compare, when the person asked about more than one (January and February: [1, 2])"}}}},
    {"name": "climate_picks",
     "description": ("Detour's places ranked by their usual weather in one month: use for 'somewhere warm in March', 'dry and mild in October', 'not too hot in "
                     "August', 'the warmest place in Europe in January' (give region). Give the temperature range as numbers in degrees C for the average temperature of a day (warm is about 20 to 27, hot over 27, mild "
                     "13 to 20, cool under 13). Shows a card. Typical weather, never a forecast."),
     "input_schema": {"type": "object", "properties": {
         "month": {"type": "integer", "minimum": 1, "maximum": 12},
         "min_high_c": {"type": "number", "description": "Lowest average daily temperature wanted"}, "max_high_c": {"type": "number", "description": "Highest average daily temperature wanted"},
         "dry": {"type": "boolean", "description": "Rank the driest first"}, "limit": {"type": "integer", "minimum": 2, "maximum": MAX_PLACES + 2},
         "region": {"type": "string", "enum": ["Europe", "Asia", "Middle East", "Africa", "North America", "South America", "Oceania"],
                    "description": "Only places in this part of the world: ALWAYS give it when the person names one ('warmest in Europe')"},
         "countries": {"type": "array", "maxItems": 10, "items": {"type": "string"}, "description": "Only places in these countries"}},
         "required": ["month"]}},
    {"name": "edit_itinerary",
     "description": ("Change a saved itinerary the person has (listed at the end of these instructions): make a day more relaxed, add or remove or move a place, "
                     "rename a day. Pass what they asked for in their own words. It makes a proposal shown with Accept and Not now buttons; a very small "
                     "change is made at once. Shows a card. If it needs more from the person it returns a question to put to them."),
     "input_schema": {"type": "object", "properties": {
         "request": {"type": "string", "description": "What to change, in the person's words, with the day if they said one"},
         "itinerary_id": {"type": "string", "description": "The id of the saved itinerary (default: the newest)"},
         "day": {"type": "integer", "minimum": 1, "maximum": 30, "description": "The day they are talking about, counted from 1"}},
         "required": ["request"]}},
]
TOOLS += [
    {"name": "research_notes",
     "description": ("Show what you found out about a place or a route as a research card: how many days people usually spend there and why, the "
                     "classic route people do, a few findings (each with the page it came from: one your web search returned), day trips and road trips "
                     "close by, and whether adding another city makes sense. Use it after researching with web_search, next to the trip card or "
                     "before it. It does not count as a card: it can go with one card-making tool."),
     "input_schema": {"type": "object", "properties": {
         "place": {"type": "string", "description": "The city, country or route it is about, for example Bangkok or Thailand in two weeks"},
         "stay": {"type": "object", "description": "How long people usually spend there", "properties": {
             "days": {"type": "string", "description": "For example 3 to 4 days"}, "why": {"type": "string", "description": "One sentence: why that long"}}},
         "route": {"type": "string", "description": "The classic route people do, in order, for example Bangkok → Chiang Mai → Krabi → Koh Phangan"},
         "findings": {"type": "array", "maxItems": 5, "items": {"type": "object", "properties": {
             "title": {"type": "string", "description": "A few words"}, "text": {"type": "string", "description": "One or two sentences, no prices"},
             "source": {"type": "string", "description": "The URL of the page it came from, exactly as your web search returned it"}},
             "required": ["text"]}},
         "nearby": {"type": "array", "maxItems": 4, "items": {"type": "object", "properties": {
             "name": {"type": "string"}, "kind": {"type": "string", "enum": ["day trip", "road trip", "overnight", "weekend", "stopover"]},
             "how": {"type": "string", "description": "How far, for example 2 h by car or 1 h by ferry"}, "why": {"type": "string"}},
             "required": ["name"]}},
         "add_city": {"type": "object", "description": "Whether adding a city the person asked about (or you suggest) makes sense", "properties": {
             "city": {"type": "string"}, "verdict": {"type": "string", "enum": ["worth it", "only with more nights", "skip"]},
             "why": {"type": "string"}}},
         "sources": {"type": "array", "maxItems": 6, "items": {"type": "string"}, "description": "Other pages you used, as URLs your web search returned"}},
         "required": ["place"]}},
    {"name": "compare_legs",
     "description": ("A travel day between two places in a trip: live one-way flights from Google Flights to each option on that day, for example "
                     "Bangkok to Phuket or to Koh Samui, or to Surat Thani with the ferry to Koh Samui in its note. For each option it finds the cheapest "
                     "and the fastest flight, the number of direct flights and the distance. Shows a card that compares them."),
     "input_schema": {"type": "object", "properties": {
         "from": {"type": "string", "description": "Where the travel day starts"},
         "day": {"type": "string", "description": "YYYY-MM-DD, the travel day"},
         "options": {"type": "array", "minItems": 1, "maxItems": MAX_LEGS, "items": {"type": "object", "properties": {
             "to": {"type": "string", "description": "A city with an airport"},
             "note": {"type": "string", "description": "What else that way takes, for example then a 2 h ferry to Koh Samui"}},
             "required": ["to"]}}},
         "required": ["from", "day", "options"]}},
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
        shown = [_plain(x, 240) for x in (m.get("shown") or []) if isinstance(x, str)][:4] if m["role"] == "assistant" else []
        if any(shown):
            text = (text + " [Shown under this message: " + "; ".join(x for x in shown if x) + "]")[:MAX_TEXT + 1000]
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


POPULAR_CITIES = {}       # region -> names of well-known places in the pool, set by popular_cities(conn)


def popular_cities(conn):
    """A spread of well-known places the pool has, by region, so the model has many more to suggest than the few curated cities."""
    wanted = {
        "Europe": "Split Dubrovnik Zagreb Ljubljana Valletta Palma Malaga Seville Valencia Nice Lyon Marseille Florence Venice Naples Milan Bologna Palermo Santorini Mykonos Heraklion Rhodes Thessaloniki Riga Tallinn Vilnius Warsaw Gdansk Bucharest Sofia Varna Edinburgh Dublin Reykjavik Bergen Stockholm Helsinki Salzburg Zurich Geneva Brussels Hamburg Munich Cologne Bratislava Podgorica Skopje Chisinau Tirana Faro Ibiza Tenerife Gran Canaria Madeira Krakow Wroclaw Cluj Brno Porto Bordeaux Glasgow Manchester",
        "Middle East": "Muscat Doha Riyadh Jeddah Kuwait Manama Tel Aviv Beirut Amman Aqaba Tbilisi Batumi Yerevan Baku Tehran Salalah",
        "Africa": "Cape Town Johannesburg Zanzibar Dar es Salaam Mombasa Kigali Addis Ababa Accra Lagos Dakar Casablanca Marrakech Fez Tunis Cairo Luxor Hurghada Sharm el-Sheikh Windhoek Victoria Falls Mauritius Seychelles Entebbe Lusaka Maputo",
        "Asia": "Tokyo Osaka Kyoto Seoul Busan Taipei Hong Kong Shanghai Beijing Chengdu Singapore Bangkok Phuket Chiang Mai Hanoi Ho Chi Minh City Da Nang Siem Reap Phnom Penh Kuala Lumpur Penang Bali Denpasar Jakarta Manila Cebu Kathmandu Colombo Male Delhi Mumbai Goa Jaipur Dhaka Tashkent Samarkand Almaty Bishkek Ulaanbaatar Hainan Haikou Sanya",
        "North America": "New York Los Angeles San Francisco Miami Las Vegas Chicago Boston Seattle Toronto Montreal Vancouver Mexico City Cancun Guadalajara Havana Punta Cana San Juan San Jose Panama City Honolulu",
        "South America": "Bogota Medellin Cartagena Lima Cusco Quito Santiago Buenos Aires Rio de Janeiro Sao Paulo Montevideo La Paz Asuncion",
        "Oceania": "Sydney Melbourne Auckland Queenstown Fiji Nadi Brisbane Perth Cairns",
    }
    have = {}
    for row in conn.execute(f"SELECT name, region FROM places WHERE {airports.POOL}"):
        have.setdefault(row["name"].split(" (")[0].lower(), row["name"].split(" (")[0])
    out = {}
    for region, names in wanted.items():
        # names are matched longest first so "Hong Kong" is not split into words
        found = [n for n in _split_names(names) if n.lower() in have]
        if found:
            out[region] = found
    return out


def _split_names(text):
    known = ["Cape Town", "Dar es Salaam", "Addis Ababa", "Sharm el-Sheikh", "Victoria Falls", "Tel Aviv", "Hong Kong", "Chiang Mai", "Ho Chi Minh City", "Da Nang", "Siem Reap", "Phnom Penh",
             "Kuala Lumpur", "Mexico City", "Punta Cana", "San Juan", "San Jose", "Panama City", "Rio de Janeiro", "Sao Paulo", "Buenos Aires", "La Paz", "New York", "Los Angeles",
             "San Francisco", "Las Vegas", "Gran Canaria", "Buenos Aires", "Kuwait City"]
    out, rest = [], text
    for k in known:
        if k in rest:
            out.append(k)
            rest = rest.replace(k, " ")
    out += rest.split()
    return out


def system_prompt(people, unknown, today=None, places=None, itineraries=None, pool_size=None):
    today = today or date.today()
    lines = [SYSTEM, "", f"Today is {today.isoformat()}."]
    me = next((p for p in people if p.get("you")), None)
    if people:
        lines.append("People saved in the person's account. They are options to offer, not a list of who is going: include someone only when the person says they are coming (if nobody was named, prices are for the person you are talking to alone, and you can offer to add others). Refer to them by first name in the tools (what is saved is known to the tools; do not ask for it again):")
        for p in people:
            known = f"starts from {p['origin']['name']}" if p["origin"] else "home city not saved"
            lines.append(f"- {p['label']}, {known}, passport " + ("saved" if p["codes"] else "not saved") + (" (this is the person you are talking to)" if p is me else ""))
        if me:
            lines.append(f"The person you are talking to is {me['label']}: when they say \"me\", \"I\" or \"we\" they mean {me['label']} (plus whoever else they name), so never ask who \"me\" is and never talk about them in the third person. In the quick answers write \"Just me\" and \"Me and <name>\", not their own name. Name them {me['label']} in the tools.")
    else:
        lines.append("Nobody is saved in the person's account. When a price or a visa answer is wanted, ask who is going, where each person starts from and which passport each holds (one question at a time), then give them to the tools.")
    if unknown:
        lines.append("These saved people could not be matched to a place Detour knows, so they are left out: " + ", ".join(unknown) + ".")
    if itineraries:
        lines.append("The person's saved itineraries, newest first (edit_itinerary changes one; the default is the first): " + "; ".join(
            f"id {d['id']} is \"{d['title']}\" ({len(d['days'])} days in {', '.join(s['name'] for s in d['stops']) or 'one place'})" for d in itineraries) + ".")
    else:
        lines.append("The person has no saved itinerary yet. To change one, first make it with plan_itinerary and have them save it with the button on its card.")
    if places and POPULAR_CITIES:
        lines.append("Well-known places Detour can price besides its main cities, by region (use them: suggest a variety that fits what the person wants, not always the same few): " + "; ".join(
            f"{region}: {', '.join(names)}" for region, names in POPULAR_CITIES.items()) + ".")
    if places:
        lines.append("Detour's main cities (each has a guide and photos): " + ", ".join(places) + ". Detour can also price any other airport that has flights to another country "
                     "(about " + str(pool_size - len(places) if pool_size else "a thousand") + " more cities, each named by its city name alone, for example \"Cape Town\" or \"Hanoi\"; a city covers all of its airports): "
                     "the tools check a name and say when Detour does not know it. Do not list these places to the person, and never claim a place is missing without trying the tool.")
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
            label = name or ("Friend" if not any(p.get("label", "").startswith("Friend") for p in picked) else f"Friend {len(picked) + 1}")
            given, unknown = resolve_people(conn, clean_travellers([{**t, "name": label}]))
            if not given:
                missing.append(f"{name or 'a traveller'}: Detour does not know that city or passport")
                continue
            found = given[0]
        if not found:
            missing.append(f"{name or 'a traveller'}: give their city as origin (ask the person only if they have not said it; never ask for a name)" + (" and which passport they hold" if need == "passports" else ""))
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


def _evidence(args):
    return args.get("evidence") if isinstance(args.get("evidence"), dict) else {}


def check_nights(args, nights, said):
    """True when the nights are the model's own suggestion (the person did not say how long). ValueError when quoted words do not fit."""
    if said is None:
        return False
    ev = _evidence(args)
    if not ev.get("nights"):
        return True
    if not _said(ev.get("nights"), said) or not _lengths(ev.get("nights")):
        raise ValueError("Those words are not in the person's messages. Quote exactly where they said how long, or leave evidence.nights out and say "
                         "that the length is your suggestion." + _recall(said))
    if not any(abs(nights - n) <= 1 for n in _lengths(ev["nights"])):
        raise ValueError(f"The person's words do not say {nights} nights. Use the nights they said, or leave evidence.nights out and say that the length is your suggestion." + _recall(said))
    return False


def check_evidence(args, nights, said):
    """The person must really have said who is going (used where nobody may be assumed). Returns True when the nights are the model's suggestion."""
    if said is not None and not _said(_evidence(args).get("who"), said):
        raise ValueError("The person has not said who is going yet. Ask them (one short question), then call this tool again with their own words, "
                         "copied exactly, in evidence.who." + _recall(said))
    return check_nights(args, nights, said)


def _travellers(conn, args, people, nights, said):
    """Who a price is for: (people, {"nights": suggested?, "who": assumed?}). When the person said who is going (their words quoted in
    evidence.who) those travellers; when they did not, the person using the app alone, if their city is saved, and the answer says so.
    Nobody else is ever assumed."""
    if said is None or _said(_evidence(args).get("who"), said):
        nights_assumed = check_nights(args, nights, said)
        return _who(conn, args, people), {"nights": nights_assumed, "who": False}
    me = next((p for p in people if p.get("you")), None)
    if me and me["origin"]:
        return [me], {"nights": check_nights(args, nights, said), "who": True}
    raise ValueError("The person has not said who is going and their own home city is not saved. Ask which city they start from (one short "
                     "question), or quote their words in evidence.who if they already said who is going." + _recall(said))


def _flags(summary, card, flags, who):
    if flags.get("nights"):
        summary["nights_are_your_suggestion"] = True
    if flags.get("who"):
        summary["travellers_assumed"] = (f"Priced for {who[0]['label']} alone because you did not quote who is going: say so in a few words and offer "
                                         "to add people (then quote their words in evidence.who).")
    if card is not None:
        notes = []
        if flags.get("who"):
            notes.append("Priced for you alone.")
        if flags.get("nights"):
            notes.append(f"{card.get('nights')} nights is a suggestion.")
        if notes:
            card["assumed"] = " ".join(notes)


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
    known = {r["name"].lower(): r["name"] for r in conn.execute(f"SELECT name FROM places WHERE {airports.POOL}")}
    found, missing = [], []
    for name in raw:
        plain = _plain(name, 80)
        hit = known.get(plain.lower()) or known.get(re.sub(r"\s*\([^)]*\)\s*$", "", plain).lower())
        if not hit and plain:
            fold = lambda t: _norm("".join(c for c in unicodedata.normalize("NFD", t) if not unicodedata.combining(c)))
            hit = next((v for k, v in known.items() if fold(k) == fold(plain)), None)      # Krakow / Kraków
        if not hit and plain:
            # any town Detour knows, by its own name, an older "Town (IATA)" name or an airport code (Hanoi, "Hanoi (HAN)", HAN)
            try:
                row = optimizer._place(conn, plain)
                if row["is_destination"] or row["intl"]:
                    hit = row["name"]
            except ValueError:
                code = re.fullmatch(r"[A-Za-z]{3}", plain)
                if code:
                    row = conn.execute("SELECT p.name, p.is_destination, p.intl FROM airports a JOIN places p ON p.id = a.place_id "
                                       "WHERE a.iata = ?", (plain.upper(),)).fetchone()
                    if row and (row["is_destination"] or row["intl"]):
                        hit = row["name"]
        if hit:
            if hit not in found:
                found.append(hit)
        elif plain:
            missing.append(plain)
    if raw and not found:
        raise ValueError("Detour cannot price " + ", ".join(missing or ["those"]) + ". Offer places from the list of places Detour can price.")
    return found, missing


def _excluded(conn, raw):
    """Names of the places to leave out: the model may name places or whole countries."""
    if not isinstance(raw, list):
        return set()
    wanted = {_plain(x, 80).lower() for x in raw[:10] if isinstance(x, str)}
    rows = conn.execute(f"SELECT p.name AS name, c.name AS country FROM places p LEFT JOIN countries c ON c.code = p.country_code WHERE {airports.pool_where('p')}").fetchall()
    return {r["name"].lower() for r in rows if r["name"].lower() in wanted or (r["country"] or "").lower() in wanted}


def _spread(results, limit, seed_text):
    """`limit` of the (cheapest first) results: at most one per country when there are enough countries, picked by a seed from the conversation so a
    new conversation or a new question shows other places; the choice is shown cheapest first."""
    import random
    rng = random.Random(seed_text or "detour")
    pool = list(results)
    rng.shuffle(pool)
    known = {n.lower() for names in POPULAR_CITIES.values() for n in names}
    # well-known places first (a curated city, or one of the popular list), the rest of the airports only to fill up
    pool.sort(key=lambda r: not (r["destination"].get("wiki") or r["destination"]["name"].split(" (")[0].lower() in known))
    picked, countries = [], set()
    for r in pool:
        code = r["destination"]["country_code"]
        if code in countries:
            continue
        countries.add(code)
        picked.append(r)
        if len(picked) == limit:
            break
    for r in pool:
        if len(picked) == limit:
            break
        if r not in picked:
            picked.append(r)
    return sorted(picked, key=lambda r: r["group"]["avg_total_pp_eur"])


def _find_destinations(conn, args, people, said=None, today=None):
    nights = _whole(args.get("nights"), 1, 30, "nights")
    who, flags = _travellers(conn, args, people, nights, said)
    assumed = flags["nights"]
    limit = _whole(args.get("limit"), 1, MAX_PLACES, "limit", default=3)
    max_visa = args.get("max_visa") if args.get("max_visa") in ("free", "electronic", "visa") else "visa"
    budget = args.get("budget_per_person_eur")
    if budget is not None and (isinstance(budget, bool) or not isinstance(budget, (int, float)) or not 0 < budget < 100000):
        raise ValueError("The budget must be an amount in euros.")
    named, unknown_places = _named_places(conn, args.get("places"))
    if named:
        limit = len(named)
    # "somewhere in Europe": only places of that region; "not Egypt": leave those out
    region = args.get("region") if args.get("region") in REGION_CHOICES else None
    only = named or None
    if region or args.get("exclude"):
        gone = _excluded(conn, args.get("exclude"))
        if region and not named:
            only = [r["name"] for r in conn.execute(f"SELECT name FROM places WHERE {airports.POOL} AND region = ?", (region,)) if r["name"].lower() not in gone]
        elif only:
            only = [n for n in only if n.lower() not in gone]
        if not named and not region and gone:
            only = [r["name"] for r in conn.execute(f"SELECT name FROM places WHERE {airports.POOL}") if r["name"].lower() not in gone]
    # Not just the cheapest few every time: from the cheapest dozens, a spread of different countries, changing with the conversation
    wide = not named and limit < 12
    found = optimizer.search(conn, [{"name": p["label"], "passports": p["codes"], "origin": p["origin"]["name"]} for p in who],
                             nights=nights, budget_per_person=budget, max_friction=max_visa, sort="cost", limit=(max(limit * 8, 30) if wide else limit), only=only, passports_optional=True)
    if wide and len(found["results"]) > limit:
        found["results"] = _spread(found["results"], limit, " ".join(said or []))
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
    _flags(summary, None, {"who": flags["who"]}, who)
    if flags["who"]:
        card["note"] = "Priced for you alone. " + card["note"]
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


def _stop_rows(conn, raw, most=6, longest=30):
    if not isinstance(raw, list) or not 1 <= len(raw) <= most:
        raise ValueError("A trip needs one to " + ("six" if most == 6 else str(most)) + " stops.")
    stops, seen = [], set()
    for s in raw:
        if not isinstance(s, dict):
            raise ValueError("A stop is a place and its nights.")
        row = _row(conn, s.get("name"))
        if row["id"] in seen:
            raise ValueError(f"{row['name']} is in the trip twice.")
        seen.add(row["id"])
        stops.append({"name": row["name"], "nights": _whole(s.get("nights"), 1, longest, "nights"), "country": row["country_code"], "wiki": row["wiki"],
                      "lat": row["lat"], "lon": row["lon"]})
    return stops


def _price_for(conn, stops, who):
    """What a trip of these stops costs each of these people: (summary for the model, trip card)."""
    total_nights = sum(s["nights"] for s in stops)
    by_person, flight = _flights_for(conn, who, stops, total_nights, {}) if who else ([], None)
    cost = optimizer.trip_cost(conn, [{"name": s["name"], "nights": s["nights"]} for s in stops], flight,
                               [{"name": p["label"], "passports": p["codes"], "origin": p["origin"]["name"]} for p in who])
    visa = [{"name": t["name"], "items": [{"country": _country_name(conn, i["country"]), "label": i["label"], "status": i["status"],
                                           "group": STATUS_GROUP.get(i["status"], "unknown"), "eur": _eur(i["eur"]), "detail": i["detail"]} for i in t["items"]]}
            for t in cost["travellers"]]
    summary = {"stops": [{"name": s["name"], "nights": s["nights"]} for s in stops], "nights": total_nights, "travellers": len(who),
               "total_per_person_eur": cost["total_eur"], "complete": cost["complete"], "not_priced": cost["unpriced"],
               "lines": [{"label": l["label"], "eur": l["eur"], "basis": l["basis"]} for l in cost["lines"]],
               "flights": [{"traveller": b["name"], "from": b["origin"], "eur": b["eur"], "basis": b["basis"]} for b in by_person],
               "entry": [{"traveller": v["name"], "country": i["country"], "status": i["label"], "fee_eur": i["eur"]} for v in visa for i in v["items"]]}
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


def _price_trip(conn, args, people, said=None, today=None):
    stops = _stop_rows(conn, args.get("stops"))
    who, flags = _travellers(conn, args, people, sum(s["nights"] for s in stops), said)
    summary, card = _price_for(conn, stops, who)
    _flags(summary, card, flags, who)
    depart = _trip_day(args.get("depart"), today)
    if depart:
        back = depart + timedelta(days=sum(s["nights"] for s in stops))
        card["depart"], card["return"] = depart.isoformat(), back.isoformat()
        summary["dates"] = f"{depart.isoformat()} to {back.isoformat()}"
    return summary, card


def _trip_day(value, today=None):
    """A trip's first day from YYYY-MM-DD, or None when it is missing, unreadable or already past."""
    if not isinstance(value, str):
        return None
    try:
        day = date.fromisoformat(value.strip()[:10])
    except ValueError:
        return None
    return day if day >= (today or date.today()) else None


def _trip_next(conn, args, people, said=None, today=None, search=None):
    action = args.get("action")
    if action not in ("save", "book"):
        raise ValueError('action is "save" (keep the trip in My trips) or "book" (find its flights).')
    if action == "save":
        return ({"done": "The app saves the latest trip card in My trips.", "say": "Say in a few words that it is done; do not ask anything more."},
                {"type": "trip_next", "action": "save"})
    # Book: the best flights for the trip, in the chat, the way Book flights shows them (each traveller's city, live prices)
    places = [p for p in (args.get("places") or []) if isinstance(p, str) and p.strip()]
    if not places:
        raise ValueError("Give the trip's places (from the latest trip card) to find its flights.")
    today = today or date.today()
    nights = _whole(args.get("nights"), 1, 30, "nights", default=None)
    depart = _day(args["depart"], "depart") if args.get("depart") else None
    back = _day(args["return"], "return") if args.get("return") else None
    if depart and depart < today:
        depart, back = None, None
    if depart and not back:
        back = depart + timedelta(days=nights or 4)
    if depart and back:
        nights = max(1, (back - depart).days)
        window = {"from": depart.isoformat(), "to": back.isoformat()}
    else:
        window = {}
    origins = [o for o in dict.fromkeys(o.strip() for o in (args.get("origins") or []) if isinstance(o, str) and o.strip())][:3]
    query = {"destinations": [places[0]], "origins": origins, "nights": min(nights or 4, 21), **window}
    summary, card = _flight_dates(conn, query, people, said, today, search)
    if card:
        card["book"] = {"places": places, "origins": origins, "depart": window.get("from"), "return": window.get("to"), "nights": nights or 4}
        summary["note"] = ("Shown in the chat as the trip's flights, with a button to open Book flights. Say in one or two sentences which flights "
                           "are best and the total for everyone; do not list every price or write clock times."
                           + (" The trip has more than one place: these are the flights to the first one; Book flights searches every leg." if len(places) > 1 else ""))
    return summary, card


_LINE_KEYS = (("flights", "flight"), ("stay", "stay"), ("food", "food"), ("transport", "transport"), ("visa", "visa"))


def _line_of(lines, key):
    for line in lines:
        if key in str(line.get("label", "")).lower():
            return line.get("eur")
    return None


def _compare_trips(conn, args, people, said=None, today=None):
    nights = _whole(args.get("nights"), 1, 30, "nights")
    named, unknown_places = _named_places(conn, args.get("places"))
    if len(named) < 2:
        raise ValueError("Name two to four places from the list of places Detour can price to compare."
                         + (f" Detour cannot price {', '.join(unknown_places)}." if unknown_places else ""))
    who, flags = _travellers(conn, args, people, nights, said)
    items, failed = [], []
    for name in named:
        try:
            _, card = _price_for(conn, _stop_rows(conn, [{"name": name, "nights": nights}]), who)
        except ValueError:
            failed.append(name)
            continue
        items.append(card)
    if len(items) < 2:
        raise ValueError("Fewer than two of those places could be priced for these travellers: " + ", ".join(failed or named) + ".")
    best = min(items, key=lambda c: c["cost"]["total_eur"])
    summary = {"nights": nights, "travellers": len(who), "prices_are": "cached fares and estimates, per person, not live",
               "places": [{"name": c["stops"][0]["name"], "total_per_person_eur": c["cost"]["total_eur"], "complete": c["cost"]["complete"],
                           **{f"{k}_eur": _line_of(c["cost"]["lines"], key) for k, key in _LINE_KEYS},
                           "entry": sorted({i["label"] for v in c["visa"] for i in v["items"]})} for c in items],
               "cheapest": best["stops"][0]["name"],
               "note": "The app shows a side-by-side table with every line. Do not repeat the numbers: say in one or two sentences what stands out "
                       "(the cheapest, the best value for what they want, a visa to watch) and offer the next step (an itinerary, pictures, saving one)."}
    if unknown_places:
        summary["not_known_to_detour"] = unknown_places
    if failed:
        summary["could_not_be_priced"] = failed
    card = {"type": "compare", "nights": nights, "people": len(who), "items": items, "cheapest": best["stops"][0]["name"],
            "not_known": unknown_places + failed}
    _flags(summary, card, flags, who)
    return summary, card


# ---------------------------------------------------------------- an itinerary in the chat

ITIN_DRAFT_ID = "planner-draft"
_CLOCK = re.compile(r"\b\d{1,2}[:.h]\d{2}\b|\b\d{1,2}\s?(?:am|pm)\b", re.I)
_PARTS = ("Morning", "Afternoon", "Evening")


def _itin_text(value, limit):
    """A line the model wrote for a day: plain, short, and never a price or a clock time (those it may not state)."""
    text = tidy(_plain(value, limit))
    if not text or _AMOUNT.search(text) or _CLOCK.search(text):
        return ""
    return text


def _written_days(raw, stops):
    """The days the model wrote, cleaned, each given to a stop: by the stop it names, else by the nights of each stop in order."""
    total = sum(s["nights"] for s in stops)
    if not isinstance(raw, list) or not raw:
        raise ValueError("Give at least one day, or leave days out to use Detour's guide.")
    if len(raw) > total + 1:
        raise ValueError(f"{total} nights hold at most {total + 1} days; write fewer days.")
    bounds, at = [], 0
    for s in stops:
        at += s["nights"]
        bounds.append(at)
    by_name = {s["name"].lower(): s["name"] for s in stops}
    days = []
    for n, d in enumerate(raw):
        if not isinstance(d, dict):
            raise ValueError("A day is an object with a title and its places.")
        stop = by_name.get(_plain(d.get("stop"), 80).lower()) or stops[min(next((i for i, b in enumerate(bounds) if n < b), len(stops) - 1), len(stops) - 1)]["name"]
        items = []
        for k, it in enumerate((d.get("places") if isinstance(d.get("places"), list) else [])[:6]):
            if not isinstance(it, dict):
                continue
            name = _itin_text(it.get("name"), 80)
            if not name:
                continue
            when = it.get("when") if it.get("when") in itinerary_doc.WHENS else _PARTS[min(k, 2)]
            kind = it.get("kind") if it.get("kind") in itinerary_doc.KINDS else "sight"
            items.append({"when": when, "kind": kind, "name": name, "area": _itin_text(it.get("area"), 60), "hours": 0,
                          "note": _itin_text(it.get("note"), 160), "source": "ai", "ai": True})
        items.sort(key=lambda i: itinerary_doc.WHENS.index(i["when"]) if i["when"] != "All day" else -1)
        if not items:
            raise ValueError(f"Day {n + 1} has no place that can be shown (no prices, clock times or empty names).")
        days.append({"stop": stop, "title": _itin_text(d.get("title"), 80) or items[0]["name"], "items": items})
    return days


def _plan_itinerary(conn, args, people, said=None, today=None):
    raw = args.get("stops")
    if not isinstance(raw, list) or not 1 <= len(raw) <= 4:
        raise ValueError("An itinerary needs one to four places, each with its nights.")
    stops = []
    for s in raw:
        if not isinstance(s, dict) or not _plain(s.get("name"), 80):
            raise ValueError("A stop is a place and its nights.")
        nights = _whole(s.get("nights"), 1, MAX_ITIN_NIGHTS, "nights")
        try:
            row = _row(conn, s.get("name"))
        except ValueError:
            row = None
        stops.append({"name": row["name"] if row else _plain(s.get("name"), 80).title(), "nights": nights, "row": row})
    total = sum(s["nights"] for s in stops)
    if total > MAX_ITIN_NIGHTS:
        raise ValueError(f"An itinerary in the chat covers at most {MAX_ITIN_NIGHTS} nights.")
    focus = _itin_text(args.get("focus"), 100)
    depart = None
    if isinstance(args.get("depart"), str):
        try:
            depart = date.fromisoformat(args["depart"][:10])
        except ValueError:
            depart = None
    unknown = [s["name"] for s in stops if not s["row"]]
    placed = [{"name": s["name"], "nights": s["nights"], **({"lat": s["row"]["lat"], "lon": s["row"]["lon"]} if s["row"] else {})} for s in stops]
    if args.get("days") is None:
        if unknown:
            raise ValueError(f"Detour has no guide for {', '.join(unknown)}: write the days yourself in `days` (real, well-known sights, areas and kinds of food).")
        trip = {"stops": [{"name": s["name"], "nights": s["nights"]} for s in stops], "depart": depart}
        guides = ai_content.guides_for(conn, deck._resolve(conn, trip["stops"]), wait_seconds=20)
        plan = deck.build_itinerary(conn, trip, guides=guides)
        doc = itinerary_doc.document_from_plan(plan, ITIN_DRAFT_ID, placed, plan["title"], 1, depart.isoformat() if depart else None)
        source = "guide"
        advice = plan.get("advice") or []
    else:
        days = _written_days(args.get("days"), stops)
        doc = itinerary_doc.clean_document({"id": ITIN_DRAFT_ID, "title": " → ".join(s["name"] for s in stops), "depart": depart.isoformat() if depart else None,
                                            "people": 1, "stops": placed, "days": days, "pool": {}, "stay": [], "tips": [],
                                            "guide": {"ai": [s["name"] for s in stops], "curated": [], "none": []},
                                            "note": "Written by the AI planner from general knowledge; nobody has checked these places."})
        source = "ai"
        advice = []
    trip_card = None
    if not unknown:
        try:
            who, _ = _travellers(conn, args, people, total, said)
        except ValueError:
            who = []
        _, trip_card = _price_for(conn, _stop_rows(conn, [{"name": s["name"], "nights": s["nights"]} for s in stops]), who)
    countries = {}
    for s in stops:
        if s["row"]:
            countries[s["name"]] = _country_name(conn, s["row"]["country_code"])
    card = {"type": "itinerary", "title": doc["title"], "nights": total, "focus": focus, "source": source,
            "depart": doc.get("depart"),
            "stops": [{"name": s["name"], "nights": s["nights"], "country": countries.get(s["name"], ""), "wiki": s["row"]["wiki"] if s["row"] else s["name"],
                       "known": bool(s["row"])} for s in stops],
            "doc": doc, "trip": trip_card}
    summary = {"days": [{"day": n + 1, "place": d["stop"], "title": d["title"], "plan": [f"{i['when']}: {i['name']}" for i in d["items"]]} for n, d in enumerate(doc["days"])],
               "written_by": "Detour's guide for the place" if source == "guide" else "you",
               "note": "The app shows this as a day-by-day card: a line of days to step through, and pointing at a place shows pictures of it. "
                       "Do not list the days again. In one or two sentences say what the plan is like and offer one fitting change (a slower pace, "
                       "a theme, a day trip, pictures) or to make it theirs with the button on the card."}
    if advice:
        summary["too_long"] = (" ".join(advice) + " Say this in your own words in your message (the card does not), and offer to add a nearby city, "
                               "shorten the stay, or write calmer days for it.")
    if source == "guide" and focus:
        summary["focus_not_followed"] = "Detour's guide plan does not follow a theme: if the person asked for one, call again with `days` written for it."
    if unknown:
        summary["no_prices"] = f"Detour cannot price {', '.join(unknown)}: the card has no Save button; say so only if they ask for prices."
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


# ---------------------------------------------------------------- the app's real searches: hotels, restaurants, live flights

MAX_FOUND = 6


def _day(value, name):
    try:
        return date.fromisoformat(str(value)[:10])
    except (TypeError, ValueError):
        raise ValueError(f"{name} must be a date like 2026-12-18.")


def _search_failed(err, what):
    message = getattr(err, "message", None) or str(err) or "it did not answer"
    return ValueError(f"The {what} search is not available right now ({message}). Tell the person in a few words and offer what else can be done.")


def _city(conn, name):
    try:
        return optimizer._place(conn, _plain(name, 80))
    except ValueError:
        raise ValueError(f"Detour does not know the city {_plain(name, 80)!r}. Use the city's usual English name.")


def _find_hotels(conn, args, people, said=None, today=None):
    place = _city(conn, args.get("city"))
    today = today or date.today()
    check_in, check_out = _day(args.get("check_in"), "check_in"), _day(args.get("check_out"), "check_out")
    if check_in < today or check_out <= check_in or (check_out - check_in).days > 30:
        raise ValueError("Pick dates in the future, with at least one night and at most thirty.")
    adults = _whole(args.get("adults"), 1, 9, "adults", default=2)
    near = _plain(args.get("near"), 60)
    try:
        found = finder.hotels(conn, place["name"], (place["lat"], place["lon"]), check_in, check_out, adults, f"hotels near {near}" if near else "")
    except (finder.NotConfigured, finder.OverBudget, finder.Upstream) as err:
        raise _search_failed(err, "hotel")
    budget = args.get("max_per_night_eur")
    items = [h for h in found["results"] if not (isinstance(budget, (int, float)) and h["per_night"] and h["per_night"] > budget)] or found["results"]
    items = sorted(items[:12], key=lambda h: (h["per_night"] is None, -(h["rating"] or 0) if args.get("sort") == "rating" else (h["per_night"] or 0)))[:MAX_FOUND]
    nights = (check_out - check_in).days
    card = {"type": "hotels", "city": place["name"], "check_in": check_in.isoformat(), "check_out": check_out.isoformat(), "nights": nights,
            "adults": adults, "currency": found["currency"], "near": near, "google_url": found.get("google_url"), "fetched_at": found["fetched_at"],
            "items": [{k: h.get(k) for k in ("name", "type", "stars", "rating", "reviews", "per_night", "total", "location_rating", "maps_url", "website", "lat", "lon")}
                      | {"images": h["images"][:4], "nearby": h["nearby"][:1], "aspects": h["aspects"][:2], "amenities": h["amenities"][:3]} for h in items]}
    summary = {"city": place["name"], "dates": f"{check_in.isoformat()} to {check_out.isoformat()}", "nights": nights, "adults": adults,
               "prices": f"Google's prices in {found['currency']} per room for {adults} adults, a night and for the stay",
               "hotels": [{"name": h["name"], "stars": h["stars"], "rating": h["rating"], "per_night": h["per_night"], "stay_total": h["total"],
                           "location_score": h["location_rating"]} for h in items],
               "note": "The app shows the hotels as a card with pictures, prices and links. Do not list them again: say in one or two sentences which "
                       "stands out (best value, best rated, best located) and offer the next step (another area, a budget, saving one to the itinerary page)."}
    if not items:
        summary["note"] = "Google returned no hotels for this. Say so and suggest other dates or another area."
    return summary, (card if items else None)


def _find_restaurants(conn, args, people, said=None, today=None):
    place = _city(conn, args.get("city"))
    what = _plain(args.get("what"), 60)
    near = _plain(args.get("near"), 60)
    query = " ".join(x for x in (what, f"near {near}" if near else "") if x)
    try:
        found = finder.restaurants(conn, place["name"], (place["lat"], place["lon"]), query)
    except (finder.NotConfigured, finder.OverBudget, finder.Upstream) as err:
        raise _search_failed(err, "restaurant")
    items = found["results"][:MAX_FOUND]
    card = {"type": "restaurants", "city": place["name"], "what": what, "near": near, "fetched_at": found["fetched_at"],
            "items": [{k: r.get(k) for k in ("name", "category", "rating", "reviews", "price", "snippet", "address", "photo", "maps_url", "lat", "lon")} for r in items]}
    summary = {"city": place["name"], "asked": query or "restaurants",
               "places": [{"name": r["name"], "type": r["category"], "rating": r["rating"], "reviews": r["reviews"], "price_level": r["price"]} for r in items],
               "note": "The app shows these as a card with pictures, ratings and Google Maps links. Do not list them again: say in one sentence what "
                       "stands out, and offer to add one to a day of their itinerary or to look for something else."}
    if not items:
        summary["note"] = "Google returned nothing for this. Say so and suggest other words or another area."
    return summary, (card if items else None)


def _live_flights(conn, args, people, said=None, today=None):
    today = today or date.today()
    origin_name = args.get("origin")
    if not origin_name:
        me = next((p for p in people if p.get("you") and p["origin"]), None)
        if not me:
            raise ValueError("Which city does the person fly from? Ask (one short question).")
        origin_name = me["origin"]["name"]
    a, b = _city(conn, origin_name), _city(conn, args.get("destination"))
    depart = _day(args.get("depart"), "depart")
    back = _day(args.get("return"), "return") if args.get("return") else None
    if depart < today or (back is not None and back <= depart):
        raise ValueError("Pick a departure in the future, and a return after it.")
    pair = codes.place_code(a), codes.place_code(b)
    if not all(pair) or pair[0] == pair[1]:
        raise ValueError("There is no flight to look up between those two places.")
    try:
        found = live.search(conn, airports.place_airports(conn, a), airports.place_airports(conn, b), depart, back)
    except live.LiveError as err:
        raise _search_failed(err, "live flight")
    options = found["options"][:5]
    card = {"type": "flights", "origin": a["name"], "destination": b["name"], "depart": depart.isoformat(), "return": back.isoformat() if back else None,
            "checked_at": found.get("checked_at"), "insights": found.get("insights"), "google_url": found.get("google_url"),
            "options": [{k: o[k] for k in ("price", "carrier", "stops", "minutes", "depart", "arrive", "hubs", "best")}
                        | {"google_url": gflights.option_url(o, depart, back, 1) or found.get("google_url")} for o in options]}
    summary = {"route": f"{a['name']} to {b['name']}", "depart": depart.isoformat(), "return": back.isoformat() if back else None,
               "per": "one adult, euros, " + ("round trip" if back else "one way"),
               "options": [{"price_eur": o["price"], "airline": o["carrier"], "stops": o["stops"], "hours": round(o["minutes"] / 60, 1)} for o in options],
               "note": "Live prices from Google Flights, shown as a card with times and links. Do not list them or write clock times: say in one sentence "
                       "what stands out (cheapest, fastest, direct)."}
    if found.get("insights") and found["insights"].get("level"):
        summary["google_says_prices_are"] = found["insights"]["level"]
    if not options:
        summary["note"] = "Google returned no flights for these dates. Say so and suggest other dates."
    return summary, (card if options else None)


FLIGHT_DATES_SEARCHES = 9      # live searches one flight_dates call may make (each origin x destination x date pair is one)


def _date_pairs(start, end, nights, weekend):
    """Every (leave, return) pair inside [start, end] that is `nights` long and, with weekend, covers a Saturday and a Sunday."""
    pairs = []
    day = start
    while day + timedelta(days=nights) <= end:
        back = day + timedelta(days=nights)
        days = {(day + timedelta(days=k)).weekday() for k in range(nights + 1)}
        if not weekend or {5, 6} <= days:
            pairs.append((day, back))
        day += timedelta(days=1)
    return pairs


def _spread_pick(items, count):
    if len(items) <= count:
        return items
    return [items[round(k * (len(items) - 1) / (count - 1 or 1))] for k in range(count)]


def live_many(conn, jobs, search=None):
    """Live answers for [(origin_ids, dest_ids, leave, back)]: side by side through live.search_many, or one by one through `search`
    (tests). Each entry is the answer or the LiveError."""
    if search is None:
        return live.search_many(conn, jobs)
    out = []
    for o, d, leave, back in jobs:
        try:
            out.append(search(conn, o, d, leave, back))
        except live.LiveError as err:
            out.append(err)
    return out


def _flight_dates(conn, args, people, said=None, today=None, search=None):
    today = today or date.today()
    names = args.get("destinations")
    if not isinstance(names, list) or not names:
        raise ValueError("Name one to three destinations.")
    dests = [_city(conn, n) for n in names[:3]]
    origins = [_city(conn, n) for n in (args.get("origins") or [])[:3]]
    if not origins:
        me = next((p for p in people if p.get("you") and p["origin"]), None)
        if not me:
            raise ValueError("Which city does the person fly from? Ask (one short question).")
        origins = [_city(conn, me["origin"]["name"])]
    nights = _whole(args.get("nights"), 1, 21, "nights", default=3)
    start = _day(args["from"], "from") if args.get("from") else today + timedelta(days=7)
    end = _day(args["to"], "to") if args.get("to") else start + timedelta(days=30)
    start = max(start, today + timedelta(days=1))
    if end > today + timedelta(days=330):
        end = today + timedelta(days=330)
    if end <= start:
        raise ValueError("The window must end after it starts.")
    weekend = bool(args.get("weekend"))
    pairs = _date_pairs(start, end, nights, weekend)
    if not pairs:
        raise ValueError("No pair of dates fits that window: make it longer or the stay shorter.")
    routes = [(o, d) for d in dests for o in origins if o["id"] != d["id"]]
    if not routes:
        raise ValueError("Everyone already lives there: pick another destination.")
    per_route = max(1, FLIGHT_DATES_SEARCHES // len(routes))
    sample = _spread_pick(pairs, per_route)
    # every search at once (side by side), so a few months of dates fit in the planner's time
    jobs = [(o, d, leave, back) for d in dests for o in origins if o["id"] != d["id"] for leave, back in sample]
    answers = live_many(conn, [(airports.place_airports(conn, o), airports.place_airports(conn, d), leave, back) for o, d, leave, back in jobs], search)
    found_for = {(o["id"], d["id"], leave, back): a for (o, d, leave, back), a in zip(jobs, answers)}
    items, failed = [], None
    for d in dests:
        rows = []
        for o in origins:
            if o["id"] == d["id"]:
                continue
            best = None
            for leave, back in sample:
                found = found_for.get((o["id"], d["id"], leave, back))
                if isinstance(found, live.LiveError) or found is None:
                    failed = found or failed
                    continue
                for opt in found["options"][:6]:
                    score = opt["price"] + (opt["minutes"] / 60) * 4      # the price, and a little for a long journey
                    if best is None or score < best["score"]:
                        best = {"score": score, "depart": leave.isoformat(), "return": back.isoformat(), "price": opt["price"],
                                "carrier": opt["carrier"], "stops": opt["stops"], "minutes": opt["minutes"],
                                "google_url": gflights.option_url(opt, leave, back, 1) or found.get("google_url")}
            if best:
                best.pop("score")
                rows.append({"origin": o["name"], **best})
        if rows:
            items.append({"destination": d["name"], "country": _country_name(conn, d["country_code"]), "wiki": d["wiki"],
                          "per_person": rows, "average_eur": round(sum(r["price"] for r in rows) / len(rows))})
    if not items:
        if failed:
            raise _search_failed(failed, "live flight")
        summary = {"note": "Google returned no flights for those dates. Say so and suggest another window or a longer stay."}
        return summary, None
    items.sort(key=lambda i: i["average_eur"])
    card = {"type": "flight_dates", "nights": nights, "from": start.isoformat(), "to": end.isoformat(), "weekend": weekend,
            "checked_pairs": len(sample), "possible_pairs": len(pairs), "items": items}
    summary = {"window": f"{start.isoformat()} to {end.isoformat()}", "nights": nights, "weekend": weekend, "pairs_checked": len(sample),
               "per": "one adult, euros, round trip, live from Google Flights",
               "destinations": [{"name": i["destination"], "average_per_person_eur": i["average_eur"],
                                 "per_person": [{"from": r["origin"], "price_eur": r["price"], "leave": r["depart"], "back": r["return"],
                                                 "airline": r["carrier"], "stops": r["stops"]} for r in i["per_person"]]} for i in items],
               "note": "Shown as a card with the dates and booking links. Say in one or two sentences which is cheapest and on which dates; "
                       "do not list every price or write clock times. These are the best of the dates checked, not every day."}
    return summary, card


def _meet_halfway(conn, args, people, said=None, today=None):
    nights = _whole(args.get("nights"), 1, 30, "nights", default=3)
    who, flags = _travellers(conn, args, people, nights, said)
    if len({p["origin"]["name"] for p in who}) < 2:
        raise ValueError("Meeting half way needs travellers starting from at least two different cities: give each one's city as origin.")
    found = optimizer.search(conn, [{"name": p["label"], "passports": p["codes"], "origin": p["origin"]["name"]} for p in who],
                             nights=nights, sort="fair", limit=_whole(args.get("limit"), 2, MAX_PLACES, "limit", default=3), passports_optional=True)
    items = []
    for r in found["results"]:
        d, g = r["destination"], r["group"]
        people_cost = [{"name": t["name"], "origin": t["origin"], "flight_eur": t["flight_eur"], "total_eur": t["total_eur"]} for t in r["travellers"]]
        items.append({"name": d["name"], "country": _country_name(conn, d["country_code"]), "wiki": d["wiki"], "avg_pp_eur": g["avg_total_pp_eur"],
                      "worst_pp_eur": g["worst_total_pp_eur"], "spread_eur": max(t["total_eur"] for t in people_cost) - min(t["total_eur"] for t in people_cost),
                      "people": people_cost, "basis": _basis(r["prices"])})
    if not items:
        return {"places": [], "note": "No place could be priced for everyone. Try more nights."}, None
    summary = {"nights": nights, "travellers": [f"{p['label']} from {p['origin']['name']}" for p in who],
               "places": [{"name": i["name"], "most_anyone_pays_eur": i["worst_pp_eur"], "average_eur": i["avg_pp_eur"],
                           "each": {t["name"]: t["total_eur"] for t in i["people"]}} for i in items],
               "note": "Fairest first: the place where the person who pays most pays least. The app shows a card with what each person pays. Do not "
                       "repeat the numbers: say which works best for the group and why, and offer an itinerary or a full comparison."}
    card = {"type": "meet", "nights": nights, "travellers": [{"name": p["label"], "origin": p["origin"]["name"]} for p in who], "items": items}
    _flags(summary, card, flags, who)
    return summary, card




def _open_in_app(conn, args, people, said=None, today=None):
    raw = args.get("screens") if isinstance(args.get("screens"), list) else [args.get("screen")]
    items = []
    for x in raw[:3]:
        if x in APP_SCREENS and x not in [i["screen"] for i in items]:
            items.append({"screen": x, "hash": APP_SCREENS[x][0], "label": APP_SCREENS[x][1], "place": _plain(args.get("place"), 60)})
    if not items:
        raise ValueError("Name a screen: " + ", ".join(APP_SCREENS) + ".")
    return {"shown": [i["label"] for i in items], "note": "Shown as buttons under your message."}, {"type": "actions", "items": items}


# ---------------------------------------------------------------- weather, and changing a saved itinerary

ITIN_CALL = None            # a stand-in for the model that edits an itinerary (tests); None = the real one
MAX_ITINERARIES = 3


def _month(value, required=False):
    if value is None or value == "":
        if required:
            raise ValueError("Say which month, 1 (January) to 12 (December).")
        return None
    if isinstance(value, str):
        short = value.strip().lower()[:3]
        names = [m[:3].lower() for m in climate.MONTH_NAMES]
        if short in names:
            return names.index(short) + 1
    try:
        n = int(value)
    except (TypeError, ValueError):
        raise ValueError("A month is a number from 1 (January) to 12 (December).")
    if isinstance(value, bool) or not 1 <= n <= 12:
        raise ValueError("A month is a number from 1 (January) to 12 (December).")
    return n


def _temp(args, name):
    v = args.get(name)
    if v is None:
        return None
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not -30 <= v <= 55:
        raise ValueError(f"{name} must be a temperature in degrees C.")
    return float(v)


def _climate_down(err):
    return ValueError(f"The climate source is not available right now ({err}). Tell the person in a few words; you may still say in general terms what the season is like, without numbers.")


def _climate(conn, args, people, said=None, today=None):
    if isinstance(args.get("places"), list) and len(args["places"]) >= 2:
        return _climate_compare(conn, args)
    row = _city(conn, args.get("place"))
    month = _month(args.get("month"))
    try:
        got = climate.monthly(conn, row["lat"], row["lon"])
    except climate.ClimateError as err:
        raise _climate_down(err)
    months = got["months"]
    summary = {"place": row["name"], "typical_weather_not_a_forecast": True, "source": climate.SOURCE,
               "months": [{"month": climate.MONTH_NAMES[i], "daily_average_c": _avg(m), "warmest_c": m["high"], "coolest_c": m["low"], "rain_mm": m["rain_mm"]} for i, m in enumerate(months)],
               "note": "The app shows the twelve months as a chart under your message. Say in a sentence what stands out for the month they care about; do not list the numbers."}
    card = {"type": "climate", "place": row["name"], "country": _country_name(conn, row["country_code"]), "wiki": row["wiki"], "month": month, "months": months,
            "source": climate.SOURCE, "fetched": got["fetched_at"][:10]}
    return summary, card


def _avg(m):
    """A month's average daily temperature (kept answers have it; a month without it is the middle of its high and low)."""
    return m["avg"] if "avg" in m else round((m["high"] + m["low"]) / 2)


def _climate_compare(conn, args):
    """Several cities' usual weather side by side, for the months asked about (all twelve when none)."""
    rows, unknown = [], []
    for name in args["places"][:6]:
        try:
            rows.append(_city(conn, name))
        except ValueError:
            unknown.append(_plain(name, 60))
    if len(rows) < 1:
        raise ValueError("Detour does not know those cities. Use their usual English names.")
    months = [m for m in (args.get("months") or ([args["month"]] if args.get("month") else [])) if isinstance(m, int) and 1 <= m <= 12]
    months = sorted(set(months))[:12] or list(range(1, 13))
    answers = climate.many(conn, [(r["lat"], r["lon"]) for r in rows])
    items = []
    for r, a in zip(rows, answers):
        if not a:
            unknown.append(r["name"])
            continue
        items.append({"name": r["name"], "country": _country_name(conn, r["country_code"]), "wiki": r["wiki"],
                      "months": [{"month": m, **a["months"][m - 1]} for m in months]})
    if not items:
        raise _climate_down("no answer for those cities")
    summary = {"typical_weather_not_a_forecast": True, "source": climate.SOURCE,
               "cities": [{"name": i["name"], "months": [{"month": climate.MONTH_NAMES[m["month"] - 1], "daily_average_c": _avg(m),
                                                          "warmest_c": m["high"], "coolest_c": m["low"], "rain_mm": m["rain_mm"]} for m in i["months"]]} for i in items],
               **({"not_found": unknown} if unknown else {}),
               "note": "The app shows them side by side as a card. Say in one or two sentences which is warmest and which is driest; do not list every number."}
    card = {"type": "climate_compare", "months": months, "month_names": [climate.MONTH_NAMES[m - 1] for m in months], "items": items, "source": climate.SOURCE}
    return summary, card


def _climate_picks(conn, args, people, said=None, today=None):
    month = _month(args.get("month"), required=True)
    low, high = _temp(args, "min_high_c"), _temp(args, "max_high_c")
    dry = args.get("dry") is True
    limit = _whole(args.get("limit"), 2, MAX_PLACES + 2, "limit", default=5)
    rows = conn.execute(f"SELECT * FROM places WHERE {airports.POOL} ORDER BY is_destination DESC, name").fetchall()
    region = args.get("region") if isinstance(args.get("region"), str) else None
    wanted = {str(c).strip().lower() for c in (args.get("countries") or []) if isinstance(c, str)}
    if region or wanted:
        names = {r["code"]: r["name"].lower() for r in conn.execute("SELECT code, name FROM countries")}
        rows = [r for r in rows if (not region or (r["region"] or "").lower() == region.lower())
                and (not wanted or names.get(r["country_code"], "") in wanted or (r["country_code"] or "").lower() in wanted)]
        if not rows:
            raise ValueError("No place of Detour's is in that region or those countries.")
    # The curated cities are fetched when they are not kept yet. The airport places are only used when their weather is already kept
    # (python -m server.climate --all keeps it): fetching a thousand grid cells would take minutes inside one chat message.
    fetched = [r for r in rows if r["is_destination"]]
    answers = climate.many(conn, [(r["lat"], r["lon"]) for r in fetched]) + \
        climate.many(conn, [(r["lat"], r["lon"]) for r in rows[len(fetched):]], fetch_missing=False)
    items, missing = [], 0
    for index, (r, a) in enumerate(zip(rows, answers)):
        if not a:
            missing += 1 if index < len(fetched) else 0     # an airport place without kept weather is simply not a candidate
            continue
        m = a["months"][month - 1]
        if (low is not None and _avg(m) < low) or (high is not None and _avg(m) > high):
            continue
        items.append({"name": r["name"], "country": _country_name(conn, r["country_code"]), "country_code": r["country_code"], "wiki": r["wiki"],
                      "avg": _avg(m), "high": m["high"], "low": m["low"], "rain_mm": m["rain_mm"]})
    if missing == len(fetched) and not items:
        raise _climate_down("no answer for any place")
    if dry:
        items.sort(key=lambda i: (i["rain_mm"], -i["avg"]))
    elif low is not None and high is not None:
        middle = (low + high) / 2
        items.sort(key=lambda i: (abs(i["avg"] - middle), i["rain_mm"]))
    else:
        items.sort(key=lambda i: (-i["avg"], i["rain_mm"]))
    items = items[:limit]
    bits = [f"{int(low) if low == int(low) else low} to {int(high) if high == int(high) else high} degrees on an average day" if low is not None and high is not None
            else f"at least {int(low)} degrees on an average day" if low is not None else f"at most {int(high)} degrees on an average day" if high is not None else "",
            "driest first" if dry else ""]
    if region:
        bits.insert(0, f"in {region}")
    what = ", ".join(b for b in bits if b)
    if not items:
        return ({"month": climate.MONTH_NAMES[month - 1], "places": [], "note": "No place of Detour's has that weather in that month. Offer a wider range or another month."}, None)
    summary = {"month": climate.MONTH_NAMES[month - 1], "typical_weather_not_a_forecast": True, "source": climate.SOURCE, "criteria": what or "all places",
               "places": [{"name": i["name"], "country": i["country"], "daily_average_c": i["avg"], "rain_mm": i["rain_mm"]} for i in items],
               **({"places_without_data": missing} if missing else {}),
               "note": "The app shows these as a card. Say in a sentence which one stands out and why; do not list them. Offer prices, pictures or an itinerary next."}
    card = {"type": "climate_picks", "month": month, "month_name": climate.MONTH_NAMES[month - 1], "what": what, "items": items, "source": climate.SOURCE, "left_out": missing}
    return summary, card


def clean_itineraries(raw):
    """The saved itineraries the page sent, cleaned, newest first (at most three). Anything that is not a whole itinerary is left out."""
    out = []
    for d in raw if isinstance(raw, list) else []:
        try:
            out.append(itinerary_doc.clean_document(d))
        except (ValueError, TypeError, KeyError, AttributeError):
            continue
        if len(out) >= MAX_ITINERARIES:
            break
    return out


def _edit_itinerary(conn, args, people, said=None, today=None, itins=None):
    if not itins:
        raise ValueError("The person has no saved itinerary to change. Offer to make one with plan_itinerary: they save it with the button on its card, and then you can change it.")
    wanted = _plain(args.get("itinerary_id"), 80)
    doc = next((d for d in itins if d["id"] == wanted), None) if wanted else itins[0]
    if doc is None:
        raise ValueError(f"There is no saved itinerary with the id {wanted!r}. Saved ones: " + "; ".join(f"{d['id']} ({d['title']})" for d in itins) + ".")
    request = _plain(args.get("request"), 500)
    if not request:
        raise ValueError("Say what to change, in the person's words.")
    day = args.get("day")
    focus = day if isinstance(day, int) and not isinstance(day, bool) and 1 <= day <= len(doc["days"]) else None
    try:
        got = itinerary_chat.reply(doc, [{"role": "user", "text": request}], focus, call=ITIN_CALL)
    except ai_content.AiError as err:
        raise ValueError(f"The itinerary editor is not available right now ({err.message}). Tell the person in a few words.")
    proposal = got.get("proposal")
    if not proposal:
        return ({"nothing_changed": True, "editor_says": got["say"], "options": got.get("suggestions") or [],
                 "note": "No change was proposed. If the editor asked something, put that question to the person in your own words."}, None)
    card = {"type": "itin_edit", "id": doc["id"], "title": doc["title"], "rev": doc["rev"], "summary": proposal["summary"], "ops": proposal["ops"], "auto": proposal["auto"] is True,
            "say": got["say"]}
    summary = {"proposal": proposal["summary"], "changes": len(proposal["ops"]), "itinerary": doc["title"],
               "note": ("The app makes this small change at once and shows Undo." if card["auto"] else "The app shows it with Accept and Not now buttons: nothing is changed until the person presses Accept.")
                       + " Say in one sentence what you propose; never say it was already done unless it is the small kind made at once."}
    return summary, card


# ---------------------------------------------------------------- research: what people do, and the travel days between cities

WEB_SEARCHES = 5            # web searches the model may make for one message


def web_search_on():
    return os.environ.get("DETOUR_AI_WEB_SEARCH", "on").strip().lower() not in ("off", "0", "no", "false")


WEB_SEARCH_TOOL = {"type": "web_search_20260318", "name": "web_search", "max_uses": WEB_SEARCHES}
_RESEARCH_KINDS = ("day trip", "road trip", "overnight", "weekend", "stopover")
_VERDICTS = ("worth it", "only with more nights", "skip")


def web_sources(content, into):
    """Adds {url: title} for every page the web search returned (or a citation names) in an answer's blocks."""
    for b in content:
        found = []
        if b.get("type") == "web_search_tool_result" and isinstance(b.get("content"), list):
            found = [r for r in b["content"] if isinstance(r, dict)]
        elif b.get("type") == "text" and isinstance(b.get("citations"), list):
            found = [c for c in b["citations"] if isinstance(c, dict)]
        for r in found:
            url = str(r.get("url") or "")
            if re.match(r"https://[^\s<>\"']+$", url) and len(url) <= 400:
                into.setdefault(url, _plain(r.get("title") or "", 120) or url)
    return into


def _site(url):
    host = re.sub(r"^https://(www\.)?", "", url).split("/")[0]
    return host[:60]


def _research_text(value, limit, allowed):
    text = tidy(_plain(value, limit * 2))[:limit].strip()
    return without_unsupported(text, allowed) if text else ""


def research_notes(args, sources, allowed=frozenset()):
    """The research card the model shows from what it found on the web: how long people stay, the classic route, findings with their
    sources, nearby trips and whether another city is worth adding. A source must be a page the web search returned in this message."""
    if not isinstance(args, dict):
        raise ValueError("The tool's input must be an object.")
    place = tidy(_plain(args.get("place"), 80))
    if not place:
        raise ValueError("Say which place or trip the research is about (place).")
    card = {"type": "research", "place": place}
    stay = args.get("stay") if isinstance(args.get("stay"), dict) else {}
    days = tidy(_plain(stay.get("days"), 30))
    if days:
        card["stay"] = {"days": days, "why": _research_text(stay.get("why"), 220, allowed)}
    route = _research_text(args.get("route"), 200, allowed)
    if route:
        card["route"] = route
    findings = []
    for f in (args.get("findings") if isinstance(args.get("findings"), list) else [])[:5]:
        if not isinstance(f, dict):
            continue
        text = _research_text(f.get("text"), 260, allowed)
        if not text:
            continue
        item = {"title": tidy(_plain(f.get("title"), 60)), "text": text}
        url = str(f.get("source") or "")
        if url in sources:
            item["source"] = {"url": url, "title": sources[url], "site": _site(url)}
        findings.append(item)
    if findings:
        card["findings"] = findings
    nearby = []
    for n in (args.get("nearby") if isinstance(args.get("nearby"), list) else [])[:4]:
        if not isinstance(n, dict) or not tidy(_plain(n.get("name"), 60)):
            continue
        kind = n.get("kind") if n.get("kind") in _RESEARCH_KINDS else "day trip"
        nearby.append({"name": tidy(_plain(n.get("name"), 60)), "kind": kind, "how": tidy(_plain(n.get("how"), 60)),
                       "why": _research_text(n.get("why"), 140, allowed)})
    if nearby:
        card["nearby"] = nearby
    add = args.get("add_city") if isinstance(args.get("add_city"), dict) else {}
    if tidy(_plain(add.get("city"), 60)) and add.get("verdict") in _VERDICTS:
        card["add_city"] = {"city": tidy(_plain(add.get("city"), 60)), "verdict": add["verdict"], "why": _research_text(add.get("why"), 220, allowed)}
    if len(card) <= 2:
        raise ValueError("Nothing to show: give at least the stay, the route, a finding or a nearby trip.")
    listed = {f["source"]["url"] for f in findings if f.get("source")}
    extra = [u for u in (args.get("sources") if isinstance(args.get("sources"), list) else []) if u in sources and u not in listed]
    card["sources"] = [{"url": u, "title": sources[u], "site": _site(u)} for u in ([f["source"]["url"] for f in findings if f.get("source")] + extra)[:6]]
    card["basis"] = "web" if card["sources"] else "knowledge"
    summary = {"shown": "a research card", "sources": len(card["sources"]),
               "note": "The card holds the detail: do not repeat it. Say in one or two sentences what matters most for their plan and offer the next step."}
    if not card["sources"]:
        summary["note"] += " No source was a page your web search returned, so the card says it is from general knowledge."
    return summary, card



def _compare_legs(conn, args, people, said=None, today=None, search=None):
    """A travel day between two places: live one-way flights to each option (Phuket or Koh Samui), cheapest and fastest of each."""
    today = today or date.today()
    start = dict(_city(conn, args.get("from")))
    day = _day(args.get("day"), "day")
    if day < today:
        raise ValueError("Pick a travel day in the future.")
    raw = args.get("options")
    if not isinstance(raw, list) or len(raw) < 1:
        raise ValueError("Give the places to compare in options (two to four).")
    options = []
    for o in raw[:MAX_LEGS]:
        o = o if isinstance(o, dict) else {"to": o}
        place = dict(_city(conn, o.get("to")))
        if place["id"] == start["id"] or any(x["place"]["id"] == place["id"] for x in options):
            continue
        options.append({"place": place, "note": tidy(_plain(o.get("note"), 120))})
    if not options:
        raise ValueError("Each option must be a different place from where the day starts.")
    jobs = [(airports.place_airports(conn, start), airports.place_airports(conn, o["place"]), day, None) for o in options]
    answers = live_many(conn, jobs, search)
    items, failed = [], None
    for o, found in zip(options, answers):
        place = o["place"]
        km = None
        if start.get("lat") is not None and place.get("lat") is not None:
            km = round(geo.km_between((start["lat"], start["lon"]), (place["lat"], place["lon"])))
        item = {"name": place["name"], "country": _country_name(conn, place.get("country_code")) if place.get("country_code") else "",
                "wiki": place.get("wiki"), "note": o["note"], "km": km, "options": 0}
        if isinstance(found, live.LiveError) or not found:
            failed = found or failed
            items.append(item)
            continue
        flights = found["options"][:8]
        item["options"] = len(flights)
        item["google_url"] = found.get("google_url")
        if flights:
            pick = lambda f: {"price": f["price"], "carrier": f["carrier"], "stops": f["stops"], "minutes": f["minutes"], "depart": f["depart"],
                              "arrive": f["arrive"], "google_url": gflights.option_url(f, day, None, 1) or found.get("google_url")}
            item["cheapest"] = pick(min(flights, key=lambda f: (f["price"], f["minutes"])))
            item["fastest"] = pick(min(flights, key=lambda f: (f["minutes"], f["price"])))
            item["direct"] = sum(1 for f in flights if not f["stops"])
        items.append(item)
    if not any(i.get("cheapest") for i in items):
        if isinstance(failed, live.LiveError):
            raise _search_failed(failed, "live flight")
        raise ValueError("Google returned no flights for that day to any of those places. Say so and suggest another day or the way by land or sea.")
    best = min((i for i in items if i.get("cheapest")), key=lambda i: i["cheapest"]["price"] + i["cheapest"]["minutes"] / 60 * 4)
    best["best"] = True
    card = {"type": "legs", "origin": start["name"], "day": day.isoformat(), "items": items}
    summary = {"from": start["name"], "day": day.isoformat(), "per": "one adult, one way, euros, live from Google Flights",
               "options": [{"to": i["name"], "note": i["note"] or None, "km": i["km"],
                            "cheapest_eur": i["cheapest"]["price"] if i.get("cheapest") else None,
                            "cheapest_hours": round(i["cheapest"]["minutes"] / 60, 1) if i.get("cheapest") else None,
                            "fastest_hours": round(i["fastest"]["minutes"] / 60, 1) if i.get("fastest") else None,
                            "direct_flights": i.get("direct", 0), "flights_found": i["options"]} for i in items],
               "best_value": best["name"],
               "note": "Shown as a card. Say which way you recommend for that day and why in one or two sentences: the price, the time, and what "
                       "the note adds (a ferry or a transfer). Do not list the flights or write clock times."}
    return summary, card


_RUN = {"edit_itinerary": _edit_itinerary, "climate": _climate, "climate_picks": _climate_picks, "find_hotels": _find_hotels, "find_restaurants": _find_restaurants, "live_flights": _live_flights, "flight_dates": _flight_dates, "meet_halfway": _meet_halfway, "open_in_app": _open_in_app, "trip_next": _trip_next, "public_holidays": _public_holidays, "show_pictures": _show_pictures, "compare_trips": _compare_trips, "plan_itinerary": _plan_itinerary, "find_destinations": _find_destinations, "price_trip": _price_trip, "check_visa": _check_visa, "find_layover": _find_layover, "compare_legs": _compare_legs}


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


def run_tool(conn, name, args, people, said=None, today=None, itins=None):
    """One tool for the model: (what the model is told, the card for the page or None). ValueError says why it cannot be done."""
    if name not in _RUN:
        raise ValueError(f"There is no tool called {name}.")
    if not isinstance(args, dict):
        raise ValueError("The tool's input must be an object.")
    if name == "edit_itinerary":
        return _edit_itinerary(conn, args, people, said, today, itins=itins)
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
    """The answer as plain sentences: no markup, links, headings or airport codes after city names ("Brazzaville (BZV)" is Brazzaville)."""
    text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", text or "")
    text = re.sub(r"(?<=[A-Za-z\u00c0-\u024f.])\s*\((?:[A-Z]{3})(?:[,/ ]+[A-Z]{3})*\)", "", text)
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

CARD_TOOLS = ("compare_legs", "find_destinations", "price_trip", "compare_trips", "plan_itinerary", "check_visa", "find_layover", "show_pictures", "find_hotels", "find_restaurants", "live_flights", "meet_halfway", "climate", "climate_picks", "edit_itinerary")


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

def answer_text(content):
    """The words of an answer: its text blocks after the last web search result (what came before was "let me look that up")."""
    last = max((i for i, b in enumerate(content) if b.get("type") in ("web_search_tool_result", "server_tool_use")), default=-1)
    return "".join(b.get("text", "") for b in content[last + 1:] if b.get("type") == "text")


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


def reply(conn, messages, travellers=None, call=None, today=None, itineraries=None, units=None):
    """The planner's answer to the conversation: {say, cards}. `messages` is [{role, text}] ending with the person; `travellers` is
    [{name, origin, passports}]. ValueError for a request that is not right; ai_content's errors when the service fails."""
    turns = history(messages)
    people, unknown = resolve_people(conn, clean_travellers(travellers))
    itins = clean_itineraries(itineraries)
    if not POPULAR_CITIES:
        POPULAR_CITIES.update(popular_cities(conn))
    system = system_prompt(people, unknown, today, [r["name"] for r in conn.execute("SELECT name FROM places WHERE is_destination = 1 ORDER BY name")], itins,
                           pool_size=conn.execute(f"SELECT COUNT(*) AS n FROM places WHERE {airports.POOL}").fetchone()["n"])
    units = units if isinstance(units, dict) else {}
    if units.get("temp") == "F" or units.get("dist") == "mi":
        system += ("\nThe person reads temperatures in " + ("degrees Fahrenheit" if units.get("temp") == "F" else "degrees Celsius")
                   + " and distances in " + ("miles" if units.get("dist") == "mi" else "kilometres")
                   + ": the tools give Celsius and kilometres, so convert when you write them (F = C x 9/5 + 32, miles = km x 0.62).")
    call = call or ai_content.anthropic_turn
    convo = [{"role": t["role"], "content": t["text"]} for t in turns]
    allowed = set()
    for t in turns:
        if t["role"] == "user":
            numbers_in(t["text"], allowed)
    said = [t["text"] for t in turns if t["role"] == "user"]
    cards, seen, corrected, choices, carded = [], set(), False, [], False
    tools = TOOLS + ([WEB_SEARCH_TOOL] if web_search_on() else [])
    sources, container = {}, None          # the pages the web search returned in this message; the server's container for its searches
    spoken, nudged = "", False             # what the model wrote beside its tool calls, and whether it was asked once to write something
    started = time.monotonic()
    for _ in range(MAX_ROUNDS):
        left = TOTAL_SECONDS - (time.monotonic() - started)
        if left < 5:
            break
        extra = {"container": container} if container else {}
        try:
            data = call(convo, tools, system, timeout=min(STEP_SECONDS, left), max_tokens=8000, model_name=planner_model(), effort=planner_effort(), **extra)
        except ai_content.Refused as err:
            if WEB_SEARCH_TOOL not in tools or "web" not in str(err).lower():
                raise
            tools = TOOLS                  # web search is not allowed for this account: plan without it
            continue
        content = [b for b in (data.get("content") or []) if isinstance(b, dict)]
        web_sources(content, sources)
        if isinstance(data.get("container"), dict) and data["container"].get("id"):
            container = data["container"]["id"]
        if data.get("stop_reason") == "pause_turn":
            convo.append({"role": "assistant", "content": content})       # the server paused its searches: sending it back resumes them
            continue
        uses = [b for b in content if b.get("type") == "tool_use"]
        if uses:
            convo.append({"role": "assistant", "content": content})       # unchanged, thinking blocks included
            beside = tidy(answer_text(content))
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
                if use.get("name") == "research_notes":
                    try:
                        summary, card = research_notes(use.get("input"), sources, allowed)
                        if len(cards) < MAX_CARDS:
                            cards.append(card)
                        results.append({"type": "tool_result", "tool_use_id": use.get("id"), "content": json.dumps(summary, separators=(",", ":"))})
                    except ValueError as err:
                        results.append({"type": "tool_result", "tool_use_id": use.get("id"), "content": str(err), "is_error": True})
                    continue
                if use.get("name") in CARD_TOOLS and carded:
                    results.append({"type": "tool_result", "tool_use_id": use.get("id"), "content": "One card per message: do this in your next message, after the person has answered.", "is_error": True})
                    continue
                try:
                    summary, card = run_tool(conn, use.get("name"), use.get("input"), people, said=said, today=today, itins=itins)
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
        text = tidy(answer_text(content)) or spoken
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
    # Out of time or rounds: what was found is still worth showing, with whatever the model said beside it
    if cards or spoken:
        return {"say": spoken or "Here is what I found so far. Ask me to look further if you want more.", "cards": cards,
                "choices": clean_choices(choices, allowed)}
    raise Busy("That took me longer than I can wait. Ask again, or split it into two questions.")

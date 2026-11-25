/* The live check for one stop in Find me a layover.

   The map shows approximate prices from the fare cache: free, good for choosing a stop. This window is for the stop a person
   has chosen. It asks the server for the real flights on Google Flights, one search for each flight (two in all), and
   a third one only when the person asks to compare with the direct flight. The server keeps an answer for a few minutes,
   so opening the window again straight away costs nothing. */

let stopBox = null;

function closeStopFlights() {
  if (stopBox) {
    stopBox.remove();
    stopBox = null;
    document.removeEventListener('keydown', stopKeys);
  }
}

function stopKeys(event) {
  if (event.key === 'Escape') closeStopFlights();
}

const STOP_SHOWN = 5;   // the cheapest few of each flight; the rest are one click away on Google Flights

// The dates the two flights are searched on. Without a usable date, a day about a month ahead is used and the window says so.
function stopDates(depart, nights) {
  const today = isoDay(new Date());
  const fellBack = !depart || depart <= today;
  const first = fellBack ? isoDay(addDays(new Date(), 30)) : depart;
  return { first, second: isoDay(addDays(parseIso(first), nights)), fellBack };
}

const STOP_PROBLEMS = {
  not_configured: 'Live prices are not switched on on this server yet.',
  budget: 'Live prices are paused until next month.',
  rate: 'Too many live searches from this connection just now. Try again in a while.',
};

function stopOptionCard(o) {
  const card = el('article');
  card.className = `fl-card${o.google_url ? ' is-link' : ''}`;
  const main = el('div');
  main.className = 'fl-main';
  if (o.google_url) {
    main.tabIndex = 0;
    main.setAttribute('role', 'link');
    main.setAttribute('aria-label', `${o.carrier}, ${money(o.price)}: open on Google Flights`);
    main.addEventListener('click', () => window.open(o.google_url, '_blank', 'noopener'));
    main.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        main.click();
      }
    });
  }

  const number = (o.segments[0] || {}).number;
  const info = carrierInfo(o.carrier, number);
  const airline = el('div');
  airline.className = 'fl-airline';
  const badge = el('span', info.code);
  badge.className = 'fl-badge';
  badge.style.background = info.colour;
  const words = el('div');
  words.append(el('strong', o.carrier), el('span', o.segments.map((s) => s.number).filter(Boolean).join(' · ')));
  airline.append(badge, words);

  const legs = el('div');
  legs.className = 'fl-legs';
  legs.appendChild(legLine({
    depart: o.depart, arrive: o.arrive, minutes: o.minutes, stops: o.stops, hubs: o.hubs,
    segments: o.segments.map((s) => ({ from: s.from, to: s.to, depart: s.depart, arrive: s.arrive, number: s.number, airline: s.airline, length: s.length, layover: s.layover })),
  }, 'One way'));

  const price = el('div');
  price.className = 'fl-price';
  price.append(flipPrice(o.price, true), el('small', 'per person'));
  if (o.google_url) price.appendChild(Object.assign(el('small', 'Open on Google Flights ↗'), { className: 'fl-out' }));

  main.append(airline, legs, price);
  card.appendChild(main);
  return card;
}

// One flight of the trip: a heading and, below it, a loader, the cheapest options or what went wrong
function stopLegBlock(leg, onRetry) {
  const block = el('section');
  block.className = 'sfl-leg';
  const head = el('div');
  head.className = 'sfl-leg-head';
  head.append(el('h4', `${leg.from} to ${leg.to}`), el('span', shortDate(leg.date)));
  const body = el('div');
  body.className = 'sfl-leg-body';
  block.append(head, body);

  leg.show = () => {
    if (leg.status === 'loading') {
      const box = el('div');
      box.className = 'sfl-loading';
      box.setAttribute('role', 'status');
      const spinner = el('i');
      spinner.className = 'fl-spinner';
      box.append(spinner, el('span', 'Checking live prices. This can take up to half a minute.'));
      body.replaceChildren(box);
    } else if (leg.status === 'error') {
      const box = el('div');
      box.className = 'sfl-problem';
      box.appendChild(el('p', STOP_PROBLEMS[leg.problem.code] || (leg.problem.message || 'The live search did not work just now.')));
      if (!STOP_PROBLEMS[leg.problem.code]) {
        const retry = el('button', 'Try again');
        retry.type = 'button';
        retry.className = 'pill';
        retry.addEventListener('click', onRetry);
        box.appendChild(retry);
      }
      body.replaceChildren(box);
    } else {
      const options = leg.data.options.slice().sort((a, b) => a.price - b.price);
      if (!options.length) {
        body.replaceChildren(Object.assign(el('p', 'Google Flights shows no flights for this day.'), { className: 'sfl-problem' }));
        return;
      }
      const nodes = options.slice(0, STOP_SHOWN).map(stopOptionCard);
      const more = options.length - STOP_SHOWN;
      const foot = el('p');
      foot.className = 'sfl-more';
      const at = new Date(leg.data.checked_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
      foot.textContent = `${more > 0 ? `${more} more on Google Flights. ` : ''}Live from Google Flights, checked at ${at}.`;
      body.replaceChildren(...nodes, foot);
    }
  };
  return block;
}

// options: { origin, stop, dest, nights, depart, adults, approx: { flights, direct, stay } }, with place names; depart is 'YYYY-MM-DD' or ''
function openStopFlights(options) {
  closeStopFlights();
  const { origin, stop, dest, nights, adults = 1, approx } = options;
  const dates = stopDates(options.depart, nights);
  const legs = {
    first: { from: origin, to: stop, date: dates.first, status: 'loading' },
    second: { from: stop, to: dest, date: dates.second, status: 'loading' },
    direct: null,
  };
  const cheapest = (leg) => {
    if (!leg || leg.status !== 'done' || !leg.data.options.length) return null;
    return Math.min(...leg.data.options.map((o) => o.price));
  };

  const overlay = el('div');
  overlay.className = 'itin-overlay';
  const box = el('div');
  box.className = 'sfl';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', `Book flights through ${stop}`);

  const head = el('div');
  head.className = 'itin-head';
  const titles = el('div');
  titles.append(el('h3', `Book flights through ${stop}`),
    el('p', `${origin} → ${stop} → ${dest} · ${nights ? `${nights} night${nights === 1 ? '' : 's'} in ${stop}` : 'a same-day change'} · live prices, one adult`));
  const close = el('button', '×');
  close.type = 'button';
  close.className = 'itin-close';
  close.setAttribute('aria-label', 'Close');
  close.addEventListener('click', closeStopFlights);
  head.append(titles, close);

  const body = el('div');
  body.className = 'sfl-body';
  if (dates.fellBack) {
    body.appendChild(Object.assign(el('p', `You have not picked dates yet, so these are for ${shortDate(dates.first)}. Pick your dates on the search bar and search again to check yours.`), { className: 'sfl-note' }));
  }
  const summary = el('div');
  summary.className = 'sfl-summary';
  summary.hidden = true;
  const directSlot = el('div');
  directSlot.className = 'sfl-direct';

  async function run(leg) {
    leg.status = 'loading';
    leg.show();
    const result = await loadLiveFlights(leg.from, leg.to, leg.date, null, adults);
    if (!overlay.isConnected) return;   // the window was closed meanwhile
    if (result.ok) {
      leg.status = 'done';
      leg.data = result.data;
    } else {
      leg.status = 'error';
      leg.problem = result;
    }
    leg.show();
    refresh();
  }

  const blocks = ['first', 'second'].map((key) => {
    const block = stopLegBlock(legs[key], () => run(legs[key]));
    return block;
  });

  // The real total, set against the approximate one on the map, and the direct flight to compare with
  function refresh() {
    const a = cheapest(legs.first);
    const b = cheapest(legs.second);
    const lines = [];
    if (a !== null && b !== null) {
      const real = a + b;
      const gap = real - approx.flights;
      lines.push(['Both flights, cheapest of each', money(real), 'is-total']);
      lines.push([`The map said about ${money(approx.flights)}`, gap === 0 ? 'the same' : `${gap > 0 ? '+' : '−'}${money(Math.abs(gap))} in real life`, '']);
      if (approx.nights > 0) lines.push([`${approx.nights} night${approx.nights === 1 ? '' : 's'} in ${stop}: stay, food and transport`, `about ${money(approx.stay)}`, 'is-estimate']);
    } else if (legs.first.status !== 'loading' && legs.second.status !== 'loading') {
      lines.push(['There is no real total for both flights yet', '', '']);
    }
    summary.hidden = !lines.length;
    summary.replaceChildren(...lines.map(([label, value, tone]) => {
      const row = el('div');
      row.className = `sfl-row ${tone}`.trim();
      row.append(el('span', label), el('strong', value));
      return row;
    }));
    drawDirect(a !== null && b !== null ? a + b : null);
  }

  function drawDirect(throughStop) {
    const parts = [];
    if (!legs.direct) {
      if (throughStop === null) { directSlot.replaceChildren(); return; }
      const button = el('button', `Compare with the direct flight, ${origin} to ${dest}`);
      button.type = 'button';
      button.className = 'pill';
      button.addEventListener('click', () => {
        legs.direct = { from: origin, to: dest, date: dates.first, status: 'loading' };
        legs.directBlock = stopLegBlock(legs.direct, () => run(legs.direct));
        drawDirect(throughStop);
        run(legs.direct);
      });
      parts.push(button, Object.assign(el('small', 'Checks the direct flight live too, so the comparison is fair. The map’s direct price is the cheapest found in recent weeks.'), { className: 'sfl-more' }));
    } else {
      parts.push(legs.directBlock);
      const direct = cheapest(legs.direct);
      if (direct !== null && throughStop !== null) {
        const gap = throughStop - direct;
        const row = el('div');
        row.className = 'sfl-row is-total';
        row.append(
          el('span', gap === 0 ? 'Through the stop costs the same as flying direct' : `Through ${stop} is ${money(Math.abs(gap))} ${gap > 0 ? 'more' : 'less'} than flying direct (${money(direct)}), before the nights there`),
          el('strong', `${gap > 0 ? '+' : gap < 0 ? '−' : ''}${money(Math.abs(gap))}`)
        );
        parts.push(row);
      }
    }
    directSlot.replaceChildren(...parts);
  }

  body.append(...blocks, summary, directSlot);
  box.append(head, body);
  overlay.appendChild(box);
  overlay.addEventListener('click', (event) => { if (event.target === overlay) closeStopFlights(); });
  document.body.appendChild(overlay);
  stopBox = overlay;
  document.addEventListener('keydown', stopKeys);
  close.focus();
  run(legs.first);
  run(legs.second);
}

// The button on a stop's card. options is a function, read when the button is clicked, so it uses the search that is on screen.
function stopFlightsButton(options, stopName) {
  const button = el('button');
  button.type = 'button';
  button.className = 'itin-btn is-solid';
  button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11l18-7-7 18-3-8z"/></svg>';
  button.appendChild(el('span', `Book flights through ${stopName}`));
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    openStopFlights(options());
  });
  return button;
}

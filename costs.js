/* Trip cost: what one person spends on a trip, line by line, each line saying how sure it is.
   The numbers come from the server (POST /api/trip-cost, server/costs.py). This file only asks for them and draws them. */

// One night on the ground for one person: the stay, plus food and local transport.
// Fares from the offline mock have no food or transport, so those count as nothing there.
function nightlyAllIn(fare) {
  return fare.stay + (fare.food || 0) + (fare.transport || 0);
}

// What food and local transport add to a stay of this many nights (null for a one-way trip)
function extrasFor(fare, nights) {
  return nights ? nights * (((fare && fare.food) || 0) + ((fare && fare.transport) || 0)) : null;
}

// How sure each kind of line is: the label on the chip and what it means.
const COST_BASIS = {
  live: ['Live', 'A live price from Google Flights.'],
  cached: ['Cached', 'A real ticket price seen in recent searches. It can be a little old and is not for your exact dates.'],
  estimate: ['Estimate', 'Worked out by Detour from the destination\'s price level. Nobody quoted this price.'],
  published: ['Published fee', 'The fee published by the government.'],
  none: ['Free', 'Nothing to pay.'],
  unknown: ['Not priced', 'Left out of the total.'],
};

/* Asks the server for the breakdown of a trip.
   stops: [{ name, nights }]; flight: { eur, basis, source?, checked_at?, detail? } per person, or null;
   travellers: [{ name, passports: [country names], origin }]. Never throws: the data, or null. */
async function loadTripCost(stops, flight, travellers = []) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch('/api/trip-cost', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stops, flight, travellers }),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    return await response.json();
  } catch (error) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// The same question asked twice (a sort tab, a star) is answered from memory; a failed answer is asked again next time
const costMemo = new Map();
function loadTripCostOnce(stops, flight, travellers = []) {
  const key = JSON.stringify([stops, flight, travellers]);
  if (!costMemo.has(key)) {
    costMemo.set(key, loadTripCost(stops, flight, travellers).then((data) => {
      if (!data) costMemo.delete(key);
      return data;
    }));
  }
  return costMemo.get(key);
}

function costChip(basis, title) {
  const [label, meaning] = COST_BASIS[basis] || COST_BASIS.unknown;
  const chip = el('span', label);
  chip.className = `cost-chip is-${basis}`;
  chip.title = title ? `${meaning} ${title}` : meaning;
  return chip;
}

// A short "checked 24 Nov" for a timestamp or a day
function costWhen(value) {
  const when = new Date(value);
  if (Number.isNaN(when.getTime())) return '';
  return when.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

// The card for one breakdown. `data` is the server's answer; `note` is an optional extra line under the total.
function costBreakdownCard(data, note = '') {
  const card = el('section');
  card.className = 'cost-card';
  card.appendChild(el('h3', 'What it costs, per person'));

  const list = el('ul');
  list.className = 'cost-lines';
  data.lines.forEach((line) => {
    const item = el('li');
    item.className = `cost-line is-${line.basis}`;
    const what = el('div');
    what.className = 'cost-what';
    what.append(el('strong', line.label), el('small', line.detail || ''));
    const when = line.checked_at ? ` Seen ${costWhen(line.checked_at)}.` : '';
    const amount = el('span', line.eur === null ? '—' : money(line.eur));
    amount.className = 'cost-amount';
    item.append(what, costChip(line.basis, `${line.source || ''}${when}`.trim()), amount);
    list.appendChild(item);
  });
  card.appendChild(list);

  const total = el('div');
  total.className = 'cost-total';
  total.append(el('span', data.complete ? 'Total per person' : 'Total per person, so far'), el('strong', money(data.total_eur)));
  card.appendChild(total);

  if (data.unpriced.length) {
    card.appendChild(Object.assign(el('p', `Not in the total yet: ${data.unpriced.join(', ')}.`), { className: 'cost-warn' }));
  }
  if (note) card.appendChild(Object.assign(el('p', note), { className: 'cost-note' }));

  // Each traveller's own visa, with the page the fee came from
  const visaRows = data.travellers.filter((t) => t.items.some((i) => i.status && i.basis !== 'none'));
  if (visaRows.length) {
    const visas = el('div');
    visas.className = 'cost-visas';
    visas.appendChild(el('h4', 'Visa fees, by traveller'));
    const visaList = el('ul');
    data.travellers.forEach((t) => {
      t.items.forEach((i) => {
        const row = el('li');
        const text = `${t.name || 'Traveller'} · ${i.place}: ${i.label}${i.basis === 'published' ? `, ${money(i.eur)}` : ''}`;
        row.appendChild(el('span', text));
        if (i.source) {
          const link = el('a', `${i.currency} ${i.amount.toLocaleString('en-GB')}, checked ${costWhen(i.checked)}`);
          link.href = i.source;
          link.target = '_blank';
          link.rel = 'noopener';
          link.title = `${i.detail}. Checked with ${i.checked_with}.`;
          row.appendChild(link);
        } else if (i.basis === 'unknown') {
          row.appendChild(el('small', i.detail));
        }
        visaList.appendChild(row);
      });
    });
    visas.appendChild(visaList);
    visas.appendChild(Object.assign(el('p', 'Fees change. Check with the embassy before you pay.'), { className: 'cost-note' }));
    card.appendChild(visas);
  }

  card.appendChild(Object.assign(el('p', data.notes[0]), { className: 'cost-note' }));
  return card;
}

/* A card that fills in once the server answers. `ask` returns the promise of the data (or null);
   if the page has moved on by then, nothing is drawn. */
function costBreakdownSlot(ask, note = '') {
  const slot = el('div');
  slot.className = 'cost-slot';
  const waiting = el('section');
  waiting.className = 'cost-card is-waiting';
  waiting.setAttribute('role', 'status');
  waiting.append(Object.assign(el('i'), { className: 'fl-spinner' }), el('span', 'Working out the cost of the whole trip…'));
  slot.appendChild(waiting);
  ask().then((data) => {
    if (!slot.isConnected) return;
    if (!data) {
      slot.replaceChildren(Object.assign(el('p', 'Could not work out the full cost just now. The prices above still stand.'), { className: 'cost-note' }));
      return;
    }
    slot.replaceChildren(costBreakdownCard(data, note));
  });
  return slot;
}

import { useSyncExternalStore } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { IconBell, IconSpark } from '../components/Icons';
import { useAccount } from '../lib/account';
import { changeMail, dayLabel, mailOn, ReminderKind, remindersOf, subscribeMail } from '../lib/reminders';
import { MONTHS } from '../lib/dates';
import { AiTip, Trip, useTrips } from '../lib/trips';
import { basisOf, likedFor } from '../lib/vision';
import { PickCard } from './Picks';
import { TodoList } from './Todo';
import { TripContext } from './TripLayout';
import { useTripAi } from './useTripAi';

const TIP_LOOK: Record<string, { label: string; bg: string; ink: string }> = {
  money: { label: 'Money', bg: '#eaf4ec', ink: '#2f6b44' },
  transport: { label: 'Getting around', bg: '#eef0fb', ink: '#3a4790' },
  culture: { label: 'Customs', bg: '#f6eefb', ink: '#6b3f8f' },
  food: { label: 'Food', bg: '#fdebe3', ink: '#a6421f' },
  weather: { label: 'Weather', bg: '#e8f3f8', ink: '#2c6a86' },
  booking: { label: 'Book ahead', bg: '#fff3d6', ink: '#8a5a00' },
  safety: { label: 'Safety', bg: '#fbe9e9', ink: '#9b2c2c' },
  packing: { label: 'Packing', bg: '#f1efe8', ink: '#5c574d' },
};

/** For you: what the AI recommends for this trip (things to do it does not have yet, tips for that place at that time) and the
    to do list of what is left to sort. */
export default function ForYou() {
  const { trip } = useOutletContext<TripContext>();
  const liked = likedFor(useTrips(), trip);
  const ai = useTripAi(trip, 'advice', liked, basisOf(liked, trip), !!trip.destination);
  const where = trip.destination?.name || trip.title;
  const month = trip.dates ? MONTHS[Number(trip.dates.start.slice(5, 7)) - 1] : '';
  const tips: (AiTip & { guide?: boolean })[] = [
    ...(trip.ai?.advice?.tips || []),
    ...(trip.schedule?.tips || []).map((t) => ({ kind: 'culture', title: t.stop, text: t.text, guide: true })),
  ];
  const picks = trip.ai?.advice?.picks || [];
  return (
    <div className="fy">
      <div className="fy-head">
        <span className="ai-ico big" aria-hidden="true"><IconSpark size={20} /></span>
        <span><b className="serif">For you</b><small>Picks and tips for {where}{month ? ` in ${month}` : ''}, and what's left to sort</small></span>
      </div>

      {ai.asking && <p className="planning small" aria-live="polite"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Thinking about {where}{month ? ` in ${month}` : ''}…</p>}
      {ai.error && <p className="small vbt-err" role="alert">{ai.error} <button className="link-btn" onClick={ai.ask}>Try again</button></p>}

      {picks.length > 0 && (
        <section className="fy-sec">
          <h2 className="vbt-h serif">Recommended<small>Not in your trip yet</small></h2>
          <div className="pk-row">{picks.map((p) => <PickCard key={p.name} trip={trip} pick={p} via="Recommended by the AI" />)}</div>
        </section>
      )}

      <ComingUp trip={trip} />

      <section className="fy-sec">
        <TodoList trip={trip} />
      </section>

      {tips.length > 0 && (
        <section className="fy-sec">
          <h2 className="vbt-h serif">Tips<small>{month ? `For ${month}` : 'Good to know'}</small></h2>
          <div className="fy-tips">
            {tips.map((t, i) => {
              const look = TIP_LOOK[t.kind] || TIP_LOOK.culture;
              return (
                <div key={`${t.title}-${i}`} className="fy-tip">
                  <span className="fy-tip-k" style={{ background: look.bg, color: look.ink }}>{t.guide ? t.title : look.label}</span>
                  {!t.guide && <b>{t.title}</b>}
                  <p>{t.text}</p>
                </div>
              );
            })}
          </div>
        </section>
      )}
      {ai.stored && <button className="vbt-again" disabled={ai.asking} onClick={ai.ask}><IconSpark size={13} />Ask the AI again</button>}
      {ai.stored && <p className="small muted fy-note">Written by the AI from your trip. Check opening times and prices before you go.</p>}
    </div>
  );
}

const REM_ICON: Record<ReminderKind, string> = { checkin: '✈︎', leave: '🚆', stay: '🛏', car: '🚗', tickets: '🎟', pack: '🧳', book: '📌', todo: '✓' };

/** What is coming up and when: check-ins, tickets, packing, booking ahead. Signed in, each is emailed at its time. */
function ComingUp({ trip }: { trip: Trip }) {
  const account = useAccount();
  const email = useSyncExternalStore(subscribeMail, mailOn);
  const list = remindersOf(trip, account.homeCountry);
  if (!list.length) return null;
  const now = new Date().toISOString();
  return (
    <section className="fy-sec">
      <h2 className="vbt-h serif">Coming up<small>Reminders</small></h2>
      <ol className="rem-list">
        {list.map((r) => {
          const due = r.at <= now;
          return (
            <li key={r.key} className={due ? 'due' : ''}>
              <Link to={r.to} className="rem-card">
                <span className="rem-ico" aria-hidden="true">{REM_ICON[r.kind]}</span>
                <span className="rem-txt"><span className="rem-when">{dayLabel(r)}{due ? ' · now' : ''}</span><b>{r.short}</b><small>{r.text}</small></span>
              </Link>
            </li>
          );
        })}
      </ol>
      {account.signedIn ? (
        <label className="rem-mail">
          <IconBell />
          <span><b>Email me these</b><small>Each one on the day, to {account.email || 'your email'}</small></span>
          <input type="checkbox" role="switch" checked={email} onChange={(e) => changeMail(e.target.checked)} />
        </label>
      ) : (
        <Link to="/account" className="rem-mail"><IconBell /><span><b>Get these by email</b><small>Sign in and each one comes on the day</small></span></Link>
      )}
    </section>
  );
}

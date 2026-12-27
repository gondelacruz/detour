import { useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { Picture } from '../components/Picture';
import { IconBookmark, IconHeart, IconPlus, IconSpark } from '../components/Icons';
import { useToast } from '../components/Toast';
import { coverNames, pickedOf } from '../lib/cover';
import { Day, Trip, updateTrip, useTrips } from '../lib/trips';
import { basisOf, daysWithThings, dayToDay, dayToPlaces, fromExplore, likedFor } from '../lib/vision';
import { DaySheet, PickCard } from './Picks';
import { TripContext } from './TripLayout';
import { useTripAi } from './useTripAi';
import { EditableBoard } from './VisionBoard';

/** The trip's Vision board: what was liked on Explore for this place, the AI's picks from it (each one ready to go on a day or
    in the places), and the picture board of the trip. */
export default function BoardTab() {
  const { trip } = useOutletContext<TripContext>();
  const liked = likedFor(useTrips(), trip);
  const saved = fromExplore(trip);
  const basis = basisOf(liked, trip);
  const ai = useTripAi(trip, 'picks', liked, basis, liked.length + saved.length > 0);
  const where = trip.destination?.name || trip.title;
  const layout = trip.board.layout || 'story';
  const picks = trip.ai?.picks?.picks || [];

  return (
    <div className="vbt">
      <section className="vbt-ai">
        <div className="vbt-ai-head">
          <span className="ai-ico" aria-hidden="true"><IconSpark size={16} /></span>
          <span className="vbt-ai-txt">
            <span className="k">Picked for you</span>
            <b className="serif">{trip.ai?.picks?.line || (liked.length || saved.length ? `From what you liked for ${where}` : `Your ${where}, in pictures`)}</b>
          </span>
        </div>
        {ai.asking && <p className="planning small" aria-live="polite"><span className="dots" aria-hidden="true"><i /><i /><i /></span>Reading what you liked and picking what fits…</p>}
        {ai.error && <p className="small vbt-err" role="alert">{ai.error} <button className="link-btn" onClick={ai.ask}>Try again</button></p>}
        {picks.length > 0 && (
          <div className="pk-grid">{picks.map((p) => <PickCard key={p.name} trip={trip} pick={p} />)}</div>
        )}
        {(ai.stale || (picks.length > 0 && !ai.asking)) && (
          <button className="vbt-again" disabled={ai.asking} onClick={ai.ask}><IconSpark size={13} />{ai.stale ? 'You liked more: pick again' : 'Pick again'}</button>
        )}
        {!liked.length && !saved.length && (
          <div className="vbt-empty">
            <IconHeart />
            <p><b>Like trips on Explore</b> and everything you like for {where} lands here. The AI picks what fits your days.</p>
            <Link className="btn" to={`/explore?q=${encodeURIComponent(`Trips in ${where}`)}&for=${trip.id}`}>Explore {where}</Link>
          </div>
        )}
      </section>

      {liked.length > 0 && (
        <section className="vbt-sec">
          <h2 className="vbt-h serif">Liked on Explore<small>{liked.length}</small></h2>
          {liked.map((x) => <LikedTrip key={x.id} trip={trip} liked={x} />)}
        </section>
      )}

      {saved.length > 0 && (
        <section className="vbt-sec">
          <h2 className="vbt-h serif">Saved to this trip<small>{saved.length}</small></h2>
          <div className="vbt-saved">
            {saved.slice(0, 12).map((p) => (
              <Link key={p.id} to={`/trip/${trip.id}/places`} className="vbt-chip">
                <Picture name={p.name} country={p.stop || trip.destination?.country} alt="" />
                <span><b>{p.name}</b><small>{p.toSchedule ? 'Not on a day yet' : p.area || p.stop}</small></span>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="vbt-sec">
        <EditableBoard trip={trip} blocks={trip.board.blocks} layout={layout} heading="Your board"
          onBlocks={(blocks) => updateTrip(trip.id, (t) => ({ ...t, board: { ...t.board, blocks } }))}
          onLayout={(l) => updateTrip(trip.id, (t) => ({ ...t, board: { ...t.board, layout: l } }))} />
      </section>
    </div>
  );
}

/** One liked trip: its picture and name, then its days as pictures, each one ready to go on a day or in the places */
function LikedTrip({ trip, liked }: { trip: Trip; liked: Trip }) {
  const days = daysWithThings(liked);
  return (
    <div className="lk">
      <Link to={`/trip/${liked.id}`} className="lk-head">
        <Picture src={pickedOf(liked)[0]} name={coverNames(liked)[0]} country={liked.destination?.country} alt="" />
        <span><b>{liked.title}</b><small>{liked.explore?.summary || `${days.length} days`}</small></span>
      </Link>
      {days.length > 0 && <div className="lk-days">{days.map((d, i) => <LikedDay key={d.id} trip={trip} liked={liked} day={d} n={i + 1} />)}</div>}
    </div>
  );
}

function LikedDay({ trip, liked, day, n }: { trip: Trip; liked: Trip; day: Day; n: number }) {
  const toast = useToast();
  const [choosing, setChoosing] = useState(false);
  const spot = day.items.find((x) => !['travel', 'free', 'stay', 'flight', 'food'].includes(x.kind)) || day.items[0];
  return (
    <div className="lk-day">
      <div className="lk-pic">
        <Picture name={spot?.name || day.stop} country={day.stop || liked.destination?.country} alt="" />
        <span className="lk-n">Day {n}</span>
      </div>
      <b>{day.title}</b>
      <small>{day.items.slice(0, 3).map((x) => x.name).join(' · ')}</small>
      <div className="lk-acts">
        <button className="pk-btn on" onClick={() => setChoosing(true)}><IconPlus size={12} />Day</button>
        <button className="pk-btn" onClick={() => { updateTrip(trip.id, (t) => dayToPlaces(t, day, liked.title)); toast('Its places are in your places'); }}><IconBookmark size={12} />Places</button>
      </div>
      {choosing && <DaySheet trip={trip} title={`Add “${day.title}” to…`} place={day.stop} onClose={() => setChoosing(false)}
        onPick={(i) => { updateTrip(trip.id, (t) => dayToDay(t, day, i)); setChoosing(false); toast(`Added to day ${i + 1}`); }} />}
    </div>
  );
}

// A main tab that the new app has not rebuilt yet: says what it will be and opens the current app's version meanwhile.
const TABS = {
  explore: { title: 'Explore', what: 'Swipe through trips people loved and trips made by AI, filtered by region, days, budget, feeling and visas.', link: '/#plan/plan-my-trip', linkText: 'Open Trip Match in the current app' },
  ai: { title: 'AI', what: 'Ask anything about a trip. It can also change your trips and their boards for you.', link: '/#plan/ai-planner', linkText: 'Open the AI planner in the current app' },
  roam: { title: 'Roam', what: 'A map of prices from your city, and flights for everyone going, with prices to watch.', link: '/#book', linkText: 'Open Book flights in the current app' },
  track: { title: 'Track', what: 'Every price you watch, including the places watched for trips that have no destination yet.', link: '/#plan/tracker', linkText: 'Open the tracker in the current app' },
};

export default function NotYet({ tab }: { tab: keyof typeof TABS }) {
  const t = TABS[tab];
  return (
    <div className="page scroll" style={{ paddingTop: 22 }}>
      <h1 className="serif" style={{ fontSize: 28 }}>{t.title}</h1>
      <p className="muted" style={{ margin: '8px 0 18px', maxWidth: 460 }}>{t.what}</p>
      <div className="empty-board" style={{ textAlign: 'left' }}>
        <b style={{ display: 'block' }}>Coming to the new app next</b>
        <p className="small muted" style={{ margin: '4px 0 14px' }}>Until then, the current app has it.</p>
        <a className="btn" href={t.link}>{t.linkText}</a>
      </div>
    </div>
  );
}

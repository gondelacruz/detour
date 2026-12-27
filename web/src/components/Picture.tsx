import { useEffect, useState } from 'react';
import { cityStandIn, countryPictures, pictureOf, spotPictureOf, standIn } from '../lib/pictures';

// A place's picture, from Wikipedia. Until it loads, or when there is none, a soft gradient picked from the name stands in.
const GRADIENTS = [
  'linear-gradient(135deg,#f6c9a8,#e98b6d)', 'linear-gradient(135deg,#a8d5e8,#4f8fb8)', 'linear-gradient(135deg,#cfe3c0,#6d9b5c)',
  'linear-gradient(135deg,#f3c6d3,#b0617e)', 'linear-gradient(135deg,#d7cdf2,#7b6bb8)', 'linear-gradient(135deg,#f5dfa6,#d1953a)',
];
const gradientFor = (name: string) => GRADIENTS[[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % GRADIENTS.length];

export function Picture({ name, country, src, className = '', style, alt, also, wide, spot, wiki }: {
  name: string; country?: string; src?: string; className?: string; style?: React.CSSProperties; alt?: string;
  /** Other names to try, in order, when the first has no picture */
  also?: string[];
  /** A country or region: its page's first photo (its main picture is often a flag or a map) */
  wide?: boolean;
  /** A thing in a city (a market, a bar, a viewpoint): `country` is the city it is in. Only a picture of it from near there, or
      one of the city's own pictures, never a page that just shares the name */
  spot?: boolean;
  /** The Wikipedia page about it, when the AI named one */
  wiki?: string;
}) {
  const [url, setUrl] = useState<string | null>(src || null);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    if (src) { setUrl(src); return; }
    let live = true;
    setUrl(null); setBroken(false);
    (async () => {
      if (wide) { const [u] = await countryPictures(name, 1); if (!live) return; if (u) setUrl(u); return; }
      if (spot && country && country !== name) {
        const u = (await spotPictureOf(name, country, wiki)) || (await cityStandIn(name, country));
        if (live && u) setUrl(u);
        return;
      }
      for (const n of [name, ...(also || [])]) {
        const u = await pictureOf(n, country);
        if (!live) return;
        if (u) { setUrl(u); return; }
      }
      // Nothing for it anywhere: a picture of where it is rather than a coloured square
      if (country && country !== name) { const u = await standIn(name, country); if (live && u) setUrl(u); }
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, country, src, wide, spot, wiki, (also || []).join('|')]);
  return (
    <div className={`pic ${className}`} style={{ background: gradientFor(name), ...style }}>
      {url && !broken && <img src={url} alt={alt ?? name} loading="lazy" onError={() => setBroken(true)} />}
    </div>
  );
}

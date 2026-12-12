import { useEffect, useState } from 'react';
import { pictureOf } from '../lib/pictures';

// A place's picture, from Wikipedia. Until it loads, or when there is none, a soft gradient picked from the name stands in.
const GRADIENTS = [
  'linear-gradient(135deg,#f6c9a8,#e98b6d)', 'linear-gradient(135deg,#a8d5e8,#4f8fb8)', 'linear-gradient(135deg,#cfe3c0,#6d9b5c)',
  'linear-gradient(135deg,#f3c6d3,#b0617e)', 'linear-gradient(135deg,#d7cdf2,#7b6bb8)', 'linear-gradient(135deg,#f5dfa6,#d1953a)',
];
const gradientFor = (name: string) => GRADIENTS[[...name].reduce((n, c) => n + c.charCodeAt(0), 0) % GRADIENTS.length];

export function Picture({ name, country, src, className = '', style, alt }: {
  name: string; country?: string; src?: string; className?: string; style?: React.CSSProperties; alt?: string;
}) {
  const [url, setUrl] = useState<string | null>(src || null);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    if (src) { setUrl(src); return; }
    let live = true;
    setUrl(null); setBroken(false);
    pictureOf(name, country).then((u) => { if (live) setUrl(u); });
    return () => { live = false; };
  }, [name, country, src]);
  return (
    <div className={`pic ${className}`} style={{ background: gradientFor(name), ...style }}>
      {url && !broken && <img src={url} alt={alt ?? name} loading="lazy" onError={() => setBroken(true)} />}
    </div>
  );
}

// Where a shared post plays inside the app: TikTok's, YouTube's or Instagram's own player, built from the post's id alone (the
// server does the same in linkread.embed_of, and also finds the id behind a TikTok short link).

const TT = /\/video\/(\d{8,25})/;
const YT = /(?:v=|youtu\.be\/|\/shorts\/|\/embed\/|\/live\/)([A-Za-z0-9_-]{11})/;
const IG = /instagram\.com\/(?:[A-Za-z0-9_.]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]{5,40})/;
const PLAYERS = /^https:\/\/(www\.tiktok\.com\/player\/v1\/\d+|www\.youtube-nocookie\.com\/embed\/[A-Za-z0-9_-]{11}|www\.instagram\.com\/(p|reel|tv)\/[A-Za-z0-9_-]+\/embed\/)$/;

export function embedOf(link?: string, given?: string): string {
  if (given && PLAYERS.test(given)) return given;
  const url = link || '';
  let m = url.match(TT);
  if (m && /tiktok\.com/.test(url)) return `https://www.tiktok.com/player/v1/${m[1]}`;
  m = url.match(YT);
  if (m && /youtube\.com|youtu\.be/.test(url)) return `https://www.youtube-nocookie.com/embed/${m[1]}`;
  m = url.match(IG);
  if (m) return `https://www.instagram.com/${m[1] === 'p' ? 'p' : m[1] === 'tv' ? 'tv' : 'reel'}/${m[2]}/embed/`;
  return '';
}

/** How the player is shaped: a phone-shaped video, a wide one, or Instagram's card (which carries its own header) */
export const embedShape = (src: string) => (/youtube/.test(src) ? 'wide' : /instagram\.com\/p\//.test(src) ? 'insta-post' : /instagram/.test(src) ? 'insta' : 'tall');

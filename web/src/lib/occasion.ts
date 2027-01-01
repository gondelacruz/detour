// What a trip is for: a holiday in its dates (Eid, Christmas) or something said while planning it ("it's for my birthday").
// A trip with an occasion is named after it and the others going: "Eid with Josemaria".

const SAID: [RegExp, string][] = [
  [/\beid al[- ]?adha\b|\beid al[- ]?fitr\b|\beid\b/i, 'Eid'],
  [/\bramadan\b/i, 'Ramadan'],
  [/\bdiwali\b/i, 'Diwali'],
  [/\bchristmas\b|\bxmas\b/i, 'Christmas'],
  [/\bnew year'?s? eve\b|\bnye\b/i, "New Year's Eve"],
  [/\bchinese new year\b|\blunar new year\b/i, 'Lunar New Year'],
  [/\b(?:islamic|hijri) new year\b/i, 'Islamic New Year'],
  [/\bnew year\b/i, 'New Year'],
  [/\beaster\b|\bsemana santa\b/i, 'Easter'],
  [/\bthanksgiving\b/i, 'Thanksgiving'],
  [/\bnational day\b/i, 'National Day'],
  [/\bspring break\b/i, 'Spring break'],
  [/\bsummer break\b|\bsummer holidays?\b/i, 'Summer break'],
  [/\breading week\b/i, 'Reading week'],
  [/\bhoneymoon\b/i, 'Honeymoon'],
  [/\banniversary\b/i, 'Anniversary'],
  [/\bgraduation\b|\bgraduating\b/i, 'Graduation'],
  [/\bbachelorette\b|\bhen (?:do|party)\b/i, 'Hen do'],
  [/\bbachelor\b|\bstag (?:do|party)\b/i, 'Stag do'],
  [/\bwedding\b/i, 'Wedding'],
];

/** "Sara's birthday", "my birthday" → "Birthday", "a birthday" */
function birthday(text: string): string | null {
  const m = /\b([A-Z][a-zà-ÿ]+)'s (?:\d+\w* )?birthday\b/.exec(text);
  if (m) return `${m[1]}'s birthday`;
  return /\bbirthday\b|\bbday\b/i.test(text) ? 'Birthday' : null;
}

/** The occasion in what was said, the first one named */
export function occasionSaid(texts: string[]): string | null {
  for (const t of texts) {
    const b = birthday(t);
    const found = SAID.find(([re]) => re.test(t));
    if (found) return found[1];
    if (b) return b;
  }
  return null;
}

/** A holiday in the trip's dates as an occasion: "Eid al-Fitr Holiday" → "Eid"; ones no one travels for are left out */
export function occasionOfHolidays(names: string[]): string | null {
  for (const n of names) {
    const found = SAID.find(([re]) => re.test(n));
    if (found && !['Ramadan'].includes(found[1])) return found[1];
  }
  return null;
}

const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] || '');

/** "Eid with Josemaria", "Eid with Josemaria and Ana", "Eid with Josemaria and 3 others"; alone, "Eid trip" */
export function occasionTitle(occasion: string, others: string[]): string {
  const names = others.map((n) => n.trim().split(/\s+/)[0]).filter(Boolean);
  if (!names.length) return /trip|break|moon|do$|week/i.test(occasion) ? occasion : `${occasion} trip`;
  return `${occasion} with ${names.length > 3 ? `${names[0]} and ${names.length - 1} others` : list(names)}`;
}

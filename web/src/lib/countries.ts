// Every country by name, for passports: from the browser's own list of region names (no download).

let list: { code: string; name: string }[] | null = null;
const RETIRED = new Set(['DD', 'FX', 'CS', 'YU', 'SU', 'ZR', 'BU', 'TP', 'NT', 'AN', 'DY', 'HV', 'NH', 'RH', 'VD', 'YD', 'BQ_', 'QO', 'XA', 'XB', 'EZ', 'UN', 'UK', 'EU', 'ZZ', 'AC', 'CP', 'DG', 'EA', 'IC', 'TA', 'CQ']);

export function countries() {
  if (list) return list;
  const names = new Intl.DisplayNames(['en'], { type: 'region' });
  const out: { code: string; name: string }[] = [];
  for (let a = 65; a <= 90; a++) {
    for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a, b);
      let name: string | undefined;
      try { name = names.of(code); } catch { name = undefined; }
      // Codes the browser does not know come back as the code itself; a few are groups, not countries
      // and some are old codes the browser still names after the country today (DD, East Germany, comes back as "Germany")
      if (name && name !== code && !RETIRED.has(code) && !/Unknown|World|European Union|Eurozone|United Nations|Outlying|Pseudo/.test(name)) out.push({ code, name });
    }
  }
  // One code per name, the current one
  list = out.filter((c, i) => out.findIndex((x) => x.name === c.name) === i).sort((x, y) => x.name.localeCompare(y.name));
  return list;
}

export function findCountries(q: string, limit = 6) {
  const t = q.trim().toLowerCase();
  if (!t) return [];
  const all = countries();
  return [...all.filter((c) => c.name.toLowerCase().startsWith(t)), ...all.filter((c) => !c.name.toLowerCase().startsWith(t) && c.name.toLowerCase().includes(t))].slice(0, limit);
}

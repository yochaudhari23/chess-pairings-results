// Readings from the tournament information table (details page): time control and averages.

const CATS = { rapid: 'Rapid', blitz: 'Blitz', standard: 'Standard', classical: 'Standard', bullet: 'Bullet' };

/**
 * Time control from the "Time control (Rapid)" row: { category, text, base (min), inc (s), short ("10 + 5") }.
 * `short` is left null when the text has more than one period (e.g. 90 min/40 moves + 30 min), so it is never oversimplified.
 * Without a category in the label, FIDE's rule (base + 60 × increment) decides: ≤10 min blitz, <60 rapid, else standard.
 */
export function timeControlInfo(info) {
  const row = (info ?? []).find((x) => /^time control/i.test(x.label ?? ''));
  if (!row) return null;
  const text = String(row.value ?? '').trim();
  const lab = /\(([^)]+)\)/.exec(row.label)?.[1]?.trim().toLowerCase();
  const mins = [...text.matchAll(/(\d+(?:[.,]\d+)?)\s*(?:min(?:ute)?s?\b|m\b|['′])/gi)].map((m) => Number(m[1].replace(',', '.')));
  const secs = [...text.matchAll(/(\d+)\s*(?:sec(?:ond)?s?\b|s\b|["″])/gi)].map((m) => Number(m[1]));
  const base = mins.length ? mins[0] : null;
  const inc = secs.length ? secs[0] : (base !== null ? 0 : null);
  const single = mins.length === 1 && secs.length <= 1;
  let category = lab ? CATS[lab] ?? row.label.match(/\(([^)]+)\)/)[1] : null;
  if (!category && base !== null && single) {
    const t = base + (inc * 60) / 60;
    category = t <= 10 ? 'Blitz' : t < 60 ? 'Rapid' : 'Standard';
  }
  return { category, text, base, inc, short: single && base !== null ? `${base} + ${inc}` : null };
}

/** "Rating-Ø / Average age": "1133 / 15" → { avgRating: 1133, avgAge: 15 }; parts Chess-Results leaves out are null. */
export function averagesInfo(info) {
  const row = (info ?? []).find((x) => /rating.?(ø|Ø|avg|average)|average age/i.test(x.label ?? ''));
  if (!row) return { avgRating: null, avgAge: null };
  const labels = row.label.split('/').map((s) => s.trim());
  const values = String(row.value ?? '').split('/').map((s) => s.trim());
  const out = { avgRating: null, avgAge: null };
  labels.forEach((l, i) => {
    const v = /^\d+(?:[.,]\d+)?$/.test(values[i] ?? '') ? Number(values[i].replace(',', '.')) : null;
    if (!v) return;
    if (/age/i.test(l)) out.avgAge = v;
    else if (/rating|elo/i.test(l)) out.avgRating = v;
  });
  return out;
}

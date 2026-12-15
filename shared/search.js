// Advanced tournament search: parameter validation shared by the Worker and the frontend.
export const SEARCH_DEFAULTS = { country: 'IND', state: 'Maharashtra' };

const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const isDate = (v) => {
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v) && +v.slice(0, 4) >= 1990 && +v.slice(0, 4) <= 2100;
};

/**
 * Validate and normalise search input. Returns { ok: true, value } or { ok: false, message }.
 * name / location / state are plain text (control characters removed, length capped); dates are
 * YYYY-MM-DD (the tournament END date range); country is a 3-letter federation code or empty.
 */
export function validateSearch(input = {}) {
  const value = {
    name: clean(input.name, 60),
    location: clean(input.location, 60),
    from: clean(input.from, 10),
    to: clean(input.to, 10),
    country: clean(input.country, 3).toUpperCase(),
    state: clean(input.state, 40),
  };
  if (value.country && !/^[A-Z]{3}$/.test(value.country)) return { ok: false, message: 'Country must be a 3-letter code such as IND.' };
  if (value.from && !isDate(value.from)) return { ok: false, message: 'The "from" date must look like 2026-12-01.' };
  if (value.to && !isDate(value.to)) return { ok: false, message: 'The "to" date must look like 2026-12-31.' };
  if (value.from && value.to && value.from > value.to) return { ok: false, message: 'The "from" date is after the "to" date.' };
  if (value.state && value.country && value.country !== 'IND') return { ok: false, message: 'The state filter is only available for India (the source lists states for Indian tournaments).' };
  return { ok: true, value };
}

// Filtering for tournament lists (home, player career, tournament finder, a player's other tournaments).
// Pure functions: a list entry is described by { name, place, start, end } (ISO dates, any may be missing).

/** Lower case without accents, so "Köln" matches "koln". */
export const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** 'live', 'upcoming' or 'finished' on `today` (YYYY-MM-DD). No end date counts as finished. */
export function tournamentStatus({ start, end }, today) {
  if (start && start > today) return 'upcoming';
  if (end && end >= today) return 'live';
  return 'finished';
}

/** The year a tournament is listed under: its end year, else its start year; '' when neither is known. */
export const tournamentYear = ({ start, end }) => (/^\d{4}/.exec(end || start || '') || [''])[0];

export const STATUS_ORDER = ['live', 'upcoming', 'finished'];
export const STATUS_LABEL = { live: 'Playing now', upcoming: 'Upcoming', finished: 'Finished' };

/**
 * Whether one entry passes the filter { q, status, year }. Every word of `q` must appear in the name or
 * place; `status` and `year` match exactly when set.
 */
export function matchesTournament(e, { q = '', status = '', year = '' } = {}, today) {
  if (status && tournamentStatus(e, today) !== status) return false;
  if (year && tournamentYear(e) !== year) return false;
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = fold(`${e.name ?? ''} ${e.place ?? ''}`);
  return words.every((w) => hay.includes(w));
}

/**
 * The chips to offer for a list: statuses present (in a fixed order) and years present (newest first,
 * at most `maxYears`), each with its count. Years are offered only when the list spans more than one.
 */
export function filterChips(entries, today, maxYears = 4) {
  const st = new Map(), yr = new Map();
  for (const e of entries) {
    const s = tournamentStatus(e, today);
    st.set(s, (st.get(s) ?? 0) + 1);
    const y = tournamentYear(e);
    if (y) yr.set(y, (yr.get(y) ?? 0) + 1);
  }
  const statuses = STATUS_ORDER.filter((s) => st.has(s)).map((s) => ({ key: s, label: STATUS_LABEL[s], count: st.get(s) }));
  const years = yr.size > 1 ? [...yr.keys()].sort().reverse().slice(0, maxYears).map((y) => ({ key: y, label: y, count: yr.get(y) })) : [];
  return { statuses: statuses.length > 1 ? statuses : [], years };
}

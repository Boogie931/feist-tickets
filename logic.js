// Ticket rules with no screen code: stages, ages, flags, date filters and sorting.
export const STAGES = { new: 'New', sent: 'Sent in', completed: 'Completed', followup: '2 day follow-up', closed: 'Follow-up done' };
export const DEFAULTS = { warnDays: 3, lateDays: 7 };
export const FOLLOW_UP_DAYS = 2;

export const ymd = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return ymd(d); };
export const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);
export const fmt = s => s ? parse(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';

export const dueOn = t => addDays(t.completedOn || ymd(), FOLLOW_UP_DAYS);
// A completed ticket moves itself into follow-up once two days have passed.
export const stageOf = (t, today = ymd()) => t.status === 'completed' && dueOn(t) <= today ? 'followup' : t.status;
export const daysActive = (t, today = ymd()) => Math.max(0, daysBetween(t.reachedOn, t.completedOn || today));
export const daysSinceAdded = (t, today = ymd()) => Math.max(0, daysBetween(ymd(new Date(t.createdAt)), today));
export function flagOf(t, s, today = ymd()) {
  const st = stageOf(t, today);
  if (st === 'new' || st === 'sent') { const n = daysActive(t, today); return n >= s.lateDays ? 'late' : n >= s.warnDays ? 'warn' : ''; }
  if (st === 'followup') { const over = daysBetween(dueOn(t), today); return over > 0 ? 'late' : over === 0 ? 'warn' : ''; }
  return '';
}

// Updates by the other person that this person has not read. `seen` holds how many log entries
// each person has read; tickets from before this feature only count entries made after it.
const UPDATES_SINCE = 1798573617756;
export const seenKey = email => 'u_' + email.toLowerCase().replace(/[^a-z0-9]/g, '_');
export function unreadOf(t, user) {
  const log = t.log || [], n = t.seen?.[seenKey(user.email)];
  return log.filter((e, i) => (n === undefined ? e.at > UPDATES_SINCE : i >= n) && (e.email ? e.email !== user.email : e.by !== user.name));
}

// "Joe's Pizza", "Joes Pizza" and "JOES  PIZZA" count as one business.
export const bizKey = s => String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/['’.]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export function matches(t, q) {
  if (!q.trim()) return true;
  const hay = bizKey([t.business, t.owner, t.contact, t.supportType, t.processor, t.notes, t.result, t.outcome, t.createdByName].join(' '));
  return bizKey(q).split(' ').every(w => hay.includes(w));
}

export function periodRange(p, offset, from, to, now = new Date()) {
  if (p === 'week') {
    const a = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay() + offset * 7), s = ymd(a), e = addDays(s, 6);
    return { from: s, to: e, label: `${fmt(s)} to ${fmt(e)}` };
  }
  if (p === 'month') {
    const a = new Date(now.getFullYear(), now.getMonth() + offset, 1), b = new Date(now.getFullYear(), now.getMonth() + offset + 1, 0);
    return { from: ymd(a), to: ymd(b), label: a.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }) };
  }
  if (p === 'custom') return from && to && from > to ? { from: to, to: from } : { from, to };
  return null;
}
export const inRange = (d, r) => !r || ((!r.from || d >= r.from) && (!r.to || d <= r.to));

const ORDER = Object.keys(STAGES);
export const sorters = {
  name: (a, b) => a.business.localeCompare(b.business, undefined, { sensitivity: 'base' }),
  status: (a, b) => a.status === 'closed' && b.status === 'closed' ? (a.result || '').localeCompare(b.result || '') : ORDER.indexOf(stageOf(a)) - ORDER.indexOf(stageOf(b)),
  added: (a, b) => b.createdAt - a.createdAt,
  active: (a, b) => daysActive(a) - daysActive(b),
  closed: (a, b) => (a.closedOn || '').localeCompare(b.closedOn || '')
};

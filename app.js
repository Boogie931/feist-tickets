import { STAGES, DEFAULTS, ymd, addDays, fmt, daysBetween, stageOf, dueOn, daysActive, daysSinceAdded, flagOf, bizKey, periodRange, inRange, matches, sorters, unreadOf, seenKey } from './logic.js?v=20261229194747';
import { buildReport, toCsv, toPdf } from './report.js?v=20261229194747';

const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const wide = matchMedia('(min-width:1001px)');

const SUPPORT = ['Terminal offline', 'Card declines', 'Batch not settling', 'Printer problem', 'Menu or item change', 'New user login', 'Equipment replacement', 'Statement question', 'Chargeback', 'Account or bank change'];
const SORTS = {
  open: [['status', 'Status'], ['name', 'Business name'], ['added', 'Days since added'], ['active', 'Days active']],
  past: [['closed', 'Date closed'], ['name', 'Business name'], ['added', 'Days since added'], ['status', 'Outcome']],
  businesses: [['name', 'Business name'], ['recent', 'Most recent ticket'], ['count', 'Number of tickets']]
};
const S = {
  store: null, user: null, tickets: [], settings: { ...DEFAULTS }, loaded: false,
  tab: 'open', stage: 'all', q: '', period: 'all', offset: 0, from: '', to: '', biz: null,
  sort: { open: { by: 'active', dir: -1 }, past: { by: 'closed', dir: -1 }, businesses: { by: 'name', dir: 1 } },
  openId: null, editId: null, news: false, unread: new Map(), fresh: []
};
try { const s = JSON.parse(localStorage.getItem('feist-ticket-sort')); for (const k in S.sort) if (SORTS[k].some(o => o[0] === s?.[k]?.by)) S.sort[k] = s[k]; } catch {}

/* ---------- helpers ---------- */
let toastTimer;
function toast(m) { $('toast').textContent = m; $('toast').classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('on'), 3500); }
// Writes are not awaited: Firestore applies them at once and syncs when the connection returns.
function write(promise, done) { promise.catch(e => { console.error(e); toast('That change was not saved. Check your access and try again.'); }); if (done) toast(navigator.onLine ? done : done + '. It will sync when you are back online.'); }
const entry = text => ({ at: Date.now(), by: S.user.name, email: S.user.email, text });
const get = id => S.tickets.find(t => t.id === id);
const chip = st => `<span class="chip s-${st}">${esc(STAGES[st])}</span>`;
function ageText(t) {
  const st = stageOf(t);
  if (st === 'closed') return plural(daysActive(t), 'day') + ' to finish';
  if (st === 'new' || st === 'sent') return plural(daysActive(t), 'day');
  const d = daysBetween(ymd(), dueOn(t));
  return d > 1 ? `Follow up in ${d} days` : d === 1 ? 'Follow up tomorrow' : d === 0 ? 'Follow up today' : `Follow-up ${plural(-d, 'day')} late`;
}
const age = t => `<span class="age ${flagOf(t, S.settings)}">${ageText(t)}</span>`;
const NEXT = { new: 'Mark sent in', sent: 'Mark completed', completed: 'Finish follow-up', followup: 'Finish follow-up' };
const nextBtn = (t, cls = '') => NEXT[stageOf(t)] ? `<button class="${cls}" data-next="${esc(t.id)}">${NEXT[stageOf(t)]}</button>` : '';

/* ---------- new updates ---------- */
const prefs = { sound: true, alert: false };
try { Object.assign(prefs, JSON.parse(localStorage.getItem('feist-alerts'))); } catch {}
const canAlert = 'Notification' in window && matchMedia('(pointer:fine)').matches;
let audio;
// Browsers only allow sound after the person has touched the page once.
addEventListener('pointerdown', () => { try { audio ??= new AudioContext(); if (audio.state === 'suspended') audio.resume(); } catch {} });
function chime() {
  if (!prefs.sound || audio?.state !== 'running') return;
  [[880, 0], [1175, .14]].forEach(([hz, at]) => {
    const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + at;
    o.frequency.value = hz; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.2, t + .02); g.gain.exponentialRampToValueAtTime(0.0001, t + .35);
    o.connect(g).connect(audio.destination); o.start(t); o.stop(t + .4);
  });
}
const isNew = (t, u) => u.includes(t.log[0]);
const short = s => s.length > 90 ? s.slice(0, 88) + '…' : s;
function updateNote(t) {
  const u = S.unread.get(t.id); if (!u) return '';
  const last = u[u.length - 1];
  return `<span class="upd"><b>${isNew(t, u) ? 'New ticket' : u.length > 1 ? u.length + ' new updates' : 'New update'}</b> ${esc(last.by)}: ${esc(short(last.text))}</span>`;
}
let pingTimer;
function ping(list) {
  const t = list[0], u = S.unread.get(t.id), last = u[u.length - 1], many = list.length > 1;
  const title = many ? `${list.length} tickets have new updates` : `${t.business}: ${isNew(t, u) ? 'new ticket' : 'new update'}`;
  const text = many ? 'Open to see them' : `${last.by}: ${short(last.text)}`;
  chime();
  const open = () => { if (many) { S.news = true; render(); scrollTo(0, 0); } else if (get(t.id)) openTicket(t.id); };
  if (document.hidden && prefs.alert && canAlert && Notification.permission === 'granted') {
    try { const n = new Notification(title, { body: text, icon: 'icon-192.png', tag: many ? 'many' : t.id }); n.onclick = () => { focus(); open(); n.close(); }; } catch {}
  }
  const p = $('ping'); p.innerHTML = `<b>${esc(title)}</b><span>${esc(text)}</span>`; p.hidden = false;
  p.onclick = () => { p.hidden = true; open(); };
  clearTimeout(pingTimer); pingTimer = setTimeout(() => { p.hidden = true; }, 10000);
}
function takeTickets(list) {
  const before = S.loaded ? S.unread : null;
  S.tickets = list; S.unread = new Map();
  for (const t of list) { const u = unreadOf(t, S.user); if (u.length) S.unread.set(t.id, u); }
  readOpen();
  const added = before ? list.filter(t => (S.unread.get(t.id)?.length || 0) > (before.get(t.id)?.length || 0)) : [];
  if (added.length) ping(added);
}
function markRead(t) { S.unread.delete(t.id); S.store.markSeen(t.id, seenKey(S.user.email), t.log.length).catch(e => console.warn('Could not mark as read', e.code)); }
// The ticket on screen counts as read, but only while the person is actually looking at the page.
function readOpen() {
  const t = S.openId && get(S.openId), u = t && S.unread.get(t.id);
  if (!u || document.hidden) return;
  S.fresh.push(...u.map(e => e.at + e.text)); markRead(t);
}
function renderNews() {
  const n = S.unread.size;
  if (!n) S.news = false;
  $('news').hidden = !n;
  $('news').innerHTML = n ? `<b>${plural(n, 'ticket')} ${n === 1 ? 'has' : 'have'} something new</b><button data-news>${S.news ? 'Back to all tickets' : 'Show ' + (n === 1 ? 'it' : 'them')}</button><button data-readall>Mark all as read</button>` : '';
  document.title = (n ? `(${n}) ` : '') + 'Feist service tickets';
  try { (n ? navigator.setAppBadge?.(n) : navigator.clearAppBadge?.())?.catch(() => {}); } catch {}
}

/* ---------- list views ---------- */
function range() { return periodRange(S.period, S.offset, S.from, S.to); }
function base(tab) {
  const r = range();
  return S.tickets.filter(t => (stageOf(t) === 'closed') === (tab === 'past') && inRange(t.reachedOn, r) && matches(t, S.q));
}
function sorted(list, tab) { const { by, dir } = S.sort[tab]; return [...list].sort((a, b) => dir * sorters[by](a, b) || sorters.name(a, b)); }

function table(list, mode) {
  const head = (key, label) => {
    if (mode === 'biz') return `<th>${label}</th>`;
    const s = S.sort[mode], on = s.by === key;
    return `<th aria-sort="${on ? (s.dir > 0 ? 'ascending' : 'descending') : 'none'}"><button data-sort="${key}">${label}${on ? (s.dir > 0 ? ' ↑' : ' ↓') : ''}</button></th>`;
  };
  const past = mode === 'past', biz = mode === 'biz';
  return `<table><thead><tr>${biz ? '<th>Support needed</th>' : head('name', 'Business') + '<th>Support needed</th>'}<th>Processor</th>${past ? head('status', 'Outcome') : head('status', 'Status')}${biz ? '<th>Outcome</th>' : ''}<th>Submitted by</th><th>Reached out</th>${past ? head('closed', 'Closed') : ''}${past ? '<th>Time taken</th>' : biz ? '<th>Time active</th>' : head('active', 'Days active')}${past || biz ? '' : head('added', 'Days since added') + '<th></th>'}</tr></thead><tbody>${list.map(t => {
    const st = stageOf(t), out = `${esc(t.result || 'Not set')}${t.outcome ? `<small>${esc(t.outcome)}</small>` : ''}`;
    return `<tr data-id="${esc(t.id)}" class="${flagOf(t, S.settings)}">
      <td><button class="link biz" data-open="${esc(t.id)}">${esc(biz ? t.supportType : t.business)}</button>${t.contact ? `<small>${esc(t.contact)}</small>` : ''}${updateNote(t)}</td>
      ${biz ? '' : `<td>${esc(t.supportType)}</td>`}<td>${esc(t.processor) || '<small>Not sent yet</small>'}</td>
      <td>${past ? out : chip(st)}</td>${biz ? `<td>${t.result || t.outcome ? out : ''}</td>` : ''}<td>${esc(t.createdByName)}</td><td class="nowrap">${fmt(t.reachedOn)}</td>
      ${past ? `<td class="nowrap">${fmt(t.closedOn)}</td><td class="nowrap">${plural(daysActive(t), 'day')}</td>` : `<td>${age(t)}</td>`}
      ${past || biz ? '' : `<td>${daysSinceAdded(t)}</td><td class="nowrap">${nextBtn(t)}</td>`}</tr>`;
  }).join('')}</tbody></table>`;
}
function cards(list, mode) {
  return `<div class="cards">${list.map(t => {
    const st = stageOf(t);
    return `<article class="card ${flagOf(t, S.settings)}" data-id="${esc(t.id)}">
      <div class="r">${chip(st)}${age(t)}</div>
      <div><button class="link biz" data-open="${esc(t.id)}">${esc(t.business)}</button><div>${esc(t.supportType)}</div>
      <small>${t.processor ? 'Sent to ' + esc(t.processor) + '. ' : ''}Reached out ${fmt(t.reachedOn)}. Submitted by ${esc(t.createdByName)}, ${daysSinceAdded(t) ? plural(daysSinceAdded(t), 'day') + ' ago' : 'today'}.</small>
      ${st === 'closed' ? `<small><b>${esc(t.result || 'Outcome not set')}.</b> ${esc(t.outcome)}</small>` : ''}</div>
      ${updateNote(t)}${st === 'closed' ? '' : nextBtn(t)}</article>`;
  }).join('')}</div>`;
}
const listing = (list, mode) => wide.matches ? table(list, mode) : cards(list, mode);

function render() {
  if (!S.user || !S.loaded) return;
  document.querySelectorAll('[data-tab]').forEach(b => b.dataset.tab === S.tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  renderNews();
  const r = range(), inBiz = S.tab === 'businesses';
  $('tools').hidden = inBiz && S.biz !== null;
  $('period').hidden = inBiz;
  $('stepper').hidden = inBiz || !['week', 'month'].includes(S.period);
  $('range').hidden = inBiz || S.period !== 'custom';
  $('periodLabel').textContent = r?.label || '';
  document.querySelectorAll('[data-p]').forEach(b => b.setAttribute('aria-pressed', b.dataset.p === S.period));
  const rep = S.tab === 'reports';
  $('reportBar').hidden = !rep; $('sortWrap').hidden = rep;
  if (!rep) $('sort').innerHTML = SORTS[S.tab].flatMap(([k, l]) => {
    const [up, down] = k === 'name' ? ['A to Z', 'Z to A'] : k === 'status' ? (S.tab === 'past' ? ['A to Z', 'Z to A'] : ['New first', 'Follow-up first']) : ['closed', 'recent'].includes(k) ? ['oldest first', 'newest first'] : ['lowest first', 'highest first'];
    return [[1, up], [-1, down]].map(([d, x]) => `<option value="${k}:${d}">${l}, ${x}</option>`);
  }).join('');
  if (!rep) $('sort').value = `${S.sort[S.tab].by}:${S.sort[S.tab].dir}`;

  $('tiles').hidden = S.tab !== 'open' || S.news;
  if (S.news) {
    $('tools').hidden = $('reportBar').hidden = true;
    const latest = t => S.unread.get(t.id).at(-1).at;
    $('view').innerHTML = cards(S.tickets.filter(t => S.unread.has(t.id)).sort((a, b) => latest(b) - latest(a)), 'open');
  } else if (S.tab === 'open') {
    const all = base('open'), n = {};
    all.forEach(t => { const k = stageOf(t); n[k] = (n[k] || 0) + 1; if (flagOf(t, S.settings)) n.flag = (n.flag || 0) + 1; });
    $('tiles').innerHTML = [['all', 'All open', all.length], ['new', 'New'], ['sent', 'Sent in'], ['completed', 'Completed'], ['followup', '2 day follow-up'], ['flag', 'Flagged']]
      .map(([k, l, c]) => `<button class="s-${k}" data-stage="${k}" aria-pressed="${S.stage === k}"><b>${c ?? n[k] ?? 0}</b><span>${l}</span></button>`).join('');
    const list = sorted(all.filter(t => S.stage === 'all' || (S.stage === 'flag' ? flagOf(t, S.settings) : stageOf(t) === S.stage)), 'open');
    const others = S.q ? base('past').length : 0;
    $('view').innerHTML = (others ? `<p class="hint"><button class="link" data-tab="past">${plural(others, 'past ticket')} also match${others === 1 ? 'es' : ''} your search</button></p>` : '') +
      (list.length ? listing(list, 'open') : empty(S.tickets.length ? 'No open tickets match this view.' : 'No tickets yet. Add the first one to get started.', S.tickets.length));
  } else if (S.tab === 'past') {
    const list = sorted(base('past'), 'past');
    $('view').innerHTML = list.length ? listing(list, 'past') : empty(S.q || S.period !== 'all' ? 'No past tickets match this view.' : 'Tickets move here once their follow-up is done.', S.q || S.period !== 'all');
  } else if (rep) renderReport();
  else renderBusinesses();
  renderTicket();
}
const empty = (m, filtered) => `<div class="empty"><p>${m}</p>${filtered ? '<button data-clear>Clear search and filters</button>' : '<button class="primary" data-new>New ticket</button>'}</div>`;

function businesses() {
  const m = new Map();
  for (const t of S.tickets) {
    const k = bizKey(t.business), b = m.get(k) || { key: k, tickets: [] };
    b.tickets.push(t); m.set(k, b);
  }
  for (const b of m.values()) {
    b.tickets.sort((x, y) => y.reachedOn.localeCompare(x.reachedOn) || y.createdAt - x.createdAt);
    b.name = b.tickets[0].business; b.last = b.tickets[0].reachedOn; b.open = b.tickets.filter(t => stageOf(t) !== 'closed').length;
  }
  return [...m.values()];
}
// Most recent ticket that names an owner, since older tickets may not have one.
const ownerOf = name => businesses().find(b => b.key === bizKey(name))?.tickets.find(t => t.owner)?.owner || '';
function renderBusinesses() {
  const all = businesses();
  if (S.biz !== null) {
    const b = all.find(x => x.key === S.biz);
    if (b) {
      $('view').innerHTML = `<div class="bizhead"><button data-allbiz>All businesses</button><h2>${esc(b.name)}</h2><span>${plural(b.tickets.length, 'ticket')}, ${b.open} open</span><button class="primary" data-newfor="${esc(b.tickets[0].id)}">New ticket for this business</button></div>${listing(b.tickets, 'biz')}`;
      return;
    }
    S.biz = null; $('tools').hidden = false;
  }
  const { by, dir } = S.sort.businesses;
  const cmp = { name: (a, b) => a.name.localeCompare(b.name), recent: (a, b) => a.last.localeCompare(b.last), count: (a, b) => a.tickets.length - b.tickets.length }[by];
  const list = all.filter(b => b.tickets.some(t => matches(t, S.q))).sort((a, b) => dir * cmp(a, b) || a.name.localeCompare(b.name));
  $('view').innerHTML = list.length ? `<div class="cards">${list.map(b => `<article class="card" data-biz="${esc(b.key)}"><div><button class="link biz">${esc(b.name)}</button>
    <small>${plural(b.tickets.length, 'ticket')}${b.open ? `, ${b.open} open` : ''}</small><small>Last one ${fmt(b.last)}: ${esc(b.tickets[0].supportType)}</small></div></article>`).join('')}</div>`
    : empty(S.q ? 'No businesses match your search.' : 'Businesses appear here once they have a ticket.', S.q);
}
function showBiz(key) { S.news = false; S.tab = 'businesses'; S.biz = key; S.q = $('search').value = ''; render(); scrollTo(0, 0); }

/* ---------- reports ---------- */
function currentReport() {
  const scope = $('r-scope').value, key = $('r-biz').value, r = range(), biz = key && businesses().find(b => b.key === key);
  const list = [...(scope !== 'past' ? base('open') : []), ...(scope !== 'open' ? base('past') : [])].filter(t => !key || bizKey(t.business) === key);
  const dates = !r ? 'All dates' : r.label || (r.from && r.to ? `${fmt(r.from)} to ${fmt(r.to)}` : r.from ? `From ${fmt(r.from)}` : r.to ? `Up to ${fmt(r.to)}` : 'All dates');
  return buildReport(list, {
    title: biz ? `${biz.name} service tickets` : 'Service ticket report',
    subtitle: [`${{ all: 'All tickets', open: 'Open tickets', past: 'Past tickets' }[scope]}, by date reached out: ${dates}`, S.q.trim() && `Matching "${S.q.trim()}"`].filter(Boolean).join('. ')
  });
}
function renderReport() {
  const now = $('r-biz').value, opts = businesses().sort((a, b) => a.name.localeCompare(b.name));
  const html = '<option value="">All businesses</option>' + opts.map(b => `<option value="${esc(b.key)}">${esc(b.name)}</option>`).join('');
  if ($('r-biz').dataset.for !== html) { $('r-biz').innerHTML = html; $('r-biz').dataset.for = html; $('r-biz').value = opts.some(b => b.key === now) ? now : ''; }
  const rep = currentReport(), n = rep.list.length;
  $('csvBtn').disabled = $('pdfBtn').disabled = !n;
  $('view').innerHTML = !n ? empty('No tickets match this report.', true) : `<h2 class="repTitle">${esc(rep.title)}</h2><p class="hint">${esc(rep.subtitle)}</p>
    <dl class="figures">${rep.figures.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
    <div class="groups">${rep.groups.map(([name, rows]) => `<section><h3>${name}</h3>${rows.map(r => `<div class="bar"><span>${esc(r.name)}</span><b>${r.count}</b><i style="width:${100 * r.count / rows[0].count}%"></i></div>`).join('')}</section>`).join('')}</div>
    <h3>${plural(n, 'ticket')} in this report</h3>${cards(rep.list.slice(0, 60), 'open').replace(/<button class="" data-next[^>]*>[^<]*<\/button>/g, '')}${n > 60 ? `<p class="hint">Showing the newest 60. The downloads include all ${n}.</p>` : ''}`;
  import('./vendor/pdf.js?v=20261229194747').catch(() => {}); // ready before the button is pressed, so phones allow the share sheet
}
const fileName = (rep, ext) => `${bizKey(rep.title).replace(/ /g, '-')}-${ymd()}.${ext}`;
async function deliver(blob, name) {
  const file = new File([blob], name, { type: blob.type });
  // Home screen apps on phones and iPads handle the share sheet better than a download.
  if (matchMedia('(pointer:coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { return await navigator.share({ files: [file] }); } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  toast(`Downloaded ${name}`);
}
async function logoData() {
  const c = document.createElement('canvas'), im = document.querySelector('header img');
  await im.decode(); c.width = im.naturalWidth; c.height = im.naturalHeight; c.getContext('2d').drawImage(im, 0, 0); return c.toDataURL('image/png');
}
$('r-scope').onchange = $('r-biz').onchange = () => render();
$('csvBtn').onclick = () => { const r = currentReport(); deliver(new Blob([toCsv(r)], { type: 'text/csv;charset=utf-8' }), fileName(r, 'csv')); };
$('pdfBtn').onclick = async () => {
  const r = currentReport();
  try { await deliver(await toPdf(r, await logoData().catch(() => null)), fileName(r, 'pdf')); } catch (e) { console.error(e); toast('The PDF could not be made. Check your connection and try again.'); }
};

/* ---------- ticket panel ---------- */
function openTicket(id) { S.openId = id; S.fresh = []; $('noteText').value = ''; $('ping').hidden = true; readOpen(); render(); if (!$('ticketDlg').open) $('ticketDlg').showModal(); $('ticketDlg').scrollTop = 0; }
function renderTicket() {
  if (!S.openId) return;
  const t = get(S.openId);
  if (!t) { S.openId = null; $('ticketDlg').close(); return; }
  const st = stageOf(t), order = ['new', 'sent', 'completed', 'followup', 'closed'], at = order.indexOf(st);
  const rows = [['Owner', t.owner], ['Contact', t.contact], ['Processor sent to', t.processor], ['Merchant reached out', fmt(t.reachedOn)], ['Submitted by', `${t.createdByName}, ${fmt(ymd(new Date(t.createdAt)))}`],
    ['Days since added', daysSinceAdded(t)], ['Completed', t.completedOn && fmt(t.completedOn)], ['Follow-up due', st !== 'closed' && t.completedOn && fmt(dueOn(t))], ['Closed', t.closedOn && fmt(t.closedOn)],
    ['Outcome', [t.result, t.outcome].filter(Boolean).join('\n')], ['Notes', t.notes]];
  $('ticketBody').innerHTML = `<div class="head"><h2 id="tTitle">${esc(t.business)}</h2><button data-close>Close</button></div>
    <div class="acts">${chip(st)}${age(t)}</div><p>${esc(t.supportType)}</p>
    <ol class="track">${order.slice(0, 4).map((k, i) => `<li class="s-${k} ${i < at ? 'done' : i === at ? 'now' : ''}">${STAGES[k]}</li>`).join('')}</ol>
    <div class="acts">${nextBtn(t, 'primary')}${st === 'closed' ? '<button data-reopen>Reopen ticket</button>' : ''}<button data-edit>Edit</button><button data-delete>Delete</button></div>
    <dl>${rows.filter(r => r[1] || r[1] === 0).map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
  const same = S.tickets.filter(x => x.id !== t.id && bizKey(x.business) === bizKey(t.business)).sort((a, b) => b.reachedOn.localeCompare(a.reachedOn));
  $('ticketMore').innerHTML = `<h3>Activity</h3><ul class="log">${[...(t.log || [])].sort((a, b) => b.at - a.at).map(e => `<li>${S.fresh.includes(e.at + e.text) ? '<span class="upd"><b>New</b></span> ' : ''}${esc(e.text)}<small>${esc(e.by)}, ${new Date(e.at).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}</small></li>`).join('')}</ul>
    <h3>Other tickets for ${esc(t.business)}</h3>${same.length ? `<ul class="log">${same.slice(0, 5).map(x => `<li><button class="link" data-open="${esc(x.id)}">${esc(x.supportType)}</button><small>${fmt(x.reachedOn)}, ${STAGES[stageOf(x)]}${x.result ? ', ' + esc(x.result.toLowerCase()) : ''}</small></li>`).join('')}</ul><p><button data-bizof="${esc(t.id)}">See all ${same.length + 1} tickets</button></p>` : '<p>This is their only ticket.</p>'}`;
}

function advance(id) {
  const t = get(id), st = stageOf(t);
  if (st === 'new') {
    if (!t.processor) { openForm(t, { status: 'sent' }); $('f-processor').focus(); return; }
    return write(S.store.update(id, { status: 'sent' }, entry('Moved to Sent in')), 'Moved to Sent in');
  }
  const finish = st !== 'sent';
  $('stepDlg').dataset.id = id; $('stepDlg').dataset.to = finish ? 'closed' : 'completed';
  $('stepTitle').textContent = finish ? 'Finish the follow-up' : 'Mark as completed';
  $('stepText').textContent = finish ? `${t.business} will move to Past tickets.` : `${t.business} will come up for follow-up on ${fmt(addDays(ymd(), 2))}.`;
  $('s-result').value = t.result || 'Resolved'; $('s-outcome').value = t.outcome || '';
  $('stepSave').textContent = finish ? 'Follow-up done' : 'Mark completed';
  $('stepDlg').showModal();
}
$('stepForm').onsubmit = e => {
  e.preventDefault();
  const { id, to } = $('stepDlg').dataset, patch = { status: to, result: $('s-result').value, outcome: $('s-outcome').value.trim() };
  $('stepDlg').close();
  if (!get(id)) return toast('That ticket was deleted.');
  if (to === 'completed') patch.completedOn = ymd(); else { patch.closedOn = ymd(); if (!get(id).completedOn) patch.completedOn = ymd(); }
  const label = to === 'completed' ? 'Moved to Completed' : 'Finished the follow-up';
  write(S.store.update(id, patch, entry(`${label}. ${patch.result}${patch.outcome ? ': ' + patch.outcome : ''}`)), to === 'completed' ? label : 'Moved to Past tickets');
};
$('noteForm').onsubmit = e => {
  e.preventDefault();
  const text = $('noteText').value.trim(); if (!text) return;
  $('noteText').value = ''; write(S.store.update(S.openId, {}, entry(text)), 'Update added');
};

/* ---------- add and edit ---------- */
const FIELDS = ['business', 'owner', 'supportType', 'reachedOn', 'processor', 'contact', 'status', 'completedOn', 'result', 'outcome', 'notes'];
const LABEL = { business: 'business name', owner: "owner's name", supportType: 'support needed', reachedOn: 'date reached out', processor: 'processor', contact: 'contact', status: 'status', completedOn: 'date completed', result: 'outcome', outcome: 'outcome details', notes: 'notes' };
function openForm(t, preset = {}) {
  S.editId = t?.id || null; filled = {};
  const v = { reachedOn: ymd(), status: 'new', ...t, ...preset };
  S.before = t ? Object.fromEntries(FIELDS.map(f => [f, t[f] || ''])) : null;
  FIELDS.forEach(f => { $('f-' + f).value = v[f] || ''; });
  $('f-reachedOn').max = $('f-completedOn').max = ymd();
  $('formTitle').textContent = t ? 'Edit ticket' : 'New ticket'; $('saveBtn').textContent = t ? 'Save changes' : 'Add ticket';
  $('formErr').hidden = true;
  const opts = a => [...new Set(a.filter(Boolean))].sort((x, y) => x.localeCompare(y)).map(x => `<option value="${esc(x)}">`).join('');
  $('dl-business').innerHTML = opts(businesses().map(b => b.name));
  $('dl-support').innerHTML = opts([...SUPPORT, ...S.tickets.map(x => x.supportType)]);
  $('dl-processor').innerHTML = opts(S.tickets.map(x => x.processor));
  formState(); $('formDlg').showModal(); $('formDlg').scrollTop = 0;
}
function formState() {
  const done = ['completed', 'followup', 'closed'].includes($('f-status').value);
  document.querySelectorAll('[data-done]').forEach(e => { e.hidden = !done; });
  if (done && !$('f-completedOn').value) $('f-completedOn').value = ymd();
  const k = bizKey($('f-business').value), b = !S.editId && k && businesses().find(x => x.key === k);
  $('known').hidden = !b;
  if (b) $('known').textContent = `${plural(b.tickets.length, 'earlier ticket')} for this business, ${b.open} still open.`;
}
$('f-status').onchange = formState;
$('f-business').oninput = formState;
// Fill in owner and contact for a known business; take them back out if the business is changed.
let filled = {};
$('f-business').onchange = () => {
  if (S.editId) return;
  for (const f in filled) if ($('f-' + f).value === filled[f]) $('f-' + f).value = '';
  filled = {};
  const b = businesses().find(x => x.key === bizKey($('f-business').value));
  if (!b) return;
  $('f-business').value = b.name;
  for (const [f, v] of [['owner', ownerOf(b.name)], ['contact', b.tickets[0].contact]]) if (v && !$('f-' + f).value) $('f-' + f).value = filled[f] = v;
};
$('form').onsubmit = e => {
  e.preventDefault();
  const v = Object.fromEntries(FIELDS.map(f => [f, $('f-' + f).value.trim()]));
  const done = ['completed', 'followup', 'closed'].includes(v.status);
  if (!done) v.completedOn = v.result = v.outcome = '';
  const bad = !v.business ? ['business', 'Enter the business name.'] : !v.supportType ? ['supportType', 'Enter the type of support needed.']
    : !v.reachedOn ? ['reachedOn', 'Enter the date the merchant reached out.'] : v.reachedOn > ymd() ? ['reachedOn', 'The date the merchant reached out is in the future.']
    : done && !v.completedOn ? ['completedOn', 'Enter the date it was completed.'] : done && (v.completedOn < v.reachedOn || v.completedOn > ymd()) ? ['completedOn', 'The date completed must be between the date they reached out and today.'] : null;
  if (bad) { $('formErr').textContent = bad[1]; $('formErr').hidden = false; $('f-' + bad[0]).focus(); return; }
  if (S.editId) {
    const old = get(S.editId);
    if (!old) { $('formDlg').close(); return toast('That ticket was deleted.'); }
    // Only send what this person changed, so two people editing do not overwrite each other.
    const patch = Object.fromEntries(FIELDS.filter(f => v[f] !== S.before[f]).map(f => [f, v[f]]));
    if (Object.keys(patch).length) {
      if ('status' in patch) patch.closedOn = v.status === 'closed' ? ymd() : '';
      const other = Object.keys(patch).filter(f => LABEL[f] && f !== 'status').map(f => LABEL[f]);
      const text = ['status' in patch && `Moved to ${STAGES[v.status]}`, other.length && `Updated ${other.join(', ')}`].filter(Boolean).join('. ');
      write(S.store.update(S.editId, patch, entry(text)), 'Changes saved');
    }
  } else {
    write(S.store.create({ ...v, closedOn: v.status === 'closed' ? ymd() : '', createdAt: Date.now(), createdByEmail: S.user.email, createdByName: S.user.name, log: [entry('Added the ticket')] }), 'Ticket added');
  }
  $('formDlg').close();
};

/* ---------- events ---------- */
document.addEventListener('click', e => {
  const b = e.target.closest('button'), d = b?.dataset || {};
  if (b && 'close' in d) return b.closest('dialog').close();
  if ('news' in d) { S.news = !S.news; render(); return scrollTo(0, 0); }
  if ('readall' in d) { for (const id of [...S.unread.keys()]) markRead(get(id)); return render(); }
  if (d.tab) { S.news = false; S.tab = d.tab; S.biz = null; S.stage = 'all'; render(); return scrollTo(0, 0); }
  if (d.stage) { S.stage = d.stage; return render(); }
  if (d.p) { S.period = d.p; S.offset = 0; return render(); }
  if (d.sort) { const s = S.sort[S.tab]; return setSort(d.sort, s.by === d.sort ? -s.dir : d.sort === 'name' || d.sort === 'status' ? 1 : -1); }
  if (d.next) return advance(d.next);
  if (d.open) return openTicket(d.open);
  if (d.newfor) { const t = get(d.newfor); return openForm(null, { business: t.business, owner: ownerOf(t.business), contact: t.contact }); }
  if (d.bizof) { const k = bizKey(get(d.bizof).business); $('ticketDlg').close(); return showBiz(k); }
  if ('new' in d) return openForm();
  if ('allbiz' in d) { S.biz = null; return render(); }
  if ('clear' in d) { $('r-scope').value = 'all'; $('r-biz').value = ''; S.q = $('search').value = ''; S.stage = S.period = 'all'; return render(); }
  if ('edit' in d) return openForm(get(S.openId));
  if ('reopen' in d) return write(S.store.update(S.openId, { status: 'sent', completedOn: '', closedOn: '' }, entry('Reopened the ticket')), 'Ticket reopened');
  if ('delete' in d) { const t = get(S.openId); $('delText').textContent = `${t.business}, ${t.supportType}. It will be removed for everyone and can't be brought back.`; return $('deleteDlg').showModal(); }
  if (b) return;
  const card = e.target.closest('[data-id],[data-biz]');
  if (card && !String(getSelection())) card.dataset.id ? openTicket(card.dataset.id) : showBiz(card.dataset.biz);
});
$('view').addEventListener('click', e => { const c = e.target.closest('[data-biz]'); if (c && e.target.closest('button')) showBiz(c.dataset.biz); });
document.querySelectorAll('dialog').forEach(d => d.addEventListener('click', e => { if (e.target === d && d.id === 'ticketDlg') { const r = d.getBoundingClientRect(); if (e.clientX < r.left) d.close(); } }));
$('ticketDlg').addEventListener('close', () => { S.openId = null; });
$('delYes').onclick = () => { const id = S.openId; $('deleteDlg').close(); $('ticketDlg').close(); write(S.store.remove(id), 'Ticket deleted'); };
function setSort(by, dir) { S.sort[S.tab] = { by, dir }; try { localStorage.setItem('feist-ticket-sort', JSON.stringify(S.sort)); } catch {} render(); }
$('sort').onchange = e => { const [by, dir] = e.target.value.split(':'); setSort(by, +dir); };
$('search').oninput = e => { S.news = false; S.q = e.target.value; S.biz = null; render(); };
$('prev').onclick = () => { S.offset--; render(); };
$('next').onclick = () => { S.offset++; render(); };
$('from').onchange = e => { S.from = e.target.value; render(); };
$('to').onchange = e => { S.to = e.target.value; render(); };
$('newBtn').onclick = () => openForm();
$('settingsBtn').onclick = () => { $('set-warn').value = S.settings.warnDays; $('set-late').value = S.settings.lateDays; $('setErr').hidden = $('alertNote').hidden = true; $('set-sound').checked = prefs.sound; $('alertRow').hidden = !canAlert; $('set-alert').checked = prefs.alert && canAlert && Notification.permission === 'granted'; $('settingsDlg').showModal(); };
$('set-alert').onchange = async e => {
  if (e.target.checked && await Notification.requestPermission() !== 'granted') { e.target.checked = false; $('alertNote').hidden = false; }
};
$('settingsForm').onsubmit = e => {
  e.preventDefault();
  const warnDays = +$('set-warn').value, lateDays = +$('set-late').value;
  if (lateDays <= warnDays) { $('setErr').textContent = 'The red flag needs more days than the yellow flag.'; $('setErr').hidden = false; return; }
  prefs.sound = $('set-sound').checked; prefs.alert = $('set-alert').checked;
  try { localStorage.setItem('feist-alerts', JSON.stringify(prefs)); } catch {}
  if (warnDays !== S.settings.warnDays || lateDays !== S.settings.lateDays) write(S.store.saveSettings({ warnDays, lateDays }), 'Settings saved'); else toast('Settings saved'); $('settingsDlg').close();
};
$('signOut').onclick = $('gateOut').onclick = () => S.store.signOut().catch(() => toast('Could not sign out. Try again.'));
wide.addEventListener('change', render);
let today = ymd();
const tick = () => { if (ymd() !== today) { today = ymd(); render(); } };
setInterval(tick, 60000); document.addEventListener('visibilitychange', () => { tick(); if (!document.hidden && S.loaded && S.unread.has(S.openId)) { readOpen(); render(); } });

/* ---------- start ---------- */
function gate(msg, signIn, out) { $('app').hidden = true; $('gate').hidden = false; $('gateMsg').textContent = msg; $('signIn').hidden = !signIn; $('gateOut').hidden = !out; }
$('signIn').onclick = async () => {
  try { await S.store.signIn(); } catch (e) {
    if (['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(e.code)) return;
    console.error(e);
    gate(e.code === 'auth/popup-blocked' ? 'Your browser blocked the Google window. Allow pop-ups for this site, then try again.' : 'Google sign-in did not go through. Check your connection and try again.', true);
  }
};
async function start() {
  const demo = window.FEIST_DEMO || new URLSearchParams(location.search).has('demo');
  S.store = demo ? (await import('./store-demo.js?v=20261229194747')).demoStore() : (await import('./store-firebase.js?v=20261229194747')).firebaseStore();
  $('demoNote').hidden = !demo; $('signOut').hidden = demo;
  let stop;
  S.store.onUser(u => {
    stop?.(); stop = null; S.user = u; S.loaded = false; S.tickets = []; S.unread = new Map(); document.title = 'Feist service tickets';
    if (!u) return gate('Sign in with your Feist email to see and manage tickets.', true);
    $('whoami').textContent = demo ? 'Preview mode' : `Signed in as ${u.email}`;
    gate('Loading tickets…');
    stop = S.store.watch(list => { takeTickets(list); S.loaded = true; $('gate').hidden = true; $('app').hidden = false; render(); },
      s => { S.settings = { ...DEFAULTS, ...s }; render(); },
      err => { console.error(err); document.querySelectorAll('dialog[open]').forEach(d => d.close()); gate(err.code === 'permission-denied' ? `${u.email} does not have access to these tickets.` : 'The tickets could not be loaded. Check your connection and reload.', false, true); });
  });
}
start().catch(e => { console.error(e); gate('The app could not load. Check your connection and reload the page.'); });

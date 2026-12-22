const NAMES = { marvel: 'Marvel', anime: 'Anime', games: 'Games' };
const COLORS = { marvel: '#c4122f', anime: '#3b2cc4', games: '#00664d' };
const STATUS = { want: 'Want to', doing: 'In progress', done: 'Finished' };
const $ = (id) => document.getElementById(id);
const app = $('app'), tabs = $('tabs'), sheet = $('sheet'), toast = $('toast');

const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage is optional */ } },
};
const state = { list: store.get('hub:list') in NAMES ? store.get('hub:list') : 'marvel', status: '', facet: '', search: '', data: {}, error: {} };
for (const l in NAMES) state.data[l] = store.get(`hub:${l}`);

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter((k) => k != null && k !== false));
  return el;
}

async function api(body, list) {
  let res;
  try {
    res = await fetch(body ? '/api/hub' : `/api/hub?list=${list}`, body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch { throw new Error('You are offline. Reconnect and try again.'); }
  const data = await res.json().catch(() => ({ error: 'The app did not respond. Try again in a moment.' }));
  if (res.ok) return data;
  if (data.code === 'signin' && body?.action !== 'signin') signIn();
  throw Object.assign(new Error(data.error), { code: data.code });
}

/* ---------- ranking ---------- */

const long = (i) => i.name.length > 26 && 'long';
const show = (n) => String(Math.round(n * 10) / 10);
function scoreOf(ratings, weights) {
  let total = 0, missing = 0;
  for (const c in weights) ratings[c] ? total += ratings[c] * weights[c] : missing++;
  return { total: Math.round(total * 100) / 100, missing };
}
function ranked(list) {
  const { items, weights } = state.data[list];
  const byWeight = Object.keys(weights).sort((a, b) => weights[b] - weights[a]);
  const all = items.map((i) => ({ ...i, ...scoreOf(i.ratings, weights) }));
  const done = all.filter((i) => !i.missing).sort((a, b) => {
    if (b.total !== a.total) return b.total - a.total;
    for (const c of byWeight) if (b.ratings[c] !== a.ratings[c]) return b.ratings[c] - a.ratings[c];
    return a.name.localeCompare(b.name);
  }).map((i, n) => ({ ...i, rank: n + 1 }));
  return { done, open: all.filter((i) => i.missing).sort((a, b) => a.name.localeCompare(b.name)) };
}
function best(list, count) {
  const seen = new Set();
  return ranked(list).done.filter((i) => {
    const series = i.facets.Series?.[0];
    if (!series) return true;
    return !seen.has(series) && seen.add(series);
  }).slice(0, count);
}
// Marvel had no status before this app, so a fully graded title counts as finished.
const statusOf = (i) => i.status || (i.missing ? null : 'done');

/* ---------- main screen ---------- */

const pending = {};
function refresh(list) {
  return pending[list] ||= api(null, list).then((data) => {
    state.data[list] = data;
    delete state.error[list];
    store.set(`hub:${list}`, data);
  }).catch((e) => { state.error[list] = e; }).finally(() => { delete pending[list]; if (state.list === list) renderRows(); });
}

function segment(options, value, onpick) {
  const el = h('div', { class: 'seg', role: 'group' });
  const draw = (v) => el.replaceChildren(...Object.entries(options).map(([k, label]) =>
    h('button', { type: 'button', 'aria-pressed': String(k === v), onclick: () => { draw(k); onpick(k); } }, label)));
  draw(value);
  return el;
}

let rowsEl;
function render() {
  const { list } = state;
  document.body.dataset.list = list;
  document.querySelector('meta[name=theme-color]').content = COLORS[list];
  document.documentElement.style.background = COLORS[list];
  tabs.hidden = false;
  tabs.replaceChildren(...Object.entries(NAMES).map(([k, label]) => h('button', {
    'aria-current': k === list && 'page',
    onclick: () => { Object.assign(state, { list: k, status: '', facet: '', search: '' }); store.set('hub:list', k); render(); scrollTo(0, 0); refresh(k); },
  }, label)));
  rowsEl = h('div');
  app.replaceChildren(
    h('header', { class: 'top' }, h('h1', {}, NAMES[list]),
      h('div', { class: 'actions' },
        h('button', { class: 'btn dark', onclick: () => state.data[list] && openBoard(10) }, 'Top 10'),
        h('button', { class: 'btn', onclick: () => state.data[list] && openAdd() }, 'Add'))),
    h('div', { class: 'tools' },
      h('input', { class: 'field', type: 'search', placeholder: 'Search', 'aria-label': 'Search titles', oninput: (e) => { state.search = e.target.value; renderRows(); } }),
      h('select', { class: 'field', id: 'facet', 'aria-label': 'Filter', onchange: (e) => { state.facet = e.target.value; renderRows(); } })),
    segment({ '': 'All', ...STATUS }, state.status, (v) => { state.status = v; renderRows(); }),
    rowsEl);
  renderRows();
}

function fillFacets(items) {
  const groups = {};
  for (const i of items) for (const f in i.facets) for (const v of i.facets[f]) (groups[f] ||= new Set()).add(v);
  $('facet').replaceChildren(h('option', { value: '' }, 'Everything'), ...Object.entries(groups).map(([f, set]) =>
    h('optgroup', { label: f }, [...set].sort().map((v) => h('option', { value: `${f}|${v}`, selected: state.facet === `${f}|${v}` }, v)))));
}

function renderRows() {
  if (!rowsEl) return;
  const data = state.data[state.list], error = state.error[state.list];
  if (!data) {
    rowsEl.replaceChildren(h('p', { class: 'empty' }, error ? error.message : 'Loading from Notion. The first time takes a few seconds.'),
      error ? h('button', { class: 'btn', onclick: () => { delete state.error[state.list]; renderRows(); refresh(state.list); } }, 'Try again') : '');
    return;
  }
  fillFacets(data.items);
  const [f, v] = state.facet.split('|'), q = state.search.trim().toLowerCase();
  const fits = (i) => (!state.status || statusOf(i) === state.status) && (!v || i.facets[f]?.includes(v)) && i.name.toLowerCase().includes(q);
  const { done, open } = ranked(state.list);
  const a = done.filter(fits), b = open.filter(fits);
  const row = (i, ...cells) => h('li', { class: long(i) }, h('button', { onclick: () => openGrade(i.id) }, ...cells));
  rowsEl.replaceChildren(...[
    error && h('p', { class: 'note' }, `Showing your last saved copy. ${error.message}`),
    !data.fromNotion && h('p', { class: 'note' }, 'The weights could not be read from Notion, so the ones from December 2026 are in use.'),
    a.length && h('ol', { class: 'rows ranked' }, a.map((i) => row(i, h('span', { class: 'num rank' }, i.rank), h('span', { class: 'name' }, i.name), h('span', { class: 'num score' }, show(i.total))))),
    b.length && h('h2', { class: 'sub' }, 'Not graded yet'),
    b.length && h('ul', { class: 'rows plain' }, b.map((i) => row(i, h('span', { class: 'name' }, i.name), h('span', { class: 'score' }, STATUS[statusOf(i)] || 'No status')))),
    !a.length && !b.length && h('p', { class: 'empty' }, 'Nothing matches. Clear the search or filters, or add a new title.'),
  ].filter(Boolean));
}

/* ---------- sheets ---------- */

let locked = false;
sheet.addEventListener('cancel', (e) => { if (locked) e.preventDefault(); });
function openSheet(el) { locked = false; sheet.replaceChildren(el); if (!sheet.open) sheet.showModal(); sheet.scrollTop = 0; }
const closeSheet = () => sheet.close();
let toastTimer;
function say(message) { toast.textContent = message; toast.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.classList.remove('show'), 2600); }
function persist(list) { store.set(`hub:${list}`, state.data[list]); if (list === state.list) renderRows(); }

function openGrade(id) {
  const { list } = state, { weights, words, items } = state.data[list];
  const item = items.find((i) => i.id === id);
  const draft = { ...item.ratings }, startStatus = statusOf({ ...item, ...scoreOf(item.ratings, weights) });
  let status = startStatus, busy = false;
  const total = h('span', { class: 'num', 'aria-live': 'polite' }), close = h('button', { class: 'link', type: 'button', onclick: closeSheet });
  const error = h('p', { class: 'error', role: 'alert' }), saveBtn = h('button', { class: 'btn', type: 'button', onclick: save }, 'Save');
  const changes = () => Object.fromEntries(Object.entries(draft).filter(([c, v]) => item.ratings[c] !== v));
  const update = () => {
    locked = busy || status !== startStatus || Object.keys(changes()).length > 0;
    total.textContent = show(scoreOf(draft, weights).total);
    close.textContent = locked ? 'Discard changes' : 'Close';
    close.disabled = busy;
    saveBtn.disabled = busy || !locked;
    saveBtn.textContent = busy ? 'Saving to Notion' : 'Save';
  };
  const category = (c) => {
    const word = h('span'), scale = h('div', { class: 'scale' });
    const draw = () => {
      word.textContent = draft[c] ? words[draft[c]] || draft[c] : 'Not graded';
      [...scale.children].forEach((b, n) => { b.classList.toggle('on', n + 1 < draft[c]); b.setAttribute('aria-pressed', String(n + 1 === draft[c])); });
    };
    for (let n = 1; n <= 10; n++) scale.append(h('button', { type: 'button', 'aria-label': `${n}, ${words[n] || ''}`, onclick: () => { if (busy) return; draft[c] = n; draw(); update(); } }, n));
    draw();
    return h('fieldset', { class: 'cat' }, h('legend', {}, h('span', {}, `${c} ×${weights[c]}`), word), scale);
  };
  async function save() {
    const ratings = changes(), newStatus = status !== startStatus ? status : null;
    busy = true; error.textContent = ''; update();
    try {
      await api({ action: 'save', list, id, ratings, status: newStatus });
      const live = state.data[list].items.find((i) => i.id === id) || item;
      Object.assign(live.ratings, ratings);
      if (newStatus) live.status = newStatus;
      persist(list); closeSheet(); say('Saved to Notion');
    } catch (e) { busy = false; error.textContent = e.message; update(); }
  }
  openSheet(h('div', { class: 'panel' },
    h('div', { class: 'bar' }, close),
    h('div', { class: 'head' }, h('h2', {}, item.name), total),
    segment(STATUS, status, (v) => { status = v; update(); }),
    Object.keys(weights).sort((a, b) => weights[b] - weights[a]).map(category),
    error, h('div', { class: 'foot' }, saveBtn)));
  update();
}

function openAdd() {
  const { list } = state, { series, items } = state.data[list];
  let status = 'want', busy = false;
  const name = h('input', { class: 'field', id: 'new-name', required: true, maxlength: 200, autocomplete: 'off' });
  const pick = list === 'games' && h('select', { class: 'field', id: 'new-series' }, h('option', { value: '' }, 'None'), [...series].sort().map((s) => h('option', { value: s }, s)));
  const error = h('p', { class: 'error', role: 'alert' }), btn = h('button', { class: 'btn' }, 'Add to Notion');
  const close = h('button', { class: 'link', type: 'button', onclick: closeSheet }, 'Close');
  const submit = async (e) => {
    e.preventDefault();
    const title = name.value.trim();
    if (busy || !title) return;
    if (items.some((i) => i.name.toLowerCase() === title.toLowerCase())) { error.textContent = `${title} is already on this list.`; return; }
    busy = locked = btn.disabled = close.disabled = true; btn.textContent = 'Adding to Notion'; error.textContent = '';
    try {
      const { item } = await api({ action: 'add', list, name: title, status, series: pick ? pick.value : '' });
      state.data[list].items.push(item);
      persist(list); openGrade(item.id); say('Added to Notion');
    } catch (err) { busy = locked = btn.disabled = close.disabled = false; btn.textContent = 'Add to Notion'; error.textContent = err.message; }
  };
  openSheet(h('div', { class: 'panel' }, h('div', { class: 'bar' }, close),
    h('form', { onsubmit: submit }, h('h2', { style: 'font-size:56px' }, `Add to ${NAMES[list]}`),
      h('label', { for: 'new-name' }, 'Title'), name,
      h('label', {}, 'Status'), segment(STATUS, status, (v) => { status = v; }),
      pick && h('label', { for: 'new-series' }, 'Series'), pick || '', error, btn)));
  name.focus();
}

function openBoard(count) {
  const { list } = state;
  openSheet(h('div', { class: `panel board${count > 10 ? ' long' : ''}` },
    h('div', { class: 'bar' }, h('button', { class: 'link', type: 'button', onclick: closeSheet }, 'Close'),
      list === 'games' && segment({ 10: 'Top 10', 25: 'Top 25' }, String(count), (v) => openBoard(Number(v)))),
    h('h2', {}, `Top ${count} ${NAMES[list]}`),
    h('ol', {}, best(list, count).map((i, n) => h('li', { class: long(i) }, h('span', { class: 'num' }, n + 1), h('span', { class: 'name' }, i.name), h('span', { class: 'num' }, show(i.total)))))));
}

function signIn() {
  if (sheet.open) closeSheet();
  tabs.hidden = true; rowsEl = null;
  const code = h('input', { class: 'field', id: 'code', type: 'password', autocomplete: 'current-password', required: true });
  const error = h('p', { class: 'error', role: 'alert' }), btn = h('button', { class: 'btn' }, 'Open my rankings');
  app.replaceChildren(h('form', { class: 'signin', onsubmit: async (e) => {
    e.preventDefault(); btn.disabled = true; error.textContent = '';
    try { await api({ action: 'signin', passcode: code.value }); start(); } catch (err) { error.textContent = err.message; btn.disabled = false; }
  } }, h('h1', {}, 'Ranking Hub'), h('label', { for: 'code' }, 'Passcode'), code, error, h('div', {}, btn)));
}

async function start() {
  render();
  await refresh(state.list);
  if (state.error[state.list]?.code) return;
  for (const l in NAMES) if (l !== state.list) await refresh(l);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && rowsEl && !sheet.open) refresh(state.list); });
start();

const NAMES = { marvel: 'Marvel', anime: 'Anime', games: 'Games' };
const icon = (d) => { const el = document.createElement('span'); el.className = 'icon'; el.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`; return el; };
const ICONS = {
  marvel: '<rect x="3.5" y="5" width="17" height="14" rx="3"/><path d="M8 5v14M16 5v14M3.5 9.7H8M3.5 14.3H8M16 9.7h4.5M16 14.3h4.5"/>',
  anime: '<rect x="3" y="7" width="18" height="12.5" rx="3"/><path d="M8.5 3l3.5 4 3.5-4"/>',
  games: '<path d="M7.5 7h9a5 5 0 0 1 4.9 4l.9 4.3a2.6 2.6 0 0 1-4.6 2.1L16 15H8l-1.7 2.4a2.6 2.6 0 0 1-4.6-2.1L2.6 11a5 5 0 0 1 4.9-4z"/><path d="M8.5 9.5v3M7 11h3M15.5 11h.01"/>',
  add: '<path d="M12 5v14M5 12h14"/>',
  filter: '<path d="M5 8h14M8 12h8M10.5 16h3"/>',
  wall: '<rect x="4" y="4" width="6.5" height="7" rx="1.6"/><rect x="13.5" y="4" width="6.5" height="7" rx="1.6"/><rect x="4" y="13.5" width="6.5" height="7" rx="1.6"/><rect x="13.5" y="13.5" width="6.5" height="7" rx="1.6"/>',
  list: '<path d="M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01"/>',
};
const STATUS = { want: 'Want to', doing: 'In progress', done: 'Finished' };
const $ = (id) => document.getElementById(id);
const app = $('app'), tabs = $('tabs'), sheet = $('sheet'), toast = $('toast');

const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage is optional */ } },
};
const state = { list: store.get('hub:list') in NAMES ? store.get('hub:list') : 'marvel', status: '', facet: '', search: '', view: store.get('hub:view') || 'list', data: {}, error: {} };
for (const l in NAMES) state.data[l] = store.get(`hub2:${l}`);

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

const show = (n) => String(Math.round(n * 10) / 10);
function scoreOf(ratings, weights) {
  let total = 0, missing = 0;
  for (const c in weights) ratings[c] ? total += ratings[c] * weights[c] : missing++;
  return { total: Math.round(total * 100) / 100, missing };
}
function ranked(list, items = state.data[list].items) {
  const { weights } = state.data[list];
  const byWeight = Object.keys(weights).sort((a, b) => weights[b] - weights[a]);
  const all = items.map((i) => ({ ...i, ...scoreOf(i.ratings, weights) }));
  const done = all.filter((i) => !i.missing).sort((a, b) => {
    if (b.total !== a.total) return b.total - a.total;
    for (const c of byWeight) if (b.ratings[c] !== a.ratings[c]) return b.ratings[c] - a.ratings[c];
    return a.name.localeCompare(b.name);
  }).map((i, n) => ({ ...i, rank: n + 1 }));
  return { done, open: all.filter((i) => i.missing).sort((a, b) => a.name.localeCompare(b.name)) };
}
// Where a title would land with the grades on screen, before anything is saved.
function standing(list, id, draft) {
  const { items, weights } = state.data[list];
  const { missing } = scoreOf(draft, weights);
  if (missing) return `${missing} ${missing === 1 ? 'category' : 'categories'} left to rank it`;
  const before = ranked(list).done.find((i) => i.id === id)?.rank;
  const { done } = ranked(list, items.map((i) => (i.id === id ? { ...i, ratings: draft } : i)));
  const at = done.findIndex((i) => i.id === id), move = before ? before - (at + 1) : 0;
  const near = done[at + 1] ? `just above ${done[at + 1].name}` : done[at - 1] ? `just below ${done[at - 1].name}` : '';
  return `#${at + 1}${move ? `, ${move > 0 ? 'up' : 'down'} ${Math.abs(move)}` : ''}${near ? `, ${near}` : ''}`;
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
    store.set(`hub2:${list}`, data);
  }).catch((e) => { state.error[list] = e; }).finally(() => { delete pending[list]; if (state.list === list) renderRows(); });
}

function segment(options, value, onpick) {
  const el = h('div', { class: 'seg', role: 'group' });
  const draw = (v) => el.replaceChildren(...Object.entries(options).map(([k, label]) =>
    h('button', { type: 'button', 'aria-pressed': String(k === v), onclick: () => { draw(k); onpick(k); } }, label)));
  draw(value);
  return el;
}

let rowsEl, headEl;
const swap = (list) => { Object.assign(state, { list, status: '', facet: '', search: '' }); store.set('hub:list', list); render(); scrollTo(0, 0); refresh(list); };
const filterCount = () => (state.status ? 1 : 0) + (state.facet ? 1 : 0);

function render() {
  const { list } = state;
  document.body.dataset.list = list;
  tabs.hidden = false;
  tabs.replaceChildren(
    h('div', { class: 'dock' }, Object.entries(NAMES).map(([k, label]) => h('button', { class: 'tab', 'aria-current': k === list && 'page', onclick: () => swap(k) }, icon(ICONS[k]), label))),
    h('button', { class: 'round add', 'aria-label': `Add to ${NAMES[list]}`, onclick: () => state.data[list] && openAdd() }, icon(ICONS.add)));
  rowsEl = h('div', { class: 'body' }); headEl = h('div');
  const panel = h('div', { class: 'filters', id: 'filters', hidden: true },
    segment({ '': 'All', ...STATUS }, state.status, (v) => { state.status = v; renderRows(); }),
    h('select', { class: 'field', id: 'facet', 'aria-label': 'Filter by details', onchange: (e) => { state.facet = e.target.value; renderRows(); } }));
  const toggle = h('button', { class: 'round', id: 'filter-btn', 'aria-label': 'Filter', 'aria-expanded': 'false', 'aria-controls': 'filters', onclick: () => { panel.hidden = !panel.hidden; toggle.setAttribute('aria-expanded', String(!panel.hidden)); } }, icon(ICONS.filter));
  const view = h('button', { class: 'round', id: 'view-btn', onclick: () => { state.view = state.view === 'wall' ? 'list' : 'wall'; store.set('hub:view', state.view); drawView(); renderRows(); } });
  const drawView = () => { const next = state.view === 'wall' ? 'list' : 'wall'; view.replaceChildren(icon(ICONS[next])); view.setAttribute('aria-label', next === 'wall' ? 'Show as posters' : 'Show as list'); };
  drawView();
  app.replaceChildren(
    h('header', { class: 'top' },
      h('div', { class: 'wrap' }, h('div', { class: 'title' }, h('h1', {}, NAMES[list]),
        h('button', { class: 'pill', onclick: () => state.data[list] && openBoard(10) }, 'Top 10')), headEl)),
    h('div', { class: 'wrap' }, h('div', { class: 'tools' },
      h('input', { class: 'field', type: 'search', placeholder: 'Search', 'aria-label': 'Search titles', oninput: (e) => { state.search = e.target.value; renderRows(); } }), toggle, view), panel, rowsEl));
  renderRows();
}

function poster(i, eager) {
  const tone = [...i.name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % 5;
  const el = h('span', { class: `poster tone${tone}`, 'aria-hidden': 'true', 'data-first': i.name.replace(/^(the|a) /i, '')[0].toUpperCase() }, h('span', { class: i.name.length > 26 ? 'long' : null }, i.name));
  if (i.poster) {
    const img = h('img', { alt: '', loading: eager ? 'eager' : 'lazy', decoding: 'async', referrerpolicy: 'no-referrer', onload: () => el.classList.add('ready'), onerror: () => img.remove() });
    img.src = i.poster;
    el.append(img);
  }
  return el;
}
function meta(i) {
  const f = i.facets, facts = state.list === 'marvel' ? [f.Type?.[0]?.replace('TV Shows', 'Series'), f.Phase?.[0]] : state.list === 'games' ? [f.Console?.[0]] : (f.Genre || []).slice(0, 2);
  const s = statusOf(i);
  return [s !== 'done' && STATUS[s], ...facts].filter(Boolean).join(', ');
}

function fillFacets(items) {
  const groups = {};
  for (const i of items) for (const f in i.facets) for (const v of i.facets[f]) (groups[f] ||= new Set()).add(v);
  const labels = Object.fromEntries(state.data[state.list].fields.map((x) => [x.key, x.label]));
  $('facet').replaceChildren(h('option', { value: '' }, 'Everything'), ...Object.entries(groups).map(([f, set]) =>
    h('optgroup', { label: labels[f] || f }, [...set].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map((v) => h('option', { value: `${f}|${v}`, selected: state.facet === `${f}|${v}` }, v)))));
}

function renderRows() {
  if (!rowsEl) return;
  const data = state.data[state.list], error = state.error[state.list];
  if (!data) {
    headEl.replaceChildren();
    rowsEl.replaceChildren(h('p', { class: 'empty' }, error ? error.message : 'Loading from Notion. The first time takes a few seconds.'),
      error ? h('button', { class: 'btn', onclick: () => { delete state.error[state.list]; renderRows(); refresh(state.list); } }, 'Try again') : '');
    return;
  }
  fillFacets(data.items);
  const n = filterCount();
  $('filter-btn').setAttribute('aria-label', n ? `Filter, ${n} on` : 'Filter');
  $('filter-btn').classList.toggle('on', n > 0);
  const [f, v] = state.facet.split('|'), q = state.search.trim().toLowerCase();
  const fits = (i) => (!state.status || statusOf(i) === state.status) && (!v || i.facets[f]?.includes(v)) && i.name.toLowerCase().includes(q);
  const { done, open } = ranked(state.list);
  let a = done.filter(fits);
  const b = open.filter(fits), wall = state.view === 'wall', plain = !n && !q;
  const lead = plain && a[0];
  headEl.replaceChildren(lead ? h('button', { class: 'lead', 'data-id': lead.id, onclick: () => openGrade(lead.id) }, h('span', { class: 'spot' }, poster(lead, true), h('span', { class: 'num one' }, '1')),
    h('span', { class: 'lead-text' }, h('span', { class: `lead-name${lead.name.length > 26 ? ' long' : ''}` }, lead.name), h('span', { class: 'meta' }, meta(lead)), h('span', { class: 'num big' }, show(lead.total)))) : '');
  if (lead) a = a.slice(1);
  const row = (i) => h('li', { class: i.rank && i.rank < 4 && 'near' }, h('button', { 'data-id': i.id, onclick: () => openGrade(i.id) },
    !wall && h('span', { class: 'num rank' }, i.rank || ''), poster(i),
    wall ? h('span', { class: 'cap' }, h('span', { class: 'num' }, i.rank || ''), h('span', {}, i.missing ? STATUS[statusOf(i)] || 'Not graded' : show(i.total)), h('span', { class: 'sr' }, i.name))
      : h('span', { class: 'text' }, h('span', { class: 'name' }, i.name), h('span', { class: 'meta' }, meta(i))),
    !wall && h('span', { class: i.missing ? 'todo' : 'num score' }, i.missing ? 'Grade' : show(i.total))));
  const kind = wall ? 'wall' : 'rows';
  rowsEl.replaceChildren(...[
    error && h('p', { class: 'note' }, `Showing your last saved copy. ${error.message}`),
    !data.fromNotion && h('p', { class: 'note' }, 'The weights could not be read from Notion, so the ones from December 2026 are in use.'),
    a.length && h('ol', { class: kind }, a.map(row)),
    b.length && h('h2', { class: 'sub' }, 'Not graded yet'),
    b.length && h('ul', { class: `${kind} open` }, b.map(row)),
    !lead && !a.length && !b.length && h('div', { class: 'empty' }, h('p', {}, 'Nothing matches.'), h('button', { class: 'btn', onclick: render0 }, 'Clear search and filters')),
  ].filter(Boolean));
}
function render0() { Object.assign(state, { status: '', facet: '', search: '' }); render(); }

/* ---------- sheets ---------- */

let locked = false;
sheet.addEventListener('cancel', (e) => { if (locked) e.preventDefault(); });
function openSheet(el) { locked = false; sheet.replaceChildren(el); if (!sheet.open) sheet.showModal(); sheet.scrollTop = 0; }
const closeSheet = () => sheet.close();
let toastTimer, toastAt = 0;
function say(message) { toastAt = Date.now(); toast.textContent = message; toast.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.classList.remove('show'), 2600); }
function persist(list) { store.set(`hub2:${list}`, state.data[list]); if (list === state.list) renderRows(); }

function reveal(id) {
  const el = document.querySelector(`[data-id="${id}"]`);
  if (!el) return;
  el.scrollIntoView({ block: 'center' }); el.focus({ preventScroll: true });
  el.classList.add('moved'); setTimeout(() => el.classList.remove('moved'), 1600);
}

/* Every Notion detail for a list, as editable rows. `draft` is changed in place. */
function detailCard(list, draft, onchange) {
  const NEW = '+new';
  const set = (key, value) => { draft[key] = value; onchange(); };
  const newOption = (label, done) => {
    let closed = false;
    const finish = () => { if (closed) return; closed = true; done(input.value.trim().replaceAll(',', '')); };
    const input = h('input', { class: 'inline', 'aria-label': `New ${label.toLowerCase()}`, placeholder: `New ${label.toLowerCase()}`, maxlength: 100, autocomplete: 'off', onblur: finish,
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); finish(); } } });
    return input;
  };
  const build = {
    select({ key, label, options }, id) {
      const slot = h('div', { class: 'slot' });
      const draw = () => slot.replaceChildren(h('select', { id, class: 'inline', onchange: (e) => {
        if (e.target.value !== NEW) return set(key, e.target.value);
        const input = newOption(label, (v) => { if (v) { if (!options.includes(v)) options.push(v); set(key, v); } draw(); });
        slot.replaceChildren(input); input.focus();
      } }, h('option', { value: '' }, 'None'), [...new Set([...options, draft[key]])].filter(Boolean).map((o) => h('option', { value: o, selected: o === draft[key] }, o)), h('option', { value: NEW }, 'Add new')));
      draw();
      return slot;
    },
    multi_select({ key, label, options }) {
      const box = h('div', { class: 'chips', role: 'group', 'aria-label': label });
      const draw = () => box.replaceChildren(...[...new Set([...options, ...draft[key]])].map((o) => {
        const on = draft[key].includes(o);
        return h('button', { type: 'button', class: 'chip', 'aria-pressed': String(on), onclick: () => { set(key, on ? draft[key].filter((x) => x !== o) : [...draft[key], o]); draw(); } }, o);
      }), h('button', { type: 'button', class: 'chip new', onclick: (e) => {
        const input = newOption(label, (v) => { if (v) { if (!options.includes(v)) options.push(v); if (!draft[key].includes(v)) set(key, [...draft[key], v]); } draw(); });
        e.currentTarget.replaceWith(input); input.focus();
      } }, 'Add new'));
      draw();
      return box;
    },
    number: ({ key }, id) => { const el = h('input', { id, class: 'inline', type: 'number', inputmode: 'numeric', placeholder: 'None', oninput: (e) => set(key, e.target.value === '' ? '' : Number(e.target.value)) }); el.value = draft[key]; return el; },
    date: ({ key }, id) => { const el = h('input', { id, class: 'inline', type: 'date', onchange: (e) => set(key, e.target.value) }); el.value = draft[key]; return el; },
    rich_text: ({ key }, id) => { const el = h('textarea', { id, rows: 3, placeholder: 'None', oninput: (e) => set(key, e.target.value) }); el.value = draft[key]; return el; },
  };
  return h('div', { class: 'card details' }, state.data[list].fields.map((f) => {
    const id = `d-${f.key.replace(/\W/g, '')}`, tall = f.type === 'multi_select' || f.type === 'rich_text';
    return h('div', { class: `detail${tall ? ' tall' : ''}` }, f.type === 'multi_select' ? h('span', { class: 'label' }, f.label) : h('label', { for: id }, f.label), build[f.type](f, id));
  }));
}
const blankDetails = (list) => Object.fromEntries(state.data[list].fields.map((f) => [f.key, f.type === 'multi_select' ? [] : '']));
const changed = (now, before) => Object.fromEntries(Object.entries(now).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(before[k])));

function openGrade(id) {
  const { list } = state, { weights, words, items } = state.data[list];
  const item = items.find((i) => i.id === id);
  const draft = { ...item.ratings }, startStatus = statusOf({ ...item, ...scoreOf(item.ratings, weights) });
  const details = { ...blankDetails(list), ...structuredClone(item.details) }, startDetails = structuredClone(details);
  let status = startStatus, busy = false, active = null;
  const name = h('input', { class: 'inline', id: 'd-name', maxlength: 200, autocomplete: 'off', oninput: () => update() });
  const art = h('input', { class: 'inline', id: 'd-poster', type: 'url', inputmode: 'url', placeholder: 'Paste a new link', autocomplete: 'off', oninput: () => update() });
  name.value = item.name;
  const total = h('span', { class: 'num' }), place = h('p', { class: 'place', 'aria-live': 'polite' }), close = h('button', { class: 'link', type: 'button', onclick: closeSheet });
  const error = h('p', { class: 'error', role: 'alert' }), saveBtn = h('button', { class: 'btn', type: 'button', onclick: save }, 'Save');
  const changes = () => changed(draft, item.ratings);
  const edits = () => {
    const d = changed(details, startDetails), n = name.value.trim();
    return { ...(Object.keys(d).length ? { details: d } : {}), ...(n && n !== item.name ? { name: n } : {}), ...(art.value.trim() ? { poster: art.value.trim() } : {}) };
  };
  const update = () => {
    locked = busy || status !== startStatus || Object.keys(changes()).length > 0 || Object.keys(edits()).length > 0;
    total.textContent = show(scoreOf(draft, weights).total);
    place.textContent = standing(list, id, draft);
    close.textContent = locked ? 'Discard' : 'Close';
    close.disabled = busy;
    saveBtn.disabled = busy || !locked;
    saveBtn.textContent = busy ? 'Saving to Notion' : 'Save';
  };
  // One category at a time: hold or tap to pick it, then its slider moves. The rest stay locked and dim.
  const cats = h('div', { class: 'card cats' }), hint = h('p', { class: 'hint', 'aria-live': 'polite' });
  const activate = (c) => {
    active = c;
    cats.classList.toggle('focus', c !== null);
    for (const el of cats.children) el.classList.toggle('active', el.dataset.cat === c);
    hint.textContent = c === null ? 'Hold a category to grade it' : 'Slide, or tap a number';
  };
  const category = (c) => {
    const word = h('span'), scale = h('div', { class: 'scale' });
    const draw = () => {
      word.textContent = draft[c] ? words[draft[c]] || draft[c] : 'Not graded';
      scale.style.setProperty('--v', draft[c] || 0); scale.dataset.v = draft[c] || '';
      scale.querySelectorAll('button').forEach((b, n) => { b.classList.toggle('on', n + 1 <= (draft[c] || 0)); b.setAttribute('aria-pressed', String(n + 1 === draft[c])); });
    };
    const set = (n) => { if (busy || draft[c] === n) return; draft[c] = n; draw(); update(); };
    for (let n = 1; n <= 10; n++) scale.append(h('button', { type: 'button', 'aria-label': `${n}, ${words[n] || ''}`, onclick: (e) => { if (e.detail === 0) { activate(c); set(n); } } }, n)); // detail 0 is the keyboard
    const at = (x) => { const r = scale.getBoundingClientRect(); return Math.min(10, Math.max(1, Math.ceil(((x - r.left) / r.width) * 10))); };
    let hold = 0, sliding = false, from = null;
    const stop = () => { clearTimeout(hold); sliding = false; from = null; };
    const grab = (e) => { sliding = true; try { scale.setPointerCapture(e.pointerId); } catch { /* the finger already left */ } };
    scale.append(h('i', { class: 'track' }));
    draw();
    return h('fieldset', {
      class: 'cat', 'data-cat': c,
      onpointerdown: (e) => {
        if (busy || !e.isPrimary || e.button) return;
        const onScale = scale.contains(e.target);
        if (active === c) { if (onScale) { grab(e); set(at(e.clientX)); } return; }
        from = [e.clientX, e.clientY];
        hold = setTimeout(() => { activate(c); if (onScale) grab(e); }, 300);
      },
      onpointermove: (e) => {
        if (from && Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 8) { from = null; if (!sliding) clearTimeout(hold); }
        if (sliding && !from) set(at(e.clientX));
      },
      onpointerup: stop, onpointercancel: stop,
      onclick: () => { if (!busy && active !== c) activate(c); },
      oncontextmenu: (e) => e.preventDefault(),
      ontouchmove: (e) => { if (sliding && e.cancelable) e.preventDefault(); },
    }, h('legend', {}, h('span', {}, c, h('small', {}, `×${weights[c]}`)), word), scale);
  };
  async function save() {
    const ratings = changes(), newStatus = status !== startStatus ? status : null;
    if (!name.value.trim()) { error.textContent = 'Enter a title.'; return; }
    activate(null); busy = true; error.textContent = ''; update();
    try {
      const { item: saved } = await api({ action: 'save', list, id, ratings, status: newStatus, ...edits() });
      const live = state.data[list].items.find((i) => i.id === id) || item;
      Object.assign(live, saved, { ratings: { ...live.ratings, ...ratings } });
      persist(list); closeSheet(); reveal(id); say(standing(list, id, live.ratings).startsWith('#') ? `Saved. Now ${standing(list, id, live.ratings).split(',')[0]}` : 'Saved to Notion');
    } catch (e) { busy = false; error.textContent = e.message; update(); }
  }
  cats.append(...Object.keys(weights).sort((a, b) => weights[b] - weights[a]).map(category));
  const more = h('h3', { id: 'details' }, 'Details');
  openSheet(h('div', { class: 'panel', onclick: (e) => { if (active !== null && !e.target.closest('.cat')) activate(null); } },
    h('div', { class: 'bar' }, close, h('button', { class: 'link', type: 'button', onclick: () => more.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }, 'Details')),
    h('div', { class: 'head' }, poster(item, true), h('div', {}, h('h2', { class: item.name.length > 26 && 'long' }, item.name), place), total),
    segment(STATUS, status, (v) => { status = v; update(); }),
    hint, cats, more, detailCard(list, details, () => update()),
    h('div', { class: 'card details' }, h('div', { class: 'detail' }, h('label', { for: 'd-name' }, 'Title'), name), h('div', { class: 'detail' }, h('label', { for: 'd-poster' }, 'Poster'), art)),
    error, h('div', { class: 'foot' }, saveBtn)));
  activate(null); update();
}

function openAdd() {
  const { list } = state, { items } = state.data[list], details = blankDetails(list);
  let status = 'want', busy = false;
  const name = h('input', { class: 'field', id: 'new-name', required: true, maxlength: 200, autocomplete: 'off' });
  const art = h('input', { class: 'inline', id: 'new-poster', type: 'url', inputmode: 'url', placeholder: 'Paste an image link', autocomplete: 'off' });
  const error = h('p', { class: 'error', role: 'alert' }), btn = h('button', { class: 'btn' }, 'Add to Notion');
  const close = h('button', { class: 'link', type: 'button', onclick: closeSheet }, 'Close');
  const submit = async (e) => {
    e.preventDefault();
    const title = name.value.trim();
    if (busy || !title) return;
    if (items.some((i) => i.name.toLowerCase() === title.toLowerCase())) { error.textContent = `${title} is already on this list.`; return; }
    busy = locked = btn.disabled = close.disabled = true; btn.textContent = 'Adding to Notion'; error.textContent = '';
    try {
      const { item } = await api({ action: 'add', list, name: title, status, details: changed(details, blankDetails(list)), poster: art.value.trim() });
      state.data[list].items.push(item);
      persist(list); openGrade(item.id); say('Added to Notion');
    } catch (err) { busy = locked = btn.disabled = close.disabled = false; btn.textContent = 'Add to Notion'; error.textContent = err.message; }
  };
  openSheet(h('div', { class: 'panel' }, h('div', { class: 'bar' }, close),
    h('form', { onsubmit: submit }, h('h2', {}, `Add to ${NAMES[list]}`),
      h('label', { for: 'new-name' }, 'Title'), name,
      h('label', {}, 'Status'), segment(STATUS, status, (v) => { status = v; }),
      h('h3', {}, 'Details'), detailCard(list, details, () => {}),
      h('div', { class: 'card details' }, h('div', { class: 'detail' }, h('label', { for: 'new-poster' }, 'Poster'), art)), error, btn)));
  name.focus();
}

function openBoard(count) {
  const { list } = state, all = best(list, count), [first, ...rest] = all, wall = count > 10;
  openSheet(h('div', { class: `panel board${wall ? ' grid' : ''}` },
    h('div', { class: 'bar' }, h('h2', {}, `Top ${count} ${NAMES[list]}`), h('button', { class: 'link', type: 'button', onclick: closeSheet }, 'Close')),
    wall ? h('ol', {}, all.map((i, n) => h('li', {}, poster(i, true), h('span', { class: 'cap' }, h('span', { class: 'num' }, n + 1), show(i.total)), h('span', { class: 'sr' }, i.name))))
      : [first && h('div', { class: 'first' }, h('div', { class: 'spot' }, poster(first, true), h('span', { class: 'num one' }, '1')), h('div', { class: 'lead-text' }, h('p', { class: `lead-name${first.name.length > 26 ? ' long' : ''}` }, first.name), h('span', { class: 'num big' }, show(first.total)))),
        h('ol', { start: 2 }, rest.map((i, n) => h('li', {}, h('span', { class: 'num' }, n + 2), poster(i, true), h('span', { class: 'name' }, i.name), h('span', { class: 'num' }, show(i.total)))))],
    list === 'games' && segment({ 10: 'Top 10', 25: 'Top 25' }, String(count), (v) => openBoard(Number(v)))));
}

function signIn() {
  if (sheet.open) closeSheet();
  tabs.hidden = true; rowsEl = null; document.body.dataset.list = 'marvel';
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
addEventListener('scroll', () => { if (Date.now() - toastAt > 700) toast.classList.remove('show'); }, { passive: true });
document.addEventListener('visibilitychange', () => { if (!document.hidden && rowsEl && !sheet.open) refresh(state.list); });
start();

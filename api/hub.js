import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const BASE = process.env.NOTION_BASE_URL || 'https://api.notion.com/v1';
const VERSION = '2025-09-03';
const SESSION_DAYS = 180;

const LISTS = {
  marvel: {
    titles: '2e78b73d-981b-81ba-80ef-000b6c1683f0', name: 'Movie',
    scores: '2e78b73d-981b-81a9-a538-000ba056b2cd', link: 'MCU',
    statusType: 'select',
    write: { want: 'Want to', doing: 'In progress', done: 'Finished' },
    read: { 'Want to': 'want', 'In progress': 'doing', Finished: 'done' },
    fields: [['Type', 'select'], ['Phase', 'select'], ['Saga', 'select'], ['Installment', 'select'], ['Year', 'number']],
    facets: ['Type', 'Phase', 'Saga', 'Installment'],
    weights: { 'Storytelling & Themes': 3, 'Character Development': 2, 'Villain & Stakes': 2, 'Action & Visuals': 1.5, 'Emotional Resonance': 1, 'MCU Impact / Cohesion': 0.5 },
  },
  anime: {
    titles: '2e78b73d-981b-8134-838d-000b96bb3169', name: 'TV Show',
    scores: '2e78b73d-981b-8124-8106-000b004596ac', link: 'Review Category',
    statusType: 'status',
    write: { want: 'Want to', doing: 'Currently Watching', done: 'Finished' },
    read: { 'Want to': 'want', Ongoing: 'doing', 'Currently Watching': 'doing', Finished: 'done' },
    fields: [['Genre', 'multi_select'], ['Total Season', 'number', 'Seasons'], ['Return Date', 'date', 'Return date'], ['Synopsis', 'rich_text']],
    facets: ['Genre'],
    weights: { 'Emotional Impact': 2.6, Storytelling: 2.3, Character: 1.8, Animation: 1.6, Soundtrack: 1, 'Cultural Impact': 0.7 },
  },
  games: {
    titles: '2e78b73d-981b-81cb-9958-000b5327b0fd', name: 'Name',
    scores: '2e78b73d-981b-8122-a2c0-000b5df91440', link: 'Video Game List',
    statusType: 'status',
    write: { want: 'Not started', doing: 'In progress', done: 'Done' },
    read: { 'Not started': 'want', 'In progress': 'doing', Done: 'done' },
    fields: [['Console', 'select', 'Platform'], ['Genre', 'multi_select'], ['Series', 'select']],
    facets: ['Console', 'Genre', 'Series'],
    weights: { 'Overall Experience': 3, Gameplay: 2.5, 'Story/Online Experience': 2.5, Graphics: 1.5, 'Sound Track': 0.5 },
  },
};

class HubError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}
const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- sign in ---------- */

const sha = (s) => createHash('sha256').update(s).digest();
const same = (a, b) => timingSafeEqual(sha(a), sha(b));
const sign = (exp) => createHmac('sha256', sha(`${process.env.APP_PASSCODE}|${process.env.NOTION_TOKEN}`)).update(String(exp)).digest('hex');

function checkSetup() {
  if (!process.env.NOTION_TOKEN || !process.env.APP_PASSCODE) {
    throw new HubError(503, 'Add NOTION_TOKEN and APP_PASSCODE to this project in Vercel, then redeploy.', 'setup');
  }
  if (process.env.APP_PASSCODE.length < 8) {
    throw new HubError(503, 'APP_PASSCODE needs at least 8 characters. Change it in Vercel, then redeploy.', 'setup');
  }
}
function checkSession(request) {
  const cookie = (request.headers.get('cookie') || '').match(/(?:^|;\s*)hub=(\d+)\.([a-f0-9]{64})/);
  if (!cookie || Number(cookie[1]) < Date.now() || !same(cookie[2], sign(cookie[1]))) {
    throw new HubError(401, 'Enter your passcode.', 'signin');
  }
}

/* ---------- Notion ---------- */

async function notion(path, method = 'GET', body) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(BASE + path, {
      method,
      headers: { authorization: `Bearer ${process.env.NOTION_TOKEN}`, 'notion-version': VERSION, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    if (res.ok) return res.json();
    if ((res.status === 429 || res.status === 529) && attempt < 4) {
      await wait(Math.min(Number(res.headers.get('retry-after')) || 2 ** attempt, 20) * 1000);
      continue;
    }
    const detail = await res.json().catch(() => ({}));
    console.error('Notion', method, path.split('?')[0], res.status, detail.code, detail.message);
    if (res.status === 401) throw new HubError(502, 'Notion rejected the token. Check NOTION_TOKEN in Vercel.');
    if (res.status === 403 || res.status === 404) throw new HubError(502, 'The Ranking Hub connection cannot reach this list. Check its access in Notion.');
    throw new HubError(502, 'Notion did not respond as expected. Try again in a moment.');
  }
}

async function queryAll(id, schema, props, filter) {
  const params = props.filter((p) => schema[p])
    .map((p) => `filter_properties[]=${encodeURIComponent(decodeURIComponent(schema[p].id))}`).join('&');
  const rows = [];
  let cursor;
  do {
    const page = await notion(`/data_sources/${id}/query?${params}`, 'POST', { page_size: 100, start_cursor: cursor, filter });
    rows.push(...page.results);
    cursor = page.has_more ? page.next_cursor : null;
  } while (cursor);
  return rows;
}

/* The weights live inside a Notion formula as: Category == "Name", 2.5 */
export function readWeights(schema, fallback) {
  for (const prop of Object.values(schema)) {
    if (prop.type !== 'formula') continue;
    const found = {};
    for (const m of (prop.formula?.expression || '').matchAll(/==\s*"([^"]+)"\s*,\s*(\d+(?:\.\d+)?)/g)) {
      if (!/^\d+ - /.test(m[1])) found[m[1]] = Number(m[2]);
    }
    if (Object.keys(found).length) return { weights: found, fromNotion: true };
  }
  return { weights: fallback, fromNotion: false };
}
const text = (prop) => (prop?.title || []).map((t) => t.plain_text).join('').trim();
// Some older anime genres are one long option such as "Action, Drama", so they are split when read.
const READ = {
  select: (p) => p.select?.name || '',
  multi_select: (p) => [...new Set(p.multi_select.flatMap((o) => o.name.split(', ')))],
  number: (p) => p.number ?? '',
  date: (p) => p.date?.start?.slice(0, 10) || '',
  rich_text: (p) => p.rich_text.map((t) => t.plain_text).join(''),
};
const readField = (page, [key, type]) => (page.properties[key]?.type === type ? READ[type](page.properties[key]) : type === 'multi_select' ? [] : '');

const option = (v) => {
  const name = String(v).trim();
  if (!name || name.length > 100 || name.includes(',')) throw new HubError(400, 'Option names need 1 to 100 characters and no commas.');
  return { name };
};
const WRITE = {
  select: (v) => ({ select: v ? option(v) : null }),
  multi_select: (v) => ({ multi_select: (Array.isArray(v) ? v.slice(0, 50) : []).map(option) }),
  number: (v) => {
    if (v !== '' && v != null && !Number.isFinite(Number(v))) throw new HubError(400, 'Enter a number.');
    return { number: v === '' || v == null ? null : Number(v) };
  },
  date: (v) => {
    if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new HubError(400, 'Enter a full date.');
    return { date: v ? { start: v } : null };
  },
  rich_text: (v) => ({ rich_text: (String(v || '').slice(0, 10000).match(/[\s\S]{1,2000}/g) || []).map((content) => ({ text: { content } })) }),
};
const detailProps = (cfg, details = {}) => Object.fromEntries(cfg.fields.filter(([key]) => Object.hasOwn(details, key)).map(([key, type]) => [key, WRITE[type](details[key])]));
const titleProp = (cfg, name) => ({ [cfg.name]: { title: [{ text: { content: name } }] } });
function cleanName(name) {
  const clean = String(name || '').trim().slice(0, 200);
  if (!clean) throw new HubError(400, 'Enter a title.');
  return clean;
}
function iconProp(poster) {
  const image = String(poster || '').trim();
  if (!image) return {};
  if (!URL.canParse(image) || new URL(image).protocol !== 'https:' || image.length > 2000) throw new HubError(400, 'The poster link needs to start with https://');
  return { icon: { type: 'external', external: { url: image } } };
}
const grade = (row) => Number.parseInt(row.properties.Rating?.select?.name, 10) || null;

/* Posters are the page icons in Notion. Notion-hosted files get a fresh link on every read. */
function posterOf(icon) {
  const url = icon?.external?.url || icon?.file?.url || '';
  return /^https:\/\//.test(url) ? url.replace(/scale-to-width-down\/\d+/, 'scale-to-width-down/400') : null;
}

function toItem(cfg, page, ratings) {
  const p = page.properties;
  const raw = p.Status?.select?.name || p.Status?.status?.name;
  const details = Object.fromEntries(cfg.fields.map((f) => [f[0], readField(page, f)]));
  return {
    id: page.id, name: text(p[cfg.name]), status: cfg.read[raw] || null, ratings, poster: posterOf(page.icon), details,
    facets: Object.fromEntries(cfg.facets.map((f) => [f, [details[f]].flat().filter(Boolean)])),
  };
}

const schemas = (cfg) => Promise.all([notion(`/data_sources/${cfg.titles}`), notion(`/data_sources/${cfg.scores}`)])
  .then((all) => all.map((d) => d.properties));

async function readList(cfg) {
  const [titleSchema, scoreSchema] = await schemas(cfg);
  const [titles, scores] = await Promise.all([
    queryAll(cfg.titles, titleSchema, [cfg.name, 'Status', ...cfg.fields.map((f) => f[0])]),
    queryAll(cfg.scores, scoreSchema, ['Category', 'Rating', cfg.link]),
  ]);
  const { weights, fromNotion } = readWeights(scoreSchema, cfg.weights);
  const byTitle = new Map();
  for (const row of scores) {
    const category = text(row.properties.Category);
    const value = grade(row);
    if (!(category in weights) || !value) continue;
    for (const { id } of row.properties[cfg.link]?.relation || []) {
      const ratings = byTitle.get(id) || {};
      ratings[category] ??= value;
      byTitle.set(id, ratings);
    }
  }
  return {
    weights, fromNotion,
    words: Object.fromEntries((scoreSchema.Rating?.select?.options || []).map((o) => o.name.split(' - ')).filter((o) => o[1])),
    fields: cfg.fields.filter(([key, type]) => titleSchema[key]?.type === type).map(([key, type, label = key]) => ({
      key, type, label,
      options: (titleSchema[key][type].options || []).map((o) => o.name).filter((o) => !o.includes(',')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })),
    })),
    items: titles.map((t) => toItem(cfg, t, byTitle.get(t.id) || {})).filter((t) => t.name),
  };
}

const statusProp = (cfg, status) => (status ? { Status: { [cfg.statusType]: { name: cfg.write[status] } } } : {});
const scoreRow = (cfg, titleId, category, label) => notion('/pages', 'POST', {
  parent: { type: 'data_source_id', data_source_id: cfg.scores },
  properties: {
    Category: { title: [{ text: { content: category } }] },
    [cfg.link]: { relation: [{ id: titleId }] },
    ...(label ? { Rating: { select: { name: label } } } : {}),
  },
});

function checkStatus(cfg, status) {
  if (status != null && !Object.hasOwn(cfg.write, status)) throw new HubError(400, 'That status is not available.');
}

async function save(cfg, { id, status, ratings = {}, details, name, poster }) {
  if (!/^[0-9a-f-]{32,36}$/.test(id || '')) throw new HubError(400, 'That title could not be found.');
  checkStatus(cfg, status);
  const patch = { ...iconProp(poster), properties: { ...statusProp(cfg, status), ...detailProps(cfg, details), ...(name == null ? {} : titleProp(cfg, cleanName(name))) } };
  let page = await notion(`/pages/${id}`);
  if (page.parent?.data_source_id !== cfg.titles) throw new HubError(400, 'That title is not on this list.');

  if (Object.keys(ratings).length) {
    const schema = (await notion(`/data_sources/${cfg.scores}`)).properties;
    const { weights } = readWeights(schema, cfg.weights);
    const labels = schema.Rating.select.options.map((o) => o.name);
    const changes = Object.entries(ratings).map(([category, value]) => {
      const label = labels.find((l) => Number.parseInt(l, 10) === value);
      if (!(category in weights) || !label) throw new HubError(400, 'That grade is not available.');
      return { category, label };
    });
    const rows = await queryAll(cfg.scores, schema, ['Category', 'Rating', cfg.link], { property: cfg.link, relation: { contains: id } });
    for (const { category, label } of changes) {
      const matches = rows.filter((r) => text(r.properties.Category) === category);
      const row = matches.find(grade) || matches[0];
      if (!row) await scoreRow(cfg, id, category, label);
      else if (row.properties.Rating?.select?.name !== label) await notion(`/pages/${row.id}`, 'PATCH', { properties: { Rating: { select: { name: label } } } });
    }
  }
  if (patch.icon || Object.keys(patch.properties).length) page = await notion(`/pages/${id}`, 'PATCH', patch);
  const { ratings: _, ...item } = toItem(cfg, page, {});
  return { item };
}

async function add(cfg, { name, status, details, poster }) {
  checkStatus(cfg, status);
  const properties = { ...titleProp(cfg, cleanName(name)), ...statusProp(cfg, status || 'want'), ...detailProps(cfg, details) };
  const icon = iconProp(poster);
  const { properties: scoreSchema } = await notion(`/data_sources/${cfg.scores}`);
  const page = await notion('/pages', 'POST', {
    parent: { type: 'data_source_id', data_source_id: cfg.titles },
    ...icon,
    properties,
  });
  let complete = true;
  try {
    for (const category of Object.keys(readWeights(scoreSchema, cfg.weights).weights)) await scoreRow(cfg, page.id, category);
  } catch { complete = false; } // the title exists; grading it later fills in any missing rows
  return { item: toItem(cfg, page, {}), complete };
}

/* ---------- routes ---------- */

const handle = (fn) => async (request) => {
  try {
    checkSetup();
    return await fn(request);
  } catch (e) {
    if (e instanceof HubError) return json({ error: e.message, code: e.code }, e.status);
    console.error(e);
    return json({ error: 'Something went wrong. Try again in a moment.' }, 500);
  }
};
const pick = (list) => {
  if (!Object.hasOwn(LISTS, list || '')) throw new HubError(400, 'That list does not exist.');
  return LISTS[list];
};

export const GET = handle(async (request) => {
  checkSession(request);
  return json(await readList(pick(new URL(request.url, 'http://hub').searchParams.get('list'))));
});

export const POST = handle(async (request) => {
  if (!(request.headers.get('content-type') || '').startsWith('application/json')) throw new HubError(415, 'Send JSON.');
  const body = await request.json().catch(() => { throw new HubError(400, 'Send JSON.'); });
  if (body.action === 'signin') {
    await wait(700);
    if (!same(String(body.passcode || ''), process.env.APP_PASSCODE)) throw new HubError(401, 'That passcode did not match.', 'signin');
    const exp = Date.now() + SESSION_DAYS * 864e5;
    return json({ ok: true }, 200, { 'set-cookie': `hub=${exp}.${sign(exp)}; Path=/; Max-Age=${SESSION_DAYS * 86400}; HttpOnly; Secure; SameSite=Strict` });
  }
  checkSession(request);
  const cfg = pick(body.list);
  if (body.action === 'save') return json(await save(cfg, body));
  if (body.action === 'add') return json(await add(cfg, body));
  throw new HubError(400, 'Unknown action.');
});

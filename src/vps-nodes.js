/**
 * Node board data: the published node list, patrol samples from China's three carriers and from places overseas, and what
 * the board derives from them (current values, scores, filters, sorting). No DOM here. Missing readings stay null.
 */
import { AI_BLOCKED } from './ai-regions.js';
import { FALLBACK_FX } from './vps-catalog.js';
import { routeTier } from './vps-route.js';
import { convert, isEveningPeak } from './vps-views.js';

/** Where the patrols measure from: the carriers in China, and the places overseas where people keep a line node. */
export const CARRIER_KEYS = ['CT', 'CU', 'CM'];
export const RELAY_KEYS = ['HK', 'JP', 'US'];
export const SOURCE_NAMES = { CT: '电信', CU: '联通', CM: '移动', HK: '香港', JP: '东京', US: '洛杉矶' };
/** From China to a good line node in each place, in ms: the first leg of the way to a landing node. */
export const FIRST_LEG = { HK: 40, JP: 70, US: 170 };
/** Patrols kept per node, three hours apart: the strips, the medians and the scores all cover the same three days. */
export const SLOTS = 24;
/** A full day of patrols, so that every score has seen an evening. */
const MIN_PATROLS = 8;
/** A source that has been missing from the patrols for longer than this has no current reading. */
const STALE_MS = 7 * 3600e3;
/** Four missed patrols: the readings are still shown, with their time, but no longer say whether the node is up now. */
const OLD_MS = 12 * 3600e3;

const REGION_NAMES = {
  'US-W': '美西', 'US-C': '美中', 'US-E': '美东', HK: '香港', JP: '日本', SG: '新加坡', TW: '台湾', KR: '韩国', DE: '德国', NL: '荷兰', GB: '英国', FR: '法国',
  CA: '加拿大', AU: '澳大利亚', RU: '俄罗斯', MO: '澳门', MY: '马来西亚', FI: '芬兰', CH: '瑞士', PL: '波兰', LU: '卢森堡', LT: '立陶宛', BG: '保加利亚', MD: '摩尔多瓦', other: '其他',
};
const displayNames = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['zh-CN'], { type: 'region' }) : null;
export const regionName = code => REGION_NAMES[code] || displayNames?.of(code) || code;

const median = values => {
  const list = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!list.length) return null;
  const middle = list.length >> 1;
  return list.length % 2 ? list[middle] : (list[middle - 1] + list[middle]) / 2;
};
export const mean = values => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
const clamp = value => Math.min(1, Math.max(0, value));

/** Samples from several places (published snapshot, backend, this browser) as one list, oldest first. */
export function mergePings(...lists) {
  const byTime = new Map();
  for (const sample of lists.flat()) if (Number.isFinite(sample?.at)) byTime.set(sample.at, sample);
  return [...byTime.values()].sort((a, b) => a.at - b.at).slice(-SLOTS);
}

// ---------- Scores ----------

/** What a node is bought for, and the points each part is worth then; they add up to 100. Reasons: SCORING.md. */
export const ROLES = {
  line: { label: '线路机', weights: { stability: 50, latency: 30, price: 20 } },
  landing: { label: '落地机', weights: { stability: 35, exit: 25, price: 25, latency: 15 } },
};
/** A part without data counts half: leaving it out would put a node with a hidden price ahead of one that states it. */
const UNKNOWN = 0.5;

/**
 * How steady the readings from one source are, 0–1. Every reading is graded by its loss (halved per 5 %) and by how far its
 * latency is from the usual one (halved per 40 ms); the evening peak counts for half. "Usual" is the median of the same
 * probe city: probes change from patrol to patrol, and the distance between two cities says nothing about the node. In
 * place of a city, readings from overseas have the number of the hosting network when it is not the first choice.
 */
function steadiness(readings) {
  const cities = new Map();
  for (const [, avg, , city] of readings) if (avg !== null) cities.set(city, [...(cities.get(city) || []), avg]);
  const usual = new Map([...cities].map(([city, list]) => [city, median(list)]));
  const graded = readings.map(([at, avg, loss, city]) => {
    const drift = avg === null ? null : Math.abs(avg - usual.get(city));
    return { peak: isEveningPeak(at), loss, drift, grade: 0.5 ** (loss / 5 + (drift || 0) / 40) };
  });
  const evening = graded.filter(item => item.peak);
  const halves = [evening, graded.filter(item => !item.peak)].filter(half => half.length);
  return {
    steady: mean(halves.map(half => mean(half.map(item => item.grade)))),
    meanLoss: mean(graded.map(item => item.loss)), peakLoss: mean(evening.map(item => item.loss)),
    drift: mean(graded.map(item => item.drift).filter(Number.isFinite)),
  };
}

/** Where a price stands between a cheap and a dear one, on a log scale: 1 at `low` or below, 0 at `high` or above. */
const cheapness = (price, low, high) => clamp(Math.log(high / price) / Math.log(high / low));
/** Entry price per month and per TB of traffic, in USD at the catalog's own rate, so scores do not move with the live one. */
function priceValue(node) {
  const month = monthlyPrice(node, 'USD', FALLBACK_FX);
  if (month === null) return UNKNOWN;
  const traffic = node.offer.trafficGB?.[0];
  return mean([cheapness(month, 2, 40), ...(traffic > 0 ? [cheapness(month / traffic * 1000, 1, 50)] : [])]);
}

/**
 * Scores for both uses, 0–100. People reach a line node over all three carriers, so all three count. A landing node is
 * reached through a line node: it is judged from the place overseas that serves it best, with the way from China to there
 * added to its latency. Before that has a day of patrols the best carrier stands in, because loss that only some
 * carriers see is their route and not the node.
 */
function scoreNode(node, sources, { risk, native }) {
  const day = key => sources[key]?.count >= MIN_PATROLS;
  const answers = key => Boolean(sources[key]) && sources[key].median !== null;
  const speed = ms => (ms === null ? 0 : clamp((320 - ms) / 280));
  const none = (total, note) => ({ total, parts: [], note });
  const score = (role, values, more = {}) => {
    const parts = Object.entries(ROLES[role].weights).map(([key, max]) => ({ key, max, value: max * values[key] }));
    const sum = parts.reduce((all, part) => all + part.value, 0);
    return { total: Math.round(sum), sum, parts, ...more };
  };
  const carriers = CARRIER_KEYS.filter(key => sources[key]);
  const relays = RELAY_KEYS.filter(day);
  const overseas = RELAY_KEYS.some(answers);
  const price = priceValue(node);

  const early = carriers.length < 2 || !carriers.some(day);
  const line = early ? none(null, '两家以上运营商测满一天后给分')
    : !carriers.some(answers) ? none(0, overseas ? '国内三网都连不上，海外能连，可能是 IP 被墙' : '三网都连不上')
      : score('line', { stability: mean(carriers.map(key => sources[key].steady)), latency: mean(carriers.map(key => speed(sources[key].median))), price });

  const exit = (risk === null ? UNKNOWN : clamp(1 - risk / 100)) * (native === false ? 0.7 : 1) * (AI_BLOCKED.has(node.cc) ? 0.5 : 1);
  const ways = (relays.length ? relays : carriers).filter(answers).map(via => {
    const way = (FIRST_LEG[via] || 0) + sources[via].median;
    return score('landing', { stability: sources[via].steady, latency: speed(way), price, exit }, { via, way });
  });
  const landing = !relays.length && early ? line
    : ways.length ? ways.reduce((a, b) => (b.sum > a.sum ? b : a))
      : relays.length ? none(0, '香港、东京、洛杉矶都连不上')
        : none(null, overseas ? '海外能连，测满一天后给分' : '三网都连不上，看不出是停机还是 IP 被墙');
  return { line, landing };
}

/** The current reading of one source with its median and steadiness, or null. */
function readSource(pings, key) {
  const samples = pings.filter(sample => Array.isArray(sample[key]));
  const last = samples.at(-1);
  if (!last || pings.at(-1).at - last.at > STALE_MS) return null;
  return {
    avg: last[key][0], loss: last[key][1], city: last[key][2] || null, count: samples.length,
    median: median(samples.map(sample => sample[key][0])), ...steadiness(samples.map(sample => [sample.at, ...sample[key]])),
  };
}

/** Everything the board shows for one node. */
export function describeNode(node, record, merchant) {
  const same = record?.ip === node.ip ? record : null;
  const pings = same?.pings || [];
  const attrs = same?.attrs || {};
  const sources = Object.fromEntries([...CARRIER_KEYS, ...RELAY_KEYS].map(key => [key, readSource(pings, key)]));
  const measured = CARRIER_KEYS.map(key => sources[key]).filter(Boolean);
  const answered = measured.filter(item => item.avg !== null);
  const old = measured.length > 0 && Date.now() - pings.at(-1).at > OLD_MS;
  const status = !measured.length ? 'unknown' : old ? 'old' : !answered.length ? 'down' : answered.length < measured.length || measured.some(item => item.loss >= 10) ? 'degraded' : 'up';
  const risk = Number.isFinite(attrs.risk) ? attrs.risk : null;
  // 原生: the block is registered in the country where the node stands; otherwise it is announced from elsewhere.
  const native = attrs.registry ? attrs.registry === node.cc : null;
  const codes = Object.values(node.routes || {}).filter(Boolean);
  return {
    ...node, merchantName: merchant?.name || node.merchant, aliases: merchant?.aliases || [], website: merchant?.website || null,
    pings, sources, status, risk,
    // The last patrol; a measurement made from this page is in the strip but is not a patrol.
    at: pings.findLast(sample => !sample.live)?.at ?? null,
    asn: attrs.asn || null, org: attrs.org || null, ipType: attrs.type || null, registry: attrs.registry || null, native,
    // A carrier that times out leaves no overall latency: the other two must not make the node look fast.
    latency: answered.length >= 2 && answered.length === measured.length ? mean(answered.map(item => item.median)) : null,
    clean: measured.length > 0 && measured.every(item => item.peakLoss === 0),
    codes, premium: codes.some(code => routeTier(code) === 'premium'), scores: scoreNode(node, sources, { risk, native }),
  };
}

export const monthlyPrice = (node, currency, fx) => {
  const price = node.offer?.price;
  return price ? convert(price.amount / price.months, price.currency, currency, fx) : null;
};

/** What a node is sorted and filtered by follows the use: for a landing node it is the whole way, over its line node. */
export const latencyFor = (node, role) => (role === 'landing' && node.scores.landing.via ? node.scores.landing.way : node.latency);
const cleanFor = (node, role) => (role === 'landing' && node.scores.landing.via ? node.sources[node.scores.landing.via].peakLoss === 0 : node.clean);

export const TOGGLES = {
  premium: { label: '精品线路', match: node => node.premium },
  native: { label: '原生 IP', match: node => node.native === true },
  fast: { label: '延迟 ≤160 ms', match: (node, role) => { const ms = latencyFor(node, role); return ms !== null && ms <= 160; } },
  clean: { label: '晚高峰零丢包', match: cleanFor },
};

const haystack = node => [node.merchant, node.merchantName, ...node.aliases, node.title, node.city, node.cityEn, node.ip, node.asn, node.org, regionName(node.region)].filter(Boolean).join(' ').toLowerCase();
export function matches(node, { q = '', region = '', toggles = new Set(), max = null, role, currency, fx }, skip = null) {
  if (q && !q.split(/\s+/).every(word => haystack(node).includes(word))) return false;
  if (skip !== 'region' && region && node.tab !== region) return false;
  if (max !== null) { const price = monthlyPrice(node, currency, fx); if (price === null || price > max) return false; }
  for (const key of toggles) if (key !== skip && !TOGGLES[key].match(node, role)) return false;
  return true;
}

const last = value => (value === null || value === undefined ? Infinity : value);
export const SORTS = { score: '评分', latency: '延迟', price: '价格', risk: 'IP 风险' };
/** Nodes without a value for the chosen order go last; ties fall back to the score for the chosen use, then to latency. */
export function sortNodes(nodes, key, { role, currency, fx }) {
  const total = node => node.scores[role].total ?? -1;
  const rank = { score: () => 0, latency: node => last(latencyFor(node, role)), risk: node => last(node.risk), price: node => last(monthlyPrice(node, currency, fx)) }[key];
  const ascending = (a, b) => (a === b ? 0 : a < b ? -1 : 1);
  return nodes.map(node => [rank(node), node])
    .sort(([a, x], [b, y]) => ascending(a, b) || total(y) - total(x) || ascending(last(latencyFor(x, role)), last(latencyFor(y, role))) || x.id.localeCompare(y.id))
    .map(([, node]) => node);
}

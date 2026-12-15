/**
 * Node board data: the published node list, patrol samples from China's three carriers, and what the board derives
 * from them (current values, score, filters, sorting). No DOM here. Missing readings stay null and are never scored.
 */
import { routeTier } from './vps-route.js';
import { convert } from './vps-views.js';

export const CARRIER_KEYS = ['CT', 'CU', 'CM'];
export const CARRIER_NAMES = { CT: '电信', CU: '联通', CM: '移动' };
export const SLOTS = 24;
/** Samples behind the medians and the score: the last 12 patrols, about a day and a half. */
const WINDOW = 12;
/** A carrier that has been missing from the patrols for longer than this has no current reading. */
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
const mean = values => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
const clamp = value => Math.min(1, Math.max(0, value));

/** Samples from several places (published snapshot, backend, this browser) as one list, oldest first. */
export function mergePings(...lists) {
  const byTime = new Map();
  for (const sample of lists.flat()) if (Number.isFinite(sample?.at)) byTime.set(sample.at, sample);
  return [...byTime.values()].sort((a, b) => a.at - b.at).slice(-SLOTS);
}

/**
 * 实测分, 0–100: latency 50 (40 ms or less is full, 320 ms is zero), loss 35 (20 % is zero), IP risk 15.
 * A part without data is left out and the rest is scaled up; fewer than two measured carriers give no score.
 */
export function scoreNode(carriers, risk) {
  const measured = CARRIER_KEYS.map(key => carriers[key]).filter(Boolean);
  if (measured.length < 2) return { total: null, parts: [] };
  const parts = [
    { name: '延迟', max: 50, value: 50 * mean(measured.map(item => (item.median === null ? 0 : clamp((320 - item.median) / 280)))) },
    { name: '丢包', max: 35, value: 35 * mean(measured.map(item => clamp(1 - item.meanLoss / 20))) },
  ];
  if (Number.isFinite(risk)) parts.push({ name: 'IP 风险', max: 15, value: 15 * clamp(1 - risk / 100) });
  const total = parts.reduce((sum, part) => sum + part.value, 0) / parts.reduce((sum, part) => sum + part.max, 0) * 100;
  return { total: Math.round(total), parts };
}

/** Everything the board shows for one node. */
export function describeNode(node, record, merchant) {
  const same = record?.ip === node.ip ? record : null;
  const pings = same?.pings || [];
  const attrs = same?.attrs || {};
  const recent = pings.slice(-WINDOW);
  const carriers = {};
  for (const key of CARRIER_KEYS) {
    const samples = recent.filter(sample => Array.isArray(sample[key]));
    const newest = samples.at(-1);
    const last = newest && pings.at(-1).at - newest.at <= STALE_MS ? newest : null;
    carriers[key] = last ? {
      avg: last[key][0], loss: last[key][1], city: last[key][2] || null, at: last.at,
      median: median(samples.map(sample => sample[key][0])), meanLoss: mean(samples.map(sample => sample[key][1])),
      min: Math.min(...samples.map(sample => sample[key][0]).filter(Number.isFinite)), max: Math.max(...samples.map(sample => sample[key][0]).filter(Number.isFinite)), count: samples.length,
    } : null;
  }
  const measured = CARRIER_KEYS.map(key => carriers[key]).filter(Boolean);
  const answered = measured.filter(item => item.avg !== null);
  const old = measured.length > 0 && Date.now() - pings.at(-1).at > OLD_MS;
  const status = !measured.length ? 'unknown' : old ? 'old' : !answered.length ? 'down' : answered.length < measured.length || measured.some(item => item.loss >= 10) ? 'degraded' : 'up';
  const risk = Number.isFinite(attrs.risk) ? attrs.risk : null;
  const codes = Object.values(node.routes || {}).filter(Boolean);
  return {
    ...node, merchantName: merchant?.name || node.merchant, aliases: merchant?.aliases || [], website: merchant?.website || null,
    pings, carriers, status, risk,
    // The last patrol; a measurement made from this page is in the strip but is not a patrol.
    at: pings.findLast(sample => !sample.live)?.at ?? null,
    asn: attrs.asn || null, org: attrs.org || null, ipType: attrs.type || null, registry: attrs.registry || null,
    // 原生: the block is registered in the country where the node stands; otherwise it is announced from elsewhere.
    native: attrs.registry ? attrs.registry === node.cc : null,
    // A carrier that times out leaves no overall latency: the other two must not make the node look fast.
    latency: answered.length >= 2 && answered.length === measured.length ? mean(answered.map(item => item.median)) : null,
    loss: measured.length ? mean(measured.map(item => item.meanLoss)) : null,
    codes, premium: codes.some(code => routeTier(code) === 'premium'), score: scoreNode(carriers, risk),
  };
}

export const monthlyPrice = (node, currency, fx) => {
  const price = node.offer?.price;
  return price ? convert(price.amount / price.months, price.currency, currency, fx) : null;
};

export const TOGGLES = {
  premium: { label: '精品线路', match: node => node.premium },
  native: { label: '原生 IP', match: node => node.native === true },
  fast: { label: '延迟 ≤160 ms', match: node => node.latency !== null && node.latency <= 160 },
  clean: { label: '零丢包', match: node => node.loss === 0 },
};

const haystack = node => [node.merchant, node.merchantName, ...node.aliases, node.title, node.city, node.cityEn, node.ip, node.asn, node.org, regionName(node.region)].filter(Boolean).join(' ').toLowerCase();
export function matches(node, { q = '', region = '', toggles = new Set(), max = null, currency, fx }, skip = null) {
  if (q && !q.split(/\s+/).every(word => haystack(node).includes(word))) return false;
  if (skip !== 'region' && region && node.tab !== region) return false;
  if (max !== null) { const price = monthlyPrice(node, currency, fx); if (price === null || price > max) return false; }
  for (const key of toggles) if (key !== skip && !TOGGLES[key].match(node)) return false;
  return true;
}

const last = value => (value === null || value === undefined ? Infinity : value);
export const SORTS = { score: '实测分', latency: '延迟', price: '价格', risk: 'IP 风险' };
/** Nodes without a value for the chosen order go last; ties fall back to the score. */
export function sortNodes(nodes, key, currency, fx) {
  const rank = { score: node => (node.score.total === null ? Infinity : -node.score.total), latency: node => last(node.latency), risk: node => last(node.risk), price: node => last(monthlyPrice(node, currency, fx)) }[key];
  return nodes.map(node => [rank(node), node]).sort(([a, x], [b, y]) => (a === b ? 0 : a < b ? -1 : 1) || (y.score.total ?? -1) - (x.score.total ?? -1) || x.id.localeCompare(y.id)).map(([, node]) => node);
}

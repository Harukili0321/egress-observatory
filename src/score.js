/**
 * Egress IP quality score. Pure function: evidence in, explained score out.
 *
 * Score = 92 + bonuses (≤ 10) − Σ min(category cap, Σ item points), Tor exits capped at 25.
 * Voted items deduct by the weighted share of sources that flag them, so a lone hit among many misses costs little.
 * Safety comes first: anonymity, abuse, and the reputation of the /24 neighbours and the ASN carry most
 * of the weight; network type, ASN-type consistency and native/broadcast are small descriptive hints.
 * Items resting on an uncertain label, or on database labels that a reputable ASN makes doubtful, are marked "?"
 * and count in proportion.
 * Live connection checks apply only when the target is the visitor's own egress.
 * Every deduction carries its evidence so the UI can show exactly why points were taken.
 */

const CATEGORIES = Object.freeze([
  { id: 'anon', label: '匿名化', cap: 50 },
  { id: 'abuse', label: '滥用与黑名单', cap: 40 },
  { id: 'neighbours', label: '邻居与 ASN 信誉', cap: 25 },
  { id: 'network', label: '网络类型与 ASN 画像', cap: 20 },
  { id: 'geo', label: '原生与定位', cap: 8 },
  { id: 'live', label: '连接实测', cap: 50 },
]);

/** Per-source reliability for each kind of signal (0–1). */
export const SOURCE_WEIGHTS = Object.freeze({
  // IPinfo leads: highest weight for location and, when its privacy data is available, flags and type.
  ipinfo: { flags: 1.3, type: 1.3, geo: 1.6 },
  proxycheck: { flags: 1.0, type: 1.0, risk: 1.0 },
  ipapiis: { flags: 0.9, type: 0.9, risk: 0.8 },
  ipapi: { flags: 0.8, type: 0.8 },
  ipquery: { flags: 0.8, risk: 0.5 },
  vpndetection: { flags: 0.8 },
  ip2location: { flags: 0.6 },
  blackbox: { flags: 0.5, type: 0.5 },
  freeipapi: { flags: 0.4 },
  shodan: { flags: 0.5, positiveOnly: true, observed: true },
  sfs: { flags: 0.8, positiveOnly: true, observed: true },
  iplocate: { flags: 0.9, type: 0.8 },
  geoiplookup: { type: 0.7 },
  ipapimirror: { flags: 0.5, type: 0.5, geo: 0.6 },
  netatlas: { geo: 0.6 },
  otx: { flags: 0.6, positiveOnly: true, observed: true },
  greynoise: { flags: 0.8, observed: true },
  crowdsec: { flags: 0.9, risk: 1.0, observed: true },
  vpnapi: { flags: 0.8 },
  iphub: { flags: 0.7, type: 0.7 },
  getipintel: { flags: 0.5, risk: 0.5 },
  scamalytics: { flags: 0.8, risk: 1.1 },
  virustotal: { flags: 0.8, risk: 0.8, observed: true },
  onionoo: { flags: 1.0 },
  abuseipdb: { flags: 1.0, type: 0.9, risk: 1.2 },
  ipqs: { flags: 1.0, type: 0.9, risk: 0.7 },
  ipregistry: { flags: 0.9, type: 0.9 },
  ipdata: { flags: 0.8, type: 0.8, risk: 0.8 },
  ptr: { flags: 0.5, type: 0.5 },
});

/**
 * Domestic self-built databases are side evidence only: they name no upstream and publish no method. Their cards show
 * what they say, but they take no part in any vote, risk score, native verdict, location or ASN choice, do not count
 * towards the confidence, and the score does not wait for them.
 */
export const SIDE_EVIDENCE = new Set(['netcoffee', 'ippure']);

/** Geo databases that share an upstream count once in the location vote. */
export const GEO_FAMILY = Object.freeze({
  abuseipdb: 'ipinfo',
  ipsb: 'maxmind', ipleak: 'maxmind', maxmind: 'maxmind', geojs: 'maxmind',
  dbip: 'dbip', freeipapi: 'dbip', netatlas: 'dbip', ipapi: 'ipapi', ipapimirror: 'ipapi',
});

const TYPE_LABEL = { residential: '家宽', mobile: '移动网络', business: '商业宽带', hosting: '机房', education: '教育网' };
const USE_NAMES = { ai: 'AI 服务', account: '注册付款', stream: '流媒体', social: '社媒', mail: '直接发信' };
export const AI_BLOCKED = new Set(['CN', 'HK', 'MO', 'RU', 'BY', 'IR', 'KP', 'SY', 'CU']);
const NOW = () => Date.now();
/** Score of a clean IP without positive evidence; bonuses (up to BONUS_CAP) lift it towards 100. */
export const BASE = 92;
export const BONUS_CAP = 10;
/** Labels below this certainty show "?"; score items resting on them count certainty ÷ UNSURE of their points. */
export const UNSURE = 0.6;
/** A reputable ASN discounts the IP's own database labels by up to this share (ASN trust 1). */
const ASN_RELIEF = 0.2;

import { zoneOffset, sameIP, cidrContains, parseIP } from './util.js';

/** Main languages per country, used only for the browser-language consistency hint. */
const COUNTRY_LANGS = {
  CN: ['zh'], TW: ['zh'], HK: ['zh', 'en'], MO: ['zh', 'pt'], SG: ['en', 'zh', 'ms', 'ta'], JP: ['ja'], KR: ['ko'],
  US: ['en', 'es'], GB: ['en'], CA: ['en', 'fr'], AU: ['en'], NZ: ['en'], IE: ['en', 'ga'], IN: ['en', 'hi'],
  DE: ['de'], AT: ['de'], CH: ['de', 'fr', 'it'], FR: ['fr'], BE: ['nl', 'fr', 'de'], NL: ['nl'], LU: ['fr', 'de', 'lb'],
  ES: ['es', 'ca'], PT: ['pt'], IT: ['it'], PL: ['pl'], CZ: ['cs'], SE: ['sv'], NO: ['no', 'nb', 'nn'], DK: ['da'], FI: ['fi', 'sv'],
  RU: ['ru'], UA: ['uk', 'ru'], TR: ['tr'], GR: ['el'], RO: ['ro'], HU: ['hu'], BG: ['bg'], IL: ['he'], AE: ['ar', 'en'], SA: ['ar'],
  BR: ['pt'], MX: ['es'], AR: ['es'], CL: ['es'], CO: ['es'], TH: ['th'], VN: ['vi'], ID: ['id'], MY: ['ms', 'en', 'zh'], PH: ['en', 'tl', 'fil'],
};

const r1 = value => Math.round(value * 10) / 10;
const r3 = value => Math.round(value * 1000) / 1000;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const pct = value => `${Math.round(value * 100)}%`;

/** Piecewise-linear interpolation through [x, y] knots sorted by x. */
function interp(knots, x) {
  if (x <= knots[0][0]) return knots[0][1];
  for (let i = 1; i < knots.length; i++) {
    const [x1, y1] = knots[i];
    if (x <= x1) { const [x0, y0] = knots[i - 1]; return y0 + (y1 - y0) * (x - x0) / (x1 - x0); }
  }
  return knots[knots.length - 1][1];
}

/**
 * Vendors' risk scores sit on different scales: IPQS 75 is merely "suspicious", Scamalytics 75 is already "high".
 * Each is mapped onto one action scale through the thresholds the vendor publishes: 0–25 allow, 25–50 challenge
 * (CAPTCHA), 50–75 step-up (SMS, manual review), 75–100 deny. Proxycheck (v3 bands 0–25 / 26–50 / 51–75 / 76–100),
 * AbuseIPDB (75–100 recommended for blocking, 25 the lowest it allows) and the ipapi.is labels (3 / 10 / 40 / 70 / 90)
 * already sit on it; sources not listed here are read as they are.
 */
export const RISK_SCALES = Object.freeze({
  // Scamalytics: 0–19 low (allow), 20–59 medium (CAPTCHA), 60–89 high (step-up), 90–100 very high (block or review).
  scamalytics: [[0, 0], [20, 25], [60, 50], [90, 75], [100, 100]],
  // IPQualityScore: ≥ 75 suspicious but not necessarily fraudulent, ≥ 90 recommended to flag or block.
  ipqs: [[0, 0], [75, 25], [90, 75], [100, 100]],
  // GetIPIntel (proxy probability × 100): below 0.90 low risk, above 0.95 worth a look, above 0.99 most likely a proxy.
  getipintel: [[0, 0], [90, 25], [99, 75], [100, 100]],
});
/** A source's raw 0–100 risk score on the shared action scale. */
export function calibrateRisk(id, raw) {
  const value = clamp(raw, 0, 100);
  return RISK_SCALES[id] ? Math.round(interp(RISK_SCALES[id], value)) : value;
}
/** The action a calibrated score usually meets. */
export const riskBand = value => (value >= 75 ? '拒绝' : value >= 50 ? '加强验证' : value >= 25 ? '人机验证' : '放行');
/** Share of a risk item's full points that a calibrated score costs: little while sites let it through, most once they deny. */
const RISK_COST = [[0, 0], [25, 0.1], [50, 0.4], [75, 0.8], [100, 1]];
const riskCost = value => interp(RISK_COST, clamp(value, 0, 100));
/** Threat reports lose weight with age: addresses change hands, and OTX pulses never expire. */
const reportAge = date => {
  const days = date ? (NOW() - Date.parse(date)) / 864e5 : NaN;
  if (!Number.isFinite(days) || days <= 90) return { k: 1, text: '' };
  return days <= 365 ? { k: 0.5, text: '超过 90 天，按 50% 计' } : { k: 0.25, text: '超过一年，按 25% 计' };
};

/** A "?" on a score item: k is the share of its points that still counts, why says what makes it doubtful. */
const unsureLabel = (certainty, what) => (certainty < UNSURE ? { k: Math.max(0, certainty) / UNSURE, why: `${what}确定度 ${pct(certainty)}` } : null);

/** Combined weight of an item's doubts, and the text behind its "?". */
function doubtOf(doubts) {
  const list = (doubts || []).filter(Boolean);
  const k = list.reduce((product, doubt) => product * doubt.k, 1);
  return k < 0.995 ? { k: r3(k), why: `按 ${pct(k)} 计：${list.map(doubt => doubt.why).join('；')}` } : null;
}

/**
 * ASN trust, −1…1: how reputable the announcing network is, from its abuse history (abuse density against the
 * internet-wide average), its business type, Cloudflare Radar's human share and its age. Abuse density or type is required.
 * Only the reputable side is used, to discount the IP's own database labels; a poor ASN is already scored under 邻居与 ASN 信誉.
 */
function asnTrustOf(asnInfo, rep, botShare) {
  const parts = [];
  if (rep?.size) {
    const value = rep.ratio > 0 ? clamp(-Math.log10(rep.ratio), -1, 1) : 1;
    parts.push({ w: rep.size >= 4096 ? 0.45 : 0.2, value, text: `滥用密度为全网平均的 ${rep.ratio} 倍` });
  }
  const inferred = asnInfo.inferred;
  if (inferred?.cls) {
    const base = { isp: 1, mobile: 1, education: 0.5, government: 0.5, business: 0.2, transit: 0, cdn: -0.3, hosting: -0.6 }[inferred.cls] ?? 0;
    parts.push({ w: 0.25, value: base * (inferred.confidence ?? 0), text: inferred.label || inferred.cls });
  }
  if (!parts.length) return null;
  if (botShare !== null) parts.push({ w: 0.2, value: clamp((0.4 - botShare) / 0.25, -1, 1), text: `机器流量 ${pct(botShare)}` });
  if (asnInfo.regDate && Number.isFinite(Date.parse(asnInfo.regDate))) {
    const years = (NOW() - Date.parse(asnInfo.regDate)) / (365.25 * 864e5);
    parts.push({ w: 0.1, value: clamp((years - 5) / 10, -1, 1), text: `注册 ${Math.max(0, Math.floor(years))} 年` });
  }
  const weight = parts.reduce((sum, part) => sum + part.w, 0);
  const value = parts.reduce((sum, part) => sum + part.w * part.value, 0) / weight;
  const relief = ASN_RELIEF * clamp(value, 0, 1);
  return { value: r3(value), relief: r3(relief), reasons: parts.map(part => part.text) };
}

// ---------- evidence helpers ----------

/**
 * Weighted share of the sources that answered: E = H / (H + N), so one hit among seven misses costs about a seventh
 * of the item, one hit against one miss about half.
 * - H, hit strength: a database classification adds its weight w; a direct observation (open proxy port,
 *   public proxy / Tor list, drone list) adds its odds w / (1 − w), so a reliable sighting (0.85 → 5.7) is hard
 *   to outvote while a weak one (Shodan tag 0.5 → 1) counts like a single database.
 * - N, miss strength: Σ w of the sources that explicitly said no. Missing fields never count.
 * A hard confirmation (Tor consensus, WARP) is E = 1.
 */
function tally(votes) {
  const known = votes.filter(vote => typeof vote.value === 'boolean');
  const positive = known.filter(vote => vote.value);
  const hard = positive.some(vote => vote.hard);
  const observed = positive.filter(vote => vote.obs);
  const H = positive.reduce((sum, vote) => {
    const w = Math.min(0.95, vote.w);
    return sum + (vote.obs ? w / (1 - w) : vote.w);
  }, 0);
  const N = known.filter(vote => !vote.value).reduce((sum, vote) => sum + vote.w, 0);
  const E = hard ? 1 : H > 0 ? H / (H + N) : 0;
  return {
    E: r3(E), H: r3(H), N: r3(N), yes: positive.length, of: known.length, hard,
    by: positive.map(vote => vote.by), observedBy: observed.map(vote => vote.by), clear: known.filter(vote => !vote.value).map(vote => vote.by),
  };
}

/** "2/7 来源命中：A、B · 加权占比 31%" — the detail line behind every voted deduction. */
function voteText(t, verb = '来源命中') {
  const share = t.hard ? '直接确认' : `加权占比 ${Math.round(t.E * 100)}%`;
  return `${t.yes}/${t.of} ${verb}${t.by.length ? `：${t.by.join('、')}` : ''} · ${share}`;
}

function okSources(evidence) {
  return Object.entries(evidence.sources || {})
    .filter(([id, source]) => !SIDE_EVIDENCE.has(id) && source && source.status === 'ok' && source.data)
    // The source's own id and name go last, so a data field with the same key cannot replace them in votes and reasons.
    .map(([id, source]) => ({ ...source.data, id, name: source.name || id }));
}

function flagVotes(sources, flag) {
  const votes = [];
  for (const source of sources) {
    const value = source.flags?.[flag];
    if (typeof value !== 'boolean') continue;
    const weights = SOURCE_WEIGHTS[source.id] || { flags: 0.5 };
    if (weights.positiveOnly && value === false) continue;
    // Scanners and community lists report what they saw; their positives are observations.
    votes.push({ by: source.name, value, w: weights.flags ?? 0.5, hard: Boolean(source.hard?.[flag]) && value, obs: Boolean(weights.observed) && value });
  }
  return votes;
}

function weightedRank(entries) {
  const totals = new Map();
  for (const entry of entries) {
    const item = totals.get(entry.value) || { value: entry.value, w: 0, by: [] };
    item.w += entry.w; item.by.push(entry.by); totals.set(entry.value, item);
  }
  const sum = [...totals.values()].reduce((acc, item) => acc + item.w, 0);
  return [...totals.values()].map(item => ({ ...item, share: sum ? item.w / sum : 0 }))
    .sort((a, b) => b.w - a.w || String(a.value).localeCompare(String(b.value)));
}

// Proxycheck's subnet estimate, from 17 sampled addresses: home and hosting reach 33, mobile 212, VPN and Tor start at 670.
const SUBNET_BUSY = 100; const SUBNET_CROWDED = 500;

/**
 * 共享人数估计: Proxycheck's device estimates for the address and its subnet, read with Egress's own log.
 * None of them proves an IP is exclusive: the log only counts people who checked from this IP, and an address
 * estimate of 0 means Proxycheck has not observed the address. So only an address Proxycheck has seen can read as 疑似独享.
 */
function sharingOf(seen, devices, knownShared) {
  const own = seen?.sharers || 0;
  const address = devices?.address ?? null; const subnet = devices?.subnet ?? null;
  const count = Math.max(own, address || 0);
  const tier = !seen && address === null && subnet === null ? null
    : own > 10 || address >= 10 || subnet >= SUBNET_CROWDED ? '多人共享'
    : knownShared ? '可能多人共用'
    : count >= 4 ? '正常'
    : subnet >= SUBNET_BUSY ? '同段较多'
    : count >= 2 ? '少量共享'
    : address === 0 ? '未见记录'
    : address === null || subnet === null ? '数据不足' : '疑似独享';
  const low = address >= 1 && subnet !== null && (tier === '疑似独享' || tier === '少量共享');
  const level = { 多人共享: own > 20 ? 'bad' : 'warn', 少量共享: low ? 'good' : 'info', 疑似独享: 'good', 数据不足: 'none', 未见记录: 'none' }[tier] || (tier ? 'info' : 'none');
  return { own, address, subnet, tier, level, low };
}

// ---------- main ----------

export function score(evidence) {
  const sources = okSources(evidence);
  const items = Object.fromEntries(CATEGORIES.map(category => [category.id, []]));
  const notes = [];
  const add = (category, id, label, pts, detail, doubts) => {
    const doubt = doubtOf(doubts);
    const value = pts * (doubt?.k ?? 1);
    if (value > 0.05) items[category].push({ id, label, pts: r1(value), detail, ...(doubt && { unsure: true, full: r1(pts), k: doubt.k, why: doubt.why }) });
  };
  const note = (level, textValue) => notes.push({ level, text: textValue });

  // ---------- location consensus (families deduplicated) ----------
  const geoWeight = source => (SOURCE_WEIGHTS[source.id] || {}).geo ?? 1;
  const familySeen = new Map();
  for (const source of sources) {
    if (!source.country || source.geoVote === false) continue;
    const family = GEO_FAMILY[source.id] || source.id;
    const entry = { value: source.country, w: geoWeight(source), by: source.name, city: source.city, lat: source.lat, lon: source.lon, tz: source.tz };
    if (!familySeen.has(family) || entry.w > familySeen.get(family).w) familySeen.set(family, entry);
  }
  const countries = weightedRank([...familySeen.values()]);
  const country = countries[0]?.value || null;
  const countrySupport = countries[0]?.share ?? null;
  const geoCount = sources.filter(source => source.country && source.geoVote !== false).length;
  const locationFieldRank = field => {
    const families = new Map();
    for (const source of sources) {
      if (source.geoVote === false || !source[field] || source.country !== country) continue;
      const family = GEO_FAMILY[source.id] || source.id;
      const entry = { value: source[field], w: geoWeight(source), by: source.name };
      if (!families.has(family) || entry.w > families.get(family).w) families.set(family, entry);
    }
    return weightedRank([...families.values()]);
  };
  const cityRank = locationFieldRank('city');
  const city = cityRank[0]?.value || null;
  const tzRank = locationFieldRank('tz');
  const ipTimezone = tzRank[0]?.value || null;
  const asnRank = weightedRank(sources.filter(source => source.asnVote !== false && source.asn).map(source => ({ value: source.asn, w: geoWeight(source), by: source.name })));
  const asn = evidence.asn?.asn || asnRank[0]?.value || null;
  const orgRank = weightedRank(sources.filter(source => source.asnVote !== false && source.org).map(source => ({ value: source.org, w: geoWeight(source), by: source.name })));
  const hostname = sources.find(source => source.hostname)?.hostname || null;

  // ---------- the announcing ASN: its profile, reputation and how far it vouches for the IP ----------
  const asnInfo = evidence.asn || {};
  const asnCls = asnInfo.inferred?.cls || null;
  const asnHosting = asnInfo.inferred?.hosting ?? null;
  const asnConf = asnInfo.inferred?.confidence ?? 0;
  const rep = evidence.asnRep || null;
  const botShare = typeof asnInfo.botShare === 'number' ? clamp(asnInfo.botShare, 0, 1) : null;
  const asnTrust = asnTrustOf(asnInfo, rep, botShare);
  // On a reputable operator's network a database's VPN / proxy / datacenter / risk label is more often a misjudgement.
  const asnDoubt = asnTrust?.relief >= 0.02
    ? { k: 1 - asnTrust.relief, why: `${asnInfo.label || 'ASN'} 信誉良好（${asnTrust.reasons.join('、')}），这项可能是误判` } : null;
  const asnTypeDoubt = asnCls ? unsureLabel(asnConf, 'ASN 类型') : null;

  if (countries.length > 1 && countrySupport < 0.85) {
    const pts = clamp(6 * (0.85 - countrySupport) / 0.35, 0, 5);
    add('geo', 'geo-split', '定位分歧', pts, `${countries.map(item => `${item.value} ×${item.by.length}`).join(' · ')}`);
  }

  // ---------- registration country (native vs broadcast) ----------
  const regVotes = [];
  for (const source of sources) {
    if (!source.regCountry) continue;
    const w = source.id === 'ipleak' ? 1.0 : source.id === 'riperir' ? 0.8 : source.id === 'rdap' ? 0.6 : 0.5;
    regVotes.push({ value: source.regCountry, w, by: source.name });
  }
  const regRank = weightedRank(regVotes);
  const regCountry = regRank[0]?.value || null;
  let native = null; let nativeShare = null; let nativeCertainty = 0;
  if (regCountry && country) {
    const total = regRank.reduce((sum, item) => sum + item.w, 0);
    nativeShare = r1((regRank.find(item => item.value === country)?.w || 0) / total * 100) / 100;
    nativeCertainty = Math.max(nativeShare, 1 - nativeShare) * Math.min(1, regVotes.length / 2);
  }
  if (regCountry && country) {
    native = regCountry === country;
    // Scaled by how much of the registration evidence disagrees with the location.
    if (!native) add('geo', 'broadcast', '广播 IP', 3 * (1 - nativeShare), `注册地 ${regCountry}，定位 ${country}${nativeShare > 0 ? `；${Math.round(nativeShare * 100)}% 的注册信息与定位一致` : ''}`, [unsureLabel(nativeCertainty, '原生性')]);
    if (regRank.length > 1) note('info', `注册信息不一致：${regRank.map(item => `${item.value}（${item.by.join('、')}）`).join(' / ')}`);
  }

  // ---------- anonymity ----------
  const extraVotes = evidence.extraVotes || {};
  const anonFlags = {};
  for (const flag of ['vpn', 'proxy', 'tor', 'relay', 'crawler']) {
    anonFlags[flag] = tally([...flagVotes(sources, flag), ...(extraVotes[flag] || [])]);
  }
  const tor = anonFlags.tor;
  const torHard = tor.hard || tor.E >= 0.7;
  if (tor.E > 0) add('anon', 'tor', 'Tor', 40 * tor.E, voteText(tor));
  // VPN and proxy flags usually describe the same anonymised egress, often from the same database:
  // the stronger one counts in full, the other at half.
  const vpnPts = 24 * anonFlags.vpn.E; const proxyPts = 26 * anonFlags.proxy.E;
  const overlap = vpnPts > 0 && proxyPts > 0;
  const halfNote = other => (overlap ? `；与${other}证据重叠，按一半计` : '');
  // A confirmation (Tor consensus, WARP) or a direct sighting (public proxy list, open proxy port) is not a database
  // label that the ASN could make doubtful.
  const labelDoubt = t => (t.hard || t.observedBy.length ? null : asnDoubt);
  if (vpnPts) add('anon', 'vpn', 'VPN', overlap && vpnPts < proxyPts ? vpnPts / 2 : vpnPts, voteText(anonFlags.vpn) + (vpnPts < proxyPts ? halfNote('代理') : ''), [labelDoubt(anonFlags.vpn)]);
  const resProxyBy = sources.filter(source => source.resProxy === true).map(source => source.name);
  if (proxyPts) add('anon', 'proxy', resProxyBy.length ? '代理（含住宅代理）' : '代理', overlap && proxyPts <= vpnPts ? proxyPts / 2 : proxyPts, voteText(anonFlags.proxy) + (proxyPts <= vpnPts ? halfNote(' VPN ') : ''), [labelDoubt(anonFlags.proxy)]);
  if (anonFlags.relay.E > 0) add('anon', 'relay', '隐私中继', 5 * anonFlags.relay.E, voteText(anonFlags.relay), [labelDoubt(anonFlags.relay)]);
  if (anonFlags.crawler.E > 0) add('anon', 'crawler', '爬虫 / 自动化', 8 * anonFlags.crawler.E, voteText(anonFlags.crawler), [labelDoubt(anonFlags.crawler)]);
  const anonAny = Math.max(anonFlags.vpn.E, anonFlags.proxy.E);
  const devices = sources.find(source => source.id === 'proxycheck')?.devices;
  // Egress's own log: distinct browsers that checked this IP from this IP itself in the last 30 days.
  // 4–10 is normal, from 11 on each extra person costs 0.5, up to 10. See sharingOf for how it reads with Proxycheck.
  // Both sharing items are deducted below, once the IP type is known: a mobile carrier's NAT is shared by design.
  const seen = evidence.seen?.callerKnown ? evidence.seen : null;
  const sharers = seen?.sharers || 0;
  const sharersText = `近 ${seen?.windowDays || 30} 天约 ${sharers} 个不同浏览器从这个 IP 出口做过检测`;

  // ---------- network type ----------
  const hostingVotes = flagVotes(sources, 'hosting').concat(extraVotes.hosting || []);
  const typeVotes = [];
  for (const source of sources) {
    if (!source.type) continue;
    if (source.id === 'abuseipdb' && sources.some(item => item.id === 'ipinfo' && item.type)) continue;
    const w = (SOURCE_WEIGHTS[source.id] || {}).type ?? 0.5;
    typeVotes.push({ value: source.type, w, by: source.name });
    const hasHostingFlag = typeof source.flags?.hosting === 'boolean';
    if (source.type === 'hosting' && !hasHostingFlag) hostingVotes.push({ by: source.name, value: true, w });
    if (source.type !== 'hosting' && !hasHostingFlag) hostingVotes.push({ by: source.name, value: false, w: w * 0.6 });
  }
  const hosting = tally(hostingVotes);
  const nonHostingRank = weightedRank(typeVotes.filter(vote => vote.value !== 'hosting')
    .map(vote => ({ ...vote, value: vote.value === 'isp' ? 'residential' : vote.value === 'government' ? 'business' : vote.value })));
  let ipType = null; let typeFrom = null;
  if (hosting.E >= 0.5) { ipType = 'hosting'; typeFrom = 'sources'; }
  else if (nonHostingRank.length) { ipType = nonHostingRank[0].value; typeFrom = 'sources'; }
  else if (hosting.of > 0) { ipType = 'residential'; typeFrom = 'exclusion'; }
  else if (asnCls === 'isp') { ipType = 'residential'; typeFrom = 'asn'; }
  else if (asnCls === 'mobile') { ipType = 'mobile'; typeFrom = 'asn'; }
  else if (asnCls === 'hosting' || asnCls === 'cdn') { ipType = 'hosting'; typeFrom = 'asn'; }
  else if (asnCls === 'business' || asnCls === 'education') { ipType = asnCls; typeFrom = 'asn'; }

  // Mixture and certainty behind the type label, for gradient "家宽 / 机房 ?" tags.
  const TYPE_FROM_ASN = { isp: 'residential', mobile: 'mobile', hosting: 'hosting', cdn: 'hosting', transit: 'business', business: 'business', government: 'business', education: 'education' };
  let typeMix = []; let typeCertainty = 0;
  // How sure we are that this is an operator access line (home broadband or mobile), for the clean-ISP bonus.
  let homeCertainty = 0;
  if (typeFrom === 'sources' || typeFrom === 'exclusion') {
    const hostShare = hosting.of ? hosting.E : ipType === 'hosting' ? 1 : 0;
    const others = nonHostingRank.length ? nonHostingRank : [{ value: 'residential', share: 1 }];
    typeMix = [{ value: 'hosting', share: hostShare }, ...others.map(item => ({ value: item.value, share: (1 - hostShare) * item.share }))];
    const evidenceCount = hosting.of + typeVotes.length;
    const coverage = Math.min(1, evidenceCount / 4);
    typeCertainty = typeFrom === 'exclusion' ? 0.35 : Math.max(...typeMix.map(item => item.share)) * coverage;
    const homeShare = typeMix.filter(item => item.value === 'residential' || item.value === 'mobile').reduce((sum, item) => sum + item.share, 0);
    homeCertainty = typeFrom === 'exclusion' ? 0.35 : homeShare * coverage;
  } else if (typeFrom === 'asn') {
    const merged = new Map();
    for (const item of asnInfo.inferred?.mix || []) {
      const value = TYPE_FROM_ASN[item.value];
      if (value) merged.set(value, (merged.get(value) || 0) + item.share);
    }
    typeMix = [...merged].map(([value, share]) => ({ value, share }));
    typeCertainty = (asnInfo.inferred?.confidence ?? 0) * 0.6;
    if (ipType === 'residential' || ipType === 'mobile') homeCertainty = typeCertainty;
  }
  typeMix = typeMix.filter(item => item.share > 0.005).sort((a, b) => b.share - a.share).map(item => ({ ...item, share: r1(item.share * 100) / 100 }));

  // Carrier-grade NAT: a mobile carrier puts hundreds of subscribers behind one address and rotates its pool, so many
  // devices on the address, or listed neighbours in the pool, say little about this subscriber. Fraud engines treat CGNAT
  // as shared rather than as a proxy, so the sharing items scale by (1 − mobile share) and the neighbour count by
  // (1 − 0.5 × mobile share). Anonymity labels and threat lists on the address itself still count in full.
  const mobileShare = typeMix.filter(item => item.value === 'mobile').reduce((sum, item) => sum + item.share, 0);
  const cgnatK = 1 - mobileShare; const nbCgnatK = 1 - 0.5 * mobileShare;
  const cgnatNote = k => (k < 0.995 ? `；移动网络多人共用 NAT 出口，按 ${pct(k)} 计` : '');
  const sharedPts = devices?.address >= 50 ? 5 : devices?.address >= 10 ? 3 : 0;
  const sharersPts = sharers > 10 ? Math.min(10, (sharers - 10) * 0.5) : 0;
  if (sharedPts) add('anon', 'shared', '多设备共用出口', sharedPts * cgnatK, `Proxycheck 估计该地址近期约 ${devices.address} 台设备${cgnatNote(cgnatK)}`);
  if (sharersPts) add('anon', 'sharers', '共享人数多', sharersPts * cgnatK, sharersText + cgnatNote(cgnatK));
  // An item relieved to nothing leaves no line of its own, so say why it is missing.
  const waived = [sharedPts * cgnatK <= 0.05 && sharedPts && '多设备共用出口', sharersPts * cgnatK <= 0.05 && sharersPts && '共享人数多'].filter(Boolean);
  if (waived.length) note('info', `移动网络由运营商 NAT 多人共用出口，${waived.join('、')}不扣 IP 分${sharedPts && waived.includes('多设备共用出口') ? '；这类出口更常遇到验证码，验证码场景仍计多设备共用' : ''}`);

  const typeDoubt = unsureLabel(typeCertainty, '类型标签');
  if (hosting.E > 0) add('network', 'hosting', '机房 IP', 15 * hosting.E, voteText(hosting, '来源标记机房'), [typeDoubt, labelDoubt(hosting)]);
  else if (ipType === 'hosting' && typeFrom === 'asn') add('network', 'hosting-asn', '机房 IP（按 ASN 推断）', 10 * (asnHosting ?? 0.7), asnInfo.inferred?.reasons?.[0] || '', [typeDoubt]);
  // A business line is not a risk in itself: proxies on it are caught by the anonymity, lease and abuse items.

  // The key cross-check: a "residential" label inside a datacenter or transit ASN.
  let asnConsistency = null;
  if (asnCls && ipType) {
    const homeLike = ipType === 'residential' || ipType === 'mobile';
    if (homeLike && (asnCls === 'hosting' || asnCls === 'cdn') && (asnHosting ?? 0) >= 0.5) {
      asnConsistency = { ok: false, text: `标为${TYPE_LABEL[ipType]}，但 ${asnInfo.label || 'ASN'} 以机房为主` };
      add('network', 'asn-conflict', '类型与 ASN 不符', 5 * asnHosting, asnConsistency.text, [typeCertainty <= asnConf ? typeDoubt : asnTypeDoubt]);
    } else if (homeLike && asnCls === 'transit') {
      // A hint only: neither side is a datacenter, and leased space under the backbone is scored by the lease item.
      asnConsistency = { ok: true, warn: true, text: `标为${TYPE_LABEL[ipType]}，宣告方却是骨干 / 传输网：骨干网本身可靠，但家宽很少直接挂在它下面，这个标签存疑` };
    } else if (ipType === 'hosting' && (asnCls === 'isp' || asnCls === 'mobile')) {
      asnConsistency = { ok: true, warn: true, text: '运营商 ASN 中的机房段（IDC / 云业务）' };
    } else if (homeLike && (asnCls === 'isp' || asnCls === 'mobile')) {
      asnConsistency = { ok: true, text: '类型与 ASN 一致：运营商网络' };
    } else if (ipType === 'hosting' && (asnCls === 'hosting' || asnCls === 'cdn')) {
      asnConsistency = { ok: true, text: '类型与 ASN 一致：机房网络' };
    } else if (ipType === 'business' && asnCls === 'transit') {
      asnConsistency = { ok: true, warn: true, text: '骨干网直接宣告的商业段，常见于 IP 租赁与代理' };
    } else {
      asnConsistency = { ok: true, text: `ASN 类型：${asnInfo.inferred?.label || asnCls}` };
    }
  }

  // Leased / sub-allocated address space (IP brokers, recent re-registration).
  const rdap = sources.find(source => source.id === 'rdap');
  const lease = asnInfo.lease || null;
  // The lease tag shows "?" below a 0.7 hold, where it reads as half certain.
  const leaseCertainty = lease ? (lease.confidence >= 0.7 ? 1 : 0.5) : 1;
  const leaseDoubt = lease && leaseCertainty < UNSURE ? { k: leaseCertainty / UNSURE, why: `租赁把握 ${pct(lease.confidence)}` } : null;
  if (lease?.leased || lease?.possible) {
    add('network', 'leased', lease.leased ? '租赁 / 转售地址段' : '可能是租赁地址段', 3 * clamp(lease.confidence / 0.7, 0, 1), lease.reasons.join('；'), [leaseDoubt]);
  }
  if (asnInfo.regDate && NOW() - Date.parse(asnInfo.regDate) < 2 * 365 * 864e5) {
    add('network', 'asn-young', '新注册 ASN', 2, `ASN 注册于 ${asnInfo.regDate.slice(0, 10)}`);
  }

  // ---------- neighbours & ASN reputation: what the surrounding addresses have been doing ----------
  const nb = evidence.neighbours || null;
  if (nb) {
    if (nb.whole.length) add('neighbours', 'block-listed', '整个网段被列入威胁列表', 15, `${nb.prefix} 整段在 ${nb.whole.join('、')}`);
    if (nb.count) {
      const pts = nb.count >= 30 ? 14 : nb.count >= 10 ? 10 : nb.count >= 3 ? 6 : 3;
      add('neighbours', 'neighbours', '同网段邻居上榜', pts * nbCgnatK, `${nb.prefix} 内另有 ${nb.count} 个地址近期上榜${nb.lists.length ? `（${nb.lists.join('、')}）` : ''}${nb.abuseipdb?.reported ? `；AbuseIPDB 30 天内 ${nb.abuseipdb.reported} 个被举报` : ''}${cgnatNote(nbCgnatK)}`);
    }
    if (nb.tor) add('neighbours', 'neighbour-tor', '同网段有 Tor 节点', 3, `${nb.prefix} 内有 ${nb.tor} 个 Tor 中继`);
  }
  if (rep && rep.ratio >= 2) {
    const pts = rep.ratio >= 50 ? 12 : rep.ratio >= 15 ? 9 : rep.ratio >= 5 ? 6 : 3;
    add('neighbours', 'asn-abuse', 'ASN 滥用密度偏高', pts, `每万个地址 ${rep.per10k} 个近期上榜，约为全网平均的 ${rep.ratio} 倍`);
  }
  // 人机流量: Cloudflare Radar's 28-day human vs bot share of the ASN's HTTP traffic. Eyeball networks sit
  // around 10–30% bots; above 40% the network looks like servers and scrapers, and the deduction grows to 6 at 90%.
  const humanShare = botShare === null ? null : typeof asnInfo.radar?.human === 'number' ? clamp(asnInfo.radar.human, 0, 1) : 1 - botShare;
  const botE = botShare === null ? 0 : clamp((botShare - 0.4) / 0.5, 0, 1);
  const botText = botShare === null ? '' : `Cloudflare Radar 近 28 天：人类 ${Math.round(humanShare * 100)}%，机器 ${Math.round(botShare * 100)}%`;
  if (botE > 0) add('neighbours', 'asn-bots', 'ASN 机器流量偏高', 6 * botE, botText);
  if (asnInfo.rpki === 'invalid') add('neighbours', 'rpki', 'RPKI 校验无效', 3, '该前缀的路由宣告与 ROA 不符，可能是配置错误或劫持');

  // ---------- abuse ----------
  // Each vendor's score is first put on the shared action scale (see RISK_SCALES); the raw value stays for display.
  const riskEntries = [];
  for (const source of sources) {
    if (typeof source.risk !== 'number') continue;
    const raw = clamp(source.risk, 0, 100);
    riskEntries.push({ by: source.name, raw, v: calibrateRisk(source.id, raw), w: (SOURCE_WEIGHTS[source.id] || {}).risk ?? 0.5 });
  }
  const riskText = entry => `${entry.by} ${entry.raw}${entry.v !== entry.raw ? `（折算 ${entry.v}）` : ''}`;
  const riskW = riskEntries.reduce((sum, entry) => sum + entry.w, 0);
  // One major vendor's high score matters even if others say 0: blend the weighted mean with the (weight-capped) maximum.
  // The more vendors answer, the less a lone outlier counts: the maximum's share is 0.4 up to 3 vendors, 0.4·√(3/n) beyond.
  const riskMean = riskW ? riskEntries.reduce((sum, entry) => sum + entry.v * entry.w, 0) / riskW : null;
  const riskMax = riskEntries.length ? Math.max(...riskEntries.map(entry => entry.v * Math.min(1, entry.w))) : null;
  const maxShare = riskEntries.length ? 0.4 * Math.min(1, Math.sqrt(3 / riskEntries.length)) : 0;
  const risk = riskW ? Math.round((1 - maxShare) * riskMean + maxShare * riskMax) : null;
  // Vendors' fraud scores are largely built from the same proxy / VPN / datacenter labels deducted above:
  // the stronger that evidence, the less the score adds on top of it (down to 60% with a confirmed anonymous exit).
  const riskOverlap = Math.max(anonAny, tor.E, 0.5 * hosting.E);
  const riskK = 1 - 0.4 * riskOverlap;
  // Sites act on bands, not on single points: a score in the allow band costs at most 3, the deny band 24–30.
  if (risk) {
    add('abuse', 'risk', '欺诈 / 风险分', 30 * riskCost(risk) * riskK,
      `${riskEntries.map(riskText).join(' · ')}；综合 ${risk}，${riskBand(risk)}档` + (riskK < 0.995 ? `；与代理 / 机房标记重叠，按 ${pct(riskK)} 计` : ''), [asnDoubt]);
  }
  const abuser = tally([...flagVotes(sources, 'abuser'), ...(extraVotes.abuser || [])]);
  if (abuser.E > 0) add('abuse', 'abuser', '滥用 / 入侵记录', 10 * abuser.E, voteText(abuser), [labelDoubt(abuser)]);

  const dnsbl = (evidence.dnsbl || []).filter(item => item.status === 'ok');
  const dnsblListed = dnsbl.filter(item => item.listed && item.kind !== 'tor');
  const dnsblPts = dnsblListed.reduce((sum, item) => sum + (item.kind === 'mail' ? 4 : 6), 0);
  if (dnsblPts) add('abuse', 'dnsbl', '黑名单收录', Math.min(20, dnsblPts), dnsblListed.map(item => item.name).join('、'));

  const lists = (evidence.lists || []).filter(item => item.status === 'ok');
  // NetAPI Nightwatch is a honeypot attack feed read per IP, so it joins the attack lists: an attack on its sensors in the
  // last 48 hours counts like FireHOL Level 2 and blocklist.de (10), one only within the last 30 days like FireHOL Level 3 (6).
  const netapi = sources.find(source => source.id === 'netapi');
  if (netapi) {
    const when = netapi.listedNow ? '48 小时内' : netapi.listed30d ? '30 天内' : '';
    lists.push({ id: 'netapi', name: 'NetAPI Nightwatch', kind: 'attack', listed: Boolean(when), pts: netapi.listedNow ? 10 : 6,
      detail: when && `NetAPI Nightwatch（${when}攻击过蜜罐${netapi.attack ? `：${netapi.attack}` : ''}${netapi.lastAttack ? `，最近 ${netapi.lastAttack.slice(0, 10)}` : ''}）` });
  }
  // Several independent lists agreeing is stronger than one: the worst list counts fully, each further list adds 2.
  const attack = lists.filter(item => (item.kind === 'attack' || item.kind === 'spam') && item.listed && item.pts > 0);
  if (attack.length) {
    const pts = Math.max(...attack.map(item => item.pts)) + 2 * (attack.length - 1);
    add('abuse', 'firehol', '威胁情报列表', pts, attack.map(item => item.detail || item.name).join('、'));
  }
  const otx = sources.find(source => source.id === 'otx');
  // A pulse's last update bounds how old its entries are: once all pulses are stale the reports count for less.
  const otxAge = reportAge(otx?.lastPulse);
  if (otx?.pulses && !otx.benign) {
    add('abuse', 'otx', '威胁情报报告提及', (otx.pulses >= 10 ? 10 : otx.pulses >= 3 ? 6 : 3) * otxAge.k,
      `AlienVault OTX ${otx.pulses} 份报告${otx.pulseNames?.length ? `：${otx.pulseNames.slice(0, 2).join('；')}` : ''}${otx.lastPulse ? `；最近更新 ${otx.lastPulse.slice(0, 10)}` : ''}${otxAge.text ? `，${otxAge.text}` : ''}`);
  }
  const vt = sources.find(source => source.id === 'virustotal');
  if (vt?.vtMalicious) add('abuse', 'vt', '安全厂商标记恶意', vt.vtMalicious >= 5 ? 12 : vt.vtMalicious >= 2 ? 8 : 3, `VirusTotal ${vt.vtMalicious} 家判定恶意${vt.vtSuspicious ? `、${vt.vtSuspicious} 家可疑` : ''}`);
  const crowdsec = sources.find(source => source.id === 'crowdsec');
  if (crowdsec?.behaviors?.length && ['malicious', 'suspicious'].includes(crowdsec.reputation)) note('warn', `CrowdSec 观测到的行为：${crowdsec.behaviors.join('、')}`);
  const sfs = sources.find(source => source.id === 'sfs');
  if (sfs?.appears > 0) {
    const recent = sfs.lastseen && NOW() - Date.parse(sfs.lastseen) < 90 * 864e5;
    add('abuse', 'sfs', '垃圾注册记录', Math.min(12, 3 + 9 * (sfs.confidence || 0) / 100 + (recent ? 2 : 0)), `StopForumSpam 记录 ${sfs.appears} 次${sfs.lastseen ? `，最近 ${sfs.lastseen.slice(0, 10)}` : ''}`);
  }
  const shodan = sources.find(source => source.id === 'shodan');
  if (shodan?.vulns?.length) {
    // Shodan matches the software versions in the banners it saw against CVE data: likely, not verified.
    const cves = [...shodan.vulns].sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
    add('abuse', 'vulns', '存在已知漏洞', 6, `${cves.length} 个 CVE：${cves.slice(0, 6).join('、')}${cves.length > 6 ? ' 等' : ''}。Shodan 按开放端口上的软件版本推断，未实际验证；主机若被入侵，可能被用作跳板`);
  }

  // ---------- live connection (only when the target is the visitor's own egress) ----------
  const probes = evidence.self ? evidence.probes || {} : {};
  const live = {};
  const webrtc = probes.webrtc;
  if (webrtc?.status === 'ok') {
    if (webrtc.leak) {
      live.webrtc = 'bad';
      add('live', 'webrtc', 'WebRTC 泄漏', 10, `UDP 出口 ${webrtc.leakIPs.join('、')} 与网页出口不同`);
    } else live.webrtc = webrtc.srflx?.length ? 'good' : 'info';
    if (webrtc.localExposed) add('live', 'webrtc-local', '内网地址暴露', 2, webrtc.localIPs.join('、'));
  }
  const dns = probes.dns;
  if (dns?.status === 'ok' && dns.verdict) {
    // 'split': split routing resolves unlisted domains locally; sites in the proxy rules are usually resolved remotely.
    const pts = { own: 0, same: 0, public: 3, split: 2, leak: 8, 'leak-cn': 12 }[dns.verdict] ?? 0;
    live.dns = pts >= 8 ? 'bad' : pts > 0 ? 'warn' : 'good';
    if (pts) add('live', 'dns', { public: 'DNS 跨区解析', split: 'DNS 分流解析' }[dns.verdict] || 'DNS 泄漏', pts, dns.summary);
    if (dns.ecsLeak) { live.dns = 'bad'; add('live', 'dns-ecs', 'EDNS 子网暴露位置', 10, dns.ecsSummary); }
  }
  // Any proxy re-originates TCP from its own server, and few sites read SYN fingerprints: a light deduction.
  const tcp = probes.tcp;
  if (tcp?.status === 'ok') {
    if (tcp.relay) { live.tcp = 'warn'; add('live', 'tcp', 'TCP 指纹像代理转发', 5, tcp.summary); }
    else if (tcp.osMismatch) { live.tcp = 'warn'; add('live', 'tcp', 'TCP 系统指纹不一致', 2, tcp.summary); }
    else live.tcp = 'good';
  }
  const tz = probes.tz;
  const ipOffset = zoneOffset(ipTimezone);
  if (tz && ipTimezone && typeof tz.offset === 'number' && ipOffset !== null) {
    const mismatch = tz.offset !== ipOffset;
    live.tz = mismatch ? 'warn' : 'good';
    if (mismatch) add('live', 'tz', '时区与 IP 不符', 1, `浏览器 ${tz.zone}，IP 所在 ${ipTimezone}`);
  }
  const lang = probes.lang;
  const countryLangs = COUNTRY_LANGS[country] || null;
  if (lang?.languages?.length && countryLangs) {
    const match = lang.languages.some(code => countryLangs.includes(code.split('-')[0].toLowerCase()));
    live.lang = match ? 'good' : 'warn';
    if (!match) add('live', 'lang', '语言与 IP 地区不符', 0.5, `浏览器 ${lang.languages.slice(0, 3).join(', ')}，${country} 常用 ${countryLangs.join('/')}`);
  }
  const ipv6 = probes.ipv6;
  if (ipv6?.status === 'ok' && ipv6.mismatch) {
    live.ipv6 = 'bad';
    add('live', 'ipv6', 'IPv6 绕过代理', 5, ipv6.summary);
  } else if (ipv6?.status === 'ok') live.ipv6 = ipv6.address ? 'good' : 'info';
  // Rule sets that send AI services or streaming sites through their own node are normal and cost nothing; one service
  // seeing two exits (say chatgpt.com and api.openai.com) means the same account hops between addresses.
  const egress = probes.egress;
  const services = egress?.services || [];
  const mixedServices = services.filter(service => service.mixed);
  if (egress?.split) { live.egress = 'warn'; add('live', 'egress', '多出口分流', 2, egress.summary); }
  for (const service of mixedServices) {
    live.egress = 'warn';
    add('live', `egress-${service.id}`, `${service.name} 看到多个出口`, 2, `${service.hosts.join('、')} 分别看到 ${service.exits.join('、')}${service.countries.length > 1 ? `（${service.countries.join('/')}）` : ''}：同一账号会在这些地址之间切换`);
  }
  if (egress && !live.egress) live.egress = egress.routed || egress.domesticDiffers ? 'info' : 'good';
  const turnstile = probes.turnstile;
  if (turnstile?.status === 'ok') {
    const pts = turnstile.outcome === 'silent' ? 0 : turnstile.outcome === 'interactive' ? 8 : 15;
    live.turnstile = pts === 0 ? 'good' : pts < 15 ? 'warn' : 'bad';
    if (pts) add('live', 'turnstile', turnstile.outcome === 'interactive' ? 'Turnstile 需要人工验证' : 'Turnstile 未通过', pts, turnstile.summary);
  }
  const recaptcha = probes.recaptcha;
  if (recaptcha?.status === 'ok' && typeof recaptcha.score === 'number') {
    const pts = 20 * clamp((0.7 - recaptcha.score) / 0.6, 0, 1);
    live.recaptcha = recaptcha.score >= 0.7 ? 'good' : recaptcha.score >= 0.4 ? 'warn' : 'bad';
    if (pts) add('live', 'recaptcha', 'reCAPTCHA 分数偏低', pts, `Google reCAPTCHA v3 = ${recaptcha.score.toFixed(1)}`);
  }

  // ---------- totals ----------
  const categories = CATEGORIES.map(category => {
    const list = items[category.id].sort((a, b) => b.pts - a.pts);
    const raw = list.reduce((sum, item) => sum + item.pts, 0);
    return { ...category, items: list, raw: r1(raw), penalty: r1(Math.min(category.cap, raw)) };
  });
  const penaltyOf = id => categories.find(category => category.id === id).penalty;
  const ipPenalty = penaltyOf('anon') + penaltyOf('abuse') + penaltyOf('neighbours') + penaltyOf('network') + penaltyOf('geo');

  // ---------- bonuses: strong positive evidence lifts a clean IP from the base towards 100 ----------
  const bonusItems = [];
  const plus = (id, label, pts, detail, isLive = false, doubts = null) => {
    const doubt = doubtOf(doubts);
    const value = r1(pts * (doubt?.k ?? 1));
    if (value > 0.05) bonusItems.push({ id, label, pts: value, detail, live: isLive, ...(doubt && { unsure: true, full: r1(pts), k: doubt.k, why: doubt.why }) });
  };
  const anonCoverage = Math.max(anonFlags.vpn.of, anonFlags.proxy.of);
  if (anonFlags.vpn.E === 0 && anonFlags.proxy.E === 0 && tor.E === 0 && anonCoverage >= 4 && risk !== null && risk <= 10 && riskEntries.length >= 2) {
    plus('multi-clean', '多库一致干净', 2, `${anonCoverage} 个来源都未标记代理 / VPN，${riskEntries.length} 个风险分平均 ${risk}`);
  }
  if (nb && nb.checked >= 4 && !nb.count && !nb.whole.length && !nb.tor) plus('clean-neighbours', '邻居干净', 2, `${nb.prefix} 在 ${nb.checked} 个威胁列表里没有任何邻居上榜`);
  // +2 at half the internet-wide abuse density, rising to +4 at a tenth of it or less.
  if (rep && rep.ratio < 0.5 && rep.size >= 4096) {
    plus('asn-clean', rep.ratio <= 0.2 ? 'ASN 信誉优异' : 'ASN 信誉良好', r1(2 + 2 * clamp((0.5 - rep.ratio) / 0.4, 0, 1)), `滥用密度只有全网平均的 ${rep.ratio} 倍`);
  }
  // A clean operator access line (home broadband / mobile) is what websites trust most. Up to +3, scaled by how sure
  // the type is and whether the ASN agrees; any anonymity or abuse evidence forfeits it.
  const safeRecord = !torHard && anonAny < 0.15 && abuser.E < 0.15 && (risk ?? 0) < 25 && !attack.length && !dnsblListed.some(item => item.kind === 'abuse');
  if ((ipType === 'residential' || ipType === 'mobile') && safeRecord) {
    const asnFactor = (asnCls === 'isp' || asnCls === 'mobile') && asnConf >= 0.6 ? 1
      : asnCls === 'isp' || asnCls === 'mobile' || !asnCls ? 0.5 : asnCls === 'business' || asnCls === 'education' || asnCls === 'government' ? 0.3 : 0;
    const pts = r1(3 * clamp((homeCertainty - 0.5) / 0.4, 0, 1) * asnFactor);
    const asnText = asnFactor === 1 ? 'ASN 也是运营商' : asnFactor === 0.5 ? 'ASN 类型未确认' : 'ASN 不是运营商';
    if (pts >= 0.3) {
      plus('eyeball', ipType === 'mobile' ? '纯净移动网络' : '纯净运营商 IP', pts,
        `类型确定度 ${Math.round(homeCertainty * 100)}%，${asnText}，没有匿名或滥用记录；网站很少整段封禁这类地址`, false, [typeDoubt]);
    }
  }
  if (native && nativeCertainty >= 0.7) plus('native', '原生 IP', 0.5, '注册地与定位一致');
  if (asnInfo.rpki === 'valid') plus('rpki', 'RPKI 有效', 0.5, '路由宣告有 ROA 背书，不像被劫持的地址');
  const greynoise = sources.find(source => source.id === 'greynoise');
  if (greynoise?.riot) plus('riot', '已知良性服务', 1, `GreyNoise RIOT：${greynoise.actor || '常见商业服务'}`);
  if (botShare !== null && botShare <= 0.2) plus('asn-human', '人类流量为主', 1, botText);
  const sharing = sharingOf(seen, devices, anonAny >= 0.5 || tor.E >= 0.5 || anonFlags.relay.E >= 0.5 || ipType === 'mobile');
  if (sharing.low) plus('sharers', sharing.tier === '疑似独享' ? '疑似独享' : '共享人数少', 2, `Proxycheck 估计该地址约 ${sharing.address} 台设备、同网段约 ${sharing.subnet} 台；${seen ? sharersText : '本次没有取到本站检测记录'}`);
  if (live.turnstile === 'good') plus('turnstile', 'Turnstile 直接放行', 1, 'Cloudflare 没有弹出任何验证', true);
  if (recaptcha?.status === 'ok' && recaptcha.score >= 0.9) plus('recaptcha', 'reCAPTCHA 高分', 2, `Google 给出 ${recaptcha.score.toFixed(1)}`, true);
  const ipBonus = Math.min(BONUS_CAP, bonusItems.filter(item => !item.live).reduce((sum, item) => sum + item.pts, 0));
  const allBonus = Math.min(BONUS_CAP, bonusItems.reduce((sum, item) => sum + item.pts, 0));
  const liveBonus = evidence.self ? allBonus - ipBonus : 0;

  let ipScore = Math.round(clamp(BASE + ipBonus - ipPenalty, 0, 100));
  let total = Math.round(clamp(BASE + ipBonus + liveBonus - ipPenalty - penaltyOf('live'), 0, 100));
  if (torHard) { ipScore = Math.min(ipScore, 25); total = Math.min(total, 25); }
  const scoredSources = sources.length;
  const sideSources = Object.entries(evidence.sources || {}).filter(([id, source]) => SIDE_EVIDENCE.has(id) && source?.status === 'ok' && source.data).length;
  const pending = Object.entries(evidence.sources || {}).filter(([id, source]) => !SIDE_EVIDENCE.has(id) && source?.status === 'pending').length;

  // ---------- tiles ----------
  const threatLists = lists.filter(item => item.kind === 'attack' || item.kind === 'spam');
  const checks = {
    type: { value: ipType, label: ipType ? TYPE_LABEL[ipType] || ipType : null, from: typeFrom, hosting, votes: nonHostingRank, mix: typeMix, certainty: r1(typeCertainty * 100) / 100, level: ipType === 'hosting' ? 'warn' : ipType === 'business' ? 'info' : ipType ? 'good' : 'none' },
    native: { native, regCountry, regVotes: regRank, nativeShare, certainty: r1(nativeCertainty * 100) / 100, level: native === null ? 'none' : native ? 'good' : 'warn' },
    lease,
    geo: { country, city, support: countrySupport, countries, families: familySeen.size, count: geoCount, level: !country ? 'none' : countries.length > 1 ? 'warn' : 'good' },
    anon: { vpn: anonFlags.vpn, proxy: anonFlags.proxy, relay: anonFlags.relay, crawler: anonFlags.crawler, E: anonAny, level: anonFlags.vpn.of + anonFlags.proxy.of === 0 ? 'none' : anonAny >= 0.5 ? 'bad' : anonAny > 0 ? 'warn' : 'good' },
    tor: { ...tor, level: tor.of === 0 ? 'none' : tor.E > 0 ? 'bad' : 'good' },
    // On the action scale: step-up or deny is bad, a challenge is a warning.
    risk: { value: risk, band: risk === null ? null : riskBand(risk), entries: riskEntries, level: risk === null ? 'none' : risk >= 50 ? 'bad' : risk >= 25 ? 'warn' : 'good' },
    abuse: { abuser, sfs: sfs ? { appears: sfs.appears || 0, lastseen: sfs.lastseen || null } : null, lists: attack.map(item => item.name), 
      // For the tooltip: every attack / spam list that answered and every one that lists the IP, scored or not.
      listsChecked: threatLists.length, listed: threatLists.filter(item => item.listed).map(item => item.name),
      otx: otx ? { pulses: otx.pulses || 0, benign: Boolean(otx.benign), last: otx.lastPulse || null, ageK: otxAge.k } : null, vt: vt ? { malicious: typeof vt.vtMalicious === 'number' ? vt.vtMalicious : null, suspicious: typeof vt.vtSuspicious === 'number' ? vt.vtSuspicious : null } : null,
      netapi: netapi ? { now: Boolean(netapi.listedNow), d30: Boolean(netapi.listed30d), attack: netapi.attack || null, first: netapi.firstSeen || null, last: netapi.lastAttack || null } : null,
      level: (abuser.E > 0 || attack.length || sfs?.appears) ? 'bad' : (abuser.of || sfs || lists.length) ? 'good' : 'none' },
    dnsbl: { listed: dnsblListed.map(item => item.name), checked: dnsbl.filter(item => item.kind !== 'tor').length, level: !dnsbl.length ? 'none' : dnsblListed.length ? 'bad' : 'good' },
    neighbours: { ...(nb || {}), level: !nb ? 'none' : nb.whole.length || nb.count >= 10 ? 'bad' : nb.count || nb.tor ? 'warn' : 'good' },
    asnRep: { ...(rep || {}), level: !rep ? 'none' : rep.ratio >= 15 ? 'bad' : rep.ratio >= 2 ? 'warn' : 'good' },
    bots: { bot: botShare === null ? null : r3(botShare), human: humanShare === null ? null : r3(humanShare), window: asnInfo.radar?.window || null, level: botShare === null ? 'none' : botShare >= 0.6 ? 'bad' : botShare >= 0.4 ? 'warn' : 'good' },
    asn: { consistency: asnConsistency, level: !asnConsistency ? 'none' : !asnConsistency.ok ? 'bad' : asnConsistency.warn ? 'warn' : 'good' },
    sharers: { ...sharing, lookers: seen?.lookers ?? null, lookups: seen?.lookups ?? null, windowDays: seen?.windowDays || 30 },
    ports: { ports: shodan?.ports || [], tags: shodan?.tags || [], vulns: shodan?.vulns?.length || 0, unseen: Boolean(shodan?.unseen), level: !shodan ? 'none' : shodan.tags?.some(tag => ['proxy', 'vpn', 'tor', 'compromised', 'malware'].includes(tag)) ? 'warn' : shodan.ports?.length ? 'info' : 'good' },
  };

  // ---------- scenarios: every use case gets its own 0–100 meter ----------
  // Each starts at 100 and deducts only what that kind of website checks: ≥ 75 可以, 50–74 看情况, < 50 不建议.
  // Hard gates (unsupported AI region, Tor exit) cap the meter whatever the rest says.
  const typeShare = value => typeMix.filter(item => item.value === value).reduce((sum, item) => sum + item.share, 0);
  const hostE = typeShare('hosting'); const businessE = typeShare('business');
  const homeE = typeShare('residential'); const mobileE = typeShare('mobile');
  // VPN and proxy are each discounted by their own doubt before the stronger is taken, so a directly observed proxy keeps
  // its full weight next to a database-only VPN label.
  const anonTop = [anonFlags.vpn, anonFlags.proxy]
    .map(t => ({ t, doubt: labelDoubt(t), E: t.E * (labelDoubt(t)?.k ?? 1) }))
    .sort((a, b) => b.E - a.E || Boolean(a.doubt) - Boolean(b.doubt))[0];
  const geoSplitE = countries.length > 1 ? clamp((0.85 - countrySupport) / 0.35, 0, 1) : 0;
  const broadcastE = native === false ? 1 - nativeShare : 0;
  const leaseE = lease?.leased || lease?.possible ? clamp(lease.confidence / 0.7, 0, 1) : 0;
  const sharedE = devices?.address >= 50 ? 1 : devices?.address >= 10 ? 0.5 : 0;
  const nbE = !nb ? 0 : nb.whole.length ? 1 : (nb.count >= 10 ? 0.7 : nb.count >= 3 ? 0.4 : nb.count ? 0.2 : 0) * nbCgnatK;
  const asnAbuseE = !rep ? 0 : rep.ratio >= 15 ? 1 : rep.ratio >= 5 ? 0.6 : rep.ratio >= 2 ? 0.3 : 0;
  const abuseE = Math.max(abuser.E, attack.length ? 1 : 0);
  const mailListed = dnsblListed.filter(item => item.kind === 'mail');
  const abuseListed = dnsblListed.filter(item => item.kind === 'abuse');
  const riskV = risk ?? 0;
  const blockedGeo = countries.filter(item => AI_BLOCKED.has(item.value));
  const ptrSource = sources.find(source => source.id === 'ptr');
  const sfsRecent = Boolean(sfs?.lastseen && NOW() - Date.parse(sfs.lastseen) < 90 * 864e5);
  const asnYoung = Boolean(asnInfo.regDate && NOW() - Date.parse(asnInfo.regDate) < 2 * 365 * 864e5);
  const dnsVerdict = dns?.status === 'ok' ? dns.verdict : null;
  const tcpVerdict = tcp?.status === 'ok' ? (tcp.relay ? 'relay' : tcp.osMismatch ? 'os' : null) : null;
  const tsOutcome = turnstile?.status === 'ok' ? turnstile.outcome : null;
  const rcScore = recaptcha?.status === 'ok' && typeof recaptcha.score === 'number' ? recaptcha.score : null;
  const leakE = webrtc?.status === 'ok' && webrtc.leak ? 1 : 0;
  const captchaPassed = (tsOutcome !== null || rcScore !== null) && (tsOutcome === null || tsOutcome === 'silent') && (rcScore === null || rcScore >= 0.7);
  const nativeDoubt = native === false ? unsureLabel(nativeCertainty, '原生性') : null;

  /** Signals several scenarios share; each scenario passes its own weight. Doubts mark "?" exactly as in the IP score. */
  const signals = (hit, gate) => ({
    anon: pts => hit('VPN / 代理标记', pts * anonTop.t.E, anonTop.t.yes ? voteText(anonTop.t) : '', [anonTop.doubt]),
    hosting: pts => hit('机房 IP', pts * hostE, `IP 类型中机房占 ${Math.round(hostE * 100)}%`, [typeDoubt, labelDoubt(hosting)]),
    business: pts => hit('商业线路', pts * businessE, `IP 类型中商业宽带占 ${Math.round(businessE * 100)}%`, [typeDoubt]),
    broadcast: pts => hit('广播 IP', pts * broadcastE, `注册地 ${regCountry}，定位 ${country}`, [nativeDoubt]),
    geoSplit: pts => hit('定位不一致', pts * geoSplitE, countries.map(item => `${item.value} ${Math.round(item.share * 100)}%`).join(' · ')),
    lease: pts => hit('租赁地址段', pts * leaseE, lease?.reasons?.[0] || '', [leaseDoubt]),
    // Pass cgnat = false where shared NAT itself costs: CAPTCHA and rate limits hit CGNAT addresses more often.
    shared: (pts, cgnat = true) => hit('多设备共用出口', pts * sharedE * (cgnat ? cgnatK : 1), devices ? `Proxycheck 估计近期约 ${devices.address} 台设备${cgnat ? cgnatNote(cgnatK) : ''}` : ''),
    risk: per => hit('欺诈 / 风险分', per * 100 * riskCost(riskV) * riskK, `综合风险分 ${riskV}（${riskBand(riskV)}档）${riskK < 0.995 ? `，与代理 / 机房标记重叠，按 ${pct(riskK)} 计` : ''}`, [asnDoubt]),
    abuse: pts => hit('滥用 / 威胁记录', pts * abuseE, [abuser.yes ? voteText(abuser) : '', attack.map(item => item.name).join('、')].filter(Boolean).join('；'), [attack.length ? null : labelDoubt(abuser)]),
    neighbours: pts => hit('同网段邻居上榜', pts * nbE, nb ? (nb.whole.length ? `${nb.prefix} 整段在 ${nb.whole.join('、')}` : `${nb.prefix} 内 ${nb.count} 个地址上榜${cgnatNote(nbCgnatK)}`) : ''),
    asnAbuse: pts => hit('ASN 滥用密度高', pts * asnAbuseE, rep ? `约为全网平均的 ${rep.ratio} 倍` : ''),
    bots: pts => hit('人机流量：机器占比高', pts * botE, botText),
    webrtc: pts => hit('WebRTC 泄漏', pts * leakE, webrtc?.leakIPs?.join('、') || ''),
    dns: (leak, cn, cross, split) => {
      if (dnsVerdict === 'leak-cn') hit('DNS 解析来自中国大陆', cn, dns.summary);
      else if (dnsVerdict === 'leak') hit('DNS 泄漏', leak, dns.summary);
      else if (dnsVerdict === 'split') hit('DNS 分流解析', split, dns.summary);
      else if (dnsVerdict === 'public') hit('DNS 跨区解析', cross, dns.summary);
    },
    ecs: pts => { if (dns?.status === 'ok' && dns.ecsLeak) hit('EDNS 子网暴露位置', pts, dns.ecsSummary); },
    ipv6: pts => { if (live.ipv6 === 'bad') hit('IPv6 走了别的出口', pts, ipv6.summary); },
    tcp: (relay, os) => {
      if (tcpVerdict === 'relay') hit('TCP 指纹像代理转发', relay, tcp.summary);
      else if (tcpVerdict === 'os') hit('TCP 系统指纹不一致', os, tcp.summary);
    },
    tz: pts => { if (live.tz === 'warn') hit('时区与 IP 不符', pts, `浏览器 ${tz.zone}，IP 所在 ${ipTimezone}`); },
    lang: pts => { if (live.lang === 'warn') hit('语言与 IP 地区不符', pts, `浏览器 ${lang.languages.slice(0, 2).join(', ')}`); },
    turnstile: (interactive, fail) => {
      if (tsOutcome === 'interactive') hit('Turnstile 需要人工验证', interactive, turnstile.summary);
      else if (tsOutcome === 'fail') hit('Turnstile 未通过', fail, turnstile.summary);
    },
    recaptcha: pts => { if (rcScore !== null) hit('reCAPTCHA 分数偏低', pts * clamp((0.7 - rcScore) / 0.6, 0, 1), `Google reCAPTCHA v3 = ${rcScore.toFixed(1)}`); },
    tor: (pts, max, text) => { hit('Tor 出口', pts * tor.E, voteText(tor)); if (torHard) gate(max, text); },
  });
  const meter = (calm, build, note = '', route = '') => {
    const items = []; const gates = [];
    const hit = (label, pts, detail = '', doubts = null) => {
      const doubt = doubtOf(doubts);
      const value = pts * (doubt?.k ?? 1);
      if (value >= 0.5) items.push({ label, pts: r1(value), detail, ...(doubt && { unsure: true, why: doubt.why }) });
    };
    const gate = (max, text) => gates.push({ max, text });
    build(hit, gate, signals(hit, gate));
    items.sort((a, b) => b.pts - a.pts);
    const cap = gates.sort((a, b) => a.max - b.max)[0] || null;
    const value = Math.round(Math.min(cap ? cap.max : 100, clamp(100 - items.reduce((sum, item) => sum + item.pts, 0), 0, 100)));
    const level = value >= 75 ? 'good' : value >= 50 ? 'warn' : 'bad';
    const why = cap?.text || (items[0]?.pts >= 5 ? `主要扣分：${items.slice(0, 2).map(item => item.label).join('、')}` : calm);
    return { score: value, level, why, gate: cap?.text || null, note, route, items };
  };
  // Per-site exits (only for the visitor's own egress): a service routed through another node is judged on that
  // node, so its meter says where the service really leaves, and an AI service leaving from an unsupported region fails.
  const atTarget = exit => (exit.includes('/') ? cidrContains(exit, evidence.ip) : sameIP(exit, evidence.ip));
  const seenServices = group => services.filter(service => service.group === group && service.status === 'ok' && service.exits.length);
  // Only exits of the checked address's family can tell: a dual-stack node's IPv6 is not "another exit" for its IPv4.
  const targetFamily = parseIP(evidence.ip)?.v;
  const sameFamily = service => service.exits.filter(exit => parseIP(exit.split('/')[0])?.v === targetFamily);
  const routeNote = group => {
    const away = seenServices(group).filter(service => sameFamily(service).length && !sameFamily(service).some(atTarget));
    return away.length ? `${away.map(service => `${service.name} 实际经 ${sameFamily(service).join('、')}${service.countries.length ? `（${service.countries.join('/')}）` : ''}`).join('；')}，不是这里检测的地址` : '';
  };

  const uses = {
    // Netflix-style catalogues: anonymity and datacenter lists first, then which region the IP resolves to.
    stream: meter('原生、非机房，解锁概率较高', (hit, gate, s) => {
      s.anon(91); s.hosting(55); s.business(8); s.broadcast(20); s.geoSplit(25); s.lease(8); s.shared(10);
      hit('隐私中继', 10 * anonFlags.relay.E, voteText(anonFlags.relay), [labelDoubt(anonFlags.relay)]);
      s.ipv6(15); s.dns(10, 10, 4, 3); s.ecs(8); s.risk(0.1);
      s.tor(60, 5, 'Tor 出口，流媒体基本都会拒绝');
    }, '', routeNote('stream')),
    // AI services: supported region is a hard gate; anything that reveals a different real location weighs most.
    // A datacenter address by itself matters little: AI services serve plenty of cloud and VPS traffic.
    ai: meter('地区受支持，风险较低', (hit, gate, s) => {
      if (country && AI_BLOCKED.has(country)) gate(0, `${country} 不在主流 AI 服务的支持地区`);
      else hit('部分数据库定位在不支持地区', 40 * blockedGeo.reduce((sum, item) => sum + item.share, 0), blockedGeo.map(item => `${item.value}：${item.by.join('、')}`).join('；'));
      s.webrtc(10); s.dns(12, 25, 3, 6); s.ecs(20); s.ipv6(8);
      s.anon(33); s.hosting(5); s.risk(0.4); s.abuse(15);
      s.tcp(6, 2); s.tz(2); s.lang(0.5); s.turnstile(10, 25); s.bots(8);
      for (const service of seenServices('ai')) {
        const blocked = service.countries.filter(code => AI_BLOCKED.has(code));
        if (blocked.length) gate(0, `${service.name} 实际经 ${blocked.join('/')} 的出口访问，不在支持地区`);
        if (service.mixed) hit(`${service.name} 看到多个出口`, 10, `${service.hosts.join('、')} 分别看到 ${service.exits.join('、')}`);
      }
      s.tor(60, 10, 'Tor 出口，AI 服务会拒绝或封号');
    }, '', routeNote('ai')),
    // CAPTCHA frequency follows IP reputation; a measured pass outweighs the predictions.
    captcha: meter(captchaPassed ? '实测直接通过' : '一般不会弹验证码', (hit, gate, s) => {
      const k = captchaPassed ? 0.4 : 1;
      s.anon(33 * k); s.hosting(20 * k); s.risk(0.35 * k); s.abuse(25 * k);
      hit('黑名单收录', Math.min(20, 10 * abuseListed.length + 3 * mailListed.length) * k, dnsblListed.map(item => item.name).join('、'));
      s.neighbours(20 * k); s.asnAbuse(12 * k); s.shared(10 * k, false);
      s.bots(10 * k);
      s.turnstile(25, 45); s.recaptcha(50);
      s.tor(60, 10, 'Tor 出口几乎每次都要验证');
    }, captchaPassed ? '实测通过：推测项按 40% 计' : ''),
    // Sign-up and payment risk engines: fraud score, anonymity, spam history and browser / IP consistency.
    account: meter('注册与付款风险较低', (hit, gate, s) => {
      s.risk(0.6); s.anon(39); s.hosting(20); s.abuse(15);
      if (sfs?.appears > 0) hit('垃圾注册记录', 12 + (sfsRecent ? 5 : 0), `StopForumSpam 记录 ${sfs.appears} 次${sfs.lastseen ? `，最近 ${sfs.lastseen.slice(0, 10)}` : ''}`);
      s.broadcast(6); s.geoSplit(10); s.lease(5); s.shared(8); s.bots(8);
      s.tz(3); s.lang(1); s.webrtc(10); s.dns(10, 15, 3, 4); s.tcp(5, 2); s.ipv6(5);
      s.tor(70, 5, 'Tor 出口，注册和支付基本都会被拦截');
    }),
    // Direct SMTP: mail blacklists, dynamic (home / mobile) ranges and PTR decide; a server IP is normal here.
    mail: meter('有 PTR 且未上黑名单，适合直接发信', (hit, gate, s) => {
      hit('邮件黑名单', Math.min(60, 25 * mailListed.length), mailListed.map(item => item.name).join('、'));
      hit('滥用类黑名单', Math.min(30, 15 * abuseListed.length), abuseListed.map(item => item.name).join('、'));
      hit(mobileE > homeE ? '移动网络地址段' : '家宽地址段', (55 * homeE + 60 * mobileE) * clamp(0.4 + homeCertainty, 0.6, 1), '收件方通常整段拒收家宽 / 移动段直接发来的邮件', [typeDoubt]);
      if (ptrSource && !hostname) hit('没有反向解析（PTR）', 25, '多数收件方要求发信 IP 有 PTR');
      else if (hostname && (ptrSource?.type === 'residential' || ptrSource?.type === 'mobile')) hit('PTR 像动态地址', 15, hostname);
      s.abuse(15); s.neighbours(15); s.asnAbuse(15); s.anon(20); s.lease(5);
      if (asnYoung) hit('新注册 ASN', 5, `ASN 注册于 ${asnInfo.regDate.slice(0, 10)}`);
      s.tor(60, 10, 'Tor 出口不能用来发信');
    }),
    // TikTok / Instagram: residential, native and a consistent device environment matter most.
    social: meter(homeE + mobileE >= 0.5 ? '原生住宅 / 移动网络，适合社媒运营' : '没有明显风控信号', (hit, gate, s) => {
      s.hosting(55); s.anon(52); s.broadcast(20); s.geoSplit(15); s.business(5); s.lease(8); s.shared(15);
      s.risk(0.25); s.abuse(10); s.bots(8);
      s.tz(4); s.lang(1.5); s.webrtc(10); s.dns(10, 15, 4, 4); s.ipv6(8); s.tcp(6, 3);
      s.tor(80, 5, 'Tor 出口，社媒账号会被直接限制');
    }),
  };

  // ---------- verdict ----------
  // Which uses suffer comes from their own meters, not from a fixed list.
  const badUses = Object.entries(USE_NAMES).filter(([id]) => uses[id].level === 'bad').map(([, name]) => name);
  const limited = badUses.length ? `${badUses.slice(0, 3).join('、')}${badUses.length > 3 ? '等' : ''}` : '';
  const captchaNote = uses.captcha.level === 'bad' ? '，验证码会比较频繁' : '';
  const grade = gradeOf(total);
  const liveCategory = categories.find(category => category.id === 'live');
  const ipIssues = categories.filter(category => category.id !== 'live').flatMap(category => category.items).sort((a, b) => b.pts - a.pts);
  let verdict;
  if (torHard) verdict = '这是 Tor 出口节点，几乎所有网站都会把你当高风险流量。';
  else if (ipScore >= 85 && liveCategory.penalty < 8) verdict = `${ipType === 'hosting' ? '机房 IP，但' : ''}没有明显风险标记，网站会把你当普通用户。`;
  else if (ipScore >= 85) verdict = `IP 本身很干净，但连接实测发现 ${liveCategory.items.slice(0, 2).map(item => item.label).join('、')}，网站仍可能识别出代理。`;
  else if (ipScore >= 60) verdict = `整体可用，主要扣分在 ${ipIssues.slice(0, 2).map(item => item.label).join('、')}${liveCategory.items.length ? `；实测另有 ${liveCategory.items[0].label}` : ''}。${limited ? `${limited}不建议使用。` : ''}`;
  else verdict = `风险偏高：${ipIssues.slice(0, 3).map(item => item.label).join('、')}，${limited ? `${limited}可能受限` : '部分网站可能要求额外验证'}${captchaNote}。`;

  const anonOf = Math.max(anonFlags.vpn.of, anonFlags.proxy.of);
  const confidence = scoredSources >= 10 && anonOf >= 3 ? 'high' : scoredSources >= 5 && anonOf >= 2 ? 'medium' : 'low';

  return {
    score: total, ipScore, base: BASE, bonus: { items: bonusItems.sort((a, b) => b.pts - a.pts), total: r1(allBonus), ip: r1(ipBonus), live: r1(liveBonus), cap: BONUS_CAP },
    liveDelta: evidence.self ? Math.round(liveBonus - penaltyOf('live')) : null, grade, verdict,
    categories, checks, live, uses, notes, asnTrust: asnTrust && { ...asnTrust, label: asnInfo.label || null, applied: Boolean(asnDoubt) },
    summary: { country, city, asn, org: orgRank[0]?.value || null, hostname, type: ipType, regCountry, native, ipTimezone, ipOffset, countryLangs, rdapName: rdap?.netname || null },
    confidence: { level: confidence, sources: scoredSources, side: sideSources, pending, anonSources: anonOf },
  };
}

export function gradeOf(value) {
  if (value >= 95) return { letter: 'S', label: '极度纯净', tone: 'great' };
  if (value >= 85) return { letter: 'A', label: '纯净', tone: 'good' };
  if (value >= 70) return { letter: 'B', label: '良好', tone: 'ok' };
  if (value >= 55) return { letter: 'C', label: '一般', tone: 'warn' };
  if (value >= 40) return { letter: 'D', label: '可疑', tone: 'bad' };
  return { letter: 'F', label: '高危', tone: 'bad' };
}

export { CATEGORIES, TYPE_LABEL };

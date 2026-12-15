/**
 * VPS page: route trace parsing and China carrier route classification. Pure functions, no DOM or network.
 * Rules and prefix sources: docs/vps-research.md §三. Hops are ordered overseas side → China side before classifying.
 */
import { parseIP, cidrContains } from './util.js';

export const CARRIERS = { CT: '电信', CU: '联通', CM: '移动' };

export const ROUTE_LABELS = {
  ct_cn2_gia: '电信 CN2 GIA', ct_cn2_gt: '电信 CN2 GT', ct_cn2_mixed: '电信 CN2（混合或不完整）', ct_ctgnet: '电信 CTGNet',
  ct_163: '电信 163', ct_destination_only: '电信（只见到目的地）', ct_unknown: '电信（未识别）',
  cu_9929: '联通 9929', cu_9929_mixed: '联通 9929（先经 4837）', cu_cug: '联通 CUG（AS10099）', cu_4837: '联通 4837',
  cu_destination_only: '联通（只见到目的地）', cu_unknown: '联通（未识别）',
  cm_cmin2: '移动 CMIN2', cm_cmin2_mixed: '移动 CMIN2（先经 CMI）', cm_cmi: '移动 CMI', cm_cmnet: '移动 CMNET（AS9808）', cm_unknown: '移动（未识别）',
  ct_dynamic_mixed: '电信（同一次追踪里多条线路）', cu_dynamic_mixed: '联通（同一次追踪里多条线路）', cm_dynamic_mixed: '移动（同一次追踪里多条线路）',
};
export const ROUTE_CODES = Object.keys(ROUTE_LABELS);

const TIERS = {
  premium: ['ct_cn2_gia', 'ct_ctgnet', 'cu_9929', 'cu_cug', 'cm_cmin2'],
  better: ['ct_cn2_gt', 'ct_cn2_mixed', 'cu_9929_mixed', 'cm_cmin2_mixed'],
  ordinary: ['ct_163', 'cu_4837', 'cm_cmi', 'cm_cmnet'],
};
/** premium | better | ordinary | unknown */
export function routeTier(code) {
  return Object.keys(TIERS).find(tier => TIERS[tier].includes(code)) || 'unknown';
}
export const carrierOfCode = code => ({ ct: 'CT', cu: 'CU', cm: 'CM' })[String(code).slice(0, 2)] || null;

export const CONFIDENCE_LABELS = { confirmed: '判定明确', mixed: '有混合迹象', inconclusive: '证据不足' };

// Backbone prefixes checked against RIPEstat on 2026-12-15. 59.43.0.0/16 is not announced in BGP; CN2 uses it by convention.
// 219.158.192.0/18 is announced by AS4808 (Unicom Beijing) and is counted with China169 here.
const PREFIXES = [
  ['59.43.0.0/16', 4809], ['202.97.0.0/17', 4134], ['202.97.128.0/17', 4837], ['219.158.0.0/16', 4837],
  ['218.105.0.0/16', 9929], ['210.51.0.0/16', 9929], ['210.51.212.0/22', 4837],
  ['43.252.84.0/22', 10099], ['61.14.200.0/24', 10099], ['202.77.16.0/24', 10099],
  ['223.118.0.0/15', 58453], ['223.120.0.0/17', 58453], ['223.121.0.0/17', 58453],
  ['223.118.32.0/24', 58807], ['223.119.8.0/22', 58807], ['223.119.12.0/22', 58807], ['223.119.26.0/23', 58807],
  ['223.119.28.0/23', 58807], ['223.119.32.0/22', 58807], ['223.119.36.0/23', 58807], ['223.119.74.0/23', 58807],
  ['223.119.88.0/23', 58807], ['223.119.100.0/24', 58807], ['223.119.252.0/23', 58807], ['223.120.128.0/17', 58807],
  ['221.176.0.0/13', 9808], ['111.24.0.0/16', 9808],
].map(([cidr, asn]) => ({ cidr, asn, length: Number(cidr.split('/')[1]) })).sort((a, b) => b.length - a.length);

const FAMILY = { 4134: 'CT', 4809: 'CT', 23764: 'CT', 4837: 'CU', 9929: 'CU', 10099: 'CU', 9808: 'CM', 58453: 'CM', 58807: 'CM' };
// Backbones also announce provincial networks under these ASNs, so on IPv4 only the prefix table counts them as backbone.
const PROVINCIAL = new Set([4134, 4837, 9808]);
// Provincial carrier ASNs seen as probe networks or destination hops.
const PROBE_FAMILY = {
  CT: [4134, 4809, 4812, 4811, 4813, 4816, 4847, 23724, 23650, 134774, 134773, 136188, 136190, 137691, 140292, 140330],
  CU: [4837, 4808, 9929, 10099, 17621, 17622, 17623, 17816, 133118, 133119, 134542, 134543, 136958, 136959, 138421],
  CM: [9808, 24400, 24444, 24445, 24547, 38019, 56040, 56041, 56042, 56044, 56045, 56046, 56047, 56048, 58453, 58807, 132525, 134810, 138407],
};

export function prefixAsn(ip) {
  const parsed = parseIP(ip);
  if (!parsed || parsed.v !== 4) return null;
  return PREFIXES.find(entry => cidrContains(entry.cidr, parsed.ip))?.asn ?? null;
}

/** Carrier family of a probe or provincial network ASN, or null. */
export function carrierOfAsn(asn, networkName = '') {
  const value = Number(asn);
  const hit = Object.keys(PROBE_FAMILY).find(carrier => PROBE_FAMILY[carrier].includes(value));
  if (hit) return hit;
  const name = String(networkName);
  if (/chinanet|china ?telecom|电信/i.test(name)) return 'CT';
  if (/unicom|cnc ?group|china169|联通/i.test(name)) return 'CU';
  if (/china ?mobile|cmnet|移动/i.test(name)) return 'CM';
  return null;
}

const asnToken = value => {
  const match = String(value ?? '').match(/^(?:AS)?(\d{1,10})$/i);
  const n = match ? Number(match[1]) : NaN;
  return Number.isInteger(n) && n > 0 && n < 4294967296 ? n : null;
};

/** One TTL: { ttl, hosts: [{ ip, asn }] } where asn is an annotation from the tool, if any. */
function hop(ttl, hosts) { return { ttl, hosts: hosts.filter(host => host.ip || host.asn) }; }

// ---------- Parsers ----------

function fromNextTraceJSON(data) {
  if (!Array.isArray(data?.Hops)) return null;
  const hops = data.Hops.map((attempts, index) => hop(index + 1, (Array.isArray(attempts) ? attempts : [attempts]).filter(Boolean)
    .filter(item => item.Success !== false && item.Address?.IP)
    .map(item => ({ ip: parseIP(item.Address.IP)?.ip ?? null, asn: asnToken(item.Geo?.asnumber) }))));
  return [{ hops }];
}

function fromMtrJSON(data) {
  const stats = data?.stats ?? data?.report?.hubs;
  if (!Array.isArray(stats)) return null;
  const byTtl = new Map();
  for (const row of stats) {
    const ttl = Number(row.ttl ?? row.count);
    const ip = parseIP(row.ip ?? row.host)?.ip ?? null;
    if (!Number.isInteger(ttl) || !ip) continue;
    if (!byTtl.has(ttl)) byTtl.set(ttl, []);
    byTtl.get(ttl).push({ ip, asn: asnToken(row.geo?.asnumber ?? row.ASN ?? row.asn) });
  }
  return [{ hops: [...byTtl].sort((a, b) => a[0] - b[0]).map(([ttl, hosts]) => hop(ttl, hosts)) }];
}

function fromNDJSON(lines) {
  const byTtl = new Map();
  let seen = 0;
  for (const line of lines) {
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    const record = event?.type === 'probe' ? event.record : null;
    if (!record) continue;
    seen += 1;
    const ttl = Number(record.ttl);
    const ip = record.success === false ? null : parseIP(record.ip)?.ip ?? null;
    if (!Number.isInteger(ttl) || !ip) continue;
    if (!byTtl.has(ttl)) byTtl.set(ttl, new Map());
    byTtl.get(ttl).set(ip, { ip, asn: asnToken(record.asn) });
  }
  if (!seen) return null;
  return [{ hops: [...byTtl].sort((a, b) => a[0] - b[0]).map(([ttl, hosts]) => hop(ttl, [...hosts.values()])) }];
}

/** Globalping traceroute / mtr results (one trace per probe). */
export function fromGlobalping(results) {
  if (!Array.isArray(results)) return null;
  return results.map(entry => {
    const probe = entry?.probe ?? {};
    const hops = (entry?.result?.hops ?? []).map((item, index) => hop(index + 1, [{
      ip: parseIP(item.resolvedAddress)?.ip ?? null,
      asn: Array.isArray(item.asn) && item.asn.length === 1 ? asnToken(item.asn[0]) : null,
    }]));
    return {
      hops,
      probe: { country: probe.country || null, city: probe.city || null, state: probe.state || null, asn: probe.asn ?? null, network: probe.network || null },
      carrier: carrierOfAsn(probe.asn, probe.network),
      status: entry?.result?.status ?? null,
    };
  });
}

// Route reports name the target city by a slug, [a-z0-9-]{1,12}, and the page shows the Chinese name. Slugs follow the
// usual English spelling, so Globalping probe cities ("Shanghai", "Xi'an", "Harbin") map without a table entry.
export const CITIES = [
  ['beijing', '北京'], ['shanghai', '上海'], ['guangzhou', '广州'], ['shenzhen', '深圳'], ['chengdu', '成都'], ['chongqing', '重庆'],
  ['hangzhou', '杭州'], ['nanjing', '南京'], ['wuhan', '武汉'], ['xian', '西安'], ['tianjin', '天津'], ['shenyang', '沈阳'],
  ['zhengzhou', '郑州'], ['changsha', '长沙'], ['jinan', '济南'], ['qingdao', '青岛'], ['fuzhou', '福州'], ['xiamen', '厦门'],
  ['kunming', '昆明'], ['nanning', '南宁'], ['hefei', '合肥'], ['nanchang', '南昌'], ['taiyuan', '太原'], ['shijiazhuang', '石家庄'],
  ['harbin', '哈尔滨'], ['changchun', '长春'], ['dalian', '大连'], ['lanzhou', '兰州'], ['xining', '西宁'], ['yinchuan', '银川'],
  ['urumqi', '乌鲁木齐'], ['hohhot', '呼和浩特'], ['guiyang', '贵阳'], ['haikou', '海口'], ['lhasa', '拉萨'], ['suzhou', '苏州'],
  ['ningbo', '宁波'], ['wuxi', '无锡'], ['dongguan', '东莞'], ['foshan', '佛山'], ['wenzhou', '温州'], ['changzhou', '常州'],
];
const CITY_BY_NAME = new Map(CITIES.map(([slug, name]) => [name, slug]));
const CITY_NAMES = new Map([...CITIES, ['unknown', '未标注']]);

/** Slug for a city typed in Chinese or pinyin/English, or null when it cannot be expressed as one. */
export function citySlug(value) {
  const text = String(value ?? '').trim().replace(/市$/, '');
  if (!text) return null;
  if (CITY_BY_NAME.has(text)) return CITY_BY_NAME.get(text);
  const slug = text.toLowerCase().replace(/[\s'’.]+/g, '');
  return /^[a-z0-9-]{1,12}$/.test(slug) ? slug : null;
}

/** Display name for a slug (or for a name that is already Chinese). */
export const cityName = value => CITY_NAMES.get(value) || value || '';

const BACKTRACE_LINE = /^\s*([一-龥]{2,4}?)(电信|联通|移动)\s*(v4|v6)?\s+(.*)$/i;
const CARRIER_BY_NAME = { 电信: 'CT', 联通: 'CU', 移动: 'CM' };

function backtraceCode(carrier, rest) {
  const text = rest.replace(/\s+/g, '').toUpperCase();
  if (carrier === 'CT') {
    if (/CTGNET|CTG精品/.test(text)) return ['ct_ctgnet', 'confirmed'];
    if (/CN2GIA/.test(text)) return ['ct_cn2_gia', 'confirmed'];
    if (/CN2GT/.test(text)) return ['ct_cn2_gt', 'confirmed'];
    if (/CN2/.test(text)) return ['ct_cn2_mixed', 'mixed'];
    if (/163/.test(text)) return ['ct_163', 'confirmed'];
  }
  if (carrier === 'CU') {
    if (/9929/.test(text)) return ['cu_9929', 'confirmed'];
    if (/CUG|10099/.test(text)) return ['cu_cug', 'confirmed'];
    if (/4837/.test(text)) return ['cu_4837', 'confirmed'];
  }
  if (carrier === 'CM') {
    if (/CMIN2/.test(text)) return ['cm_cmin2', 'confirmed'];
    // backtrace prints AS9808 hops as "移动CMI" as well, so this label alone cannot tell CMI from CMNET.
    if (/CMI/.test(text)) return ['cm_cmi', 'mixed'];
    if (/CMNET|9808/.test(text)) return ['cm_cmnet', 'confirmed'];
  }
  return [`${carrier.toLowerCase()}_unknown`, 'inconclusive'];
}

const V6_CN2_NOTE = 'IPv6 只能依靠工具标注的 AS 号，省网也会被标成 AS4134，CN2 GIA 与 GT 难以区分';

function fromBacktrace(lines) {
  const results = [];
  for (const line of lines) {
    const match = line.match(BACKTRACE_LINE);
    if (!match) continue;
    const carrier = CARRIER_BY_NAME[match[2]];
    const family = /v6/i.test(match[3] || '') ? 6 : 4;
    let [code, confidence] = backtraceCode(carrier, match[4].replace(/(?:\d{1,3}\.){3}\d{1,3}|[0-9a-f]*:[0-9a-f:]+/gi, ' '));
    const notes = [];
    if (family === 6 && confidence === 'confirmed' && /^ct_cn2_(gia|gt)$/.test(code)) { confidence = 'inconclusive'; notes.push(V6_CN2_NOTE); }
    results.push({ city: match[1], carrier, family, code, confidence, asPath: [], hopCount: null, source: 'backtrace', notes });
  }
  return results.length ? results : null;
}

const IPV4_TOKEN = /(?:^|[^\d.])((?:\d{1,3}\.){3}\d{1,3})(?![\d.])/g;
const IPV6_TOKEN = /(?:^|[^0-9a-f:])([0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7})(?![0-9a-f:])/gi;

// An AS label on its own or in brackets ("AS4809", "[AS4809]"), not part of a host name such as "ae0.as4134.example".
const AS_LABEL = /(?:^|[\s[(/])AS(\d{1,10})(?=$|[\s\]),/])/gi;

/**
 * Every address on one line with the AS label that belongs to it. traceroute prints up to three answers on a TTL line
 * ("5  192.0.2.1 [AS4809]  1 ms 198.51.100.1 [AS4134]  2 ms"), so a label goes with the address before it; a label in
 * front of the first address (mtr -z prints "AS4809 192.0.2.1") goes with that address.
 */
function lineHosts(line) {
  const found = [];
  const collect = pattern => { for (const match of line.matchAll(pattern)) { const parsed = parseIP(match[1]); if (parsed) found.push({ ip: parsed.ip, at: match.index + match[0].indexOf(match[1]) }); } };
  collect(IPV4_TOKEN);
  if (!found.length) collect(IPV6_TOKEN);
  return found.map((item, index) => {
    const segment = line.slice(index ? item.at : 0, found[index + 1]?.at ?? line.length);
    const asns = [...new Set([...segment.matchAll(AS_LABEL)].map(match => asnToken(match[1])).filter(Boolean))];
    return { ip: item.ip, asn: asns.length === 1 ? asns[0] : null };
  });
}

function fromText(lines) {
  const byTtl = new Map();
  let current = null;
  for (const raw of lines) {
    const line = raw.replace(/\t/g, ' ');
    if (/traceroute to|tracing route|^\s*host:|^\s*start:/i.test(line)) continue;
    const numbered = line.match(/^\s*(\d{1,3})(?:\.\|--|\.(?!\d)|[)\]|:]|\s)/);
    const hosts = lineHosts(line);
    if (numbered) current = Number(numbered[1]);
    else if (!(current && /^\s{2,}/.test(line) && hosts.length)) continue;
    if (!hosts.length) continue;
    // One entry per address and TTL: the same router answering twice (or printed as name and address) is one host.
    if (!byTtl.has(current)) byTtl.set(current, new Map());
    const seen = byTtl.get(current);
    for (const host of hosts) {
      const known = seen.get(host.ip);
      if (!known) seen.set(host.ip, host);
      else if (!known.asn && host.asn) known.asn = host.asn;
    }
  }
  if (!byTtl.size) return null;
  return [{ hops: [...byTtl].sort((a, b) => a[0] - b[0]).map(([ttl, hosts]) => hop(ttl, [...hosts.values()])) }];
}

/**
 * Parse pasted trace output. Returns { format, traces } where each trace has hops, or { format: 'backtrace', results },
 * or { format: null, error }. Supports NextTrace JSON / MTR JSON / NDJSON, Globalping JSON, backtrace and plain text.
 */
export function parseTraceInput(input) {
  const textInput = String(input ?? '').replace(/\r/g, '').trim();
  if (!textInput) return { format: null, error: '没有内容' };
  if (textInput.length > 400000) return { format: null, error: '内容过长，请只粘贴一次追踪的输出' };
  const lines = textInput.split('\n');
  if (/^[[{]/.test(textInput)) {
    let data = null;
    try { data = JSON.parse(textInput); } catch { /* maybe NDJSON */ }
    if (data) {
      const globalping = Array.isArray(data?.results) ? fromGlobalping(data.results) : Array.isArray(data) && data[0]?.probe ? fromGlobalping(data) : null;
      if (globalping) return { format: 'globalping', traces: globalping };
      const nexttrace = fromNextTraceJSON(data);
      if (nexttrace) return { format: 'nexttrace-json', traces: nexttrace };
      const mtr = fromMtrJSON(data);
      if (mtr) return { format: 'mtr-json', traces: mtr };
      return { format: null, error: '认不出这个 JSON 的结构' };
    }
    const ndjson = fromNDJSON(lines);
    if (ndjson) return { format: 'nexttrace-ndjson', traces: ndjson };
  }
  const backtrace = fromBacktrace(lines);
  if (backtrace) return { format: 'backtrace', results: backtrace };
  const plain = fromText(lines);
  if (plain) return { format: 'text', traces: plain };
  return { format: null, error: '没有找到带跳数的追踪行或 backtrace 结果行' };
}

// ---------- Classification ----------

/** Annotate each host with backbone ASN (prefix table first) and provincial carrier hints. */
function annotate(hops) {
  let v6 = false;
  const rows = hops.map(item => item.hosts.map(host => {
    const parsed = host.ip ? parseIP(host.ip) : null;
    if (parsed?.v === 6) v6 = true;
    const byPrefix = parsed?.v === 4 ? prefixAsn(parsed.ip) : null;
    let backbone = byPrefix;
    let provincial = null;
    if (!backbone && host.asn && FAMILY[host.asn]) {
      if (parsed?.v === 4 && PROVINCIAL.has(host.asn)) provincial = FAMILY[host.asn];
      else backbone = host.asn;
    }
    if (!backbone && !provincial && host.asn) provincial = carrierOfAsn(host.asn);
    return { ttl: item.ttl, ip: parsed?.ip ?? null, asn: host.asn ?? null, backbone, provincial };
  }));
  return { rows, v6 };
}

function classifyCarrier(carrier, rows) {
  // Hops are counted by TTL: NextTrace JSON and mtr keep every probe's answer, and three answers from one hop are one hop.
  // A TTL answered from two backbones adds both, and classifyTrace then reports the trace as dynamic.
  const seq = rows.flatMap(row => [...new Set(row.filter(host => host.backbone && FAMILY[host.backbone] === carrier).map(host => host.backbone))]);
  const count = asn => seq.filter(value => value === asn).length;
  const first = asn => seq.indexOf(asn);
  const provincialSeen = rows.some(row => row.some(host => host.provincial === carrier));
  if (carrier === 'CT') {
    const n4809 = count(4809);
    const i4809 = first(4809);
    const before4134 = i4809 < 0 ? 0 : seq.slice(0, i4809).filter(value => value === 4134).length;
    const after4134 = i4809 < 0 ? 0 : seq.slice(i4809).filter(value => value === 4134).length;
    if (n4809) {
      if (before4134 === 0 && n4809 >= 2 && after4134 <= 1) return ['ct_cn2_gia', 'confirmed'];
      if (before4134 === 0 && after4134 >= 2) return ['ct_cn2_gt', n4809 >= 2 ? 'confirmed' : 'mixed'];
      return ['ct_cn2_mixed', 'mixed'];
    }
    if (count(23764)) return ['ct_ctgnet', 'confirmed'];
    if (count(4134) >= 2) return ['ct_163', 'confirmed'];
    if (count(4134) === 1 || provincialSeen) return ['ct_destination_only', 'inconclusive'];
    return ['ct_unknown', 'inconclusive'];
  }
  if (carrier === 'CU') {
    const i9929 = first(9929);
    if (i9929 >= 0) return seq.slice(0, i9929).includes(4837) ? ['cu_9929_mixed', 'mixed'] : ['cu_9929', 'confirmed'];
    if (count(10099)) return ['cu_cug', 'confirmed'];
    if (count(4837) >= 2) return ['cu_4837', 'confirmed'];
    if (count(4837) === 1 || provincialSeen) return ['cu_destination_only', 'inconclusive'];
    return ['cu_unknown', 'inconclusive'];
  }
  const i58807 = first(58807);
  if (i58807 >= 0) return seq.slice(0, i58807).includes(58453) ? ['cm_cmin2_mixed', 'mixed'] : ['cm_cmin2', 'confirmed'];
  if (count(58453)) return ['cm_cmi', 'confirmed'];
  if (count(9808)) return ['cm_cmnet', 'confirmed'];
  return ['cm_unknown', 'inconclusive'];
}

/**
 * Classify one trace. direction: 'return' (run on the VPS toward China) or 'outbound' (run in China toward the VPS).
 * carrier: 'CT' | 'CU' | 'CM' | null (guess from the China-side end of the trace).
 */
export function classifyTrace(trace, { direction = 'return', carrier = null } = {}) {
  const ordered = direction === 'outbound' ? [...trace.hops].reverse() : trace.hops;
  const { rows, v6 } = annotate(ordered);
  const flat = rows.flat();
  let guess = carrier || trace.carrier || null;
  if (!guess) {
    const tail = [...flat].reverse().find(row => FAMILY[row.backbone] || row.provincial);
    guess = tail ? FAMILY[tail.backbone] || tail.provincial : null;
  }
  const asPath = [];
  for (const row of flat) {
    if (!row.backbone) continue;
    const token = `AS${row.backbone}`;
    if (asPath[asPath.length - 1] !== token) asPath.push(token);
  }
  const answered = rows.filter(row => row.some(host => host.ip)).length;
  const notes = [];
  if (!guess) {
    return { carrier: null, code: null, confidence: 'inconclusive', asPath: asPath.slice(0, 12), hopCount: answered, v6, notes: ['没有看到三网骨干或省网的跳点，无法判断运营商；请手动选择运营商后再试'] };
  }
  let [code, confidence] = classifyCarrier(guess, rows);
  const dynamic = rows.some(row => new Set(row.filter(host => FAMILY[host.backbone] === guess).map(host => host.backbone)).size > 1);
  if (dynamic) { code = `${guess.toLowerCase()}_dynamic_mixed`; confidence = 'mixed'; notes.push('同一跳出现了不同骨干网的地址，线路可能在动态切换'); }
  if (v6 && confidence === 'confirmed' && /^ct_cn2_(gia|gt)$/.test(code)) {
    confidence = 'inconclusive';
    notes.push(V6_CN2_NOTE);
  }
  if (answered < 4) notes.push('应答的跳点很少，结果可能不完整');
  return { carrier: guess, code, confidence, asPath: asPath.slice(0, 12), hopCount: answered, v6, notes };
}

/** Rows for display, overseas → China order, with IPs left for the caller to mask. */
export function traceRows(trace, { direction = 'return' } = {}) {
  const ordered = direction === 'outbound' ? [...trace.hops].reverse() : trace.hops;
  return annotate(ordered).rows.map(row => row.map(host => ({ ...host, family: FAMILY[host.backbone] || host.provincial || null })));
}

const MERGED_NOTE = '同一城市和运营商的几次结果不一致，线路可能在动态切换';

/**
 * Merge results for the same carrier, city and IP family, as when two runs are pasted together: disagreeing codes
 * become *_dynamic_mixed, and a known code wins over *_unknown or *_destination_only.
 */
export function mergeResults(results) {
  const groups = new Map();
  for (const result of results) {
    if (!result.carrier || !result.code) continue;
    const key = `${result.carrier}|${result.city || ''}|${result.family || 4}`;
    const existing = groups.get(key);
    if (!existing) { groups.set(key, { ...result, notes: [...(result.notes || [])] }); continue; }
    if (existing.code === result.code) continue;
    const known = [existing.code, result.code].filter(code => !/_unknown$|_destination_only$/.test(code));
    if (new Set(known).size > 1) {
      Object.assign(existing, { code: `${result.carrier.toLowerCase()}_dynamic_mixed`, confidence: 'mixed' });
      if (!existing.notes.includes(MERGED_NOTE)) existing.notes.push(MERGED_NOTE);
    } else if (known[0] === result.code) {
      Object.assign(existing, { code: result.code, confidence: result.confidence, notes: [...(result.notes || [])] });
    }
  }
  return [...groups.values()];
}

/**
 * Route reports carry no IP family, so when a city and carrier have both an IPv4 and an IPv6 row, the IPv6 row is
 * shown but not submitted; an IPv6 row without an IPv4 one is submitted.
 */
export function preferIPv4(results) {
  const v4 = new Set(results.filter(item => item.family !== 6).map(item => `${item.carrier}|${item.city}`));
  return results.map(item => (item.family === 6 && v4.has(`${item.carrier}|${item.city}`)
    ? { ...item, displayOnly: true, notes: [...(item.notes || []), '同一城市和运营商已有 IPv4 结果，这一行只展示，不提交'] }
    : item));
}

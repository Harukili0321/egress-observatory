/**
 * Fixtures for vps.html?mock=1 (localhost only). Answers the Egress backend, Globalping and Frankfurter with sample data.
 * Hop and network addresses are documentation ranges; the VPS networks use documentation ASNs (AS64496–AS64511).
 * Scenarios: normal (default), old (backend without VPS routes), down (backend unreachable), ratelimit.
 */
import { isEveningPeak } from './vps-views.js';

const SCENARIOS = {
  normal: { label: '后端正常' },
  old: { label: '后端未提供 VPS 接口' },
  down: { label: '后端无法连接' },
  ratelimit: { label: '限流' },
};
const realFetch = window.fetch.bind(window);
const now = Date.now();
const hoursAgo = hours => now - hours * 3600e3;
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

const yabsSummaries = [
  { id: 'mxbench2a3', merchant: 'bandwagonhost', location: 'Los Angeles', plan: 'CN2 GIA-E 80G', created: hoursAgo(3), cpu: { model: 'AMD EPYC 7B13 64-Core Processor', cores: 4 }, ramMiB: 3931, diskGB: 78.6, vm: 'KVM', geekbench: { version: 6, single: 1420, multi: 4630 }, fio4k: { iops: 61200, kbps: 244800 }, fio1m: { kbps: 2150000 }, iperf: { send: 2210, recv: 1980 }, network: { asn: 'AS64500 Example Hosting', isp: 'Example Hosting', country: 'United States' } },
  { id: 'mxbench2a4', merchant: 'dmit', location: 'Los Angeles', plan: 'Premium Pro', created: hoursAgo(20), cpu: { model: 'AMD EPYC 9654 96-Core Processor', cores: 2 }, ramMiB: 1963, diskGB: 39.3, vm: 'KVM', geekbench: { version: 6, single: 1810, multi: 3270 }, fio4k: { iops: 98300, kbps: 393200 }, fio1m: { kbps: 3410000 }, iperf: { send: 4870, recv: 4520 }, network: { asn: 'AS64501 Example Networks', isp: 'Example Networks', country: 'United States' } },
  { id: 'mxbench2a5', merchant: 'v-ps', location: 'Hong Kong', plan: 'HKG Starter', created: hoursAgo(46), cpu: { model: 'AMD EPYC 7763 64-Core Processor', cores: 2 }, ramMiB: 981, diskGB: 19.6, vm: 'KVM', geekbench: { version: 6, single: 1350, multi: 2480 }, fio4k: { iops: 45100, kbps: 180400 }, fio1m: { kbps: 1620000 }, iperf: { send: 890, recv: 910 }, network: { asn: 'AS64502 Example Transit', isp: 'Example Transit', country: 'Hong Kong' } },
  { id: 'mxbench2a6', merchant: 'racknerd', location: 'San Jose', plan: '1 GB KVM', created: hoursAgo(70), cpu: { model: 'Intel Xeon E5-2697 v2', cores: 2 }, ramMiB: 978, diskGB: 48.9, vm: 'KVM', geekbench: { version: 6, single: 620, multi: 1140 }, fio4k: { iops: 18800, kbps: 75200 }, fio1m: { kbps: 690000 }, iperf: { send: 760, recv: 820 }, network: { asn: 'AS64503 Example Colo', isp: 'Example Colo', country: 'United States' } },
  { id: 'mxbench2a7', merchant: 'hetzner-cloud', location: 'Helsinki', plan: 'CPX02', created: hoursAgo(96), cpu: { model: 'AMD EPYC-Genoa Processor', cores: 1 }, ramMiB: 1910, diskGB: 38.1, vm: 'KVM', geekbench: { version: 6, single: 1640, multi: 1620 }, fio4k: { iops: 52300, kbps: 209200 }, fio1m: { kbps: 1880000 }, iperf: { send: 1890, recv: 1730 }, network: { asn: 'AS64504 Example Cloud', isp: 'Example Cloud', country: 'Finland' } },
  { id: 'mxbench2a8', merchant: 'bandwagonhost', location: 'Fremont', plan: '40G KVM PROMO', created: hoursAgo(130), cpu: { model: 'Intel Xeon Gold 6148', cores: 3 }, ramMiB: 1965, diskGB: 39.3, vm: 'KVM', geekbench: { version: 6, single: 890, multi: 2210 }, fio4k: { iops: 33400, kbps: 133600 }, fio1m: { kbps: 1210000 }, iperf: { send: 920, recv: 880 }, network: { asn: 'AS64500 Example Hosting', isp: 'Example Hosting', country: 'United States' } },
];
const routeSummaries = [
  { id: 'mxrtrep2b3', kind: 'route', merchant: 'bandwagonhost', location: 'Los Angeles', plan: 'CN2 GIA-E 80G', created: hoursAgo(5), tool: 'backtrace', results: [{ carrier: 'CT', city: 'shanghai', code: 'ct_cn2_gia', confidence: 'confirmed' }, { carrier: 'CU', city: 'shanghai', code: 'cu_9929', confidence: 'confirmed' }, { carrier: 'CM', city: 'shanghai', code: 'cm_cmin2', confidence: 'confirmed' }] },
  { id: 'mxrtrep2b4', kind: 'route', merchant: 'dmit', location: 'Los Angeles', plan: null, created: hoursAgo(30), tool: 'nexttrace', results: [{ carrier: 'CT', city: 'guangzhou', code: 'ct_cn2_gt', confidence: 'mixed' }] },
];
const yabsDetail = {
  version: 'v2026-10-31', time: '20261215-093012',
  os: { arch: 'x64', distro: 'Debian GNU/Linux 12 (bookworm)', kernel: '6.1.0-28-amd64', vm: 'KVM' },
  net: { ipv4: true, ipv6: true },
  cpu: { model: 'AMD EPYC 7B13 64-Core Processor', cores: 4, freq: '2449.998 MHz', aes: true, virt: true },
  mem: { ramKiB: 4025520, swapKiB: 0, diskKB: 82411520 },
  network: { protocol: 'IPv4', isp: 'Example Hosting', asn: 'AS64500 Example Hosting', org: 'Example Hosting', city: 'Los Angeles', region: 'California', country: 'United States' },
  fio: [
    { bs: '4k', read: { kbps: 122700, iops: 30700 }, write: { kbps: 123000, iops: 30700 }, total: { kbps: 245700, iops: 61400 } },
    { bs: '64k', read: { kbps: 1060000, iops: 16600 }, write: { kbps: 1066000, iops: 16700 }, total: { kbps: 2126000, iops: 33300 } },
    { bs: '512k', read: { kbps: 1010000, iops: 1970 }, write: { kbps: 1064000, iops: 2080 }, total: { kbps: 2074000, iops: 4050 } },
    { bs: '1m', read: { kbps: 1050000, iops: 1020 }, write: { kbps: 1120000, iops: 1090 }, total: { kbps: 2170000, iops: 2110 } },
  ],
  iperf: [
    { mode: 'IPv4', provider: 'Clouvider', loc: 'London, UK (10G)', sendMbps: 1850, recvMbps: 1640, latencyMs: 136 },
    { mode: 'IPv4', provider: 'Leaseweb', loc: 'Singapore, SG (10G)', sendMbps: 1520, recvMbps: null, latencyMs: 172 },
    { mode: 'IPv4', provider: 'Clouvider', loc: 'Los Angeles, CA, US (10G)', sendMbps: 2210, recvMbps: 1980, latencyMs: 0.6 },
  ],
  geekbench: [{ version: 6, single: 1420, multi: 4630, url: 'https://browser.geekbench.com/v6/cpu/1' }],
  runtimeSec: 912,
};
const routeDetail = { tool: 'backtrace', results: routeSummaries[0].results.map(item => ({ ...item, asPath: item.carrier === 'CT' ? ['AS4809'] : item.carrier === 'CU' ? ['AS9929'] : ['AS58807'] })) };
const reviews = [
  { id: 'mxreview2c', created: hoursAgo(8), merchant: 'bandwagonhost', rating: 5, scores: { network: 5, stability: 5, performance: 4, support: null, value: 3 }, plan: 'CN2 GIA-E', location: 'Los Angeles', months: 14, body: '（模拟数据）晚高峰三网都很稳，价格偏高。', reportUrl: 'https://nodequality.com/r/mock1234' },
  { id: 'mxreview2d', created: hoursAgo(50), merchant: 'bandwagonhost', rating: 4, scores: { network: 4, stability: 4, performance: null, support: 3, value: 3 }, plan: null, location: 'Fremont', months: 3, body: '（模拟数据）普通线路晚上偶尔丢包。', reportUrl: null },
  { id: 'mxreview2e', created: hoursAgo(80), merchant: 'dmit', rating: 4, scores: { network: 5, stability: 4, performance: 4, support: null, value: 2 }, plan: 'Premium', location: 'Los Angeles', months: 6, body: '（模拟数据）线路好但经常缺货。', reportUrl: null },
  { id: 'mxreview2f', created: hoursAgo(120), merchant: 'racknerd', rating: 3, scores: { network: 2, stability: 4, performance: 3, support: 4, value: 5 }, plan: '1 GB KVM', location: 'San Jose', months: 10, body: '（模拟数据）便宜，晚高峰到国内慢。', reportUrl: null },
];
const feeds = {
  items: [
    { source: 'nodeseek', title: '（模拟）搬瓦工 洛杉矶 CN2 GIA-E 补货了', url: 'https://www.nodeseek.com/post-1-1', published: new Date(hoursAgo(1)).toISOString() },
    { source: 'meowvps', title: '（模拟）BageVM 洛杉矶 TINY 产品 测评', url: 'https://meowvps.com/blog/mock/', published: new Date(hoursAgo(4)).toISOString() },
    { source: 'let', title: '(mock) RackNerd holiday KVM offers', url: 'https://lowendtalk.com/discussion/1/mock', published: new Date(hoursAgo(6)).toISOString() },
    { source: 'v2ex', title: '（模拟）V.PS 香港 Starter 用了一个月的体验', url: 'https://www.v2ex.com/t/1', published: new Date(hoursAgo(9)).toISOString() },
    { source: 'nodeseek', title: '（模拟）出一台闲置小鸡，配置见内', url: 'https://www.nodeseek.com/post-2-1', published: new Date(hoursAgo(12)).toISOString() },
  ],
  sources: { let: { ok: true, fetchedAt: new Date(hoursAgo(0.2)).toISOString() }, nodeseek: { ok: true, fetchedAt: new Date(hoursAgo(0.2)).toISOString() }, v2ex: { ok: false, stale: true, error: 'upstream-timeout', fetchedAt: new Date(hoursAgo(5)).toISOString() }, meowvps: { ok: true, fetchedAt: new Date(hoursAgo(0.2)).toISOString() } },
};

// ---------- Node board ----------

// [id, merchant, cc, region, city, cityEn, title, host part, routes, offer, rtt per carrier, loss pattern, registry, risk, ASN]
const NODE_ROWS = [
  ['mock-bwg-lax', 'bandwagonhost', 'US', 'US-W', '洛杉矶', 'Los Angeles', '洛杉矶 DC6 CN2 GIA-E', 11, ['ct_cn2_gia', 'cu_9929', 'cm_cmin2'], [[2, 8], [1024, 16384], [20, 320], 'SSD', [2500, 10000], [1000, 10000], 49.99, 'USD', 3], [148, 139, 162], 'clean', 'US', 8, 64500],
  ['mock-dmit-lax', 'dmit', 'US', 'US-W', '洛杉矶', 'Los Angeles', '洛杉矶 Premium', 12, ['ct_cn2_gia', 'cu_9929', 'cm_cmin2'], [[1, 8], [2048, 16384], [20, 160], 'SSD', [1000, 10000], [1500, 10000], 10.9, 'USD', 1], [151, 143, 158], 'evening', 'US', 12, 64501],
  ['mock-vps-hkg', 'v-ps', 'HK', 'HK', '香港', 'Hong Kong', '香港 Starter', 13, ['ct_cn2_gia', 'cu_4837', 'cm_cmi'], [[1, 6], [1024, 12288], [20, 180], 'NVMe', [500, 1000], [1000, 6000], 6.95, 'EUR', 1], [36, 44, 31], 'clean', 'HK', 24, 64502],
  ['mock-rn-sjc', 'racknerd', 'US', 'US-W', '圣何塞', 'San Jose', '圣何塞 KVM', 14, null, [[1, 4], [1024, 6144], [20, 140], 'SSD', [1000, 1000], [2000, 12000], 11.29, 'USD', 12], [212, 188, 236], 'bad', 'US', 41, 64503],
  ['mock-htz-fsn', 'hetzner-cloud', 'DE', 'DE', '法尔肯施泰因', 'Falkenstein', '法尔肯施泰因 CX', 15, null, [[2, 16], [4096, 32768], [40, 320], 'NVMe', [1000, 1000], [20000, 20000], 3.49, 'EUR', 1], [244, 231, 268], 'evening', 'DE', 33, 64504],
  ['mock-dmit-tyo', 'dmit', 'JP', 'JP', '东京', 'Tokyo', '东京 Premium', 16, ['ct_cn2_gia', null, 'cm_cmi'], [[1, 4], [1024, 8192], [20, 80], 'SSD', [500, 1000], [500, 3000], 21.9, 'USD', 1], [62, 71, 88], 'clean', 'US', 19, 64501],
  ['mock-vps-sgp', 'v-ps', 'SG', 'SG', '新加坡', 'Singapore', '新加坡 Starter', 17, null, null, [78, 96, 74], 'down', 'SG', null, 64502],
];
const nodeIp = host => `192.0.2.${host}`;
const nodeList = {
  updated: '2026-12-15',
  nodes: NODE_ROWS.map(([id, merchant, cc, region, city, cityEn, title, host, routes, offer]) => ({
    id, merchant, title, cc, region, city, cityEn, dc: null, ip: nodeIp(host), host: null, ipSource: 'https://example.com/looking-glass',
    routes: routes && { ct: routes[0], cu: routes[1], cm: routes[2] }, routesSource: null,
    offer: offer && { name: '模拟套餐', vcpu: offer[0], ramMB: offer[1], diskGB: offer[2], disk: offer[3], portMbps: offer[4], trafficGB: offer[5], price: { amount: offer[6], currency: offer[7], months: offer[8] }, source: 'https://example.com/plans' },
  })),
};
/** Round trips from Hong Kong, Tokyo and Los Angeles to a node of each region. */
const RELAY_RTT = { 'US-W': [152, 104, 3], HK: [2, 49, 150], DE: [190, 236, 151], JP: [48, 2, 108], SG: [35, 68, 170] };
/** Samples every three hours; `from` and `to` count patrols back from now, so the snapshot and the backend overlap. */
function nodeRecords(from, to) {
  return Object.fromEntries(NODE_ROWS.map((row, rowIndex) => {
    const [, , , , , , , host, , , rtts, pattern, registry, risk, asn] = row;
    const pings = [];
    for (let back = from; back >= to; back -= 1) {
      const sample = { at: hoursAgo(back * 3 + 0.3) };
      const evening = isEveningPeak(sample.at);
      ['CT', 'CU', 'CM'].forEach((key, index) => {
        const wobble = ((back * 7 + index * 5 + rowIndex * 3) % 9) - 4;
        const dead = pattern === 'down' && (back < 2 || key === 'CT');
        const loss = dead ? 100 : pattern === 'bad' ? [6.25, 18.75, 12.5][(back + index) % 3] : pattern === 'evening' && evening ? 6.25 : 0;
        sample[key] = [dead ? null : rtts[index] + wobble + (evening && pattern !== 'clean' ? 38 : 0), loss, PROBES[key][back % 2].city];
      });
      ['HK', 'JP', 'US'].forEach((key, index) => { sample[key] = [RELAY_RTT[row[3]][index] + ((back * 5 + index) % 3), pattern === 'bad' && back % 6 === index ? 6.3 : 0]; });
      pings.push(sample);
    }
    return [row[0], { ip: nodeIp(host), attrs: { registry, asn: `AS${asn}`, org: 'Example Hosting', risk, type: 'hosting', vpn: null, proxy: null }, pings }];
  }));
}

// ---------- Globalping ----------

const PROBES = {
  CT: [{ city: 'Shanghai', state: null, asn: 4134, network: 'China Telecom' }, { city: 'Guangzhou', state: null, asn: 4134, network: 'China Telecom' }],
  CU: [{ city: 'Beijing', state: null, asn: 4837, network: 'China Unicom' }, { city: 'Shenyang', state: null, asn: 4837, network: 'China Unicom' }],
  CM: [{ city: 'Hangzhou', state: null, asn: 9808, network: 'China Mobile' }, { city: 'Chengdu', state: null, asn: 9808, network: 'China Mobile' }],
};
const CARRIER_BY_ASN = { 4134: 'CT', 4837: 'CU', 9808: 'CM' };
const BASE_RTT = { CT: 152, CU: 138, CM: 171 };
// Outbound paths from China: provincial hop, backbone hops, overseas transit (documentation ASNs), then the VPS.
const PATHS = {
  CT: [[4134], [4134], [4809], [4809], [4809], [64496], [64500]],
  CU: [[4837], [4837], [9929], [9929], [64497], [64500]],
  CM: [[9808], [58807], [58807], [64498], [64500]],
};
const measurements = new Map();

function probeResult(type, probe, index, finished) {
  const carrier = CARRIER_BY_ASN[probe.asn];
  const base = BASE_RTT[carrier] + index * 6;
  const meta = { probe: { continent: 'AS', region: 'Eastern Asia', country: 'CN', tags: [], resolvers: [], ...probe } };
  if (!finished) return { ...meta, result: { status: 'in-progress', rawOutput: '' } };
  if (type === 'ping') {
    const timings = Array.from({ length: 16 }, (_, i) => ({ ttl: 52, rtt: +(base + ((i * 7) % 5) * 1.3 + (i === 11 ? 18 : 0)).toFixed(1) }));
    const lost = carrier === 'CT' && index === 1 ? 1 : 0;
    const kept = timings.slice(0, 16 - lost);
    const rtts = kept.map(item => item.rtt);
    const avg = +(rtts.reduce((a, b) => a + b, 0) / rtts.length).toFixed(1);
    return { ...meta, result: { status: 'finished', rawOutput: '', resolvedAddress: '192.0.2.10', timings: kept, stats: { min: Math.min(...rtts), avg, max: Math.max(...rtts), total: 16, rcv: 16 - lost, drop: lost, loss: +(lost / 16 * 100).toFixed(2) } } };
  }
  const hops = PATHS[carrier].map((asns, hop) => ({
    resolvedAddress: `${hop % 2 ? '198.51.100' : '203.0.113'}.${10 + hop * 7 + index}`, resolvedHostname: null, asn: asns,
    stats: { min: base * hop / PATHS[carrier].length, avg: base * hop / PATHS[carrier].length + 1, max: base * hop / PATHS[carrier].length + 3, stDev: 0.8, total: 4, rcv: 4, drop: 0, loss: 0 },
    timings: [],
  }));
  hops[hops.length - 1].resolvedAddress = '192.0.2.10';
  return { ...meta, result: { status: 'finished', rawOutput: '', resolvedAddress: '192.0.2.10', hops } };
}

function globalping(url, method, body, scenario) {
  if (method === 'POST') {
    if (scenario === 'ratelimit') return json(429, { error: { type: 'too_many_requests', message: 'Too many requests.' } }, { 'Retry-After': '1800' });
    const request = JSON.parse(body || '{}');
    const probes = (request.locations || []).flatMap(location => (PROBES[CARRIER_BY_ASN[location.asn]] || []).slice(0, location.limit || 1));
    const id = `mock${measurements.size + 1}`;
    measurements.set(id, { type: request.type, probes, polls: 0 });
    return json(202, { id, probesCount: probes.length }, { Location: `https://api.globalping.io/v1/measurements/${id}` });
  }
  const id = url.pathname.split('/').pop();
  const item = measurements.get(id);
  if (!item) return json(404, { error: { type: 'not_found', message: 'Couldn\'t find the requested measurement.' } });
  item.polls += 1;
  const finished = item.polls >= 2;
  return json(200, {
    id, type: item.type, status: finished ? 'finished' : 'in-progress', createdAt: new Date(now).toISOString(), updatedAt: new Date().toISOString(),
    probesCount: item.probes.length, results: item.probes.map((probe, index) => probeResult(item.type, probe, index % 2, finished || index === 0)),
  });
}

// ---------- Egress backend ----------

function backend(url, method, scenario) {
  const path = url.pathname;
  const params = url.searchParams;
  if (scenario === 'down') throw new TypeError('Failed to fetch');
  if (path === '/health') {
    const vps = scenario === 'old' ? [] : ['vps-results', 'vps-reviews', 'vps-feeds', 'vps-nodes'];
    return json(200, { status: 'ok', apiVersion: scenario === 'old' ? 5 : 6, routes: ['ip-lookup', 'seen', 'turnstile-verify', ...vps] });
  }
  if (scenario === 'old') return json(404, { status: 'error', errorCode: 'not-found', error: '没有这个接口' });
  const limited = json(429, { status: 'error', errorCode: 'rate-limited', error: '提交太频繁', retryAfterSeconds: 540 }, { 'Retry-After': '540' });
  if (method === 'POST' && scenario === 'ratelimit') return limited;
  if (path === '/v1/vps/bench' && method === 'POST') return json(200, { status: 'ok', id: 'mxnewres23', url: 'https://harukili0321.github.io/egress-observatory/vps.html#r=mxnewres23', duplicate: false });
  if (path === '/v1/vps/route' && method === 'POST') return json(200, { status: 'ok', id: 'mxnewrte23', url: 'https://harukili0321.github.io/egress-observatory/vps.html#r=mxnewrte23', duplicate: false });
  if (path === '/v1/vps/review' && method === 'POST') return json(200, { status: 'ok', id: 'mxreview2g', state: 'pending' });
  if (path === '/v1/vps/results') {
    const kind = params.get('kind'); const merchant = params.get('merchant');
    const all = [...yabsSummaries.map(item => ({ kind: 'yabs', ...item })), ...routeSummaries].sort((a, b) => b.created - a.created)
      .filter(item => (!kind || item.kind === kind) && (!merchant || item.merchant === merchant));
    const limit = Math.min(50, Number(params.get('limit')) || 20);
    const counts = {};
    for (const item of [...yabsSummaries.map(entry => ({ kind: 'yabs', ...entry })), ...routeSummaries]) {
      counts[item.merchant] ||= { yabs: 0, route: 0 };
      counts[item.merchant][item.kind] += 1;
    }
    return json(200, { status: 'ok', results: all.slice(0, limit), next: null, ...(merchant ? {} : { counts }) });
  }
  if (path === '/v1/vps/result') {
    const id = params.get('id');
    const summary = yabsSummaries.find(item => item.id === id) || routeSummaries.find(item => item.id === id);
    if (!summary) return json(404, { status: 'error', errorCode: 'not-found', error: '没有这条记录' });
    const isRoute = summary.kind === 'route';
    return json(200, { status: 'ok', result: { id, kind: isRoute ? 'route' : 'yabs', created: summary.created, merchant: summary.merchant, location: summary.location, plan: summary.plan, data: isRoute ? routeDetail : yabsDetail } });
  }
  if (path === '/v1/vps/reviews') {
    const merchant = params.get('merchant');
    if (merchant) {
      const list = reviews.filter(item => item.merchant === merchant);
      const avg = key => { const values = list.map(item => item.scores[key]).filter(Number.isFinite); return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null; };
      return json(200, { status: 'ok', merchant, count: list.length, rating: list.length ? list.reduce((a, b) => a + b.rating, 0) / list.length : null, scores: Object.fromEntries(['network', 'stability', 'performance', 'support', 'value'].map(key => [key, avg(key)])), reviews: list });
    }
    const summary = {};
    for (const item of reviews) { summary[item.merchant] ||= { count: 0, total: 0 }; summary[item.merchant].count += 1; summary[item.merchant].total += item.rating; }
    return json(200, { status: 'ok', summary: Object.fromEntries(Object.entries(summary).map(([id, item]) => [id, { count: item.count, rating: item.total / item.count }])), reviews });
  }
  if (path === '/v1/vps/nodes' && scenario === 'ratelimit') return limited;
  if (path === '/v1/vps/nodes') return json(200, { status: 'ok', nodes: nodeRecords(16, 0), lastPatrol: hoursAgo(0.3), intervalSeconds: 10800 });
  if (path === '/v1/vps/feeds') return json(200, { status: 'ok', ...feeds });
  return json(404, { status: 'error', errorCode: 'not-found', error: '没有这个接口' });
}

function showBanner(current) {
  const bar = document.createElement('div');
  bar.className = 'mock-banner';
  bar.setAttribute('role', 'status');
  const links = Object.entries(SCENARIOS).map(([id, { label }]) => `<a href="?mock=1&amp;scenario=${id}" data-scenario${id === current ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  bar.innerHTML = `<strong>模拟模式</strong><span>后端、Globalping 与汇率都来自本地 fixture，不是真实数据；人机验证没有运行。</span><nav aria-label="模拟场景">${links}</nav>`;
  document.querySelector('.topbar').before(bar);
  // Keep the open tab or record when switching scenarios.
  bar.addEventListener('click', event => { const link = event.target.closest('a[data-scenario]'); if (link) link.hash = location.hash; });
  document.title = `【模拟】${document.title}`;
}

export function install() {
  const requested = new URLSearchParams(location.search).get('scenario');
  const scenario = SCENARIOS[requested] ? requested : 'normal';
  window.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    const method = String(init.method || 'GET').toUpperCase();
    await new Promise(resolve => setTimeout(resolve, 120));
    if (url.origin === location.origin && url.pathname.endsWith('/data/vps-nodes.json')) return json(200, nodeList);
    if (url.origin === location.origin && url.pathname.endsWith('/data/vps-snapshot.json')) return json(200, { nodes: nodeRecords(23, 12) });
    if (url.origin === location.origin) return realFetch(input, init);
    if (url.hostname === 'api.globalping.io') return globalping(url, method, init.body, scenario);
    if (url.hostname === 'api.frankfurter.dev') {
      const rates = { AUD: 1.5358, BRL: 5.653, CAD: 1.4355, CNY: 6.6864, CZK: 22.884, EUR: 0.93499, GBP: 0.78209, HKD: 7.8442, IDR: 18426, INR: 92.8, JPY: 161.97, KRW: 1336.47, NZD: 1.8561, PLN: 4.1408, RUB: 82.11, SGD: 1.2995, THB: 33.994, TRY: 51.583, TWD: 33.052, VND: 26016 };
      return json(200, Object.entries(rates).map(([quote, rate]) => ({ date: '2026-12-27', base: 'USD', quote, rate })));
    }
    if (url.pathname === '/health' || url.pathname.startsWith('/v1/vps/')) return backend(url, method, scenario);
    console.warn('[mock] 没有对应的 fixture：', url.href);
    return json(404, { status: 'error', error: 'no fixture' });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => showBanner(scenario), { once: true });
  else showBanner(scenario);
  return {
    scenario,
    flag: code => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 15"><rect width="20" height="15" fill="#3a3f4b"/><text x="10" y="11" font-size="8" font-family="sans-serif" text-anchor="middle" fill="#fff">${code}</text></svg>`)}`,
  };
}

/**
 * Live connection probes. They measure the visitor's own browser and network path, so they only
 * apply when the queried IP is the visitor's current egress.
 */
import { getJSON, parseIP, isPublicIP, sameIP, cidrContains, randomId, countryCode, asnNumber, sleep, zoneOffset } from './util.js';

const traceParse = body => Object.fromEntries(String(body || '').split('\n').map(line => line.split('=')).filter(pair => pair.length === 2).map(([key, value]) => [key.trim(), value.trim()]));
const traceIP = body => traceParse(body).ip;
const traceLoc = body => countryCode(traceParse(body).loc);

/** dns.google answers o-o.myaddr.l.google.com with the client subnet it forwards: the /24 (or /56) Google saw. */
function googleSubnet(data) {
  const line = (data?.Answer || []).map(answer => String(answer?.data || '')).find(text => /edns0-client-subnet/i.test(text));
  const match = line?.match(/edns0-client-subnet\s+([0-9a-f.:]+)\/(\d{1,3})/i);
  const network = match && parseIP(match[1]);
  return network ? `${network.ip}/${match[2]}` : null;
}

// fast.com's own page script carries this token; the API answers with the client address Netflix sees.
const FAST_TOKEN = 'YXNkZmFzZGxmbnNkYWZoYXNkZmhrYWxm';

// ---------- egress: what different websites see ----------

/**
 * Rule-based proxy clients often send AI services and streaming sites through their own nodes. Each service is read
 * on its own domains: Cloudflare's /cdn-cgi/trace on OpenAI and Anthropic domains, Google's own DNS for Google
 * (Gemini's pages cannot be read cross-origin) and fast.com, which Netflix runs, for Netflix.
 */
export const EGRESS_SERVICES = Object.freeze({
  openai: { name: 'OpenAI', group: 'ai' },
  anthropic: { name: 'Anthropic', group: 'ai' },
  google: { name: 'Google', group: 'ai', note: 'Gemini 的页面不允许网页跨域读取，这里取 Google 自家 DNS 收到的客户端网段；分流规则通常把 Google 域名放在一起' },
  netflix: { name: 'Netflix', group: 'stream' },
});

export const EGRESS_ENDPOINTS = [
  { id: 'ipify4', name: 'ipify · IPv4', url: 'https://api4.ipify.org?format=json', pick: data => data?.ip },
  { id: 'ipify6', name: 'ipify · IPv6', url: 'https://api6.ipify.org?format=json', pick: data => data?.ip, v6: true },
  { id: 'cloudflare', name: 'Cloudflare', url: 'https://www.cloudflare.com/cdn-cgi/trace', as: 'text', pick: traceIP, trace: true },
  { id: 'one', name: '1.1.1.1', url: 'https://1.1.1.1/cdn-cgi/trace', as: 'text', pick: traceIP, trace: true },
  { id: 'ipsb', name: 'IP.SB', url: 'https://api.ip.sb/ip', as: 'text', pick: body => String(body || '').trim() },
  { id: 'ipinfo', name: 'IPinfo', url: 'https://ipinfo.io/json', pick: data => data?.ip },
  { id: 'ipip', name: 'IPIP.net（国内站点）', url: 'https://myip.ipip.net/json', pick: data => data?.data?.ip, place: data => ipipCountry(data?.data?.location), domestic: true },
  { id: 'chatgpt', service: 'openai', name: 'ChatGPT', host: 'chatgpt.com', url: 'https://chatgpt.com/cdn-cgi/trace', as: 'text', pick: traceIP, place: traceLoc },
  { id: 'openai-api', service: 'openai', name: 'OpenAI API', host: 'api.openai.com', url: 'https://api.openai.com/cdn-cgi/trace', as: 'text', pick: traceIP, place: traceLoc },
  { id: 'claude', service: 'anthropic', name: 'Claude', host: 'claude.ai', url: 'https://claude.ai/cdn-cgi/trace', as: 'text', pick: traceIP, place: traceLoc },
  { id: 'anthropic-api', service: 'anthropic', name: 'Claude API', host: 'api.anthropic.com', url: 'https://api.anthropic.com/cdn-cgi/trace', as: 'text', pick: traceIP, place: traceLoc },
  { id: 'google', service: 'google', name: 'Google · Gemini', host: 'dns.google', url: 'https://dns.google/resolve?name=o-o.myaddr.l.google.com&type=TXT', prefix: googleSubnet },
  { id: 'netflix', service: 'netflix', name: 'Netflix', host: 'api.fast.com', url: `https://api.fast.com/netflix/speedtest/v2?https=true&token=${FAST_TOKEN}&urlCount=1`, pick: data => data?.client?.ip, place: data => countryCode(data?.client?.location?.country) },
];

/**
 * Opening the page only needs this browser's own address to fill in: two echo services, with Cloudflare's trace for
 * when ipify cannot be reached. The other sites (domestic, AI services, streaming) are read once a check starts.
 */
export const OWN_IP_ENDPOINTS = EGRESS_ENDPOINTS.filter(endpoint => ['ipify4', 'ipify6', 'cloudflare'].includes(endpoint.id));

/** IPIP.net names the place in Chinese: ["中国", "广东", …], with Hong Kong, Macao and Taiwan as provinces of 中国. */
function ipipCountry(location) {
  if (!Array.isArray(location) || location[0] !== '中国') return null;
  return { 香港: 'HK', 澳门: 'MO', 台湾: 'TW' }[location[1]] || 'CN';
}

export async function detectEgress(signal, onUpdate, accept = isPublicIP, endpoints = EGRESS_ENDPOINTS) {
  const results = endpoints.map(endpoint => ({
    id: endpoint.id, name: endpoint.name, domestic: Boolean(endpoint.domestic), service: endpoint.service || null, host: endpoint.host || null, status: 'pending', ip: null,
  }));
  await Promise.all(endpoints.map(async (endpoint, index) => {
    const result = await getJSON(endpoint.url, { signal, timeout: 8000, as: endpoint.as || 'json' });
    // Google only forwards a subnet; it stands for the exit without naming the address. A reply without the field,
    // or one that cannot be read, fails only this site: the other sites and the probes waiting on them carry on.
    let prefix = null; let parsed = null; let country = null;
    if (result.ok) {
      try {
        if (endpoint.prefix) {
          prefix = endpoint.prefix(result.data);
          parsed = prefix ? parseIP(prefix.split('/')[0]) : null;
        } else parsed = parseIP(endpoint.pick(result.data));
        country = endpoint.place ? endpoint.place(result.data) || null : null;
      } catch { prefix = null; parsed = null; country = null; }
    }
    const ok = Boolean(parsed && accept(parsed.ip));
    results[index] = {
      ...results[index], status: ok ? 'ok' : 'error', ip: ok && !prefix ? parsed.ip : null, prefix: ok && prefix ? prefix : null, v: parsed?.v || null, ms: result.ms,
      country: ok ? country : null, raw: endpoint.trace && result.ok ? traceParse(result.data) : null,
    };
    onUpdate?.(results);
  }));
  return summarizeEgress(results);
}

const unique = list => [...new Set(list)];

/** Same exit: the same address, or an address inside the subnet Google reported. */
function sameExit(item, ip) {
  return item.prefix ? cidrContains(item.prefix, ip) : sameIP(item.ip, ip);
}

/**
 * Per service: which exits its own domains saw. `mixed` means one service sees more than one exit of the same family
 * (or two countries), so the same account hops between addresses; `routed` means it leaves through a different exit
 * from the one ordinary foreign sites see, which is how rule-based split routing looks and is not a risk by itself.
 */
function summarizeServices(results, web) {
  return Object.entries(EGRESS_SERVICES).map(([id, info]) => {
    const seen = results.filter(item => item.service === id);
    const ok = seen.filter(item => item.status === 'ok');
    const v4 = unique(ok.filter(item => item.v === 4).map(item => item.ip || item.prefix));
    const v6 = unique(ok.filter(item => item.v === 6).map(item => item.ip || item.prefix));
    const countries = unique(ok.map(item => item.country).filter(Boolean));
    const mixed = v4.length > 1 || v6.length > 1 || countries.length > 1;
    // Compare within one address family: a node's IPv6 is not "another exit" when ordinary sites only showed its IPv4.
    const comparable = ok.filter(item => web.some(ip => parseIP(ip)?.v === item.v));
    const routed = comparable.length ? !comparable.some(item => web.some(ip => sameExit(item, ip))) : null;
    const status = ok.length ? 'ok' : seen.some(item => item.status === 'pending') ? 'pending' : 'error';
    return { id, ...info, status, exits: unique([...v4, ...v6]), ips: unique(ok.map(item => item.ip).filter(Boolean)), countries, country: countries[0] || null, mixed, routed, hosts: ok.map(item => item.host) };
  });
}

export function summarizeEgress(results) {
  const ok = results.filter(item => item.status === 'ok');
  // Ordinary foreign sites: the generic echo services, without the per-service probes rule sets may route elsewhere.
  const general = ok.filter(item => !item.domestic && !item.service);
  const foreign4 = unique(general.filter(item => item.v === 4).map(item => item.ip));
  const v4 = results.find(item => item.id === 'ipify4' && item.ip)?.ip || general.find(item => item.v === 4)?.ip || null;
  const v6 = results.find(item => item.id === 'ipify6' && item.ip)?.ip || general.find(item => item.v === 6)?.ip || null;
  const domesticHit = ok.find(item => item.domestic) || null;
  const domestic = domesticHit?.ip || null;
  const domesticCountry = domesticHit?.country || null;
  const domesticDiffers = Boolean(domestic && v4 && !sameIP(domestic, v4) && !sameIP(domestic, v6));
  const split = foreign4.length > 1;
  const web = unique(general.map(item => item.ip));
  const services = summarizeServices(results, web);
  const mixed = services.filter(service => service.mixed);
  const routed = services.filter(service => service.routed);
  const trace = results.find(item => item.id === 'cloudflare' && item.raw)?.raw || results.find(item => item.id === 'one' && item.raw)?.raw || null;
  const serviceText = service => `${service.name}（${service.exits.join('、')}${service.countries.length ? `，${service.countries.join('/')}` : ''}）`;
  const summary = split ? `不同海外网站看到 ${foreign4.length} 个 IPv4：${foreign4.join('、')}`
    : mixed.length ? `同一服务的不同域名看到不同出口：${mixed.map(serviceText).join('；')}`
      : routed.length ? `按站点分流：${routed.map(serviceText).join('；')} 与普通网站（${web.join('、')}）的出口不同`
        : domesticDiffers ? `国内站点看到 ${domestic}，海外站点看到 ${v4}（分流规则生效）` : `${ok.length} 个网站看到同一出口`;
  return {
    results, v4, v6, domestic, domesticCountry, domesticDiffers, split, web, services, serviceSplit: mixed.length > 0, routed: routed.length > 0, summary, trace,
    // The browser's own exits, which decide "your exit" and what the live probes compare against. A service's node only
    // carries that service's traffic: the probes run through the ordinary exit, so checking the node is checking
    // another IP. Its addresses stay in services[].ips.
    ips: unique(ok.filter(item => !item.service).map(item => item.ip).filter(Boolean)),
  };
}

// ---------- WebRTC ----------

export async function probeWebRTC(egressIPs, signal) {
  if (typeof RTCPeerConnection !== 'function') return { status: 'ok', supported: false, srflx: [], leak: false, summary: '浏览器不支持或已禁用 WebRTC' };
  const candidates = [];
  let pc;
  try {
    pc = new RTCPeerConnection({ iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }, { urls: 'stun:stun.cloudflare.com:3478' }] });
    pc.createDataChannel('egress');
    const gathered = new Promise(resolve => {
      pc.onicecandidate = event => { if (event.candidate?.candidate) candidates.push(event.candidate.candidate); else resolve(); };
      pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') resolve(); };
    });
    await pc.setLocalDescription(await pc.createOffer());
    await Promise.race([gathered, sleep(6000), new Promise(resolve => signal?.addEventListener('abort', resolve, { once: true }))]);
  } catch {
    return { status: 'ok', supported: false, srflx: [], leak: false, summary: 'WebRTC 被浏览器或扩展拦截' };
  } finally { try { pc?.close(); } catch { /* closed */ } }
  const srflx = new Set(); const local = new Set(); let mdns = false;
  for (const line of candidates) {
    const parts = line.split(' ');
    const address = parts[4]; const type = parts[parts.indexOf('typ') + 1];
    if (!address) continue;
    if (address.endsWith('.local')) { mdns = true; continue; }
    const parsed = parseIP(address);
    if (!parsed) continue;
    if (type === 'srflx' || type === 'prflx' || (type === 'host' && isPublicIP(parsed.ip))) srflx.add(parsed.ip);
    else if (type === 'host') local.add(parsed.ip);
  }
  const srflxList = [...srflx];
  const leakIPs = srflxList.filter(address => !egressIPs.some(egress => sameIP(egress, address)));
  return {
    status: 'ok', supported: true, srflx: srflxList, leakIPs, leak: leakIPs.length > 0, mdns,
    localIPs: [...local], localExposed: local.size > 0,
    summary: leakIPs.length ? `UDP 出口 ${leakIPs.join('、')} 不同于网页出口` : srflxList.length ? `UDP 出口与网页出口一致（${srflxList.length} 个候选）` : '没有获得公网候选：UDP 不通或 WebRTC 走代理且被阻断',
  };
}

// ---------- DNS resolvers ----------

const PUBLIC_RESOLVER_ASNS = new Set([13335, 15169, 19281, 36692, 42, 34939, 212772, 37963, 45090, 21859, 4808, 20473, 16509, 30607, 203380, 209242]);

export async function probeDNS(signal) {
  const id = randomId(16, '0123456789abcdef');
  const fire = n => getJSON(`https://${n}.${id}.bash.ws/`, { signal, timeout: 4000, as: 'text', init: { mode: 'no-cors' } });
  const edns = getJSON(`https://${randomId(32)}.edns.ip-api.com/json`, { signal, timeout: 8000 });
  await Promise.all([1, 2, 3, 4, 5, 6].map(fire));
  await sleep(1200);
  const [bash, ednsResult] = await Promise.all([getJSON(`https://bash.ws/dnsleak/test/${id}?json`, { signal, timeout: 10000 }), edns]);
  const resolvers = [];
  if (bash.ok && Array.isArray(bash.data)) {
    for (const entry of bash.data) {
      if (entry.type !== 'dns' || !parseIP(entry.ip)) continue;
      resolvers.push({ ip: entry.ip, country: countryCode(entry.country), asn: asnNumber(entry.asn), org: entry.org || String(entry.asn || '').replace(/^AS\d+\s*/, '') || null, probes: ['bashws'] });
    }
  }
  // Each resolver keeps the probe (domain batch) that saw it: one probe's lookups never vouch for another's.
  let ecs = null; let ednsResolver = null;
  if (ednsResult.ok && ednsResult.data?.dns) {
    const geo = String(ednsResult.data.dns.geo || '');
    ednsResolver = { ip: ednsResult.data.dns.ip, country: countryCode(geo.split(' - ')[0]), org: geo.split(' - ')[1] || null };
    const seen = resolvers.find(item => sameIP(item.ip, ednsResolver.ip));
    if (seen) seen.probes.push('edns');
    else resolvers.push({ ...ednsResolver, asn: null, probes: ['edns'] });
    if (ednsResult.data.edns?.ip) {
      const ecsGeo = String(ednsResult.data.edns.geo || '');
      ecs = { subnet: ednsResult.data.edns.ip, country: countryCode(ecsGeo.split(' - ')[0]), org: ecsGeo.split(' - ')[1] || null };
    }
  }
  if (!resolvers.length) return { status: 'error', error: 'DNS 探测没有回传结果' };
  return { status: 'ok', resolvers, ecs };
}

/**
 * Classify resolvers against the egress location.
 * With split routing (a domestic site sees a different address than foreign ones), rule-based clients resolve domains
 * that no rule names through the domestic DNS first, to match GEOIP rules, and the proxy resolves them again remotely.
 * HTTP split routing alone does not show that: a SOCKS setup that resolves locally also lets domestic sites go direct.
 * So a mainland resolver counts as 'split' only when the same probe's domains also reached a resolver on the proxy side
 * (the egress's network or country); otherwise it stays a leak. The bash.ws and EDNS probes use separate domains, so
 * each is judged on its own lookups. A mainland resolver is never a harmless public one.
 */
export function classifyDNS(raw, { country, asn }, egress = null) {
  if (!raw || raw.status !== 'ok') return raw;
  const splitRouting = Boolean(egress?.domesticDiffers);
  const home = egress?.domesticCountry || 'CN';
  const isHome = place => Boolean(place) && (place === home || place === 'CN');
  const base = raw.resolvers.map(resolver => {
    let kind;
    if (asn && resolver.asn === asn) kind = 'own';
    else if (country && resolver.country === country) kind = 'same';
    else if (resolver.country === 'CN' && country !== 'CN') kind = 'leak-cn';
    else if (PUBLIC_RESOLVER_ASNS.has(resolver.asn) || /cloudflare|google|quad9|opendns|nextdns|adguard/i.test(resolver.org || '')) kind = 'public';
    else kind = 'leak';
    return { ...resolver, kind };
  });
  const probesOf = item => item.probes || [];
  const remoteIn = probe => base.some(item => (item.kind === 'own' || item.kind === 'same') && probesOf(item).includes(probe));
  const kinds = base.map(item => (splitRouting && (item.kind === 'leak-cn' || item.kind === 'leak') && isHome(item.country) && probesOf(item).some(remoteIn)
    ? { ...item, kind: 'split' } : item));
  const splitDNS = kinds.some(item => item.kind === 'split');
  const order = ['own', 'same', 'public', 'split', 'leak', 'leak-cn'];
  const verdict = country ? kinds.reduce((worst, item) => order.indexOf(item.kind) > order.indexOf(worst) ? item.kind : worst, 'own') : null;
  const countries = [...new Set(kinds.map(item => item.country).filter(Boolean))];
  const splitCountries = [...new Set(kinds.filter(item => item.kind === 'split').map(item => item.country))];
  const noRemote = splitRouting && kinds.some(item => (item.kind === 'leak-cn' || item.kind === 'leak') && isHome(item.country))
    ? '；虽然国内外分流生效，但代理端没有解析同一批测试域名，经代理的网站也可能在本地解析' : '';
  const summary = {
    own: '解析器属于出口同一网络', same: `解析器与出口同在 ${country}`, public: `公共 DNS 在 ${countries.join('/')} 解析，出口在 ${country}`,
    split: `分流规则生效：测试域名先经 ${splitCountries.join('/')} 的本地 DNS 解析（用于匹配分流规则），代理端也解析了同一批域名，说明经代理的连接在远端解析。没被代理规则列出的域名都会先经过本地 DNS`,
    leak: `解析器位于 ${countries.join('/')}，与出口 ${country} 不符${noRemote}`, 'leak-cn': `解析请求从中国大陆发出，暴露真实位置${noRemote}`,
  }[verdict] || '';
  const ecsLeak = Boolean(raw.ecs?.country && country && raw.ecs.country !== country);
  // The EDNS probe reports a single resolver, so it can never show its own lookup on both sides: the forwarded subnet
  // always counts as exposed, with the split-routing path named when it applies.
  const ecsHome = ecsLeak && splitRouting && isHome(raw.ecs.country);
  return {
    ...raw, resolvers: kinds, verdict, summary, splitRouting, splitDNS, ecsLeak,
    ecsSummary: ecsLeak ? `EDNS 客户端子网 ${raw.ecs.subnet} 位于 ${raw.ecs.country}${ecsHome ? '；分流时由本地 DNS 转发，没被代理规则列出的域名，其权威服务器都能看到这个子网' : ''}` : null,
  };
}

// ---------- TCP/IP fingerprint ----------

export async function probeTCP(egressIPs, signal) {
  const result = await getJSON('https://tcpip.incolumitas.com/classify?by_ip=1', { signal, timeout: 10000 });
  if (!result.ok || !result.data?.avg_score_os_class) return { status: 'error', error: result.error || '指纹服务无结果' };
  const data = result.data;
  const ranked = Object.entries(data.avg_score_os_class).sort((a, b) => b[1] - a[1]);
  const [tcpOS, best] = ranked[0] || [];
  const uaOS = data.relay?.ua_os || null;
  const onPath = egressIPs.some(ip => sameIP(ip, data.lookup_ip));
  if (!onPath) {
    return { status: 'ok', tcpOS, best, uaOS, relay: false, osMismatch: false, onPath, lookupIP: data.lookup_ip, summary: `指纹服务看到的是 ${data.lookup_ip}，不是本次检测的出口，结果不计分` };
  }
  const relay = Boolean(data.relay?.flagged);
  const osMismatch = data.os_mismatch === true;
  return {
    status: 'ok', tcpOS, best, perfect: data.perfect_score, uaOS, relay, osMismatch, onPath, lookupIP: data.lookup_ip,
    probability: typeof data.relay?.probability === 'number' ? data.relay.probability : null,
    summary: relay ? `SYN 指纹最像 ${tcpOS}，浏览器是 ${uaOS || '其他系统'}：连接由中间服务器重新发起` : osMismatch ? `SYN 指纹 ${tcpOS} 与浏览器 ${uaOS || '系统'} 不一致` : `SYN 指纹 ${tcpOS || '未知'} 与浏览器一致`,
  };
}

// ---------- local environment ----------

export function probeEnvironment() {
  let zone = null;
  try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { /* unavailable */ }
  const offset = zone ? zoneOffset(zone) : -new Date().getTimezoneOffset();
  const languages = (navigator.languages?.length ? navigator.languages : [navigator.language]).filter(Boolean).slice(0, 5);
  return { tz: { zone, offset }, lang: { languages } };
}

export async function probeIPv6(v6, target, signal) {
  if (!v6) return { status: 'ok', address: null };
  if (sameIP(v6, target)) return { status: 'ok', address: v6, isTarget: true };
  const result = await getJSON(`https://api.ip.sb/geoip/${encodeURIComponent(v6)}`, { signal, timeout: 8000 });
  if (!result.ok) return { status: 'ok', address: v6, country: null, asn: null, org: null };
  return { status: 'ok', address: v6, country: countryCode(result.data?.country_code), asn: asnNumber(result.data?.asn), org: result.data?.isp || result.data?.organization || null };
}

/** Compare the IPv6 egress with the IPv4 location consensus. */
export function classifyIPv6(raw, summary) {
  if (!raw || raw.status !== 'ok') return raw;
  if (!raw.address) return { ...raw, mismatch: false, summary: '没有 IPv6 出口，网站只能看到 IPv4' };
  if (raw.isTarget) return { ...raw, mismatch: false, summary: '正在检测的就是 IPv6 出口' };
  const mismatch = Boolean(raw.country && summary.country && raw.country !== summary.country);
  return {
    ...raw, mismatch,
    summary: mismatch ? `IPv6 出口在 ${raw.country}（${raw.org || `AS${raw.asn}`}），与 IPv4 出口 ${summary.country} 不同；支持 IPv6 的网站会看到它`
      : `IPv6 出口同在 ${raw.country || '—'}${raw.asn && raw.asn === summary.asn ? '，同一 ASN' : ''}`,
  };
}

export function traceProbe(trace) {
  if (!trace) return null;
  return { status: 'ok', warp: trace.warp || 'off', gateway: trace.gateway || 'off', colo: trace.colo || null, loc: trace.loc || null, http: trace.http || null, tls: trace.tls || null };
}

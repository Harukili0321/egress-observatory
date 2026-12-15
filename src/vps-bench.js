/**
 * VPS page: YABS JSON normalisation (the same whitelist the backend stores), summaries, comparisons and formatting.
 * Pure functions. Field rules: docs/vps-research.md §二 and the YABS JSON written by yabs.sh -j / -s.
 */

const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
const IPV4_ANY = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const IPV6_ANY = /\b[0-9a-f]{1,4}(?::[0-9a-f]{0,4}){2,7}\b/gi;

/** Trimmed string without control characters or address-like tokens, cut to max; otherwise null. */
function str(value, max) {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(CONTROL, ' ').replace(IPV4_ANY, '•').replace(IPV6_ANY, token => (token.match(/:/g) || []).length >= 2 ? '•' : token).trim();
  return cleaned ? cleaned.slice(0, max) : null;
}
function nonneg(value) {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
}
const flag = value => (typeof value === 'boolean' ? value : null);
const obj = value => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});

/** "938 Mbits/sec" → 938, "1.2 Gbits/sec" → 1200, "busy" or junk → null. */
export function parseMbps(value) {
  if (typeof value === 'number') return nonneg(value);
  const match = String(value ?? '').match(/^\s*([\d.]+)\s*([KMG])bits\/sec\s*$/i);
  if (!match) return null;
  const n = Number(match[1]) * { K: 0.001, M: 1, G: 1000 }[match[2].toUpperCase()];
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : null;
}
function parseMs(value) {
  if (typeof value === 'number') return nonneg(value);
  const match = String(value ?? '').match(/^\s*([\d.]+)\s*ms\s*$/i);
  return match ? nonneg(Number(match[1])) : null;
}
const speed = (kbps, iops) => ({ kbps: nonneg(kbps), iops: nonneg(iops) });

/** Whitelist a YABS JSON object. Returns { data } or { error }. */
/**
 * The YABS JSON inside pasted text: the whole text when it parses, otherwise the object that
 * `yabs.sh -j` prints on one line after its report. Returns the JSON text or null.
 */
export function extractYabsJson(text) {
  const s = String(text ?? '').trim();
  const isObject = t => { try { const v = JSON.parse(t); return Boolean(v) && typeof v === 'object' && !Array.isArray(v); } catch { return false; } };
  if (isObject(s)) return s;
  const end = s.lastIndexOf('}');
  if (end < 0) return null;
  for (const marker of ['{"version"', '\n{']) {
    const at = s.lastIndexOf(marker, end);
    if (at < 0) continue;
    const candidate = s.slice(marker === '{"version"' ? at : at + 1, end + 1);
    if (isObject(candidate)) return candidate;
  }
  return null;
}

export function normalizeYabs(input) {
  let raw = input;
  if (typeof raw === 'string') {
    if (raw.length > 65536) return { error: 'JSON 超过 64 KB' };
    try { raw = JSON.parse(raw); } catch { return { error: '不是合法的 JSON；请粘贴 yabs.sh -j 打印的整段 JSON' }; }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: '不是 YABS 的 JSON 对象' };
  const os = obj(raw.os); const net = obj(raw.net); const cpu = obj(raw.cpu); const mem = obj(raw.mem); const ip = obj(raw.ip_info);
  if (!raw.version && !raw.cpu && !raw.fio && !raw.geekbench) return { error: '没有 YABS 的字段（version、cpu、fio、geekbench）' };
  const cores = nonneg(cpu.cores);
  const data = {
    version: str(raw.version, 32),
    time: str(raw.time, 20),
    os: { arch: str(os.arch, 16), distro: str(os.distro, 80), kernel: str(os.kernel, 80), vm: str(os.vm, 24) },
    net: { ipv4: flag(net.ipv4), ipv6: flag(net.ipv6) },
    cpu: { model: str(cpu.model, 120), cores: cores !== null && Number.isInteger(cores) && cores >= 1 && cores <= 1024 ? cores : null, freq: str(cpu.freq, 40), aes: flag(cpu.aes), virt: flag(cpu.virt) },
    mem: { ramKiB: nonneg(mem.ram), swapKiB: nonneg(mem.swap), diskKB: nonneg(mem.disk) },
    network: { protocol: str(ip.protocol, 8), isp: str(ip.isp, 120), asn: str(ip.asn, 160), org: str(ip.org, 120), city: str(ip.city, 80), region: str(ip.region, 80), country: str(ip.country, 80) },
    fio: (Array.isArray(raw.fio) ? raw.fio : []).slice(0, 8).map(item => obj(item)).map(item => ({
      bs: str(item.bs, 8),
      read: speed(item.speed_r, item.iops_r), write: speed(item.speed_w, item.iops_w), total: speed(item.speed_rw, item.iops_rw),
    })),
    iperf: (Array.isArray(raw.iperf) ? raw.iperf : []).slice(0, 30).map(item => obj(item)).map(item => ({
      mode: /^IPv[46]$/.test(item.mode) ? item.mode : null, provider: str(item.provider, 60), loc: str(item.loc, 80),
      sendMbps: parseMbps(item.send), recvMbps: parseMbps(item.recv), latencyMs: parseMs(item.latency),
    })),
    geekbench: (Array.isArray(raw.geekbench) ? raw.geekbench : []).slice(0, 4).map(item => obj(item)).map(item => {
      const version = nonneg(item.version);
      const url = typeof item.url === 'string' && /^https:\/\/browser\.geekbench\.com\/[A-Za-z0-9/_-]{1,80}$/.test(item.url) ? item.url : null;
      return { version: version !== null && version >= 4 && version <= 7 ? version : null, single: nonneg(item.single), multi: nonneg(item.multi), url };
    }),
    runtimeSec: nonneg(obj(raw.runtime).elapsed),
  };
  return { data };
}

const median = values => {
  const sorted = values.filter(value => Number.isFinite(value)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
export { median };

/** Same shape as the backend list summary. */
export function summarizeYabs(data) {
  const gb = [...(data.geekbench || [])].filter(item => item.version).sort((a, b) => b.version - a.version)[0] || null;
  const fio = bs => (data.fio || []).find(item => String(item.bs).toLowerCase() === bs) || null;
  const f4 = fio('4k'); const f1m = fio('1m');
  const sends = (data.iperf || []).map(item => item.sendMbps).filter(value => value !== null);
  const recvs = (data.iperf || []).map(item => item.recvMbps).filter(value => value !== null);
  return {
    cpu: { model: data.cpu?.model ?? null, cores: data.cpu?.cores ?? null },
    ramMiB: data.mem?.ramKiB != null ? Math.round(data.mem.ramKiB / 1024) : null,
    diskGB: data.mem?.diskKB != null ? Math.round(data.mem.diskKB / 1048576 * 10) / 10 : null,
    vm: data.os?.vm ?? null,
    geekbench: gb ? { version: gb.version, single: gb.single, multi: gb.multi } : null,
    fio4k: f4 && (f4.total.iops !== null || f4.total.kbps !== null) ? { iops: f4.total.iops, kbps: f4.total.kbps } : null,
    fio1m: f1m && f1m.total.kbps !== null ? { kbps: f1m.total.kbps } : null,
    iperf: sends.length || recvs.length ? { send: median(sends), recv: median(recvs) } : null,
    network: { asn: data.network?.asn ?? null, isp: data.network?.isp ?? null, country: data.network?.country ?? null },
  };
}

/** Compare one value with recent results. Needs at least `min` samples; otherwise unknown. */
export function compareToRecent(value, samples, min = 5) {
  const usable = samples.filter(sample => Number.isFinite(sample));
  if (!Number.isFinite(value) || usable.length < min) return { n: usable.length, median: null, ratio: null };
  const mid = median(usable);
  return { n: usable.length, median: mid, ratio: mid > 0 ? value / mid : null };
}

// ---------- Formatting ----------

const fixed = (value, digits) => Number(value).toLocaleString('zh-CN', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
/** KB/s (decimal, as YABS reports) → readable. */
export function formatKBps(kbps) {
  if (!Number.isFinite(kbps)) return '—';
  if (kbps >= 1e6) return `${fixed(kbps / 1e6, 2)} GB/s`;
  if (kbps >= 1e3) return `${fixed(kbps / 1e3, 1)} MB/s`;
  return `${fixed(kbps, 0)} KB/s`;
}
export function formatIops(iops) {
  if (!Number.isFinite(iops)) return '—';
  return iops >= 1000 ? `${fixed(iops / 1000, 1)}k` : fixed(iops, 0);
}
export function formatMbps(mbps) {
  if (!Number.isFinite(mbps)) return '—';
  return mbps >= 1000 ? `${fixed(mbps / 1000, 2)} Gbps` : `${fixed(mbps, mbps < 10 ? 2 : 0)} Mbps`;
}
export function formatMiB(mib) {
  if (!Number.isFinite(mib)) return '—';
  return mib >= 1024 ? `${fixed(mib / 1024, 1)} GiB` : `${fixed(mib, 0)} MiB`;
}
/** "20261215-101112" → "2026-12-15 10:11:12（VPS 本地时间）" */
export function formatYabsTime(value) {
  const match = String(value ?? '').match(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/);
  return match ? `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]}:${match[6]}` : null;
}

// ---------- Command ----------

// Same character set as the backend: ASCII letters and digits, CJK ideographs, space and , . -
const LABEL_OK = /^[A-Za-z0-9 ,.\-\u3400-\u4dbf\u4e00-\u9fff]*$/;
export const validLabel = (value, max) => typeof value === 'string' && value.length <= max && LABEL_OK.test(value);

/**
 * yabs.sh one-liner that sends the JSON to the backend. Options: skip disk / iperf / geekbench, reduced iperf.
 * Labels are optional; merchant is a catalog id.
 */
export function yabsCommand(apiBase, { merchant = '', location = '', plan = '', skipDisk = false, skipIperf = false, skipGeekbench = false, reduced = true } = {}) {
  const params = new URLSearchParams();
  if (/^[a-z0-9][a-z0-9-]{0,39}$/.test(merchant)) params.set('merchant', merchant);
  if (location && validLabel(location, 40)) params.set('location', location.trim());
  if (plan && validLabel(plan, 60)) params.set('plan', plan.trim());
  const query = params.toString().replace(/\+/g, '%20');
  const url = `${apiBase.replace(/\/$/, '')}/v1/vps/bench${query ? `?${query}` : ''}`;
  const flags = [skipDisk && '-f', skipIperf && '-i', !skipIperf && reduced && '-r', skipGeekbench && '-g'].filter(Boolean);
  return `curl -sL https://yabs.sh | bash -s -- ${[...flags, '-s', `'${url}'`].join(' ')}`;
}

/**
 * VPS page network clients: the Egress backend (/v1/vps/*), Globalping measurements from probes in China, and
 * Frankfurter exchange rates. Every call has a timeout and honours an AbortSignal; rate limits are reported, never retried.
 */
import { API_BASE } from '../config.js';
import { sleep, parseIP, isPublicIP } from './util.js';

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** Backend base URL. On a local page, ?api=http://127.0.0.1:<port> points the page at a local Worker. */
export function apiBase(location = globalThis.location) {
  try {
    if (location && LOCAL_HOSTS.has(location.hostname)) {
      const override = new URLSearchParams(location.search).get('api');
      if (override && /^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}$/.test(override)) return override;
    }
  } catch { /* fall through */ }
  return String(API_BASE).replace(/\/$/, '');
}

function retryAfterSeconds(response, body) {
  const header = Number(response?.headers?.get('Retry-After'));
  if (Number.isFinite(header) && header > 0) return Math.ceil(header);
  const reset = Number(response?.headers?.get('X-RateLimit-Reset'));
  if (Number.isFinite(reset) && reset > 0) return Math.max(1, Math.ceil(reset > 1e9 ? reset - Date.now() / 1000 : reset));
  const fromBody = Number(body?.retryAfterSeconds);
  return Number.isFinite(fromBody) && fromBody > 0 ? Math.ceil(fromBody) : null;
}

/**
 * fetch with timeout and cancellation. Returns { ok, status, data, error, code, retryAfter, headers }.
 * GET retries once on a network error or 5xx; 4xx and 429 are returned as they are.
 */
export async function request(url, { method = 'GET', body, signal, timeout = 15000, headers = {}, cache = 'no-store', retries = method === 'GET' ? 1 : 0 } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    // A signal aborted while the caller waited (a poll interval, a retry pause) fires no abort event, so check it here.
    if (signal?.aborted) return { ok: false, status: 0, data: null, retryAfter: null, code: 'aborted', error: '已取消' };
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, timeout);
    let result;
    try {
      const response = await fetch(url, {
        method, credentials: 'omit', referrerPolicy: 'no-referrer', cache, signal: controller.signal,
        headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
        body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      });
      const data = await response.json().catch(() => null);
      const retryAfter = response.status === 429 ? retryAfterSeconds(response, data) : null;
      const message = typeof data?.error === 'string' ? data.error : data?.error?.message ?? data?.message;
      result = response.ok
        ? { ok: true, status: response.status, data, error: null, code: null, retryAfter: null, headers: response.headers }
        : {
          ok: false, status: response.status, data, retryAfter, headers: response.headers,
          code: data?.errorCode ?? data?.error?.type ?? (response.status === 429 ? 'rate-limited' : `http-${response.status}`),
          error: response.status === 429 ? '请求太频繁，已暂停' : typeof message === 'string' ? message : `HTTP ${response.status}`,
        };
    } catch {
      result = { ok: false, status: 0, data: null, retryAfter: null, code: signal?.aborted ? 'aborted' : 'network', error: signal?.aborted ? '已取消' : '网络错误、超时或跨域受限' };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
    const retryable = result.status === 0 ? result.code === 'network' : result.status >= 500;
    if (result.ok || !retryable || attempt >= retries || signal?.aborted) return result;
    await sleep(800 * (attempt + 1));
  }
}

// ---------- Egress backend ----------

const backend = (path, options) => request(`${apiBase()}${path}`, options);
const query = params => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  const text = search.toString();
  return text ? `?${text}` : '';
};

export const getHealth = signal => backend('/health', { signal, timeout: 8000 });
export const submitBench = (json, labels, signal) => backend(`/v1/vps/bench${query(labels)}`, { method: 'POST', body: json, signal, timeout: 20000 });
export const submitRoute = (payload, signal) => backend('/v1/vps/route', { method: 'POST', body: payload, signal, timeout: 20000 });
export const getResult = (id, signal) => backend(`/v1/vps/result${query({ id })}`, { signal });
export const listResults = ({ merchant, kind, limit, before } = {}, signal) => backend(`/v1/vps/results${query({ merchant, kind, limit, before })}`, { signal });
export const submitReview = (payload, signal) => backend('/v1/vps/review', { method: 'POST', body: payload, signal, timeout: 20000 });
export const listReviews = (merchant, signal) => backend(`/v1/vps/reviews${query({ merchant })}`, { signal });
// The same for every visitor, and the backend says how long each copy is good for, so the browser may keep it.
export const getNodes = signal => backend('/v1/vps/nodes', { signal, cache: 'default' });
export const getFeeds = signal => backend('/v1/vps/feeds', { signal, timeout: 30000, cache: 'default' });

// ---------- Globalping ----------

const GLOBALPING = 'https://api.globalping.io/v1/measurements';
export const CHINA_PROBES = [
  { carrier: 'CT', asn: 4134 },
  { carrier: 'CU', asn: 4837 },
  { carrier: 'CM', asn: 9808 },
];

/** Public IP or DNS name accepted as a measurement target. Returns { target, isHost } or { error }. */
export function checkTarget(input) {
  const value = String(input ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!value) return { error: '请填写 VPS 的 IP 或域名' };
  const parsed = parseIP(value);
  if (parsed) return isPublicIP(parsed.ip) ? { target: parsed.ip, isHost: false, v: parsed.v } : { error: '这是内网、保留或文档地址，探针无法测量' };
  if (value.length <= 253 && /^(?=.{1,253}$)(?!-)([a-z0-9-]{1,63}(?<!-)\.)+[a-z]{2,63}$/.test(value)) return { target: value, isHost: true };
  return { error: '既不是 IP 也不是域名' };
}

/**
 * Run one Globalping measurement and poll it until it finishes. onUpdate receives partial results.
 * Returns { ok, id, data } or { ok:false, error, retryAfter }.
 */
// One wait for the whole page after a 429, whichever button ran into it.
let globalpingHold = 0;
export const globalpingWait = () => Math.max(0, Math.ceil((globalpingHold - Date.now()) / 1000));
const limited = (error, seconds, id) => {
  const retryAfter = Math.min(Number(seconds) > 0 ? Number(seconds) : 60, 3600);
  globalpingHold = Math.max(globalpingHold, Date.now() + retryAfter * 1000);
  return { ok: false, status: 429, error, retryAfter, id };
};

export async function runGlobalping(body, { signal, onUpdate, timeout = 90000 } = {}) {
  if (globalpingWait()) return { ok: false, status: 429, error: 'Globalping 的匿名额度用完了，已暂停', retryAfter: globalpingWait() };
  const created = await request(GLOBALPING, { method: 'POST', body, signal, timeout: 15000, retries: 0 });
  if (created.status === 429) return limited('Globalping 的匿名额度用完了，已暂停', created.retryAfter);
  if (!created.ok) {
    const detail = created.data?.error;
    const params = detail?.params ? Object.values(detail.params).join('；') : '';
    const error = created.status === 422 ? '所选运营商现在没有可用的国内探针'
        : created.status === 400 ? `Globalping 拒绝了参数${params ? `：${params}` : ''}`
          : created.error;
    return { ok: false, error, retryAfter: created.retryAfter, status: created.status };
  }
  const id = created.data?.id;
  if (!id) return { ok: false, error: 'Globalping 没有返回测量 ID' };
  const started = Date.now();
  for (;;) {
    if (signal?.aborted) return { ok: false, error: '已取消', id };
    await sleep(700);
    const polled = await request(`${GLOBALPING}/${encodeURIComponent(id)}`, { signal, timeout: 15000 });
    if (polled.ok) {
      onUpdate?.(polled.data);
      if (polled.data?.status !== 'in-progress') return { ok: true, id, data: polled.data };
    } else if (polled.status === 429) {
      return limited('Globalping 读取过于频繁，已暂停', polled.retryAfter, id);
    } else if (polled.code === 'aborted') {
      return { ok: false, error: '已取消', id };
    }
    if (Date.now() - started > timeout) return { ok: false, error: '测量超过 90 秒仍未结束，已停止等待', id };
  }
}

/** Probe locations: `limit` probes from each carrier backbone ASN in mainland China. */
export const chinaLocations = (carriers, limit) => CHINA_PROBES.filter(item => carriers.includes(item.carrier))
  .map(item => ({ country: 'CN', asn: item.asn, limit }));

// ---------- Exchange rates ----------

/** Covers every currency data/vps-plans.json is priced in. FALLBACK_FX in vps-catalog.js holds the same set. */
const FX_SYMBOLS = ['CNY', 'EUR', 'HKD', 'JPY', 'GBP', 'SGD', 'KRW', 'CAD', 'AUD', 'INR', 'IDR', 'PLN', 'TRY', 'TWD', 'NZD', 'BRL', 'VND', 'THB', 'RUB', 'CZK'];

/** Latest central bank reference rates with USD base, or null. Each rate comes with its own date; the page shows the CNY one. */
export async function getRates(signal) {
  const result = await request(`https://api.frankfurter.dev/v2/rates?base=USD&quotes=${FX_SYMBOLS.join(',')}`, { signal, timeout: 8000 });
  if (!result.ok || !Array.isArray(result.data)) return null;
  const rates = Object.fromEntries(result.data.map(item => [item.quote, item.rate]));
  if (!FX_SYMBOLS.every(symbol => Number(rates[symbol]) > 0)) return null;
  return { date: result.data.find(item => item.quote === 'CNY').date, source: 'Frankfurter（各国央行参考汇率）', base: 'USD', rates: { USD: 1, ...rates } };
}

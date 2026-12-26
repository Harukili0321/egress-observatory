/**
 * VPS page entry: plan catalog, YABS submission and results, return-route classification, Globalping probes from
 * China, visitor reviews and community feeds.
 * Hash routes: #plans (node board) #catalog #bench #route #reviews #n=<node> #m=<merchant> #r=<result>.
 */
import { mock } from './vps-mock.js';
import { captchaConfig } from './captcha.js';
import { CATALOG_DATE, FALLBACK_FX, MERCHANTS } from './vps-catalog.js';
import { parseTraceInput, classifyTrace, traceRows, fromGlobalping, routeTier, mergeResults, preferIPv4, CITIES, citySlug } from './vps-route.js';
import { normalizeYabs, extractYabsJson, compareToRecent, yabsCommand, validLabel } from './vps-bench.js';
import * as api from './vps-api.js';
import * as view from './vps-views.js';
import { initBoard, loadBoard, addRecords, refresh as refreshBoard, renderBoard, openNode, closeNode } from './vps-board.js';
import { esc, maskText } from './util.js';

const $ = id => document.getElementById(id);
const byId = new Map(MERCHANTS.map(m => [m.id, m]));
const merchantName = id => byId.get(id)?.name || id || '未标商家';
const TABS = ['plans', 'catalog', 'bench', 'route', 'reviews'];
const RESULT_ID = /^[abcdefghjkmnpqrstuvwxyz23456789]{10}$/;
const EU = new Set(['DE', 'NL', 'FR', 'GB', 'FI', 'AT', 'PL', 'DK', 'LU', 'BG', 'ES', 'IT', 'SE', 'CH', 'IE', 'CZ', 'EE', 'NO', 'BE', 'PT', 'RO', 'LT', 'LV']);
const MAIN_REGIONS = new Set(['HK', 'JP', 'SG', 'KR', 'TW', 'US']);
const REPORT_URL = [
  /^https:\/\/nodequality\.com\/r\/[A-Za-z0-9_-]{4,64}$/,
  /^https:\/\/browser\.geekbench\.com\/v[4-7]\/cpu\/[0-9]{1,12}$/,
  /^https:\/\/www\.nodeseek\.com\/post-[0-9]{1,9}-[0-9]{1,4}$/,
  /^https:\/\/lowendtalk\.com\/discussion\/[0-9]{1,9}(\/[A-Za-z0-9-]{1,120})?$/,
  /^https:\/\/meowvps\.com\/blog\/[A-Za-z0-9-]{1,80}\/$/,
  /^https:\/\/harukili0321\.github\.io\/egress-observatory\/vps\.html#r=[abcdefghjkmnpqrstuvwxyz23456789]{10}$/,
];

/** Community posts listed at a time; the backend returns up to a few hundred. */
const FEED_PAGE = 20;

const stored = key => { try { return localStorage.getItem(key); } catch { return null; } };
const store = (key, value) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } };

const state = {
  tab: null,
  // What the catalog tab lists: plans or merchants.
  catalog: 'plans',
  fx: FALLBACK_FX, fxLive: null,
  currency: stored('egress-vps-currency') === 'USD' ? 'USD' : 'CNY',
  backend: null,
  board: null,
  // Reading the patrol: the last failure, and after a 429 the time until which it must not be read.
  patrol: { busy: false, error: null, limited: false, until: 0 },
  // null until read; a failed read sets the flag, so the page says 读取失败 instead of showing 0.
  counts: null, countsFailed: false, reviewSummary: null, reviewsFailed: false, latestReviews: [],
  bench: { items: [], next: null, seq: 0, loaded: false },
  // Recent YABS results for the comparisons; a failed read keeps its reason, so it is not shown as 0 samples.
  recentYabs: null, recentYabsError: null,
  // A 429 on a submission holds that kind until the wait is over: { until, timer } or null.
  holds: { yabs: null, route: null, review: null },
  yabs: null,
  trace: null,
  gp: { controller: null, seq: 0, unblock: null },
  reviews: { seq: 0, loaded: false },
  feeds: { data: null, seq: 0, shown: FEED_PAGE, sources: new Set(['let', 'nodeseek', 'v2ex', 'meowvps']) },
  dialog: { id: null, seq: 0 },
  turnstile: { widget: null, token: null },
};

const hasRoute = name => Boolean(state.backend?.ok && state.backend.routes.includes(name));
function backendNote(name, what) {
  if (!state.backend) return '读取中…';
  if (!state.backend.ok) return `${what}暂时读不到：${state.backend.error}。`;
  if (!hasRoute(name)) return `${what}还没有开放。`;
  return '';
}
const rateNote = result => (result.status === 429 ? `请求太频繁，已暂停${result.retryAfter ? `，约 ${Math.ceil(result.retryAfter / 60)} 分钟后可再试` : ''}。` : null);

/**
 * Hold one kind of submission after a 429 for the server's Retry-After (a minute when it sends none). Previews,
 * re-runs and tab switches read the hold, so they cannot re-enable the button early or drop the wait note; when it
 * ends, refresh() recomputes the button. Nothing is resubmitted.
 */
function holdSubmit(kind, result, refresh) {
  const seconds = Math.min(result.retryAfter || 60, 3600);
  clearTimeout(state.holds[kind]?.timer);
  state.holds[kind] = { until: Date.now() + seconds * 1000, timer: setTimeout(() => { state.holds[kind] = null; refresh(); }, seconds * 1000) };
}
function holdNote(kind) {
  const hold = state.holds[kind];
  if (!hold || hold.until <= Date.now()) return '';
  return `请求太频繁，已暂停，约 ${Math.ceil((hold.until - Date.now()) / 60000)} 分钟后可再试。`;
}

// ---------- Catalog ----------

const allPlans = MERCHANTS.flatMap(merchant => merchant.plans.map(plan => ({ plan, merchant })));

const FILTERS = ['f-q', 'f-region', 'f-use', 'f-route', 'f-max', 'f-ram'];
function filters() {
  return {
    q: $('f-q').value.trim().toLowerCase(), region: $('f-region').value, use: $('f-use').value, route: $('f-route').value,
    max: Number($('f-max').value) > 0 ? Number($('f-max').value) : null, ram: Number($('f-ram').value) || 0, sort: $('f-sort').value,
  };
}
const searchable = (merchant, plan) => [merchant.id, merchant.name, ...(merchant.aliases || []), plan?.name, plan?.where].filter(Boolean).join(' ').toLowerCase();
function inRegion(ccs, region) {
  if (!region) return true;
  if (!ccs?.length) return false;
  if (region === 'EU') return ccs.some(cc => EU.has(cc));
  if (region === 'OTHER') return ccs.some(cc => !EU.has(cc) && !MAIN_REGIONS.has(cc));
  return ccs.includes(region);
}

function renderPlans() {
  const f = filters();
  const price = ({ plan }) => view.convert(view.monthly(plan), plan.price.currency, state.currency, state.fx);
  // Free tiers come with conditions (card, idle reclaim, egress caps), so price sorts list them after paid plans.
  const paid = row => (row.plan.free ? Infinity : price(row));
  const per = (row, size) => (Number.isFinite(size) && size > 0 && !row.plan.free ? price(row) / size : Infinity);
  const rows = allPlans.filter(row => {
    const { plan, merchant } = row;
    if (f.q && !searchable(merchant, plan).includes(f.q)) return false;
    if (f.use && merchant.use !== f.use) return false;
    if (!inRegion(plan.ccs, f.region)) return false;
    const routes = Object.values(plan.routes || {});
    if (f.route === 'premium' ? !routes.some(code => routeTier(code) === 'premium') : f.route && !routes.includes(f.route)) return false;
    if (f.ram && !(plan.ramMB >= f.ram)) return false;
    if (f.max !== null && !(price(row) <= f.max)) return false;
    return true;
  });
  const sorters = {
    price: (a, b) => paid(a) - paid(b),
    'ram-price': (a, b) => per(a, a.plan.ramMB / 1024) - per(b, b.plan.ramMB / 1024),
    'traffic-price': (a, b) => per(a, a.plan.trafficGB / 1000) - per(b, b.plan.trafficGB / 1000),
    name: (a, b) => a.merchant.name.localeCompare(b.merchant.name, 'zh-CN') || price(a) - price(b),
  };
  rows.sort(sorters[f.sort] || sorters.price);
  const merchants = MERCHANTS.filter(m => (!f.q || searchable(m).includes(f.q) || m.plans.some(plan => searchable(m, plan).includes(f.q))) && (!f.use || m.use === f.use))
    .sort((a, b) => (a.group === b.group ? a.name.localeCompare(b.name, 'zh-CN') : a.group === 'cn' ? -1 : 1));
  $('plan-body').innerHTML = view.planRows(rows, { currency: state.currency, fx: state.fx, named: f.q ? merchants.length : 0 });
  $('merchant-grid').innerHTML = view.merchantCards(merchants, { counts: state.counts || {}, reviews: state.reviewSummary || {}, currency: state.currency, fx: state.fx });
  renderCatalogView(f, rows.length, merchants.length);
  for (const button of document.querySelectorAll('[data-cur]')) button.setAttribute('aria-pressed', String(button.dataset.cur === state.currency));
  const fx = state.fx;
  $('fx-note').textContent = state.fxLive === false
    ? `汇率读取失败，按 ${fx.date} 的 1 美元 = ${fx.rates.CNY} 元折算。`
    : `1 美元 = ${fx.rates.CNY} 元（${fx.date}）。`;
}

/** The plans or the merchants, each with only the filters that apply to it. The switch counts both, so a name without plans still shows up. */
function renderCatalogView(f, plans, merchants) {
  const onPlans = state.catalog === 'plans';
  for (const button of document.querySelectorAll('.tools [data-catalog]')) button.setAttribute('aria-pressed', String(button.dataset.catalog === state.catalog));
  for (const part of $('panel-catalog').querySelectorAll('[data-for]')) part.hidden = part.dataset.for !== state.catalog;
  $('n-plans').textContent = plans; $('n-merchants').textContent = merchants;
  const count = onPlans ? `${plans} / ${allPlans.length} 个方案` : `${merchants} / ${MERCHANTS.length} 个商家`;
  $('plan-status').textContent = count; $('plan-count').textContent = count;
  $('plan-note').hidden = !(f.q || f.use || (onPlans && (f.region || f.route || f.ram || f.max !== null)));
}

function renderStats() {
  const stats = state.board;
  const sum = (data, keys) => Object.values(data).reduce((total, item) => total + keys.reduce((n, key) => n + (item[key] || 0), 0), 0);
  const cell = (label, value, of = '') => `<div><dt>${esc(label)}</dt><dd>${esc(value)}${of ? `<small>/${esc(of)}</small>` : ''}</dd></div>`;
  const cells = stats && !stats.failed ? [
    cell('节点', stats.nodes), cell('商家', stats.merchants),
    stats.measured ? cell('可达', stats.up, stats.measured) : '', stats.last ? cell('最近巡检', view.beijingTime(stats.last).slice(5)) : '',
  ] : [];
  // Counts that were not read are left out, never shown as 0.
  if (state.counts) cells.push(cell('跑分与线路', sum(state.counts, ['yabs', 'route'])));
  if (state.reviewSummary) cells.push(cell('评价', sum(state.reviewSummary, ['count'])));
  $('vps-stats').innerHTML = cells.join('');
}

// ---------- Merchant dialog ----------

/** Newest records read for one merchant, benchmarks and route reports together. */
const VISITOR_SAMPLE = 50;

async function openMerchant(id) {
  const merchant = byId.get(id);
  const dialog = $('merchant-dialog');
  if (!merchant) return;
  const seq = ++state.dialog.seq;
  state.dialog.id = id;
  $('dlg-body').innerHTML = view.merchantDialog(merchant, { currency: state.currency, fx: state.fx, visitor: null });
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  const note = backendNote('vps-results', '访客数据');
  if (note) { $('dlg-visitor').innerHTML = `<p class="muted small">${esc(note)}</p>`; return; }
  const [results, reviews] = await Promise.all([
    api.listResults({ merchant: id, limit: VISITOR_SAMPLE }),
    hasRoute('vps-results') ? api.listReviews(id) : Promise.resolve(null),
  ]);
  if (seq !== state.dialog.seq || !$('dlg-visitor')) return;
  $('dlg-visitor').innerHTML = view.visitorBlock({
    results: results.ok ? results.data?.results : [],
    counts: state.counts?.[id] || null, sample: VISITOR_SAMPLE,
    reviews: reviews?.ok ? reviews.data : null,
    reviewsError: reviews && !reviews.ok ? rateNote(reviews) || `读取失败：${reviews.error}` : null,
    error: results.ok ? null : rateNote(results) || `访客数据读取失败：${results.error}`,
  });
}

function closeMerchant() {
  state.dialog.seq += 1;
  state.dialog.id = null;
  if (location.hash.startsWith('#m=')) history.replaceState(null, '', `#${state.tab || 'plans'}`);
}

// ---------- Bench ----------

function benchLabels() {
  const merchant = $('cmd-merchant').value;
  const location = $('cmd-location').value.trim();
  const plan = $('cmd-plan').value.trim();
  const problems = [];
  if (location && !validLabel(location, 40)) problems.push('机房只能用英文字母、数字、汉字、空格和 - , .，最多 40 字');
  if (plan && !validLabel(plan, 60)) problems.push('套餐只能用英文字母、数字、汉字、空格和 - , .，最多 60 字');
  return { labels: { merchant, location, plan }, problems };
}

function renderCommand() {
  const { labels, problems } = benchLabels();
  $('cmd-out').textContent = yabsCommand(api.apiBase(), {
    ...labels, reduced: $('cmd-r').checked, skipGeekbench: $('cmd-g').checked, skipDisk: $('cmd-f').checked, skipIperf: $('cmd-i').checked,
  });
  const note = backendNote('vps-results', '跑分保存');
  $('cmd-note').textContent = problems.join('；') || note || '运行结束后，终端会打印结果页链接。';
  $('cmd-note').classList.toggle('warn-text', Boolean(problems.length || note));
}

function previewYabs() {
  const text = $('yabs-input').value.trim();
  $('yabs-submit').disabled = true;
  state.yabs = null;
  if (!text) { $('yabs-status').textContent = '请先粘贴 YABS 的 JSON。'; $('yabs-out').innerHTML = ''; return; }
  const json = extractYabsJson(text) ?? text;
  const { data, error } = normalizeYabs(json);
  if (error) { $('yabs-status').textContent = error; $('yabs-out').innerHTML = ''; return; }
  state.yabs = { raw: json, data };
  // Start the read first: it clears an earlier failure, so the preview says 读取中 rather than the old error.
  const recent = ensureRecentYabs();
  renderYabsPreview();
  updateYabsSubmit();
  recent.then(() => { if (state.yabs?.data === data) renderYabsPreview(); });
}

function renderYabsPreview() {
  if (!state.yabs) return;
  const { data } = state.yabs;
  $('yabs-out').innerHTML = view.benchDetail(data, { comparisons: comparisonsFor(data, null), merchantName });
}

/** 提交 for the previewed YABS: needs the backend route and no running 429 hold. */
function updateYabsSubmit() {
  if (!state.yabs) return;
  const note = backendNote('vps-results', '跑分保存') || holdNote('yabs');
  $('yabs-submit').disabled = Boolean(note);
  $('yabs-status').textContent = note || '提交时会附上前面填写的商家、机房和套餐。';
}

async function submitYabs() {
  if (!state.yabs) return;
  const { labels, problems } = benchLabels();
  if (problems.length) { $('yabs-status').textContent = problems.join('；'); return; }
  let body;
  try { body = JSON.stringify(JSON.parse(state.yabs.raw)); } catch { $('yabs-status').textContent = 'JSON 无法解析'; return; }
  if (new Blob([body]).size > 65536) { $('yabs-status').textContent = 'JSON 超过 64 KB，无法提交'; return; }
  $('yabs-submit').disabled = true;
  $('yabs-status').textContent = '提交中…';
  const result = await api.submitBench(body, labels);
  if (!result.ok) {
    if (result.status === 429) { holdSubmit('yabs', result, updateYabsSubmit); updateYabsSubmit(); return; }
    $('yabs-status').textContent = `没有保存：${result.error}`;
    $('yabs-submit').disabled = false;
    return;
  }
  const id = result.data?.id;
  $('yabs-status').innerHTML = RESULT_ID.test(id || '') ? `${result.data.duplicate ? '这份结果之前已经提交过：' : '已保存：'}<a href="#r=${esc(id)}">查看结果页</a>` : '已提交。';
  state.recentYabs = null;
  loadBench(true);
}

async function ensureRecentYabs() {
  if (state.recentYabs || !hasRoute('vps-results')) return;
  state.recentYabsError = null;
  const result = await api.listResults({ kind: 'yabs', limit: 50 });
  if (result.ok) state.recentYabs = result.data?.results || []; else state.recentYabsError = result.error;
}

function comparisonsFor(data, selfId) {
  // Without the recent results there is nothing to compare with: give the reason instead of "0 samples".
  if (!state.recentYabs) {
    return { unavailable: backendNote('vps-results', '近期跑分对比') || (state.recentYabsError ? `本站近期跑分读取失败（${state.recentYabsError}），无法比较。` : '正在读取本站近期跑分…') };
  }
  const samples = state.recentYabs.filter(item => item.id !== selfId);
  const gb = [...(data.geekbench || [])].filter(item => item.version).sort((a, b) => b.version - a.version)[0];
  const sameGb = samples.filter(item => item.geekbench?.version === gb?.version);
  const f4 = (data.fio || []).find(item => String(item.bs).toLowerCase() === '4k');
  return {
    single: gb ? compareToRecent(gb.single, sameGb.map(item => item.geekbench.single)) : null,
    multi: gb ? compareToRecent(gb.multi, sameGb.map(item => item.geekbench.multi)) : null,
    iops4k: f4 ? compareToRecent(f4.total.iops, samples.map(item => item.fio4k?.iops)) : null,
  };
}

async function loadBench(reset = false) {
  const note = backendNote('vps-results', '跑分列表');
  if (note) { $('bench-body').innerHTML = `<tr><td colspan="8" class="empty">${esc(note)}</td></tr>`; $('bench-more').hidden = true; return; }
  if (reset) {
    // Clear at once: if this read fails, the table must not keep showing the previous filter's results.
    state.bench.items = []; state.bench.next = null;
    $('bench-body').innerHTML = ''; $('bench-more').hidden = true;
  }
  const seq = ++state.bench.seq;
  $('bench-status').textContent = '读取中…';
  const result = await api.listResults({ kind: 'yabs', merchant: $('bench-merchant').value || undefined, limit: 20, before: reset ? undefined : state.bench.next || undefined });
  if (seq !== state.bench.seq) return;
  if (!result.ok) { $('bench-status').textContent = rateNote(result) || `读取失败：${result.error}`; return; }
  state.bench.items.push(...(result.data?.results || []));
  state.bench.next = result.data?.next ?? null;
  state.bench.loaded = true;
  if (result.data?.counts) { state.counts = result.data.counts; state.countsFailed = false; renderStats(); }
  $('bench-body').innerHTML = view.benchRows(state.bench.items, merchantName);
  $('bench-more').hidden = !state.bench.next;
  $('bench-status').textContent = state.bench.items.length ? `共显示 ${state.bench.items.length} 份。` : '';
}

async function openResult(id) {
  const box = $('result-detail');
  box.hidden = false;
  if (!RESULT_ID.test(id)) { box.innerHTML = '<p class="muted">结果链接格式不对。</p>'; return; }
  const note = backendNote('vps-results', '结果页');
  box.innerHTML = `<div class="block-head"><h2>结果 ${esc(id)}</h2><a href="#bench">返回跑分列表</a></div><p class="muted small">${esc(note || '读取中…')}</p>`;
  if (note) return;
  const [result] = await Promise.all([api.getResult(id), ensureRecentYabs()]);
  if (location.hash !== `#r=${id}`) return;
  if (!result.ok) {
    box.querySelector('p').textContent = result.status === 404 ? '没有这条记录，可能已被隐藏。' : rateNote(result) || `读取失败：${result.error}`;
    return;
  }
  const record = result.data?.result || {};
  const meta = { id: record.id, created: record.created, merchant: record.merchant, location: record.location, plan: record.plan };
  let body;
  if (record.kind === 'route') {
    const results = record.data?.results || [];
    body = `${view.recordMeta(meta, merchantName)}<p class="sub">工具：${esc(record.data?.tool || '未标')}</p><div class="table-wrap"><table class="vps-table stack routes"><thead><tr><th>城市</th><th>运营商</th><th>线路</th><th>可信度</th><th>AS 路径（境外 → 国内）</th><th class="num">跳数</th></tr></thead><tbody>${view.routeResultRows(results)}</tbody></table></div>`;
  } else {
    body = view.benchDetail(record.data || {}, { meta, comparisons: comparisonsFor(record.data || {}, record.id), merchantName });
  }
  box.innerHTML = `<div class="block-head"><h2>${record.kind === 'route' ? '线路报告' : 'YABS 结果'} ${esc(id)}</h2><a href="#bench">返回跑分列表</a></div>${body}`;
}

// ---------- Routes ----------

function analyzeTrace() {
  const parsed = parseTraceInput($('trace-input').value);
  // A Globalping probe in China traces toward the VPS, whatever the direction field says.
  const probeOutbound = parsed.format === 'globalping' && parsed.traces.some(trace => trace.probe?.country === 'CN');
  const direction = probeOutbound ? 'outbound' : $('trace-direction').value;
  const carrier = $('trace-carrier').value || null;
  const city = $('trace-city').value.trim().slice(0, 12);
  $('route-submit').disabled = true;
  state.trace = null;
  if (!parsed.format) { $('trace-status').textContent = parsed.error; $('trace-out').innerHTML = ''; updateRouteSubmit(); return; }
  const toolByFormat = { backtrace: 'backtrace', 'nexttrace-json': 'nexttrace', 'nexttrace-ndjson': 'nexttrace', 'mtr-json': 'mtr', globalping: 'mtr' };
  if (toolByFormat[parsed.format]) $('trace-tool').value = toolByFormat[parsed.format];
  let results; let hopsHtml = ''; let cityNote = '';
  if (parsed.format === 'backtrace') {
    let rows = mergeResults(parsed.results.filter(item => !carrier || item.carrier === carrier));
    // Each backtrace line names its own city. The target-city field fills in a city the table does not know, when the
    // output has exactly one; any other unknown city is submitted as 未标注 rather than blocking the report.
    const unknownCities = [...new Set(rows.map(item => item.city).filter(name => !citySlug(name)))];
    const override = citySlug(city);
    if (override && unknownCities.length === 1) {
      const note = `城市按“目标城市”填写，backtrace 原文为「${unknownCities[0]}」`;
      rows = rows.map(item => (item.city === unknownCities[0] ? { ...item, city: override, notes: [...item.notes, note] } : item));
    } else if (unknownCities.length) {
      cityNote = unknownCities.length === 1
        ? `城市「${unknownCities[0]}」不在城市表里，可以在“目标城市”填它的拼音后重新识别；不填则提交为“未标注”。`
        : `城市「${unknownCities.join('、')}」不在城市表里，提交时记为“未标注”。`;
    }
    const bothFamilies = rows.some(item => item.family === 6) && rows.some(item => item.family !== 6);
    results = preferIPv4(rows).map(item => ({ ...item, familyLabel: bothFamilies ? (item.family === 6 ? 'IPv6' : 'IPv4') : '' }));
  } else {
    results = parsed.traces.map((trace, index) => {
      const outcome = classifyTrace(trace, { direction, carrier: carrier || trace.carrier || null });
      const label = trace.probe ? [trace.probe.city, trace.probe.network].filter(Boolean).join(' · ') : `追踪 ${index + 1}`;
      hopsHtml += `<details><summary>${esc(label)} 的跳点（地址已打码，境外 → 国内）</summary>${view.hopList(traceRows(trace, { direction }))}</details>`;
      return { ...outcome, city: city || trace.probe?.city?.slice(0, 12) || '' };
    });
  }
  state.trace = { results, direction, format: parsed.format, cityNote };
  const formatName = { backtrace: 'backtrace 输出', 'nexttrace-json': 'NextTrace JSON', 'nexttrace-ndjson': 'NextTrace 流式 JSON', 'mtr-json': 'MTR JSON', globalping: 'Globalping JSON', text: '文本追踪' }[parsed.format];
  $('trace-status').textContent = `识别为 ${formatName}，得到 ${results.length} 条结果。${probeOutbound ? '探针在国内，已按去程判定。' : ''}`;
  $('trace-out').innerHTML = `<div class="table-wrap"><table class="vps-table stack routes"><thead><tr><th>城市</th><th>运营商</th><th>线路</th><th>可信度</th><th>AS 路径（境外 → 国内）</th><th class="num">应答跳数</th></tr></thead><tbody>${view.routeResultRows(results)}</tbody></table></div>${hopsHtml}`;
  if (updateRouteSubmit()) $('route-submit-box').open = true;
}

/** 提交 for the identified trace: return routes only, with the backend route, and no running 429 hold. */
function updateRouteSubmit() {
  if (!state.trace) { $('route-submit').disabled = true; $('route-submit-status').textContent = '先识别线路。'; return false; }
  const submittable = state.trace.results.filter(item => item.carrier && item.code && !item.displayOnly);
  // Globalping traces start at its probes, not at the visitor's VPS, so they are shown but never submitted.
  const note = state.trace.format === 'globalping' ? 'Globalping 从探针发起，不是在你的 VPS 上测的，只展示、不收录。'
    : state.trace.direction !== 'return' ? '只收录回程结果；去程请用下方 Globalping 测量。' : backendNote('vps-results', '线路报告保存') || holdNote('route');
  $('route-submit').disabled = Boolean(note) || !submittable.length;
  $('route-submit-status').textContent = note || (submittable.length
    ? ['提交运营商、城市、线路、可信度和 AS 路径，不含跳点地址。', submittable.length > 12 ? '一次最多提交前 12 条。' : '', state.trace.cityNote].join('')
    : '没有可提交的结果。');
  return !note && submittable.length > 0;
}

async function submitTrace() {
  const results = (state.trace?.results || []).filter(item => item.carrier && item.code && !item.displayOnly).slice(0, 12);
  if (!results.length) return;
  const location = $('route-location').value.trim(); const plan = $('route-plan').value.trim();
  // A city typed into the target-city field can be corrected there; backtrace's own unknown cities go as 未标注.
  const odd = state.trace.format === 'backtrace' ? [] : [...new Set(results.map(item => item.city).filter(city => city && !citySlug(city)))];
  if (odd.length) { $('route-submit-status').textContent = `城市「${odd.join('、')}」不在城市表里，请在“目标城市”里改填拼音（如 jiaxing）后重新识别。`; return; }
  if ((location && !validLabel(location, 40)) || (plan && !validLabel(plan, 60))) { $('route-submit-status').textContent = '机房或套餐含有不允许的字符。'; return; }
  const tool = $('trace-tool').value;
  const payload = {
    merchant: $('route-merchant').value || null, location: location || null, plan: plan || null, tool,
    results: results.map(item => ({ carrier: item.carrier, city: citySlug(item.city) || 'unknown', code: item.code, confidence: item.confidence, asPath: item.asPath.slice(0, 12) })),
  };
  $('route-submit').disabled = true;
  $('route-submit-status').textContent = '提交中…';
  const result = await api.submitRoute(payload);
  if (!result.ok) {
    if (result.status === 429) { holdSubmit('route', result, updateRouteSubmit); updateRouteSubmit(); return; }
    $('route-submit-status').textContent = `没有保存：${result.error}`; $('route-submit').disabled = false; return;
  }
  const id = result.data?.id;
  $('route-submit-status').innerHTML = RESULT_ID.test(id || '') ? `${result.data.duplicate ? '之前已提交过：' : '已保存：'}<a href="#r=${esc(id)}">查看线路报告</a>` : '已提交。';
}

function selectedCarriers() {
  return [['CT', 'gp-ct'], ['CU', 'gp-cu'], ['CM', 'gp-cm']].filter(([, id]) => $(id).checked).map(([carrier]) => carrier);
}

async function runProbe(type) {
  const target = api.checkTarget($('gp-target').value);
  $('gp-target').setAttribute('aria-invalid', String(Boolean(target.error)));
  if (target.error) { $('gp-status').textContent = target.error; return; }
  const carriers = selectedCarriers();
  if (!carriers.length) { $('gp-status').textContent = '至少选一个运营商。'; return; }
  const protocol = $('gp-proto').value;
  const port = Number($('gp-port').value);
  if (protocol === 'TCP' && !(Number.isInteger(port) && port > 0 && port < 65536)) { $('gp-status').textContent = 'TCP 端口要在 1–65535 之间。'; return; }
  state.gp.controller?.abort();
  const controller = new AbortController();
  state.gp.controller = controller;
  const seq = ++state.gp.seq;
  const started = new Date();
  const peak = view.isEveningPeak(started) ? '晚高峰（北京时间 20–23 点）' : '非晚高峰';
  const options = { protocol, ...(protocol === 'TCP' ? { port } : {}) };
  const body = type === 'ping'
    ? { type: 'ping', target: target.target, inProgressUpdates: true, locations: api.chinaLocations(carriers, 2), measurementOptions: { packets: 16, ...options } }
    : { type: 'mtr', target: target.target, inProgressUpdates: true, locations: api.chinaLocations(carriers, 1), measurementOptions: { packets: 4, ...options } };
  const label = type === 'ping' ? '三网 Ping' : '去程追踪';
  // Drop the previous target's table now: if this request fails, it must not stay under the new input.
  $('gp-out').innerHTML = '';
  // Each table names the address it measured, masked like the hops, so it stays tied to it after the input changes.
  const caption = `<p class="small muted">${label} · 目标 <span class="mono">${esc(maskText(target.target))}</span> · ${view.beijingTime(started)}（北京时间）</p>`;
  $('gp-cancel').hidden = false;
  $('gp-ping').disabled = true; $('gp-mtr').disabled = true;
  $('gp-status').textContent = `已发起${label}，测量时间 ${view.beijingTime(started)}（北京时间，${peak}）…`;
  const head = type === 'ping'
    ? '<thead><tr><th>探针</th><th class="num">丢包</th><th class="num">平均</th><th class="num">最低 / 最高</th><th class="num">抖动</th><th class="num">收到 / 发出</th></tr></thead>'
    : '';
  const render = measurement => {
    if (seq !== state.gp.seq) return;
    if (type === 'ping') { $('gp-out').innerHTML = `${caption}<div class="table-wrap"><table class="vps-table stack pings">${head}<tbody>${view.pingRows(measurement)}</tbody></table></div>`; return; }
    const traces = fromGlobalping(measurement?.results || []) || [];
    const rows = traces.map(trace => ({ ...classifyTrace(trace, { direction: 'outbound', carrier: trace.carrier }), city: [trace.probe.city, trace.probe.state].filter(Boolean).join(' · ') }));
    const hops = traces.map(trace => `<details><summary>${esc([trace.probe.city, trace.probe.network].filter(Boolean).join(' · ') || '探针')} 的跳点（境外 → 国内）</summary>${view.hopList(traceRows(trace, { direction: 'outbound' }))}</details>`).join('');
    $('gp-out').innerHTML = `${caption}<div class="table-wrap"><table class="vps-table stack routes"><thead><tr><th>探针</th><th>运营商</th><th>去程线路</th><th>可信度</th><th>AS 路径（境外 → 国内）</th><th class="num">应答跳数</th></tr></thead><tbody>${view.routeResultRows(rows)}</tbody></table></div>${hops}`;
  };
  const result = await api.runGlobalping(body, { signal: controller.signal, onUpdate: render });
  if (seq !== state.gp.seq) return;
  $('gp-cancel').hidden = true;
  $('gp-ping').disabled = false; $('gp-mtr').disabled = false;
  if (!result.ok) {
    $('gp-status').textContent = `${result.error}${result.retryAfter ? `，约 ${Math.ceil(result.retryAfter / 60)} 分钟后可再试` : ''}。`;
    if (result.retryAfter) {
      // Rate limited: keep both buttons off until the wait is over, so a click cannot spend another request.
      $('gp-ping').disabled = true; $('gp-mtr').disabled = true;
      clearTimeout(state.gp.unblock);
      state.gp.unblock = setTimeout(() => { $('gp-ping').disabled = false; $('gp-mtr').disabled = false; }, Math.min(result.retryAfter, 3600) * 1000);
    }
    return;
  }
  render(result.data);
  const failed = (result.data?.results || []).filter(entry => entry.result?.status !== 'finished').length;
  $('gp-status').textContent = `测量 ${result.id} 完成于 ${view.beijingTime(new Date())}（北京时间，${peak}）${failed ? `，${failed} 个探针失败或超时` : ''}。`;
}

// ---------- Reviews ----------

async function loadReviews() {
  // Reading needs only the database (vps-results); writing also needs Turnstile (vps-reviews).
  const note = backendNote('vps-results', '访客评价');
  const merchant = $('rv-merchant').value;
  if (note) { $('rv-summary').innerHTML = `<p class="muted small">${esc(note)}</p>`; $('rv-list').innerHTML = ''; return; }
  const seq = ++state.reviews.seq;
  $('rv-status').textContent = '读取中…';
  const result = await api.listReviews(merchant || undefined);
  if (seq !== state.reviews.seq) return;
  $('rv-status').textContent = '';
  if (!result.ok) {
    // Clear the list too: after a filter change it would otherwise still show the previous merchant's reviews.
    $('rv-summary').innerHTML = `<p class="muted small">${esc(rateNote(result) || `读取失败：${result.error}`)}</p>`;
    $('rv-list').innerHTML = '';
    return;
  }
  state.reviews.loaded = true;
  if (merchant) {
    $('rv-summary').innerHTML = view.reviewSummary(result.data, merchantName(merchant));
  } else {
    state.reviewSummary = result.data?.summary || {};
    state.reviewsFailed = false;
    renderStats();
    $('rv-summary').innerHTML = view.reviewTop(state.reviewSummary, merchantName);
  }
  $('rv-list').innerHTML = view.reviewItems(result.data?.reviews || [], merchantName) || '';
}

let turnstileScript = null;
function loadTurnstile() {
  if (!turnstileScript) {
    turnstileScript = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      const timer = setTimeout(() => reject(new Error('timeout')), 20000);
      script.onload = () => { clearTimeout(timer); window.turnstile ? resolve(window.turnstile) : reject(new Error('missing')); };
      script.onerror = () => { clearTimeout(timer); reject(new Error('load')); };
      document.head.append(script);
    }).catch(error => { turnstileScript = null; throw error; });
  }
  return turnstileScript;
}

/** 提交 for the review form: needs the backend route and Turnstile, and waits out a 429 hold. False without the first two. */
function updateReviewSubmit() {
  const note = backendNote('vps-reviews', '评价提交') || (!captchaConfig.turnstile ? '没有配置人机验证，暂不能提交评价。' : '');
  const hold = holdNote('review');
  $('rvf-submit').disabled = Boolean(note || hold);
  $('rvf-status').textContent = note || hold;
  return !note;
}

async function prepareReviewForm() {
  if (!updateReviewSubmit() || state.turnstile.widget !== null) return;
  if (mock) { state.turnstile.widget = 'mock'; state.turnstile.token = 'mock-turnstile-token'; $('rvf-turnstile').textContent = '模拟模式：跳过人机验证。'; return; }
  try {
    const turnstile = await loadTurnstile();
    if (state.turnstile.widget !== null) return;
    state.turnstile.widget = turnstile.render($('rvf-turnstile'), {
      sitekey: captchaConfig.turnstile, theme: 'auto', language: 'zh-cn', action: 'vps_review',
      callback: token => { state.turnstile.token = token; },
      'expired-callback': () => { state.turnstile.token = null; },
      'error-callback': () => { state.turnstile.token = null; $('rvf-status').textContent = '人机验证出错，请刷新后重试。'; },
    });
  } catch {
    $('rvf-status').textContent = '人机验证脚本加载失败，暂不能提交评价。';
  }
}

function reviewPayload() {
  const form = $('rv-form');
  const rating = Number(form.querySelector('input[name="rvf-rating"]:checked')?.value);
  const score = name => { const value = Number($(`rvf-${name}`).value); return value >= 1 && value <= 5 ? value : null; };
  const months = $('rvf-months').value.trim();
  const report = $('rvf-report').value.trim();
  const payload = {
    merchant: $('rvf-merchant').value, rating,
    scores: { network: score('network'), stability: score('stability'), performance: score('performance'), support: score('support'), value: score('value') },
    plan: $('rvf-plan').value.trim() || null, location: $('rvf-location').value.trim() || null,
    months: months === '' ? null : Number(months), body: $('rvf-body').value.trim(), reportUrl: report || null,
  };
  const problems = [];
  if (!byId.has(payload.merchant)) problems.push('请选择商家');
  if (!(rating >= 1 && rating <= 5)) problems.push('请打总评分');
  if (!payload.body || payload.body.length > 600) problems.push('评价内容需要 1–600 字');
  if (payload.plan && !validLabel(payload.plan, 60)) problems.push('套餐含有不允许的字符');
  if (payload.location && !validLabel(payload.location, 40)) problems.push('机房含有不允许的字符');
  if (payload.months !== null && !(Number.isInteger(payload.months) && payload.months >= 0 && payload.months <= 240)) problems.push('使用时长填 0–240 的整数月');
  if (report && !REPORT_URL.some(pattern => pattern.test(report))) problems.push('测试报告链接只接受 NodeQuality、Geekbench、NodeSeek 帖子、LowEndTalk 帖子、MeowVPS 文章或本站结果页');
  return { payload, problems };
}

async function submitReview(event) {
  event.preventDefault();
  const { payload, problems } = reviewPayload();
  if (problems.length) { $('rvf-status').textContent = problems.join('；'); return; }
  if (!state.turnstile.token) { $('rvf-status').textContent = '请先完成人机验证。'; return; }
  $('rvf-submit').disabled = true;
  $('rvf-status').textContent = '提交中…';
  const result = await api.submitReview({ ...payload, token: state.turnstile.token });
  state.turnstile.token = null;
  if (state.turnstile.widget !== null && state.turnstile.widget !== 'mock') { try { window.turnstile.reset(state.turnstile.widget); } catch { /* widget gone */ } }
  else if (mock) state.turnstile.token = 'mock-turnstile-token';
  if (!result.ok && result.status === 429) { holdSubmit('review', result, updateReviewSubmit); updateReviewSubmit(); return; }
  $('rvf-submit').disabled = false;
  if (!result.ok) { $('rvf-status').textContent = `没有提交成功：${result.error}`; return; }
  $('rv-form').reset();
  updateCount();
  $('rvf-status').textContent = result.data?.state === 'published' ? '已发布，谢谢。' : '已收到，审核后公开，谢谢。';
  if (result.data?.state === 'published') loadReviews();
}

const updateCount = () => { $('rvf-count').textContent = `${$('rvf-body').value.trim().length} / 600`; };

// ---------- Feeds ----------

const escapeRe = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const namesOf = m => [...new Set([m.name, ...(m.aliases || [])].map(alias => String(alias || '').trim()).filter(Boolean))];
// A name that two merchants share cannot tell which one a title means, so it matches neither.
const owners = new Map();
for (const m of MERCHANTS) for (const key of new Set(namesOf(m).map(alias => alias.toLowerCase()))) owners.set(key, (owners.get(key) || 0) + 1);
const matchers = MERCHANTS.flatMap(m => namesOf(m).map(alias => ({ m, alias })))
  .filter(({ alias }) => owners.get(alias.toLowerCase()) === 1)
  .filter(({ alias }) => (/[一-龥]/.test(alias) ? alias.length >= 2 : alias.replace(/[^A-Za-z0-9]/g, '').length >= 3))
  // Latin names must stand as whole words. Chinese text runs straight into Latin words ("搬瓦工MEGABOX"), so a Chinese alias
  // matches anywhere.
  .map(({ m, alias }) => ({ m, re: new RegExp(/[一-龥]/.test(alias) ? escapeRe(alias) : `(?<![A-Za-z0-9])${escapeRe(alias)}(?![A-Za-z0-9])`, 'i') }));
/** Every merchant a title names (a post can compare several), at most three. */
const matchMerchants = title => [...new Set(matchers.filter(item => item.re.test(title || '')).map(item => item.m))].slice(0, 3);

async function loadFeeds() {
  const note = backendNote('vps-feeds', '社区动态');
  if (note) { $('feed-status').textContent = note; return; }
  const seq = ++state.feeds.seq;
  $('feed-status').textContent = '读取中…';
  const result = await api.getFeeds();
  if (seq !== state.feeds.seq) return;
  if (!result.ok) { $('feed-status').textContent = rateNote(result) || `读取失败：${result.error}`; return; }
  state.feeds.data = result.data;
  renderFeeds();
}

function renderFeeds() {
  const data = state.feeds.data;
  if (!data) return;
  const onlyMatched = $('feed-match').checked;
  const items = (data.items || []).filter(item => state.feeds.sources.has(item.source) && (!onlyMatched || matchMerchants(item.title).length));
  $('feed-list').innerHTML = view.feedItems(items.slice(0, state.feeds.shown), matchMerchants);
  $('feed-more').hidden = items.length <= state.feeds.shown;
  const failures = Object.entries(data.sources || {}).filter(([, info]) => !info.ok && !info.stale).map(([source]) => view.feedSourceNames[source] || source);
  const stale = Object.entries(data.sources || {}).filter(([, info]) => info.stale).map(([source]) => view.feedSourceNames[source] || source);
  $('feed-status').textContent = [`${items.length} 条`, failures.length ? `读取失败：${failures.join('、')}` : '', stale.length ? `使用缓存：${stale.join('、')}` : ''].filter(Boolean).join(' · ');
  for (const button of document.querySelectorAll('[data-source]')) button.setAttribute('aria-pressed', String(state.feeds.sources.has(button.dataset.source)));
}

// ---------- Tabs and routing ----------

function showTab(tab) {
  if (!TABS.includes(tab)) return;
  const changed = state.tab !== tab;
  state.tab = tab;
  for (const name of TABS) $(`panel-${name}`).hidden = name !== tab;
  for (const link of document.querySelectorAll('[data-tab]')) {
    if (link.dataset.tab === tab) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  }
  if (!changed) return;
  if (tab === 'bench' && !state.bench.loaded) loadBench(true);
  if (tab === 'reviews') { if (!state.reviews.loaded) loadReviews(); if (!state.feeds.data) loadFeeds(); prepareReviewForm(); }
}

function route() {
  let hash = location.hash.slice(1);
  // A truncated or hand-edited link can hold a broken %-escape; read it as it stands instead of stopping the page.
  try { hash = decodeURIComponent(hash); } catch { /* keep the raw hash */ }
  if (hash.startsWith('m=')) {
    if (!state.tab) showTab('catalog');
    closeNode();
    openMerchant(hash.slice(2));
    return;
  }
  if ($('merchant-dialog').open) { state.dialog.seq += 1; $('merchant-dialog').close(); }
  if (hash.startsWith('n=')) { showTab('plans'); openNode(hash.slice(2)); return; }
  closeNode();
  if (hash.startsWith('r=')) { showTab('bench'); openResult(hash.slice(2)); return; }
  $('result-detail').hidden = true;
  if (TABS.includes(hash)) showTab(hash);
  else if (!state.tab) showTab('plans');
}

function fillMerchantSelects() {
  const options = [...MERCHANTS].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN')).map(m => `<option value="${esc(m.id)}">${esc(m.name)}${m.aliases?.length ? `（${esc(m.aliases[0])}）` : ''}</option>`).join('');
  for (const [id, first] of [['cmd-merchant', '不标注'], ['bench-merchant', '全部商家'], ['route-merchant', '不标注'], ['rv-merchant', '全部商家'], ['rvf-merchant', '请选择']]) {
    $(id).innerHTML = `<option value="">${first}</option>${options}`;
  }
}

/** Live patrol samples. Reading them also lets the backend run its next patrol step, so an open page reads again. */
async function loadPatrol() {
  const { patrol } = state;
  if (patrol.busy || patrol.until > Date.now()) return;
  patrol.busy = true; renderPatrol();
  const result = await api.getNodes();
  settlePatrol(result);
  // After a failed read the readings in hand still age, so the board is drawn again either way.
  if (result.ok) addRecords(result.data?.nodes); else refreshBoard();
  renderPatrol();
}

/** Note how a read of /health or the patrol ended. A 429 from either holds the next read for the server's Retry-After. */
function settlePatrol(result) {
  const { patrol } = state;
  Object.assign(patrol, { busy: false, error: result.ok ? null : result.error, limited: result.status === 429, until: 0 });
  if (!patrol.limited) return;
  const seconds = Math.min(result.retryAfter || 60, 3600);
  patrol.until = Date.now() + seconds * 1000;
  setTimeout(renderPatrol, seconds * 1000 + 50);
}

/** Why the board is not showing live readings, with a way to read them again; hidden while everything works. */
function renderPatrol() {
  const { patrol, backend } = state;
  const wait = Math.ceil((patrol.until - Date.now()) / 60000);
  const reason = !backend ? '' : patrol.limited ? `巡检读取太频繁，已暂停${wait > 0 ? `，约 ${wait} 分钟后可再读` : ''}。`
    : !hasRoute('vps-nodes') ? backendNote('vps-nodes', '巡检数据') : patrol.error ? `巡检读取失败：${patrol.error}。` : '';
  const note = $('nb-note');
  note.hidden = !reason;
  if (!reason) return;
  $('nb-note-text').textContent = reason + (state.board?.last ? `当前是 ${view.beijingTime(state.board.last).slice(5)} 的读数。` : '');
  const button = note.querySelector('button');
  // A backend without this endpoint will not have it a moment later either.
  button.hidden = Boolean(backend.ok && !hasRoute('vps-nodes'));
  button.disabled = patrol.busy || wait > 0;
  button.textContent = patrol.busy ? '读取中…' : '重新读取';
}

const PATROL_MS = 5 * 60_000;
setInterval(() => {
  if (document.hidden || state.tab !== 'plans') return;
  // After a 429 only the reader starts the next read.
  if (hasRoute('vps-nodes') && !state.patrol.limited) loadPatrol(); else refreshBoard();
}, PATROL_MS);

async function loadBackendState() {
  const { patrol } = state;
  if (patrol.busy || patrol.until > Date.now()) return;
  patrol.busy = true; renderPatrol();
  const health = await api.getHealth();
  settlePatrol(health);
  state.backend = health.ok
    ? { ok: true, routes: Array.isArray(health.data?.routes) ? health.data.routes : [], apiVersion: health.data?.apiVersion ?? null }
    : { ok: false, error: (rateNote(health) || health.error).replace(/。$/, '') };
  renderStats(); renderCommand(); renderPatrol();
  // A preview or trace made while /health was pending still says 正在连接后端: redo its submit state and comparison.
  updateYabsSubmit();
  if (updateRouteSubmit()) $('route-submit-box').open = true;
  if (state.yabs) {
    const recent = ensureRecentYabs();
    renderYabsPreview();
    recent.then(renderYabsPreview);
  }
  const tasks = [];
  if (hasRoute('vps-results')) {
    tasks.push(api.listResults({ limit: 1 }).then(result => {
      if (result.ok && result.data?.counts) { state.counts = result.data.counts; state.countsFailed = false; } else state.countsFailed = true;
    }));
    tasks.push(api.listReviews().then(result => {
      if (result.ok) { state.reviewSummary = result.data?.summary || {}; state.reviewsFailed = false; state.latestReviews = result.data?.reviews || []; } else state.reviewsFailed = true;
    }));
  }
  if (hasRoute('vps-nodes')) tasks.push(loadPatrol());
  await Promise.all(tasks);
  renderStats(); renderPlans();
  if (state.tab === 'bench') loadBench(true);
  if (state.tab === 'reviews') { loadReviews(); loadFeeds(); prepareReviewForm(); }
  if (location.hash.startsWith('#r=')) openResult(location.hash.slice(3));
  if (state.dialog.id) openMerchant(state.dialog.id);
}

function wire() {
  for (const id of [...FILTERS, 'f-sort']) $(id).addEventListener('input', renderPlans);
  $('f-clear').addEventListener('click', () => { for (const id of FILTERS) $(id).value = ''; renderPlans(); $('f-q').focus(); });
  document.addEventListener('click', event => {
    const merchant = event.target.closest('[data-merchant]');
    if (merchant) { event.preventDefault(); location.hash = `m=${merchant.dataset.merchant}`; return; }
    const list = event.target.closest('[data-catalog]');
    if (list) {
      state.catalog = list.dataset.catalog; renderPlans();
      if (!list.isConnected) document.querySelector(`.tools [data-catalog="${state.catalog}"]`).focus(); // The link in the empty list goes away with it.
      return;
    }
    const cur = event.target.closest('[data-cur]');
    if (cur) { state.currency = cur.dataset.cur; store('egress-vps-currency', state.currency); renderPlans(); renderBoard(); return; }
    if (event.target.closest('[data-patrol]')) { if (state.backend?.ok) loadPatrol(); else loadBackendState(); return; }
    if (event.target.closest('[data-close]')) { $('merchant-dialog').close(); return; }
    const reviewLink = event.target.closest('[data-review-merchant]');
    if (reviewLink && state.dialog.id) { $('rv-merchant').value = state.dialog.id; $('rvf-merchant').value = state.dialog.id; state.reviews.loaded = true; loadReviews(); return; }
    const pick = event.target.closest('[data-review-pick]');
    if (pick) { $('rv-merchant').value = pick.dataset.reviewPick; loadReviews(); return; }
    const source = event.target.closest('[data-source]');
    if (source) { const set = state.feeds.sources; set.has(source.dataset.source) ? set.delete(source.dataset.source) : set.add(source.dataset.source); state.feeds.shown = FEED_PAGE; renderFeeds(); }
  });
  $('merchant-dialog').addEventListener('close', closeMerchant);
  $('merchant-dialog').addEventListener('click', event => { if (event.target === $('merchant-dialog')) $('merchant-dialog').close(); });
  for (const id of ['cmd-merchant', 'cmd-location', 'cmd-plan', 'cmd-r', 'cmd-g', 'cmd-f', 'cmd-i']) $(id).addEventListener('input', renderCommand);
  $('cmd-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('cmd-out').textContent); $('cmd-copy').dataset.done = '已复制'; }
    catch { getSelection().selectAllChildren($('cmd-out')); $('cmd-copy').dataset.done = '已选中，请手动复制'; }
    setTimeout(() => delete $('cmd-copy').dataset.done, 2500);
  });
  $('yabs-preview').addEventListener('click', previewYabs);
  $('yabs-submit').addEventListener('click', submitYabs);
  $('bench-merchant').addEventListener('input', () => loadBench(true));
  $('bench-more').addEventListener('click', () => loadBench(false));
  $('trace-run').addEventListener('click', analyzeTrace);
  $('route-submit').addEventListener('click', submitTrace);
  $('gp-ping').addEventListener('click', () => runProbe('ping'));
  $('gp-mtr').addEventListener('click', () => runProbe('mtr'));
  $('gp-cancel').addEventListener('click', () => {
    state.gp.controller?.abort(); state.gp.seq += 1;
    $('gp-cancel').hidden = true; $('gp-ping').disabled = false; $('gp-mtr').disabled = false;
    $('gp-status').textContent = '已取消。';
  });
  $('gp-proto').addEventListener('input', () => { $('gp-port-field').hidden = $('gp-proto').value !== 'TCP'; });
  $('rv-merchant').addEventListener('input', () => { if ($('rv-merchant').value) $('rvf-merchant').value = $('rv-merchant').value; loadReviews(); });
  $('rv-form').addEventListener('submit', submitReview);
  $('rvf-body').addEventListener('input', updateCount);
  $('feed-match').addEventListener('input', () => { state.feeds.shown = FEED_PAGE; renderFeeds(); });
  $('feed-more').addEventListener('click', () => { state.feeds.shown += FEED_PAGE; renderFeeds(); });
  window.addEventListener('hashchange', route);
}

function init() {
  fillMerchantSelects();
  $('trace-cities').innerHTML = CITIES.map(([, name]) => `<option value="${esc(name)}"></option>`).join('');
  $('route-ref').innerHTML = view.routeReference();
  $('catalog-date').textContent = CATALOG_DATE;
  wire();
  initBoard({
    merchants: byId, money: () => ({ currency: state.currency, fx: state.fx }),
    onStats: stats => { state.board = stats; renderStats(); renderPatrol(); },
    probe: ip => { $('gp-target').value = ip; location.hash = 'route'; showTab('route'); $('gp-target').scrollIntoView({ block: 'center' }); runProbe('mtr'); },
  });
  renderPlans(); renderStats(); renderCommand(); updateCount();
  loadBackendState();
  api.getRates().then(fx => {
    state.fxLive = Boolean(fx);
    if (fx) state.fx = fx;
    renderPlans(); renderBoard();
  });
  route();
  // A shared #n= link can only open once the nodes are known.
  loadBoard().then(() => { if (location.hash.startsWith('#n=')) route(); });
}

init();

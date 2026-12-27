/**
 * VPS page: HTML builders. Every dynamic value goes through esc(); links only accept https (or the page's own hash).
 */
import { esc, maskIP } from './util.js';
import { USES } from './vps-catalog.js';
import { CARRIERS, ROUTE_CODES, ROUTE_LABELS, CONFIDENCE_LABELS, routeTier, carrierOfCode, carrierOfAsn, cityName } from './vps-route.js';
import { formatKBps, formatIops, formatMbps, formatMiB, formatYabsTime } from './vps-bench.js';

// ---------- Small helpers ----------

export const safeUrl = url => (typeof url === 'string' && /^https:\/\/[^\s"'<>]+$/.test(url) ? url : null);
export function link(url, label, { cls = '' } = {}) {
  const href = safeUrl(url);
  if (!href) return esc(label);
  return `<a${cls ? ` class="${cls}"` : ''} href="${esc(href)}" target="_blank" rel="noopener noreferrer nofollow">${esc(label)} ↗</a>`;
}
export const pill = (label, tone = 'muted', title = '') => `<span class="pill pill-${tone}"${title ? ` title="${esc(title)}"` : ''}>${esc(label)}</span>`;
const TIER_TONE = { premium: 'good', better: 'warn', ordinary: 'muted', unknown: 'muted' };
export const routePill = code => pill(ROUTE_LABELS[code] || code, TIER_TONE[routeTier(code)]);
/**
 * The claimed routes of a plan or a site ({ ct, cu, cm } → code), one pill per route. A label names the network the route runs
 * on; when other carriers are sent over it too, the pill also says whose traffic that is: 三网 · 联通 4837.
 */
function routePills(routes) {
  const users = new Map();
  for (const [key, code] of Object.entries(routes || {})) if (code) users.set(code, [...(users.get(code) || []), key]);
  return [...users].map(([code, keys]) => {
    if (keys.length === 1 && code.startsWith(`${keys[0]}_`)) return routePill(code);
    const who = keys.length === 3 ? '三网' : keys.map(key => CARRIERS[key.toUpperCase()]).join('、');
    return pill(`${who} · ${ROUTE_LABELS[code] || code}`, TIER_TONE[routeTier(code)]);
  });
}
export const unknown = (label = '未核实') => `<span class="unknown">${esc(label)}</span>`;

const SYMBOL = { CNY: '¥', USD: '$', EUR: '€', HKD: 'HK$', JPY: '¥', GBP: '£', SGD: 'S$', KRW: '₩', CAD: 'C$', AUD: 'A$' };
export function money(amount, currency) {
  if (!Number.isFinite(amount)) return '—';
  const digits = amount >= 100 ? 0 : amount >= 10 ? 1 : 2;
  return `${SYMBOL[currency] || ''}${amount.toLocaleString('zh-CN', { maximumFractionDigits: digits, minimumFractionDigits: digits ? Math.min(digits, 2) : 0 })}${SYMBOL[currency] ? '' : ` ${currency}`}`;
}
/** Convert between currencies through the USD-based table. */
export function convert(amount, from, to, fx) {
  const a = fx?.rates?.[from]; const b = fx?.rates?.[to];
  return Number.isFinite(amount) && a > 0 && b > 0 ? amount / a * b : null;
}
export const monthly = plan => plan.price.amount / plan.price.months;
const PERIOD = { 1: '月', 3: '季', 6: '半年', 12: '年', 24: '两年', 36: '三年' };
export const listPrice = plan => `${plan.price.amount.toLocaleString('zh-CN', { maximumFractionDigits: 2 })} ${plan.price.currency} / ${PERIOD[plan.price.months] || `${plan.price.months} 个月`}`;

const BEIJING = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
export function beijingTime(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const parts = Object.fromEntries(BEIJING.formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}
/** China evening peak: 20:00–23:00 Beijing time. */
export function isEveningPeak(value) {
  const date = value instanceof Date ? value : new Date(value);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', hour12: false }).format(date));
  return hour >= 20 && hour < 23;
}
export const dateOnly = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : beijingTime(date).slice(0, 10);
};

const ram = mb => (Number.isFinite(mb) ? (mb >= 1024 ? `${+(mb / 1024).toFixed(1)} GB` : `${mb} MB`) : '—');
/** -1 is a plan sold as unmetered. */
const traffic = gb => (Number.isFinite(gb) ? (gb < 0 ? '不限' : gb >= 1000 ? `${+(gb / 1000).toFixed(1)} TB` : `${gb} GB`) : '—');
const port = mbps => (Number.isFinite(mbps) ? (mbps >= 1000 ? `${+(mbps / 1000).toFixed(1)} Gbps` : `${mbps} Mbps`) : '—');

/** Name over value, in columns. Values are HTML. */
const facts = pairs => `<dl class="facts">${pairs.map(([name, value]) => `<div><dt>${esc(name)}</dt><dd>${value}</dd></div>`).join('')}</dl>`;

// ---------- Catalog ----------

/** `named`: merchants whose name matches the search, offered when none of their plans is listed. */
export function planRows(rows, { currency, fx, withMerchant = true, named = 0 }) {
  if (!rows.length) return `<tr><td colspan="${withMerchant ? 8 : 7}" class="empty">没有符合条件的方案。${named ? ` <button type="button" class="link-btn" data-catalog="merchants">查看匹配的商家（${named}）</button>` : ''}</td></tr>`;
  return rows.map(({ plan, merchant }) => {
    const value = convert(monthly(plan), plan.price.currency, currency, fx);
    const tags = [
      plan.stock === false ? pill('观察时缺货', 'muted') : '', plan.free ? pill('免费额度', 'good') : '', ...routePills(plan.routes),
    ].filter(Boolean).join(' ');
    // A plan read before the date under the list carries its own.
    const sub = [plan.where, plan.read ? `${plan.read} 读取` : ''].filter(Boolean).join(' · ');
    return `<tr>
      ${withMerchant ? `<td class="c-merchant"><button type="button" class="linkish" data-merchant="${esc(merchant.id)}">${esc(merchant.name)}</button><div class="sub">${esc(USES[merchant.use] || '')}</div></td>` : ''}
      <td class="c-plan">${esc(plan.name)}${tags ? ` <span class="tags">${tags}</span>` : ''}${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</td>
      <td class="num spec" data-label="CPU">${Number.isFinite(plan.vcpu) ? `${plan.vcpu} 核` : '—'}</td>
      <td class="num spec" data-label="内存">${ram(plan.ramMB)}</td>
      <td class="num spec" data-label="硬盘">${Number.isFinite(plan.diskGB) ? `${plan.diskGB} GB${plan.disk ? ` <span class="sub-inline">${esc(plan.disk)}</span>` : ''}` : '—'}</td>
      <td class="num spec" data-label="流量 / 月">${traffic(plan.trafficGB)}</td>
      <td class="num spec" data-label="端口">${port(plan.portMbps)}</td>
      <td class="num price"><strong>${plan.free ? '免费' : money(value, currency)}</strong><div class="sub"><span>${esc(listPrice(plan))}</span>${plan.source ? link(plan.source, '官网') : ''}</div></td>
    </tr>`;
  }).join('');
}

/** The regions the filter names one by one; lists of places start with them. */
export const MAIN_REGIONS = ['HK', 'JP', 'SG', 'KR', 'TW', 'US'];
const PLACES = new Intl.DisplayNames('zh-CN', { type: 'region' });
export const placeName = cc => ({ HK: '香港', TW: '台湾', MO: '澳门' })[cc] || PLACES.of(cc);
/** Countries and regions a merchant has sites or plans in. */
export function countries(m) {
  const found = new Set([...(m.locations || []).map(loc => loc.cc), ...m.plans.flatMap(plan => plan.ccs || [])].filter(cc => /^[A-Z]{2}$/.test(cc || '')));
  return [...MAIN_REGIONS.filter(cc => found.has(cc)), ...[...found].filter(cc => !MAIN_REGIONS.includes(cc))];
}
/** Routes a merchant claims for its sites or plans, the premium ones first. */
export function claimedRoutes(m) {
  const codes = new Set([...(m.locations || []), ...m.plans].flatMap(item => Object.values(item.routes || {})));
  return Object.keys(TIER_TONE).flatMap(tier => ROUTE_CODES.filter(code => codes.has(code) && routeTier(code) === tier));
}
/** Aliases that say more than the name does: 搬瓦工 for BandwagonHost, not "DMIT Inc" for DMIT. */
export function otherNames(m) {
  const plain = text => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const name = plain(m.name);
  return (m.aliases || []).filter(alias => !name.includes(plain(alias)) && !plain(alias).includes(name));
}
/** Lowest monthly price among the merchant's paid plans, leaving out the ones seen out of stock; null without one. */
export function lowest(m, currency, fx) {
  const prices = m.plans.filter(plan => !plan.free && plan.stock !== false).map(plan => convert(monthly(plan), plan.price.currency, currency, fx)).filter(Number.isFinite);
  return prices.length ? Math.min(...prices) : null;
}

export function merchantCards(merchants, { counts = {}, reviews = {}, currency, fx }) {
  if (!merchants.length) return '<li class="empty">没有符合条件的商家。</li>';
  return merchants.map(m => {
    const names = countries(m).map(placeName);
    const where = names.length > 4 ? `${names.slice(0, 4).join('、')}等 ${names.length} 地` : names.join('、');
    const claims = claimedRoutes(m);
    const c = counts[m.id] || {}; const r = reviews[m.id];
    const held = [m.plans.length ? `${m.plans.length} 个套餐${m.plans.every(plan => plan.stock === false) ? '（均缺货）' : ''}` : '未收录套餐',
      m.articles?.length ? `${m.articles.length} 篇测评` : '', c.yabs ? `${c.yabs} 份跑分` : '', c.route ? `${c.route} 份线路` : '',
      r?.count ? `${r.count} 条评价 ${r.rating?.toFixed?.(1) ?? r.rating} 分` : ''].filter(Boolean).map(text => `<span>${esc(text)}</span>`).join(' · ');
    const from = lowest(m, currency, fx); const aliases = otherNames(m).slice(0, 2);
    return `<li><button type="button" class="merchant-card" data-merchant="${esc(m.id)}">
      <span class="mc-head"><strong>${esc(m.name)}</strong><span class="sub">${esc(USES[m.use] || '')}</span></span>
      ${aliases.length ? `<span class="sub">${esc(aliases.join(' / '))}</span>` : ''}
      ${where ? `<span class="mc-where">${esc(where)}</span>` : ''}
      ${claims.length ? `<span class="tags">${claims.map(routePill).join(' ')}</span>` : ''}
      <span class="mc-foot"><span class="sub">${held}</span>${from === null ? '' : `<b>${esc(money(from, currency))}<i>/月起</i></b>`}</span>
    </button></li>`;
  }).join('');
}

const PAY = { alipay: '支付宝', wechat: '微信', paypal: 'PayPal', card: '信用卡', crypto: '加密货币', unionpay: '银联' };

/** The dialog of one merchant. The page fills #dlg-plans, #dlg-visitor and #dlg-articles as their data comes in. */
export function merchantDialog(m) {
  // A fact that was not found keeps its row: a missing 实名要求 must not read as "none required".
  const info = [
    ['官网', m.website ? link(m.website, new URL(m.website).hostname) : ''],
    ['用途', esc(USES[m.use] || '')],
    ['退款', esc(m.refund || '')],
    ['支付方式', esc((m.payment || []).map(item => PAY[item] || item).join('、'))],
    ['实名要求', esc(m.kyc || '')],
    ['工单响应', esc(m.support || '')],
  ].map(([name, value]) => [name, value || unknown('—')]);
  const locations = (m.locations || []).map(loc => `<li><span>${esc([loc.city, loc.cc && placeName(loc.cc)].filter(Boolean).join(' · ') || '未标城市')}${loc.dc ? ` <span class="sub-inline">${esc(loc.dc)}</span>` : ''}</span><span>${loc.routes ? routePills(loc.routes).join(' ') : '<span class="faint">未宣称</span>'}${loc.source ? ` ${link(loc.source, '出处')}` : ''}</span></li>`).join('');
  const notes = (m.notes || []).map(note => `<li>${esc(note)}</li>`).join('');
  const incidents = (m.incidents || []).map(item => `<li><span class="sub-inline">${esc(item.date)}</span> ${esc(item.text)} ${link(item.url, '原帖')}</li>`).join('');
  const search = encodeURIComponent(m.aliases?.find(alias => /[一-龥]/.test(alias)) || m.name);
  return `
    <header class="dlg-head">
      <div><h2>${esc(m.name)}</h2><p class="sub">${esc([...(m.aliases || [])].join(' / ') || '—')}</p></div>
      <button type="button" class="ghost" data-close aria-label="关闭">关闭</button>
    </header>
    ${facts(info)}
    ${locations ? `<h3>机房与宣称线路</h3><ul class="loc-list">${locations}</ul>` : ''}
    <h3>套餐</h3>
    <div id="dlg-plans"></div>
    ${notes ? `<h3>说明</h3><ul class="bullets">${notes}</ul>` : ''}
    ${incidents ? `<h3>用户反馈事件</h3><ul class="bullets">${incidents}</ul>` : ''}
    <h3>访客数据</h3>
    <div id="dlg-visitor"><p class="muted small">读取中…</p></div>
    <h3>第三方测评</h3>
    <div id="dlg-articles"></div>
    <p class="small">搜索：${link(`https://www.nodeseek.com/search?q=${search}`, 'NodeSeek')} · ${link(`https://lowendtalk.com/search?Search=${encodeURIComponent(m.name)}`, 'LowEndTalk')} · ${link(`https://www.v2ex.com/go/vps`, 'V2EX VPS 节点')}</p>`;
}

/** The start of a list in the dialog, with a button for the rest of it. */
function opening(name, list, size, full, unit) {
  const rest = !full && list.length > size;
  return { part: rest ? list.slice(0, size) : list, more: rest ? `<button type="button" class="link-btn" data-full="${name}">显示全部 ${list.length} ${unit}</button>` : '' };
}

/** The merchant's own order, with the plans seen out of stock at the end. */
export function dialogPlans(m, { currency, fx, full }) {
  if (!m.plans.length) return '<p class="muted small">没有收录套餐，原因见说明。</p>';
  const plans = [...m.plans].sort((a, b) => (a.stock === false) - (b.stock === false));
  const { part, more } = opening('plans', plans, 12, full, '个套餐');
  return `<div class="table-wrap"><table class="vps-table compact stack plans plans-own"><thead><tr><th>方案</th><th class="num">CPU</th><th class="num">内存</th><th class="num">硬盘</th><th class="num">流量 / 月</th><th class="num">端口</th><th class="num">月价</th></tr></thead><tbody>${planRows(part.map(plan => ({ plan, merchant: m })), { currency, fx, withMerchant: false })}</tbody></table></div>${more}`;
}

export function dialogArticles(m, { full }) {
  const { part, more } = opening('articles', m.articles, 8, full, '篇');
  const items = [...(m.reviewSites || []).map(site => `<li>${link(site.url, `${site.name} 商家页`)}</li>`),
    ...part.map(item => `<li>${link(item.url, item.title)} <span class="sub-inline">${esc([item.site, articleDate(item)].filter(Boolean).join(' · '))}</span></li>`)];
  return items.length ? `<ul class="bullets">${items.join('')}</ul>${more}` : '<p class="muted small">没有收录第三方测评。</p>';
}

/**
 * Visitor data block inside the merchant dialog. results holds the newest `sample` records of both kinds, so the totals
 * come from counts (the numbers on the merchant card) and the text says when the details cover only the sample.
 */
export function visitorBlock({ results, counts, sample, reviews, reviewsError, error }) {
  if (error) return `<p class="muted small">${esc(error)}</p>`;
  const yabs = (results || []).filter(item => item.kind === 'yabs');
  const routes = (results || []).filter(item => item.kind === 'route');
  const full = (results || []).length >= sample;
  const amount = (seen, total) => {
    if (total > seen) return `共 ${total} 份，最近 ${sample} 条记录里${seen ? `有 ${seen} 份` : '没有'}`;
    return full && !Number.isFinite(total) ? `最近 ${sample} 条记录里${seen ? `有 ${seen} 份` : '没有'}` : seen ? `${seen} 份` : '暂无';
  };
  const tally = new Map();
  for (const report of routes) for (const item of report.results || []) {
    const key = `${item.carrier}|${item.code}`;
    tally.set(key, (tally.get(key) || 0) + 1);
  }
  const routeSummary = [...tally].sort((a, b) => b[1] - a[1]).map(([key, n]) => `${routePill(key.split('|')[1])} <span class="sub-inline">×${n}</span>`).join(' ');
  const parts = [];
  const latestRoutes = routes.slice(0, 3).map(item => `<a href="#r=${esc(item.id)}">${esc([item.location || item.plan, dateOnly(item.created)].filter(Boolean).join(' · ') || item.id)}</a>`).join('；');
  parts.push(`<p class="small"><strong>访客线路报告</strong>：${amount(routes.length, counts?.route)}${routes.length ? ` · ${routeSummary}<br><span class="sub-inline">最近：</span>${latestRoutes}` : ''}</p>`);
  parts.push(`<p class="small"><strong>访客跑分</strong>：${yabs.length ? yabs.slice(0, 5).map(item => `<a href="#r=${esc(item.id)}">${esc(item.location || item.plan || item.id)}</a> <span class="sub-inline">${esc(item.geekbench ? `GB${item.geekbench.version} ${item.geekbench.single}/${item.geekbench.multi}` : '无 Geekbench')}</span>`).join('；') : amount(0, counts?.yabs)}</p>`);
  if (reviewsError) parts.push(`<p class="small"><strong>访客评价</strong>：${esc(reviewsError)}</p>`);
  else if (reviews?.count) parts.push(`<p class="small"><strong>访客评价</strong>：${reviews.count} 条，平均 ${esc(Number(reviews.rating).toFixed(1))} 分 · <a href="#reviews" data-review-merchant>查看</a></p>`);
  else parts.push('<p class="small"><strong>访客评价</strong>：暂无 · <a href="#reviews" data-review-merchant>写第一条</a></p>');
  return parts.join('');
}

// ---------- Bench ----------

/** "Intel(R) Xeon(R) CPU E5-2697 v2 @ 2.70GHz" → "Intel Xeon E5-2697 v2". Lists name the chip; the result page keeps the full text. */
const chip = model => model.replace(/\((R|TM)\)/gi, '').replace(/^(Intel\b.*?)\s+CPU\b/i, '$1').replace(/\s+@.*$/, '')
  .replace(/(\s+\d+-Core)?\s+Processor$/i, '').replace(/\s+/g, ' ').trim();

export function benchRows(items, merchantName) {
  if (!items.length) return '<tr><td colspan="8" class="empty">还没有跑分。</td></tr>';
  return items.map(item => `<tr>
    <td class="b-date"><a href="#r=${esc(item.id)}">${esc(dateOnly(item.created))}</a></td>
    <td class="b-who">${item.merchant ? `<strong>${esc(merchantName(item.merchant))}</strong>` : unknown('未标')}<div class="sub">${esc([item.location, item.plan].filter(Boolean).join(' · '))}</div></td>
    <td>${esc(item.cpu?.model ? chip(item.cpu.model) : '—')}<div class="sub">${esc([item.cpu?.cores ? `${item.cpu.cores} 核` : '', item.vm].filter(Boolean).join(' · '))}</div></td>
    <td class="num" data-label="内存">${formatMiB(item.ramMiB)}</td>
    <td class="num" data-label="Geekbench 单 / 多">${item.geekbench ? `${esc(item.geekbench.single ?? '—')} / ${esc(item.geekbench.multi ?? '—')}<div class="sub">GB${esc(item.geekbench.version)}</div>` : '—'}</td>
    <td class="num" data-label="4K 随机读写">${item.fio4k ? `${formatIops(item.fio4k.iops)} IOPS<div class="sub">${formatKBps(item.fio4k.kbps)}</div>` : '—'}</td>
    <td class="num" data-label="iperf 发 / 收（中位数）">${item.iperf ? `<span>${formatMbps(item.iperf.send)} /</span> <span>${formatMbps(item.iperf.recv)}</span>` : '—'}</td>
    <td data-label="网络">${esc(item.network?.isp || '—')}<div class="sub">${esc(item.network?.country || '')}</div></td>
  </tr>`).join('');
}

const yesNo = value => (value === true ? '是' : value === false ? '否' : '未知');
/** One headline number of a YABS run, with how it stands against the recent runs here. */
function figure(label, value, result, reason) {
  let note = '';
  // Nothing to compare with: the reason is given once under the figures.
  if (!reason) {
    const pct = Number.isFinite(result?.ratio) ? Math.round((result.ratio - 1) * 100) : null;
    note = pct === null ? '满 5 份同类跑分后显示对比' : pct === 0 ? `与本站近期中位数持平（${result.n} 份）`
      : `比本站近期中位数<b class="${pct > 0 ? 'v-great' : 'v-warn'}">${pct > 0 ? '高' : '低'} ${Math.abs(pct)}%</b>（${result.n} 份）`;
  }
  return `<div><span>${label}</span><strong>${value}</strong>${note ? `<span class="sub-inline">${note}</span>` : ''}</div>`;
}

/** "Record id · submitted at · merchant · location · plan" line for a stored result. */
export function recordMeta(meta, merchantName = id => id) {
  if (!meta?.id) return '';
  return `<p class="sub">记录 ${esc(meta.id)} · ${esc(beijingTime(meta.created))}（北京时间）提交 · ${meta.merchant ? esc(merchantName(meta.merchant)) : '未标商家'}${meta.location ? ` · ${esc(meta.location)}` : ''}${meta.plan ? ` · ${esc(meta.plan)}` : ''}</p>`;
}

/** Full YABS view. comparisons: { single, multi, iops4k } from compareToRecent. */
export function benchDetail(data, { meta = {}, comparisons = {}, merchantName = id => id } = {}) {
  // The newest Geekbench version leads (the comparison uses it too); any other version is listed under it.
  const [gb, ...older] = [...(data.geekbench || [])].sort((a, b) => (b.version || 0) - (a.version || 0));
  const fio = data.fio || []; const iperf = data.iperf || [];
  const fio4k = fio.find(item => String(item.bs).toLowerCase() === '4k');
  // Still reading, read failed, backend missing, or too few runs for any of the figures.
  const compared = [comparisons.single, comparisons.multi, comparisons.iops4k].some(item => Number.isFinite(item?.ratio));
  const reason = comparisons.unavailable || (compared ? '' : '满 5 份同类跑分后显示与本站近期中位数的对比。');
  const figures = [
    gb ? figure(`Geekbench ${esc(gb.version ?? '?')} 单核`, esc(gb.single ?? '—'), comparisons.single, reason) : '',
    gb ? figure(`Geekbench ${esc(gb.version ?? '?')} 多核`, esc(gb.multi ?? '—'), comparisons.multi, reason) : '',
    fio4k ? figure('4K 随机读写合计', `${formatIops(fio4k.total.iops)} <small>IOPS</small>`, comparisons.iops4k, reason) : '',
  ].join('');
  const list = [
    gb?.url ? link(gb.url, `Geekbench ${gb.version ?? '?'} 详情`) : '',
    ...older.map(item => `Geekbench ${esc(item.version ?? '?')}：单核 ${esc(item.single ?? '—')} · 多核 ${esc(item.multi ?? '—')}${item.url ? ` ${link(item.url, '详情')}` : ''}`),
    gb ? '' : '未运行 Geekbench。', figures && reason ? esc(reason) : '',
  ].filter(Boolean);
  const mib = kib => (Number.isFinite(kib) ? formatMiB(kib / 1024) : '—');
  const speed = value => (value === null ? '<span class="faint">忙或失败</span>' : formatMbps(value));
  return `${recordMeta(meta, merchantName)}
    ${figures ? `<div class="figures">${figures}</div>` : ''}
    ${list.map(item => `<p class="sub">${item}</p>`).join('')}
    ${facts([
    ['CPU', `${esc(data.cpu?.model || '—')}<div class="sub">${esc([data.cpu?.cores ? `${data.cpu.cores} 核` : '', data.cpu?.freq].filter(Boolean).join(' · '))}</div><div class="sub">AES-NI ${yesNo(data.cpu?.aes)} · 虚拟化指令 ${yesNo(data.cpu?.virt)}</div>`],
    ['内存 / 交换', `${mib(data.mem?.ramKiB)} / ${mib(data.mem?.swapKiB)}`],
    ['磁盘', Number.isFinite(data.mem?.diskKB) ? `${(data.mem.diskKB / 1048576).toFixed(1)} GiB` : '—'],
    ['系统', `${esc([data.os?.distro, data.os?.kernel, data.os?.arch].filter(Boolean).join(' · ') || '—')}<div class="sub">虚拟化 ${esc(data.os?.vm || '未知')} · IPv4 ${yesNo(data.net?.ipv4)} · IPv6 ${yesNo(data.net?.ipv6)}</div>`],
    ['网络', `${esc([data.network?.isp, data.network?.asn].filter(Boolean).join(' · ') || '—')}<div class="sub">${esc([data.network?.city, data.network?.region, data.network?.country].filter(Boolean).join(', '))}</div>`],
    ['YABS', `${esc(data.version || '—')}<div class="sub">${[formatYabsTime(data.time) ? `${esc(formatYabsTime(data.time))}（VPS 本地时间）` : '', Number.isFinite(data.runtimeSec) ? `用时 ${Math.round(data.runtimeSec / 60)} 分钟` : ''].filter(Boolean).join(' · ')}</div>`],
  ])}
    <div class="two-col">
      <div><h3>磁盘（fio，读写混合）</h3>
      ${fio.length ? `<div class="table-wrap"><table class="vps-table compact"><thead><tr><th>块大小</th><th class="num">读</th><th class="num">写</th><th class="num">合计</th></tr></thead><tbody>${fio.map(item => `<tr><td>${esc(item.bs || '—')}</td>${['read', 'write', 'total'].map(key => `<td class="num">${formatKBps(item[key].kbps)}<div class="sub">${formatIops(item[key].iops)} IOPS</div></td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<p class="muted small">未运行磁盘测试。</p>'}</div>
      <div><h3>网络（iperf3）</h3>
      ${iperf.length ? `<div class="table-wrap"><table class="vps-table compact"><thead><tr><th>节点</th><th class="num">发送</th><th class="num">接收</th><th class="num">延迟</th></tr></thead><tbody>${iperf.map(item => `<tr><td>${esc(item.provider || '—')}<div class="sub">${esc([item.loc, item.mode].filter(Boolean).join(' · '))}</div></td><td class="num">${speed(item.sendMbps)}</td><td class="num">${speed(item.recvMbps)}</td><td class="num">${Number.isFinite(item.latencyMs) ? `${item.latencyMs} ms` : '—'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted small">未运行 iperf。</p>'}</div>
    </div>`;
}

// ---------- Routes ----------

export function routeResultRows(results) {
  return results.map(item => `<tr>
    <td class="r-city">${esc(cityName(item.city) || '—')}${item.familyLabel ? ` <span class="sub-inline">${esc(item.familyLabel)}</span>` : ''}</td>
    <td class="r-carrier">${esc(CARRIERS[item.carrier] || '未识别')}</td>
    <td class="r-route">${item.code ? routePill(item.code) : unknown('无法判断')}</td>
    <td data-label="可信度">${esc(CONFIDENCE_LABELS[item.confidence] || '—')}</td>
    <td class="r-path" data-label="AS 路径（境外 → 国内）"><span class="mono">${esc((item.asPath || []).join(' → ') || '—')}</span></td>
    <td class="num" data-label="应答跳数">${Number.isFinite(item.hopCount) ? item.hopCount : '—'}</td>
  </tr>${item.notes?.length ? `<tr class="note-row"><td colspan="6">${esc(item.notes.join('；'))}</td></tr>` : ''}`).join('');
}

/** Hop list with masked addresses, overseas → China. */
export function hopList(rows) {
  return `<ol class="hops">${rows.map(row => {
    const hosts = row.filter(host => host.ip || host.asn);
    if (!hosts.length) return '<li class="faint">*</li>';
    return `<li>${hosts.map(host => `<span class="mono">${esc(host.ip ? maskIP(host.ip) : '—')}</span>${host.backbone ? ` <span class="sub-inline">AS${host.backbone}${host.family ? ` ${esc(CARRIERS[host.family])}` : ''}</span>` : host.asn ? ` <span class="sub-inline">AS${host.asn}</span>` : ''}`).join('<br>')}</li>`;
  }).join('')}</ol>`;
}

/** The route types of each carrier side by side, best first. */
export function routeReference() {
  const groups = {
    CT: [
      ['ct_cn2_gia', 'AS4809', '去回程都在 CN2 上，进入国内后不经 163 骨干。'],
      ['ct_ctgnet', 'AS23764', '中国电信国际骨干 CTGNet。'],
      ['ct_cn2_gt', 'AS4809 → AS4134', '国际段走 CN2，进入国内后转 163 骨干。'],
      ['ct_163', 'AS4134', '电信普通国际线路，晚高峰常拥堵。'],
    ],
    CU: [
      ['cu_9929', 'AS9929', '联通工业互联网骨干（CUII）。'],
      ['cu_cug', 'AS10099', '联通国际（China Unicom Global）。'],
      ['cu_4837', 'AS4837', '联通普通骨干 China169。'],
    ],
    CM: [
      ['cm_cmin2', 'AS58807', '移动国际 CMIN2。'],
      ['cm_cmi', 'AS58453', '移动国际 CMI。'],
      ['cm_cmnet', 'AS9808', '移动国内骨干，常见于移动省网或直连。'],
    ],
  };
  return Object.entries(groups).map(([carrier, rows]) => `<section><h3>${CARRIERS[carrier]}</h3><ul>${rows.map(([code, as, text]) => `<li>${routePill(code)}<span class="mono">${esc(as)}</span><p>${esc(text)}</p></li>`).join('')}</ul></section>`).join('');
}

/** Globalping ping results table. */
const ms = value => Number(value).toFixed(1);

export function pingRows(measurement) {
  const results = measurement?.results || [];
  if (!results.length) return '<tr><td colspan="6" class="empty">等待探针返回…</td></tr>';
  return results.map(entry => {
    const probe = entry.probe || {}; const result = entry.result || {}; const stats = result.stats || {};
    const carrier = CARRIERS[carrierOfAsn(probe.asn, probe.network)] || '运营商未知';
    const status = result.status === 'in-progress' ? '<span class="faint">测量中…</span>' : result.status === 'failed' ? `<span class="faint">失败${result.rawOutput ? `：${esc(String(result.rawOutput).split('\n')[0].slice(0, 80))}` : ''}</span>` : '';
    const loss = Number(stats.loss);
    const timings = (result.timings || []).map(item => Number(item.rtt)).filter(Number.isFinite);
    const avg = timings.length ? timings.reduce((a, b) => a + b, 0) / timings.length : null;
    const jitter = timings.length > 1 ? Math.sqrt(timings.reduce((sum, value) => sum + (value - avg) ** 2, 0) / (timings.length - 1)) : null;
    return `<tr>
      <td><strong>${esc(carrier)}</strong> ${esc([probe.city, probe.state].filter(Boolean).join(' · ') || '—')}<div class="sub">AS${esc(probe.asn ?? '?')} ${esc(probe.network || '')}</div></td>
      <td class="num" data-label="丢包">${status || (Number.isFinite(loss) ? `<span class="${loss >= 10 ? 'l-bad' : loss > 0 ? 'l-warn' : ''}">${Math.round(loss * 10) / 10}%</span>` : '—')}</td>
      <td class="num" data-label="平均">${Number.isFinite(stats.avg) ? `${ms(stats.avg)} ms` : '—'}</td>
      <td class="num" data-label="最低 / 最高">${Number.isFinite(stats.min) && Number.isFinite(stats.max) ? `${ms(stats.min)} / ${ms(stats.max)}` : '—'}</td>
      <td class="num" data-label="抖动">${Number.isFinite(jitter) ? `${jitter.toFixed(1)} ms` : '—'}</td>
      <td class="num" data-label="收到 / 发出">${Number.isFinite(stats.total) ? `${stats.rcv ?? '—'} / ${stats.total}` : '—'}</td>
    </tr>`;
  }).join('');
}

// ---------- Reviews and feeds ----------

const SCORE_NAMES = { network: '网络', stability: '稳定', performance: '性能', support: '售后', value: '性价比' };
/** Five stars filled to the exact value, so 4.5 does not round up to a full row. */
const stars = n => (Number.isFinite(n) ? `<span class="stars" role="img" aria-label="${+n.toFixed(1)} 分" style="--n:${n}"></span>` : '');

export function reviewSummary(data, merchantName) {
  if (!data?.count) return `<p class="muted small">${esc(merchantName)}还没有已公开的访客评价。</p>`;
  const rating = Number(data.rating);
  const rows = Object.entries(SCORE_NAMES).map(([key, label]) => {
    const n = data.scores?.[key]; const known = Number.isFinite(n);
    return `<li><span>${label}</span><i class="bar"${known ? ` style="--n:${n}"` : ''}></i><b>${known ? n.toFixed(1) : '—'}</b></li>`;
  }).join('');
  return `<div class="rv-score"><div><strong>${rating.toFixed(1)}</strong>${stars(rating)}<span class="sub">${data.count} 条评价</span></div><ul>${rows}</ul></div>`;
}

/** The most reviewed merchants, as buttons that filter the list. */
export function reviewTop(summary, merchantName) {
  const top = Object.entries(summary).sort((a, b) => b[1].count - a[1].count).slice(0, 8);
  if (!top.length) return '<p class="muted small">还没有已公开的访客评价。</p>';
  return `<ul class="rv-top">${top.map(([id, item]) => `<li><button type="button" data-review-pick="${esc(id)}"><strong>${esc(merchantName(id))}</strong><i class="stars" aria-hidden="true"></i><span>${Number(item.rating).toFixed(1)} · ${item.count} 条</span></button></li>`).join('')}</ul>`;
}

export function reviewItems(reviews, merchantName) {
  if (!reviews?.length) return '';
  return `<ul class="review-list">${reviews.map(item => {
    const scores = Object.entries(SCORE_NAMES).filter(([key]) => Number.isFinite(item.scores?.[key])).map(([key, label]) => `<span>${label} <b>${item.scores[key]}</b></span>`).join('');
    const report = safeUrl(item.reportUrl);
    const setup = [item.plan, item.location, Number.isFinite(item.months) ? `用了 ${item.months} 个月` : null].filter(Boolean).join(' · ');
    return `<li>
      <p class="rv-head"><strong>${esc(merchantName(item.merchant))}</strong>${stars(item.rating)}<span class="sub">${esc(dateOnly(item.created))}</span></p>
      ${setup ? `<p class="sub">${esc(setup)}</p>` : ''}
      <p class="review-body">${esc(item.body)}</p>
      ${scores || report ? `<p class="rv-parts">${scores}${report ? link(report, '测试报告') : ''}</p>` : ''}
    </li>`;
  }).join('')}</ul>`;
}

/** Dates worked out from a post's number are only good to the month. */
const articleDate = item => (item.date ? `${item.approx ? '约 ' : ''}${item.date}` : '');
/** The sources of the collected reviews with how many each has among `items`. */
export function siteChips(sites, items, picked) {
  const chip = (site, label, count) => `<button type="button" class="nb-chip" data-site="${esc(site)}" aria-pressed="${site === picked}"${count || site === picked ? '' : ' disabled'}>${esc(label)}<span>${count}</span></button>`;
  return chip('', '全部', items.length) + sites.map(site => chip(site, site, items.filter(item => item.site === site).length)).join('');
}
const namedMerchants = merchants => merchants.slice(0, 3).map(m => ` <button type="button" class="linkish small" data-merchant="${esc(m.id)}">${esc(m.name)}</button>`).join('');
export function articleItems(items) {
  if (!items.length) return '<li class="empty">没有符合条件的测评。</li>';
  return items.map(item => `<li><span class="feed-src">${esc(item.site)}</span><p>${link(item.url, item.title)}${namedMerchants(item.merchants)}</p><span class="feed-time">${esc(articleDate(item))}</span></li>`).join('');
}

const SOURCE_NAMES = { let: 'LowEndTalk', nodeseek: 'NodeSeek', v2ex: 'V2EX', meowvps: 'MeowVPS' };
/** "12-26 16:34" for this year's posts, the date for older ones. Beijing time. */
const postTime = iso => { const text = beijingTime(iso); return text.slice(0, 4) === beijingTime(new Date()).slice(0, 4) ? text.slice(5) : text.slice(0, 10); };
export function feedItems(items, matcher) {
  if (!items.length) return '<li class="empty">没有符合条件的动态。</li>';
  return items.map(item => `<li><span class="feed-src">${esc(SOURCE_NAMES[item.source] || item.source)}</span><p>${link(item.url, item.title)}${namedMerchants(matcher(item.title))}</p><span class="feed-time">${esc(item.published ? postTime(item.published) : '')}</span></li>`).join('');
}
export const feedSourceNames = SOURCE_NAMES;
export const carrierOf = carrierOfCode;

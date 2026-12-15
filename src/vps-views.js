/**
 * VPS page: HTML builders. Every dynamic value goes through esc(); links only accept https (or the page's own hash).
 */
import { esc, maskIP } from './util.js';
import { USES } from './vps-catalog.js';
import { CARRIERS, ROUTE_LABELS, CONFIDENCE_LABELS, routeTier, carrierOfCode, carrierOfAsn, cityName } from './vps-route.js';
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
const traffic = gb => (Number.isFinite(gb) ? (gb >= 1000 ? `${+(gb / 1000).toFixed(1)} TB` : `${gb} GB`) : unknown('未标'));
const port = mbps => (Number.isFinite(mbps) ? (mbps >= 1000 ? `${+(mbps / 1000).toFixed(1)} Gbps` : `${mbps} Mbps`) : unknown('未标'));

// ---------- Catalog ----------

export function planRows(rows, { currency, fx, withMerchant = true }) {
  if (!rows.length) return `<tr><td colspan="${withMerchant ? 9 : 8}" class="empty">没有符合条件的方案。</td></tr>`;
  return rows.map(({ plan, merchant }) => {
    const value = convert(monthly(plan), plan.price.currency, currency, fx);
    const routes = Object.values(plan.routes || {});
    return `<tr>
      ${withMerchant ? `<td class="c-merchant"><button type="button" class="linkish" data-merchant="${esc(merchant.id)}">${esc(merchant.name)}</button><div class="sub">${esc(USES[merchant.use] || '')}</div></td>` : ''}
      <td class="c-plan">${esc(plan.name)}${plan.stock === false ? ` ${pill('观察时缺货', 'muted')}` : ''}${plan.free ? ` ${pill('免费额度', 'good')}` : ''}<div class="sub">${plan.where ? esc(plan.where) : unknown('机房未标')}</div></td>
      <td class="num price"><strong>${plan.free ? '免费' : money(value, currency)}</strong><div class="sub">${esc(listPrice(plan))}${plan.source ? ` · ${link(plan.source, '官网')}` : ''}</div></td>
      <td class="num spec" data-label="CPU">${Number.isFinite(plan.vcpu) ? `${plan.vcpu} 核` : unknown('未标')}</td>
      <td class="num spec" data-label="内存">${ram(plan.ramMB)}</td>
      <td class="num spec" data-label="硬盘">${Number.isFinite(plan.diskGB) ? `${plan.diskGB} GB${plan.disk ? ` <span class="sub-inline">${esc(plan.disk)}</span>` : ''}` : unknown('未标')}</td>
      <td class="num spec" data-label="流量">${traffic(plan.trafficGB)}</td>
      <td class="num spec" data-label="端口">${port(plan.portMbps)}</td>
      <td class="c-routes">${routes.length ? routes.map(routePill).join(' ') : '<span class="faint">—</span>'}</td>
    </tr>`;
  }).join('');
}

export function merchantCards(merchants, { counts = {}, reviews = {} }) {
  return merchants.map(m => {
    const claims = [...new Set((m.locations || []).flatMap(loc => Object.values(loc.routes || {})))];
    const c = counts[m.id] || {}; const r = reviews[m.id];
    const visitor = [c.yabs ? `${c.yabs} 份跑分` : '', c.route ? `${c.route} 份线路` : '', r?.count ? `${r.count} 条评价 · ${r.rating?.toFixed?.(1) ?? r.rating} 分` : ''].filter(Boolean);
    return `<li><button type="button" class="merchant-card" data-merchant="${esc(m.id)}">
      <span class="mc-head"><strong>${esc(m.name)}</strong><span class="sub">${esc(USES[m.use] || '')}${m.aliases?.length ? ` · ${esc(m.aliases.slice(0, 2).join(' / '))}` : ''}</span></span>
      <span class="mc-routes">${claims.length ? claims.map(routePill).join(' ') : '<span class="faint">未宣称优化线路</span>'}</span>
      <span class="sub">${m.plans.length ? `${m.plans.length} 个方案` : '未收录方案'}${visitor.length ? ` · ${esc(visitor.join(' · '))}` : ''}</span>
    </button></li>`;
  }).join('');
}

const PAY = { alipay: '支付宝', wechat: '微信', paypal: 'PayPal', card: '信用卡', crypto: '加密货币', unionpay: '银联' };

export function merchantDialog(m, { currency, fx, visitor }) {
  const info = [
    ['官网', m.website ? link(m.website, new URL(m.website).hostname) : unknown()],
    ['用途', esc(USES[m.use] || '—')],
    ['退款', m.refund ? esc(m.refund) : unknown()],
    ['支付方式', m.payment?.length ? esc(m.payment.map(item => PAY[item] || item).join('、')) : unknown()],
    ['实名要求', m.kyc ? esc(m.kyc) : unknown()],
    ['工单响应', m.support ? esc(m.support) : unknown()],
  ];
  const locations = (m.locations || []).map(loc => `<li><span>${esc([loc.city, loc.cc].filter(Boolean).join(' · ') || '未标城市')}${loc.dc ? ` <span class="sub-inline">${esc(loc.dc)}</span>` : ''}</span><span>${loc.routes ? Object.values(loc.routes).map(routePill).join(' ') : '<span class="faint">未宣称</span>'}${loc.source ? ` ${link(loc.source, '出处')}` : ''}</span></li>`).join('');
  const plans = m.plans.length
    ? `<div class="table-wrap"><table class="vps-table compact plans plans-own"><thead><tr><th>方案</th><th class="num">月价</th><th class="num">CPU</th><th class="num">内存</th><th class="num">硬盘</th><th class="num">流量</th><th class="num">端口</th><th>线路标注</th></tr></thead><tbody>${planRows(m.plans.map(plan => ({ plan, merchant: m })), { currency, fx, withMerchant: false })}</tbody></table></div>`
    : '<p class="muted small">没有收录到可核实的方案价格。</p>';
  const notes = (m.notes || []).map(note => `<li>${esc(note)}</li>`).join('');
  const incidents = (m.incidents || []).map(item => `<li><span class="sub-inline">${esc(item.date)}</span> ${esc(item.text)} ${link(item.url, '原帖')}</li>`).join('');
  const links = [...(m.reviewSites || []).map(site => `<li>${link(site.url, `${site.name} 商家页`)}</li>`),
    ...(m.links || []).map(item => `<li>${link(item.url, item.title || item.site)} <span class="sub-inline">${esc([item.site, item.date].filter(Boolean).join(' · '))}</span></li>`)].join('');
  const search = encodeURIComponent(m.aliases?.find(alias => /[一-龥]/.test(alias)) || m.name);
  return `
    <header class="dlg-head">
      <div><h2>${esc(m.name)}</h2><p class="sub">${esc([...(m.aliases || [])].join(' / ') || '—')}</p></div>
      <button type="button" class="ghost" data-close aria-label="关闭">关闭</button>
    </header>
    <dl class="kv">${info.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>
    <h3>官方宣称线路</h3>
    ${locations ? `<ul class="loc-list">${locations}</ul>` : '<p class="muted small">没有读到机房与线路信息。</p>'}
    <p class="muted small">宣称不等于实测；下方“访客线路报告”与“线路”页的追踪结果才是实际路径。</p>
    <h3>方案</h3>${plans}
    ${notes ? `<h3>说明</h3><ul class="bullets">${notes}</ul>` : ''}
    ${incidents ? `<h3>用户反馈事件</h3><ul class="bullets">${incidents}</ul>` : ''}
    <h3>访客数据</h3>
    <div id="dlg-visitor">${visitor || '<p class="muted small">读取中…</p>'}</div>
    <h3>社区与第三方测评</h3>
    ${links ? `<ul class="bullets">${links}</ul>` : '<p class="muted small">暂未收录。</p>'}
    <p class="small">搜索：${link(`https://www.nodeseek.com/search?q=${search}`, 'NodeSeek')} · ${link(`https://lowendtalk.com/search?Search=${encodeURIComponent(m.name)}`, 'LowEndTalk')} · ${link(`https://www.v2ex.com/go/vps`, 'V2EX VPS 节点')}</p>`;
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

export function benchRows(items, merchantName) {
  if (!items.length) return '<tr><td colspan="8" class="empty">还没有跑分。</td></tr>';
  return items.map(item => `<tr>
    <td><a href="#r=${esc(item.id)}">${esc(dateOnly(item.created))}</a></td>
    <td>${item.merchant ? esc(merchantName(item.merchant)) : unknown('未标')}<div class="sub">${esc([item.location, item.plan].filter(Boolean).join(' · ') || '—')}</div></td>
    <td>${esc(item.cpu?.model || '—')}<div class="sub">${item.cpu?.cores ? `${item.cpu.cores} 核` : ''}${item.vm ? ` · ${esc(item.vm)}` : ''}</div></td>
    <td class="num">${formatMiB(item.ramMiB)}</td>
    <td class="num">${item.geekbench ? `${esc(item.geekbench.single ?? '—')} / ${esc(item.geekbench.multi ?? '—')}<div class="sub">GB${esc(item.geekbench.version)}</div>` : '—'}</td>
    <td class="num">${item.fio4k ? `${formatIops(item.fio4k.iops)} IOPS<div class="sub">${formatKBps(item.fio4k.kbps)}</div>` : '—'}</td>
    <td class="num">${item.iperf ? `${formatMbps(item.iperf.send)} / ${formatMbps(item.iperf.recv)}` : '—'}</td>
    <td>${esc(item.network?.isp || '—')}<div class="sub">${esc(item.network?.country || '')}</div></td>
  </tr>`).join('');
}

const yesNo = value => (value === true ? '是' : value === false ? '否' : '未知');
const cmp = (label, result, unavailable = '', higherIsBetter = true) => {
  // No recent results to compare with (still reading, read failed, backend missing): say so, not "0 samples".
  if (unavailable) return `<span class="sub-inline">${esc(label)}：${esc(unavailable)}</span>`;
  if (!result || result.ratio === null) return `<span class="sub-inline">${esc(label)}：样本 ${result?.n ?? 0} 份，少于 5 份不比较</span>`;
  const pct = Math.round((result.ratio - 1) * 100);
  const good = higherIsBetter ? pct >= 0 : pct <= 0;
  return `<span class="sub-inline">${esc(label)}：${pct >= 0 ? '高于' : '低于'}本站近期中位数 ${Math.abs(pct)}%（${result.n} 份）</span> ${pill(good ? '较好' : '较弱', good ? 'good' : 'warn')}`;
};

/** "Record id · submitted at · merchant · location · plan" line for a stored result. */
export function recordMeta(meta, merchantName = id => id) {
  if (!meta?.id) return '';
  return `<p class="sub">记录 ${esc(meta.id)} · ${esc(beijingTime(meta.created))}（北京时间）提交 · ${meta.merchant ? esc(merchantName(meta.merchant)) : '未标商家'}${meta.location ? ` · ${esc(meta.location)}` : ''}${meta.plan ? ` · ${esc(meta.plan)}` : ''}</p>`;
}

/** Full YABS view. comparisons: { single, multi, iops4k } from compareToRecent. */
export function benchDetail(data, { meta = {}, comparisons = {}, merchantName = id => id } = {}) {
  const gb = data.geekbench || []; const fio = data.fio || []; const iperf = data.iperf || [];
  return `${recordMeta(meta, merchantName)}
    <dl class="kv">
      <dt>CPU</dt><dd>${esc(data.cpu?.model || '—')}${data.cpu?.cores ? ` · ${data.cpu.cores} 核` : ''}${data.cpu?.freq ? ` · ${esc(data.cpu.freq)}` : ''}<div class="sub">AES-NI ${yesNo(data.cpu?.aes)} · 虚拟化指令 ${yesNo(data.cpu?.virt)}</div></dd>
      <dt>内存 / 交换</dt><dd>${Number.isFinite(data.mem?.ramKiB) ? formatMiB(data.mem.ramKiB / 1024) : '—'} / ${Number.isFinite(data.mem?.swapKiB) ? formatMiB(data.mem.swapKiB / 1024) : '—'}</dd>
      <dt>磁盘</dt><dd>${Number.isFinite(data.mem?.diskKB) ? `${(data.mem.diskKB / 1048576).toFixed(1)} GiB` : '—'}</dd>
      <dt>系统</dt><dd>${esc([data.os?.distro, data.os?.kernel, data.os?.arch].filter(Boolean).join(' · ') || '—')}<div class="sub">虚拟化 ${esc(data.os?.vm || '未知')} · IPv4 ${yesNo(data.net?.ipv4)} · IPv6 ${yesNo(data.net?.ipv6)}</div></dd>
      <dt>网络</dt><dd>${esc([data.network?.isp, data.network?.asn].filter(Boolean).join(' · ') || '—')}<div class="sub">${esc([data.network?.city, data.network?.region, data.network?.country].filter(Boolean).join(', '))}</div></dd>
      <dt>YABS</dt><dd>${esc(data.version || '—')}${formatYabsTime(data.time) ? ` · ${esc(formatYabsTime(data.time))}（VPS 本地时间）` : ''}${Number.isFinite(data.runtimeSec) ? ` · 用时 ${Math.round(data.runtimeSec / 60)} 分钟` : ''}</dd>
    </dl>
    <h3>Geekbench</h3>
    ${gb.length ? `<ul class="bullets">${gb.map(item => `<li>GB${esc(item.version ?? '?')}：单核 <strong>${esc(item.single ?? '—')}</strong> · 多核 <strong>${esc(item.multi ?? '—')}</strong>${item.url ? ` · ${link(item.url, '详情')}` : ''}</li>`).join('')}</ul>
      <p>${cmp('单核', comparisons.single, comparisons.unavailable)}</p><p>${cmp('多核', comparisons.multi, comparisons.unavailable)}</p>` : '<p class="muted small">未运行 Geekbench。</p>'}
    <h3>磁盘（fio，读写混合）</h3>
    ${fio.length ? `<div class="table-wrap"><table class="vps-table compact"><thead><tr><th>块大小</th><th class="num">读</th><th class="num">写</th><th class="num">合计</th></tr></thead><tbody>${fio.map(item => `<tr><td>${esc(item.bs || '—')}</td>${['read', 'write', 'total'].map(key => `<td class="num">${formatKBps(item[key].kbps)}<div class="sub">${formatIops(item[key].iops)} IOPS</div></td>`).join('')}</tr>`).join('')}</tbody></table></div>
      <p>${cmp('4K 合计 IOPS', comparisons.iops4k, comparisons.unavailable)}</p>` : '<p class="muted small">未运行磁盘测试。</p>'}
    <h3>网络（iperf3）</h3>
    ${iperf.length ? `<div class="table-wrap"><table class="vps-table compact"><thead><tr><th>节点</th><th>协议</th><th class="num">发送</th><th class="num">接收</th><th class="num">延迟</th></tr></thead><tbody>${iperf.map(item => `<tr><td>${esc(item.provider || '—')}<div class="sub">${esc(item.loc || '')}</div></td><td>${esc(item.mode || '—')}</td><td class="num">${item.sendMbps === null ? '<span class="faint">忙或失败</span>' : formatMbps(item.sendMbps)}</td><td class="num">${item.recvMbps === null ? '<span class="faint">忙或失败</span>' : formatMbps(item.recvMbps)}</td><td class="num">${Number.isFinite(item.latencyMs) ? `${item.latencyMs} ms` : '—'}</td></tr>`).join('')}</tbody></table></div>
      <p class="muted small">YABS 的 iperf 节点都在境外，不能代表到国内的速度；国内方向请看“线路”页。</p>` : '<p class="muted small">未运行 iperf。</p>'}`;
}

// ---------- Routes ----------

export function routeResultRows(results) {
  return results.map(item => `<tr>
    <td>${esc(cityName(item.city) || '—')}${item.familyLabel ? ` <span class="sub-inline">${esc(item.familyLabel)}</span>` : ''}</td>
    <td>${esc(CARRIERS[item.carrier] || '未识别')}</td>
    <td>${item.code ? routePill(item.code) : unknown('无法判断')}</td>
    <td>${esc(CONFIDENCE_LABELS[item.confidence] || '—')}</td>
    <td class="mono">${esc((item.asPath || []).join(' → ') || '—')}</td>
    <td class="num">${Number.isFinite(item.hopCount) ? item.hopCount : '—'}</td>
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

export function routeReference() {
  const rows = [
    ['ct_cn2_gia', 'AS4809', '去回程都在 CN2 上，进入国内后不经 163 骨干。'],
    ['ct_cn2_gt', 'AS4809 → AS4134', '国际段走 CN2，进入国内后转 163 骨干。'],
    ['ct_ctgnet', 'AS23764', '中国电信国际骨干 CTGNet。'],
    ['ct_163', 'AS4134', '电信普通国际线路，晚高峰常拥堵。'],
    ['cu_9929', 'AS9929', '联通工业互联网骨干（CUII）。'],
    ['cu_cug', 'AS10099', '联通国际（China Unicom Global）。'],
    ['cu_4837', 'AS4837', '联通普通骨干 China169。'],
    ['cm_cmin2', 'AS58807', '移动国际 CMIN2。'],
    ['cm_cmi', 'AS58453', '移动国际 CMI。'],
    ['cm_cmnet', 'AS9808', '移动国内骨干，常见于移动省网或直连。'],
  ];
  return rows.map(([code, as, text]) => `<tr><td>${routePill(code)}</td><td class="mono">${esc(as)}</td><td>${esc(text)}</td></tr>`).join('');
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
      <td>${esc([probe.city, probe.state].filter(Boolean).join(' · ') || '—')}<div class="sub">${esc(carrier)} · AS${esc(probe.asn ?? '?')} ${esc(probe.network || '')}</div></td>
      <td class="num">${status || (Number.isFinite(loss) ? `${Math.round(loss * 10) / 10}%` : '—')}</td>
      <td class="num">${Number.isFinite(stats.avg) ? `${ms(stats.avg)} ms` : '—'}</td>
      <td class="num">${Number.isFinite(stats.min) && Number.isFinite(stats.max) ? `${ms(stats.min)} / ${ms(stats.max)}` : '—'}</td>
      <td class="num">${Number.isFinite(jitter) ? `${jitter.toFixed(1)} ms` : '—'}</td>
      <td class="num">${Number.isFinite(stats.total) ? `${stats.rcv ?? '—'} / ${stats.total}` : '—'}</td>
    </tr>`;
  }).join('');
}

// ---------- Reviews and feeds ----------

const SCORE_NAMES = { network: '网络', stability: '稳定', performance: '性能', support: '售后', value: '性价比' };
const stars = n => (Number.isFinite(n) ? `${'★'.repeat(Math.round(n))}${'☆'.repeat(5 - Math.round(n))}` : '—');

export function reviewSummary(data, merchantName) {
  if (!data?.count) return `<p class="muted small">${esc(merchantName)}还没有已公开的访客评价。</p>`;
  const scores = Object.entries(SCORE_NAMES).map(([key, label]) => `${label} ${Number.isFinite(data.scores?.[key]) ? data.scores[key].toFixed(1) : '—'}`).join(' · ');
  return `<p><strong class="big">${Number(data.rating).toFixed(1)}</strong> <span class="stars" aria-hidden="true">${stars(data.rating)}</span> <span class="sub-inline">${data.count} 条访客评价</span></p><p class="sub">${esc(scores)}</p>`;
}

export function reviewItems(reviews, merchantName) {
  if (!reviews?.length) return '';
  return `<ul class="review-list">${reviews.map(item => {
    const scores = Object.entries(SCORE_NAMES).filter(([key]) => Number.isFinite(item.scores?.[key])).map(([key, label]) => `${label} ${item.scores[key]}`).join(' · ');
    const report = safeUrl(item.reportUrl);
    return `<li>
      <p><span class="stars" aria-label="${esc(item.rating)} 分">${stars(item.rating)}</span> <strong>${esc(merchantName(item.merchant))}</strong> <span class="sub-inline">${esc([item.plan, item.location, Number.isFinite(item.months) ? `用了 ${item.months} 个月` : null].filter(Boolean).join(' · '))}</span></p>
      <p class="review-body">${esc(item.body)}</p>
      <p class="sub">${esc(dateOnly(item.created))}${scores ? ` · ${esc(scores)}` : ''}${report ? ` · ${link(report, '测试报告')}` : ''}</p>
    </li>`;
  }).join('')}</ul>`;
}

const SOURCE_NAMES = { let: 'LowEndTalk', nodeseek: 'NodeSeek', v2ex: 'V2EX', meowvps: 'MeowVPS' };
export function feedItems(items, matcher) {
  if (!items.length) return '<li class="empty">没有符合条件的动态。</li>';
  return items.map(item => {
    const buttons = matcher(item.title).map(m => ` <button type="button" class="linkish small" data-merchant="${esc(m.id)}">${esc(m.name)}</button>`).join('');
    return `<li><span class="feed-src">${esc(SOURCE_NAMES[item.source] || item.source)}</span>${link(item.url, item.title)}${buttons}<span class="sub-inline">${esc(item.published ? beijingTime(item.published) : '')}</span></li>`;
  }).join('');
}
export const feedSourceNames = SOURCE_NAMES;
export const carrierOf = carrierOfCode;

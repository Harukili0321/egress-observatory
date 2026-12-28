/**
 * Node board: one row (or card) per node with a signal strip for each source, filters, the node drawer and the
 * side-by-side comparison. A strip holds the last 24 patrols: bar height is latency, bar colour is packet loss.
 */
import { AI_BLOCKED } from './ai-regions.js';
import { esc } from './util.js';
import * as api from './vps-api.js';
import { mock } from './vps-mock.js';
import * as view from './vps-views.js';
import { CARRIER_KEYS, FIRST_LEG, RELAY_KEYS, ROLES, SLOTS, SORTS, SOURCE_NAMES, TOGGLES, describeNode, latencyFor, matches, mean, mergePings, monthlyPrice, regionName, sortNodes } from './vps-nodes.js';

const $ = id => document.getElementById(id);
const stored = key => { try { return localStorage.getItem(key); } catch { return null; } };
const store = (key, value) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } };
const MAX_COMPARE = 4;
const FILE_TIMEOUT = 15000;

const board = {
  list: [], records: {}, nodes: [], byId: new Map(), merchants: new Map(), failed: false, loaded: false,
  region: '', toggles: new Set(), compare: new Set(), open: null, live: null, relayed: false,
  sort: SORTS[stored('egress-vps-sort')] ? stored('egress-vps-sort') : 'score',
  role: ROLES[stored('egress-vps-role')] ? stored('egress-vps-role') : 'line',
  layout: stored('egress-vps-layout') === 'cards' ? 'cards' : 'rows',
  money: () => ({ currency: 'CNY', fx: null }), onStats: () => {}, probe: () => {},
};

// ---------- Formatting ----------

const speed = ms => (ms === null ? 'bad' : ms <= 80 ? 'great' : ms <= 160 ? 'ok' : ms <= 240 ? 'warn' : 'bad');
const lossTone = loss => (loss >= 10 ? 'bad' : loss > 0 ? 'warn' : 'good');
const scoreTone = value => (value === null ? 'none' : value >= 80 ? 'great' : value >= 60 ? 'ok' : value >= 40 ? 'warn' : 'bad');
const riskTone = value => (value >= 66 ? 'bad' : value >= 33 ? 'warn' : 'good');
const percent = value => `${+Number(value).toFixed(1)}%`;
const msText = value => (value === null ? '超时' : `${Math.round(value)}`);
const STATUS = { up: '可达', degraded: '有丢包或单网不通', down: '不可达', old: '读数超过 12 小时', unknown: '待测' };
/** A node that China cannot reach may still answer elsewhere. */
const statusText = node => (node.status === 'down' && RELAY_KEYS.some(key => Number.isFinite(node.sources[key]?.avg)) ? '国内连不上，海外能连' : STATUS[node.status]);
const IP_TYPES = { hosting: '机房', isp: '家宽', residential: '家宽', business: '商业', mobile: '移动网络', education: '教育网' };

function ago(at) {
  const minutes = Math.max(0, Math.round((Date.now() - at) / 60000));
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  return minutes < 2880 ? `${Math.round(minutes / 60)} 小时前` : `${Math.round(minutes / 1440)} 天前`;
}
/** "1–8 GB" when both ends share a unit, "800 GB – 1.6 TB" when they do not. */
function span(range, format) {
  if (!range) return '';
  const [low, high] = range.map(format);
  if (low === high) return low;
  const [number, unit] = low.split(' ');
  return high.endsWith(` ${unit}`) ? `${number}–${high}` : `${low} – ${high}`;
}
const size = gb => (gb >= 1000 ? `${+(gb / 1000).toFixed(1)} TB` : `${+gb.toFixed(1)} GB`);
const specs = offer => (!offer ? {} : {
  vcpu: offer.vcpu ? `${offer.vcpu[0] === offer.vcpu[1] ? offer.vcpu[0] : `${offer.vcpu[0]}–${offer.vcpu[1]}`} 核` : '',
  ram: span(offer.ramMB, mb => (mb >= 1024 ? `${+(mb / 1024).toFixed(1)} GB` : `${mb} MB`)),
  disk: offer.diskGB ? `${span(offer.diskGB, size)}${offer.disk ? ` ${offer.disk}` : ''}` : '',
  port: span(offer.portMbps, mbps => (mbps >= 1000 ? `${+(mbps / 1000).toFixed(1)} Gbps` : `${mbps} Mbps`)),
  traffic: offer.trafficGB ? `${span(offer.trafficGB, size)}/月` : '',
});

/** Flag pictures come from flagcdn.com, as on the IP page; the mock page draws its own. */
const flag = code => (/^[A-Z]{2}$/.test(code || '') ? `<img class="flag" src="${mock ? mock.flag(code) : `https://flagcdn.com/w40/${code.toLowerCase()}.png`}" alt="" width="20" height="15" loading="lazy" referrerpolicy="no-referrer">` : '');
/** Titles read "city · product". Where the city is the region the row already names, only the product is left. */
function shortTitle(node) {
  const place = `${regionName(node.region)} · `;
  return node.title.startsWith(place) ? node.title.slice(place.length) : node.title;
}

/** A score as a ring: the arc is the score and its colour the grade. The round caps are part of the arc's length. */
const CAP = 1.3;
function scoreRing(node, role) {
  const value = node.scores[role].total;
  return `<div class="nb-score" data-tone="${scoreTone(value)}"><svg viewBox="0 0 44 44" aria-hidden="true"><circle class="sr-track" cx="22" cy="22" r="20"/>${value ? `<circle class="sr-arc" cx="22" cy="22" r="20" pathLength="100" stroke-dasharray="${Math.max(.1, value - 2 * CAP)} 100" stroke-dashoffset="-${CAP}"/>` : ''}</svg><strong><span class="sr-only">${ROLES[role].label}评分 </span>${value ?? '—'}</strong></div>`;
}
/** The switch between the two uses, on the board and in the drawer; `extra` adds to a label. */
const roleButtons = (extra = () => '') => Object.entries(ROLES).map(([role, { label }]) => `<button type="button" data-role="${role}" aria-pressed="${board.role === role}">${label}${extra(role)}</button>`).join('');

function priceBlock(node) {
  const { currency, fx } = board.money();
  const value = monthlyPrice(node, currency, fx);
  if (value === null) return '<span class="faint">—</span>';
  return `<strong>${view.money(value, currency)}</strong><span class="per">/月起</span><span class="nb-sub">${esc(view.listPrice(node.offer))}</span>`;
}

const TOP_MS = 300;
/**
 * One carrier's samples as an SVG: 24 slots, newest on the right, one path per loss grade. Behind each bar a pale track
 * fills the slot in the same colour, so a fast node reads as healthy and a slot without a reading as empty.
 */
function strip(node, key, { height = 22 } = {}) {
  const paths = { good: '', warn: '', bad: '' };
  const tracks = { good: '', warn: '', bad: '', none: '' };
  const offset = SLOTS - node.pings.length;
  for (let slot = 0; slot < SLOTS; slot += 1) {
    const reading = slot < offset ? null : node.pings[slot - offset][key];
    const x = slot * 4;
    const track = `M${x} 0h3v${height}h-3z`;
    if (!reading) { tracks.none += track; continue; }
    const [avg, loss] = reading;
    const tone = avg === null ? 'bad' : lossTone(loss);
    const tall = avg === null ? height : Math.max(3, Math.min(1, avg / TOP_MS) * height);
    tracks[tone] += track;
    paths[tone] += `M${x} ${height}v${(-tall).toFixed(1)}h3V${height}z`;
  }
  const draw = (set, prefix) => Object.entries(set).map(([tone, d]) => (d ? `<path class="${prefix}-${tone}" d="${d}"/>` : '')).join('');
  const now = node.sources[key];
  const label = now ? `${SOURCE_NAMES[key]} ${now.avg === null ? '超时' : `${Math.round(now.avg)} 毫秒`}，丢包 ${percent(now.loss)}` : `${SOURCE_NAMES[key]} 待测`;
  return `<svg class="strip" viewBox="0 0 95 ${height}" preserveAspectRatio="none" role="img" aria-label="${label}" data-strip="${key}" data-id="${esc(node.id)}">${draw(tracks, 't')}${draw(paths, 's')}</svg>`;
}

/** The strips in the list are the ones the chosen score is read from. */
const shownKeys = () => (board.role === 'landing' && board.relayed ? RELAY_KEYS : CARRIER_KEYS);
function sourceCell(node, key) {
  const now = node.sources[key];
  return `<div class="nb-net"><div class="nb-net-head"><span>${SOURCE_NAMES[key]}</span>${now
    ? `<span class="nb-loss l-${lossTone(now.loss)}">${now.loss > 0 ? `丢 ${percent(now.loss)}` : ''}</span><b class="v-${speed(now.avg)}">${msText(now.avg)}${now.avg === null ? '' : '<i>ms</i>'}</b>`
    : '<span class="nb-loss"></span><b class="faint">—</b>'}</div>${strip(node, key)}</div>`;
}

const nativeTag = node => (node.native === null ? '' : view.pill(node.native ? '原生' : '广播', node.native ? 'good' : 'warn', node.native ? '' : `IP 段注册在${regionName(node.registry)}`));
const claims = node => [...new Set(node.codes)].map(view.routePill).join('');

function nodeItem(node) {
  const spec = specs(node.offer);
  const checked = board.compare.has(node.id);
  return `<li class="node" data-node="${esc(node.id)}">
    ${scoreRing(node, board.role)}
    <div class="nb-id">
      <div class="nb-name">${flag(node.cc)}<button type="button" class="nb-open" data-open="${esc(node.id)}">${esc(node.merchantName)}</button><span class="nb-place">${esc(regionName(node.region))}</span></div>
      <div class="nb-title" title="${esc(node.title)}">${esc(shortTitle(node))}</div>
      <div class="nb-addr"><i class="dot d-${node.status}" title="${statusText(node)}"></i><button type="button" class="nb-ip" data-copy="${esc(node.ip)}" title="复制 IP">${esc(node.ip)}</button>${node.asn ? `<span title="${esc(node.org || '')}">${esc(node.asn)}${node.org ? ` ${esc(node.org)}` : ''}</span>` : ''}</div>
      ${node.status === 'old' ? `<div class="nb-old">${clock(node.pings.at(-1).at)} 的读数</div>` : ''}
    </div>
    <div class="nb-nets">${shownKeys().map(key => sourceCell(node, key)).join('')}</div>
    <div class="nb-ipq"><div class="nb-tags">${nativeTag(node)}${claims(node)}</div>${node.risk === null ? '' : `<div class="nb-risk"><span>IP 风险</span><span class="meter m-${riskTone(node.risk)}"><i style="width:${Math.max(3, Math.min(100, node.risk))}%"></i></span><b>${Math.round(node.risk)}%</b></div>`}</div>
    <div class="nb-spec">${spec.vcpu || spec.ram ? `<span>${esc([spec.vcpu, spec.ram].filter(Boolean).join(' / '))}</span>` : '<span class="faint">—</span>'}${spec.disk ? `<span class="nb-sub">${esc(spec.disk)}</span>` : ''}${spec.port || spec.traffic ? `<span class="nb-sub nb-link">${[spec.port, spec.traffic].filter(Boolean).map(part => `<span>${esc(part)}</span>`).join('')}</span>` : ''}</div>
    <div class="nb-price">${priceBlock(node)}</div>
    <label class="nb-pick"><input type="checkbox" aria-label="对比 ${esc(`${node.merchantName} ${node.title}`)}" data-compare="${esc(node.id)}"${checked ? ' checked' : ''}${!checked && board.compare.size >= MAX_COMPARE ? ' disabled' : ''}><span>对比</span></label>
  </li>`;
}

/** Re-render without losing the reader's place: the control that had focus gets it back in the new markup. */
const FOCUS_KEYS = ['open', 'copy', 'compare', 'region', 'toggle', 'role', 'sort', 'layout', 'measure', 'trace', 'nodeClose', 'merchant', 'drop', 'compareOpen'];
const attribute = key => `data-${key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`;
function keepFocus(box, render) {
  const held = document.activeElement;
  const key = held && box.contains(held) ? FOCUS_KEYS.find(name => name in held.dataset) : null;
  render();
  if (key) box.querySelector(`[${attribute(key)}="${CSS.escape(held.dataset[key])}"]:not(:disabled)`)?.focus({ preventScroll: true });
}

// ---------- Board ----------

function filters() {
  const max = Number($('nb-max').value);
  return { q: $('nb-q').value.trim().toLowerCase(), region: board.region, toggles: board.toggles, max: max > 0 ? max : null, role: board.role, ...board.money() };
}

function rebuild() {
  board.nodes = board.list.map(node => describeNode(node, board.records[node.id], board.merchants.get(node.merchant)));
  board.byId = new Map(board.nodes.map(node => [node.id, node]));
  board.relayed = board.nodes.some(node => RELAY_KEYS.includes(node.scores.landing.via));
  // Regions with one or two nodes share one tab, so the row of tabs stays short.
  const size = new Map();
  for (const node of board.nodes) size.set(node.region, (size.get(node.region) || 0) + 1);
  const small = [...size].filter(([, count]) => count < 3).map(([code]) => code);
  for (const node of board.nodes) node.tab = small.length > 1 && small.includes(node.region) ? 'other' : node.region;
}

export function renderBoard() { keepFocus($('panel-plans'), paintBoard); }
function paintBoard() {
  const f = filters();
  // Every count answers "how many would I see if I pressed this", so it follows the other filters.
  const others = board.nodes.filter(node => matches(node, f, 'region'));
  const perRegion = new Map();
  for (const node of board.nodes) perRegion.set(node.tab, 0);
  for (const node of others) perRegion.set(node.tab, perRegion.get(node.tab) + 1);
  const total = new Map();
  for (const node of board.nodes) total.set(node.tab, (total.get(node.tab) || 0) + 1);
  const chip = (attr, value, label, count, on, icon = '') => `<button type="button" class="nb-chip" ${attr}="${esc(value)}" aria-pressed="${on}"${!count && !on ? ' disabled' : ''}>${icon}${esc(label)}<span>${count}</span></button>`;
  $('nb-regions').innerHTML = chip('data-region', '', '全部', others.length, !board.region)
    + [...perRegion].sort((a, b) => (a[0] === 'other') - (b[0] === 'other') || total.get(b[0]) - total.get(a[0])).map(([code, count]) => chip('data-region', code, regionName(code), count, board.region === code, code === 'other' ? '' : flag(code.slice(0, 2)))).join('');
  $('nb-toggles').innerHTML = Object.entries(TOGGLES).map(([key, item]) => {
    const on = board.toggles.has(key);
    const count = board.nodes.filter(node => matches(node, f, key) && item.match(node, board.role)).length;
    return chip('data-toggle', key, item.label, count, on);
  }).join('');
  $('nb-role').innerHTML = roleButtons();
  $('nb-from').textContent = shownKeys() === RELAY_KEYS ? '三地实测' : '三网实测';
  $('nb-sort').innerHTML = Object.entries(SORTS).map(([key, label]) => `<button type="button" data-sort="${key}" aria-pressed="${board.sort === key}">${label}</button>`).join('');
  for (const button of document.querySelectorAll('[data-layout]')) button.setAttribute('aria-pressed', String(button.dataset.layout === board.layout));
  const rows = sortNodes(board.nodes.filter(node => matches(node, f)), board.sort, f);
  const list = $('nb-list');
  list.dataset.view = board.layout;
  $('nb-head').hidden = board.layout === 'cards' || !rows.length;
  $('nb-key').hidden = !rows.length;
  $('nb-key').dataset.view = board.layout;
  list.innerHTML = rows.map(nodeItem).join('');
  const empty = $('nb-empty');
  empty.hidden = rows.length > 0;
  if (!rows.length) {
    empty.innerHTML = !board.loaded ? '正在读取节点…' : board.failed ? '节点列表读取失败。<button type="button" class="link-btn" data-reload>重新读取</button>'
      : '没有符合条件的节点。<button type="button" class="link-btn" data-clear>清除筛选</button>';
  }
  renderTray();
}

/** Draw everything again from the records in hand; what counts as old depends on the current time. */
export function refresh() {
  rebuild();
  renderBoard();
  // Records can arrive before the node list; until it is read there is nothing to count.
  if (!board.loaded) { board.onStats(null); return; }
  const measured = board.nodes.filter(node => !['unknown', 'old'].includes(node.status));
  board.onStats({
    nodes: board.nodes.length, merchants: new Set(board.nodes.map(node => node.merchant)).size,
    up: measured.filter(node => node.status !== 'down').length, measured: measured.length,
    last: Math.max(0, ...board.nodes.map(node => node.at || 0)) || null, failed: board.failed,
  });
  if (board.open) renderDrawer();
}

/**
 * Take in patrol records ({ id: { ip, attrs, pings } }); samples from different places are joined by time. The
 * published snapshot only fills gaps: it can arrive after the live records and must not replace them.
 */
export function addRecords(records, { snapshot = false } = {}) {
  for (const [id, record] of Object.entries(records || {})) {
    const old = board.records[id];
    const same = old && old.ip === record.ip;
    if (snapshot && old && !same) continue;
    const attrs = same ? old.attrs : null;
    board.records[id] = { ip: record.ip, attrs: (snapshot ? attrs || record.attrs : record.attrs || attrs) || null, pings: mergePings(same ? old.pings : [], record.pings || []) };
  }
  refresh();
}

export async function loadBoard() {
  const read = async path => { const response = await fetch(path, { cache: 'no-cache', signal: AbortSignal.timeout(FILE_TIMEOUT) }); if (!response.ok) throw new Error(String(response.status)); return response.json(); };
  board.failed = false; board.loaded = false;
  renderBoard();
  // The snapshot is optional, so the list never waits for it.
  read('./data/vps-snapshot.json').then(data => addRecords(data?.nodes, { snapshot: true }), () => { /* live records or 待测 */ });
  const list = await read('./data/vps-nodes.json').catch(() => null);
  board.loaded = true;
  if (Array.isArray(list?.nodes)) board.list = list.nodes; else board.failed = true;
  refresh();
}

// ---------- Drawer ----------

const clock = at => view.beijingTime(at).slice(5);

function drawerNet(node, key) {
  const now = node.sources[key];
  const overseas = RELAY_KEYS.includes(key);
  if (!now) return `<section class="dn-net"><header><h3>${SOURCE_NAMES[key]}</h3><b class="faint">待测</b></header></section>`;
  const rows = [['本次丢包', percent(now.loss)], ['平均丢包', percent(now.meanLoss)], ['晚高峰丢包', now.peakLoss === null ? '—' : percent(now.peakLoss)], ['延迟中位', now.median === null ? '—' : `${Math.round(now.median)} ms`], [overseas ? '波动' : '同城波动', now.drift === null ? '—' : `±${Math.round(now.drift)} ms`], ...(overseas ? [] : [['探针', esc(now.city || '—')]])];
  return `<section class="dn-net"><header><h3>${SOURCE_NAMES[key]}</h3><b class="v-${speed(now.avg)}">${msText(now.avg)}${now.avg === null ? '' : '<i>ms</i>'}</b></header>
    ${strip(node, key, { height: 44 })}
    <dl>${rows.map(([name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`).join('')}</dl></section>`;
}

const PART_NAMES = { stability: '稳定性', latency: '延迟', price: '价格', exit: '出口 IP' };
/** What a part of the score was read from: a landing node from the source it was judged by (`via`), a line node from every carrier. */
function basis(node, key, via) {
  const keys = via ? [via] : CARRIER_KEYS.filter(carrier => node.sources[carrier]);
  const average = field => mean(keys.map(source => node.sources[source][field]).filter(Number.isFinite));
  const place = RELAY_KEYS.includes(via) ? SOURCE_NAMES[via] : null;
  const who = via ? SOURCE_NAMES[via] : keys.length === CARRIER_KEYS.length ? '三网' : '两网';
  const say = (...facts) => facts.filter(Boolean).join('，');
  if (key === 'stability') {
    const peak = average('peakLoss');
    return say(`${place ? `从${place}测` : via ? `按${who}算` : `${who}平均`}：丢包 ${percent(average('meanLoss'))}`, peak !== null && `晚高峰 ${percent(peak)}`, `${place ? '' : '同城'}波动 ±${Math.round(average('drift'))} ms`);
  }
  if (key === 'latency') {
    const ms = Math.round(average('median'));
    if (place) return `国内到${place}约 ${FIRST_LEG[via]} ms，${place}到它 ${ms} ms`;
    const dead = keys.filter(source => node.sources[source].median === null).map(source => SOURCE_NAMES[source]);
    return say(`${who}中位 ${ms} ms`, dead.length > 0 && `${dead.join('、')}不通`);
  }
  if (key === 'price') {
    const { currency, fx } = board.money();
    const price = monthlyPrice(node, currency, fx);
    const traffic = node.offer?.trafficGB?.[0];
    return price === null ? '没有读到官网价格' : say(`${view.money(price, currency)}/月起`, traffic > 0 && `每 TB 流量 ${view.money(price / traffic * 1000, currency)}`);
  }
  return say(node.risk === null ? '风险未知' : `风险 ${Math.round(node.risk)}%`, node.native !== null && (node.native ? '原生' : '广播'), AI_BLOCKED.has(node.cc) && `${regionName(node.cc)}不在主流 AI 服务的支持地区`);
}
function scoreBlock(node) {
  const { parts, via, note } = node.scores[board.role];
  const list = parts.map(part => {
    const share = part.value / part.max * 100;
    return `<li data-tone="${scoreTone(share)}"><span>${PART_NAMES[part.key]}</span><span class="meter"><i style="width:${share.toFixed(0)}%"></i></span><b>${Math.round(part.value)}<small>/${part.max}</small></b><em>${esc(basis(node, part.key, via))}</em></li>`;
  }).join('');
  return `<div class="dn-score">${scoreRing(node, board.role)}<div class="dn-parts"><div class="nb-seg" role="group" aria-label="评分用途">${roleButtons(role => ` <b>${node.scores[role].total ?? '—'}</b>`)}</div>${list ? `<ul>${list}</ul>` : `<p>${note}</p>`}</div></div>`;
}

/** The readings from China and, once there are any, from overseas; the ones the chosen score is read from come first. */
function netBlocks(node) {
  const block = (title, keys) => `<h3>${title}</h3><div class="dn-nets">${keys.map(key => drawerNet(node, key)).join('')}</div>`;
  const blocks = [block('从国内三网测', CARRIER_KEYS)];
  if (RELAY_KEYS.some(key => node.sources[key])) blocks.push(block('从海外机房测', RELAY_KEYS));
  return (board.role === 'landing' ? blocks.reverse() : blocks).join('');
}

/** The strips as text: every reading with its time, for touch, keyboard and screen readers. */
function readings(node) {
  const keys = [...CARRIER_KEYS, ...RELAY_KEYS].filter(key => CARRIER_KEYS.includes(key) || node.sources[key]);
  const cell = reading => (reading ? `${msText(reading[0])}${reading[0] === null ? '' : ' ms'}${reading[1] > 0 ? ` / 丢 ${percent(reading[1])}` : ''}` : '—');
  return `<details class="dn-log"${$('node-body').querySelector('.dn-log')?.open ? ' open' : ''}><summary>最近 ${node.pings.length} 次读数</summary><div class="table-wrap"><table class="vps-table"><thead><tr><th>时间</th>${keys.map(key => `<th>${SOURCE_NAMES[key]}</th>`).join('')}</tr></thead><tbody>${[...node.pings].reverse().map(sample => `<tr><td>${clock(sample.at)}</td>${keys.map(key => `<td>${cell(sample[key])}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;
}

const siblingMs = node => { const ms = latencyFor(node, board.role); return `<b class="v-${speed(ms)}">${ms === null ? '—' : `${Math.round(ms)} ms`}</b>`; };

function renderDrawer() { keepFocus($('node-body'), paintDrawer); }
function paintDrawer() {
  const node = board.byId.get(board.open);
  if (!node) return;
  const spec = specs(node.offer);
  const rows = [
    ['IP', `<button type="button" class="nb-ip" data-copy="${esc(node.ip)}" title="复制 IP">${esc(node.ip)}</button> ${nativeTag(node)}`],
    ['网络', node.asn ? esc(`${node.asn} ${node.org || ''}`) : ''],
    ['IP 类型', esc(IP_TYPES[node.ipType] || '')],
    ['IP 风险', node.risk === null ? '' : `${Math.round(node.risk)}%`],
    ['注册地', node.registry ? esc(regionName(node.registry)) : ''],
    ['机房', esc([regionName(node.region), node.city, node.dc].filter(Boolean).join(' / '))],
    ['宣称线路', claims(node)],
  ].filter(([, value]) => value);
  const offer = [['型号', node.offer?.name], ['CPU', spec.vcpu], ['内存', spec.ram], ['硬盘', spec.disk], ['端口', spec.port], ['流量', spec.traffic]].filter(([, value]) => value);
  const kv = list => `<dl class="kv">${list.map(([name, value]) => `<dt>${name}</dt><dd>${value}</dd>`).join('')}</dl>`;
  const siblings = board.nodes.filter(item => item.merchant === node.merchant && item.id !== node.id);
  const live = board.live?.id === node.id ? board.live : null;
  const wait = api.globalpingWait();
  const waiting = wait ? `Globalping 额度用完，约 ${Math.ceil(wait / 60)} 分钟后可再测` : '';
  const status = (live?.busy && live.text) || waiting || live?.text || (node.at ? `${clock(node.at)} 巡检，${ago(node.at)}` : '还没有巡检数据');
  const label = live?.busy ? '测量中…' : board.live?.busy ? '另一个节点测量中' : '现在测一次';
  $('node-body').innerHTML = `
    <header class="dlg-head"><div><h2>${flag(node.cc)}${esc(node.merchantName)}</h2><p class="sub">${esc(node.title)}</p></div><button type="button" class="ghost" data-node-close>关闭</button></header>
    ${scoreBlock(node)}
    ${netBlocks(node)}
    ${node.pings.length ? readings(node) : ''}
    <p class="status">${esc(status)}</p>
    <div class="row"><button type="button" class="accent" data-measure aria-disabled="${Boolean(board.live?.busy || wait)}">${label}</button><button type="button" data-trace${wait ? ' disabled' : ''}>追踪去程</button><a class="btn-link" href="./?ip=${encodeURIComponent(node.ip)}">检测这个 IP</a></div>
    <div class="dn-cols"><section><h3>网络</h3>${kv(rows)}</section>
    <section><h3>套餐 <span class="dn-price">${priceBlock(node)}</span></h3>${offer.length ? kv(offer.map(([name, value]) => [name, esc(value)])) : ''}<p class="dn-links">${[node.offer?.source ? view.link(node.offer.source, '官网套餐') : node.website ? view.link(node.website, '官网') : '', node.ipSource ? view.link(node.ipSource, '测试 IP 出处') : ''].filter(Boolean).join('')}<button type="button" class="link-btn" data-merchant="${esc(node.merchant)}">商家与评价</button></p></section></div>
    ${siblings.length ? `<h3>同商家节点</h3><ul class="dn-siblings">${siblings.map(item => `<li><button type="button" data-open="${esc(item.id)}"><span>${flag(item.cc)}${esc(item.title)}</span>${siblingMs(item)}</button></li>`).join('')}</ul>` : ''}`;
}

export function openNode(id) {
  const node = board.byId.get(id);
  if (!node) return false;
  const changed = board.open !== id;
  board.open = id;
  renderDrawer();
  const dialog = $('node-dialog');
  if (!dialog.open) dialog.showModal();
  if (changed) dialog.scrollTop = 0;
  return true;
}
export function closeNode() { if ($('node-dialog').open) $('node-dialog').close(); }

/** One three-carrier ping from this browser; the sample joins the node's strip on this page only. */
async function measure(id) {
  const node = board.byId.get(id);
  if (!node || board.live?.busy || api.globalpingWait()) return;
  const say = live => { board.live = live; $('node-live').textContent = live.text; if (board.open) renderDrawer(); };
  say({ id, busy: true, text: '三网探针测量中，约 5 秒…' });
  const at = Date.now();
  const result = await api.runGlobalping({ type: 'ping', target: node.ip, locations: api.chinaLocations(CARRIER_KEYS, 1), measurementOptions: { packets: 16 } });
  const sample = { at, live: true };
  for (const entry of result.data?.results || []) {
    const carrier = api.CHINA_PROBES.find(item => item.asn === entry.probe?.asn)?.carrier;
    const stats = entry.result?.stats;
    if (carrier && entry.result.status === 'finished' && Number.isFinite(stats?.loss)) sample[carrier] = [Number.isFinite(stats.avg) ? stats.avg : null, stats.loss, entry.probe.city || null];
  }
  const got = CARRIER_KEYS.filter(key => sample[key]);
  // Once the wait is over the button has to come back by itself.
  if (result.retryAfter) setTimeout(() => { if (board.open) renderDrawer(); }, (result.retryAfter + 1) * 1000);
  if (result.ok && got.length) addRecords({ [id]: { ip: node.ip, pings: [sample] } });
  say({ id, busy: false, text: !result.ok ? `${result.error}${result.retryAfter ? `，约 ${Math.ceil(result.retryAfter / 60)} 分钟后可再测` : ''}` : got.length ? `${clock(at)} 测量完成` : '探针没有返回结果，请稍后再测' });
}

// ---------- Comparison ----------

function renderTray() {
  const picked = [...board.compare].map(id => board.byId.get(id)).filter(Boolean);
  $('nb-tray').hidden = !picked.length;
  $('nb-tray').innerHTML = `<ul>${picked.map(node => `<li>${esc(node.merchantName)} <span>${esc(node.city)}</span><button type="button" data-drop="${esc(node.id)}" aria-label="移除 ${esc(node.merchantName)}">×</button></li>`).join('')}</ul><button type="button" class="accent" data-compare-open${picked.length < 2 ? ' disabled' : ''}>${picked.length < 2 ? '再选一个' : `对比 ${picked.length} 个`}</button>`;
}

function openCompare() {
  const nodes = [...board.compare].map(id => board.byId.get(id)).filter(Boolean);
  const { currency, fx } = board.money();
  const row = (label, cell, best = null) => {
    const values = best ? nodes.map(best) : [];
    const known = values.filter(value => Number.isFinite(value));
    // Mark the best value only when there is something to choose between.
    const top = known.length > 1 && new Set(known).size > 1 ? Math.min(...known) : null;
    return `<tr><th scope="row">${label}</th>${nodes.map((node, index) => `<td${top !== null && values[index] === top ? ' class="best"' : ''}>${cell(node) || '<span class="faint">—</span>'}</td>`).join('')}</tr>`;
  };
  const spec = name => node => esc(specs(node.offer)[name] || '');
  $('compare-body').innerHTML = `<header class="dlg-head"><h2>节点对比</h2><button type="button" class="ghost" data-compare-close>关闭</button></header>
    <div class="table-wrap"><table class="vps-table compare"><thead><tr><td></td>${nodes.map(node => `<th scope="col">${esc(node.merchantName)}<span class="nb-sub">${flag(node.cc)}${esc(node.title)}</span></th>`).join('')}</tr></thead><tbody>
    ${Object.entries(ROLES).map(([role, { label }]) => row(`${label}评分`, node => (node.scores[role].total === null ? '' : scoreRing(node, role)), node => -(node.scores[role].total ?? NaN))).join('')}
    ${[...CARRIER_KEYS, ...RELAY_KEYS].filter(key => CARRIER_KEYS.includes(key) || nodes.some(node => node.sources[key])).map(key => row(SOURCE_NAMES[key], node => { const now = node.sources[key]; return now ? `${now.median === null ? '超时' : `${Math.round(now.median)} ms`} <span class="sub-inline">丢包 ${percent(now.meanLoss)}</span>${strip(node, key)}` : ''; }, node => node.sources[key]?.median ?? NaN)).join('')}
    ${row('月价', node => priceBlock(node).replace('<span class="faint">—</span>', ''), node => monthlyPrice(node, currency, fx) ?? NaN)}
    ${row('IP 风险', node => (node.risk === null ? '' : `${Math.round(node.risk)}%`), node => node.risk ?? NaN)}
    ${row('IP 归属', node => `${nativeTag(node)} ${esc(node.asn || '')}<span class="nb-sub">${esc(node.org || '')}</span>`)}
    ${row('宣称线路', node => (node.codes.length ? `<div class="nb-tags">${claims(node)}</div>` : ''))}${row('CPU', spec('vcpu'))}${row('内存', spec('ram'))}${row('硬盘', spec('disk'))}${row('端口', spec('port'))}${row('流量', spec('traffic'))}
    </tbody></table></div>`;
  $('compare-dialog').showModal();
}

// ---------- Events ----------

function tip(event) {
  const box = $('nb-tip');
  const svg = event.target.closest?.('[data-strip]');
  const node = svg && board.byId.get(svg.dataset.id);
  if (!node) { box.hidden = true; return; }
  const bounds = svg.getBoundingClientRect();
  const slot = Math.min(SLOTS - 1, Math.max(0, Math.floor((event.clientX - bounds.left) / bounds.width * SLOTS)));
  const sample = node.pings[slot - (SLOTS - node.pings.length)];
  const reading = sample?.[svg.dataset.strip];
  if (!reading) { box.hidden = true; return; }
  // A modal dialog sits in the top layer, so the tip has to live inside the open one to be seen above it.
  (svg.closest('dialog') || document.body).append(box);
  box.innerHTML = `<b>${reading[0] === null ? '超时' : `${Math.round(reading[0])} ms`}</b> 丢包 ${percent(reading[1])}<br>${clock(sample.at)}${typeof reading[2] === 'string' ? ` ${esc(reading[2])}` : ''}`;
  box.hidden = false;
  box.style.left = `${Math.min(innerWidth - box.offsetWidth - 8, Math.max(8, event.clientX - box.offsetWidth / 2))}px`;
  box.style.top = `${bounds.top - box.offsetHeight - 6}px`;
}

/** Open a node by its link. From the list this adds one history step, which closing the drawer takes back. */
function go(id) {
  if ($('node-dialog').open) { location.replace(`#n=${id}`); return; }
  board.pushed = location.hash.slice(1) !== `n=${id}`;
  location.hash = `n=${id}`;
}

export function initBoard({ merchants, money, onStats, probe }) {
  Object.assign(board, { merchants, money, onStats, probe });
  for (const id of ['nb-q', 'nb-max']) $(id).addEventListener('input', renderBoard);
  document.addEventListener('pointermove', tip, { passive: true });
  // In the list a tap opens the node; in the drawer it reads the bar under the finger.
  $('node-dialog').addEventListener('pointerdown', tip, { passive: true });
  document.addEventListener('scroll', () => { $('nb-tip').hidden = true; }, { passive: true, capture: true });
  document.addEventListener('change', event => {
    const id = event.target.dataset?.compare;
    if (!id) return;
    if (event.target.checked && board.compare.size < MAX_COMPARE) board.compare.add(id); else board.compare.delete(id);
    for (const box of document.querySelectorAll('[data-compare]')) box.disabled = !box.checked && board.compare.size >= MAX_COMPARE;
    renderTray();
  });
  document.addEventListener('click', async event => {
    const hit = selector => event.target.closest(selector);
    let el;
    if ((el = hit('[data-copy]'))) {
      let done = '已复制';
      try { await navigator.clipboard.writeText(el.dataset.copy); } catch { done = '复制失败'; }
      el.dataset.done = done; setTimeout(() => delete el.dataset.done, 1600);
    } else if ((el = hit('[data-region]'))) { board.region = el.dataset.region; renderBoard(); }
    else if ((el = hit('[data-toggle]'))) { const key = el.dataset.toggle; if (!board.toggles.delete(key)) board.toggles.add(key); renderBoard(); }
    else if ((el = hit('[data-role]'))) { board.role = el.dataset.role; store('egress-vps-role', board.role); renderBoard(); if (board.open) renderDrawer(); }
    else if ((el = hit('[data-sort]'))) { board.sort = el.dataset.sort; store('egress-vps-sort', board.sort); renderBoard(); }
    else if ((el = hit('[data-layout]'))) { board.layout = el.dataset.layout; store('egress-vps-layout', board.layout); renderBoard(); }
    else if (hit('[data-clear]')) { board.region = ''; board.toggles.clear(); $('nb-q').value = ''; $('nb-max').value = ''; renderBoard(); $('nb-q').focus(); }
    else if (hit('[data-reload]')) loadBoard();
    else if ((el = hit('[data-open]'))) go(el.dataset.open);
    else if (hit('[data-node-close]')) closeNode();
    else if (hit('[data-measure]')) measure(board.open);
    else if (hit('[data-trace]')) { const { ip } = board.byId.get(board.open); closeNode(); board.probe(ip); }
    else if ((el = hit('[data-drop]'))) { board.compare.delete(el.dataset.drop); renderBoard(); ($('nb-tray').querySelector('[data-drop]') || $('nb-q')).focus({ preventScroll: true }); }
    else if (hit('[data-compare-open]')) openCompare();
    else if (hit('[data-compare-close]')) $('compare-dialog').close();
    else if ((el = hit('.node')) && !hit('button, a, label, input') && !String(getSelection())) go(el.dataset.node);
  });
  $('node-dialog').addEventListener('close', () => {
    const id = board.open;
    board.open = null;
    // The row may have been re-rendered while the drawer was open, so hand focus back to it by name.
    const restore = () => { if (id && !board.open && document.activeElement === document.body) document.querySelector(`#nb-list [data-open="${CSS.escape(id)}"]`)?.focus({ preventScroll: true }); };
    if (!location.hash.startsWith('#n=')) { restore(); return; }
    // Going back clears the focus, so wait for it to finish.
    if (board.pushed) { addEventListener('hashchange', () => setTimeout(restore), { once: true }); history.back(); } else { history.replaceState(null, '', '#plans'); restore(); }
    board.pushed = false;
  });
  for (const id of ['node-dialog', 'compare-dialog']) $(id).addEventListener('click', event => { if (event.target === $(id)) $(id).close(); });
}

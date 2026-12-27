"""Loopback-only Egress launcher and user-initiated IPSuper lookup."""
import ipaddress
import json
import os
import threading
import time
from collections import Counter
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from provider_pages import launch_options, lookup_proxy, lookup_sources

ROOT = Path(__file__).resolve().parent
LOCAL = "http://127.0.0.1:4187"
ORIGINS = {LOCAL, "http://localhost:4187", "https://harukili0321.github.io"}
LOCKS = {name: threading.Lock() for name in ("ipsuper", "ipinfo", "sources")}
CACHES = {name: {} for name in LOCKS}
IPSUPER_SETTLE_MS = 10000
IPSUPER_WAIT_MS = 70000
# One database out of quota also answers 429; this many in one report mean that IPSuper is limiting our address.
IPSUPER_LIMITED = 4


class Unreadable(Exception):
    """A page that gave no report, with a reason that can be shown to the visitor.

    `rest` is how many seconds a site that limits our lookups should be left alone.
    """

    def __init__(self, reason, rest=0):
        super().__init__(reason)
        self.rest = rest


def lookup(ip, provider):
    if provider == "sources":
        return lookup_sources(ip)
    from playwright.sync_api import Error as PageError, TimeoutError as PageTimeout, sync_playwright
    with sync_playwright() as api:
        browser = api.chromium.launch(**launch_options(api))
        page = None
        try:
            # IPinfo sends the whole report in its HTML. Not running the page's scripts takes a third less CPU, and the report
            # is there at once instead of after they have run. IPSuper fills its tables with scripts.
            page = browser.new_page(locale="zh-CN", java_script_enabled=provider != "ipinfo")
            if provider == "ipinfo":
                response = page.goto("https://ipinfo.io/" + ip, wait_until="domcontentloaded", timeout=30000)
                if not response or response.status != 200 or urlsplit(page.url).hostname != "ipinfo.io":
                    raise ValueError("IPinfo detail unavailable")
                page.get_by_text("Summary", exact=True).first.wait_for(state="attached", timeout=10000)
                raw = page.locator("body").inner_text().split("Table of Contents")[0]
                return {"ip": ip, "text": raw[:120000], "time": int(time.time()*1000)}
            answers = Counter()
            waits = []

            def note(answer):
                if answer.request.method == "POST" and answer.url.startswith("https://api.ipsuper.com/"):
                    answers[answer.status] += 1
                    asked = answer.headers.get("retry-after", "")
                    if answer.status == 429 and asked.isdigit():
                        waits.append(int(asked))
            page.on("response", note)
            began = time.monotonic()
            try:
                response = page.goto("https://ipsuper.com/?ip=" + ip, wait_until="domcontentloaded", timeout=30000)
            except PageTimeout:
                raise Unreadable("IPSuper 网页 30 秒内没有打开") from None
            except PageError:
                raise Unreadable("IPSuper 网页连接失败") from None
            opened = round(time.monotonic() - began)
            if response and response.headers.get("cf-mitigated") == "challenge":
                raise Unreadable("IPSuper 网页需要人机校验")
            if not response or response.status >= 400:
                raise Unreadable(f"IPSuper 网页返回 HTTP {response.status}" if response else "IPSuper 网页没有响应")
            # Placeholders shimmer until the last database has answered, and drawing that costs as much CPU as the page's
            # own scripts: on the cloud container's share of a core the first result came after more than a minute.
            page.add_style_tag(content="*,*::before,*::after{animation:none!important;transition:none!important}")
            # The databases answer one by one, and a failing one takes many seconds. Once the first result shows, the rest
            # get IPSUPER_SETTLE_MS; what is still loading then is read as unknown and counted in `pending`, which keeps the
            # report from being cached as a complete one. Checked once a second, not per frame.
            ready = r"""({ip, settle}) => {
              const inputMatches = [...document.querySelectorAll('input')].some(el => el.value.trim() === ip);
              const targetShown = inputMatches || [...document.querySelectorAll('a[href]')].some(a => a.textContent.trim() === ip && new URL(a.href, location.href).searchParams.get('ip') === ip);
              const grid = document.querySelector('.attributes-grid');
              const tasks = document.body.innerText.match(/(\d+)\s*tasks,?\s*(\d+)\s*running/i)?.slice(1).map(Number);
              if (!targetShown || new URL(location.href).searchParams.get('ip') !== ip || !grid?.innerText.includes('公司类型')
                || !([...grid.querySelectorAll('.grid-cell')].some(c => /家宽|机房|商业|移动|教育|政府/.test(c.innerText)) || document.querySelector('.risk-scores .right-label[title]'))) {
                // Every database has answered and none had a result. Tasks start in two rounds, so wait out the gap between them.
                const idle = tasks?.[0] > 0 && tasks[1] === 0;
                window.egressIdleSince = idle ? window.egressIdleSince ?? performance.now() : undefined;
                return idle && performance.now() - window.egressIdleSince >= 5000;
              }
              window.egressFirstResult ??= performance.now();
              return !tasks || tasks[1] === 0 || performance.now() - window.egressFirstResult >= settle;
            }"""
            try:
                page.wait_for_function(ready, arg={"ip": ip, "settle": IPSUPER_SETTLE_MS}, polling=1000, timeout=IPSUPER_WAIT_MS)
            except PageTimeout:
                pass  # Results that came too late to settle are still results: they are read below, the rest as pending.
            rest = 0 if answers[429] < IPSUPER_LIMITED else min(1800, max(60, *waits)) if waits else 600
            if not page.evaluate("() => window.egressFirstResult !== undefined"):
                codes = "接口返回 " + "、".join(f"{code}×{n}" for code, n in sorted(answers.items())) if answers else "接口没有响应"
                if rest:
                    raise Unreadable(f"IPSuper 限制了查询频率（{codes}）", rest)
                tasks = page.evaluate(r"() => document.body.innerText.match(/(\d+)\s*tasks,?\s*(\d+)\s*running/i)?.slice(1).map(Number)") or [0, 0]
                state = f"{tasks[0]} 项中 {tasks[1]} 项未返回" if tasks[0] else "页面还没开始查询"
                raise Unreadable(f"IPSuper 网页没有显示结果：{state}，{codes}，打开网页用了 {opened} 秒")
            report = page.locator(".attributes-grid").filter(has_text="公司类型").first.evaluate(r"""grid => {
              const headers = [...grid.querySelectorAll(':scope > .grid-header')].slice(1).map(n=>n.innerText.trim());
              const rows = {};
              for(const label of grid.querySelectorAll(':scope > .grid-label')) {
                const values = [];
                let cell = label.nextElementSibling;
                while(cell?.classList.contains('grid-cell')) { values.push(cell.querySelector('.skeleton') ? '' : cell.innerText.trim()); cell=cell.nextElementSibling; }
                if(values.length===headers.length) rows[label.innerText.trim()]=values;
              }
              const riskPercent = {};
              for (const row of document.querySelectorAll('.risk-scores .info-row')) {
                const name = row.querySelector('.info-label')?.textContent.trim();
                const title = row.querySelector('.right-label')?.title || '';
                const match = /^风险\s*\(([0-9.]+)%\)$/.exec(title);
                if (name && match && Number(match[1]) <= 100) riskPercent[name] = Number(match[1]);
              }
              const riskFlags = {};
              const factors = document.querySelector('.factors-grid');
              const flagNames = [...(factors?.querySelectorAll(':scope > .grid-header') || [])].slice(1).map(n=>n.innerText.trim());
              const flagKeys = {Server:'hosting',Abuse:'abuser',Proxy:'proxy',Vpn:'vpn',Tor:'tor',Bot:'crawler'};
              for (const label of factors?.querySelectorAll(':scope > .grid-label') || []) {
                const cells = []; let cell = label.nextElementSibling;
                while (cell?.classList.contains('grid-cell')) { cells.push(cell); cell=cell.nextElementSibling; }
                if (cells.length !== flagNames.length) continue;
                const flags = {};
                cells.forEach((cell,i)=>{
                  const key = flagKeys[flagNames[i]]; const indicator = cell.querySelector('.factor-indicator');
                  // The legend defines bare indicator = negative, detected = positive,
                  // null = unsupported, failed = unavailable, skeleton = still loading. Only the first two vote.
                  if (key && indicator && !['null','failed','skeleton'].some(name => indicator.classList.contains(name))) flags[key] = indicator.classList.contains('detected');
                });
                if (Object.keys(flags).length) riskFlags[label.innerText.trim()] = flags;
              }
              const running = document.body.innerText.match(/\d+\s*tasks,?\s*(\d+)\s*running/i);
              return {headers,rows,riskPercent,riskFlags,pending:running ? Number(running[1]) : 0,ip:new URL(location.href).searchParams.get('ip'),time:Date.now()};
            }""")
            return {**report, "rest": rest} if rest else report
        except Exception:
            # A crashed/closed browser must not replace the original error during cleanup.
            if page and not page.is_closed():
                try:
                    print(provider, "page report unavailable", flush=True)
                except Exception:
                    pass
            raise
        finally:
            browser.close()


class Handler(SimpleHTTPRequestHandler):
    def reply(self, code, data):
        self.send_response(code)
        origin = self.headers.get("Origin")
        if origin in ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Expose-Headers", "Retry-After")
            self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())

    def do_OPTIONS(self):
        self.reply(200 if self.headers.get("Origin") in ORIGINS else 403, {})

    def do_POST(self):
        if (self.path not in {"/lookup/" + name for name in LOCKS} or self.headers.get("Origin") not in ORIGINS
            or self.headers.get("Host") not in {"127.0.0.1:4188","localhost:4188"}
            or self.headers.get_content_type() != "application/json"):
            return self.reply(403, {})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 256: raise ValueError()
            ip = ipaddress.ip_address(json.loads(self.rfile.read(length))["ip"])
            if not ip.is_global or ip.is_multicast or "%" in str(ip): raise ValueError()
        except (TypeError, ValueError, KeyError):
            return self.reply(400, {})
        ip = str(ip)
        provider = self.path.rsplit("/",1)[1]
        lock = LOCKS[provider]
        cache = CACHES[provider]
        if not lock.acquire(timeout=2):
            return self.reply(429, {"error":"上一轮网页查询仍在运行"})
        try:
            result = cache.get(ip)
            partial = result and (result.get("pending") or provider == "sources" and any(row.get("status") != "ok" for row in result.get("sources", {}).values()))
            ttl = 60000 if partial else 600000
            if not result or time.time()*1000-result["time"] > ttl:
                result = lookup(ip, provider)
                if result["ip"] != ip: raise ValueError()
                if len(cache) >= 128: cache.pop(next(iter(cache)))
                cache[ip] = result
            self.reply(200,result)
        except Exception as exc:
            print(provider, exc if isinstance(exc, Unreadable) else type(exc).__name__, flush=True)
            self.reply(502, {"error":str(exc) if isinstance(exc, Unreadable) else provider + " 网页未返回可读取的报告"})
        finally:
            lock.release()

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/health":
            return self.reply(200, {"status": "ok", "providers": list(LOCKS)})
        allowed = {"/","/index.html","/privacy.html","/vps.html","/config.js","/styles.css","/vps.css","/favicon.svg","/data/vps-nodes.json","/data/vps-snapshot.json","/data/vps-plans.json","/data/vps-reviews.json"}
        allowed.update("/downloads/" + p.name for p in (ROOT / "downloads").glob("egress-browser-helper-v*.zip"))
        if path not in allowed and path not in {"/src/"+p.name for p in (ROOT/"src").glob("*.js")}:
            return self.send_error(404)
        super().do_GET()

    do_HEAD = do_GET


if __name__ == "__main__":
    os.chdir(ROOT)
    try:
        proxy = lookup_proxy()
    except ValueError as exc:
        raise SystemExit(str(exc))
    print("网页查询经代理 " + proxy["server"] if proxy else "网页查询使用本机出口", flush=True)
    helper = ThreadingHTTPServer(("127.0.0.1",4188), Handler)
    try:
        site = ThreadingHTTPServer(("127.0.0.1",4187), Handler)
    except OSError:
        site = None
    if site:
        threading.Thread(target=site.serve_forever, daemon=True).start()
    helper.serve_forever()

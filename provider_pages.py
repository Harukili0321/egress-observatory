"""Bounded, fixed-site browser fallbacks for unavailable provider records."""
import asyncio
import os
import time
from pathlib import Path
from urllib.parse import unquote, urlsplit

SITES = {
    "iphub": "https://iphub.info/?ip={ip}",
    "ipqs": "https://www.ipqualityscore.com/free-ip-lookup-proxy-vpn-test/lookup/{ip}",
    "ipdata": "https://ipdata.co/{ip}",
    "ipregistry": "https://ipregistry.co/{ip}",
    "dbip": "https://db-ip.com/{ip}",
    "scamalytics": "https://scamalytics.com/ip/{ip}",
    "ipapiis": "https://ipapi.is/?q={ip}",
    "ipquery": "https://api.ipquery.io/{ip}?format=json",
    "blackbox": "https://blackbox.ipinfo.app/api/v3beta/{ip}",
}


def lookup_proxy():
    """Playwright proxy from EGRESS_LOOKUP_PROXY, so page lookups can leave through another exit."""
    value = os.environ.get("EGRESS_LOOKUP_PROXY", "").strip()
    if not value:
        return None
    # Parse errors quote the whole netloc, credentials included; replace them with a fixed message.
    try:
        url = urlsplit(value if "://" in value else "http://" + value)
        valid = url.scheme in {"http", "https", "socks5"} and url.hostname and url.port
    except ValueError:
        valid = False
    if not valid:
        raise ValueError("EGRESS_LOOKUP_PROXY 应写成 http://主机:端口、http://用户名:密码@主机:端口 或 socks5://主机:端口")
    if url.scheme == "socks5" and url.username:
        raise ValueError("Chromium 不支持带认证的 SOCKS5 代理，请改用 HTTP 代理或本机转发端口")
    proxy = {"server": url.scheme + "://" + url.netloc.rpartition("@")[2]}
    if url.username:
        proxy.update(username=unquote(url.username), password=unquote(url.password or ""))
    return proxy


def launch_options(api):
    options = {"headless": True}
    if not Path(api.chromium.executable_path).exists():
        options["channel"] = "chrome"
    proxy = lookup_proxy()
    if proxy:
        options["proxy"] = proxy
    return options


# A site that failed this many lookups in a row is not read for a while, so that it stops taking browser time from lookups
# that can succeed. Its rows then say so and keep the time of the last real attempt. After that, one lookup tries it again.
FAILURES = 3
REST_SECONDS = 1800


class NoRecord(ValueError):
    """The site answered for this IP but has nothing usable on it, which says nothing about other IPs."""


def lookup_sources(ip, record=None):
    """Read the fixed sites. `record` is a dict the caller keeps between lookups; without one, every site is always read."""
    return asyncio.run(_lookup(ip, {} if record is None else record))


async def _lookup(ip, record):
    from playwright.async_api import async_playwright
    extractor = (Path(__file__).parent / "src" / "page-extract.js").read_text(encoding="utf-8").replace("export function", "function")
    evaluate = "({provider,ip,raw}) => {" + extractor + "; return extractProviderPage(provider,ip,raw); }"
    async with async_playwright() as api:
        browser = await api.chromium.launch(**launch_options(api))
        context = await browser.new_context(locale="en-US", viewport={"width": 1440, "height": 1000})
        slots = asyncio.Semaphore(3)

        async def read(provider, url):
            async with slots:
                page = await context.new_page()
                observed = None
                try:
                    raw = None
                    if provider == "iphub":
                        # Use the guest lookup used by the public page, in its browser
                        # context. It needs no account and does not wait for CDN widgets.
                        response = await page.goto(url.format(ip=ip), wait_until="commit", timeout=20000)
                        await page.locator("body").wait_for(state="attached", timeout=10000)
                        reply = await page.evaluate("""async ip => {
                          const response = await fetch('/api/lookup/ip', {method:'POST', headers:{'Content-Type':'application/json',Accept:'application/json'}, body:JSON.stringify({ip,apiKeyID:'guest','cf-turnstile-response':null}),signal:AbortSignal.timeout(20000)});
                          return {status:response.status,payload:await response.json()};
                        }""", ip)
                        if reply["status"] != 200:
                            raise ValueError("IPHub 网页查询返回 HTTP " + str(reply["status"]))
                        payload = reply["payload"]
                        if payload.get("captchaRequired"):
                            raise ValueError("IPHub 网页需要人机校验")
                        if payload.get("success") is not True or payload.get("data", {}).get("ip") != ip:
                            raise NoRecord("IPHub 网页未返回目标记录")
                        raw = payload["data"]
                    else:
                        response = await page.goto(url.format(ip=ip), wait_until="commit", timeout=20000)
                    if urlsplit(page.url).hostname != urlsplit(url).hostname:
                        raise ValueError("网页跳转到其他站点，未读取字段")
                    # A normal navigation may first receive a browser-check document.
                    # Wait for it to settle without interacting with a CAPTCHA.
                    if not response or response.status >= 400 and not (provider == "ipqs" and response.status == 403):
                        raise ValueError("网页访问受限" if response and response.status in (401, 403) else "网页返回 HTTP " + str(response.status if response else "无响应"))
                    await page.locator("body").wait_for(state="attached", timeout=10000)
                    if provider == "ipapiis":
                        await page.get_by_role("searchbox", name="Search by IP address or ASN").fill(ip, timeout=4000)
                        await page.get_by_role("button", name="Run IP lookup", exact=True).click(timeout=4000)
                    # Give client-rendered JSON a bounded chance to replace placeholders.
                    end = time.monotonic() + (30 if provider == "ipqs" else 10)
                    while True:
                        try:
                            observed = await page.evaluate(evaluate, {"provider": provider, "ip": ip, "raw": raw})
                            break
                        except Exception as exc:
                            if time.monotonic() >= end:
                                message = str(exc).split("Error: ")[-1].split("\n")[0]
                                error = NoRecord if message.startswith("目标 IP 已匹配") else ValueError
                                raise error(message if message.startswith("网页") else "网页字段暂不可读取") from None
                            await asyncio.sleep(0.8)
                    return provider, True, {"status": "ok", "data": observed["data"], "site": url.format(ip=ip), "time": int(time.time()*1000)}
                except Exception as exc:
                    message = str(exc) if isinstance(exc, ValueError) else "网页加载或查询超时"
                    return provider, isinstance(exc, NoRecord), {"status": "error", "error": message[:100], "site": url.format(ip=ip), "time": int(time.time()*1000)}
                finally:
                    await page.close()
        now = time.monotonic()
        ago = lambda tried: max(1, round((time.time()*1000 - tried) / 60000))
        rows = {name: {"status": "error", "error": f"该网站近期连续读取失败，本次未读取；{ago(tried)} 分钟前：{reason}"[:100], "site": SITES[name].format(ip=ip), "time": tried}
                for name, (failures, reason, tried, until) in record.items() if failures >= FAILURES and now < until}
        try:
            read_now = await asyncio.gather(*(read(name, url) for name, url in SITES.items() if name not in rows))
            # When not a single site answered, the browser or the network failed, not the sites.
            working = any(answered for _, answered, _ in read_now)
            for name, answered, row in read_now:
                rows[name] = row
                if answered:
                    record.pop(name, None)
                elif working:
                    record[name] = (record.get(name, (0,))[0] + 1, row["error"], row["time"], time.monotonic() + REST_SECONDS)
            return {"ip": ip, "time": int(time.time()*1000), "sources": {name: rows[name] for name in SITES}}
        finally:
            await context.close()
            await browser.close()

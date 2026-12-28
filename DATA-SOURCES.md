# 公开查询服务的间接补充

更新日期：2026-12-15。

本站只把实际返回、且与目标 IP 一致的字段纳入结果。间接来源保留服务名称、版本或缓存时间；没有证据的原始数据库名称继续保持未确认。

## TechnikNews IPgeo

[公开入口](https://api.techniknews.net/)提供 IPgeo 服务；接口为 `https://api.techniknews.net/ipgeo/{IP}`，本轮公共地址查询实际返回 HTTP 200 与 CORS `*`。

可补充国家、城市、ASN、组织、PTR、移动、代理和机房标记。响应采用 ip-api 兼容结构，本站不据此宣称其原始数据库归属已得到独立核实。

当前目标的主 ip-api 查询真实成功时跳过补充请求；主查询失败或服务端未启用时才调用这个独立公开接口。两条路径不会同时给同一轮增加定位票。返回的 `cacheTimestamp` 保留为来源时间；来源缓存不会伪装成实时检测。

## Blackbox v3 beta

[官方接口说明](https://blackbox.ipinfo.app/)明确公开 `GET /api/v3beta/{IP}`，Beta 阶段不要求 API key，未来可能变化。接口不稳定或要求授权时显示不可用。

替换原先的 v1 Y/N 读取方式。v1 的 Y 包含机房、云平台等不同列表命中，不能统一当成代理。v3 分别读取 `proxy`、`tor`、`hosting`、`vpnasn`、`goodvpn` 等实际信号，保留分类、规则依据和服务版本。

分类为 unknown 时，未命中信号不作为明确阴性票；分类置信度不换算成欺诈分。Spamhaus、SFS、IC3 的间接标记保留在报告中，避免同源情报重复扣分。该服务属于 ipinfo.app，不能归名为 IPinfo.io 数据库。

## VPNDetection

[官方接口说明](https://docs.vpndetection.io/api)公开 `https://api.vpndetection.io/{IP}`，无需 API key，支持 CORS，由浏览器直接查询。

免 key 返回 `is_vpn`、`is_tor`、`is_relay`、`is_bogon`，以及国家、时区和 ASN（号码、名称、前缀、`asn.type`）。VPN、Tor 和中继分别以 0.8 权重投票，只有明确的布尔值计票；Bogon（保留地址）仅展示。来源卡和报告展示返回的国家、时区和 ASN 信息。这些字段不参与定位、网络归属或使用类型投票。

## IPPure

[官方接口说明](https://ippure.com/MyIP-Info-API.html)公开 `https://my.ippure.com/v1/info`，注明“该接口尚处在测试阶段，可能会有变动”。接口没有目标参数，只描述发起请求的出口；响应不带 CORS 头，网页不能直接读取。所以只由 `browser-helper`（v1.3.7 起）在 Egress 检测本机出口时，在用户自己的浏览器里请求（`credentials: 'omit'`，不带会话）；检测别人的 IP 时不请求。IPPure 没有按 IP 查询的结果页。

2026-12-13 按官方说明核对的字段：`ip`、`asn`（数字）、`asOrganization`、`country` 与 `countryCode`、`region` 与 `regionCode`、`city`、`timezone`、`latitude` 与 `longitude`（字符串）、`postalCode`、`fraudScore`（0–100）、`isResidential`、`isBroadcast`、`userAgent`。本站不读取 `userAgent` 和邮编。同日从一个 IPv4 出口实际请求一次：HTTP 200、`application/json`，字段与类型同上（`asn`、`fraudScore` 为整数，`isResidential`、`isBroadcast` 为布尔值）；请求带 `Origin` 时响应也没有 `Access-Control-*` 头。IPv6 出口的响应尚未观察。

返回的 `ip` 与目标一致才采用。不一致（按站点分流、IPv4 与 IPv6 走不同出口）时标为“浏览器当前出口与目标不同”，不回传 IPPure 看到的地址。`my.ippure.com` 同时有 A 和 AAAA 记录：双栈网络下浏览器可能经 IPv6 访问它，这时检测 IPv4 出口拿不到 IPPure 结果，查询详情注明“IPPure 经 IPv6 访问”。

IPPure 是国内站点的自建库，上游未具名、方法未公开，只作旁证：来源卡“IPPure（旁证）”照常展示下列字段，权重为 0，不参与任何投票，也不改变扣分或加分（见 [SCORING.md](SCORING.md)）。

- `fraudScore`：[FAQ](https://ippure.com/faq.html) 说明系数来自互联网风险数据库与蜜罐统计，随记录时间衰减，没有记录的 IP 按所在网段等信息推断；IPv6 地址不计算系数，所以检测 IPv6 出口时不展示。卡片附上 ippure.com 页面的档位名（0–15 极度纯净、15–25 纯净、25–40 中性、40–50 轻度风险、50–70 中度风险、70–100 极度风险，每档含上限）。
- `isResidential`：只有住宅与非住宅两类，接口说明称为“是否机房 IP”，ippure.com 也把 business 类网络显示为机房。卡片显示住宅或机房。
- `isBroadcast`：IPPure 按注册地与它的定位给出的原生 / 广播判定，只在卡片上显示，原生判断不列入。
- 国家、城市、时区、坐标、ASN 与组织同样只展示。字段缺失时保持未知。

## NetAPI Nightwatch

[官方接口说明](https://netapi.com/help/api/)公开 `https://netapi.com/api-json/?method=compromised-check&value={IP}`，无需 API key，由浏览器直接查询。数据来自 NetAPI 自己运营的蜜罐传感器，按 CC BY 4.0 发布，[列表页](https://netapi.com/compromised-ips/)每小时更新。

2026-12-13 实际请求：带 `Origin` 头时返回 HTTP 200 与 CORS `*`；当前列表中的地址返回 `listed_now: true`、`first_seen`、`last_seen` 和 `block_reason`（如 `NetAPI network sensors: service exploit`）；只在 30 天列表中的地址返回 `listed_now: false`、`listed_ever: true`；一个公共 DNS 解析器地址两者都是 `false`；非 IP 输入返回 `error.code = invalid_value`。

- `listed_now`：48 小时内攻击过蜜罐；`listed_ever`：近 30 天内攻击过（接口说明文字为 “live list or the last 30 days”）。两者都为 `false` 只说明传感器没有看到，不当作干净证据。
- 只收录 IPv4：IPv6 地址一律返回 `false`，页面对 IPv6 显示“仅收录 IPv4”，不发请求。
- 评分把它当作一份按 IP 查询的攻击列表，与 FireHOL、blocklist.de 等一起计入“威胁情报列表”，见 [SCORING.md](SCORING.md)。它不投“滥用标记”票，避免同一观测重复扣分。
- 接口限额为每个客户端 IP 每分钟 30 次、每天 1,000 次，每次检测只查一次。按 IP 查询看不到同 /24 邻居，也不参与 ASN 滥用密度。

## Net Atlas

[官方接口说明](https://www.ipinfo.app/api/ip2country/)公开 `https://atlas.ipinfo.app/api/v2/ip/{IP}`，无需鉴权且支持 CORS，网络归属数据关联 IPtoASN/BGP。

补充 ASN、组织与前缀。接口顶层国家标签是宣告 AS 的注册国家，与 `location` 地理信息分开保留，也不自动推导“原生／广播”。

官方文档明确 `location.source = baseline` 来自 DB-IP City Lite（CC BY 4.0）。这条路径按 0.6 权重补充地理字段，并与 DB-IP、FreeIPAPI 按底层数据库去重；国家、城市和时区分别取同库已返回字段中权重最高的一票。其他定位路径（geofeed、registry、override 等）保留来源，只展示。页面保留“IP Geolocation by DB-IP”署名。

## AbuseIPDB 中的 IPinfo 字段（需要账号授权）

[官方 CHECK 文档](https://docs.abuseipdb.com/#check-endpoint)明确位置、使用类型、ISP 与域名来自 IPinfo。后端已有独立的密钥配置入口；未配置时显示“未配置密钥”，这些字段保持未知。AbuseIPDB 自身的举报分保留其独立来源。

## 按站点出口

连接实测除普通回显服务外，还读取各服务自己的域名看到的出口，用来发现规则分流把哪些服务送往了别的节点。只采用返回的地址与国家，读取失败时保持未知。

- **OpenAI / Anthropic**：`chatgpt.com`、`api.openai.com`、`claude.ai`、`api.anthropic.com` 都在 Cloudflare 后面，`/cdn-cgi/trace` 返回 `ip` 与 Cloudflare 判定的 `loc`。2026-11-29 实际请求这四个地址，均返回 HTTP 200 与 CORS `*`。
- **Google**：Gemini 的页面不允许跨域读取。页面改用 `https://dns.google/resolve?name=o-o.myaddr.l.google.com&type=TXT`，Google 的权威服务器在 TXT 里回传它从 Google Public DNS 收到的 `edns0-client-subnet`，即访客出口所在的 /24（IPv6 为更大的前缀）。这只代表经 `dns.google` 的连接；分流规则通常把 Google 域名放在一起，但单独为 Gemini 写的规则不一定覆盖它。尚未在真实网络中观察。
- **Netflix**：fast.com 由 Netflix 运营，规则集的 Netflix 分类通常包含它。页面调用 fast.com 自己页面使用的 `api.fast.com/netflix/speedtest/v2`（公开的页面 token，`urlCount=1`），读取 `client.ip` 与 `client.location.country`，不请求返回的测速地址。尚未在真实网络中观察。
- YouTube、Disney+、TikTok 等没有找到网页能跨域读取的回显接口，暂不检测。

## 共享人数估计

[Proxycheck](https://proxycheck.io/api/) 的 `device_estimate` 给出该地址和所在网段的设备估计，是本站判断共享的第三方数据。官方文档没有写明网段大小和统计时间窗口。地址估计为 0 表示没有观测到，不当作没人使用。本站自己的检测记录只计入在这个 IP 上做过检测的人，只能当作下限，不能单独说明 IP 是独享的。

[ping0](https://ping0.cc/ip/faq) 的共享人数是过去 12 个月独立用户的估算，FAQ 没有披露具体数据来源，[API](https://ping0.cc/ip/api) 的返回字段里也没有这一项，所以本站只提供它的查询链接。

## AlienVault OTX 报告时间

[OTX](https://otx.alienvault.com/api) 的 `/api/v1/indicators/{IPv4|IPv6}/{IP}/general` 在 `pulse_info.pulses` 里给出每份报告的 `created` 和 `modified`。2026-12-13 实际请求：一个 Tor 出口返回 50 份报告（`count` 也是 50），按 `modified` 从新到旧排列；另一个只有 3 份报告的地址，最近一次更新在 2024 年。

接口不给单个指标加入报告的时间。本站取所有报告里最近一次 `modified` 的日期：报告的更新时间不早于其中任何指标，所以只有连最近一次更新都很旧时，评分才按旧报告减轻，见 [SCORING.md](SCORING.md)。没有日期时按全额计。

## 来源网页补全

按 2026-11-05 的用户请求，对字段不足的来源增加单目标网页读取：IPHub、IPQualityScore、IPData、IPRegistry、DB-IP、Scamalytics、ipapi.is、IPQuery、Blackbox。固定目标地址、有限等待，成功和失败均逐源展示。云端服务里，一个网站连续 3 次读取失败后停读 30 分钟，期间注明“本次未读取”和上次读取失败的时间、原因；网站正常应答、只是没有该 IP 的记录，或者同一次查询里所有网站都没有应答，都不算网站失败。本机服务每次都读。遇到人机校验时停止读取并保留原因；网页未显示的字段保持未知，接口已提供的字段优先。

IPHub 的 `block=0` 覆盖家宽和商业，只展示“家宽或商业”；`block=1` 覆盖代理、VPN 和机房，只展示该组合标签。两者均不推导单独的使用类型。IPQualityScore 只使用目标表格中的明确 VPN、PROXY、TOR 字段及明确风险分。Scamalytics 风险与匿名标记保持同库合并，地理字段不重复投票。

用户可在多源类型区展开“从来源网页补全”，通过书签从自己的官方查询页回传当前目标字段，或粘贴报告 JSON；核对 IP 与 10 分钟有效期。IPPure 没有按 IP 查询的结果页，书签不支持它；检测本机出口时由插件读取它的本机接口，见上方 IPPure 一节。

云端 Chromium 从 2026-12-26 起暂停读取 IPSuper：它按出口 IP 限制频率，而所有访客的查询共用云端的一个出口，它的服务条款也禁止绕过访问限制；取得对方的 API 或许可后再恢复。安装插件的访客用自己的浏览器读取 IPSuper 的逐库类型、风险分和风险矩阵，本机服务也照常读取。`browser-helper` 是当前 Chrome 会话的可选增强，由 Egress 查询入口触发，读取 IPHub、IPQualityScore 与 IPSuper 后关闭临时结果页。独立 Chromium 会话受人机校验限制时保留失败原因，当前 Chrome 的成功报告仍能自动补齐字段。IPHub 除 block 组合标签外，按网页明确的 `proxyType.proxy`、`tor`、`hosting`、`relay` 等字段参与对应投票；组合 block 标签不拆成 VPN 或代理标记。

IPSuper 风险矩阵按其页面图例读取：`detected` 为明确阳性，普通指示格为明确阴性，`null`（不支持）、`failed`（获取失败）和 `skeleton`（仍在加载）均不参与。云端和本机服务读到第一批结果后，最多再等 10 秒；届时还没返回的数据库按未知处理，页面注明未返回的项数，这样的报告只缓存 60 秒。网页要求人机校验、打不开、各数据库都没有结果或超过限定时间时，不再等待，返回具体原因。云端恢复读取后，收到 429 就按对方给的时间（没给则 10 分钟）暂停读取，期间直接告诉访客多久后再试。逐库的 VPN、Proxy、Tor、Server、Abuse、Bot 分别映射到已有评分字段。IPQualityScore、Scamalytics、AbuseIPDB 的具名风险分进入同库风险评分；其他百分比不自动当作欺诈分。Chrome、官网与间接网页的补充都保留来源和时间，同一数据库不增加重复票。

IPOK 补充覆盖其已返回的 IPHub、vpnapi.io、Scamalytics、IPQS、ip-api、ipapi.is、Proxycheck 和 AbuseIPDB 具名行。只有目标一致、行明确成功且观测时间在最近 72 小时的记录用于补缺；时间不明、超过时限和额度不足均保留原因。支持明确的使用 / 公司类型、风险分与匿名标记，已有同库字段优先。IPSuper Chrome 页面与云端页面同时返回时使用较新的观察，避免旧缓存覆盖新补全。

## 插件网页读取评估

2026-12-13 逐个核对了站点已在用、但插件还不读取网页的来源。

核对方式：
- 用一个公共 DNS 解析器地址打开各来源的结果页。有 Cloudflare 安全校验的页面，在真实 Chrome 中打开。
- 把页面字段和站点现有接口返回的字段对照。
- 查看来源自己的使用说明和条款。

**不接入**：网页不比现有接口多出可用字段，或者来源不允许程序读取网页。

- **ipwho.is**：`ipwho.is/<IP>` 即使按网页请求，返回的也是 `application/json`，和站点已调用的接口相同。
- **ipapi.co**：结果页的 HTML 不含目标数据，页面里的查询框调用的就是站点已在用的 `/<IP>/json/` 接口。
- **AlienVault OTX**：指标页是单页应用的空壳（约 8 KB，不含目标数据），内容来自站点已在用的公开接口 `/api/v1/indicators/IPv4/<IP>/…`。需要更多字段时，直接增加接口分段即可。
- **Net.Coffee**：页面脚本 `ip-page.js` 读取的是站点已在用的 `/api/ip/lookup/<IP>`。其余模块是端口扫描、全球 Ping 和相关 IP，评分用不到；端口扫描还会主动探测目标，不应由检测页面触发。
- **iplocation.net**：
  - 主结果写明数据由 IP2Location 提供，VPN、代理、Tor 和欺诈分也来自 IP2Location，站点已经通过后端和插件读取 IP2Location。
  - 对比表里的 ipapi.is、IPinfo、Ipregistry 也已直接查询，读取网页会重复计票；只有 IPBase 是新库，而且只有地理位置。
  - 站点继续用 iplocation.net 的接口读取国家和运营商。
- **StopForumSpam**：官网把接口、插件和下载文件作为自动获取数据的方式，站点已直接调用接口。结果页前有 Cloudflare 安全校验。
- **GetIPIntel**：
  - 网页查询每次都要通过 Cloudflare Turnstile，页面写明自动查询请使用免费接口，条款也不允许随意或连续查询 IP。
  - 插件不处理人机验证，所以继续走需要联系邮箱的可选后端接口。
- **vpnapi.io**：
  - 官网没有按 IP 的固定结果地址。首页演示只查访问者自己的 IP，调用时带页面内嵌的 key 和 CSRF 令牌。
  - 继续使用需要 key 的可选后端接口。
- **Shodan**：
  - [服务条款](https://account.shodan.io/terms)禁止用脚本或爬虫等自动方式访问网站。
  - 站点用的 InternetDB 是官方提供给程序查询的免 key 接口，已覆盖端口、主机名、标签和漏洞。
- **bgp.tools**：
  - [官方说明](https://bgp.tools/kb/api)网页只面向人工浏览，抓取 HTML 的用户可能被直接封禁，自动查询应使用 whois 或数据导出。
  - 前缀和 ASN 信息已由 RIPEstat 与 RDAP 提供，bgp.tools 继续只作为链接。
- **Cloudflare Radar**：
  - `radar.cloudflare.com/ip/<IP>` 可以查任意地址，但只展示地理位置、所属 AS 和近 7 天的公开 URL 扫描，没有针对这个 IP 的风险信号。
  - 本机出口的 Cloudflare 视角已由 Radar 的连接测试接口（`check-perf`）读取，ASN 的机器流量占比经后端 Radar 接口获取。

**可接入**（插件读取由单独的改动实现）：

- **CrowdSec CTI**：
  - `app.crowdsec.net/cti/<IP>` 未登录也能打开，结果显示在页面上。未登录额度为每 24 小时 10 次、每小时 5 次，登录后提高。
  - 页面字段有：社区置信度、首次与最近出现时间、Known For（行为）、MITRE 技术、IP 段、反向 DNS、分类、所在的屏蔽列表、被攻击国家和攻击详情。
  - Activity 区的 “The CrowdSec community has never reported this IP” 不能单独作为“未上报”的依据：有旧攻击记录的地址也显示这句。是否未上报要看页面取回的记录，读取规则见下文“CrowdSec CTI 结果页（插件）”。
- **IPPure**：
  - 没有按 IP 查询的结果页，但提供只查调用者自己的公开接口 `my.ippure.com/v1/info`（官方标注为测试阶段）。它返回风险系数 `fraudScore`、是否住宅 `isResidential` 和是否广播 `isBroadcast`。
  - 响应没有 CORS 头，网页不能直接调用。
  - 插件在用户自己的浏览器里请求时，结果属于浏览器当前的出口，只有返回的 `ip` 与目标一致时才能使用，所以只适合检测本机出口。

## Net.Coffee 的底层来源

目标查询响应（`https://ip.net.coffee/api/ip/lookup/<IP>`）的 `geo_sources` 为地理观察。抽样查询返回 g1、g2、g3、g7；[页面脚本](https://ip.net.coffee/ip/ip-page.js?v=20260910d)按 g1、g7、g3、g2 排序。公开响应和显示逻辑没有给出这些代码与具体厂商的对应关系。company_type、isResidential、is_datacenter 是顶层汇总字段，没有逐库标签。本站保留各来源代号，只在旁证区展示，不参与数据库类型或定位投票。[官方卡片说明](https://card.net.coffee/)披露的资料包括 BGP、反向 DNS、WHOIS 和历史滥用记录。

本机查询服务支持在授权范围内按单个目标读取 IPinfo 详情页。结果仅回到发起查询的页面，网页与接口按 IPinfo 同库合并。

## CrowdSec CTI 结果页（插件）

2026-12-13 在真实 Chrome 中未登录打开 `https://app.crowdsec.net/cti/<IP>`，核对了三类地址：Tor 出口（Malicious）、只有旧攻击记录的地址（Known）和没有任何上报的家宽地址（Unknown）。页面加载完成后才向 CrowdSec 的公开 CTI 接口取回记录，取回之前显示一张空白卡片：Unknown IP，位置、AS 和出现时间都是 Unknown。没有任何上报的地址同样显示 Unknown IP，但接口返回 200，卡片上有国家和 AS。插件因此结合页面自身那次请求的状态和卡片内容判断：

- **社区未上报**：接口返回 200，卡片为 Unknown IP，没有首次出现时间、行为和分类，但已显示国家或 AS；或者接口返回 404。插件记为信誉 `unknown`，滥用标记为明确的否。接口返回 200 但卡片上既没有国家也没有 AS 时无法区分，查询详情显示读取失败，来源保持未知。Activity 区的 “The CrowdSec community has never reported this IP” 只表示近期没有活动曲线，有旧攻击记录的 Known 地址也显示这句，不作为判断依据。404 只在页面代码中见到，尚未实际观察。
- **429**：未登录额度用尽（每小时 5 次、每 24 小时 10 次，登录后提高），页面弹出 “You've reached your free quota”。查询详情显示“限流”和这条原因，来源保持未知，不当作干净。
- **有记录**：读取目标 IP 与页面一致的记录。
  - 信誉标签（Malicious / Suspicious / Known / Benign / Safe / Unknown IP）写入 `reputation`。Malicious 与 Suspicious 记为滥用；Safe（正规服务）与 Benign（无威胁）记为明确的否；Known 按 CrowdSec 的说明是“有上报，但还不能确定威胁程度”，滥用保持未知。
  - Known For 里的行为（去掉 CVE 编号，最多 6 项）写入 `behaviors`。信誉为恶意或可疑时，评分说明列出这些行为。
  - 分类标题（最多 6 项）写入 `classifications`，在查询详情中展示。只有含 TOR 的分类记为 Tor 阳性。CrowdSec 的权重按直接观测计入，而 VPN 和代理分类（例如 CrowdSec AI 的 “VPN or Proxy”）是根据社区信号推断的，所以只展示、不参与 VPN 和代理投票。没有分类不算否定。
  - Location 的国家代码与 AS 名称只展示，不参与定位投票（未上报的地址也读取）。
  - 页面没有 0–100 的综合分，风险分保持未知。Crowd Confidence、首次与最近出现时间（只有相对时间）、MITRE 技术、所在屏蔽列表、被攻击国家和攻击详情暂不读取。

网站接口已用 key 返回 CrowdSec 结果时，插件跳过这个页面，不消耗访客额度。网页与接口的结果按同一个 CrowdSec 来源合并，只计一份权重。服务器端的网页查询不读取 CrowdSec，避免所有访客共用服务器出口的额度。

登录 CrowdSec 的浏览器改由控制台会话取回记录，额度更高，但页面不再请求公开接口。这时有上报的地址照常读取；没有上报的地址无法确认，查询详情显示读取失败，不会记为“未上报”。登录状态尚未实际观察。

## VPS 测评页的来源

下面的来源只用于 `vps.html`，不参与 IP 评分。

- **商家官网**：目录里的价格、配置、宣称线路和退款说明，2026-12-28 读取（1,090 个套餐沿用 2026-12-27 的读数，3 个沿用 2026-12-15 的读数，页面上有标注），每个方案附官网链接；页面运行时不读取商家网站。宣称线路不等于实测。
- **第三方测评清单**：DigVPS、NodeSeek、IDC Flare、MeowVPS、LowEndTalk、V2EX、LINUX DO 和 Trustpilot 上的测评与使用反馈，2026-12-27 整理成随站点发布的 `data/vps-reviews.json`，只有标题、日期和原文链接；页面运行时不访问这些站点。
- **商家的测试 IP**：节点榜的地址取自商家官网、Looking Glass 或公告里公开的测试 IP，每个节点在 `data/vps-nodes.json` 的 `ipSource` 里附出处。测试 IP 代表所在机房的网络，不等于下单后分到的 IP。
- **节点的 IP 属性**：ASN 与组织来自 ip-api.com；注册国家来自 [RIPEstat](https://stat.ripe.net/) 的 `rir-geo`，与机房所在国一致记为原生，否则为广播；风险分来自 Proxycheck。每天刷新一次，读不到就不显示。
- **[Frankfurter](https://frankfurter.dev/)**：`https://api.frankfurter.dev/v2/rates`，各国央行参考汇率，浏览器直接读取、无需 key；读取失败时用目录里的备用汇率并标明日期。
- **[Globalping](https://globalping.io/)**：`https://api.globalping.io/v1/measurements`，从中国大陆电信（AS4134）、联通（AS4837）、移动（AS9808）的探针发起 mtr 和 Ping。节点榜由后端每三小时测一次，每网一个探针、16 个包，骨干网没有在线探针时换用同一运营商的省网（例如联通 AS4808）；同一次测量还从香港（AS133752）、东京（AS3258）、洛杉矶（AS36352）的机房探针各测一次，用来给落地机评分；访客自己发起的测量由浏览器直接调用，匿名额度每小时 250 次，限流时显示等待时间并停止。
- **访客提交**：YABS 跑分、backtrace / NextTrace / mtr 的回程识别结果和评价都是访客自报，本站只校验格式。
- **社区动态**：LowEndTalk Offers、NodeSeek、V2EX VPS 节点、MeowVPS 测评文章的公开 RSS，由后端每 30 分钟读取一次，只保留标题、链接和发布时间。
- **MeowVPS 与 NodeQuality**：目录给部分商家附 MeowVPS 商家页链接；NodeQuality 报告页需要人机验证，只作为评价里的外链。

条款、取舍和线路识别规则见 [docs/vps-research.md](docs/vps-research.md)。

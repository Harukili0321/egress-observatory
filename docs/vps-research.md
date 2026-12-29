# VPS 测评调研记录

核对日期：2026-12-15。本文记录 VPS 测评页（`vps.html`）的选题依据：能接入哪些测评结果、怎样判断中国三网回程线路、价格与评价从哪里来、哪些只能给链接。每条事实都附来源；没有观察到的保持未知。

## 一、页面要回答的问题

| 场景 | 访客想知道 | 页面提供 |
| --- | --- | --- |
| 选购前 | 哪家、哪个机房、什么线路、多少钱 | 商家与方案目录：统一折算月均价格，官方线路宣称与社区实测分开标注 |
| 选购前 | 这个机房从国内连过去到底多快、稳不稳 | 节点榜：国内三网和香港、东京、洛杉矶每三小时一次的延迟与丢包、历史条，按线路机和落地机分开的评分 |
| 选购前 | 这家靠不靠谱 | 商家背景（公司、ASN、成立年份）、社区讨论链接、事故记录、访客评价 |
| 买到后 | 性能和网络是否货对板 | 生成 YABS 命令，结果直接提交或粘贴 JSON 预览 |
| 买到后 | 回程到底走什么线路 | 粘贴 backtrace / NextTrace / mtr / traceroute 输出，本地识别三网线路 |
| 买到后 | IP 干不干净 | 跳到 Egress 主页面 `?ip=` 检测 |

## 二、测评工具与可接入格式

### YABS（Yet Another Bench Script）

源码：[masonr/yet-another-bench-script](https://github.com/masonr/yet-another-bench-script)（`yabs.sh`，版本 `v2026-10-31`）。

- `-j` 在结束时打印 JSON，`-w <文件>` 写入文件，`-s <URL>` 用 `curl -s -H "Content-Type:application/json" -X POST` 把 JSON 发到 URL（没有 curl 时用 wget）。多个 URL 用逗号分隔，所以提交地址不能含逗号。
- 服务端的响应体会原样打印在 VPS 终端上，适合回一行结果链接。
- JSON 字段：`version`、`time`（VPS 本地时间 `YYYYMMDD-HHMMSS`）、`os{arch,distro,kernel,uptime,vm}`、`net{ipv4,ipv6}`、`cpu{model,cores,freq,aes,virt}`、`mem{ram,swap,disk}`（KiB / KB）、`ip_info{protocol,isp,asn,org,city,region,region_code,country}`、`partition`、`fio[]{bs,speed_r,iops_r,speed_w,iops_w,speed_rw,iops_rw,speed_units:"KBps"}`、`iperf[]{mode,provider,loc,send,recv,latency}`（如 `"938 Mbits/sec"`、`"busy"`）、`geekbench[]{version,single,multi,url}`、`runtime{start,end,elapsed}`。
- `ip_info` 来自 ip6.me 与 ip-api.com，只含运营商、ASN、城市和国家，**不含 IP 地址**。
- JSON 由字符串直接拼接，CPU 型号或发行版名里出现引号时可能不是合法 JSON，接收端要能拒绝并说明原因。
- iperf 默认节点在伦敦、阿姆斯特丹、塔什干、新加坡、洛杉矶、纽约、圣保罗，没有中国大陆节点，所以 YABS 的网络部分不能说明国内访问质量。

### NextTrace

源码：[nxtrace/NTrace-core](https://github.com/nxtrace/NTrace-core)（GPL-3.0）。

- `--json`：传统 traceroute 结构，`Hops` 是“每跳 × 每次探测”的二维数组，每项有 `Success`、`Address.IP`、`Hostname`、`TTL`、`RTT`（纳秒）、`Geo{asnumber,country,prov,city,owner,…}`。
- `-r --json` 或 `--mtr --json`：MTR JSON v1（`docs/mtr-json.md`），报告模式输出一个对象，`stats[]` 含 `ttl`、`ip`、`loss_percent`、`avg_ms`、`best_ms`、`wrst_ms`、`stdev_ms`、`geo`；流模式是 NDJSON，`probe` 事件的 `record` 含 `ttl`、`ip`、`asn`。
- 快速回程模式内置北京、上海、广州、杭州、合肥等地的电信 163 / CN2、联通 169 / 9929、移动 CMNET / CMIN2、教育网、科技网目标，域名形如 `ipv4.pek-4809.endpoint.nxtrace.org`。

### backtrace 与融合怪

- [oneclickvirt/backtrace](https://github.com/oneclickvirt/backtrace)（Apache-2.0，2026-12 仍在更新）与较早的 [zhanghanyun/backtrace](https://github.com/zhanghanyun/backtrace)（MIT）都从 VPS 向北京、上海、广州、成都的电信、联通、移动目标做 traceroute，按跳点归属判断回程线路。融合怪（goecs）的回程部分使用前者。
- 终端输出每行一个目标：`北京电信v4 <目标地址> 电信CN2GIA [精品线路]`；标签有 `电信CN2GIA`、`电信CN2GT`、`电信CN2`、`电信CTGNET`、`电信163`、`联通9929`、`联通CUG`、`联通4837`、`移动CMIN2`、`移动CMI`。
- 新版内部还有保守分类：AS4809 只出现一跳时不认定 GIA，AS4134 出现在 CN2 之前判为 GT，只看到目的网一跳时判为证据不足，多次探测结论冲突时降为“动态混合”。

### 其他常见脚本

bench.sh、LemonBench、NodeQuality、Geekbench、IPQuality、流媒体解锁检测等输出是面向人的文本或第三方分享页，字段随版本变化。首版只接入 YABS JSON 和线路文本，其他脚本在页面里给出用途说明，不解析。

## 三、三网回程线路识别

### 线路类型

ASN 持有者名称取自 RIPEstat `as-overview`（2026-12-15）。

| 线路 | ASN | 持有者 | 档次（社区通行说法） |
| --- | --- | --- | --- |
| 电信 163 | AS4134 | CHINANET-BACKBONE | 普通 |
| 电信 CN2（GIA / GT） | AS4809 | China Telecom Next Generation Carrier Network | GIA 精品；GT 国内段走 163 |
| 电信 CTGNet | AS23764 | CTGNet | 精品 |
| 联通 169 | AS4837 | CHINA UNICOM China169 Backbone | 普通 |
| 联通 9929（A 网 / CUII） | AS9929 | CHINA UNICOM Industrial Internet Backbone | 精品 |
| 联通 CUG | AS10099 | China Unicom Global | 优质 |
| 移动 CMNET | AS9808 | China Mobile Communications Group | 普通 |
| 移动 CMI | AS58453 | China Mobile International (CMI-INT-HK) | 普通 |
| 移动 CMIN2 | AS58807 | China Mobile International (CMI-INT-AS) | 精品 |

### 跳点前缀

traceroute 里的骨干路由器地址大多没有 ASN 标注，需要按前缀归属。下表按 RIPEstat `network-info` 与 `announced-prefixes`（2026-12-15）核对，页面按最长前缀匹配。IPv4 跳点命中前缀表时以前缀表为准，不看工具的 `AS` 标注：工具按 BGP 宣告标注，会把骨干段标成别的 ASN，例如 `219.158.192.0/18` 会标成 AS4808。没命中时才用 NextTrace、mtr 的标注，其中 AS4134、AS4837、AS9808 同时宣告省网，只记为省网。IPv6 只看标注。

| 前缀 | 归属 | 依据 |
| --- | --- | --- |
| `59.43.0.0/16` | AS4809 | BGP 中未宣告，是 CN2 骨干路由器的惯用地址段，backtrace 等工具都按 CN2 处理 |
| `202.97.0.0/17` | AS4134 | 由 AS4134 宣告（/19、/20 若干段） |
| `202.97.128.0/17` | AS4837 | 由 AS4837 宣告；按字符串前缀 `202.97` 判断会误标为 163 |
| `219.158.0.0/16` | AS4837 | 骨干段，其中 `219.158.192.0/18` 由联通北京 AS4808 宣告 |
| `218.105.0.0/16`、`210.51.0.0/16` | AS9929 | 由 AS9929 宣告；`210.51.212.0/22` 由 AS4837 宣告 |
| `43.252.84.0/22`、`61.14.200.0/24`、`202.77.16.0/24` | AS10099 | 由 AS10099 宣告；按字符串前缀 `61.14` 会误中 `61.140–149` 段 |
| `223.118.0.0/15`、`223.120.0.0/17`、`223.121.0.0/17` | AS58453 | 由 AS58453 宣告的覆盖段 |
| `223.118.32.0/24`、`223.119.8.0/22`、`223.119.12.0/22`、`223.119.26.0/23`、`223.119.28.0/23`、`223.119.32.0/22`、`223.119.36.0/23`、`223.119.74.0/23`、`223.119.88.0/23`、`223.119.100.0/24`、`223.119.252.0/23`、`223.120.128.0/17` | AS58807 | AS58807 宣告的更细分段，最长前缀优先于 AS58453 |
| `221.176.0.0/13`、`111.24.0.0/16` | AS9808 | 由 AS9808 宣告 |

CTGNet（AS23764）的路由器地址没有稳定的公开前缀（backtrace 使用的 `69.194` 实际由 AS4213 宣告），只认 traceroute 输出里的 `AS23764` 标注。IPv6 只认 `AS` 标注。

### 判定规则

按运营商分别判断，结论分“确认 / 混合 / 证据不足”三档。跳点按“海外一侧 → 国内一侧”的顺序排列：回程（VPS → 国内）就是探测顺序，去程（国内探针 → VPS）先倒序再判断。下面说的“几跳”按 TTL 计：NextTrace JSON 和 mtr 会保留同一跳的多次应答，它们只算一跳。

- **电信**：AS4809 至少两跳，且之后没有 AS4134，或只有一跳 AS4134（交付到目的网）→ CN2 GIA；AS4809 之后接多跳 AS4134 → CN2 GT（国际段 CN2、国内段 163），AS4809 只有一跳时降为混合；AS4134 出现在 AS4809 之前，或 AS4809 只有一跳且其后最多一跳 AS4134 → CN2 混合；没有 AS4809 但有 AS23764 → CTGNet；只有多跳 AS4134 → 163；只有一跳 AS4134 → 仅见目的网，证据不足。
- **联通**：有 AS9929 且之前没有 AS4837 → 9929；AS4837 在前 → 9929 混合；有 AS10099 → CUG；多跳 AS4837 → 4837；只有一跳 → 证据不足。
- **移动**：有 AS58807 且之前没有 AS58453 → CMIN2；AS58453 在前 → CMIN2 混合；有 AS58453 → CMI；有 AS9808 → CMNET。
- 同一运营商的多条结果互相冲突时，降为“动态混合”。backtrace 已给出标签的行直接采用标签，但 IPv6 行的 CN2 GIA / GT 降为证据不足。同一城市和运营商同时有 IPv4、IPv6 行时两行都显示，只提交 IPv4 行（线路报告不区分 IP 版本）。backtrace 里不在城市表的城市只有一个时，可以用“目标城市”补上拼音；其余提交为“未标注”。
- 与 backtrace 的差异：oneclickvirt/backtrace 新版的保守分类，把“CN2 之后接多跳 163”记为 CN2 混合，把“163 在 CN2 之前”记为 GT。本页对回程采用通行定义，CN2 → 163 判为 GT，与 backtrace 终端标签一致（同时出现 AS4809 和 AS4134 时显示 CN2GT）。

### 局限

- traceroute 只能看到回程。去程（国内 → VPS）要从国内探针测，访客自己的 `mtr` 或第三方测速站才能补上。
- 一次探测只代表当时路径。晚高峰、动态路由和运营商调度都会改变结果，同一机房的多次社区提交比单次结论更可靠。
- 部分路由器不回 ICMP、隐藏 MPLS 跳点或限速，会让骨干段不可见。这种情况判为“证据不足”，不猜。
- 前缀表按 BGP 宣告推断归属，`59.43.0.0/16` 是惯例；运营商调整地址规划后需要重新核对。

## 四、去程探测：从国内探针测 VPS

traceroute 在 VPS 上跑只能看到回程，去程要从国内网络发起。几个候选服务的情况（2026-12-15）：

| 服务 | 接口 | 国内覆盖 | 结论 |
| --- | --- | --- | --- |
| [Globalping](https://globalping.io/) | `POST https://api.globalping.io/v1/measurements` 创建，`GET /v1/measurements/{id}` 取结果；支持 ping / traceroute / mtr / dns / http；按 `country`、`asn`、`magic` 选探针 | 全网约 5,700 个探针，大陆 42 个：联通 AS4837 6 个、电信 AS4134 5 个、移动 AS9808 3 个，其余为各省网和 12 个云厂商探针（阿里云、腾讯云、火山、华为）；香港另有 127 个 | **浏览器直连**：`Access-Control-Allow-Origin: *`，预检放行 `Content-Type`，暴露 `Retry-After` 与 `X-RateLimit-*`；匿名每小时 250 次测试、每次最多 50 个探针 |
| RIPE Atlas | 读探针列表免认证，创建测量需要 API key 和积分 | 已连接的大陆探针 114 个（AS4134 11、AS4837 11、AS9808 12、AS4812 4） | 需要账号，首版不用 |
| Check-Host | 节点列表无 CORS | 61 个节点，大陆 0 个 | 不适用 |
| ITDOG、17CE、BOCE、站长之家 | 无公开接口，或需注册付费账号 | 大陆节点多，数量未确认 | 只给链接 |

Globalping 的 mtr 结果逐跳给出 `resolvedAddress`、`asn[]` 和 `stats{min,avg,max,stDev,jMin,jAvg,jMax,total,rcv,drop,loss}`，可以直接套用上面的线路判定（去程先倒序）。轮询要在收到上一次响应后再等至少 500 毫秒；返回 429 时按响应头告诉访客剩余额度和恢复时间。测量结果凭 ID 最长可查约 6 个月，页面需要提前说明：目标地址会发给 Globalping 和它的探针。

页面的做法：访客输入 VPS 的公网 IP 或域名，可选 ICMP 或 TCP（填端口）。去程追踪在电信、联通、移动（AS4134、AS4837、AS9808）各选一个探针，mtr 每跳 4 个包，消耗 3 次匿名额度；三网 Ping 每网两个探针、每个 16 个包，消耗 6 次。结果标注北京时间和是否晚高峰（20–23 点）。某个运营商当时没有可用探针时显示缺失，不换成云厂商探针，因为云厂商多线 BGP 不代表家庭宽带。内网、保留和文档地址在发出前拒绝。

## 五、价格与汇率

- **价格来源**：只取商家官方的价格页、下单页或公告，每个方案记录来源链接和观察日期。首期优惠、续费不同价、IPv4 另收费、流量双向计费等写在方案备注里。
- **月均折算**：季付 ÷ 3、半年付 ÷ 6、年付 ÷ 12、按小时 × 730；一次性付款和终身方案不折算。
- **汇率**：[Frankfurter](https://frankfurter.dev/)（各国央行参考汇率）支持 CORS，无需 key。套餐按商家标的币种写价格，共 20 种；页面请求 v2 接口，因为只含欧洲央行汇率的 v1 接口没有新台币、越南盾和卢布。2026-12-27 的 USD 基准：CNY 6.6864、EUR 0.93499、HKD 7.8442、JPY 161.97、GBP 0.78209、SGD 1.2995、KRW 1336.47、CAD 1.4355、AUD 1.5358。请求失败时用随目录一起发布的一组汇率，并标出日期。open.er-api.com 要求署名、不得再分发；exchangerate.host 已改为付费 key，两者都不用。
- **库存与价格变动**：ServerHunter 的条款禁止自动采集；StockVPS、vhost.fans、VPSKnow Stock 等库存监控没有公开接口。首版不做自动比价和库存检查，目录通过 PR 更新并保留观察日期。

## 六、评价与社区来源

| 来源 | 可用的入口 | 条款与限制 | 本页做法 |
| --- | --- | --- | --- |
| LowEndTalk | Offers 分类 RSS `categories/offers/feed.rss` | robots 允许 feed；服务条款页被 Cloudflare 拦截，未核实 | 后端转发标题、链接、时间，不存正文 |
| NodeSeek | `rss.nodeseek.com` | robots 与条款页被拦截，未核实 | 同上，维护者确认条款后再长期开启 |
| V2EX | `feed/vps.xml`（Atom）；API v1 匿名可用，每 IP 每小时 600 次 | robots 只禁后台与账号页；有官方 API 文档 | 后端转发标题、链接、时间 |
| MeowVPS | RSS `rss.xml`，带全文 | robots 全站允许，页脚声明保留所有权利 | 后端转发标题、链接、时间，不存正文 |
| DigVPS | 商家页 `review/<商家>` 按产品列出测评，另有 RSS | robots 只禁登录与注册页 | 测评清单只存标题、日期和链接 |
| IDC Flare | Discourse 论坛，测评分类不登录可读 | robots 禁搜索页；服务条款不允许用爬虫、浏览器插件等程序自动访问或监控 | 后端不接入；整理清单时少量浏览，只存标题、日期和链接 |
| LINUX DO | Discourse 论坛，部分分类限登录和等级 | 服务条款同 IDC Flare；robots 的内容信号是 `search=yes, ai-train=no, use=reference` | 同 IDC Flare，只收公开分类里的帖子 |
| LowEndBox | WordPress RSS | 条款要求复制、分发须书面同意 | 只给链接 |
| hostloc | Discuz RSS 返回防护页 | robots 限制较多 | 只给链接 |
| Reddit | Data API 需 OAuth | robots `Disallow: /` | 只给链接 |
| Trustpilot | 仅面向商家的授权 API | 条款与 robots 禁止抓取 | 只给链接 |
| ServerHunter、VPSBenchmarks、serverlist.dev | 无公开 API | 禁止自动采集，或复用须书面许可 | 只给链接 |
| Geekbench Browser | 结果页与 `.json` 都返回 Cloudflare 质询 | robots 限制搜索路径 | 保留 YABS 给出的链接，分数标为自报 |

LowEndTalk、NodeSeek、V2EX 三个 feed 都没有 CORS 头，只能由后端读取；后来加入的 MeowVPS RSS 也一样（见第七节）。后端只读固定地址、不跟随重定向、缓存 30 分钟，读取失败时沿用上一次的结果并标明。页面按商家名称和别名筛选标题，点击跳转原帖。

**第三方测评清单**：`data/vps-reviews.json` 收录 2,043 篇，2026-12-27 整理：DigVPS 688、NodeSeek 511、IDC Flare 376、MeowVPS 233、LowEndTalk 98、V2EX 74、LINUX DO 53、Trustpilot 10。

- 只收实测、评价和使用反馈，故障与售后投诉也算；商家促销、选购提问和新闻不收。
- 每篇只存标题、日期、站点和原文链接，观点属于原作者，本站没有核实。
- 按标题对应到商家，一篇可以对应几家；273 家商家至少有一篇，另有 83 篇是横向对比，或写的是目录里没有的商家。
- NodeSeek 的日期按帖子编号估算到月，页面写“约”；其他来源有 41 篇没有日期。

**访客评价**：总分与网络、稳定、性能、客服、性价比五个分项（1–5），可选填方案、机房、使用时长和不超过 600 字的正文。提交前需通过 Turnstile，同一出口每小时最多 3 条；默认进入待审核，由维护者在命令行审核后公开。页面不收集联系方式，正文按纯文本显示。

**跑路与黑名单**：没有找到仍在维护、来源可靠的商家黑名单，现存列表多停在 2020–2023 年。目录里的“事故记录”只收带来源链接的事件，访客也可以在评价里补充。

## 七、同类产品

| 产品 | 数据怎么来 | 可借鉴 |
| --- | --- | --- |
| ServerHunter | 每 24 小时抓取商家价格，每 15 分钟查库存 | 库存提醒；它禁止被抓取 |
| VPSBenchmarks | 自购 VPS，跑 Geekbench、fio、iperf3、sysbench 和 24 小时耐久测试 | 用“稳定性 / 耐久”而不是单次跑分 |
| serverlist.dev | 每天多次读取商家页面，含 YABS 记录 | 价格历史、币种与增值税切换 |
| VPS Host Review | 访客评分与 YABS 结果 | 公开承诺排名不收费；评价需要核实机制 |
| VPSKnow | 早 8 点、晚 8 点两次实测，截图打码，标“已测 / 待测” | 证据标签与晚高峰时间戳 |
| DigVPS | 145 家商家有测评页，另有 233 家只列官网和机房地区 | 同一商家按产品分开列测评 |
| NodeQuality | 一键脚本，结果上传成分享页 | 分享链接可作为测评证据 |
| LowEndBox / ServerVerify | 编辑与商家投稿 | 投稿时披露与商家的关系 |

### 中文测评站：MeowVPS 及同类

MeowVPS（猫猫博客，meowvps.com，2026-12-15 查看）：

- 商家页依次是简介、基础信息（官方 Looking glass、TOS、AUP、退款策略、实名要求、支付方式、工单响应）、本站探针、测评时间线（日期加状态）、代表产品线（配置和月价）、特点、猫猫评价（文字结论，不打分）、MJJ评价（先给“褒贬不一”这类总体倾向，再列短评）和频道公告。
- 商家分为线路机（面向大陆访问的优化线路）、落地机（出口 IP、流媒体与 AI 解锁）、性能 / 存储 / 独服，停运或有预警的放进归档。收录状态从“收集中”到“转正”。
- 单篇测评的顺序：产品与价格 → 用户画像（适合 / 不适合）→ 网络质量（三网去程与回程、延迟图、闲时与晚高峰、IPv4 / IPv6 / TCP、教育网）→ 国内多城市 iperf3 单线程 → IP 质量（多库对比、流媒体与 AI 解锁）→ 机器性能（sysbench、内存、dd 与 fio，和站内中位数比较）→ 退款政策 → 结论与购买建议。结果以截图为主，原始输出折叠，不打分。
- 有 RSS（`https://meowvps.com/rss.xml`，约 237 篇，带全文），robots.txt 全站允许，页脚声明保留所有权利。本页只读标题、链接和日期。
- 共 64 个商家页，是本页商家目录的候选来源之一。

NodeSeek 和同类博客的常见做法（2026 年）：

- NQ 指 NodeQuality 合并报告，含 HardwareQuality、IPQuality、NetQuality 三部分，结果页是 `https://nodequality.com/r/<id>`。结果页由前端脚本渲染并接入 Turnstile，本页不抓取，只接受链接。
- TQ 指 TcpQuality，测晚高峰 TCP 重传、大包、UDP 和教育网，结果多为图片。
- 通常先跑 NQ，再按需要补 YABS、融合怪或 NextTrace，并在晚高峰（北京时间 20–23 点）复测；长期延迟用 Komari 等探针截图。
- 同类站点有 VPSKnow、赛博情报站、艺小飞博客、vps-craft（给 41 家商家打分排名）和融夕的书（汇总 NodeSeek 测评与 NQ / TQ 原文），大多带推广链接。

本页据此调整：

- 目录增加“用途”（线路机、落地机、通用、大厂云、性能、存储）和基础信息字段（退款、实名、支付、工单、Looking glass）；没有核实的显示“未核实”。
- 商家详情列出第三方测评的标题、日期和链接，社区动态加入 MeowVPS 文章标题。
- 新增国内三网 Ping：经 Globalping 从电信、联通、移动探针发起，可选 ICMP 或 TCP 端口；每次结果标北京时间，并标出是否晚高峰。
- YABS 结果与本站近期结果的中位数比较，同时写明样本数。
- 评价可以附测试报告链接（NodeQuality、Geekbench、NodeSeek、LowEndTalk、MeowVPS 文章、本站结果），只作外链展示。
- 长期延迟用 Globalping 的探针代替自有节点，见第九节的节点榜。
- 暂不做：库存监控、截图识别、抓取 NQ / TQ 页面、剩余价值计算器。

## 八、商家目录

目录分三个文件，读取日期 2026-12-28：

| 文件 | 内容 | 数量 |
| --- | --- | --- |
| `src/vps-catalog.js` | 商家的别名、官网、用途、退款与支付说明、备注、机房和用户反馈事件 | 536 家：国内用户常用的 225 家，海外通用与大厂云 311 家 |
| `data/vps-plans.json` | 套餐 | 458 家的 14,166 个 |
| `data/vps-reviews.json` | 第三方测评清单（第六节） | 2,043 篇 |

用途分为通用 329 家、线路机 146 家、落地机 33 家、大厂云 28 家。后两个文件在页面用到时才读取。

- **候选来源**：DigVPS 与 MeowVPS 的商家页、论坛测评帖里出现的商家，加上常见的海外主机商、各国本地主机商和大厂云，共约 710 个官网，逐个打开套餐页读取。官网打不开、已停运、只卖独立服务器或共享主机的不收。
- **没有套餐的 78 家**：只有官网、用途和说明，并写明原因：官网有访问验证、价格要登录或由脚本加载、只写起步价没写配置、按资源自选配置，或观察时没有在售的云服务器。YT.NET 的条款不允许复制控制台内容，只给官网链接。
- **套餐字段**：名称、机房、vCPU、内存、硬盘、流量、端口、标价（金额、币种、付费周期）和官网链接。没读到或无法核实的字段写 `null`，页面显示“—”；写明不限流量的记 `-1`（境内不限、国际流量有上限的写国际流量），页面显示“不限”。官网没给方案名时按配置命名，同名方案加上配置区分。
- **价格**：按官网标价和实际账单周期写，年付方案写全年金额，不写官网折算的月价。优惠只限首期、首年或前几个月的，改用续费价；页面写明限时并列出原价的，用原价。按小时计费的，只在官网给出月封顶、标出月价或有官方价格接口时折算成月价。只有起步价、对应不到配置的报价不收。标价不含独立 IPv4、又必须另付的，方案名注明“IPv4 另付”，金额写在商家说明里，目前有雨云、Skhron、Forpsi 的 Cloud Server、Scaleway 的 Instances、Aruba Cloud 和 TransIP 的 OpenStack 云服务器、OVHcloud 的 Public Cloud、Locaweb 和 PH24 的 Cloud，以及 Gullo 的 Budget IPv6 KVM；官网写明只含 IPv6 的注明“仅 IPv6”。
- **缺货**：官网标明缺货的 2,022 个套餐照收，标“观察时缺货”，价格排序时放在最后，也不计入商家起价。官网公告暂停新申请的也按缺货标，观察时有 XServer VPS、ConoHa VPS 和 VSYS Host。官网没标不等于有货。
- **规格范围**：Vultr、Linode、Gcore、Hetzner Cloud、Scaleway、TransIP 的 OpenStack 和 OVHcloud 的 Public Cloud 只收内存 64 GB 以内的规格。商家同时卖物理服务器的，只收云服务器方案。Azure 取官方零售价接口的 Linux 按量价，按每月 730 小时折算，只含计算。
- **线路**：`routes` 只收商家明确写出的三网线路。方案名里写了 CN2 GIA、CTGNet、9929、CMIN2、CMI 的直接标注；同一官网页面、同一机房代号的宣称复制到方案上。这些都是宣称，不是实测，带线路宣称的套餐有 1,219 个。
- **地区筛选**：只按方案自己写的机房判断。写明“下单时选择机房”的方案出现在每个可选地区；没写机房的方案不进入任何地区筛选。商家视图同时选地区和线路时，要有同一个机房或同一个方案两项都符合。
- **用户反馈事件**：9 条，都附原帖链接，标明是“用户反馈”或“用户指控，未核实”；第三方转述、没有原帖的说法不收。
- **抽查**：第一批随机抽 45 个套餐与官网原文逐项对照，配置和价格一致。第二批 109 家每家随机抽一个：100 家与官网现在的页面一致，2 家查出问题并改正（Servury 当天换了产品线，ZappieHost 的标价按半年付计算），其余 7 家当天刚读过，没有再对照。最后补录的 10 家也是当天读取，录入后与读到的官网原文逐行对照；无忧云要在配置页上选配置才显示价格，只复核了佛山和香港的默认配置。合并前另从 44 家各抽一个再核：34 个一致；7 个的官网靠脚本显示价格，没有读到；Cafe24 的机房（官网写在日本，原来记成韩国）和 VPS City 的流量（国际流量有上限，原来记成不限）记错，已改正；AoyoHost 官网只标使用优惠码后的价格，商家说明里已注明。
- **全量复查**：两批合并后又重读了 447 家的套餐页（约 1,800 个网址），只核对容易记错的四项：机房、独立 IPv4、不限流量、账单周期。机房改了 34 家：有的套用了同一商家其他方案的机房，有的按商家所在国推断，有的漏写一部分；官网没写机房的改成留空。is\*hosting 和 DigitalCloud 的标价是两年付、三年付的折后价，改成月付价。SiteHost 的国际流量有上限，Scaleway 的 Dedibox VPS 超过额度后限速，两家都补上了额度；JTTI、IONOS、Fasthosts 等 10 家官网写明不限流量，原来留空，已补上。EdgeNAT、Md5Host 和 HKCloudX 混进了 14 个物理服务器，已删除。约 45 家的价格靠脚本显示，这一遍没有重新核对价格。合并前把改动过的 49 家再与官网对照一次，又改正 8 家：LevelOneServers、Gullo、DreamHost 和 VPSLab 的机房删错或漏写，DigitalCloud、is\*hosting 和 Scaleway 的 Dedibox VPS START 的可选国家不全，Hivelocity 的链接指到了另一类产品。
- **补全机房与漏收的套餐**：2026-12-28 又读了一遍各家的产品页、下单页和帮助文档。没写机房的 74 家里，44 家在下单页或帮助文档里写明了机房，已补上；其余官网没写或打不开，继续留空。漏收的套餐补了约 4,400 个，主要有四种：同一商家在其他机房、其他操作系统下的同类套餐，没读到的整条产品线，没打开过的商店分类（不二云、莱卡云和领创云最多），以及换了新网店的商家（NiiHost）。朝暮数据、DigiRDP、EDIS、ClientVPS、WebARENA、Cherry Servers、OVHcloud、AdminVPS 和 Melbicom 也漏了不少。悦阳数据、七九网络、慈云数据、CloudLeadInno、LOCVPS 等 11 家原来没有套餐，这次在下单页读到了价格；可自选配置的按最低或默认配置写。约 1,750 个套餐按当天的网店页面重新标了是否缺货。
- **改正的价格**：OrangeVPS、BlendHosting、TCSCloud 和 ServerGigabit 有套餐把年付或半年付的价格记成了月价。OVHcloud、AdminVPS、STRATO、K.PL 和 Atlantic.Net 记的是一年、两年或三年合同的折后月价，改成按月付的价格；Servarica 记的是节日促销价，改成平时的价格。QQG.NET、JTTI、HNCloud、FirstVDS、硅云和 Civo 的价格已经过时，按现价更正。UltaHost 和 Neburst 各机房价格不同，已分开写。ZoroCloud、AspireHosting、ACEBGP 和奶云有套餐的核数记错，也已更正。节点榜里相关几家的起价一并更正。
- **合并前复核**：朝暮数据的 1,424 个套餐与官网完整的价目表逐条对照，其余新增和改动的 4,876 个用来源页核对价格，又改正 4 家的 21 个：朝暮数据有 9 个把 512 MB 记成 512 GB，4 个把 1.5、2.5、4.5 GB 的小数截掉；LAYER7 的 3 个把季付的基础价算进了月价；华瑞云香港 CVM2 的 3 个价格与官网不符；Kamatera 的 2 个取了页面结构化数据里的价格和核数，改成页面上显示的。约 1,200 个没有直接看到价格，因为要切换机房、币种或付款周期才显示，或官网有访问验证。
- **沿用旧读数**：473 个套餐在 2026-12-28 没能重新读到（多数是官网靠脚本显示价格的商家），沿用 2026-12-27 的读数；另有 3 个沿用 2026-12-15 的读数。页面上都标出读取日期。
- **排序**：商家默认按收录的测评数从多到少排，也可以按起价或名称排；不接受付费排名。

## 九、页面与接口

页面 `vps.html` 由顶部的“IP 检测 / VPS 测评”切换进入，五个标签对应五类数据：

| 标签 | 数据 | 读写 |
| --- | --- | --- |
| 节点榜 | `data/vps-nodes.json`、`data/vps-snapshot.json` 与后端巡检 | 只读；“现在测一次”由浏览器请求 Globalping，结果只留在当前页面 |
| 套餐与商家 | `src/vps-catalog.js`、`data/vps-plans.json` 与 Frankfurter 汇率；商家视图还用到 `data/vps-reviews.json` | 只读，筛选和排序都在浏览器里完成；数据文件读取失败时写明原因，可以重新读取 |
| 跑分 | 访客提交的 YABS 结果 | `yabs.sh -s` 直接发送，或粘贴后提交 |
| 线路 | 访客提交的回程摘要；Globalping 的去程与 Ping | 回程摘要由页面识别后提交；Globalping 结果不保存 |
| 评价 | 访客评价、`data/vps-reviews.json` 与社区动态 | 评价需 Turnstile，审核后公开；测评清单和动态只读 |

节点榜的数据按时间合并三处采样：随站点发布的快照、后端最近 24 次巡检、访客当场测的一次。历史条每格是一次巡检，柱高是延迟（300 ms 封顶），颜色是丢包（0 / 10% 以内 / 更高或超时），柱后铺满整格的同色浅底；没有采样的格子只有灰底，没有柱子。选“落地机”时，三条历史条换成香港、东京、洛杉矶，前提是已有节点按海外三地评分。评分见 [SCORING.md](../SCORING.md#vps-节点评分)；不满 8 次采样的节点没有评分，所以只有快照时榜单按延迟排。快照只补空缺，不覆盖后端的读数。最新读数超过 12 小时的节点标出读数时间，不计入“可达”。“延迟”取三网中位数的平均；有一网超时就没有这个值，排序时排在后面，也不进入延迟筛选。巡检读取失败或被限流时，榜单上方写明原因；限流后停止自动读取，等待结束由用户点“重新读取”。

后端公开接口（`/health` 的 `routes` 含 `vps-results`、`vps-nodes`、`vps-feeds`，配置了 Turnstile 时还有 `vps-reviews`）：

- `POST /v1/vps/bench?merchant=&location=&plan=`：YABS 的 JSON，最大 64 KB。三个标签都可省略；`merchant` 是目录里的商家 id，`location` 最多 40 字、`plan` 最多 60 字，只能用英文字母、数字、汉字、空格和 `- , .`。默认回一行纯文本链接，供 YABS 在终端打印；`Accept` 含 JSON 时回 `{id, url, duplicate}`。同一份结果重复提交返回原来的记录。
- `POST /v1/vps/route`：`{merchant, location, plan, tool, results}`，`results` 1–12 条 `{carrier, city, code, confidence, asPath}`。`city` 是拼音代号（`shanghai`、`xian`、`harbin`），页面显示中文；`code` 必须属于对应运营商；`asPath` 只收 AS 号，不收跳点地址。
- `GET /v1/vps/result?id=`、`GET /v1/vps/results?merchant=&kind=&limit=&before=`：单条结果与列表；不带 `merchant` 时附各商家的计数。
- `POST /v1/vps/review`、`GET /v1/vps/reviews?merchant=`：评价提交与已公开的评价；不带 `merchant` 时返回各商家的条数、平均分和最近 20 条。测试报告链接只接受 NodeQuality、Geekbench、NodeSeek 帖子、LowEndTalk 帖子、MeowVPS 文章和本站结果页。
- `GET /v1/vps/feeds`：四个源的标题、链接和发布时间，以及每个源的读取状态。
- `GET /v1/vps/nodes`：`{nodes: {<id>: {ip, attrs: {registry, asn, org, risk, type, vpn, proxy}, pings: [{at, CT, CU, CM, HK, JP, US}]}}, lastPatrol, intervalSeconds, due}`，`due` 是本轮还没测完的节点数；国内每网一项 `[平均毫秒 | null, 丢包 %, 探针城市]`，海外每地一项 `[平均毫秒 | null, 丢包 %]`，用到备用网络时第三项是它的序号；缺席的表示没有在线探针。2026-12-28 之前的采样没有海外三地。巡检目标只来自已发布的节点列表，接口不接受参数。响应 10 分钟内不变，用 `Cache-Control` 和 `ETag` 让浏览器缓存。

限制：同一出口每 10 分钟最多提交 10 次跑分或线路，每小时最多 3 条评价，另受全站每分钟 30 次的请求限制。超过时页面显示等待时间，对应的提交按钮禁用到等待结束（服务器没给时长时按 1 分钟算），重新预览、重新识别或切换标签都不会提前解除，也不自动重试。后端旧版本或连接失败时，各区块分别说明原因，目录照常可用。

模拟模式 `vps.html?mock=1` 用 `src/vps-fixtures.js` 回答后端、Globalping 和 Frankfurter，`scenario` 可选 `normal`、`old`、`down`、`ratelimit`。

## 十、尚未做到

- 价格和库存不会自动更新，读取日期之后的涨价、补货和下架不会反映出来；税费只在官网写明时记进说明，多数商家要以结账页为准。
- 测评清单是一次性整理的，之后的新帖只出现在社区动态里；标题认错或漏认商家时要人工改。
- 回程只看访客提交，样本少时不能代表整个机房；同一机房在不同时间、不同 IP 段的线路可能不同。
- IPv6 回程只凭工具标注判断，CN2 GIA / GT 的 IPv6 结论一律降为证据不足。
- Globalping 在大陆的家宽探针少，每次可能落在不同城市，某个运营商没有在线探针时只能显示缺失；节点榜看的是最近 24 次的中位数，不适合比较几毫秒的差距；波动只在同一座城市的读数之间比。
- 落地机的入口只有香港、东京、洛杉矶三地，每地只用一家机房网络，和访客自己的线路机走的线路会有差别；“国内到入口”是固定值，没有算上线路机本身的好坏。
- 201 个节点里有 43 个没有读到价格，价格项按一半计。
- 测试 IP 与下单后分到的 IP 可能不在同一网段，线路和风险会有差别；没有公开测试 IP 的商家进不了节点榜，例如搬瓦工、DMIT、HostDare、GigsGigsCloud、VMISS 和各家大厂云；Linode 的官方测速地址从任何探针都 Ping 不通，也没有收录。
- 评价没有购买证明，只能靠审核、频率限制和 Turnstile 减少刷评。
- NodeQuality、TcpQuality 的报告页需要人机验证或不可直接访问，只能作为外链。

本页不放推广链接，不接受付费排名。

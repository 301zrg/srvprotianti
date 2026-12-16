# card-search / 查卡插件

独立只读查询，与引擎、统计 card-catalog、用户认证和对战无依赖。资源管理详见 [查卡资源](../../ops/docs/card-search-resources.md)。

- GET /api/cards/search：详见下方高级查询契约。四语名称匹配、精确 ID、固定池内过滤；空结果 200，错误查询 400，资源不可用 503。
- GET /api/cards/:id?lang=...。池内使用历史效果文本，池外使用现代文本，语言回退明确标识。外链只用于卡图及百鸽页面，不请求外部查卡 API。
- alias 不等于异画：同名同类型且存在 alias 的卡才归并为显示身份；规则同名异卡独立显示、按规则 alias 共享禁限。现代新增异画 ID 不自动变成历史卡池合法 ID，精确 ID 查询返回池外卡及历史对应卡链接。按名称查询不重复显示现代新增异画。
- 离线预建只读检索库 `<data>/indexes/<modern>__<history>/search-index.sqlite`（由 `card_search_resources.py` 在 `activate`/`rollback`/`build-index` 时生成，`active.json` 记录校验和）。主线程启动与轮询仅校验指针、8 个 CDB 文件大小与预建索引 SHA-256，不加载 CDB 进内存，也不立即拉起 Worker。
- 按需懒启动单个只读 Worker（`worker_threads`，`maxOldGenerationSizeMb: 96`、`maxYoungGenerationSizeMb: 16`）：首次 `search` 或 `detail` 请求到来时才启动并只读打开 `search-index.sqlite` 执行查询，详情复用同 Worker 内的 SQLite 连接与主线程 LRU，不再 `spawn` 子进程。默认空闲 5 分钟（`idleTimeoutMs: 300000`）自动终止 Worker 释放内存，同时保持 `status().available === true`，下次请求到来时无感拉起。缺库或损坏不影响游戏宿主，未授权不变更引擎、统计或现网资源。
- 资源安装需 Node.js 支持 node:sqlite。当前本地候选锁定 modern-20261215-87122cba 与 1103-201103-v7；生产安装与生效版本需在联合发布时核对，不可提前展示尚未生效的历史效果。资源仓库未推送的版本锁不能直接远程部署。
- 官网八页复用 card-search.js/css，桌面助手不启用查卡。QQ Bot（`查卡`）与 Discord Bot（`/card` 及自动补全）已通过 `services/` 独立接入公开 HTTP 接口。

测试：node --test plugins/card-search/card-search.test.js；python -m unittest discover -s ops/tests -p test_card_search_resources.py。


## 高级查询契约（12-16 第二轮）

| 参数 | 含义 |
|---|---|
| q | 卡名 / 精确原始 ID / 关键词，最多 64 Unicode 字符、8 个空白分隔关键词（AND）；标点归一化。卡名匹配全部四语，完整名字、前缀、包含等优先；effect 模式中的纯数字为文本而非卡号。name 模式仅已存在的精确原始 ID 短路，未命中回退名称；all 模式保留精确 ID（默认相关度排序置顶）并继续匹配名称/效果。 |
| lang | zh/ja/en/ko；效果搜索只匹配展示语言的生效文本，缺失时按既有详情语言回退，不搜索非生效的勘误对照段。英文保留单词边界，纯数字保留数字边界；多词仍为 AND 而非强制连续短语。 |
| scope | name（默认）/effect/all；all 中每个关键词可匹配名称或生效效果；纯数字规则见 q。 |
| poolOnly | 1/0；官网每次打开默认 1，API 未指定保留原 0 行为兼容旧调用。禁止卡和衍生物仍属于历史池；现代新增异画 ID 不视为历史池成员。 |
| category | monster/spell/trap |
| subtype | normal/effect/fusion/ritual/spirit/union/gemini/tuner/synchro/token/quickplay/continuous/equip/field/counter/flip/toon/xyz/pendulum/specialSummon/link/normalSpellTrap（普通魔陷）。子类型按 CDB 位标志判断，普通魔陷为纯类型 2/4。 |
| attribute, race | CDB 单一属性/种族位值（属性 1..64；种族 1..33554432，必须为单个有效位）。 |
| levelMin, levelMax | 0..255，包含两端；使用 CDB 低 8 位等级/阶级/连接值。 |
| atkMin, atkMax, defMin, defMax | 0..999999，包含两端；不匹配未知值及不适用字段。 |
| atkUnknown, defUnknown | 1 查找 CDB -2（?）；不能和对应数值范围并用。 |
| status | forbidden/limited/semi/unlimited/outside/token；依据历史卡池资格和禁限，不代表现代禁限。 |
| sort, order | relevance/id/name/atk/def/level/status；asc/desc。相关度固定从最好到最差；其他排序未知、不适用数值始终靠后，同值按匹配度、池内优先、卡号稳定排序。 |
| limit, page | 每页 1..20（无效 limit 按旧规则回落 10），page 1..15000；返回 total/page/pageSize/totalPages，超出结果页返回空数组及原总数。 |
| browse | 1 允许空关键词浏览；也可不填 q 直接提交结构化筛选。无关键词、无结构化筛选且无 browse=1 返回 400。 |

过滤器之间为 AND。返回条目增加 status 及结构化卡片数值；详情保留原 desc，新增 activeText/comparisonText/activeHeader/comparisonHeader。历史双段文本按已验证的 1103 标签及 30 个连字符分隔符拆分；现代卡片返回自身文本，不附旧环境对照。排序、分页、筛选由统一后端完成，Bot 将来可复用，不要求前端重新过滤。

官网：默认仅1103；展开高级筛选后支持上述查询；列表以文字、颜色标签及左边框区分六种状态；每页20条、上一页/下一页/跳页；四语名称、类型、属性、种族、等级/阶级/连接值、ATK/DEF、灵摆刻度及连接箭头，复制卡号；历史生效文本与可折叠的勘误后对照分开。跨页检测资源版本变化并重新从第一页读取。暂不加入简称词典、收藏、规则查询联动或机器人功能。


## 审计修订（2026-12-16）

内部 cardSearch.search(options) 与 detail(id, language) 为异步接口，调用者必须 await；HTTP 路径及参数向后兼容。search 同时接受 q/lang（HTTP 风格）或 query/language（内部风格），数字和布尔类型均经统一校验，忽略调用者提交的派生 terms。未提供关键词时必须显式 browse=true 或提供筛选。refresh() 等价于 refresh({force:true})，可绕过失败版本的 5 分钟退避；定时轮询及 refresh({force:false}) 保留退避。

生产查询路径只创建一个 Worker：完整四语索引、SQLite 索引读取、效果归一化与排序在该 Worker；每种语言按需缓存 Collator 并预计算展示名。主线程只接收版本状态和有限条目结果。Worker 旧代堆上限 384 MiB、年轻代上限 32 MiB，资源文件总大小上限 256 MiB；这不是整个进程 RSS 硬上限。主线程最多挂起 32 个搜索、128 个详情 RPC、1 个显式刷新，超时或满队列返回 503；查询 Worker 内部的详情读盘仍受配置的并发及等待队列限制。同一快照、规范卡号和实际文本语言共用在途详情请求；失败也释放在途条目。正常候选加载失败保留旧快照；Worker 异常退出会清空状态、拒绝在途请求并尝试延迟恢复，期间查卡不可用而游戏宿主继续运行。热切换时 Worker 自身查询可能暂时排队，主线程不执行建索引工作。不要将 Worker 误认为独立进程或完全隔离 CPU/RSS。

本机 Node v24.15.0，真实现代库 + v3/v7 的隔离查卡进程：冷启动 RSS 峰值 195.1 MiB；32 个并发查询约 1.73 秒、峰值 198.9 MiB；热切换至 v3 同时查询峰值 238.4 MiB，切回 v7 峰值 275.1 MiB，主线程堆峰值约 6.3 MiB；10 ms 分辨率采样的主线程事件循环最大延迟约 21.63 ms。20 个同卡并发详情约 87 ms。以上为本机测试，不含真实游戏主服占用和对局负载，不等价于生产容量结论。目标 Windows Server 上必须复测进程 RSS、主服可用内存、实际对局事件循环以及多轮热切换；未达到容量门禁不得默认启用。

UI：移动端自动输入查询不跳详情，仅显式提交或点击条目才展开；通常怪兽与通常魔陷筛选四语区分；复制提示 1.5 秒恢复。资源工具 prune 拒绝负数，install-baseline 已存在目标原地重验锁及文件清单，不重复复制、不覆盖损坏版本，损坏需运维修复后重试。

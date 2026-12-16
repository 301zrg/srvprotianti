# card-search / 查卡插件

独立只读查询，与引擎、统计 card-catalog、用户认证和对战无依赖。资源管理详见 [查卡资源](../../ops/docs/card-search-resources.md)。

- GET /api/cards/search：详见下方高级查询契约。四语名称匹配、精确 ID、固定池内过滤；空结果 200，错误查询 400，资源不可用 503。
- GET /api/cards/:id?lang=...。池内使用历史效果文本，池外使用现代文本，语言回退明确标识。外链只用于卡图及百鸽页面，不请求外部查卡 API。
- alias 不等于异画：同名同类型且存在 alias 的卡才归并为显示身份；规则同名异卡独立显示、按规则 alias 共享禁限。现代新增异画 ID 不自动变成历史卡池合法 ID，精确 ID 查询返回池外卡及历史对应卡链接。按名称查询不重复显示现代新增异画。
- 仅启动时及版本指针更新时构建名称、各语言生效效果文本及结构化数值的内存索引；搜索不重复读 SQLite。详情使用有界子进程、LRU，失败保留当前有效快照。缺库不影响游戏宿主，未授权不变更引擎、统计或现网资源。
- 资源安装需 Node.js 支持 node:sqlite。当前本地候选锁定 modern-20261215-87122cba 与 1103-201103-v7；生产安装与生效版本需在联合发布时核对，不可提前展示尚未生效的历史效果。资源仓库未推送的版本锁不能直接远程部署。
- 官网八页复用 card-search.js/css，桌面助手不启用查卡。QQ/Discord Bot 的命令与自动补全尚未接入。

测试：node --test plugins/card-search/card-search.test.js；python -m unittest discover -s ops/tests -p test_card_search_resources.py。


## 高级查询契约（12-16 第二轮）

| 参数 | 含义 |
|---|---|
| q | 卡名 / 精确原始 ID / 关键词，最多 64 Unicode 字符、8 个空白分隔关键词（AND）；标点归一化。卡名匹配全部四语，完整名字、前缀、包含等优先；effect 模式中的纯数字为文本而非卡号。 |
| lang | zh/ja/en/ko；效果搜索只匹配展示语言的生效文本，缺失时按既有详情语言回退，不搜索非生效的勘误对照段。 |
| scope | name（默认）/effect/all；all 中每个关键词可匹配名称或生效效果；纯数字优先精确 ID。 |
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

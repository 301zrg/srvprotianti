# card-search / 查卡插件

独立只读查询，与引擎、统计 card-catalog、用户认证和对战无依赖。资源管理详见 [查卡资源](../../ops/docs/card-search-resources.md)。

- GET /api/cards/search?q=...&lang=zh|ja|en|ko&poolOnly=0|1&limit=1..20。四语名称匹配、精确 ID、固定池内过滤；空结果 200，错误查询 400，资源不可用 503。
- GET /api/cards/:id?lang=...。池内使用历史效果文本，池外使用现代文本，语言回退明确标识。外链只用于卡图及百鸽页面，不请求外部查卡 API。
- alias 不等于异画：同名同类型且存在 alias 的卡才归并为显示身份；规则同名异卡独立显示、按规则 alias 共享禁限。现代新增异画 ID 不自动变成历史卡池合法 ID，精确 ID 查询返回池外卡及历史对应卡链接。按名称查询不重复显示现代新增异画。
- 仅启动时及版本指针更新时构建内存索引。详情使用有界子进程、LRU，失败保留当前有效快照。缺库不影响游戏宿主，未授权不变更引擎、统计或现网资源。
- 资源安装需 Node.js 支持 node:sqlite。当前本地候选锁定 modern-20261215-87122cba 与 1103-201103-v7；生产安装与生效版本需在联合发布时核对，不可提前展示尚未生效的历史效果。资源仓库未推送的版本锁不能直接远程部署。
- 官网八页复用 card-search.js/css，桌面助手不启用查卡。QQ/Discord Bot 的命令与自动补全尚未接入。

测试：node --test plugins/card-search/card-search.test.js；python -m unittest discover -s ops/tests -p test_card_search_resources.py。

# 旧规则实时可见性

仅在整套部署为 1103 时，在本插件本地 `config.json` 设 `enabled: true`。
默认关闭。环境名 `environment` 仅接受字符串 `1103`，子开关
`hideFacedownBanishedCards` 默认为布尔值 true。配置变更需重启。
仅作用于 duel_rule=2，含普通房和 Match，不依赖天梯。混合年代的 MR2 部署保持关闭。

每条后端流独享除外区，按原生双方坐标记录表示形式，START 重置。
重连必须收到两方除外区查询，FIELD_FINISH 校验后才重发已有缓存。
中途观战独立过滤后写入历史，开启保护时即使 test_mode.watch_public_hand 也只用普通观战源。
不存卡号，不修改 Core、响应、录像。过滤失败关闭该流，禁止使用公开手牌观战源。
运行 `node --test plugins/legacy-rule-compat/visibility.test.js`。

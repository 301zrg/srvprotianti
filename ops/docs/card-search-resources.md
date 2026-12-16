# 查卡资源：现代四语快照与 1103 历史库

`plugins/card-search` 只读本目录下的版本化资源。它与引擎 `ygopro/cards.cdb`、`card-catalog` 统计四库互相独立：
这里的任何导入、切换、回退都不改变统计指纹、历史使用率投影或对战规则。

## 目录与指针

```text
<data>/                      默认 plugins/card-search/data（应用仓忽略，按发布锁恢复）
  active.json                插件读取的指针，原子写入（含 index 预建索引信息）
  modern/<版本>/             cards.{zh,ja,en,ko}.cdb + manifest.json（来源、字节、SHA-256、再分发说明）
  history/<revision>/        1103 环境目录原样副本 + card-search.json
  indexes/<modern>__<hist>/  离线预建的只读 search-index.sqlite（资源仓 Git LFS，锁在 cardSearch.index）
  reports/                   差异报告与 pending-review.json（待人工审查清单）
  journal.jsonl              操作日志
```

`active.json` 里现代库和历史库各自有 `current` / `previous`，可独立切换、独立回退。
插件每 30 秒检查一次指针，候选快照在后台完整校验、打开预建索引后才整体替换，失败继续用旧版；
正在读的 SQLite 文件从不被覆盖，也不需要重启主服。已被指针取代的版本目录保留到你手动 `prune`。

## 初始基线

`ops/versions.json` 的 `cardSearchSource`（资源仓库固定提交，目录 `card-search`）与 `cardSearch`
（每个版本每个文件的字节与 SHA-256）固定初始版本：

| 项 | 版本 | 说明 |
|---|---|---|
| 现代四语 | `modern-20261215-87122cba` | KoishiPro `locales/{zh-CN,ja-JP,en-US,ko-KR}/cards.cdb`，各语言行数见下 |
| 历史四语 | `1103-201103-v7` | 随匹配的 706 规则批次启用 |
| 预建 SQLite | `cardSearch.index` | 绑定现代、历史版本及八库摘要，随资源提交发布 |

资源提交 `f552d26810c22bb7b5d0565623d36b136de24dee` 已验证可拉取。换机使用 [从零搭建](from-scratch.md) 的 release 命令。以下命令仅用于独立安装或排查。

安装只在 `active.json` 不存在时创建指针；代码发布、恢复或重复安装不会把已热切换的版本重置到初始基线。

```bash
python3 ops/scripts/card_search_resources.py --data plugins/card-search/data fetch \
  --versions ops/versions.json --destination /tmp/card-search-checkout     # 目标必须是新目录，需要 git 与 git-lfs
python3 ops/scripts/card_search_resources.py --data plugins/card-search/data install-baseline \
  --versions ops/versions.json --source-checkout /tmp/card-search-checkout
```

格式 2 锁要求源文件与已安装同名文件通过字节数、SHA-256 及版本检查。重复安装保留一致的文件和指针。指针冲突、LFS 占位符、缺少锁定索引、SQLite 元数据不符均失败，不现场重建。先核对来源与当前活动版本，保留旧目录供回退。

## 日常维护命令

所有命令前缀 `python3 ops/scripts/card_search_resources.py --data <data>`，成功输出一行 JSON，失败输出 `ERROR:` 并以 1 退出。
命令互斥（`.lock`），修改指针前都会先完整校验目标版本。

| 命令 | 作用 |
|---|---|
| `import-modern --source <KoishiPro 的 locales 目录> [--label YYYYMMDD] [--redistribution-note 文字]` | 校验四语 SQLite（quick_check、schema、ID 范围、alias、空名、覆盖率）后复制成新版本；拒绝 `1103_` 前缀目录、LFS 指针、缺语言。同一内容重复导入是空操作 |
| `import-history --source <1103 环境目录>` | 校验 manifest、四语 CDB/strings/lflist 的字节与哈希、四语 datas 一致、禁限段，再复制；已存在同 revision 但内容不同则拒绝 |
| `check --kind modern\|history --version <版本>` | 对已存版本重新校验 |
| `diff --from <旧现代版本> --to <新现代版本> [--history <revision>]` | 生成 `reports/modern-diff-*.json/.md`，并把池内成员的文本/datas 差异并入 `pending-review.json` |
| `ack --id <卡号或 all> [--note 说明]` | 人工审查后移出待核清单 |
| `activate --kind … --version …` / `rollback --kind …` | 原子切换指针；回退切回 `previous` |
| `status` / `prune --keep N` | 查看活动版本与待核数量；清理既非 current 也非 previous 的旧目录 |
| `describe --kind … --version …` | 输出写入 `versions.json` 的锁定条目 |

## 更新现代库（同步 KoishiPro 时顺带做）

1. `import-modern --source <新的 locales 目录>`，读 `warnings`：覆盖率、空名、孤儿 alias。
2. `diff --from <当前现代版本> --to <新版本>`，读 `reports/*.md`。1103 池内卡文变化只是提示，**不会**改历史文本；
   “known-errata…”表示已有双段、“uncovered”表示尚无历史标记，需要人工判断是否进入历史勘误维护流程。
3. 在准备机用 `build-index --modern <现代版本> --history <历史版本>` 预建，提交资源仓的两套快照和索引，验证独立 LFS 拉取后更新服务端锁。只提交公开资源，排除活动指针、日志、玩家数据和凭据。
4. 使用[发布监控](windows-release-monitor.md)联合切换，历史库换版还需核对同批 706。审阅 pending-review 后再 ack。独立 activate 和 rollback 会按需构建索引，仅用于独立维护。

## 来源核对记录（2026-12-15）

- 现代库是 KoishiPro 整合包（`update-koishipro/version.txt` 为 2026/9/2 21:28:39）的 `locales/<语言>/cards.cdb`，
  文件时间 2026-06-24。`locales/1103_*` 是 1103 裁剪库，导入工具拒绝；根目录 `cards.cdb` 只有单语，没有使用。
- 四语：zh/en 各 14,820 行，ja 14,844 行，ko 14,820 行，ID 并集 14,846；schema 与 CDB 标准一致，quick_check 通过，
  ID 全在 1..4294967295 内，alias 无自指无悬空，无空名。ja 比 zh 多 25 个 ID，ko 与 zh 各有 1 个互不包含，不要求四库等同。
  1103 池 5,267 个原始 ID 在现代中文库中全部存在。
- **与现有统计 catalog 的差别**：catalog（`catalogSource`，14,981 行）比这份 KoishiPro 现代库多 161 个 ID（例如 No.101 寂静荣誉方舟骑士-灵魂庇护），
  现代库没有 catalog 以外的 ID；共有的 14,820 行中有 192 行文本不同。也就是说，这份 KoishiPro 数据**不比**现有 catalog 新，
  这 161 张卡在查卡里会显示“本地卡库未收录”。若要覆盖，可把 catalog 四库按 `locales/<语言>/cards.cdb` 布局放到临时目录后 `import-modern`，由维护者决定。
- 再分发：KoishiPro 程序是 GPL-2.0，整合包没有单独的卡片数据许可文件，卡片文本版权属 Konami；
  与资源仓库既有 `catalog/` 属同类公开再分发。**维护者尚未确认**，manifest 的 `redistribution` 字段如实记录。

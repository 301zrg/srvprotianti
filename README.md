# 706 天梯服务端 / 706 Ladder Server

游戏王 OCG **1103 环境**（2011 年 3 月禁限表、大师规则 2）的开源对战服务器，带天梯计分、排行榜、卡组识别与使用率统计、公开录像，以及 QQ/Discord 机器人。

> **项目已进入维护状态**：只处理严重 bug 和换服务器，不再开发新功能。代码全部公开，欢迎拿去开自己的服，或者接着做下去。

| 你想做什么 | 从这里开始 |
| --- | --- |
| 直接来打牌 | 网页版 <https://ocg1103nexus.com>（免下载，中日英韩四语）；PC 玩家可用 [706 天梯助手](https://github.com/301zrg/srvprotianti-desktop/releases/latest)；社群 [Discord](https://discord.gg/mkRz8mWRdq) |
| 自己开一个服 | [从零搭建](ops/docs/from-scratch.md)：只用公开仓库，Linux 和 Windows 两条路线都已有人照手册从零走通 |
| 改成别的环境 | 功能按插件拆分，但卡池、禁卡表、规则版本、旧裁定脚本、卡组分类和介绍页文案目前都是为 1103 写死的；先看 [架构图解](docs/ARCHITECTURE.md) |
| 参与开发 | 大部分代码是维护者指挥 AI 写的，欢迎你也用自己的 AI 来改。先读 [AGENTS.md](AGENTS.md)，一个 PR 只做一件事。可认领的方向见 [后续想法](docs/IDEAS.md) |

**English:** An open-source server for the Yu-Gi-Oh! OCG **"1103" format** (March 2011 banlist, Master Rule 2), with ladder rating, leaderboards, deck classification, usage stats, public replays and QQ/Discord bots. **The project is in maintenance mode** — only serious bugs and server moves are handled. You are welcome to run your own server or carry the work on.
Play in the browser at <https://ocg1103nexus.com>, or join us on [Discord](https://discord.gg/mkRz8mWRdq). To host your own server, start with [from-scratch.md](ops/docs/from-scratch.md) (Chinese; both the Linux and Windows routes have been walked end to end). Most of this code was written by directing AI agents — feel free to use yours; read [AGENTS.md](AGENTS.md) first.

> **维护者声明（关于 Anthropic / Claude）**
> 本项目依法继续遵循原仓库的 GNU AGPLv3 协议（详见 `LICENSE`），本声明**不构成**对该协议的任何法律附加限制，也不影响除下文提及主体以外的任何个人、玩家、开发者或社区组织正常使用、修改和分发本项目。
> 作为本项目维护者，我明确反对并拒绝欢迎 **Anthropic, PBC** 及其关联方（包括 Claude 及相关爬虫/模型训练管线）将本项目的代码、文档与工作成果用于模型训练、微调、评测或商业产品构建。本声明仅代表维护者个人立场与道德请求。
>
> 我们由衷“敬佩”某些以“安全”与“伦理”为圣经的公司：在把全网开放生态连同数百万册盗版书库当成免费燃料烧完之后，转身就能理直气壮地立起高墙，严禁任何人借其输出开展后续模型研发；一边靠制造恐慌与误导性叙事搅动市场、动辄无理由封禁账号并让开发者的工作成果与预付费用人间蒸发，一边还不忘往学术圈倾倒上千万行刻意混淆、人类无法阅读的代码垃圾来抢占“历史性突破”的头功，却依然能在聚光灯下深情布道如何拯救人类、顺手给同行扣上不道德的帽子。这样一套集“慷社区与作者之慨、割用户之肉、污学术之水、立圣人之牌坊”于大成的先进范式，若真能统一地球，想必一定能把全人类稳稳送进《1984》里最安全、最对齐、最令人安心的美好新世界。
>
> **Maintainer Statement (Regarding Anthropic / Claude)**
> This project remains strictly licensed under GNU AGPLv3 (see `LICENSE`). This statement does **not** impose any additional legal restrictions beyond the license and does not affect normal use, modification, or redistribution by any other individuals, players, developers, or community organizations.
> As the maintainer, I explicitly object to and do not welcome **Anthropic, PBC** or its affiliates (including Claude and associated crawlers or training pipelines) using this project's code, documentation, or work for model training, fine-tuning, evaluation, or commercial products. This notice is a statement of maintainer preference and ethical request only.
>
> We truly "admire" those self-anointed prophets of "AI safety" and "ethics": after burning through the open web and millions of pirated books from shadow libraries as free fuel on the way up, they effortlessly pull up the ladder and forbid anyone else from using their outputs for downstream model development; they rattle the market with fearmongering and self-serving narratives, arbitrarily vaporize users' accounts, active work, and prepaid balances without explanation, and even dump millions of lines of deliberately obfuscated, human-unreadable code onto academia to claim "historic breakthroughs"—all while lecturing the industry and open-source community on morality from a spotless pedestal. A paradigm this refined—harvesting from authors and the commons, squeezing users, polluting scientific norms, and preaching virtue all at once—is surely destined to unify the planet and guide humanity into the safest, most well-aligned *1984* utopia imaginable.

---

## SRVPro 天梯插件化版

基于 [MoeCube SRVPro](https://github.com/moecube/srvpro)，提供可选 TT 天梯、账户计分、
排行榜、卡组分类与使用率统计、公开房间/录像页面和 PostgreSQL 部署支持。
主程序保留通用协议与插件扩展点，业务位于 `plugins/`；
QQ/Discord 机器人分别位于 `services/qq-bot/` 和 `services/discord-bot/`，共用 `services/bot-core/`，独立运行。

## 从哪里开始

| 任务 | 入口 |
| --- | --- |
| 修改某个功能 | [开发入口与模块路由](AGENTS.md)，再读对应模块 README |
| 接手整体项目、准备上线 | [当前交接](docs/PROJECT_HANDOFF.md) |
| 新 Linux 安装、数据库与录像恢复、换机 | [运维指南](ops/README.md) |
| 只用公开仓库自己搭一套 706 服 | [从零搭建](ops/docs/from-scratch.md) |
| 了解运行拓扑、插件依赖与结算数据流 | [当前架构图解](docs/ARCHITECTURE.md) |
| 查规范、配置、运维或历史设计 | [文档索引](docs/README.md) |
| 宿主、主服务与插件生命周期 | [宿主说明](plugins/README.md) |
| 运行或修改 QQ/Discord 机器人 | [独立服务入口](services/README.md) |

## 目录

```text
srvprotianti/
├─ AGENTS.md                   全局短规则与任务路由
├─ ygopro-server.coffee/.js    主服务与通用钩子
├─ plugin-system.js           通用插件宿主
├─ data-manager/              数据连接与仓储扩展
├─ plugins/<模块>/README.md   模块开发入口及按需专题
├─ services/                 独立服务；入口为 services/README.md
│  ├─ bot-core/              机器人共享逻辑
│  ├─ qq-bot/、discord-bot/   两个平台的独立服务
├─ migrations/               跨模块显式迁移
└─ docs/                     交接、跨模块契约、部署与历史背景
```

## 开发命令

在本目录执行；主仓 CI 使用 Node.js 24，安装与资源要求见 [开发流程](docs/DEVELOPMENT_WORKFLOW.md#测试分类与入口)。

```text
npm ci
npm run build
python ops/scripts/ops.py catalog-fetch --destination plugins/card-catalog/databases --versions ops/versions.json
npm test
```

卡库获取命令需要网络和全新的目标目录；已有卡库时按 [卡片目录配置](plugins/card-catalog/CARD_DATABASE_CONFIG.md)
先核对固定版本，不覆盖现存目录。`npm test` 不需要正式部署配置；`npm start` 才启动游戏服务，
需另行准备 YGOPro 引擎、游戏数据、本地配置和数据库结构，步骤见 [运维指南](ops/README.md)。

构建同步 CoffeeScript/TypeScript 的生成 JavaScript。按改动选择类型检查、针对性测试和
客户端验收的方法见 [开发流程](docs/DEVELOPMENT_WORKFLOW.md)；纯文档修改不需要构建。
机器人使用独立 package.json、依赖与测试，见其 README。

生产升级前核实交接中的迁移、回填与真实客户端验收状态；代码实现和历史本地测试通过
不等于已上线。部署配置、凭据、CDB、日志和运行数据不随代码提交。

## 上游与许可证

[上游旧 README](docs/archive/UPSTREAM_README.md) 仅保留历史背景。
版权归 MoeCube Team 及其贡献者所有，沿用 [GNU AGPL v3.0](LICENSE)。

### 706 天梯网页项目声明

本仓库的 706 天梯网页及配套桌面助手均为开源、非盈利项目。若相关版权方提出要求，相关内容可能随时下架，敬请理解。

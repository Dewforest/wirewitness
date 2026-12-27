# WireWitness

**改了接口，先升哪一端？** WireWitness 用 MoonBit 比较 OpenAPI 3.1 的新旧版本，检查服务端先升、客户端先升两种顺序。如果两条路都走不通，可以再交给它一份过渡服务端契约。点击任一阻断项，就能拿到发送方允许、接收方拒绝的 JSON 反例。

[试试升级顺序](https://dewforest.github.io/wirewitness/rollout.html) · [看 55 秒实录](https://dewforest.github.io/wirewitness/docs/rollout.mp4) · [对照两份 Schema](https://dewforest.github.io/wirewitness/) · [协议对照实录](https://dewforest.github.io/wirewitness/WireWitness.mp4) · [算法与边界](docs/design.md) · [同类项目对照](docs/选题对照.md) · [MIT 许可](LICENSE)

[![过渡服务端分别和两代客户端互发消息，四项均通过。](docs/rollout.png)](https://dewforest.github.io/wirewitness/rollout.html)

## 两种直接升级顺序都失败时怎么办

运单接口 `POST /labels` 把配送方式从 `standard` 换成 `express`，两代客户端都要求 `200` 响应的 `state` 为 `ok`。

| 先部署什么 | 混用时会发生什么 | 判断 |
| --- | --- | --- |
| 新服务端 | 旧客户端发送 `{"service":"standard"}`，新服务端只接受 `express` | 阻断 |
| 新客户端 | 新客户端发送 `{"service":"express"}`，旧服务端只接受 `standard` | 阻断 |
| 过渡服务端 | 同时接受两种请求，响应仍为 `{"state":"ok"}` | 两代客户端分别收发，四项通过 |

打开[升级顺序页](rollout.html)，先选「替换配送方式」，再选「加入过渡版」。试着把过渡版的 `ok` 改为 `queued`，重新比较。两代请求仍能通过，两代客户端却都会拒绝响应。

```sh
node wirewitness.cjs examples/labels-old.json examples/labels-new.json \
  --rollout --method POST --path /labels --status 200 \
  --bridge examples/labels-bridge.json --json
```

带过渡版时返回 0，移除 `--bridge` 及其文件名后返回 1。报告的 `paths` 分别提供每条路径的结论和逐项复核结果。上线前应当检查所选路径的 `code`，总退出码 0 只表示至少有一条路径可用。

检查假设每一步都完成全量切换再执行下一步。它覆盖选定接口的 JSON 请求体和指定状态码的 JSON 响应体。并行发布、历史客户端长期共存、请求头、鉴权、非 JSON 消息和业务语义需要单独评审。CLI 对两份独立 Schema 使用 `--rollout` 时，约定每一版的请求和响应采用同一形状。只比较单一方向时用下方命令。

## 一分钟复现

把起订量从 1 改成 2，旧客户端发出的单件订单会在新服务端失败。使用 Node.js 20 或更新版本，在仓库根目录运行，无需安装依赖。

```sh
node wirewitness.cjs examples/order-v1.json examples/order-v2.json
```

```text
[不兼容] 旧客户端 → 新服务端
定位   /quantity · minimum
接收方要求数值至少为 2
反例   发送方通过，接收方拒绝
{
  "sku": "a",
  "quantity": 1
}
```

这次命令会返回退出码 **1**。换成 `--direction response` 后返回 **0**。新版能返回的订单数量至少为 2，旧客户端都能接收。

| 检查方向 | 发送方 | 接收方 | 不兼容的例子 |
| --- | --- | --- | --- |
| `request`，默认 | 旧客户端 | 新服务端 | 服务端新增必填字段 |
| `response` | 新服务端 | 旧客户端 | 服务端新增客户端枚举之外的状态 |

也可以直接打开 [index.html](index.html)。保留相邻的 `assets/` 目录即可离线使用。粘贴或导入新旧 JSON，按 ⌘ / Ctrl + Enter 后切换方向。页面支持复制反例、下载报告和对调版本。输入留在当前页，页面禁用网络数据请求。

## 对比 OpenAPI 运单接口

```sh
node wirewitness.cjs examples/api-v1.json examples/api-v2.json \
  --method POST --path /labels --direction response --status 200 --json
```

新版运单新增了 `returned`。这里是同一条命令的报告，已排版方便阅读。

```json
{
  "direction": "response",
  "source": "new",
  "target": "old",
  "operation": "POST /labels",
  "httpStatus": "200",
  "status": "breaking",
  "code": 1,
  "witness": {"state": "returned"},
  "pointer": "/state",
  "rule": "enum",
  "detail": "接收方不接受这个枚举值或常量",
  "checks": {"source": true, "target": false}
}
```

同一操作在请求方向还会发现收件人地址缺少 `postalCode`。两份文档分别解析自己的 `#/components/schemas/...`。默认响应码为 `200`，只检查选定的 `application/json` 消息体。鉴权、路径参数、请求头、消息体是否存在和其他操作均在检查范围外。

## 接入 CI

| 退出码 | JSON 状态 | 处理建议 |
| ---: | --- | --- |
| 0 | `compatible` | 选定方向的值域包含关系成立 |
| 1 | `breaking` | 将 `witness` 复制到回归测试，确认迁移方案 |
| 2 | `unknown` | 遇到未支持的约束、缺失的消息体或预算上限，转人工检查 |
| 3 | `invalid` | 修复 JSON、文件读取或命令参数错误 |

检查请求和响应时，可以分别传入各自的一对 Schema。共用一份模型时，可直接调用 [examples/gate.sh](examples/gate.sh)，在第一个非零结果处停止。

```sh
sh examples/gate.sh examples/order-v1.json examples/order-v2.json
```

在 PR 的检出目录里，可以将 Git 基线从标准输入传给 CLI。这里的 `HEAD^` 适用于已有父提交的本地分支，CI 中应替换为实际基线提交。

```bash
set -o pipefail
git show HEAD^:examples/order-v1.json | \
  node wirewitness.cjs - examples/order-v1.json --direction request --json
```

`--witness` 仅在发现破坏性变更时向标准输出写出样本，仍返回 1。`--json` 输出结构化报告。两者二选一。反例本身可能就是 JSON 的 `null`，集成时请根据状态或退出码判断。

## 支持范围

- JSON Schema 采用 Draft 2020-12 的一组明确约束。对象支持 `properties`、`required`、布尔 `additionalProperties`，数组支持同构 `items`、`minItems`、`maxItems`。
- 标量支持 `integer`、`number`、`string`、`boolean`、`null`，数值上下界、字符串长度、标量 `enum` 和 `const`。数值边界和枚举里的数值限十进制整数。比较 `number` 与 `integer` 时会考虑小数反例。
- 支持一层键名的本地 `#/$defs/Name` 和 OpenAPI `#/components/schemas/Name` 引用。可沿引用链展开，受深度与节点数限制。
- `oneOf`、`anyOf`、`allOf`、正则、格式、联合类型、循环或远端引用等返回未知。输入为 UTF-8 JSON。程序拒绝重复键。
- 每次输出一个经过双向实值校验的反例。最小化按必填结构和临界值构造，再从候选中选紧凑 JSON 更短的一项。详见[判定依据、最小性定义与资源上限](docs/design.md)。

## 从源代码构建

本次测试环境为 MoonBit `moonc v1.0.0-rc3+59b6157b9`、`moon 0.1.20261218`、Node.js 22。安装 [MoonBit 工具链](https://www.moonbitlang.com/download/) 后运行以下命令。

```sh
moon check --target js
moon test --target js
moon test --target wasm-gc
moon build --target js --release
```

`npm run build` 会把编译结果复制到 `assets/engine.js`。下面的完整验证会重新构建，运行两个后端的 MoonBit 单测，再执行 Node CLI 测试与独立校验。

```sh
npm ci --ignore-scripts
npm run verify
```

[独立验证](tests/oracle.cjs) 使用 Ajv 8 的 Draft 2020-12 实现。78 份 Schema 形成 6,084 个有向比较。5,522 个反例全部满足发送方且不满足接收方。对这些反例逐一尝试删除一个字段、数组项或字符，4,837 个删减结果均失去区分能力。对于 562 个兼容结论，逐一检查 1,201 个固定探测值，未发现漏报。这组探测值是有限测试，完整判定依据见[算法说明](docs/design.md)。同一脚本还反向核对响应结论，并单独验证两个 OpenAPI 反例。

[升级顺序验证](tests/rollout-oracle.cjs) 让请求和响应各有两种取值，穷举这个范围内的 81 组新旧版本对与 729 组带过渡版本的组合。Ajv 独立复核了 6,156 条消息的判定和 2,736 个反例。810 组测试中有 26 组只有过渡方案可行。

| 文件 | 职责 |
| --- | --- |
| [rollout.mbt](rollout.mbt) | 按混合版本组合请求和响应结果，判定可行顺序 |
| [entry.mbt](entry.mbt) | 选择消息体、交换发送方和接收方、生成报告 |
| [schema.mbt](schema.mbt) | 读取约束、解析本地引用、限制展开规模 |
| [witness.mbt](witness.mbt) | 递归比较值域并构造反例 |
| [validate.mbt](validate.mbt) | 复验完整 JSON 实例 |
| [compatibility_wbtest.mbt](compatibility_wbtest.mbt) | MoonBit 单元测试 |
| [wirewitness.cjs](wirewitness.cjs) | 文件、参数、终端输出和进程状态 |

## 来源与许可

WireWitness 为原创实现。参考 [JSON Schema Core](https://json-schema.org/draft/2020-12/json-schema-core)、[Validation](https://json-schema.org/draft/2020-12/json-schema-validation)、[OpenAPI 3.1](https://spec.openapis.org/oas/v3.1.1.html) 与 [JSON Pointer](https://www.rfc-editor.org/rfc/rfc6901)。Codex 辅助了实现、测试和文档。示例使用自建的订单与运单数据。

项目采用 [MIT](LICENSE) 许可。生成文件 `assets/engine.js` 包含 MoonBit 核心库编译产物，保留其 [Apache-2.0 许可](licenses/moonbit-core-LICENSE) 和 [版权说明](licenses/moonbit-core-NOTICE)。[Ajv](https://ajv.js.org/json-schema.html) 仅用于开发阶段的独立验证。

# WireWitness · MoonBit 线上开源黑客松十二月赛

**参赛方向**　开发者工具 · 原创开源项目

**仓库**　[github.com/Dewforest/wirewitness](https://github.com/Dewforest/wirewitness)

**演示**　[升级顺序实测](https://dewforest.github.io/wirewitness/rollout.html) · [55 秒升级实录](https://dewforest.github.io/wirewitness/docs/rollout.mp4) · [单向对照](https://dewforest.github.io/wirewitness/) · [67 秒实录](https://dewforest.github.io/wirewitness/WireWitness.mp4)

**许可**　[MIT](LICENSE)

## 简介

WireWitness 用 MoonBit 比较同一 OpenAPI 3.1 操作的两种升级顺序，同时检查新旧客户端和服务端混用时的请求与响应。直接升级受阻时，可用第三份过渡服务端契约复验四项收发条件。每个确定的不兼容结论都附带可复现的 JSON 反例。

## 解决的问题

一套运单系统把配送方式从 `standard` 换成 `express`。先升级服务端，旧客户端发来的普通配送被拒。先升级客户端，旧服务端又不认识加急配送。开发者需要找到中间版本，在旧客户端逐渐退出的过程中维持双向兼容。

在[升级顺序页](https://dewforest.github.io/wirewitness/rollout.html)选择「加入过渡版」，过渡服务端同时接收两种请求，仍然只响应 `ok`。将过渡版的响应换成 `queued` 并重新检查，两代客户端都会拒绝该响应。点击阻断项就能复制触发失败的具体值。

## 技术实现

协议解析、约束建模、局部引用、方向判断、反例构造、校验和报告均由 MoonBit 实现。前端和 Node.js 入口共用 `moon build --target js --release` 产物。

核心比较发送方与接收方允许的值域，从缺失的必填字段、枚举差集、相邻边界和嵌套元素构造候选。第二遍完整校验确认候选确实能通过发送方并被接收方拒绝。遇到未支持的组合、循环引用或超出预算的输入，程序明确返回未知。

每条升级路线要逐项检查，其中任一确定反例即可排除整条路线。不同路线分别判定。过渡服务端由使用者提供，工具检查它与两代客户端的双向组合。结论仅覆盖选定的 JSON 消息体，并假设每个阶段已全量切换。入口同时支持本地文件和 CI，输入留在本机。

[同类项目对照](https://github.com/Dewforest/wirewitness/blob/main/docs/选题对照.md)列出了已有反例、双向兼容及升级检查工具。本项目的重点是把一次 OpenAPI 往返中角色相反的两种消息与第三份过渡契约放在一起检验。

## 验收路径

1. 打开[升级顺序页](https://dewforest.github.io/wirewitness/rollout.html)，依次选择新增配送方式、新增响应状态、替换配送方式和加入过渡版，观察四种发布判断。
2. 打开[协议对照](https://dewforest.github.io/wirewitness/)，默认样例展示单件订单在 `/quantity` 处失败。切换到响应方向，结论为兼容。
3. 点选“OpenAPI 运单”，请求方向会定位缺失的邮编，响应方向会产生 `{"state":"returned"}`。
4. 点选“复杂约束”，观察暂未支持的 `pattern` 返回未知。命令行用退出码 2 表示这个状态。
5. 运行以下命令复核测试和独立校验。

```sh
npm ci --ignore-scripts
npm run verify
```

33 项 MoonBit 测试分别在 JavaScript 和 Wasm GC 上通过。15 项 CLI 测试覆盖文件、标准输入、结构化报告、升级顺序、错误与退出码。

[升级顺序测试](tests/rollout-oracle.cjs) 在配送方式和响应状态各有两种取值的范围内穷举 810 组组合。独立验证器 Ajv 复核了 6,156 条消息和 2,736 个反例，其中 26 组组合只有过渡方案可行。

单向对照还覆盖了 78 份 Schema 的 6,084 组有向比较。Ajv 逐一确认 5,522 个反例均有效。562 组兼容结论在 1,201 个固定探测值中未发现反证。详细方法和限制见[设计说明](docs/design.md)。

## AI 辅助与来源

Codex 参与了设计讨论、代码生成、测试、浏览器验收、演示录制与说明整理。运行时无需大模型或推理服务。示例来自自建的订单和运单协议，算法按 JSON Schema 与 OpenAPI 规范独立实现。第三方组件、许可证和规范引用列在 [README](README.md#来源与许可)。

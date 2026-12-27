# WireWitness · MoonBit 线上开源黑客松十二月赛

**参赛方向**　开发者工具 · 原创开源项目

**仓库**　[github.com/Dewforest/wirewitness](https://github.com/Dewforest/wirewitness)

**演示**　[浏览器直接试用](https://dewforest.github.io/wirewitness/) · [67 秒实录](https://dewforest.github.io/wirewitness/WireWitness.mp4)

**许可**　[MIT](LICENSE)

## 简介

WireWitness 用 MoonBit 比较两版 JSON Schema 或 OpenAPI 3.1 消息体。发现不兼容时，它会给出一条发送方能生成、接收方却拒绝的最小 JSON 反例，可直接用作回归测试。

## 解决的问题

接口评审时，一个很小的改动就可能影响线上旧客户端。把起订量从 1 改成 2，单件订单会被拒绝。但把同一约束用在响应里，原来的客户端仍能读懂所有新版订单。评审者需要同时知道受影响的方向、能复现故障的输入和具体约束。

WireWitness 把这三个问题放进一份报告。开发者可以在浏览器里对调版本、粘贴协议、复制反例，也可以用命令行在 CI 中拦截破坏性修改。输入和判断都在本地完成。

## 技术实现

协议解析、约束建模、局部引用、方向判断、反例构造、校验和报告均由 MoonBit 实现。前端和 Node.js 入口共用 `moon build --target js --release` 产物。

核心比较发送方与接收方允许的值域，从缺失的必填字段、枚举差集、相邻边界和嵌套元素构造候选。第二遍完整校验确认候选确实能通过发送方并被接收方拒绝。遇到未支持的组合、循环引用或超出预算的输入，程序明确返回未知。

## 验收路径

1. 打开[演示](https://dewforest.github.io/wirewitness/)，默认样例展示单件订单在 `/quantity` 处失败。切换到响应方向，结论为兼容。
2. 点选“OpenAPI 运单”，请求方向会定位缺失的邮编，响应方向会产生 `{"state":"returned"}`。
3. 点选“复杂约束”，观察暂未支持的 `pattern` 返回未知。命令行用退出码 2 表示这个状态。
4. 运行以下命令复核测试和独立校验。

```sh
npm ci --ignore-scripts
npm run verify
```

MoonBit 的 24 项测试分别在 JavaScript 和 Wasm GC 上通过。8 项 CLI 测试覆盖文件、标准输入、结构化报告、错误与退出码。独立的 Ajv 验证器对 78 份 Schema 做 6,084 组有向比较，逐一确认 5,522 个反例均有效。562 组兼容结论在 1,201 个固定探测值中未发现反证。详细方法和限制见[设计说明](docs/design.md)。

## AI 辅助与来源

Codex 参与了设计讨论、代码生成、测试、浏览器验收、演示录制与说明整理。运行时无需大模型或推理服务。示例来自自建的订单和运单协议，算法按 JSON Schema 与 OpenAPI 规范独立实现。第三方组件、许可证和规范引用列在 [README](README.md#来源与许可)。

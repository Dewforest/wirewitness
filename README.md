# WireWitness

用 MoonBit 判断 JSON 请求体和响应体的兼容性，给每个破坏性变更生成一个可复验的反例。

请求检查旧客户端 → 新服务端，响应检查新服务端 → 旧客户端。输入可以是两份 JSON Schema，或一对 OpenAPI 3.1 文档的同一操作。超出支持范围返回未知。

```sh
moon test --target js
moon test --target wasm-gc
moon build --target js --release
```

实现分为 [Schema 解析](schema.mbt)、[反例构造](witness.mbt)、[实例验证](validate.mbt) 和 [接口](entry.mbt)。源代码使用 [MIT](LICENSE) 许可。

## 本机运行

Node.js 20 以上可直接运行已编译的 MoonBit 引擎。命令行与判定无需安装 npm 包。

```sh
node wirewitness.cjs examples/order-v1.json examples/order-v2.json
node wirewitness.cjs examples/api-v1.json examples/api-v2.json --method POST --path /labels --direction response --status 200 --json
```

退出码 0 表示兼容，1 表示有经过校验的反例，2 表示超出支持范围，3 表示输入错误。需要兼容两个方向时，可以用 [CI 脚本](examples/gate.sh) 依次执行，遇到非零退出码即停止。

## 独立验证

```sh
npm ci --ignore-scripts
npm run verify
```

[Ajv 测试](tests/oracle.cjs) 在 78 份 Schema 上做 6,084 次有向比较。5,522 个反例全部通过发送端校验并被接收端拒绝。562 组兼容结论在 1,201 个独立探测值中没有发现漏报。每个结论还在对调输入的响应模式下复核。

[assets/engine.js](assets/engine.js) 包含 MoonBit 核心库编译产物，保留其 [许可证](licenses/moonbit-core-LICENSE) 与 [版权说明](licenses/moonbit-core-NOTICE)。

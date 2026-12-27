# WireWitness

用 MoonBit 判断 JSON 请求体和响应体的兼容性，给每个破坏性变更生成一个可复验的反例。

请求检查旧客户端 → 新服务端，响应检查新服务端 → 旧客户端。输入可以是两份 JSON Schema，或一对 OpenAPI 3.1 文档的同一操作。超出支持范围返回未知。

```sh
moon test --target js
moon test --target wasm-gc
moon build --target js --release
```

实现分为 [Schema 解析](schema.mbt)、[反例构造](witness.mbt)、[实例验证](validate.mbt) 和 [接口](entry.mbt)。源代码使用 [MIT](LICENSE) 许可。

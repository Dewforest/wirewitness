#!/usr/bin/env node
'use strict'

const { readFileSync } = require('node:fs')
const { parseArgs } = require('node:util')
const { compare } = require('./assets/engine.js')

const help = [
  'WireWitness · JSON 请求与响应兼容性检查',
  '用法   node wirewitness.cjs OLD.json NEW.json [选项]',
  '       用 - 从标准输入读取其中一份文档。',
  '',
  '  --direction request|response    请求为默认方向',
  '  --path /orders --method POST    选择 OpenAPI 3.1 的 application/json 请求或响应体',
  '  --status 200                    选择 OpenAPI 响应码，默认 200',
  '  --json                          打印完整 JSON 报告',
  '  --witness                       只在发现不兼容时输出反例 JSON',
  '  --help                          打印这份说明',
  '',
  '退出码  0 兼容    1 不兼容    2 未知    3 输入错误'
].join('\n')

function read(file) {
  const bytes = readFileSync(file === '-' ? 0 : file)
  return new TextDecoder('utf-8', {fatal: true}).decode(bytes)
}

function clean(text) {
  return text.replace(/[\x00-\x1f\x7f-\x9f]/g, ch => JSON.stringify(ch).slice(1, -1))
}

function print(report) {
  const status = {compatible:'兼容', breaking:'不兼容', unknown:'未知', invalid:'输入错误'}
  const arrow = report.direction === 'request' ? '旧客户端 → 新服务端' : '新服务端 → 旧客户端'
  console.log('[' + status[report.status] + '] ' + arrow)
  if (report.operation) console.log(clean(report.operation) + (report.httpStatus ? ' · ' + clean(report.httpStatus) : ''))
  if (report.status === 'breaking') console.log('定位   ' + clean(report.pointer || '(根值)') + ' · ' + report.rule)
  console.log(clean(report.detail))
  if (report.status === 'breaking') {
    console.log('反例   发送方通过，接收方拒绝')
    console.log(JSON.stringify(report.witness, null, 2))
  }
}

function run() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      direction: {type: 'string', default: 'request'},
      method: {type: 'string'}, path: {type: 'string'}, status: {type: 'string'},
      json: {type: 'boolean'}, witness: {type: 'boolean'}, help: {type: 'boolean', short: 'h'}
    }
  })
  if (values.help) { console.log(help); return 0 }
  if (positionals.length !== 2 || positionals.every(p => p === '-')) throw Error('请指定新旧两份文件，最多一份可从标准输入读取')
  if (values.witness && values.json) throw Error('请选择 --json 或 --witness')
  if (values.method !== undefined || values.path !== undefined) {
    if (!values.method || !values.path) throw Error('请同时提供 --method 与 --path')
  }
  if (values.status !== undefined && (!values.path || values.direction !== 'response' || !values.status)) {
    throw Error('--status 仅用于 OpenAPI 响应检查')
  }
  const [old, fresh] = positionals.map(read)
  const report = JSON.parse(compare(old, fresh, values.direction, values.path || '', values.method || '', values.status || '200'))
  if (values.json) console.log(JSON.stringify(report))
  else if (values.witness) {
    if (report.status === 'breaking') console.log(JSON.stringify(report.witness))
    else console.error(clean(report.detail))
  } else print(report)
  return report.code
}

try {
  process.exitCode = run()
} catch (error) {
  if (process.argv.includes('--json')) console.log(JSON.stringify({status: 'invalid', code: 3, detail: error.message}))
  else console.error('输入错误 · ' + clean(error.message) + '\n用 --help 查看说明')
  process.exitCode = 3
}

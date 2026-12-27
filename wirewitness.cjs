#!/usr/bin/env node
'use strict'

const { readFileSync } = require('node:fs')
const { parseArgs } = require('node:util')
const { compare, planRollout } = require('./assets/engine.js')

const help = [
  'WireWitness · JSON 请求与响应兼容性检查',
  '用法   node wirewitness.cjs OLD.json NEW.json [选项]',
  '       用 - 从标准输入读取其中一份文档。',
  '',
  '  --direction request|response    请求为默认方向',
  '  --rollout                       分别检查先升服务端和先升客户端的双向消息',
  '  --bridge FILE                   可选过渡服务端，仅用于 --rollout',
  '  --path /orders --method POST    选择 OpenAPI 3.1 的 application/json 请求或响应体',
  '  --status 200                    选择 OpenAPI 响应码，滚动升级限 100–599',
  '  --json                          打印完整 JSON 报告',
  '  --witness                       只在发现不兼容时输出反例 JSON',
  '  --help                          打印这份说明',
  '',
  '滚动升级与 --direction、--witness 互斥。默认响应码 200。',
  '纯 Schema 同时约束请求与响应。若两者不同，请使用 OpenAPI 的单个操作。',
  '过渡顺序依次部署过渡服务端、升级全部客户端、切换至新服务端。',
  '',
  '退出码  0 兼容    1 不兼容    2 未知    3 输入错误'
].join('\n')

function read(file) {
  const bytes = readFileSync(file === '-' ? 0 : file)
  return new TextDecoder('utf-8', {fatal: true}).decode(bytes)
}

function clean(text) {
  return text.replace(/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/g,
    ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'))
}

const status = {compatible:'兼容', breaking:'不兼容', unknown:'未知', invalid:'输入错误'}
const versions = {old:'旧', new:'新', bridge:'过渡'}
const orders = {
  serverFirst: '先升级服务端',
  clientFirst: '先升级客户端',
  bridge: '过渡服务端 → 全部客户端升级 → 新服务端'
}

function print(report) {
  const client = versions[report.client || 'old'] + '客户端'
  const server = versions[report.server || 'new'] + '服务端'
  const arrow = report.direction === 'request' ? client + ' → ' + server : server + ' → ' + client
  console.log('[' + status[report.status] + '] ' + arrow)
  if (report.operation) console.log(clean(report.operation) + (report.httpStatus ? ' · ' + clean(report.httpStatus) : ''))
  if (report.status === 'breaking') console.log('定位   ' + clean(report.pointer || '(根值)') + ' · ' + report.rule)
  console.log(clean(report.detail))
  if (report.status === 'breaking') {
    console.log('反例   发送方通过，接收方拒绝')
    console.log(JSON.stringify(report.witness, null, 2))
  }
}

function printRollout(report) {
  console.log('[' + status[report.status] + '] ' + clean(report.detail))
  if (report.status === 'compatible') {
    const safe = report.paths.filter(path => path.status === 'compatible')
    console.log('可用顺序   ' + safe.map(path => orders[path.kind]).join(' 或 '))
  }
  for (const path of report.paths) {
    console.log('\n' + orders[path.kind] + ' · ' + status[path.status])
    for (const check of path.checks) print(check)
  }
}

function run() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      direction: {type: 'string'},
      rollout: {type: 'boolean'}, bridge: {type: 'string'},
      method: {type: 'string'}, path: {type: 'string'}, status: {type: 'string'},
      json: {type: 'boolean'}, witness: {type: 'boolean'}, help: {type: 'boolean', short: 'h'}
    }
  })
  if (values.help) { console.log(help); return 0 }
  if (positionals.length !== 2 || [...positionals, values.bridge].filter(p => p === '-').length > 1) throw Error('请指定新旧两份文件，最多一份可从标准输入读取')
  if (values.witness && values.json) throw Error('请选择 --json 或 --witness')
  if (values.rollout && (values.direction !== undefined || values.witness)) throw Error('--rollout 不能与 --direction 或 --witness 同用')
  if (values.bridge !== undefined && (!values.rollout || !values.bridge)) throw Error('请提供 --rollout 和 --bridge FILE')
  if (values.method !== undefined || values.path !== undefined) {
    if (!values.method || !values.path) throw Error('请同时提供 --method 与 --path')
  }
  if (values.status !== undefined && (!values.path || (!values.rollout && values.direction !== 'response') || !values.status)) {
    throw Error('--status 仅用于 OpenAPI 响应检查或滚动升级')
  }
  const [old, fresh] = positionals.map(read)
  const operation = [values.path || '', values.method || '', values.status || '200']
  const bridge = values.bridge === undefined ? '' : read(values.bridge)
  if (values.bridge !== undefined && !bridge) throw Error('过渡服务端契约不能为空')
  const report = JSON.parse(values.rollout
    ? planRollout(old, fresh, bridge, ...operation)
    : compare(old, fresh, values.direction ?? 'request', ...operation))
  if (values.json) console.log(JSON.stringify(report))
  else if (values.rollout) printRollout(report)
  else if (values.witness) {
    if (report.status === 'breaking') console.log(JSON.stringify(report.witness))
    else console.error(clean(report.detail))
  } else print(report)
  return report.code
}

try {
  process.exitCode = run()
} catch (error) {
  const rollout = process.argv.some(arg => arg === '--rollout' || arg === '--bridge' || arg.startsWith('--bridge='))
  if (process.argv.includes('--json')) console.log(JSON.stringify({status: 'invalid', code: 3, detail: error.message, ...(rollout && {paths: []})}))
  else console.error('输入错误 · ' + clean(error.message) + '\n用 --help 查看说明')
  process.exitCode = 3
}

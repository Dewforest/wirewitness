'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const path = require('node:path')

function run(args, input) {
  const child = spawnSync(process.execPath, ['wirewitness.cjs', ...args], {
    cwd: path.join(__dirname, '..'), encoding: 'utf8', input
  })
  assert.ifError(child.error)
  return child
}

const order = ['examples/order-v1.json', 'examples/order-v2.json']
const label = ['examples/api-v1.json', 'examples/api-v2.json', '--method', 'POST', '--path', '/labels']

test('request rejection has a one-unit order and omits optional note', () => {
  const out = run([...order, '--json'])
  assert.equal(out.status, 1)
  const report = JSON.parse(out.stdout)
  assert.deepEqual(report.witness, {sku:'a', quantity:1})
  assert.equal(report.pointer, '/quantity')
  assert.deepEqual(report.checks, {source:true,target:false})
})

test('reversing the direction changes the result', () => {
  const out = run([...order, '--direction', 'response', '--json'])
  assert.equal(out.status, 0)
  assert.equal(JSON.parse(out.stdout).status, 'compatible')
})

test('OpenAPI request selects a component', () => {
  const out = run([...label, '--witness'])
  assert.equal(out.status, 1)
  assert.deepEqual(JSON.parse(out.stdout), {recipient: 'a'})
})

test('OpenAPI response exposes a previously unknown state', () => {
  const out = run([...label, '--direction', 'response', '--status', '200', '--json'])
  assert.equal(out.status, 1)
  const report = JSON.parse(out.stdout)
  assert.deepEqual(report.witness, {state: 'returned'})
  assert.equal(report.source, 'new')
})

test('missing HTTP response is unknown', () => {
  const out = run([...label, '--direction', 'response', '--status', '422', '--json'])
  assert.equal(out.status, 2)
  assert.equal(JSON.parse(out.stdout).status, 'unknown')
})

test('stdin accepts a document, unsupported keywords stop the gate', () => {
  const out = run(['-', order[1], '--json'], '{"type":"string","pattern":"[a-z]"}')
  assert.equal(out.status, 2)
  assert.match(JSON.parse(out.stdout).detail, /pattern/)
})

test('malformed JSON, duplicate keys and invalid options have exit code 3', () => {
  for (const input of ['{','{"type":"number","type":"string"}']) {
    assert.equal(run(['-',order[1]], input).status, 3)
  }
  assert.equal(run([...order,'--direction','both']).status, 3)
  assert.equal(run([...order,'--method','POST']).status, 3)
  assert.equal(run([...order,'--status','200']).status, 3)
  assert.equal(run([...order,'--json','--witness']).status, 3)
  assert.equal(run(['-', '-']).status, 3)
})

test('help and readable terminal output', () => {
  assert.equal(run(['--help']).status, 0)
  const out = run(order)
  assert.match(out.stdout,/旧客户端 → 新服务端/)
  assert.match(out.stdout,/\/quantity/)
})

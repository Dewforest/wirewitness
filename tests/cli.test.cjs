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

const rollout = ['examples/labels-old.json', 'examples/labels-new.json', '--rollout', '--path', '/labels', '--method', 'POST']
const bridge = ['--bridge', 'examples/labels-bridge.json']

test('neither direct rollout is safe and each direction has its own sender', () => {
  const out = run([...rollout,'--json'])
  assert.equal(out.status, 1)
  const {paths} = JSON.parse(out.stdout)
  assert.deepEqual(paths.map(p=>p.kind), ['serverFirst','clientFirst'])
  assert.deepEqual(paths.map(p=>p.checks[0].witness), [{service:'standard'},{service:'express'}])
  assert.deepEqual(paths.map(p=>p.checks[0].pointer), ['/service','/service'])
  assert.deepEqual(paths.map(p=>p.checks[1].httpStatus), ['200','200'])
  assert.deepEqual(paths.flatMap(p=>p.checks.map(c=>[c.source,c.target])), [
    ['old','new'], ['new','old'], ['new','old'], ['old','new']
  ])
})

test('bridge validates all four messages against its own component table', () => {
  const out = run([...rollout,...bridge,'--status','200','--json'])
  assert.equal(out.status, 0)
  const report = JSON.parse(out.stdout)
  assert.deepEqual(report.paths.map(p=>p.code), [1,1,0])
  assert.deepEqual(report.paths[2].checks.map(c=>[c.direction,c.source,c.target,c.code]), [
    ['request','old','bridge',0],['response','bridge','old',0],
    ['request','new','bridge',0],['response','bridge','new',0]
  ])
  const text = run([...rollout,...bridge]).stdout
  assert.match(text,/可用顺序 +过渡服务端 → 全部客户端升级 → 新服务端/)
  assert.match(text,/新客户端 → 旧服务端/)
  assert.match(text,/旧服务端 → 新客户端/)
  assert.match(text,/过渡服务端 → 新客户端/)
  assert.match(text,/过渡服务端 → 旧客户端/)
})

test('the existing OpenAPI example permits client first only', () => {
  const out = run([...label,'--rollout','--json'])
  const report = JSON.parse(out.stdout)
  assert.equal(out.status, 0)
  assert.deepEqual(report.paths.map(p=>p.status), ['breaking','compatible'])
  assert.deepEqual(report.paths[0].checks.map(c=>c.witness), [{recipient:'a'},{state:'returned'}])
})

test('missing selected bodies are unknown, known witnesses remain conclusive', () => {
  const out = run([...rollout,...bridge,'--status','404','--json'])
  assert.equal(out.status, 2)
  const report = JSON.parse(out.stdout)
  assert.deepEqual(report.paths.map(p=>p.status), ['breaking','breaking','unknown'])
  assert.deepEqual(report.paths[2].checks.map(c=>c.code), [0,2,0,2])
  assert.match(report.paths[2].checks[1].detail,/old\/paths\/~1labels\/post\/responses\/404/)
})

test('plain schemas are shared by request and response', () => {
  const out = run([...order,'--rollout','--json'])
  assert.equal(out.status, 1)
  const report = JSON.parse(out.stdout)
  assert.match(report.detail,/纯 Schema/)
  assert.deepEqual(report.paths.map(p=>p.checks.map(c=>c.code)), [[1,0],[0,1]])
  assert.deepEqual(report.paths[1].checks[1].witness,{sku:'a',quantity:1})
})

test('bridge from standard input, including invalid input, is never silently omitted', () => {
  const args = [...rollout,'--bridge','-','--json']
  assert.equal(run(args,JSON.stringify(require('../examples/labels-bridge.json'))).status,0)
  const incomplete = JSON.parse(JSON.stringify(require('../examples/labels-bridge.json')))
  delete incomplete.paths['/labels'].post.responses['200']
  const missing = JSON.parse(run(args,JSON.stringify(incomplete)).stdout)
  assert.equal(missing.status,'unknown')
  assert.match(missing.paths[2].checks[1].detail,/^bridge\/paths\/~1labels/)
  assert.match(missing.paths[2].checks[3].detail,/^bridge\/paths\/~1labels/)
  for (const body of ['', ' ', '{', '{"openapi":"3.1.0","openapi":"3.1.0"}', Buffer.from([255])]) {
    const out = run(args,body)
    assert.equal(out.status,3)
    assert.equal(JSON.parse(out.stdout).status,'invalid')
  }
})

test('invalid rollout arguments yield code three and no candidate paths', () => {
  for (const args of [
    [...rollout,'--witness'], [...rollout,'--direction','request'], [...rollout,'--direction','response'],
    [...order,...bridge], [...rollout,'--bridge='], ['-',order[0],'--rollout','--bridge','-'],
    [...order,'--rollout','--status','200'], [...rollout,'--status','099'],
    [...rollout,'--status','600'], [...rollout,'--status','2XX'], [...rollout,'--status','20a'],
    [...order,'--rollout','--path','/labels'], [...order,'--rollout','--method','POST'],
    [...order,'--rollout','--method','GET','--path','labels']
  ]) {
    const out = run([...args,'--json'])
    assert.equal(out.status,3,args.join(' '))
    assert.deepEqual(JSON.parse(out.stdout).paths,[])
  }
  assert.equal(run([...rollout,'--witness']).status,3)
})

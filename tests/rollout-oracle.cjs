// Every valid body in these closed-object contracts belongs to a finite
// domain. Enumerate that entire domain with Ajv, independently of MoonBit.
'use strict'
const assert = require('node:assert/strict')
const Ajv2020 = require('ajv/dist/2020')
const {planRollout} = require('../assets/engine.js')
const ajv = new Ajv2020({strict:true,ownProperties:true})

function alternatives(key, left, right) {
  return [[left],[right],[left,right]].map(values=>{
    const schema = {
      type:'object', required:[key], additionalProperties:false,
      properties:{[key]:{type:'string',enum:values}}
    }
    const valid = ajv.compile(schema)
    return {schema, valid, domain:[{[key]:left},{[key]:right}]}
  })
}

const media = body => ({content:{'application/json':{schema:body.schema}}})
const versions = []
for (const request of alternatives('service','standard','express')) {
  for (const response of alternatives('state','ok','hold')) {
    const post = {requestBody:{required:true,...media(request)},responses:{201:{description:'Result',...media(response)}}}
    const doc = JSON.stringify({openapi:'3.1.0', info:{title:'Oracle',version:'1'}, paths:{'/labels':{post}}})
    versions.push({request,response,doc})
  }
}

const totals = {plans:0,checks:0,witnesses:0,bridgeOnly:0}
function verify(old,fresh,bridge) {
  const contracts = {old, new:fresh, bridge}
  const expected = [
    ['serverFirst', [['old','new']]],
    ['clientFirst', [['new','old']]]
  ]
  if (bridge) expected.push(['bridge',[['old','bridge'],['new','bridge']]])
  const report = JSON.parse(planRollout(old.doc, fresh.doc, bridge?.doc ?? '', '/labels', 'post', '201'))
  const safe = []
  assert.equal(report.paths.length,expected.length)
  for (const [index,[kind,pairs]] of expected.entries()) {
    const path = report.paths[index]
    assert.equal(path.kind,kind)
    assert.equal(path.checks.length,2*pairs.length)
    let validPath = true
    let i = 0
    for (const [client,server] of pairs) {
      for (const [direction,source,target] of [['request',client,server],['response',server,client]]) {
        const check = path.checks[i++]
        for (const [key,value] of Object.entries({direction,client,server,source,target})) {
          assert.equal(check[key],value)
        }
        const sender = contracts[source][direction]
        const receiver = contracts[target][direction]
        const violating = sender.domain.filter(body=>sender.valid(body) && !receiver.valid(body))
        assert.equal(check.code,violating.length ? 1 : 0)
        assert.equal(check.status,violating.length ? 'breaking' : 'compatible')
        if (violating.length) {
          assert.equal(sender.valid(check.witness),true)
          assert.equal(receiver.valid(check.witness),false)
          assert.deepEqual(check.checks,{source:true,target:false})
          validPath = false
          totals.witnesses++
        } else {
          assert(!Object.hasOwn(check,'witness'))
        }
        totals.checks++
      }
    }
    assert.equal(path.code,validPath ? 0 : 1)
    assert.equal(path.status,validPath ? 'compatible' : 'breaking')
    safe.push(validPath)
  }
  assert.equal(report.code,safe.some(Boolean) ? 0 : 1)
  assert.equal(report.status,safe.some(Boolean) ? 'compatible' : 'breaking')
  if (!safe[0] && !safe[1] && safe[2]) totals.bridgeOnly++
  totals.plans++
}
for (const old of versions) {
  for (const fresh of versions) {
    verify(old,fresh)
    for (const bridge of versions) verify(old,fresh,bridge)
  }
}
assert.equal(totals.plans,810)
assert.equal(totals.checks,6156)
assert(totals.bridgeOnly>0)
console.log('Ajv exhaustive rollout matrix OK',JSON.stringify(totals))

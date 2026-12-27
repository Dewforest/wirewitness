// An independent Draft 2020-12 implementation checks each proof in the
// original schemas. No MoonBit validator or internal shape is imported.
'use strict'
const Ajv2020 = require('ajv/dist/2020')
const assert = require('node:assert/strict')
const { compare } = require('../assets/engine.js')
const ajv = new Ajv2020({strict:false, ownProperties:true, validateFormats:false})

const integer = {type:'integer'}
const positive = {type:'integer', minimum:1}
const str = {type:'string'}
const short = {type:'string',maxLength:1}
const record = (x, required, open) => ({
  type:'object', properties:{x}, required:required ? ['x'] : [], additionalProperties:open
})
const list = (items, minItems, maxItems) => ({type:'array',items,minItems,maxItems})
const schemas = [
  true, {}, {type:'null'}, {type:'boolean'}, {const:false}, {const:'🌙'}, {enum:[null,'',false,0]},
  {type:'number'}, {type:'number',minimum:-1, maximum:0}, {type:'number',minimum:0,maximum:0},
  integer, positive, {type:'integer',maximum:-1}, {type:'integer',minimum:-2,maximum:2},
  {enum:[-2,-1,0,1,2]}, {enum:[0,1]}, {enum:['','a','b']},
  str, short, {type:'string',minLength:1}, {type:'string',maxLength:0},
  {type:'string',minLength:1,maxLength:2}, {type:'string',minLength:2},
  {type:'array'}, {type:'object'}, {type:'object',additionalProperties:false},
  {type:'object',required:['x']},
  {type:'object',properties:{x:integer,y:short},required:['x','y']},
  {type:'object',properties:{'a/b~c':{enum:['a','b']}},additionalProperties:false},
  {$defs:{Id:positive},$ref:'#/$defs/Id'}
]
for (const inner of [true,integer,positive,str,{enum:['paid','sent']},record(integer,true,false)]) {
  schemas.push(list(inner,0,0), list(inner,0,2), list(inner,1,2), list(inner,2,3))
  for (const required of [true,false]) {
    for (const open of [false,true]) schemas.push(record(inner,required,open))
  }
}

// Enumerate every single deletion, including nested removals. We check
// deletion minimality, not optimality among all possible JSON encodings.
function *deletions(value) {
  if (typeof value === 'string') {
    const chars = [...value]
    for (let i=0;i<chars.length;i++) yield chars.filter((_,j)=>i!==j).join('')
  } else if (value && typeof value === 'object') {
    for (const [key,child] of Object.entries(value)) {
      const clone = Array.isArray(value) ? value.slice() : {...value}
      if (Array.isArray(value)) clone.splice(Number(key),1)
      else delete clone[key]
      yield clone
      for (const reduced of deletions(child)) {
        const copy = Array.isArray(value) ? value.slice() : {...value}
        copy[key] = reduced
        yield copy
      }
    }
  }
}

const atoms = [null,false,true,-3,-2,-1,-0.5,0,0.5,1,2,3,'','a','b','c','🌙','ab','abc','paid','sent']
const probes = [...atoms, [], {}, {y:'a'}, {'a/b~c':'a'}]
for (const x of [...atoms,{},[0],{x:0}]) {
  probes.push([x],[x,x],[x,x,x],{x},{x,y:0},{x,y:'a'},{x,z:1})
  for (const y of atoms) probes.push({x,y},[x,y])
}
const compiled = schemas.map(schema => {
  const validate = ajv.compile(schema)
  return {validate, json: JSON.stringify(schema), accepted:probes.map(v=>validate(v))}
})
const summary = {schemas:schemas.length, probes:probes.length, comparisons:0, breaking:0, compatible:0, deletions:0}
for (const a of compiled) {
  for (const b of compiled) {
    const output = JSON.parse(compare(a.json,b.json,'request','','',''))
    const context = () => JSON.stringify({from:a.json,to:b.json,output})
    summary.comparisons++
    if (output.status === 'breaking') {
      summary.breaking++
      const witness = output.witness
      if (!a.validate(witness) || b.validate(witness)) assert.fail('Invalid counterexample '+context())
      for (const smaller of deletions(witness)) {
        summary.deletions++
        if (a.validate(smaller) && !b.validate(smaller)) assert.fail('Redundant JSON '+context())
      }
    } else if (output.status === 'compatible') {
      summary.compatible++
      const missed = a.accepted.findIndex((accepted,i)=>accepted && !b.accepted[i])
      if (missed !== -1) assert.fail('Missed '+JSON.stringify(probes[missed])+' '+context())
    } else assert.fail('Unexpected outcome '+context())
    const reversed = JSON.parse(compare(b.json,a.json,'response','','',''))
    assert.equal(reversed.status,output.status)
    assert.deepEqual(reversed.witness,output.witness)
  }
}

const oldDoc = require('../examples/api-v1.json')
const newDoc = require('../examples/api-v2.json')
for (const [mode,component,sender,recipient] of [
  ['request','Label',oldDoc,newDoc],['response','Status',newDoc,oldDoc]
]) {
  const report = JSON.parse(compare(JSON.stringify(oldDoc),JSON.stringify(newDoc),mode,'/labels','POST','200'))
  assert.equal(report.status,'breaking')
  assert.equal(ajv.validate(sender.components.schemas[component],report.witness),true)
  assert.equal(ajv.validate(recipient.components.schemas[component],report.witness),false)
}
console.log('Ajv Draft 2020-12 OK', JSON.stringify(summary))
console.log('Reverse-direction results identical. Both OpenAPI body witnesses verified.')

require('./rollout-oracle.cjs')

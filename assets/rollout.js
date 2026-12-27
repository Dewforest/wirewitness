// The CLI and browser load the same MoonBit CommonJS module.
window.exports = {}
document.addEventListener('DOMContentLoaded', () => {
  'use strict'
  const $ = id => document.getElementById(id)
  if (typeof window.exports.planRollout !== 'function') {
    document.querySelector('.local').textContent = '引擎未加载'
    $('verdict').textContent = '无法运行检查'
    $('plan').textContent = '请将 rollout.html 与同版本的 assets 目录一起打开。'
    for (const button of document.querySelectorAll('button')) button.disabled = true
    return
  }

  const samples = {
    service:'新版还接受加急配送，旧服务端只接受普通配送。',
    state:'新版可能返回 queued，旧客户端只认识 ok。',
    replace:'普通配送改为加急配送，新旧版都只接受自己的值。',
    bridge:'过渡版同时接受 standard 和 express，仍然只返回 ok。'
  }
  const titles = {serverFirst:'先升服务端', clientFirst:'先升客户端', bridge:'经由过渡版'}
  const stages = {
    serverFirst:'升级服务端 → 升级客户端',
    clientFirst:'升级客户端 → 升级服务端',
    bridge:'部署过渡服务端 → 升级客户端 → 切换新服务端'
  }
  const states = {compatible:'兼容', breaking:'阻断', unknown:'未知', invalid:'输入错误'}
  const headlines = {breaking:'所选方案均受阻', unknown:'仍有条件待确认', invalid:'请检查输入'}
  const badges = {compatible:'✓', breaking:'×', unknown:'?', invalid:'!'}
  const clients = {old:'旧客户端', new:'新客户端'}
  const servers = {old:'旧服务端', new:'新服务端', bridge:'过渡服务端'}
  const docs = {old:'旧版契约', new:'新版契约', bridge:'过渡服务端契约'}
  let editor = 'old'
  let report
  let timer

  function notify(text) {
    $('toast').textContent = text
    $('toast').hidden = false
    clearTimeout(timer)
    timer = setTimeout(() => { $('toast').hidden = true }, 2300)
  }

  function selectDoc(key) {
    editor = key
    for (const button of document.querySelectorAll('[data-doc]')) {
      const selected = button.dataset.doc === key
      button.setAttribute('aria-pressed',selected)
      $(button.dataset.doc).hidden = !selected
    }
    $('filename').htmlFor = key
    $('filename').textContent = docs[key]
  }

  function api(version, services, queued = false) {
    const state = queued ? {type:'string',enum:['ok','queued']} : {const:'ok'}
    return [
      '{',
      '  "openapi": "3.1.0",',
      '  "info": { "title": "Shipping labels", "version": "'+version+'" },',
      '  "components": { "schemas": {',
      '    "Shipping": {',
      '      "type": "object", "required": ["service"],',
      '      "properties": { "service": {',
      '        "type": "string",',
      '        "enum": '+JSON.stringify(services),
      '      } },',
      '      "additionalProperties": false',
      '    },',
      '    "Result": {',
      '      "type": "object", "required": ["state"],',
      '      "properties": { "state": '+JSON.stringify(state)+' },',
      '      "additionalProperties": false',
      '    }',
      '  } },',
      '  "paths": { "/labels": { "post": {',
      '    "requestBody": {',
      '      "required": true,',
      '      "content": { "application/json": {',
      '        "schema": { "$ref": "#/components/schemas/Shipping" }',
      '      } }',
      '    },',
      '    "responses": { "200": {',
      '      "description": "Label accepted",',
      '      "content": { "application/json": {',
      '        "schema": { "$ref": "#/components/schemas/Result" }',
      '      } }',
      '    } }',
      '  } } }',
      '}'
    ].join('\n')
  }

  function markExample(key) {
    for (const button of document.querySelectorAll('[data-example]')) {
      button.setAttribute('aria-pressed',button.dataset.example === key)
    }
    $('scenario').textContent = samples[key] || ''
    $('presence').textContent = $('bridge').value.trim() ? '已填' : '可选'
  }

  function loadExample(key) {
    const services = {service:['standard','express'],state:['standard'],replace:['express'],bridge:['express']}
    $('old').value = api('1',['standard'])
    $('new').value = api('2',services[key],key === 'state')
    $('bridge').value = key === 'bridge' ? api('1.5',['standard','express']) : ''
    $('verb').value = 'POST'
    $('route').value = '/labels'
    $('http').value = '200'
    for (const id of Object.keys(docs)) $(id).scrollTop = 0
    selectDoc(key === 'bridge' ? 'bridge' : 'new')
    markExample(key)
    compare()
  }

  function showCheck(button, check) {
    for (const item of $('paths').querySelectorAll('button')) item.setAttribute('aria-pressed',item === button)
    const client = clients[check.client], server = servers[check.server]
    const request = check.direction === 'request'
    const flow = request ? client+' → '+server : server+' → '+client
    const breaking = check.status === 'breaking'
    $('proof').hidden = false
    $('label').textContent = (request ? '请求' : '响应')+' · '+flow
    $('copy').hidden = $('evidence').hidden = !breaking
    $('detail').textContent = check.status === 'compatible'
      ? (request ? server+'能接收'+client+'发出的所有请求体。' : client+'能接收'+server+'返回的所有响应体。')
      : breaking ? (check.pointer || '根值 ""')+' · '+check.rule+' · '+check.detail
      : check.detail
    $('evidence').textContent = breaking ? JSON.stringify(check.witness,null,2) : ''
  }

  function element(tag, className, text) {
    const el = document.createElement(tag)
    el.className = className
    el.textContent = text
    return el
  }

  function renderPath(path) {
    const row = element('article','path','')
    row.dataset.kind = path.kind
    row.dataset.state = path.status
    const title = element('h3','path-name',titles[path.kind])
    title.append(element('small','',states[path.status]))
    row.append(title)
    const checks = element('div','checks','')
    for (const check of path.checks) {
      const pair = clients[check.client]+' ⇄ '+servers[check.server]
      if (check.direction === 'request') checks.append(element('span','pair',pair))
      const label = (check.direction === 'request' ? '请求' : '响应')+' '+states[check.status]
      const button = element('button','result',label)
      button.dataset.state = check.status
      button.dataset.direction = check.direction
      button.setAttribute('aria-label',pair+' '+label)
      button.prepend(element('b','',badges[check.status]))
      button.onclick = event => {
        showCheck(button,check)
        if (event.isTrusted) $('proof').scrollIntoView({block:'nearest'})
      }
      checks.append(button)
    }
    row.append(checks)
    $('paths').append(row)
  }

  function render() {
    $('paths').replaceChildren()
    $('proof').hidden = true
    $('download').disabled = !report
    $('report').dataset.state = report?.status || 'dirty'
    if (!report) {
      $('verdict').textContent = '等待重新检查'
      $('plan').textContent = '契约或操作已修改，点击「比较顺序」查看新结果。'
      return
    }
    const paths = report.paths
    const direct = paths.filter(p => p.kind !== 'bridge' && p.status === 'compatible')
    if (report.status === 'compatible') {
      $('verdict').textContent = direct.length === 2 ? '两种直接顺序都兼容'
        : direct.length ? '可'+titles[direct[0].kind] : '过渡方案兼容'
      $('plan').textContent = direct.length === 2 ? '两种混合版本的请求与响应都通过了校验。'
        : stages[direct[0]?.kind || 'bridge']
    } else {
      $('verdict').textContent = headlines[report.status]
      $('plan').textContent = report.detail
    }
    paths.forEach(renderPath)
    const focus = $('paths').querySelector('button[data-state="invalid"]')
      || $('paths').querySelector('button[data-state="breaking"]')
      || $('paths').querySelector('button:not([data-state="compatible"])')
      || $('paths').querySelector('button')
    focus?.click()
  }

  function compare(scroll = false) {
    const route = $('route').value.trim(), status = $('http').value.trim()
    const bridge = $('bridge').value
    if (!route || !status || !$('old').value.trim() || !$('new').value.trim()) {
      report = {status:'invalid', code:3, detail:'请填写路径、响应码和两份 OpenAPI 文档。', paths:[]}
    } else {
      const raw = window.exports.planRollout($('old').value,$('new').value,bridge.trim() ? bridge : '',route,$('verb').value,status)
      report = JSON.parse(raw)
    }
    $('hint').textContent = '仅在本机处理'
    render()
    if (scroll && matchMedia('(max-width:960px)').matches) $('report').scrollIntoView({block:'start'})
  }

  function changed() {
    report = null
    $('hint').textContent = '已修改，请重新检查'
    markExample(null)
    render()
  }

  for (const button of document.querySelectorAll('[data-example]')) button.onclick = () => loadExample(button.dataset.example)
  for (const button of document.querySelectorAll('[data-doc]')) button.onclick = () => selectDoc(button.dataset.doc)
  for (const id of ['old','new','bridge','verb','route','http']) $(id).addEventListener('input',changed)
  $('clear').onclick = () => {
    $(editor).value = ''
    $(editor).focus()
    changed()
  }
  $('swap').onclick = () => {
    const old = $('old').value
    $('old').value = $('new').value
    $('new').value = old
    changed()
    compare()
  }
  $('import').onclick = () => $('file').click()
  $('file').onchange = async event => {
    const file = event.target.files[0]
    if (!file) return
    event.target.value = ''
    if (file.size > 524288) { notify('文件超过 512 KiB，请先提取相关操作。'); return }
    const target = editor
    try {
      const text = new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
      $(target).value = text
      $(target).scrollTop = 0
      changed()
    } catch { notify('无法读取文件，请使用 UTF-8 编码的 JSON。') }
  }
  $('check').onclick = () => compare(true)
  document.addEventListener('keydown',event => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault()
      compare(true)
    }
  })
  $('copy').onclick = async () => {
    const source = $('evidence')
    try {
      await navigator.clipboard.writeText(source.textContent)
      notify('反例已复制')
    } catch {
      const range = document.createRange()
      range.selectNodeContents(source)
      getSelection().removeAllRanges()
      getSelection().addRange(range)
      notify('已选中反例，请手动复制。')
    }
  }
  $('download').onclick = () => {
    const link = document.createElement('a')
    link.download = 'wirewitness-rollout.json'
    link.href = URL.createObjectURL(new Blob([JSON.stringify(report,null,2)+'\n'],{type:'application/json'}))
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href),1000)
  }
  document.querySelector('a[href="#limits"]').onclick = () => { $('limits').open = true }
  if (location.hash === '#limits') $('limits').open = true
  loadExample('bridge')
})

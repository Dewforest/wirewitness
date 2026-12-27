// Browser binding for the same MoonBit CommonJS artifact used by the CLI.
window.exports = {}
document.addEventListener('DOMContentLoaded', () => {
  'use strict'
  const $ = id => document.getElementById(id)
  if (typeof window.exports.compare !== 'function') {
    document.querySelector('.local').textContent = '引擎未加载'
    $('hint').textContent = '请将 index.html 和 assets 目录放在一起打开。'
    $('check').disabled = true
    return
  }

  const order = min => [
    '{',
    '  "type": "object",',
    '  "properties": {',
    '    "sku": {',
    '      "type": "string",',
    '      "minLength": 1',
    '    },',
    '    "quantity": {',
    '      "type": "integer",',
    '      "minimum": ' + min,
    '    },',
    '    "note": { "type": "string" }',
    '  },',
    '  "required": ["sku", "quantity"],',
    '  "additionalProperties": false',
    '}'
  ].join('\n')
  const state = newer => ({
    type:'object',
    properties:{state:{type:'string',enum:newer ? ['sent','delivered','returned'] : ['sent','delivered']}},
    required:['state']
  })
  const nested = newer => ({
    type:'array', items:{
      type:'object', properties:{id:{type:'integer',minimum:1},note:{type:'string'}},
      required:newer ? ['id','note'] : ['id']
    }
  })
  const media = name => ({content:{'application/json':{schema:{$ref:'#/components/schemas/'+name}}}})
  const api = newer => ({
    openapi:'3.1.0', info:{title:'Parcel tracking',version:newer ? '2' : '1'},
    paths:{'/labels':{post:{
      requestBody:{required:true,...media('Label')},
      responses:{'200':{description:'A shipment status',...media('Status')}}
    }}},
    components:{schemas:{
      Label:{type:'object',properties:{recipient:{type:'string',minLength:1},postalCode:{type:'string',minLength:5}},
        required:newer ? ['recipient','postalCode'] : ['recipient']},
      Status:state(newer)
    }}
  })
  const examples = {
    order:[order(1),order(2),'request'],
    status:[state(false),state(true),'response'],
    nested:[nested(false),nested(true),'request'],
    openapi:[api(false),api(true),'request'],
    unknown:[{type:'string'},{type:'string',pattern:'^[A-Z]{3}$'},'request']
  }
  const names = {breaking:'不兼容',compatible:'兼容',unknown:'未知',invalid:'输入错误',dirty:'待检查'}
  const headline = {breaking:'发现不兼容',compatible:'当前方向兼容',unknown:'无法判定',invalid:'检查输入',dirty:'已修改协议'}
  let active = 'request'
  let reports = null
  let example = 'order'
  let timer

  function notify(text) {
    $('toast').textContent = text
    $('toast').hidden = false
    clearTimeout(timer)
    timer = setTimeout(() => { $('toast').hidden = true }, 2400)
  }

  function highlight(parent, text) {
    const tokens = /"(?:\\.|[^"\\])*"(?=\s*:)|"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\b(?:true|false|null)\b/g
    let start = 0
    for (const match of text.matchAll(tokens)) {
      const end = match.index + match[0].length
      const span = document.createElement('span')
      span.className = match[0][0] !== '"' ? 'token-num' : /^\s*:/.test(text.slice(end)) ? 'token-key' : 'token-value'
      span.textContent = match[0]
      parent.append(text.slice(start,match.index),span)
      start = end
    }
    parent.append(text.slice(start))
  }

  function sync(id) {
    const editor = $(id), paint = $(id+'-paint')
    paint.scrollTop = editor.scrollTop
    paint.scrollLeft = editor.scrollLeft
  }

  function paintEditors() {
    for (const id of ['old','fresh']) {
      const input = $(id), layer = $(id+'-paint')
      layer.replaceChildren()
      const plain = input.value.length > 24000 || input.value.split('\n',501).length > 500
      input.classList.toggle('plain',plain)
      if (plain) continue
      const lines = input.value.split('\n')
      const other = $(id === 'old' ? 'fresh' : 'old').value.split('\n')
      const fragment = document.createDocumentFragment()
      lines.forEach((line,i) => {
        const row = document.createElement('span')
        row.dataset.line = String(i+1)
        if (lines.length === other.length && line.trim() !== other[i].trim()) row.className = 'different'
        highlight(row,line)
        fragment.append(row)
      })
      layer.append(fragment)
      sync(id)
    }
  }

  function quote(arg) {
    return /^[\w./-]+$/.test(arg) ? arg : "'" + arg.replaceAll("'","'\\''") + "'"
  }

  function command() {
    const files = example === 'order' ? 'examples/order-v1.json examples/order-v2.json'
      : example === 'openapi' ? 'examples/api-v1.json examples/api-v2.json' : 'old.json new.json'
    const args = ['node wirewitness.cjs',files,'--direction',active]
    if ($('format').value === 'openapi') {
      args.push('--method',$('verb').value,'--path',quote($('route').value))
      if (active === 'response') args.push('--status',quote($('http').value))
    }
    $('terminal').textContent = args.join(' ')
  }

  function render() {
    const r = reports?.[active] || {status:'dirty',detail:'请重新检查两版协议，旧结果已经清除。'}
    const breaking = r.status === 'breaking'
    const ok = r.status === 'compatible'
    $('report').dataset.state = r.status
    for (const mode of ['request','response']) {
      const tab = $(mode), dot = tab.querySelector('span'), state = reports?.[mode]?.status || 'dirty'
      tab.setAttribute('aria-pressed',mode === active)
      dot.textContent = names[state]
      dot.dataset.state = state
    }
    $('from').textContent = active === 'request' ? '旧客户端' : '新服务端'
    $('to').textContent = active === 'request' ? '新服务端' : '旧客户端'
    $('from').dataset.icon = breaking || ok ? '✓' : '·'
    $('to').dataset.icon = breaking ? '×' : ok ? '✓' : '·'
    $('from').className = breaking || ok ? 'accepted' : ''
    $('to').className = breaking ? 'rejected' : ok ? 'accepted' : ''
    $('verdict').textContent = headline[r.status]
    $('rule').textContent = r.rule || (r.code != null ? 'exit '+r.code : '')
    $('detail').textContent = r.detail
    $('copy').hidden = !breaking
    $('download').disabled = !reports
    $('label').textContent = breaking ? '最小反例' : ok ? '判定依据' : '下一步'
    $('evidence').replaceChildren()
    if (breaking) {
      highlight($('evidence'),JSON.stringify(r.witness,null,2))
      $('pointer').textContent = 'JSON Pointer  ' + (r.pointer || '根值 ""')
    } else {
      $('evidence').textContent = ok
        ? (active === 'request' ? '旧请求值域 ⊆ 新请求值域' : '新响应值域 ⊆ 旧响应值域') + '\n在支持的约束下，没有能区分两版的反例。'
        : r.status === 'unknown' ? '保留未知结论。请检查未支持的关键字、引用或所选的消息体，交由人工复核。'
        : r.status === 'invalid' ? '检查两侧的 JSON 语法、重复键及字段类型。' : '点击「检查两版」或按 ⌘ / Ctrl + Enter。'
      $('pointer').textContent = r.code == null ? '等待检查' : 'CLI exit ' + r.code
    }
    command()
  }

  function check(allowScroll = false) {
    const isAPI = $('format').value === 'openapi'
    const path = isAPI ? $('route').value.trim() : ''
    const status = $('http').value.trim()
    reports = {}
    for (const mode of ['request','response']) {
      if (isAPI && (!path || (mode === 'response' && !status))) {
        reports[mode] = {status:'invalid',code:3,direction:mode,detail:'请填写接口路径和响应码。'}
      } else {
        const raw = window.exports.compare($('old').value,$('fresh').value,mode,path,$('verb').value,status)
        reports[mode] = JSON.parse(raw)
      }
    }
    $('hint').textContent = '已检查两个方向，输入内容仅在本机处理。'
    render()
    if (allowScroll && matchMedia('(max-width:960px)').matches) $('report').scrollIntoView({block:'start'})
  }

  function markSample() {
    for (const btn of document.querySelectorAll('[data-example]')) btn.setAttribute('aria-pressed',btn.dataset.example === example)
    $('operation').hidden = $('format').value !== 'openapi'
  }

  function setSample(key) {
    const [a,b,mode] = examples[key]
    example = key
    active = mode
    $('old').value = typeof a === 'string' ? a : JSON.stringify(a,null,2)
    $('fresh').value = typeof b === 'string' ? b : JSON.stringify(b,null,2)
    $('verb').value = 'POST'
    $('http').value = '200'
    $('route').value = '/labels'
    $('format').value = key === 'openapi' ? 'openapi' : 'schema'
    for (const id of ['old','fresh']) $(id).scrollTop = $(id).scrollLeft = 0
    markSample()
    paintEditors()
    check()
  }

  function changed() {
    example = null
    reports = null
    $('hint').textContent = '输入已更新，点击检查以刷新结果。'
    markSample()
    paintEditors()
    render()
  }

  for (const id of ['old','fresh']) {
    $(id).addEventListener('input',changed)
    $(id).addEventListener('scroll',()=>sync(id))
    $(id+'-file').addEventListener('change',async event => {
      const file = event.target.files[0]
      if (!file) return
      event.target.value = ''
      if (file.size > 524288) { notify('文件过大，请先提取相关 Schema。'); return }
      try {
        $(id).value = new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
        changed()
      } catch { notify('无法读取文件，请使用 UTF-8 编码的 JSON。') }
    })
  }
  for (const id of ['verb','route','http','format']) $(id).addEventListener('input',changed)
  for (const btn of document.querySelectorAll('[data-open]')) btn.onclick = () => $(btn.dataset.open+'-file').click()
  for (const btn of document.querySelectorAll('[data-example]')) btn.onclick = () => setSample(btn.dataset.example)
  for (const btn of document.querySelectorAll('[data-mode]')) btn.onclick = () => { active = btn.dataset.mode; render() }
  $('swap').onclick = () => {
    const old = $('old').value
    $('old').value = $('fresh').value
    $('fresh').value = old
    changed()
    check()
  }
  $('check').onclick = () => check(true)
  document.addEventListener('keydown',event => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); check(true) }
  })
  $('download').onclick = () => {
    const link = document.createElement('a')
    link.download = 'wirewitness-'+active+'.json'
    link.href = URL.createObjectURL(new Blob([JSON.stringify(reports[active],null,2)+'\n'],{type:'application/json'}))
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),1000)
  }

  async function copy(id) {
    const source = $(id)
    try {
      await navigator.clipboard.writeText(source.textContent)
      notify(id === 'evidence' ? '反例已复制' : '命令已复制')
    } catch {
      const range = document.createRange()
      range.selectNodeContents(source)
      getSelection().removeAllRanges()
      getSelection().addRange(range)
      notify('已选中文本，请按 ⌘ / Ctrl + C 复制。')
    }
  }
  $('copy').onclick = () => copy('evidence')
  $('copy-cli').onclick = () => copy('terminal')
  $('limits').addEventListener('toggle',()=>{ if ($('limits').open) $('limits').scrollIntoView({block:'nearest'}) })
  document.querySelector('a[href="#limits"]').onclick = () => { $('limits').open = true }
  setSample('order')
})

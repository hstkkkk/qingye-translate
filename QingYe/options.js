import { endpointFor, normalizeBaseUrl } from './api.js'
import { parseScope, matchesScope } from './scope.js'

const $ = id => document.getElementById(id)
const form = $('settings')
let saved, busy = false
let blocked = []

function readRules() {
  return {
    scope: $('scope').value, domainSuffixes: $('domains').value, pathSuffixes: $('paths').value,
    matchMode: $('matchMode').value
  }
}

function renderRules() {
  const raw = readRules()
  $('rules').hidden = raw.scope !== 'suffix'
  if ($('rules').hidden) return
  $('combination').hidden = !raw.domainSuffixes.trim() || !raw.pathSuffixes.trim()
  const hint = $('ruleHint')
  const verdict = $('verdict')
  const input = $('probe').value.trim()
  verdict.dataset.match = ''
  verdict.textContent = '只在本机检查，不会打开网址或调用模型。'
  let rules
  try {
    rules = parseScope(raw)
    hint.classList.remove('error')
    hint.textContent = $('auto').checked ? '同一栏内匹配任一项即可。多个后缀可用空格或逗号分隔。' : '自动翻译已关闭。可先保存规则，开启后生效。'
  } catch (err) {
    const empty = !raw.domainSuffixes.trim() && !raw.pathSuffixes.trim()
    hint.classList.toggle('error', !empty)
    hint.textContent = empty ? '至少填写一栏，多个后缀用空格或逗号分隔。' : err.message
    if (input) verdict.textContent = '请先完善上面的后缀规则。'
    return
  }
  if (!input) return
  try {
    const u = new URL(input.includes('://') ? input : 'https://' + input)
    if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password) throw new Error()
    const matches = matchesScope(u, rules)
    const paused = blocked.includes(u.hostname.replace(/\.$/, ''))
    verdict.dataset.match = matches && !paused ? 'yes' : 'no'
    verdict.textContent = !matches ? '未匹配，仅可手动翻译。'
      : paused ? '匹配规则，但此网站已暂停自动翻译。'
      : !$('auto').checked ? '匹配规则，但自动翻译开关已关闭。'
      : '匹配规则。保存后，外语网页将自动翻译。'
  } catch { verdict.textContent = '请填写有效的 HTTP 或 HTTPS 网址。' }
}

async function send(type, args = {}) {
  const reply = await chrome.runtime.sendMessage({ type: 'settings:' + type, ...args })
  if (!reply?.ok) throw new Error(reply?.error || '无法读取设置，请重试。')
  return reply
}

function notice(text = '', failed = false) {
  $('status').textContent = text
  $('status').classList.toggle('error', failed)
  $('status').hidden = !text
}

function keepKey() {
  try { return saved.hasKey && normalizeBaseUrl($('url').value) === saved.baseUrl }
  catch { return false }
}

function toggleKey(show) {
  $('key').type = show ? 'text' : 'password'
  $('reveal').querySelector('use').setAttribute('href', 'icons/ui.svg#' + (show ? 'hide' : 'eye'))
  $('reveal').title = show ? '隐藏密钥' : '显示输入的密钥'
  $('reveal').setAttribute('aria-label', $('reveal').title)
}

function update() {
  const url = $('url').value.trim()
  const model = $('model').value.trim()
  const dirty = url !== saved.baseUrl || !!$('key').value || model !== saved.model || $('auto').checked !== saved.auto ||
    $('scope').value !== saved.scope || ($('scope').value === 'suffix' && (
      $('domains').value !== saved.domainSuffixes.join(', ') || $('paths').value !== saved.pathSuffixes.join(', ') ||
      $('matchMode').value !== saved.matchMode))
  renderRules()
  $('badge').textContent = dirty ? '尚未保存' : saved.configured ? '已保存' : '尚未配置'
  $('badge').dataset.state = dirty ? 'dirty' : saved.configured ? 'saved' : ''
  $('clear').hidden = !saved.configured
  const keep = keepKey()
  $('key').placeholder = keep ? '••••••••    已保存，留空保留原密钥' : '输入 API Key，本机服务可留空'
  $('keyNote').hidden = !(saved.hasKey && !keep && !$('key').value)
  $('keyNote').textContent = '接口地址已更改，原密钥不会发送到新地址。'
  $('reveal').disabled = !$('key').value
  if (!$('key').value) toggleKey(false)
  try {
    $('endpoint').textContent = url ? '请求地址 ' + endpointFor(url) : '填写服务商提供的接口地址，或本机模型的地址。'
    $('endpoint').classList.remove('error')
  } catch (err) {
    $('endpoint').textContent = err.message
    $('endpoint').classList.add('error')
  }
}

function setForm(s) {
  saved = s
  $('url').value = s.baseUrl
  $('key').value = ''
  $('model').value = s.model
  $('auto').checked = s.auto
  $('scope').value = s.scope
  $('domains').value = s.domainSuffixes.join(', ')
  $('paths').value = s.pathSuffixes.join(', ')
  $('matchMode').value = s.matchMode
  toggleKey(false)
  update()
}

function renderSites(hosts) {
  blocked = hosts
  renderRules()
  $('exclusions').hidden = !hosts.length
  $('sites').replaceChildren(...hosts.map(host => {
    const row = document.createElement('div')
    row.className = 'row'
    const label = document.createElement('span')
    label.textContent = host
    const button = document.createElement('button')
    button.className = 'link-btn'
    button.textContent = '移出列表'
    button.addEventListener('click', async () => {
      button.disabled = true
      try {
        const { blocked } = await send('unblock', { hostname: host })
        renderSites(blocked)
        notice('已移出例外列表。下次打开或刷新网站时生效。')
      } catch (err) { button.disabled = false; notice(err.message, true) }
    })
    row.append(label, button)
    return row
  }))
}

async function act(action) {
  if (busy) return
  busy = true
  $('fields').disabled = true
  $('clear').disabled = true
  const config = { baseUrl: $('url').value, apiKey: $('key').value, model: $('model').value }
  const args = { config, keepKey: keepKey(), auto: $('auto').checked }
  try {
    if (action === 'test') {
      $('test').querySelector('span').textContent = '测试中…'
      notice('正在发送测试句 “Good morning!”')
      const { sample } = await send('test', args)
      notice('连接成功，模型返回「' + sample + '」' + ($('badge').dataset.state === 'dirty' ? '。请保存设置。' : '。'))
    } else if (action === 'save') {
      const result = await send('save', { ...args, ...readRules() })
      setForm({ ...result, configured: true })
      notice(!result.auto ? '设置已保存。自动翻译已关闭，可在工具栏中手动翻译。'
        : result.scope === 'suffix' ? '设置已保存。只有打开或刷新匹配的外语网页时才会自动翻译。'
        : '设置已保存。打开或刷新外语网页，即可自动翻译。')
    } else if (action === 'clear') {
      await send('clear')
      setForm(await send('get'))
      notice('已清除本机的翻译服务配置。')
    }
  } catch (err) {
    notice(err.message, true)
  } finally {
    busy = false
    $('fields').disabled = false
    $('clear').disabled = false
    $('test').querySelector('span').textContent = '测试连接'
    $('status').scrollIntoView({ block: 'nearest' })
  }
}

form.addEventListener('input', event => {
  if (event.target === $('probe')) return renderRules()
  update()
  notice()
})
$('probe').onkeydown = event => { if (event.key === 'Enter') event.preventDefault() }
form.addEventListener('submit', event => { event.preventDefault(); act('save') })
$('test').onclick = () => act('test')
$('reveal').onclick = () => toggleKey($('key').type === 'password')
$('help').onclick = () => $('guide').showModal()
$('guide').querySelector('button').onclick = () => $('guide').close()
$('clear').onclick = () => $('confirm').showModal()
$('back').onclick = () => $('confirm').close()
$('remove').onclick = () => { $('confirm').close(); act('clear') }
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !saved) return
  if (changes.blocked) renderSites(changes.blocked.newValue || [])
  if (changes.auto && !busy && $('auto').checked === saved.auto) {
    saved.auto = changes.auto.newValue
    $('auto').checked = saved.auto
    update()
  }
})
try {
  const settings = await send('get')
  setForm(settings)
  renderSites(settings.blocked)
  $('fields').disabled = false
} catch (err) { notice(err.message, true) }

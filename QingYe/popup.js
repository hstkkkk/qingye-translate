const $ = id => document.getElementById(id)
const names = new Intl.DisplayNames('zh-CN', { type: 'language' })
const tab = (await chrome.tabs.query({ active: true, currentWindow: true }))[0]
const tabId = tab?.id
let prefs, state, busy = false, poll, epoch = 0, action

function languageName(value) {
  if (!value || value === 'und') return '原文'
  if (/^zh-(CN|SG|Hans)\b/i.test(value)) return '简体中文'
  if (/^zh-(TW|HK|MO|Hant)\b/i.test(value)) return '繁体中文'
  try { return names.of(new Intl.Locale(value).language) || '原文' }
  catch { return '原文' }
}

async function ui(command, params = {}) {
  const result = await chrome.runtime.sendMessage({ type: 'ui:' + command, tabId, ...params })
  if (!result?.ok) throw new Error(result?.error || '无法读取设置。')
  return result
}
async function page(command) {
  return chrome.tabs.sendMessage(tabId, { type: 'page:' + command }, { frameId: 0 })
}
function notice(text = '') {
  $('notice').hidden = !text
  $('notice').textContent = text
}
function render() {
  const { phase, language, total, done, error, canRestore } = state
  const supported = phase !== 'unsupported'
  $('language').textContent = $('language').title = languageName(language)
  $('model').textContent = $('model').title = prefs.model || ''
  $('auto').checked = prefs.auto
  $('rangeNote').hidden = prefs.scope !== 'suffix'
  $('rangeNote').textContent = !supported ? '仅匹配后缀的网页' : prefs.matches ? '此页匹配后缀规则' : '此页不匹配后缀规则'
  $('block').checked = prefs.blocked
  $('site').hidden = !supported
  $('host').textContent = $('host').title = prefs.host || ''
  const labels = {
    idle: prefs.blocked ? '此网站已暂停自动翻译' : !prefs.auto ? '自动翻译已关闭' :
      !prefs.matches ? '仅手动翻译' : '等待翻译',
    restored: state.hasCache ? '已保留译文' : '正在显示原文',
    skipped: '网页已是简体中文',
    detecting: '正在识别语言…',
    translating: '正在翻译 ' + done + ' / ' + total,
    translated: '已翻译 ' + done + ' 处' + (state.fromCache ? ' · 来自缓存' : ''),
    error: '翻译未完成',
    unsupported: '此页面不支持翻译'
  }
  $('state').dataset.phase = phase
  $('stateText').textContent = labels[phase] || '等待翻译'
  $('detail').hidden = !error
  $('detail').textContent = error || ''
  $('restore').hidden = phase !== 'error' || !canRestore
  const [label, icon, cmd] = ({
    translated: ['查看原文', 'restore', 'restore'],
    restored: state.hasCache ? ['查看译文', 'translate', 'start'] : undefined,
    translating: ['停止并恢复原文', 'stop', 'restore'],
    error: ['重新翻译', 'restore', 'start'],
    skipped: ['仍要翻译', 'translate', 'start'],
    detecting: ['正在识别…', 'globe', 'start']
  })[phase] || ['翻译此页', 'translate', 'start']
  action = cmd
  $('main').querySelector('span').textContent = label
  $('main').querySelector('use').setAttribute('href', 'icons/ui.svg#' + icon)
  for (const id of ['auto','block','main','restore']) $(id).disabled = busy
  if (phase === 'detecting' || !supported) $('main').disabled = true
}

function watch() {
  clearTimeout(poll)
  const check = epoch
  if (!state || state.phase === 'unsupported') return
  poll = setTimeout(async () => {
    try {
      const next = await page('status')
      if (check !== epoch || busy) return
      state = next
      render()
      watch()
    } catch { if (check === epoch) notice('页面已切换，请重新打开扩展。') }
  }, ['translating','detecting'].includes(state.phase) ? 350 : 1100)
}

async function update(command, preference) {
  if (busy) return
  busy = true
  epoch++
  notice()
  clearTimeout(poll)
  try {
    if (preference) {
      const value = $(preference).checked
      Object.assign(prefs, await ui(preference === 'auto' ? 'auto' : 'site', { value, host: prefs.host }))
    }
    if (state.phase !== 'unsupported') state = await page(command)
  } catch (err) { notice(err.message) }
  finally { busy = false; render(); watch() }
}

$('settings').onclick = $('setup').onclick = async () => {
  await chrome.runtime.openOptionsPage()
  window.close()
}
$('auto').onchange = () => update('refresh', 'auto')
$('block').onchange = () => update('refresh', 'block')
$('main').onclick = () => update(action)
$('restore').onclick = () => update('restore')

async function init() {
  prefs = await ui('get')
  if (!prefs.configured) {
    $('welcome').hidden = false
    return
  }
  state = { phase: 'unsupported' }
  if (prefs.host) {
    try {
      state = await page('status')
    } catch {
      // Attach once to tabs opened before the extension was installed.
      try {
        await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] })
        state = await page('status')
      } catch { /* Browser-protected page, blocked by Chrome. */ }
    }
  }
  render()
  $('controls').hidden = false
  watch()
}
init().catch(err => notice(err.message))

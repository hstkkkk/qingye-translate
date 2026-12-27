import { normalizeConfig, normalizeBaseUrl, translate } from './api.js'
import { DEFAULT_SCOPE, matchesScope, parseScope, scopeFields } from './scope.js'

// Only trusted extension contexts may use storage. No key is returned to page scripts.
const locked = chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
const read = async () => {
  await locked
  return chrome.storage.local.get({ config: null, auto: true, blocked: [], ...DEFAULT_SCOPE })
}
const hostname = url => {
  try {
    const u = new URL(url)
    return ['https:', 'http:'].includes(u.protocol) ? u.hostname.replace(/\.$/, '') : ''
  } catch { return '' }
}
const unsupported = '此页面不支持翻译。'
const jobs = new Set()
const waiting = []
let running = 0

function drain() {
  while (running < 4 && waiting.length) {
    const entry = waiting.shift()
    if (entry.job.controller.signal.aborted) {
      entry.reject(new Error('已停止翻译。'))
      continue
    }
    running++
    entry.execute().then(entry.resolve, entry.reject).finally(() => {
      running--
      drain()
    })
  }
}
function cancelWhere(matches) {
  for (const job of jobs) if (matches(job)) job.controller.abort()
  drain()
}
function checkPage(sender) {
  const host = hostname(sender.url)
  if (!host || !sender.tab || sender.frameId !== 0) throw new Error(unsupported)
  return host
}
async function pageMessage(msg, sender) {
  const host = checkPage(sender)
  // Chrome keeps the original content script URL across history.pushState().
  // Use the current top-level URL for path matching, only within the same origin.
  const url = sender.tab.url || sender.url
  if (msg.type !== 'page:cancel' && new URL(url).origin !== new URL(sender.url).origin) {
    throw new Error('页面已切换，请刷新后重试。')
  }
  if (msg.type === 'page:get') {
    const s = await read()
    return { configured: !!s.config, auto: s.auto, blocked: s.blocked.includes(host),
      matches: matchesScope(url, s), watchPath: s.scope === 'suffix' && !!s.pathSuffixes.length,
      revision: s.config?.revision || '' }
  }
  if (typeof msg.runId !== 'string' || !msg.runId || msg.runId.length > 128) throw new Error('翻译任务无效。')
  const tabId = sender.tab.id
  const doc = sender.documentId
  if (msg.type === 'page:cancel') {
    cancelWhere(j => j.tabId === tabId && j.doc === doc && j.id === msg.runId)
    return {}
  }
  if (msg.type !== 'page:translate') throw new Error('不支持此操作。')
  const job = { id: msg.runId, controller: new AbortController(), tabId, doc, host, url, manual: msg.manual === true }
  jobs.add(job)
  try {
    const texts = await new Promise((resolve, reject) => {
      waiting.push({ resolve, reject, job, execute: async () => {
        const current = await read()
        if (!current.config) throw new Error('请先设置翻译服务。')
        if (!job.manual) {
          if (!current.auto || current.blocked.includes(host) || !matchesScope(job.url, current)) {
            throw new Error('此页面未开启自动翻译。')
          }
          // A queued job can outlive a same-document navigation.
          if (current.scope === 'suffix' && current.pathSuffixes.length) {
            const tab = await chrome.tabs.get(tabId)
            if (hostname(tab.url) !== host || !matchesScope(tab.url, current)) throw new Error('当前网址不在自动翻译范围内。')
          }
        }
        return translate(current.config, msg.texts, job.controller.signal)
      } })
      drain()
    })
    return { texts }
  } finally {
    jobs.delete(job)
  }
}

async function notifyTabs(type, host = '', skipId, filter = () => true) {
  const tabs = await chrome.tabs.query({ url: ['https://*/*', 'http://*/*'] })
  await Promise.allSettled(tabs.filter(t => t.id !== skipId && (!host || hostname(t.url) === host) && filter(t))
    .map(t => chrome.tabs.sendMessage(t.id, { type }, { frameId: 0 })))
}

// A new URL must never inherit credentials for another endpoint.
function fromForm(msg, stored) {
  const { baseUrl, model, apiKey } = msg.config
  const same = stored && normalizeBaseUrl(baseUrl) === stored.baseUrl
  const key = msg.keepKey && same && !apiKey ? stored.apiKey : apiKey
  return normalizeConfig({ baseUrl, apiKey: key, model })
}

async function settings(msg, s) {
  switch (msg.type) {
    case 'settings:get':
      return { baseUrl: s.config?.baseUrl || '', model: s.config?.model || '', hasKey: !!s.config?.apiKey,
        configured: !!s.config, auto: s.auto, blocked: s.blocked, ...scopeFields(s) }
    case 'settings:test': {
      const config = fromForm(msg, s.config)
      const [sample] = await translate(config, ['Good morning!'])
      if (!/\p{Script=Han}/u.test(sample)) throw new Error('接口已响应，但测试结果不是中文。请检查模型设置。')
      return { sample: sample.slice(0, 45) }
    }
    case 'settings:save': {
      const config = fromForm(msg, s.config)
      const auto = msg.auto === true
      const rules = msg.scope === 'suffix' ? parseScope(msg) : { ...scopeFields(s), scope: msg.scope === 'all' ? 'all' : s.scope }
      const rulesChanged = JSON.stringify(rules) !== JSON.stringify(scopeFields(s))
      const changed = s.config && ['baseUrl','model','apiKey'].some(k => s.config[k] !== config[k])
      // Identify this configuration without sending the endpoint or credentials to tabs.
      config.revision = changed || !s.config ? crypto.randomUUID() : (s.config.revision || '')
      await chrome.storage.local.set({ config, auto, ...rules })
      if (changed || (!auto && s.auto)) {
        cancelWhere(() => true)
        await notifyTabs(changed ? 'page:reset' : 'page:restore')
      } else if (rulesChanged && auto) {
        cancelWhere(j => !j.manual && !matchesScope(j.url, rules))
        await notifyTabs('page:restrict', '', undefined, tab => !matchesScope(tab.url, rules))
      }
      return { hasKey: !!config.apiKey, baseUrl: config.baseUrl, model: config.model, auto, ...rules }
    }
    case 'settings:clear':
      await chrome.storage.local.remove('config')
      cancelWhere(() => true)
      await notifyTabs('page:reset')
      return {}
    case 'settings:unblock': {
      const blocked = s.blocked.filter(h => h !== msg.hostname)
      await chrome.storage.local.set({ blocked })
      return { blocked }
    }
    default: throw new Error('未知设置。')
  }
}

async function popup(msg, s) {
  const tab = Number.isInteger(msg.tabId) ? await chrome.tabs.get(msg.tabId) : null
  const host = hostname(tab?.url)
  if (msg.type === 'ui:get') {
    return { configured: !!s.config, host, auto: s.auto, blocked: s.blocked.includes(host), model: s.config?.model,
      scope: s.scope, matches: matchesScope(tab?.url, s) }
  }
  if (!s.config) throw new Error('请先设置翻译服务。')
  if (msg.type === 'ui:auto') {
    const auto = msg.value === true
    await chrome.storage.local.set({ auto })
    if (!auto) {
      cancelWhere(j => !j.manual)
      await notifyTabs('page:restore', '', msg.tabId)
    }
    return { auto }
  }
  if (msg.type === 'ui:site') {
    if (!host || host !== msg.host) throw new Error('页面已切换，请重新打开扩展。')
    const blocked = new Set(s.blocked)
    if (msg.value) blocked.add(host)
    else blocked.delete(host)
    await chrome.storage.local.set({ blocked: [...blocked] })
    if (msg.value) {
      cancelWhere(j => !j.manual && j.host === host)
      await notifyTabs('page:restore', host, msg.tabId)
    }
    return { blocked: blocked.has(host) }
  }
  throw new Error('未知操作。')
}

async function dispatch(msg, sender) {
  if (sender.id !== chrome.runtime.id || typeof msg?.type !== 'string') throw new Error('无效请求。')
  if (msg.type.startsWith('page:')) return pageMessage(msg, sender)
  if (sender.url === chrome.runtime.getURL('options.html')) return settings(msg, await read())
  if (sender.url === chrome.runtime.getURL('popup.html')) return popup(msg, await read())
  throw new Error('此页面无权访问设置。')
}

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  dispatch(msg, sender).then(
    result => respond({ ok: true, ...result }),
    err => respond({ ok: false, error: err?.message || '操作失败，请重试。' })
  )
  return true
})
chrome.tabs.onRemoved.addListener(tabId => cancelWhere(j => j.tabId === tabId))
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') chrome.runtime.openOptionsPage()
})

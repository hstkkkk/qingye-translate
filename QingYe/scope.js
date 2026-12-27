// All matching stays inside the extension. No regex patterns or remote lookups.
export const DEFAULT_SCOPE = { scope: 'all', domainSuffixes: [], pathSuffixes: [], matchMode: 'any' }

export function scopeFields({ scope, domainSuffixes, pathSuffixes, matchMode }) {
  return { scope, domainSuffixes, pathSuffixes, matchMode }
}

function parseList(input, normalize) {
  const entries = String(input || '').split(/[\s,，、;；]+/u).filter(Boolean)
  return [...new Set(entries.map(normalize))]
}

function domain(value) {
  const name = value.toLowerCase().replace(/[。｡．]/gu, '.').replace(/^(?:\*\.|\.)/, '').replace(/\.$/, '')
  const bad = () => new Error('域名后缀格式有误。请填写 .jp 或 example.com，去掉协议、端口和路径。')
  if (!/^[\p{L}\p{M}\p{N}.-]+$/u.test(name)) throw bad()
  let host
  try { host = new URL('https://' + name).hostname } catch { throw bad() }
  if (host.length > 253 || host.split('.').some(part => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))) throw bad()
  // URL interprets numeric labels as IP addresses. Do not silently turn "1" into an IP.
  if (/^[0-9.]+$/.test(host) && host !== name) throw bad()
  return host
}

function path(value) {
  let suffix = value.toLowerCase().replace(/^\*(?=\.)/, '')
  if (!suffix.startsWith('/') && !suffix.startsWith('.')) suffix = '.' + suffix
  if (!/^(?:\.[\p{L}\p{M}\p{N}_-][\p{L}\p{M}\p{N}._-]*|\/[\p{L}\p{M}\p{N}._~/-]+)$/u.test(suffix) ||
      suffix.includes('//') || /(?:^|\/)\.{1,2}(?:\/|$)/.test(suffix)) {
    throw new Error('路径后缀格式有误。请填写 .html、.php 或 /news/，去掉查询参数和 # 片段。')
  }
  return suffix
}

export function parseScope(input) {
  const domainSuffixes = parseList(input.domainSuffixes, domain)
  const pathSuffixes = parseList(input.pathSuffixes, path)
  if (!domainSuffixes.length && !pathSuffixes.length) {
    throw new Error('请至少填写一个域名后缀或路径后缀。')
  }
  return { scope: 'suffix', domainSuffixes, pathSuffixes, matchMode: input.matchMode === 'all' ? 'all' : 'any' }
}

export function matchesScope(url, rules) {
  let u
  try { u = new URL(url) } catch { return false }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
  if (rules.scope === 'all') return true
  if (rules.scope !== 'suffix') return false

  const host = u.hostname.replace(/\.$/, '')
  let pathname = u.pathname
  try { pathname = decodeURI(pathname) } catch { /* compare malformed URLs literally */ }
  pathname = pathname.toLowerCase()
  const results = []
  if (rules.domainSuffixes.length) {
    results.push(rules.domainSuffixes.some(suffix => host === suffix || host.endsWith('.' + suffix)))
  }
  if (rules.pathSuffixes.length) {
    results.push(rules.pathSuffixes.some(suffix => pathname.endsWith(suffix)))
  }
  return results.length > 0 && (rules.matchMode === 'all' ? results.every(Boolean) : results.some(Boolean))
}

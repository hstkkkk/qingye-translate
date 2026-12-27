(() => {
  'use strict'
  if (window !== window.top || globalThis.__pageTranslatorInstalled) return
  globalThis.__pageTranslatorInstalled = true

  const EXCLUDED = [
    'script,style,noscript,template,iframe,canvas,svg,math,audio,video',
    'input,textarea,select,option,datalist,output,[role="option"]',
    '[contenteditable]:not([contenteditable="false" i]),[role="textbox"],[role="searchbox"],[role="combobox"]',
    '[hidden],[inert],[aria-hidden="true"],[translate="no" i],.notranslate',
    '[data-private],[data-sensitive],[data-no-translate],[data-nosnippet]',
    'pre,code,kbd,samp,var,tt,.katex,.MathJax,.CodeMirror,.cm-editor,.monaco-editor'
  ].join(',')
  // A form can wrap a whole product listing. Exclude sensitive forms as a unit,
  // and never read the values of any controls, including search and hidden inputs.
  const PRIVATE_CONTROLS = [
    'textarea,input[type="password"],input[type="email"],input[type="tel"],input[type="file"]',
    'input[name="name" i],input[name*="password" i],input[name*="email" i],input[name*="address" i]',
    'input[name*="phone" i],input[name*="cardnumber" i],input[name*="card_number" i]',
    '[autocomplete*="cc-" i],[autocomplete*="password" i],[autocomplete~="one-time-code" i]',
    '[autocomplete~="username" i],[autocomplete~="email" i],[autocomplete*="address" i]',
    '[autocomplete*="name" i],[autocomplete*="tel" i],[autocomplete*="postal-code" i]',
    '[contenteditable]:not([contenteditable="false" i]),[role="textbox"]'
  ].join(',')

  function privateForm(form) {
    if (form.querySelector(PRIVATE_CONTROLS)) return true
    if (!form.querySelector('input:not([type]),input[type="text"]')) return false
    // Ordinary text entry is private by default. Filter forms can include search fields.
    return !form.matches('[role="search"]') && !form.querySelector('input[type="radio"],input[type="checkbox"],select')
  }
  const PRIVATE = /\S@[^\s@]+\.\S+|\b(?:sk-|gh[pousr]_|github_pat_|AKIA|eyJ)[\w.-]{12,}|\bBearer\s+\S+|(?:api[ _-]?key|password|token|密码|密钥)["']?\s*[:=：]\s*\S+|(?:\d[ -]?){13,19}/i
  const TRADITIONAL = /[這個們會說對時來學國體發網頁資訊與臺灣裡過還為關應該讀寫請選擇設計軟開務簡數傳統龍廣業單試譯語歡訪問檔瀏覽實鍵題購買車產品線畫區點擊轉換導覽標裏門風樂顯從東無機錄經動態條較進歷際編碼壓縮變給協訂須讓書懷視報頭種權詢處萬餘價結並現類檢驗鈕場號證認]/gu
  const AUTO_LIMIT = 24000

  // Viewing originals ends the current run, not the lifetime of this document.
  // Keep a bounded text cache for replaced nodes, plus each live node's last result.
  const cache = new Map()
  let byNode = new WeakMap()
  let revision
  function clearCache() {
    cache.clear()
    byNode = new WeakMap()
  }

  let active
  let language = 'und'
  function status() {
    const run = active
    return {
      phase: run?.phase ?? 'restored', language,
      done: run?.done ?? 0, total: run?.total ?? 0,
      hasCache: cache.size > 0,
      fromCache: run?.phase === 'translated' && run.done > 0 && !run.requested,
      error: run?.error ?? '', canRestore: !!run && (run.changed > 0 || run.phase === 'translating')
    }
  }

  // Chrome's local detector can return "zh" or an unreliable guess for short samples.
  async function detect(sample) {
    const declared = (document.documentElement.lang || '').trim().replaceAll('_', '-')
    let result
    try {
      if (sample) result = await chrome.i18n.detectLanguage(sample)
    } catch { /* Fall back to scripts and the document's language. */ }
    const guess = result?.languages?.find(item => item.language !== 'und')?.language
    const letters = sample.match(/\p{L}/gu)?.length ?? 0
    const count = regex => sample.match(regex)?.length ?? 0
    const han = count(/\p{Script=Han}/gu)
    if (count(/[\p{Script=Hiragana}\p{Script=Katakana}]/gu) > letters * .04) return 'ja'
    if (count(/\p{Script=Hangul}/gu) > letters * .12) return 'ko'
    if (han > 0 && (han >= letters * .4 || (han >= letters * .2 && /^zh/i.test(guess || declared)))) {
      if (/^ja\b/i.test(declared) && !result?.isReliable) return 'ja'
      if (/^zh-(TW|HK|MO|Hant)\b/i.test(declared) || count(TRADITIONAL) > han * .035) return 'zh-TW'
      if (!/^zh-(CN|SG|Hans)\b/i.test(declared) && /^zh-(TW|HK|MO|Hant)\b/i.test(guess)) return 'zh-TW'
      return 'zh-CN'
    }
    if (guess && result.isReliable) return guess
    if (letters && /^zh\b/i.test(declared) && !han) return guess || 'und'
    return declared || guess || 'und'
  }

  function eligible(text) {
    return /\p{L}/u.test(text) && !/^(?:https?:\/\/|www\.|mailto:|data:|tel:)\S+$/i.test(text)
      && !PRIVATE.test(text)
  }

  // Only caption small, image-only actions with an explicit textual alternative.
  // Never read pixels or send image URLs. Leave photos, logos and swatches alone.
  function buttonText(img) {
    const control = img.closest('a[href],button,[role="button"]')
    const alt = img.alt.trim()
    if (!control || !alt || alt.length > 120 || !eligible(alt) || control.textContent.trim() ||
        control.querySelectorAll('img').length !== 1) return ''
    if (!control.matches('button,[role="button"],[onclick]') &&
        !/(?:^|[-_\/])(?:btn|button)[-_.\/]/i.test(img.getAttribute('src') || '') &&
        !/(?:チェック|クリア|比較|詳細へ|を見る|戻る|次へ|検索|カートに入れる)$/u.test(alt)) return ''
    const { width, height } = img.getBoundingClientRect()
    if (width < 44 || width > 280 || height < 14 || height > 42 || width < height * 2) return ''
    // Some stores prefix the full product name to an identical "details" button.
    return alt.replace(/^.+の商品詳細へ$/u, '商品詳細へ')
  }

  function captionButton(run, img, original, translated) {
    if (!img.isConnected || img.closest(EXCLUDED) || buttonText(img) !== original ||
        original === translated) return
    const parent = img.parentElement
    const position = parent.style.position
    const hadStyle = parent.hasAttribute('style')
    const relative = getComputedStyle(parent).position === 'static'
    if (relative) parent.style.position = 'relative'
    const caption = document.createElement('span')
    caption.setAttribute('data-qy-caption', '')
    caption.setAttribute('translate', 'no')
    caption.setAttribute('aria-hidden', 'true')
    caption.textContent = translated
    const box = img.getBoundingClientRect()
    caption.style.cssText = 'all:initial;position:absolute;left:0;top:0;box-sizing:border-box;z-index:1;pointer-events:none;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;text-align:center;background:#f0f4f7;color:#193957;border:1px solid #b3c1cb;border-radius:4px;font:600 12px system-ui,sans-serif;'
    caption.style.width = box.width + 'px'
    caption.style.height = box.height + 'px'
    caption.style.lineHeight = (box.height - 2) + 'px'
    parent.append(caption)
    const start = caption.getBoundingClientRect()
    caption.style.left = (box.left - start.left) + 'px'
    caption.style.top = (box.top - start.top) + 'px'
    if (caption.scrollWidth > caption.clientWidth) caption.style.fontSize = '10px'
    run.captions.set(img, { caption, parent, alt: img.alt, remove() {
      caption.remove()
      if (relative && parent.style.position === 'relative') {
        parent.style.position = position
        if (!hadStyle && !parent.style.cssText) parent.removeAttribute('style')
      }
    } })
    run.changed++
  }

  // Only inspect text near the viewport. Ranges also handle display:contents and inline markup.
  function collect(run) {
    const body = document.body
    const items = []
    let sample = '', oversized = false
    if (!body || body.closest(EXCLUDED)) return { items, sample, oversized }
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT
        if (node.localName === 'form' && privateForm(node)) return NodeFilter.FILTER_REJECT
        if (node.matches(EXCLUDED)) return NodeFilter.FILTER_REJECT
        return node.localName === 'img' && node.hasAttribute('alt') && !run.captions.has(node)
          ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP
      }
    })
    const range = document.createRange()
    let size = 0
    for (let node; (node = walker.nextNode());) {
      const image = node.nodeType === Node.ELEMENT_NODE
      const original = image ? buttonText(node) : node.data
      if (run.writes.get(node)?.translated === original) continue
      const text = original.trim()
      if (!eligible(text)) continue
      const parent = image ? node : node.parentElement
      if (parent.isContentEditable) continue
      if (range.getBoundingClientRect) {
        if (!image) range.selectNodeContents(node)
        const rect = image ? node.getBoundingClientRect() : range.getBoundingClientRect()
        if (!rect.width || !rect.height || rect.right < 0 || rect.left > innerWidth ||
            rect.bottom < -innerHeight * .6 || rect.top > innerHeight * 1.8) continue
      }
      const style = getComputedStyle(parent)
      if (style.visibility !== 'visible' || style.display === 'none' || style.opacity === '0') continue
      if (style.display !== 'contents' && parent.checkVisibility?.({ checkOpacity: true }) === false) continue
      if (!run.started && sample.length < 8000) sample += ' ' + text.slice(0, 8000 - sample.length)
      if (!run.manual && text.length > AUTO_LIMIT) {
        oversized = true
        continue
      }
      if (!run.manual && size + text.length > AUTO_LIMIT) break
      items.push({ node, original, text })
      size += text.length
      if ((!run.enabled && sample.length >= 8000) || (!run.manual && items.length >= 180)) break
    }
    return { items, sample, oversized }
  }

  function splitText(text) {
    const parts = []
    while (text.length > 3000) {
      let end = 3000
      while (end > 1800 && !/[\s。！？.!?]/u.test(text[end - 1])) end--
      if (end === 1800) end = 3000
      if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--
      parts.push(text.slice(0, end))
      text = text.slice(end)
    }
    parts.push(text)
    return parts
  }

  function batchesFor(items) {
    const unique = new Set()
    for (const item of items) {
      item.parts = splitText(item.text)
      for (const part of item.parts) {
        const text = part.trim()
        if (text && !cache.has(text)) unique.add(text)
      }
    }
    const batches = []
    let batch, size = 0
    for (const text of unique) {
      if (!batch || batch.length === 30 || size + text.length > 6000) {
        batch = []
        batches.push(batch)
        size = 0
      }
      batch.push(text)
      size += text.length
    }
    return batches
  }

  function applyText(run, node, record) {
    run.done++
    const { original, translated } = record
    if (node.nodeType === Node.ELEMENT_NODE) {
      captionButton(run, node, original, translated)
      return
    }
    // The site may have replaced this text or turned it into an editor during the request.
    if (!node.isConnected || node.ownerDocument !== document || node.data !== original ||
        node.parentElement?.closest(EXCLUDED)) return
    byNode.set(node, record)
    run.writes.set(node, record)
    if (translated !== original) {
      run.changed++
      node.data = translated
    }
  }

  function applyReady(run, pending) {
    for (const item of pending) {
      const { node, original, parts, text } = item
      if (parts.some(p => p.trim() && !cache.has(p.trim()))) continue
      pending.delete(item)
      const value = parts.map(p => p.replace(p.trim(), () => cache.get(p.trim()) ?? '')).join('')
      const translated = original.replace(text, () => value)
      applyText(run, node, { original, translated })
    }
  }

  async function translate(run, items) {
    run.phase = 'translating'
    run.total += items.length
    const pending = new Set()
    for (const item of items) {
      const previous = byNode.get(item.node)
      if (previous?.original === item.original) applyText(run, item.node, previous)
      else pending.add(item)
    }
    const batches = batchesFor(pending)
    applyReady(run, pending)
    async function worker() {
      while (batches.length && !run.stopped) {
        const texts = batches.shift()
        run.requested = true
        const reply = await chrome.runtime.sendMessage({
          type: 'page:translate', runId: run.id, manual: run.manual, texts
        })
        if (run.stopped) return
        if (!reply?.ok || reply.texts?.length !== texts.length) {
          throw new Error(reply?.error || '未收到完整译文，请重试。')
        }
        texts.forEach((text, index) => cache.set(text, reply.texts[index]))
        applyReady(run, pending)
      }
    }
    await Promise.all([worker(), worker()])
    while (cache.size > 1500) cache.delete(cache.keys().next().value)
  }

  function stop(run) {
    if (!run || run.stopped) return
    run.stopped = true
    clearTimeout(run.timer)
    run.observer?.disconnect()
    run.listeners.abort()
    if (run.phase === 'translating' && chrome.runtime?.id) {
      chrome.runtime.sendMessage({ type: 'page:cancel', runId: run.id }).catch(() => {})
    }
  }

  function restore() {
    if (!active) return
    stop(active)
    for (const entry of active.captions.values()) entry.remove()
    for (const [node, { original, translated }] of active.writes) {
      if (node.data === translated && translated !== original) node.data = original
    }
    active = null
  }

  function schedule(run) {
    if (run.stopped || run.timer) return
    if (run.busy) {
      run.rescan = true
      return
    }
    run.timer = setTimeout(() => scan(run), 220)
  }

  function watch(run) {
    const path = location.pathname + location.search
    const navigated = () => {
      if (!run.stopped && path !== location.pathname + location.search) start(false)
    }
    const options = { capture: true, passive: true, signal: run.listeners.signal }
    window.addEventListener('popstate', navigated, options)
    window.navigation?.addEventListener('currententrychange', navigated, options)
    // An out-of-scope route only needs to hear about navigation, not DOM edits.
    if (!run.enabled) return
    const declared = document.documentElement.lang
    const body = document.body
    const update = () => {
      if (run.stopped) return
      if (path !== location.pathname + location.search) {
        start(false)
      } else if (body !== document.body || declared !== document.documentElement.lang) {
        start(run.manual)
      } else if (run.phase !== 'skipped' || !run.anchor?.isConnected) {
        schedule(run)
      }
    }
    window.addEventListener('scroll', update, options)
    window.addEventListener('resize', update, options)
    // Filter panels are often expanded using CSS only, without adding text nodes.
    window.addEventListener('change', update, options)
    window.addEventListener('click', event => {
      if (event.target?.closest?.('button,label,[role="button"],summary')) update()
    }, options)
    run.observer = new MutationObserver(records => {
      if (records.some(({ type, target }) =>
        type !== 'characterData' || run.writes.get(target)?.translated !== target.data
      )) update()
    })
    run.observer.observe(document.documentElement, {
      childList: true, subtree: true, characterData: true,
      attributeFilter: ['hidden', 'open', 'aria-hidden', 'aria-expanded', 'translate', 'contenteditable', 'lang', 'alt']
    })
  }

  async function scan(run) {
    run.timer = null
    run.busy = true
    try {
      if (run.phase === 'detecting') {
        const config = await chrome.runtime.sendMessage({ type: 'page:get' })
        if (run.stopped) return
        if (!config?.ok) throw new Error(config?.error || '无法读取翻译设置。')
        // Suspended tabs can miss the configuration change broadcast.
        if (revision !== config.revision || !config.configured) clearCache()
        revision = config.revision
        if (!config.configured) {
          run.phase = 'idle'
          return
        }
        const automatic = config.auto && !config.blocked
        run.enabled = run.manual || (automatic && config.matches !== false)
        if (run.enabled || (automatic && config.watchPath)) watch(run)
        if (!run.enabled && config.matches === false) {
          language = 'und'
          run.phase = 'idle'
          return
        }
      }
      for (const [img, entry] of run.captions) {
        if (!img.isConnected || img.parentElement !== entry.parent || !entry.caption.isConnected || img.alt !== entry.alt) {
          entry.remove()
          run.captions.delete(img)
          run.changed--
        }
      }
      for (const [node, record] of run.writes) {
        if (!node.isConnected || node.data !== record.translated) {
          if (!node.isConnected && node.data === record.translated) node.data = record.original
          run.writes.delete(node)
          if (record.original !== record.translated) run.changed--
        }
      }
      const { items, sample, oversized } = collect(run)
      if (!run.started) {
        const detected = await detect(sample)
        if (run.stopped) return
        language = detected
        if (!run.enabled) {
          run.phase = 'idle'
          return
        }
        if (!run.manual && /^zh(?:$|-(?:CN|SG|Hans)\b)/i.test(language)) {
          run.anchor = items[0]?.node || (oversized && document.body)
          run.phase = 'skipped'
          return
        }
        if (!items.length && !oversized) {
          run.phase = 'idle'
          return
        }
        run.started = true
      }
      if (items.length) await translate(run, items)
      if (oversized) throw new Error('已跳过超长段落。点击「重新翻译」可处理这些文字，可能额外消耗额度。')
      if (!run.stopped) run.phase = 'translated'
    } catch (error) {
      if (run.stopped) return
      stop(run)
      run.phase = 'error'
      run.error = error.message || '翻译失败，请重试。'
    } finally {
      run.busy = false
      if (run.rescan) {
        run.rescan = false
        schedule(run)
      }
    }
  }

  function start(manual) {
    restore()
    active = {
      id: Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join(''),
      manual, phase: 'detecting', done: 0, total: 0, changed: 0,
      writes: new Map(), captions: new Map(), requested: false, listeners: new AbortController()
    }
    scan(active)
  }

  // A page in the back/forward cache keeps its JS context. Re-check the current
  // automatic policy on return, reusing paid translations without resending text.
  window.addEventListener('pagehide', event => {
    if (!active || active.stopped) return
    active.resume = event.persisted
    stop(active)
  })
  window.addEventListener('pageshow', event => {
    if (event.persisted && active?.resume) start(false)
  })

  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    switch (message?.type) {
      case 'page:start': start(true); break
      case 'page:refresh': start(false); break
      case 'page:restore': restore(); break
      case 'page:reset': restore(); clearCache(); break
      case 'page:restrict': if (active && !active.manual) start(false); break
      case 'page:status': break
      default: return
    }
    respond(status())
  })
  start(false)
})()

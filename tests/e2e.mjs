// Run with "node tests/e2e.mjs". Only uses local fixtures and a temporary browser profile.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const { chromium } = await import('playwright')
const extensionDir = fileURLToPath(new URL('../QingYe', import.meta.url))
const site = '127.0.0.1'
const src = {
  heading: 'A field guide to river birds',
  body: 'Many birds visit the river every morning. Look closely at the water and you may see a kingfisher diving to catch its breakfast.',
  added: 'The best time to arrive is shortly before sunrise.',
  changed: 'Watch quietly from behind the trees.',
  link: 'Explore the wetlands',
  repeat: 'Read the full story',
  chinese: '这篇文章介绍了河边的鸟类，每天清晨可以看见翠鸟从树枝上飞起，潜入水中捕捉小鱼。请在远处安静地观察，不要打扰它们。',
  traditional: '這篇文章介紹了河邊的鳥類，每天清晨可以看見翠鳥從樹枝上飛起，潛入水中捕捉小魚。請在遠處安靜地觀察，不要打擾牠們。',
  japanese: '朝の川にはたくさんの鳥が集まります。岸辺から静かに見守っていると、カワセミが魚を捕まえる様子を観察できるかもしれません。',
  unsafe: 'A test of safe display for the translated text.',
}
const outputs = new Map([
  [src.heading, '河边观鸟指南'], [src.body, '每天清晨，许多鸟儿都会来到河边。仔细观察水面，也许能看到翠鸟入水捕食。'],
  [src.added, '最好在日出前不久到达。'], [src.changed, '请在树后安静观察。'], [src.repeat, '阅读全文'],
  [src.link, '探索湿地'], [src.traditional, src.chinese], [src.japanese, '清晨，河边聚集着许多鸟儿。'],
  ['在庫状況', '库存情况'], ['在庫あり', '有货'], ['すべて表示', '显示全部'], ['条件を追加', '添加条件'],
  ['冬山ジャケット', '冬季登山夹克'], ['比較対象にする', '加入对比'], ['価格', '价格'],
  ['¥31,900（税込）', '¥31,900（含税）'], ['軽い生地が冷たい風を防ぎます。', '轻薄的面料能挡住寒风。'],
  ['すべてにチェック', '全选'], ['商品詳細へ', '商品详情'], ['クリア', '清除'],
  [src.unsafe, '<img id="bad-node" src="no-such-file" onerror="alert(1)">'],
])
const translate = value => outputs.get(value) ?? '译文-' + value
const doc = (lang = 'en', body = '<p id="lead">' + src.body + '</p>') =>
  '<!doctype html><html lang="' + lang + '"><meta charset="UTF-8"><title>Reader</title><body>' + body + '</body></html>'
const article = doc('', `
  <h1 id="heading">${src.heading}</h1>
  <p id="lead">${src.body}</p>
  <p><a href="#more">${src.link}</a></p>
  <p id="r1">${src.repeat}</p>
  <p id="r2">${src.repeat}</p>
  <div id="private">
    <form><input value="PRIVATE typed text"><textarea>PRIVATE letter</textarea></form>
    <div contenteditable="true"><b>PRIVATE draft</b></div>
    <code>PRIVATE source</code><pre>PRIVATE code sample</pre>
    <p hidden>PRIVATE hidden passage</p>
    <p translate="no">PRIVATE untranslated passage</p>
    <p style="display:none">PRIVATE invisible passage</p>
    <p>private@example.com</p><p>https://example.com/private</p>
  </div>
`)

let html = article
const calls = [], violations = []
let responseMode = 'normal', pending = null
const web = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(req.url === '/favicon.ico' ? '' : html)
})
const api = createServer(async (req, res) => {
  try {
    assert.equal(req.url, '/v1/chat/completions')
    assert.equal(req.method, 'POST')
    assert.equal(req.headers.authorization, 'Bearer fixture-token')
    assert.equal(req.headers.cookie, undefined)
    assert.equal(req.headers.referer, undefined)
    const parts = []
    for await (const chunk of req) parts.push(chunk)
    const body = JSON.parse(Buffer.concat(parts).toString())
    assert.equal(body.model, 'mock-translator')
    const texts = JSON.parse(body.messages.find(m => m.role === 'user').content)
    assert.ok(Array.isArray(texts) && texts.length > 0 && texts.length <= 30)
    assert.ok(texts.every(t => typeof t === 'string' && t.trim() && t.length <= 4000))
    assert.ok(texts.join('').length <= 6000)
    calls.push(texts)
    const respond = (status, json) => {
      res.writeHead(status, {'Content-Type': 'application/json'})
      res.end(JSON.stringify(json))
    }
    const ok = data => respond(200, {choices:[{message:{role:'assistant', content:JSON.stringify(data)}}]})
    if (responseMode === 'hold') {
      pending = {aborted: false, finish: () => {
        if (!res.headersSent && !res.destroyed) ok(texts.map(translate))
      }}
      return
    }
    if (responseMode === 'failure') return respond(401, {error: {message: 'fixture-token leaked'}})
    if (responseMode === 'invalid') return ok([])
    ok(texts.map(translate))
  } catch (err) {
    violations.push(err)
    res.writeHead(500).end()
  }
})

async function listen(server) {
  server.listen(0, site)
  await once(server, 'listening')
  return 'http://' + site + ':' + server.address().port
}

async function waitFor(read, expected, label, timeout = 6400) {
  const start = Date.now()
  let last
  while (Date.now() - start < timeout) {
    last = await read()
    if (expected(last)) return last
    await sleep(65)
  }
  throw new Error(label + ': timed out. Last value: ' + JSON.stringify(last))
}

let browser, page, webUrl, config, tabId
const getWorker = () => browser.serviceWorkers().find(w => w.url().startsWith('chrome-extension://'))
const worker = async () => getWorker() ?? await browser.waitForEvent('serviceworker', {timeout: 8000})
const message = async type => (await worker()).evaluate(({id, type}) =>
  chrome.tabs.sendMessage(id, {type: 'page:' + type}, {frameId: 0}), {id: tabId, type})
const state = async () => {
  try { return await message('status') }
  catch (err) {
    if (err.message.includes('Receiving end does not exist')) return null
    throw err
  }
}
const phase = (...expected) => waitFor(state, st => expected.includes(st?.phase), 'Expected ' + expected.join(' / '))
const read = selector => page.locator(selector).textContent({timeout: 1500})
const waitText = (selector, text) => waitFor(() => read(selector), t => t === text, selector)
const sent = () => calls.flat()
let caseNo = 0, failures = 0
async function fixture(name, body, test, settings = {}, mode = 'normal', virtualUrl = '') {
  if (process.env.CASE_PATTERN && !new RegExp(process.env.CASE_PATTERN,'i').test(name)) return
  const id = ++caseNo
  try {
    calls.length = violations.length = 0
    pending = null
    html = body
    responseMode = mode
    await (await worker()).evaluate(data => chrome.storage.local.set(data), {config, auto: true, blocked: [], ...settings})
    page = await browser.newPage()
    page.on('pageerror', err => violations.push(err))
    page.on('console', msg => {
      if (msg.type() === 'error' && msg.location().url.startsWith('chrome-extension://')) {
        violations.push(new Error(msg.text()))
      }
    })
    const url = virtualUrl || webUrl + '/story/' + id
    // Virtual pages are fulfilled in memory. The service worker still calls the local mock API.
    if (virtualUrl) await page.route('**/*', route => route.fulfill({contentType:'text/html; charset=utf-8', body}))
    await page.goto(url)
    await page.bringToFront()
    tabId = await (await worker()).evaluate(async url =>
      (await chrome.tabs.query({})).find(t => t.url === url)?.id, url)
    assert.ok(Number.isInteger(tabId), 'No tab was found for fixture')
    await test()
    if (violations.length) throw violations[0]
    console.log('PASS', name, '(' + calls.length + ' API calls)')
  } catch (err) {
    failures++
    console.error('FAIL', name, err, {calls, violations})
    console.error('URL', page.url(), 'HTML', (await page.content()).slice(0,650))
  } finally {
    pending?.finish()
    await page?.close()
  }
}

const tmp = await mkdtemp(resolve(tmpdir(), 'qingye-e2e-profile-'))
try {
  webUrl = await listen(web)
  const baseUrl = await listen(api)
  config = {baseUrl, apiKey:'fixture-token', model:'mock-translator'}
  const executablePath = process.env.CHROME_BIN
  browser = await chromium.launchPersistentContext(tmp, {
    ...(executablePath ? { executablePath } : { channel: 'chromium' }),
    headless: true, timeout: 20000,
    viewport: {width: 1280, height: 940},
    args: [
      '--disable-extensions-except=' + extensionDir, '--load-extension=' + extensionDir,
      '--disable-background-networking', '--no-proxy-server',
      '--host-resolver-rules=MAP *.test ~NOTFOUND, MAP *.jp ~NOTFOUND',
    ],
  })
  await worker()
  // A fetch cancellation need not immediately tear down a pooled network socket.
  browser.on('requestfailed', request => {
    if (request.url().startsWith(baseUrl) && pending && request.failure()?.errorText === 'net::ERR_ABORTED') {
      pending.aborted = true
    }
  })
  await fixture('Local language detection, automatic translation, deduplication, privacy, dynamic content, restore', article, async () => {
    const st = await phase('translated')
    assert.match(st.language, /^en/i)
    assert.equal(st.done, st.total)
    assert.equal(st.canRestore, true)
    assert.equal(await read('#heading'), translate(src.heading))
    assert.equal(await read('#lead'), translate(src.body))
    assert.equal(await read('a[href="#more"]'), translate(src.link))
    assert.equal(await read('#r1'), translate(src.repeat))
    assert.equal(await read('#r2'), translate(src.repeat))
    assert.equal(sent().filter(t => t === src.repeat).length, 1)
    assert.doesNotMatch(sent().join(' '), /private/i)
    assert.equal(await read('code'), 'PRIVATE source')
    assert.equal(await page.locator('input').inputValue(), 'PRIVATE typed text')
    assert.equal(await read('[contenteditable]'), 'PRIVATE draft')
    await page.evaluate(text => {
      const el = document.createElement('p')
      el.id = 'late'
      el.textContent = text
      document.body.appendChild(el)
    }, src.added)
    await waitText('#late', translate(src.added))
    await page.locator('#lead').evaluate((el, value) => {el.firstChild.data = value}, src.changed)
    await waitText('#lead', translate(src.changed))
    await message('restore')
    await phase('restored')
    assert.equal(await read('#lead'), src.changed)
    assert.equal(await read('#late'), src.added)
    assert.equal(await read('#r2'), src.repeat)
    await sleep(450)
    assert.equal(await read('#heading'), src.heading)
  })
  const toggleDoc = doc('en', '<h1 id="heading">' + src.heading + '</h1><p id="lead">' + src.body + '</p>')
  async function originalView() {
    await message('restore')
    await phase('restored')
  }
  async function translatedView() {
    await message('start')
    await phase('translated')
  }
  const addParagraph = () => page.evaluate(text => {
    const p = document.createElement('p')
    p.id = 'late'
    p.textContent = text
    document.body.append(p)
  }, src.added)
  await fixture('Three original/translation round trips use one API call in total', toggleDoc, async () => {
    await phase('translated')
    assert.deepEqual(calls, [[src.heading, src.body]])
    for (let i = 1; i <= 3; i++) {
      await originalView()
      assert.equal(await read('#heading'), src.heading)
      assert.equal(await read('#lead'), src.body)
      await translatedView()
      assert.equal(await read('#heading'), translate(src.heading))
      assert.equal(await read('#lead'), translate(src.body))
      assert.equal(calls.length, 1, 'Unchanged content was resubmitted on toggle ' + i)
    }
    await sleep(450)
    assert.equal(calls.length, 1)
  })
  await fixture('Original view stays paused; only changed and new paragraphs incur calls', toggleDoc, async () => {
    await phase('translated')
    await originalView()
    await page.locator('#lead').evaluate((el, text) => { el.firstChild.data = text }, src.changed)
    await sleep(450)
    assert.equal(await read('#lead'), src.changed)
    assert.deepEqual(calls, [[src.heading, src.body]])
    await translatedView()
    assert.equal(await read('#heading'), translate(src.heading))
    assert.equal(await read('#lead'), translate(src.changed))
    assert.deepEqual(calls, [[src.heading, src.body], [src.changed]])
    await originalView()
    await addParagraph()
    await sleep(450)
    assert.equal(await read('#late'), src.added)
    assert.equal(calls.length, 2)
    await translatedView()
    assert.equal(await read('#late'), translate(src.added))
    await originalView()
    assert.equal(await read('#lead'), src.changed)
    assert.equal(await read('#late'), src.added)
    await translatedView()
    assert.equal(await read('#lead'), translate(src.changed))
    assert.equal(await read('#late'), translate(src.added))
    assert.deepEqual(calls, [[src.heading, src.body], [src.changed], [src.added]])
  })
  await fixture('Interrupted translation retries only the unanswered text', doc(), async () => {
    await phase('translated')
    responseMode = 'hold'
    await addParagraph()
    await waitFor(() => pending, Boolean, 'Pending incremental translation')
    assert.deepEqual(calls, [[src.body], [src.added]])
    await originalView()
    await waitFor(() => pending.aborted, Boolean, 'Cancelled incremental translation', 2500)
    responseMode = 'normal'
    pending.finish()
    await sleep(450)
    assert.equal(calls.length, 2)
    assert.equal(await read('#lead'), src.body)
    assert.equal(await read('#late'), src.added)
    await translatedView()
    assert.equal(await read('#lead'), translate(src.body))
    assert.equal(await read('#late'), translate(src.added))
    await originalView()
    await translatedView()
    assert.equal(await read('#late'), translate(src.added))
    assert.deepEqual(calls, [[src.body], [src.added], [src.added]])
  })
  await fixture('Simplified Chinese skipped', doc('zh-CN', '<p id="lead">' + src.chinese + '</p>'), async () => {
    assert.match((await phase('skipped')).language, /^zh/i)
    assert.equal(await read('#lead'), src.chinese)
    assert.equal(calls.length, 0)
  })
  await fixture('Traditional Chinese converted', doc('zh-TW', '<p id="lead">' + src.traditional + '</p>'), async () => {
    assert.match((await phase('translated')).language, /^zh/i)
    assert.equal(await read('#lead'), src.chinese)
  })
  await fixture('Japanese auto-translated', doc('ja', '<p id="lead">' + src.japanese + '</p>'), async () => {
    assert.match((await phase('translated')).language, /^ja/i)
    assert.equal(await read('#lead'), translate(src.japanese))
  })
  await fixture('Only compact image controls get readable captions, preserving the original links', doc('ja', `
    <p id="lead">${src.japanese}</p>
    <a href="#all" id="pick"><img width="125" height="20" alt="すべてにチェック"></a>
    <a href="/detail" id="details"><img width="90" height="20" alt="雪山ジャケットの商品詳細へ"></a>
    <button type="button" id="remove"><span><img width="84" height="22" alt="クリア"></span></button>
    <a href="/logo" id="logo"><img width="140" height="24" alt="EXCLUDED logo"></a>
    <a href="/prod" id="photo"><img width="118" height="118" alt="EXCLUDED product photo"></a>
    <form><input type="password"><button><img width="94" height="20" alt="EXCLUDED credentials"></button></form>
    <script>
      window.count = 0
      document.querySelector('#pick img').addEventListener('click', event => {event.preventDefault();count++})
    </script>`), async () => {
    await phase('translated')
    const caption = '#pick [data-qy-caption]'
    assert.equal(await read('#pick'), '全选')
    assert.equal(await read('#details'), '商品详情')
    assert.equal(await read('#remove'), '清除')
    assert.equal(await page.locator('#details').getAttribute('href'),'/detail')
    assert.equal(await page.locator('#pick img').getAttribute('alt'),'すべてにチェック')
    const check = await page.locator('#pick').evaluate(link => {
      const a=link.querySelector('img').getBoundingClientRect()
      const b=link.querySelector('[data-qy-caption]').getBoundingClientRect()
      return [Math.abs(a.top-b.top),Math.abs(a.left-b.left),Math.abs(a.height-b.height),Math.abs(a.width-b.width)]
    })
    assert.ok(check.every(d=>d<1), JSON.stringify(check))
    await page.locator('#pick img').click()
    assert.equal(await page.evaluate(()=>window.count),1)
    assert.doesNotMatch(sent().join(' '), /EXCLUDED/)
    assert.equal(await page.locator('[data-qy-caption]').count(),3)
    await originalView()
    assert.equal(await page.locator(caption).count(),0)
    assert.equal(await page.locator('#pick').getAttribute('style'),null)
    await translatedView()
    assert.equal(await read('#pick'),'全选')
    await sleep(350)
    assert.equal(calls.length,1)
  })
  await fixture('CSS only filter expansion reveals new labels', doc('ja', `
    <form><button type="button" onclick="document.querySelector('fieldset').style.display='block'"><span>条件を追加</span></button>
    <fieldset style="display:none"><label id="late"><input type="checkbox" name="stock" value="one">在庫あり</label></fieldset></form>`), async () => {
    await phase('translated')
    assert.deepEqual(sent(),['条件を追加'])
    await page.locator('button').click()
    await waitText('#late','有货')
    assert.deepEqual(sent(),['条件を追加','在庫あり'])
  })
  const formData = selector => page.locator(selector).evaluate(form => [...new FormData(form)])
  await fixture('Stock filters translate without breaking radio selection or button events', doc('ja', `
    <form method="get"><table><tr><th><p>在庫状況</p></th><td>
      <label id="all"><input type="radio" name="stock" value="all" checked>すべて表示</label>
      <label id="available"><input type="radio" name="stock" value="yes">在庫あり</label>
    </td></tr></table><button type="button"><span>条件を追加</span></button></form>
    <script>
      window.events = []
      document.querySelector('#available input').addEventListener('change', () => events.push('stock'))
      document.querySelector('button').addEventListener('click', () => events.push('add'))
    </script>`), async () => {
    await phase('translated')
    assert.equal(await read('th p'), '库存情况')
    assert.equal(await read('#all'), '显示全部')
    assert.equal(await read('#available'), '有货')
    assert.equal(await read('button span'), '添加条件')
    assert.deepEqual(await formData('form'), [['stock', 'all']])
    await page.locator('#available').click()
    await page.locator('button').click()
    assert.deepEqual(await page.evaluate(() => window.events), ['stock', 'add'])
    await originalView()
    assert.equal(await read('#available'), '在庫あり')
    assert.equal(await page.locator('#available input').isChecked(), true)
    await translatedView()
    assert.equal(await read('#available'), '有货')
    assert.deepEqual(await formData('form'), [['stock', 'yes']])
    assert.equal(calls.length, 1)
  })
  await fixture('Product forms preserve comparison controls, links and cached translations', doc('ja', `
    <form name="f"><div class="unit">
      <a href="/products/winter"><h3>冬山ジャケット</h3></a>
      <input type="checkbox" name="compare" id="choice" value="item-314"><label for="choice">比較対象にする</label>
      <div class="description"><p><strong>価格</strong> ¥31,900（税込）</p><p>軽い生地が冷たい風を防ぎます。</p></div>
      <span data-private>PRIVATE customer note</span>
    </div></form>
    <script>
      window.changes = 0
      document.querySelector('#choice').addEventListener('change', () => window.changes++)
    </script>`), async () => {
    await phase('idle')
    await page.locator('label').click()
    await translatedView()
    assert.equal(await read('h3'), '冬季登山夹克')
    assert.equal(await read('label'), '加入对比')
    assert.equal(await read('.description p:first-child'), '价格 ¥31,900（含税）')
    assert.equal(await read('.description p:last-child'), '轻薄的面料能挡住寒风。')
    assert.equal(await page.locator('a').getAttribute('href'), '/products/winter')
    assert.equal(await page.locator('#choice').isChecked(), true)
    assert.deepEqual(await formData('form'), [['compare', 'item-314']])
    assert.equal(await read('[data-private]'), 'PRIVATE customer note')
    assert.doesNotMatch(sent().join(' '), /PRIVATE|item-314/)
    await originalView()
    assert.equal(await read('h3'), '冬山ジャケット')
    assert.equal(await read('.description p:first-child'), '価格 ¥31,900（税込）')
    await translatedView()
    assert.equal(await read('h3'), '冬季登山夹克')
    assert.equal(calls.length, 1)
    assert.equal(await page.locator('#choice').inputValue(), 'item-314')
    await page.locator('label').click()
    assert.deepEqual(await formData('form'), [])
    assert.equal(await page.evaluate(() => window.changes), 2)
  }, {auto:false})
  await fixture('Private forms and editable values stay local beside public text', doc('ja', `
    <p id="lead">${src.japanese}</p>
    <form><p>PRIVATE account</p><input type="password" value="fixture-secret"></form>
    <form><p>PRIVATE payment</p><input name="card" autocomplete="cc-number" value="fixture-card"></form>
    <form><p>PRIVATE contact</p><input type="email" value="person@example.test"><textarea>PRIVATE draft</textarea></form>
    <form data-private><p>PRIVATE profile</p><input type="checkbox" checked></form>`), async () => {
    await phase('translated')
    assert.equal(await read('#lead'), translate(src.japanese))
    assert.deepEqual(sent(), [src.japanese])
    assert.deepEqual(await page.locator('form p').allTextContents(),
      ['PRIVATE account', 'PRIVATE payment', 'PRIVATE contact', 'PRIVATE profile'])
    assert.deepEqual(await page.locator('input:not([type=checkbox]), textarea').evaluateAll(els => els.map(el => el.value)),
      ['fixture-secret', 'fixture-card', 'person@example.test', 'PRIVATE draft'])
  })
  for (const [name, settings] of [['Manual mode', {auto:false}], ['Site excluded', {blocked:[site]}]]) {
    await fixture(name + ' and manual override', doc(), async () => {
      await phase('idle')
      await sleep(250)
      assert.equal(await read('#lead'), src.body)
      assert.equal(calls.length, 0)
      await message('start')
      await phase('translated')
      assert.equal(await read('#lead'), translate(src.body))
    }, settings)
  }
  await fixture('Unconfigured extension stays idle', doc(), async () => {
    await phase('idle')
    assert.equal(calls.length, 0)
  }, {config:null})
  await fixture('Cancellation aborts the request and leaves original text', doc(), async () => {
    await waitFor(() => pending, Boolean, 'Held request')
    assert.equal((await state()).phase, 'translating')
    await message('restore')
    await phase('restored')
    await waitFor(() => pending.aborted, Boolean, 'Client request cancelled', 2500)
    pending.finish()
    await sleep(200)
    assert.equal(await read('#lead'), src.body)
    assert.equal((await state()).phase, 'restored')
  }, {}, 'hold')
  await fixture('Authentication failure remains private, then retry', doc(), async () => {
    const st = await phase('error')
    assert.match(st.error, /401|认证|密钥|API Key/i)
    assert.doesNotMatch(JSON.stringify(st), /fixture-token|leaked/)
    assert.equal(await read('#lead'), src.body)
    responseMode = 'normal'
    await message('start')
    await phase('translated')
    assert.equal(await read('#lead'), translate(src.body))
  }, {}, 'failure')
  await fixture('Malformed result rejected and original kept', doc(), async () => {
    const st = await phase('error')
    assert.ok(st.error)
    assert.equal(await read('#lead'), src.body)
  }, {}, 'invalid')
  await fixture('Model HTML returned as plain text', doc('en', '<p id="lead">' + src.unsafe + '</p>'), async () => {
    await phase('translated')
    assert.equal(await page.locator('#bad-node').count(), 0)
    assert.equal(await read('#lead'), translate(src.unsafe))
  })
  await fixture('Scroll into delayed page content', doc('en',
    '<p id="lead">' + src.body + '</p><p id="later" style="margin-top:8000px">' + src.added + '</p>'), async () => {
    await phase('translated')
    assert.equal(await read('#lead'), translate(src.body))
    assert.equal(sent().includes(src.added), false)
    await page.locator('#later').scrollIntoViewIfNeeded()
    await waitText('#later', translate(src.added))
    assert.equal(sent().filter(t => t === src.added).length, 1)
  })
  const pages = Array.from({length: 47}, (_, i) => src.body + ' Number ' + i + '.')
  const rows = pages.map(text => '<p style="margin:0">' + text + '</p>').join('')
  await fixture('Large batch split with no dropped nodes, restoration', doc('en', rows), async () => {
    const st = await phase('translated')
    assert.equal(st.done, pages.length)
    assert.ok(calls.length >= 2)
    assert.deepEqual(await page.locator('p').allTextContents(), pages.map(translate))
    await message('restore')
    assert.deepEqual(await page.locator('p').allTextContents(), pages)
  })
  const longText = pages.join(' ')
  await fixture('Very long paragraph retains all text across chunks', doc('en', '<p id="lead">' + longText + '</p>'), async () => {
    await phase('translated')
    assert.ok(calls.length >= 2)
    assert.equal((await read('#lead')).replaceAll('译文-', ''), longText)
    await message('restore')
    assert.equal(await read('#lead'), longText)
  })
  const huge = Array.from({length: 4}, () => longText).join(' ')
  await fixture('Excessively long paragraph needs manual translation', doc('en', '<p id="lead">' + huge + '</p>'), async () => {
    assert.match((await phase('error')).error, /超长/)
    assert.equal(calls.length, 0)
    await message('start')
    await phase('translated')
    assert.equal((await read('#lead')).replaceAll('译文-', ''), huge)
    await message('restore')
    assert.equal(await read('#lead'), huge)
  })
  const suffix = {scope:'suffix', domainSuffixes:['jp', 'example.test'], pathSuffixes:[]}
  const paths = {scope:'suffix', domainSuffixes:[], pathSuffixes:['.html', '.php', '/news/']}
  const either = {...suffix, pathSuffixes:paths.pathSuffixes}
  const both = {...either, matchMode:'all'}
  const empty = {...suffix, domainSuffixes:[]}
  await (await worker()).evaluate(() => chrome.storage.local.remove(['scope', 'domainSuffixes', 'pathSuffixes', 'matchMode']))
  for (const [name, target, automatic, settings = suffix] of [
    ['Legacy settings allow all sites', 'other.test/story', true, {}],
    ['All sites ignores saved suffixes', 'other.test/story', true, {...suffix, scope:'all'}],
    ['Exact domain', 'example.test/story', true],
    ['Nested subdomain', 'news.shop.example.test/story', true],
    ['Top-level domain', 'fictional-news.invalid.jp/story', true],
    ['Lookalike without a dot boundary', 'notexample.test/story', false],
    ['Different trailing domain', 'example.test.other.test/story', false],
    ['Suffix in query only', 'other.test/story?next=shop.example.test', false],
    ['Global pause overrides matching rule', 'example.test/story', false, {...suffix, auto:false}],
    ['Site pause overrides matching rule', 'shop.example.test/story', false, {...suffix, blocked:['shop.example.test']}],
    ['File extension ignores case, query and fragment', 'other.test/read/BOOK.HTmL?q=1#top', true, paths],
    ['Alternative file extension', 'other.test/read.php', true, paths],
    ['Trailing directory', 'other.test/en/News/', true, paths],
    ['Directory in the middle', 'other.test/news/story', false, paths],
    ['Extension before another suffix', 'other.test/read.html.bak', false, paths],
    ['Extension in query only', 'other.test/read?file=book.php', false, paths],
    ['Extension in fragment only', 'other.test/read#book.html', false, paths],
    ['Default accepts domain alone', 'shop.example.test/story', true, either],
    ['Default accepts path alone', 'other.test/story.php', true, either],
    ['Any allows a path match alone', 'other.test/story.php', true, {...either, matchMode:'any'}],
    ['Any rejects an unrelated URL', 'other.test/story', false, {...either, matchMode:'any'}],
    ['Empty any rules never opt in', 'example.test/story.html', false, {...empty, matchMode:'any'}],
    ['All requires matching domain', 'other.test/story.html', false, both],
    ['All requires matching path', 'shop.example.test/story', false, both],
    ['All accepts both matching', 'shop.example.test/story.html?src=home', true, both],
    ['Empty all rules never opt in', 'example.test/story.html', false, {...empty, matchMode:'all'}],
  ]) {
    await fixture('Suffix scope: ' + name, doc(), async () => {
      const st = await phase('idle', 'skipped', 'translated', 'error')
      if (automatic) {
        assert.equal(st.phase, 'translated')
      } else {
        assert.ok(['idle', 'skipped'].includes(st.phase), st.phase + ' ' + st.error)
        await sleep(300)
        assert.equal(calls.length, 0)
        assert.equal(await read('#lead'), src.body)
        await translatedView()
      }
      assert.equal(await read('#lead'), translate(src.body))
      assert.deepEqual(calls, [[src.body]])
    }, settings, 'normal', 'https://' + target)
  }
  await fixture('SPA rechecks the current pathname before sending changed text', doc(), async () => {
    const navigate = (path, text) => page.evaluate(({path, text}) => {
      history.pushState({}, '', path)
      document.querySelector('#lead').textContent = text
    }, {path, text})
    await phase('idle', 'skipped')
    assert.equal(calls.length, 0)
    await navigate('/story.html?x=1#head', src.changed)
    await waitText('#lead', translate(src.changed))
    assert.deepEqual(calls, [[src.changed]])
    await navigate('/private?file=story.php#story.html', src.added)
    await phase('idle', 'skipped', 'restored')
    await sleep(450)
    assert.equal(await read('#lead'), src.added)
    assert.deepEqual(calls, [[src.changed]])
  }, {...paths, matchMode:'any'}, 'normal', 'https://other.test/start')
  console.log(caseNo - failures + '/' + caseNo + ' cases passed')
  if (failures) process.exitCode = 1
} finally {
  await browser?.close()
  for (const server of [api, web]) {
    server.close()
    server.closeAllConnections()
  }
  await rm(tmp, {recursive:true, force:true})
}

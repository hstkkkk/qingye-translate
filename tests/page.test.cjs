const { JSDOM } = require('jsdom')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { setTimeout: wait } = require('node:timers/promises')
const src = readFileSync(__dirname+'/../QingYe/content.js', 'utf8')

function setup(t, html, { lang='en', config={}, guess=null, respond, setupWindow } = {}) {
  const { window: w } = new JSDOM('<!doctype html><html lang="'+lang+'"><body>'+html+'</body></html>',{ url:'https://test.example/', runScripts: 'outside-only' })
  t.after(()=>w.close())
  const messages = []
  const d=w.document
  const receivers = []
  w.chrome = {
    runtime: {
      id: "fixture",
      onMessage: { addListener: fun=>receivers.push(fun) },
      sendMessage: async m=>{
        messages.push(m)
        switch(m.type){
          case 'page:get': return { ok:true, configured:true, auto:true, blocked:false, ...config }
          case 'page:cancel': return { ok:true }
          case 'page:translate':
            if(respond) return await respond(m)
            return {ok:true, texts:m.texts.map(s=>'【'+s+'】')}
        }
        throw Error('bad')
      }
    },
    i18n: { detectLanguage: async sample => guess ?? ({ isReliable:false, languages:[] }) }
  }
  function command(name='status') {
    let response
    if(receivers.length!==1) throw Error('receiver count '+receivers.length)
    receivers[0]({type:'page:'+name},{},result=>{response=result})
    return response
  }
  function calls(){ return messages.filter(m=>m.type==='page:translate') }
  async function until(phase) {
    for(let i=0; i<100; ++i) {if(command().phase===phase) return command(); await wait(10)}
    assert.equal(command().phase,phase,'received '+JSON.stringify(command()))
  }
  setupWindow?.(w)
  w.eval(src)
  return { w, d, messages, calls, command, until }
}

test('preserve markup, skip sensitive values, restore, idempotent',async t=>{
 const { w,d,messages,command,calls,until }=setup(t,`
   <h1> Hello    </h1><div>Hello</div><p> Hi <em>Important</em> <a href="http://test.example/">News</a>!</p>
   <form><label>Private form</label><input value="hello"/></form>
   <textarea>private</textarea><code>code</code><pre>code</pre><kbd>Ctrl</kbd><samp>demo</samp>
   <div translate="no">private</div><div contenteditable>private</div><span role=textbox>private</span>
   <div class="notranslate">private</div><span hidden>hidden</span><span aria-hidden="true">hidden</span>
   <i style="display:none">hidden</i><i style="visibility:hidden">hidden</i>
   <p>mail@example.com</p><p>API key: testkey</p><p>sk-${'x'.repeat(16)}</p><p>https://test.example/a</p>
   <script>alert(123)</script><style>body{color:black}</style><p>12345678</p>
 `)
 w.eval(src)
 const before=d.body.innerHTML
 const anchor=d.querySelector('a')
 let clicks=0
 anchor.onclick=e=>{clicks++;e.preventDefault()}
 const translated=await until('translated')
 assert.equal(translated.total,5)
 assert.equal(translated.done,5)
 assert.equal(translated.canRestore,true)
 assert.equal(calls().length,1)
 assert.deepEqual(Array.from(calls()[0].texts),['Hello','Hi','Important','News'])
 assert.equal(calls()[0].manual,false)
 assert.equal(d.querySelector('h1').textContent,' 【Hello】    ')
 assert.equal(d.querySelector('p').textContent,' 【Hi】 【Important】 【News】!')
 assert.equal(anchor,d.querySelector('a'))
 anchor.click()
 assert.equal(clicks,1)
 assert.equal(command('restore').phase,'restored')
 assert.equal(d.body.innerHTML,before)
 assert.ok(messages.some(m=>m.type==='page:get'))
})

for(const [desc,lang,text,expected,skip] of [
 ['simplified','zh-CN','这是一个简体中文网页，欢迎大家阅读文章。','zh-CN',true],
 ['simplified no language','','这是普通汉语，欢迎阅读文章。','zh-CN',true],
 ['simplified wrong language','en','这是一个简单的中文网页，欢迎大家阅读文章。','zh-CN',true],
 ['traditional','zh-TW','這是一個正體中文的測試網站，歡迎使用。','zh-TW',false],
 ['traditional no language','','這是一個正體中文的測試網站，歡迎使用。','zh-TW',false],
 ['Japanese','ja','これは日本語のページです。こんにちは。','ja',false],
 ['Korean','','안녕하세요. 만나서 반가워요','ko',false],
 ['German','de','Test einer Übersetzung','de',false],
]){
 test(desc,async t=>{
   const {calls,command,until}=setup(t,'<p>'+text+'</p>',{lang})
   const r=await until(skip?'skipped':'translated')
   assert.equal(r.language,expected)
   assert.equal(calls().length,skip?0:1)
   if(skip){
     command('start')
     await until('translated')
     assert.equal(calls().length,1)
     assert.equal(calls()[0].manual,true)
   }
 })
}

test('manual mode, refresh, dynamic replacement and cache reuse',async t=>{
  const config={blocked:true}
  const { d, calls, command, until }=setup(t,'<p>About</p>',{config})
  await until('idle')
  assert.equal(calls().length,0)
  command('start')
  await until('translated')
  assert.equal(calls().length,1)
  assert.equal(calls()[0].manual,true)
  const p=d.createElement('p')
  p.textContent='About'
  d.body.append(p)
  await wait(320)
  assert.equal(p.textContent,'【About】')
  assert.equal(calls().length,1)
  p.firstChild.data='Updated'
  await wait(320)
  assert.equal(p.textContent,'【Updated】')
  assert.equal(calls().length,2)
  command('refresh')
  await until('idle')
  assert.equal(p.textContent,'Updated')
  config.blocked=false
  command('refresh')
  await until('translated')
  assert.equal(p.textContent,'【Updated】')
  p.firstChild.data='Already changed by site'
  command('restore')
  assert.equal(p.textContent,'Already changed by site')
})

test('cancel ignores stale result',async t=>{
  let complete
  const { d,messages,command,calls,until }=setup(t,'<p>About</p>',{
    respond:m=>new Promise(resolve=>{complete=()=>resolve({ok:true,texts:['关于']})})})
  await until('translating')
  assert.equal(command().canRestore,true)
  command('restore')
  assert.equal(messages.at(-1).type,'page:cancel')
  assert.equal(messages.at(-1).runId,calls()[0].runId)
  complete()
  await wait(40)
  assert.equal(d.body.textContent,'About')
  assert.equal(command().phase,'restored')
})

test('errors retain progress and allow restore',async t=>{
  let i=0
  const { d, command, until }=setup(t,Array.from({length:42},(_,i)=>'<span>item '+i+'</span>').join(''),{
    respond:async m=> {
      if(i++===0) return {ok:true,texts:m.texts.map(t=>'【'+t+'】')}
      await wait(5)
      return {ok:false,error:'API key error'}
    }
  })
  const before=d.body.innerHTML
  const r=await until('error')
  assert.equal(r.error,'API key error')
  assert.equal(r.done,30)
  assert.equal(r.canRestore,true)
  command('restore')
  assert.equal(d.body.innerHTML,before)
})

test('batch sizes, sentence chunks do not split surrogate pairs, exact restore',async t=>{
  const big='e'.repeat(2999)+'😀'+'b'.repeat(2800)+' '+'⚡'.repeat(10)+' world.  '+'f'.repeat(7000)
  const { d, calls, command, until }=setup(t,'<p>'+big+'</p>'+Array.from({length:70},(_,i)=>'<span>item '+i+'</span>').join(''))
  const before=d.body.innerHTML
  await until('translated')
  assert.equal(command().total,71)
  for(const { texts } of calls()){
    assert.ok(texts.every(s=>s.length<=4000 && s.isWellFormed()))
    assert.ok(texts.length<=30)
    assert.ok(texts.join('').length<=6000)
  }
  assert.equal(d.querySelector('p').textContent.replace(/[【】]/g,''),big)
  command('restore')
  assert.equal(d.body.innerHTML,before)
})

test('markup is never executed',async t=>{
  const evil='<img src=x onerror=alert(1)> $&'
  const { d, until }=setup(t,'<b>hello</b>',{respond:()=>({ok:true,texts:[evil]})})
  await until('translated')
  assert.equal(d.body.textContent,evil)
  assert.equal(d.querySelector('img'),null)
})

test('scroll lazy translation',async t=>{
  let y=0
  const { w,d, calls, until }=setup(t,'<p>First</p><h3>Next</h3>',{
    setupWindow:w=> { w.Range.prototype.getBoundingClientRect=function(){
      const top=(this.startContainer.data==='Next'?8000:0)-y
      return {width:200,height:100,top,bottom:top+100,left:0,right:200}
    }}
  })
  await until('translated')
  assert.equal(calls().length,1)
  assert.equal(d.querySelector('h3').textContent,'Next')
  y=8000
  w.dispatchEvent(new w.Event('scroll'))
  await wait(320)
  assert.equal(d.querySelector('h3').textContent,'【Next】')
})

test('do not overwrite a site update that occurs while a request is in flight',async t=>{
 let complete
 const { d,command,until }=setup(t,'<p>before</p>',{
   respond: m=> m.texts[0]==='before'?new Promise(resolve=>{complete=()=>resolve({ok:true,texts:['before-translated']})}):{ok:true,texts:['after-translated']}
 })
 await until('translating')
 d.querySelector('p').firstChild.data='after'
 complete()
 await wait(50)
 assert.equal(d.body.textContent,'after')
 await wait(300)
 assert.equal(d.body.textContent,'after-translated')
 command('restore')
 assert.equal(d.body.textContent,'after')
})

test('oversized automatic node requires a manual action to translate',async t=>{
 const text='Go to the news page. '.repeat(1500)
 const {d,calls,command,until}=setup(t,'<p>'+text+'</p><h1>Title</h1>')
 const st=await until('error')
 assert.match(st.error,/超长/)
 assert.equal(calls().length,1)
 assert.deepEqual(Array.from(calls()[0].texts),['Title'])
 assert.equal(d.querySelector('p').textContent,text)
 command('start')
 await until('translated')
 assert.ok(calls().length>1)
 assert.equal(d.querySelector('p').textContent.replace(/[【】]/g,''),text)
 command('restore')
 assert.equal(d.querySelector('p').textContent,text)
})

test('BFcache suspension cancels in-flight work and respects new policy on return',async t=>{
 const config={auto:true}
 let complete
 const {d,w,calls,messages,command,until}=setup(t,'<p>Article</p>',{config,respond:m=>new Promise(resolve=>{complete=()=>resolve({ok:true,texts:['文章']})})})
 await until('translating')
 w.dispatchEvent(new w.PageTransitionEvent('pagehide',{persisted:true}))
 assert.equal(messages.at(-1).type,'page:cancel')
 config.auto=false
 w.dispatchEvent(new w.PageTransitionEvent('pageshow',{persisted:true}))
 complete()
 await until('idle')
 await wait(20)
 assert.equal(calls().length,1)
 assert.equal(d.body.textContent,'Article')
 assert.equal(command().phase,'idle')
})

test('BFcache restoration uses cache for completed translations',async t=>{
 const {d,w,calls,command,until}=setup(t,'<p>Article</p>')
 await until('translated')
 w.dispatchEvent(new w.PageTransitionEvent('pagehide',{persisted:true}))
 w.dispatchEvent(new w.PageTransitionEvent('pageshow',{persisted:true}))
 await until('translated')
 assert.equal(calls().length,1)
 assert.equal(d.body.textContent,'【Article】')
 command('restore')
 assert.equal(d.body.textContent,'Article')
})

test('no full-page scans on a skipped page, detect again after SPA routing',async t=>{
 let samples=0
 const {w,d,command,calls,until}=setup(t,'<p>这是一篇简体中文文章，介绍有趣的行业现象。欢迎阅读本篇内容。</p><a>繁體中文</a>',{lang:'zh-CN'})
 await until('skipped')
 w.chrome.i18n.detectLanguage=async text=>{samples++;return {isReliable:true,languages:[{language:'en'}]}}
 w.dispatchEvent(new w.Event('scroll'))
 d.body.append(d.createElement('div'))
 await wait(350)
 assert.equal(samples,0)
 assert.equal(calls().length,0)
 w.history.pushState({},'', '/article')
 d.querySelector('p').textContent='Read the news on this website. You can read about the day\'s stories.'
 await until('translated')
 assert.equal(samples,1)
 assert.equal(calls().length,1)
 assert.equal(command().language,'en')
})

test('retry uses paid translations from successful batches',async t=>{
 let ready=false
 const {d,calls,command,until}=setup(t,Array.from({length:43},(_,i)=>'<p>item '+i+'</p>').join(''),{
   respond:async m=>{
     if(!ready && m.texts[0]==='item 30'){await wait(15);return {ok:false,error:'busy'}}
     return {ok:true,texts:m.texts.map(s=>'【'+s+'】')}
   }
 })
 const before=d.body.textContent
 await until('error')
 ready=true
 command('start')
 await until('translated')
 assert.equal(calls().length,3)
 assert.equal(calls().at(-1).texts.length,13)
 assert.equal(d.querySelector('p').textContent,'【item 0】')
 command('restore')
 assert.equal(d.body.textContent,before)
})

test('unconfigured startup does no page inspection or translation',async t=>{
 let samples=0
 const {calls,until}=setup(t,'<p>Private message</p>',{config:{configured:false},setupWindow:w=>{
   w.Range.prototype.getBoundingClientRect=()=>{samples++;return {width:50,height:10,left:0,right:50,top:0,bottom:10}}
 }})
 await until('idle')
 assert.equal(samples,0)
 assert.equal(calls().length,0)
})

test('original toggle reuses finished translation',async t=>{
  const {d,command,calls,until}=setup(t,'<p>Hello</p>')
  await until('translated')
  assert.equal(calls().length,1)
  assert.equal(command('restore').phase,'restored')
  assert.equal(d.body.textContent,'Hello')
  command('start')
  await until('translated')
  assert.equal(d.body.textContent,'【Hello】')
  assert.equal(calls().length,1,'toggle should not repeat the translation request')
})

test('manual toggle retains unchanged live nodes after the text cache fills',async t=>{
  const source=Array.from({length:1504},(_,i)=>'<span>term '+i+'</span>').join('')
  const {command,calls,until,d}=setup(t,source,{config:{auto:false}})
  await until('idle')
  command('start')
  await until('translated')
  const count = calls().length
  assert.ok(count>1)
  command('restore')
  command('start')
  await until('translated')
  assert.equal(calls().length,count)
  assert.equal(d.body.firstChild.textContent,'【term 0】')
})

test('cache follows text across DOM replacement and respects a new model',async t=>{
  const config={revision:'first'}
  const {command,calls,until,d}=setup(t,'<p>Hello</p><p>Good morning!</p>', {config})
  await until('translated')
  assert.equal(command('restore').hasCache,true)
  d.body.innerHTML='<b>Hello</b><p>New paragraph</p>'
  command('start')
  await until('translated')
  assert.equal(calls().length,2)
  assert.deepEqual(Array.from(calls()[1].texts),['New paragraph'])
  command('restore')
  config.revision='other'
  command('start')
  await until('translated')
  assert.equal(calls().length,3)
  assert.deepEqual(Array.from(calls()[2].texts),['Hello','New paragraph'])
  assert.equal(command('reset').hasCache,false)
  assert.equal(d.body.textContent,'HelloNew paragraph')
  command('start')
  await until('translated')
  assert.equal(calls().length,4)
})

test('catalog form text: matching visible paragraphs outside and inside form',async t=>{
  const {d,calls,until}=setup(t,'<p>検索結果</p><form name="f"><p>雪山用のジャケットです。</p></form>', {lang:'ja'})
  await until('translated')
  assert.equal(d.querySelector('body>p').textContent,'【検索結果】')
  assert.deepEqual(Array.from(calls()[0].texts),['検索結果','雪山用のジャケットです。'])
  assert.equal(d.querySelector('form p').textContent,'【雪山用のジャケットです。】')
})

test('catalog form text: no values or personal forms are translated',async t=>{
  const {w,d,command,calls,until}=setup(t,`
  <h1>Search results</h1>
  <form id="search" method="get">
     <input type="search" name="q" value="PRIVATE"><input type="hidden" name="id" value="PRIVATE">
     <table><tr><th><p>在庫状況</p></th><td><label><input type="radio" name="state" value="available" checked>在庫あり</label></td></tr></table>
     <button type="button"><span>条件を追加</span></button>
     <input type="submit" value="PRIVATE">
     <div data-private>PRIVATE</div>
  </form>
  <form id="catalog"><div><a href="/item"><h3>雪山用のジャケット</h3></a><label><input type="checkbox" name="list" value="PRIVATE" checked>比較対象にする</label><div class="description"><p><strong>価格</strong> ¥31,900（税込）</p><p>防水の生地です。</p></div></div></form>
  <form><input type="password"><label>PRIVATE password</label></form>
  <form><input autocomplete="cc-number"><p>PRIVATE card</p></form>
  <form><input type="email"><p>PRIVATE customer</p></form>
  <form><textarea>PRIVATE input</textarea><p>PRIVATE note</p></form>
  <form data-sensitive><label>PRIVATE billing</label></form>
  <form><input type="text" name="name" value="PRIVATE"><label>PRIVATE name</label></form>
  `,{lang:'ja'})
  const before=d.body.innerHTML
  const data=()=>Array.from(new w.FormData(d.querySelector('#search')))
  const formState=data()
  await until('translated')
  const sent=calls().flatMap(m=>Array.from(m.texts))
  assert.ok(!sent.some(s=>s.includes('PRIVATE')))
  for(const name of ['在庫状況','在庫あり','条件を追加','雪山用のジャケット','比較対象にする','価格','防水の生地です。']) assert.ok(sent.includes(name), name)
  assert.deepEqual(data(),formState)
  assert.equal(d.querySelector('input[type=checkbox]').checked,true)
  command('restore')
  assert.equal(d.body.innerHTML,before)
  command('start')
  await until('translated')
  assert.equal(calls().length,1)
})

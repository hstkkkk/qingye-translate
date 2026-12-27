import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matchesScope, parseScope, DEFAULT_SCOPE } from '../QingYe/scope.js'
test('full host labels, IDNs, case, ports and final DNS dots',()=>{
 const rules=parseScope({domainSuffixes:'.JP，*.Co.Uk; example.com、example.COM. 例子.测试'})
 assert.deepEqual(rules.domainSuffixes,['jp','co.uk','example.com','xn--fsqu00a.xn--0zwm56d'])
 for(const url of ['https://WWW.A.JP.:443/', 'http://example.com:8080', 'https://xyz.co.uk/', 'https://www.例子.测试']) assert.ok(matchesScope(url,rules),url)
 for(const url of ['https://notexample.com', 'https://example.com.other.site', 'https://shop.net/?q=.jp', 'https://fake.jp@site.org']) assert.ok(!matchesScope(url,rules),url)
})
test('path ignores query and hash, matches literal path segments and file extensions',()=>{
 const rules=parseScope({pathSuffixes:'html，*.php;.tar.gz /news/ /专栏'})
 for (const url of ['/foo.HTML?override=1#abc','/foo.PHP','/page.tar.gz','/a/news/','/专栏']) assert.ok(matchesScope('https://site.test'+url,rules),url)
 for (const url of ['/ahtml','/foo.html/','/?q=abc.php','#.html','/abcnews/']) assert.ok(!matchesScope('https://site.test'+url,rules),url)
})
test('any and all apply between populated groups only',()=>{
 const s=parseScope({domainSuffixes:'jp co.uk',pathSuffixes:'html php'})
 assert.ok(matchesScope('https://news.jp/reports',s))
 assert.ok(matchesScope('https://news.com/report.php',s))
 s.matchMode='all'
 assert.ok(!matchesScope('https://news.jp/reports',s))
 assert.ok(!matchesScope('https://news.com/report.php',s))
 assert.ok(matchesScope('https://news.co.uk/report.php',s))
 assert.ok(matchesScope('https://news.jp/reports',{...s,pathSuffixes:[]}))
})
test('reject ambiguous or empty suffixes, even when global auto is off',()=>{
 for(const domainSuffixes of ['', '*', '..com', 'https://x.com', 'site.com:8000', 'jp/path', 'jp?abc','123','@.jp']) assert.throws(()=>parseScope({domainSuffixes}))
 for(const pathSuffixes of ['.','/','.*','/foo?bar','/foo#bar','https://a.com','/foo/../x']) assert.throws(()=>parseScope({pathSuffixes}))
 assert.ok(!matchesScope('https://news.jp',{...DEFAULT_SCOPE,scope:'suffix'}))
 assert.ok(matchesScope('https://news.jp',DEFAULT_SCOPE))
 assert.ok(!matchesScope('chrome://extensions/',DEFAULT_SCOPE))
})

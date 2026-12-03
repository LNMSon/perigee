// Read-only release gate. Node >=22, frontend npm ci, Chromium + matching ChromeDriver.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile, readdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {execFileSync, spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {parseArgs} from 'node:util';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const contract = require('./src/types/contract.json');
const ajv = new (require('ajv'))();
const manifestShape = ajv.compile(contract.Manifest), bundleShape = ajv.compile(contract.BundleFiles);
const members = contract.BundleFiles.required;
export const names = ['manifest.json', ...members];
const sha = b => createHash('sha256').update(b).digest('hex');
const json = b => JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(b));
const deadline = () => AbortSignal.timeout(25000);
const loopback = url => ['127.0.0.1','localhost','[::1]'].includes(url.hostname);
function directory(input) {
  const url = new URL(input);
  assert(!url.username && !url.password && !url.search && !url.hash, 'expected a public directory URL');
  assert(url.protocol === 'https:' || (url.protocol === 'http:' && loopback(url)), 'HTTPS required outside loopback');
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url;
}

// Read the emitted tags, not the environment that was supposed to produce them.
export async function verifySharing(app, html) {
  const tags = [...html.matchAll(/<(link|meta)\b([^>]*)>/gi)].map(([,tag,raw]) => ({
    tag: tag.toLowerCase(),
    ...Object.fromEntries([...raw.matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/g)].map(([,k,,v])=>[k.toLowerCase(),v])),
  }));
  function value(tag, attr, key, field) {
    const found = tags.filter(t => t.tag === tag && t[attr] === key);
    assert.equal(found.length, 1, `expected one ${key}`);
    const url = new URL(found[0][field]);
    assert.equal(url.origin, app.origin, `${key} origin`);
    return url.href;
  }
  assert.equal(value('link','rel','canonical','href'),app.href,'canonical URL');
  assert.equal(value('meta','property','og:url','content'),app.href,'OG URL');
  const image = value('meta','property','og:image','content');
  assert.equal(value('meta','name','twitter:image','content'),image,'Twitter image');
  const res = await fetch(image,{redirect:'error',signal:deadline()});
  assert.equal(res.status,200,'image HTTP status');
  assert.match(res.headers.get('content-type') ?? '',/^image\/png(?:\s*;|$)/i,'image content type');
  const b = Buffer.from(await res.arrayBuffer());
  assert(b.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')),'PNG signature');
  assert(b.length >= 33 && b.readUInt32BE(8) === 13 && b.toString('ascii',12,16) === 'IHDR','PNG IHDR');
  assert.deepEqual([b.readUInt32BE(16),b.readUInt32BE(20)],[1200,630],'PNG dimensions');
  assert(b.equals(await readFile(new URL('../frontend/public/og-preview.png',import.meta.url))),'unexpected sharing artwork');
}

export async function verifyRelease(appInput, dataInput, artifactDir) {
  const app = directory(appInput), data = directory(dataInput);
  assert.notEqual(app.origin, data.origin, 'release rehearsal requires separate origins');
  const entries = await readdir(artifactDir, {withFileTypes: true});
  assert.deepEqual(entries.map(e => e.name).sort(), [...names].sort(), 'export must contain exactly the published tree');
  assert(entries.every(e => e.isFile()), 'export must contain regular files');
  execFileSync(process.env.PYTHON || 'python',['-c','from pathlib import Path; import sys; from pipeline.publish import verify; verify(Path(sys.argv[1]), True)',resolve(artifactDir)],{cwd:fileURLToPath(new URL('../',import.meta.url))});
  const docs = {};
  for (const name of names) {
    const url = new URL(name, data);
    const res = await fetch(url, {headers: {Origin: app.origin}, signal: deadline(), cache: 'no-store'});
    assert.equal(res.status, 200, `${url}: HTTP ${res.status}`);
    assert(['*',app.origin].includes(res.headers.get('access-control-allow-origin')), `${url}: missing or wrong CORS origin`);
    const bytes = Buffer.from(await res.arrayBuffer());
    assert(bytes.equals(await readFile(join(artifactDir, name))), `${name}: not the exact exported bytes`);
    const doc = json(bytes);
    if (name === 'manifest.json') {
      assert(manifestShape(doc.schema===2 ? {schema:1,files:doc.files} : doc), ajv.errorsText(manifestShape.errors));
    } else {
      const record = docs['manifest.json'].files[name];
      assert.equal(bytes.length, record.bytes, `${name}: byte length`);
      assert.equal(sha(bytes), record.sha256, `${name}: SHA-256`);
    }
    docs[name] = doc;
    console.log(`HTTP 200 ${name} bytes=${bytes.length} sha256=${sha(bytes)} ACAO=${res.headers.get('access-control-allow-origin')}`);
  }
  delete docs['manifest.json'];
  assert(bundleShape(docs), ajv.errorsText(bundleShape.errors));
  const snapshot = docs['snapshot.json'];
  assert.equal(snapshot.mode, 'operational');
  assert(snapshot.sources.every(s => s.status === 'verified' && Number.isFinite(Date.parse(s.clock))), 'invalid operational receipt');
  for (const source of ['cad', 'sentry']) assert(snapshot.sources.some(s => s.source === source), `missing ${source}`);
  const cad = snapshot.sources.find(s=>s.source==='cad');
  const saved = require('./public/bundle/snapshot.json').sources.find(s=>s.source==='cad');
  console.log(`${cad.sha256===saved.sha256?'RETAINED CAPTURE REPLAY':'SOURCED EDITION'}: CAD retrieved ${cad.clock}; this verifies transport, not current monitoring.`);
  // Archive bytes must match their own edition, never the operational edition.
  const archiveManifest = require('./public/archive/manifest.json');
  const archiveDocs = {};
  for(const name of names){
    const response=await fetch(new URL(`archive/${name}`,app),{signal:deadline(),cache:'no-store'});
    assert.equal(response.status,200,`archive/${name} HTTP status`);
    const bytes=Buffer.from(await response.arrayBuffer());
    if(name==='manifest.json') assert.deepEqual(json(bytes),archiveManifest,'unexpected historical manifest');
    else{
      assert.equal(bytes.length,archiveManifest.files[name].bytes);
      assert.equal(sha(bytes),archiveManifest.files[name].sha256,`archive/${name} digest`);
      archiveDocs[name]=json(bytes);
    }
  }
  assert(bundleShape(archiveDocs),ajv.errorsText(bundleShape.errors));
  assert.equal(archiveDocs['snapshot.json'].mode,'historical');
  assert.notEqual(archiveDocs['snapshot.json'].sources.find(s=>s.source==='cad').clock,cad.clock);
  const res = await fetch(app, {signal: deadline()});
  assert.equal(res.status, 200, `app HTTP ${res.status}`);
  assert.match(res.headers.get('content-type') ?? '', /text\/html/i);
  await verifySharing(app, await res.text());
  for (const [width,height] of [[1440,900], [390,844]]) await checkBrowser({app,data,snapshot,width,height,edition:'remote'});
}

// A fresh driver session (temporary Chromium profile) per navigation; observe actual draw calls,
// never create a context on an uninitialized canvas to make a rendering test pass.
export async function checkBrowser({app,data,snapshot,width = 1440,height = 900,edition, forbidden = [],archiveSnapshot}) {
  const proc = spawn(process.env.CHROMEDRIVER || 'chromedriver', ['--port=0'], {stdio:['ignore','pipe','inherit']});
  const exited = once(proc,'exit');
  let sessionUrl;
  try {
    const port = await new Promise((ok,fail) => {
      let log = '';
      const timer = setTimeout(() => fail(Error('ChromeDriver did not start')),10000);
      proc.once('error', e => { clearTimeout(timer); fail(e); });
      proc.stdout.on('data', chunk => {log += chunk; const match = /started successfully on port (\d+)/i.exec(log); if (match) {clearTimeout(timer); ok(match[1]);}});
    });
    const base = `http://127.0.0.1:${port}`;
    async function request(path, params) {
      const r = await fetch(base+path, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(params),signal:deadline()});
      const obj = await r.json();
      if (!r.ok) throw Error(`${path}: ${obj.value?.message || r.status}`);
      return obj.value;
    }
    const args = ['--headless','--disable-background-networking','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader'];
    if (loopback(app) && loopback(data)) args.push('--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1');
    const session = await request('/session',{capabilities:{alwaysMatch:{browserName:'chrome','goog:chromeOptions':{args,...(process.env.CHROMIUM_BIN ? {binary: process.env.CHROMIUM_BIN} : {})},'goog:loggingPrefs':{browser:'ALL'}}}});
    const path = `/session/${session.sessionId}`;
    sessionUrl = base+path;
    const send = (cmd,payload) => request(path+cmd,payload);
    const cdp = (cmd,params) => send('/goog/cdp/execute',{cmd,params});
    await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<600});
    await cdp('Page.addScriptToEvaluateOnNewDocument',{source:`
      window.__releaseDraws = new WeakSet();
      for (const type of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) if (type) {
        for (const name of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced']) {
          const original = type.prototype[name]; if (!original) continue;
          type.prototype[name] = function (...args) { const result = original.apply(this,args); if (args[name.startsWith('drawArrays') ? 2 : 1] > 0 && !this.isContextLost()) window.__releaseDraws.add(this.canvas); return result; };
        }
      }`});
    await send('/url',{url:app.href});
    const clock = snapshot.sources.find(s => s.source === 'cad').clock;
    let observation;
    for (const end = Date.now()+20000; Date.now()<end; await delay(120)) {
      observation = await send('/execute/sync',{script:`
        const main = document.querySelector('main'), canvases = [...document.querySelectorAll('canvas')];
        return {source: main?.dataset.source, text: document.body.innerText, clocks: [...document.querySelectorAll('time[datetime]')].filter(t => t.getClientRects().length && t.innerText.trim()).map(t=>t.dateTime),
          draws: canvases.filter(c=>window.__releaseDraws.has(c) && c.clientWidth && c.clientHeight).length, canvases: canvases.length,
          viewport:[innerWidth,innerHeight], overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,
          resources:performance.getEntriesByType('resource').map(e=>e.name)};`,args:[]});
      if (edition === 'unavailable' ? /evidence unavailable/i.test(observation.text) : observation.source === edition && observation.clocks.includes(clock) && (edition !== 'remote' || observation.draws)) break;
    }
    const o = observation;
    assert.deepEqual(o.viewport,[width,height]); assert(o.overflow <= 0, `horizontal overflow: ${o.overflow}px`);
    const requested = new Set(o.resources);
    const display = names.filter(n=>n!=='risk_history.json');
    if (edition === 'remote') for (const n of display) assert(requested.has(new URL(n,data).href), `browser did not fetch remote ${n}`);
    else assert(requested.has(new URL('manifest.json',data).href),'missing remote manifest attempt');
    assert(![data,new URL('archive/',app)].some(base=>requested.has(new URL('risk_history.json',base).href)),'cold browser downloaded publisher history');
    assert(!o.resources.some(u => /^(?:https?:\/\/)(?:[^/]+\.)?jpl\.nasa\.gov\//i.test(u)), 'browser requested upstream JPL');
    assert(!o.resources.some(u => u.startsWith(new URL('bundle/',app).href)), 'configured build used local capture');
    if (edition === 'unavailable') {
      assert.equal(o.source,'unavailable'); assert.match(o.text,/evidence unavailable/i); assert.equal(o.canvases,0,'unavailable must not render evidence canvases');
      for (const des of forbidden) assert(!o.text.includes(des), `unavailable displayed ${des}`);
      assert(!o.clocks.includes(clock));
    } else {
      assert.equal(o.source,edition, `wrong edition; page: ${o.text.slice(0,400)}`);
      assert(o.clocks.includes(clock),`exact CAD clock missing: ${clock}`);
      if (snapshot.encounters.length) assert(snapshot.encounters.some(e=>o.text.includes(e.des)), 'no sourced designation visible');
      if (edition === 'remote') {
        assert(o.draws>0,'no visible canvas issued a WebGL draw');
        assert(!o.resources.some(u=>u.startsWith(new URL('archive/',app).href)),'unexpected archive load');
        assert.doesNotMatch(o.text,/showing (?:the )?(?:independently )?dated historical archive instead/i);
      } else assert.match(o.text,/showing (?:the )?(?:independently )?dated historical archive instead/i);
    }
    if (edition === 'archive') for (const n of display) assert(requested.has(new URL(`archive/${n}`,app).href),`fallback did not fetch archive/${n}`);
    if (edition === 'unavailable') assert(requested.has(new URL('archive/manifest.json',app).href),'missing fallback manifest');
    if (archiveSnapshot && edition === 'unavailable') assert(!o.clocks.includes(archiveSnapshot.sources.find(s=>s.source==='cad').clock));
    const errors = (await send('/log',{type:'browser'})).filter(e=>e.level==='SEVERE');
    assert.deepEqual(errors,[], 'console errors: '+JSON.stringify(errors));
    console.log(`${width}x${height} ${edition} CAD=${edition==='unavailable'?'none':clock} WebGL=${o.draws} overflow=${o.overflow} severe=0`);
  } finally {
    try { if (sessionUrl) await fetch(sessionUrl,{method:'DELETE',signal:deadline()}); }
    finally { proc.kill(); await exited; }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const {values} = parseArgs({options:Object.fromEntries(['app-url','data-base-url','artifact-dir'].map(k=>[k,{type:'string'}]))});
  if (!values['app-url'] || !values['data-base-url'] || !values['artifact-dir']) throw Error('Usage: node scripts/verify_public_deploy.mjs --app-url URL --data-base-url URL --artifact-dir EXACT_EXPORTED_TREE');
  await verifyRelease(values['app-url'],values['data-base-url'],values['artifact-dir']);
}

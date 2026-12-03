"""Cold local Chromium evidence, using the deep audit's first-fold definitions.

Build each dist with VITE_LIVE_DATA_BASE_URL=http://127.0.0.1:18732/ and
VITE_PUBLIC_ORIGIN=https://perigee-7t3.pages.dev. Then, from the repository:
python scripts/peak_acceptance.py --dist /path/to/candidate --before /path/to/baseline \
    --feed /tmp/perigee-deep-99/export --out /tmp/perigee-peak-acceptance/final
Use --baseline-only to measure an original build without requiring a tour.
No servers beyond loopback are needed or allowed. Requires requests and chromedriver.
"""
import argparse
import base64
import concurrent.futures
import datetime
import fnmatch
import gzip
import hashlib
import json
import mimetypes
import re
import subprocess
import tempfile
import threading
import time
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit, unquote

import requests

VIEWS = ('radar', 'triage', 'watchlist', 'orbit-lab')
SIZES = ((1440, 900), (390, 844))
PIN = 'dff8b51b90e5eec8ae698f491b9084118ea6193cc64c7ceb0a75f1c1821abd87'
# Keep selectors, clipping (including ancestor overflow), word segmentation and units identical to probe.py.
MEASURE = r'''const sel=s=>[...document.querySelectorAll(s)],clip=(r,e)=>{
 let l=Math.max(0,r.left),t=Math.max(0,r.top),rr=Math.min(innerWidth,r.right),b=Math.min(innerHeight,r.bottom);
 for(let a=e.parentElement;a;a=a.parentElement){let s=getComputedStyle(a),q=a.getBoundingClientRect();
 if(/hidden|auto|scroll|clip/.test(s.overflowX)){l=Math.max(l,q.left);rr=Math.min(rr,q.right)}
 if(/hidden|auto|scroll|clip/.test(s.overflowY)){t=Math.max(t,q.top);b=Math.min(b,q.bottom)}}return rr>l&&b>t},visible=e=>clip(e.getBoundingClientRect(),e)&&e.checkVisibility();
 let words=[];const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);while(w.nextNode()){const n=w.currentNode;if(!n.textContent.trim()||!n.parentElement.checkVisibility())continue;
 for(const m of n.textContent.matchAll(/\S+/g)){const r=document.createRange();r.setStart(n,m.index);r.setEnd(n,m.index+m[0].length);if([...r.getClientRects()].some(x=>clip(x,n.parentElement)))words.push(m[0]);}}
 const controls=sel('button,input,select,summary,a[href],[tabindex="0"]').filter(visible), headings=sel('h1,h2,h3,h4').filter(visible);
 return {utc:new Date().toISOString(),pageErrors:window.err,title:document.title,manifest:!!document.querySelector('link[rel=manifest]'),words:words.length,text:words.join(' '),sections:sel('section,article,aside,nav,header').filter(visible).map(e=>[e.tagName,e.className]),badges:sel('[class*="badge"],[class*="chip"],[class*="pill"],[class*="eyebrow"],[class*="kicker"],.tier,.coverage,.rs-corner,.tw-rule>span,.source-tail').filter(visible).map(e=>e.textContent),headings:headings.map(e=>e.textContent),controls:controls.map(e=>[e.tagName,e.getAttribute('aria-label')||e.textContent.trim().slice(0,45),Math.round(e.getBoundingClientRect().width),Math.round(e.getBoundingClientRect().height)]),mode:document.querySelector('main')?.dataset.source,body:document.body.innerText,overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,viewport:[innerWidth,innerHeight],draws:window.count,gpu:window.gpu,focus:document.activeElement.tagName};'''
INSTRUMENT = '''window.err=[];addEventListener('error',e=>{if(e.message)err.push(e.message)});addEventListener('unhandledrejection',e=>err.push(String(e.reason)));window.count=0;for(const C of [WebGLRenderingContext,WebGL2RenderingContext])for(const n of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced']){const f=C.prototype[n];if(f)C.prototype[n]=function(...a){window.count++;if(!window.gpu){let e=this.getExtension('WEBGL_debug_renderer_info');window.gpu=e&&this.getParameter(e.UNMASKED_RENDERER_WEBGL)}return f.apply(this,a)}}'''


def require(ok, message):
    if not ok:
        raise ValueError(message)


def save(path, data):
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + '\n')


def validate_feed(folder):
    manifest = (folder/'manifest.json').read_bytes()
    require(hashlib.sha256(manifest).hexdigest() == PIN, 'Not the audited feed manifest')
    files = json.loads(manifest)['files']
    require({p.name for p in folder.iterdir()} == {*files, 'manifest.json'}, 'Unexpected feed directory membership')
    for name, receipt in files.items():
        data = (folder/name).read_bytes()
        require(len(data) == receipt['bytes'] and hashlib.sha256(data).hexdigest() == receipt['sha256'], name)


@contextmanager
def serve(folder, port, feed_origin=None):
    folder = folder.resolve()
    rules = []
    if feed_origin:
        for line in (folder/'_headers').read_text().replace('https://raw.githubusercontent.com', feed_origin).splitlines():
            if line.startswith('/'):
                rules.append((line.strip(), {}))
            elif line.strip() and not line.lstrip().startswith('#'):
                k, v = line.strip().split(':', 1); rules[-1][1][k] = v.strip()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            path = unquote(urlsplit(self.path).path)
            file = (folder/path.lstrip('/')/('index.html' if path.endswith('/') else '')).resolve()
            if not file.is_relative_to(folder) or not file.is_file():
                self.send_error(404); return
            body = file.read_bytes()
            mime = mimetypes.guess_type(file.name)[0] or 'application/octet-stream'
            self.send_response(200); self.send_header('Content-Type', mime)
            if not feed_origin:
                self.send_header('Access-Control-Allow-Origin', '*')
            headers = {}
            for glob, entries in rules:
                if fnmatch.fnmatchcase(path, glob): headers.update(entries)
            for k, v in headers.items(): self.send_header(k, v)
            if file.suffix in {'.json','.geojson','.js','.css','.html','.svg'} and 'gzip' in self.headers.get('Accept-Encoding',''):
                body = gzip.compress(body, mtime=0, compresslevel=9); self.send_header('Content-Encoding','gzip')
            self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)

    with ThreadingHTTPServer(('127.0.0.1', port), Handler) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
        try: yield f'http://127.0.0.1:{server.server_port}'
        finally: server.shutdown(); thread.join()


class Session:
    def __init__(self, url, http): self.url, self.http = url, http

    def cmd(self, path, payload):
        response = self.http.post(self.url+path, json=payload, timeout=40)
        require(response.ok, f'{path}: {response.text[:1500]}'); return response.json()['value']

    def js(self, script, *args): return self.cmd('/execute/sync', {'script':script, 'args':list(args)})

    def cdp(self, cmd, **params): return self.cmd('/goog/cdp/execute', dict(cmd=cmd, params=params))

    def wait(self, js, message):
        end = time.monotonic() + 12
        while time.monotonic() < end:
            if self.js('return '+js): return
            time.sleep(.1)
        raise ValueError(message)

    def shot(self, path):
        response = self.http.get(self.url+'/screenshot', timeout=30); response.raise_for_status()
        path.write_bytes(base64.b64decode(response.json()['value']))

    def diagnostics(self, app, feed):
        console = self.cmd('/log', {'type':'browser'})
        events = [json.loads(row['message'])['message'] for row in self.cmd('/log', {'type':'performance'})]
        requested, responses, finishes, failed = {}, {}, {}, []
        for e in events:
            p = e['params']; i = p.get('requestId'); method = e['method']
            if method == 'Network.requestWillBeSent': requested[i] = p['request']['url']
            elif method == 'Network.responseReceived': responses[i] = p['response']
            elif method == 'Network.loadingFinished': finishes[i] = p['encodedDataLength']
            elif method == 'Network.loadingFailed': failed.append((i,p['errorText']))
        scoped = {i:r for i,r in responses.items() if r['url'].startswith((app+'/',feed+'/'))}
        http = [[r['url'],r['status'],r['headers'].get('Content-Encoding'),finishes.get(i)] for i,r in scoped.items()]
        external = [u for u in requested.values() if u.startswith(('http:','https:')) and not u.startswith((app+'/',feed+'/'))]
        return dict(console=console, pageErrors=self.js('return window.err'), http=http, scopedWireBytes=sum(finishes.get(i,0) for i in scoped),
                    failed=[(requested.get(i),msg) for i,msg in failed if requested.get(i,'').startswith(('http:','https:'))],external=external)


@contextmanager
def browser(out, width, height):
    with tempfile.TemporaryDirectory(dir=out) as profile, requests.Session() as http:
        http.trust_env = False
        p = subprocess.Popen(['chromedriver','--port=0'], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
        try:
            for line in p.stdout:
                if m := re.search(r'started successfully on port (\d+)', line): break
            else: raise RuntimeError('chromedriver did not start')
            driver = Session('http://127.0.0.1:'+m[1], http)
            caps = {'goog:chromeOptions':{'args':['--headless','--disable-dev-shm-usage','--disable-background-networking',
                    '--use-angle=swiftshader','--enable-unsafe-swiftshader','--user-data-dir='+profile,
                    '--proxy-server=http://127.0.0.1:1','--proxy-bypass-list=127.0.0.1;localhost',
                    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost']},'goog:loggingPrefs':{'browser':'ALL','performance':'ALL'}}
            session = driver.cmd('/session', {'capabilities':{'alwaysMatch':caps}})
            s = Session(driver.url+'/session/'+session['sessionId'], http)
            try:
                s.cdp('Emulation.setDeviceMetricsOverride',width=width,height=height,deviceScaleFactor=1,mobile=width<600)
                s.cdp('Emulation.setTouchEmulationEnabled',enabled=width<600)
                s.cdp('Page.addScriptToEvaluateOnNewDocument',source=INSTRUMENT)
                yield s, session['capabilities']['browserVersion']
            finally: http.delete(s.url, timeout=20)
        finally: p.terminate(); p.wait(timeout=10)


def failures(d):
    return ([f'HTTP {r}' for r in d['http'] if r[1]>=400 or r[3] is None] +
            [str(v) for k in ['external','failed','pageErrors'] for v in d[k]] +
            [e['message'] for e in d['console'] if e['level']=='SEVERE'])


def cold(out, app, feed, view, width, height):
    name = f'{view}-{width}'; issues=[]
    with browser(out,width,height) as (s,version):
        s.cmd('/url', {'url':f'{app}/?view={view}'})
        try:
            ready = "document.querySelector('main')?.dataset.source==='remote'"
            s.wait(ready+(' && window.count>0' if view in ('radar','orbit-lab') else ''),'Remote capture / renderer did not settle')
        except ValueError as e: issues.append(str(e))
        time.sleep(.7); data=s.js(MEASURE); time.sleep(.4); data['idleDrawDelta']=s.js('return window.count')-data['draws']
        data['hitTargets']=s.js('''return [...document.querySelectorAll('button,select,summary,[role="button"]')].filter(e=>e.checkVisibility()).map(e=>{
          const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
          return {label:(e.getAttribute('aria-label')||e.textContent).trim().slice(0,80),width:r.width,height:r.height,
            disabled:!!e.disabled,centerInViewport:x>=0&&x<innerWidth&&y>=0&&y<innerHeight,centerHit:e.contains(document.elementFromPoint(x,y))};
        }).filter(e=>e.centerInViewport)''')
        s.shot(out/(name+'.png')); data.update(s.diagnostics(app,feed)); issues+=failures(data)
        if data['overflow'] or data['viewport'] != [width,height]: issues.append('Unexpected viewport dimensions or horizontal overflow')
        if not any(r[0] == feed+'/manifest.json' for r in data['http']): issues.append('No separate-origin manifest')
        data.update(browserVersion=version, issues=issues); save(out/(name+'.json'),data)
        summary={k:len(data[k]) for k in ('sections','badges','headings','controls','http','console','failed','pageErrors')}
        return name,dict(**summary, **{k:data[k] for k in ('words','overflow','draws','idleDrawDelta','scopedWireBytes','issues')})


TOUR = "document.querySelector('[aria-label=\"Guided tour\"]:not(button)')"

def interact(s, label, mobile, events, scope=None):
    # Resolve the native button, hit-test its screen center and send a real CDP touch/mouse click.
    hit = s.js('''const root=arguments[1]?document.querySelector(arguments[1]):document;
    const e=[...(root?.querySelectorAll('button')||[])].find(b=>(b.getAttribute('aria-label')||b.textContent).trim().toLowerCase()===arguments[0].toLowerCase());
    if(!e||e.disabled)return null;e.scrollIntoView({block:'nearest',behavior:'instant'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
    return {x,y,width:r.width,height:r.height,hit:e.contains(document.elementFromPoint(x,y))}''',label,scope)
    events.append(dict(action=label,hit=hit)); require(hit and hit['hit'],f'Button {label} not hittable: {hit}')
    if mobile: require(min(hit['width'],hit['height'])>=44,f'{label} below 44px touch target: {hit}')
    pos={k:hit[k] for k in ('x','y')}
    if mobile:
        s.cdp('Input.dispatchTouchEvent',type='touchStart',touchPoints=[pos]); s.cdp('Input.dispatchTouchEvent',type='touchEnd',touchPoints=[])
    else:
        for kind in ('mousePressed','mouseReleased'): s.cdp('Input.dispatchMouseEvent',type=kind,button='left',clickCount=1,**pos)


def tour(out, app, feed, width, height, rows):
    events=[]; issues=[]; name=f'tour-{width}'; mobile=width<600
    targets=[next(r for r in rows if r['des']=='2026 WZ4'),max(rows,key=lambda r:r['ai']['percentile'])]
    with browser(out,width,height) as (s,_):
        try:
            s.cmd('/url',{'url':app+'/?view=radar'}); s.wait("document.querySelector('main')?.dataset.source==='remote'",'Tour did not load remote capture')
            require(not s.js('return !!'+TOUR),'Tour opened automatically'); interact(s,'Guided tour',mobile,events)
            for n,idx in enumerate((0,1,0,1,2,3)):
                if n: interact(s,'Back' if n==2 else 'Next',mobile,events,'aside[aria-label="Guided tour"]')
                s.wait(f"{TOUR}?.querySelector('small')?.textContent.includes('{idx+1} / 4') && document.activeElement==={TOUR}?.querySelector('h2')",'Wrong tour step or lost heading focus')
                expected_target=targets[idx]['id'] if idx<2 else None
                proof=s.js('''const box=document.querySelector('aside[aria-label="Guided tour"]'),p=new URLSearchParams(location.search);
                return {view:p.get('view'),target:p.get('target'),copy:box.innerText,heading:document.activeElement.textContent,
                backDisabled:[...box.querySelectorAll('button')].find(b=>b.textContent==='Back')?.disabled,
                hasNext:[...box.querySelectorAll('button')].some(b=>b.textContent==='Next'),
                selected:document.querySelector('[data-testid="triage-entry"][aria-pressed="true"] b')?.textContent};''')
                events.append(proof); require(proof['view']==VIEWS[idx] and proof['backDisabled']==(idx==0) and proof['hasNext']==(idx<3),'Route or tour boundaries incorrect')
                if expected_target:
                    require(proof['target']==expected_target and targets[idx]['des'] in proof['copy'],f'Incorrect stop {idx+1} target: {proof}')
                if idx==1: require(proof['selected']==targets[1]['des'],'Triage did not select rare object')
                if idx==2: require('Sentry' in proof['copy'],'Watchlist horizon missing')
                if idx==3: require('2024' in proof['copy'] and 'GY3' in proof['copy'],'Historical target missing')
                if idx in (0,3):
                    s.wait("!!document.querySelector('.rs-stage-foot span:last-child')",'No playback readout'); readout="document.querySelector('.rs-stage-foot span:last-child')?.textContent"
                    first=s.js('return '+readout); time.sleep(1.4)
                    require(s.js('return '+readout)==first and s.js('return document.activeElement.textContent')==proof['heading'],'Auto-advance/playback or focus drift during 1.4s idle')
                    events.append(dict(idleSeconds=1.4,stationarySample=first))
            interact(s,'Exit tour',mobile,events,'aside[aria-label="Guided tour"]')
            restored=f"!{TOUR} && document.activeElement.matches('button') && /guided tour/i.test(document.activeElement.textContent)"
            s.wait(restored,'Exit did not restore launcher focus'); interact(s,'Guided tour',mobile,events)
            s.wait(f"document.activeElement==={TOUR}?.querySelector('h2')",'Relaunch failed')
            for kind in ('keyDown','keyUp'): s.cdp('Input.dispatchKeyEvent',type=kind,key='Escape',code='Escape',windowsVirtualKeyCode=27)
            s.wait(restored,'Escape did not restore launcher focus'); events.append(dict(exitAndEscapeRestoredFocus=True))
        except (ValueError,RuntimeError) as exc: issues.append(str(exc))
        s.shot(out/(name+'.png')); data=s.diagnostics(app,feed); issues+=failures(data)
        save(out/(name+'.json'),dict(events=events,issues=issues,**data)); return issues


def audit(dist, out, feed, port, rows, with_tour):
    out.mkdir(parents=True, exist_ok=False)
    disk={}
    for p in sorted(dist.rglob('*')):
        if p.is_file():
            data=p.read_bytes(); disk[str(p.relative_to(dist))]=[len(data),len(gzip.compress(data,mtime=0,compresslevel=9))]
    total=[sum(row[i] for row in disk.values()) for i in (0,1)]
    save(out/'disk.json',dict(rawGzip9PerMember=disk,total=total))
    with serve(dist,port,feed) as app, concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        jobs=[pool.submit(cold,out,app,feed,v,w,h) for w,h in SIZES for v in VIEWS]
        cold_results=dict(j.result() for j in jobs)
        tours={str(w):tour(out,app,feed,w,h,rows) for w,h in SIZES} if with_tour else {}
    return dict(diskFiles=len(disk),diskRawGzip9=total,routes=cold_results,tourIssues=tours)


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--dist',type=Path,required=True);p.add_argument('--before',type=Path);p.add_argument('--feed',type=Path,required=True);p.add_argument('--out',type=Path,required=True);p.add_argument('--feed-port',type=int,default=18732);p.add_argument('--app-port',type=int,default=18731);p.add_argument('--baseline-only',action='store_true');a=p.parse_args()
    validate_feed(a.feed); a.out.mkdir(parents=True, exist_ok=True)
    rows=json.loads((a.feed/'snapshot.json').read_text())['encounters']; result={}
    with serve(a.feed,a.feed_port) as feed:
        if a.before: result['before']=audit(a.before,a.out/'before',feed,a.app_port,rows,False)
        label='baseline' if a.baseline_only else 'after'; result[label]=audit(a.dist,a.out/label,feed,a.app_port,rows,not a.baseline_only)
    if a.before:
        result['deltaAfterMinusBefore']={k:{m:v-result['before']['routes'][k][m] for m,v in x.items() if isinstance(v,(int,float))} for k,x in result[label]['routes'].items()}
    save(a.out/'summary.json',result); print(json.dumps(result,indent=2)); return int(any(r['issues'] for x in result.values() if 'routes' in x for r in x['routes'].values()) or any(result[label]['tourIssues'].values()))


if __name__=='__main__': raise SystemExit(main())

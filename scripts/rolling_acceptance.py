"""Offline transition rehearsal. Requires retained collector cache; no upstream transport."""
import argparse, hashlib, json, shutil, sys, time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlencode
from unittest.mock import patch
from peak_acceptance import browser, serve, save
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from pipeline import ingest
from pipeline.config import ROOT, digest, encoded
from pipeline.publish import seal, verify


def build(out, previous, drop):
    class Clock(datetime):
        @classmethod
        def now(cls, tz=None): return cls(2026, 12, 3, 2, tzinfo=timezone.utc)

    class Cached:
        def __init__(self, cache): self.cache = cache
        def get(self, source, params):
            url = ('https://ssd.jpl.nasa.gov/api/' if source=='horizons' else 'https://ssd-api.jpl.nasa.gov/')+source+'.api'+('?' + urlencode(sorted(params.items())) if params else '')
            path = self.cache/digest(url.encode())
            meta = json.loads(path.with_suffix('.json').read_bytes()); body = path.with_suffix('.body').read_bytes()
            assert digest(body)==meta['sha256'] and meta['url']==url
            data = json.loads(body)
            if source=='cad':
                del data['data'][-drop:]; data['count']=len(data['data']); body=json.dumps(data).encode(); meta['sha256']=digest(body)
            meta['retrieved_utc']=(datetime.fromisoformat(meta['retrieved_utc'])+timedelta(hours=drop)).isoformat()
            return data,meta,body
    with patch.object(ingest,'Client',Cached),patch.object(ingest,'datetime',Clock): ingest.build(out, previous/'risk_history.json')
    seal(out); verify(out,True)


def main():
    p=argparse.ArgumentParser(description=__doc__); p.add_argument('dist',type=Path); p.add_argument('out',type=Path); p.add_argument('--port',type=int,default=18732); a=p.parse_args(); a.out.mkdir(parents=True)
    legacy=ROOT/'frontend/public/bundle'; feed=a.out/'served'; shutil.copytree(legacy,feed)
    dist=a.out/'dist'; shutil.copytree(a.dist,dist)
    previous=legacy
    for drop in (1,2):
        dest=a.out/f'edition-{drop}'; build(dest,previous,drop); previous=dest
    results={}
    with serve(feed,a.port) as f,serve(dist,0,f) as app,browser(a.out,390,844) as (s,_):
        s.cdp('Network.enable'); s.cdp('Network.setCacheDisabled',cacheDisabled=True)
        def visit(key,expected,route='triage'):
            s.cmd('/url',{'url':app+'/?view='+route}); s.wait(f"document.querySelector('main')?.dataset.source==='{expected}'",key)
            s.wait("!document.querySelector('.tw-map-panel') || !!document.querySelector('.tw-reticle') || document.querySelector('.tw-map-panel').innerText.includes('No verified') || document.querySelector('.tw-map-panel summary')?.innerText.includes('No verified')",'map not settled')
            d=s.js("return {mode:document.querySelector('main').dataset.source, clock:document.querySelector('.source-bar time')?.dateTime, ids:[...document.querySelectorAll('[data-testid=triage-entry]')].map(e=>e.textContent), map:document.querySelectorAll('.tw-reticle').length,factors:document.querySelectorAll('.tw-factor').length,history:performance.getEntriesByType('resource').some(e=>e.name.endsWith('/risk_history.json'))}")
            assert not d['history'];results[key]=d;return d
        def install(folder): shutil.copytree(folder,feed,dirs_exist_ok=True)
        def change(name,mutate,refresh_ledger=False):
            m=json.loads((feed/'manifest.json').read_bytes()); doc=json.loads((feed/name).read_bytes());mutate(doc);b=encoded(doc);(feed/name).write_bytes(b);m['files'][name]={'sha256':digest(b),'bytes':len(b)}
            if refresh_ledger: m['display']['publication']=digest(''.join(f"{n}:{v['bytes']}:{v['sha256']}\n" for n,v in sorted(m['files'].items())).encode())
            (feed/'manifest.json').write_bytes(encoded(m))
        for i,folder in enumerate((legacy,a.out/'edition-1',a.out/'edition-2')):
            install(folder);d=visit('edition-'+str(i),'remote');snap=json.loads((folder/'snapshot.json').read_bytes()); rows=snap['encounters'];assert len(d['ids'])==len(rows)==22-i and all(any(row['des'] in text for text in d['ids']) for row in rows);assert d['clock']==next(v['clock'] for v in snap['sources'] if v['source']=='cad');assert d['factors']==5 and d['map']==(0 if i else 22)
        shutil.copy(legacy/'snapshot.json',feed);visit('mixed','archive');install(previous)
        change('ai_model_report.json',lambda v:v['scoring'].update(sha256='0'*64),True);visit('rehashed-report','archive')
        try: verify(feed,True)
        except ValueError: pass
        else: raise AssertionError('publisher accepted wrong model')
        install(previous);change('snapshot.json',lambda v:v['encounters'][0]['priority'].update(total=0),True);visit('rehashed-priority','archive')
        install(previous);(feed/'risk_history.json').write_text('{}');visit('unread-damaged-history','remote')
        try: verify(feed,True)
        except ValueError: pass
        else: raise AssertionError('publisher accepted damaged history')
        install(legacy)
        for w,h in ((390,844),(1440,900)):
            s.cdp('Emulation.setDeviceMetricsOverride',width=w,height=h,deviceScaleFactor=1,mobile=w<600)
            for view in ('radar','orbit-lab','triage','watchlist'):
                visit(f'{view}-{w}','remote',view)
                if view=='radar':
                    s.wait("!!document.querySelector('.rs-stage canvas')",'stage'); results[f'geometry-{w}']=s.js("let r=document.querySelector('.rs-stage canvas').getBoundingClientRect(),o=document.querySelector('.target-readout').getBoundingClientRect(),area=innerWidth*innerHeight,visible=r.width*Math.max(0,Math.min(innerHeight,r.bottom)-Math.max(0,r.top));return {width:r.width,height:r.height,stage:visible/area,netStage:(visible-o.width*o.height)/area,readout:o.width*o.height/area}")
                s.js("for(const e of document.querySelectorAll('details:not([open])')) e.querySelector('summary').click()")
                links=s.js("return [...document.querySelectorAll('a[href]')].filter(e=>e.checkVisibility()).map(e=>{e.scrollIntoView({block:'center'});let r=e.getBoundingClientRect();return [e.textContent.trim(),r.width,r.height,e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))]})")
                assert all(w>=44 and h>=44 and hit for _,w,h,hit in links),links;results[f'links-{view}-{w}']=links
        mapfile=next((dist/'assets/hashed').glob('map-*.json'));m=json.loads(mapfile.read_bytes());m['references'][0]['xy']=[100000,-5000];mapfile.write_bytes(encoded(m));assert visit('damaged-map','remote')['map']==0
        s.cdp('Page.addScriptToEvaluateOnNewDocument',source='const now=Date.now;window.shift=365*86400000;Date.now=()=>now()+window.shift');visit('advanced-clock','remote','radar');c=s.js("return document.querySelector('.source-bar').innerText");s.js("window.shift+=86400000;document.dispatchEvent(new Event('visibilitychange'))");s.wait("!document.querySelector('.source-bar').innerText.includes("+json.dumps(c)+")",'age did not advance');results['age']=[c,s.js("return document.querySelector('.source-bar').innerText")]
        (feed/'snapshot.json').write_text('{}');visit('malformed','archive');(dist/'archive/snapshot.json').write_text('{}');visit('both-invalid','unavailable')
    save(a.out/'receipts.json',results); print('Passed same-dist transitions, publisher negatives, age, links and stage metrics:',a.out)

if __name__=='__main__': main()

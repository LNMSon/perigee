// Offline except loopback. Every Git write, build output and mutation lives in a disposable directory.
import assert from 'node:assert/strict';
import {cp, mkdtemp, mkdir, readFile, rm, stat, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join,resolve,sep,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {checkBrowser,verifyRelease,names} from './verify_public_deploy.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const temp = await mkdtemp(join(tmpdir(),'perigee-release-'));
const servers = [];
const run = (bin,args,opts={}) => execFileSync(bin,args,{cwd:temp,encoding:'utf8',...opts});
const mime = {'.json':'application/json','.html':'text/html','.js':'text/javascript','.css':'text/css','.geojson':'application/geo+json','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.woff2':'font/woff2'};
async function serve(folder,cors,headers=[]) {
  const server = createServer(async (req,res) => {
    try {
      const path = decodeURIComponent(new URL(req.url,'http://localhost').pathname);
      const file = resolve(folder,'.'+path+(path.endsWith('/')?'index.html':''));
      if (!file.startsWith(folder+sep) || !(await stat(file)).isFile()) throw Error('not found');
      res.setHeader('Content-Type',mime[extname(file)] || 'application/octet-stream');
      if (cors) res.setHeader('Access-Control-Allow-Origin','*');
      for (const [pattern,entries] of headers) if (pattern.endsWith('*') ? path.startsWith(pattern.slice(0,-1)) : path===pattern) for (const [key,value] of entries) res.setHeader(key,value);
      res.end(await readFile(file));
    } catch {res.writeHead(404); res.end();}
  });
  await new Promise((ok,fail)=>{server.once('error',fail); server.listen(0,'127.0.0.1',ok);});
  servers.push(server);
  return new URL(`http://127.0.0.1:${server.address().port}/`);
}
function pagesHeaders(text) {
  const rules=[];
  for (const line of text.split('\n').filter(l=>l.trim() && !l.trim().startsWith('#'))) {
    if (line.startsWith('/')) rules.push([line.trim(),[]]);
    else {const colon=line.indexOf(':'); assert(colon>0); rules.at(-1)[1].push([line.slice(0,colon).trim(),line.slice(colon+1).trim()]);}
  }
  return rules;
}
async function corrupt(dir,name,mutate) {
  const doc = JSON.parse(await readFile(join(dir,name))); mutate(doc);
  const bytes=Buffer.from(JSON.stringify(doc)); const file=join(dir,'manifest.json');
  const manifest=JSON.parse(await readFile(file));
  manifest.files[name]={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
  await writeFile(join(dir,name),bytes); await writeFile(file,JSON.stringify(manifest));
}
try {
  const exact = process.argv[2] === '--artifact-dir';
  const candidate = resolve(exact ? process.argv[3] : process.argv[2] || join(root,'frontend/public/bundle'));
  const dataDir=join(temp,'export'), dist=join(temp,'dist');
  if (exact) {
    // Regress an already exported edition without creating a commit or pushing even locally.
    run(process.env.PYTHON || 'python',['-c','from pathlib import Path; from pipeline.publish import verify; import sys; verify(Path(sys.argv[1]), True)',candidate],{cwd:root});
    await cp(candidate,dataDir,{recursive:true});
  } else {
  const remote=join(temp,'feed.git'), work=join(temp,'work');
  // Ignore caller git configuration and hooks, restrict transports to the local filesystem.
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!k.startsWith('GIT_')));
  Object.assign(env,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_ALLOW_PROTOCOL:'file',PYTHONPATH:root,PYTHONDONTWRITEBYTECODE:'1'});
  const git=(args,cwd=temp,encoding='utf8')=>run('git',args,{cwd,env,encoding});
  git(['init','-q','--bare',remote]); git(['init','-q',work]);
  const head=run(process.env.PYTHON || 'python',['-m','pipeline.publish',candidate,'--remote',remote,'--expected',''],{cwd:work,env}).trim();
  assert.match(head,/^[a-f0-9]{40}$/);
  assert.equal(git(['rev-parse','refs/heads/data-feed'],remote).trim(),head);
  assert.equal(git(['rev-list','--parents','-n','1',head],remote).trim(),head,'not parentless');
  assert.equal(git(['for-each-ref','--format=%(refname)'],remote).trim(),'refs/heads/data-feed');
  assert.deepEqual(git(['ls-tree','--name-only',head],remote).trim().split('\n').sort(),[...names].sort());
  await mkdir(dataDir);
  for (const name of names) await writeFile(join(dataDir,name),git(['show',`${head}:${name}`],remote,'buffer'));
  console.log(`Published parentless ${head}; serving seven exported Git blobs`);
  }
  const data=await serve(dataDir,true);
  const headers=[];
  const app=await serve(dist,false,headers);
  run('npm',['run','build','--','--outDir',dist],{cwd:join(root,'frontend'),env:{...process.env,VITE_PUBLIC_ORIGIN:app.origin,VITE_LIVE_DATA_BASE_URL:data.href},stdio:'inherit'});
  const policy = (await readFile(join(dist,'_headers'),'utf8')).replace('https://raw.githubusercontent.com',data.origin);
  headers.push(...pagesHeaders(policy));
  await verifyRelease(app.href,data.href,dataDir);
  const archiveDir=join(dist,'archive');
  const archive=JSON.parse(await readFile(join(archiveDir,'snapshot.json'))), snapshot=JSON.parse(await readFile(join(dataDir,'snapshot.json')));
  const approved = await readFile(join(dataDir,'manifest.json'));
  await corrupt(dataDir,'trajectories.json',d=>{d.tracks[0].six_hour_jds=[];});
  await checkBrowser({app,data,snapshot:archive,edition:'archive'});
  await cp(join(candidate,'trajectories.json'),join(dataDir,'trajectories.json'));
  await writeFile(join(dataDir,'manifest.json'),approved);
  // Rehash so a mere digest check could not reject this nested non-rendered field.
  await corrupt(dataDir,'risk_history.json',d=>{d.baselines.sentry.rows[0].ip=[];});
  await checkBrowser({app,data,snapshot:archive,edition:'archive'});
  await corrupt(archiveDir,'trajectories.json',d=>{d.tracks[0].samples[0].xyz_km=[0,0];});
  await checkBrowser({app,data,snapshot,archiveSnapshot:archive,edition:'unavailable',forbidden:[...snapshot.encounters,...archive.encounters].map(e=>e.des)});
} finally {
  for (const s of servers) {s.closeAllConnections(); await new Promise(ok=>s.close(ok));}
  await rm(temp,{recursive:true,force:true});
}

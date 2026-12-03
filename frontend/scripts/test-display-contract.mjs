// Exercise the production verifier independently of immutable-edition admission:
// a manifest mismatch must not mask a regression in vector or schema validation.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer} from 'vite';

const json = path => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const fixtures = '../../pipeline/tests/';
const dir = '../public/bundle/';
const display = Object.fromEntries(Object.keys(json(dir+'manifest.json').files)
  .filter(n => n !== 'risk_history.json').map(n => [n,json(dir+n)]));
const vite = await createServer({server:{middlewareMode:true, hmr:false}, appType:'custom'});
try {
  const {assertBundle} = await vite.ssrLoadModule('/src/validate.ts');
  assertBundle(display,'bundle');
  for (const [suffix,accepted] of json(fixtures+'receipt_queries.json')) {
    const data = structuredClone(display);
    data['snapshot.json'].sources.find(r => r.source==='horizons').url += '&'+suffix;
    if (accepted) assertBundle(data,'bundle');
    else assert.throws(() => assertBundle(data,'bundle'), /Vector contract/, suffix);
  }
  for (const [member,path,value] of json(fixtures+'vector_mutations.json')) {
    const data = structuredClone(display), keys = path.split('/');
    const last = keys.pop();
    keys.reduce((o,k) => o[k], data[member+'.json'])[last] = value;
    assert.throws(() => assertBundle(data,'bundle'), undefined, path);
  }
  const missing = structuredClone(display);
  delete missing['snapshot.json'].encounters[0].priority;
  assert.throws(() => assertBundle(missing,'bundle'), /schema/);
  assert.throws(() => assertBundle({...display,'risk_history.json':{}},'bundle'), /schema/);
  console.log('Display verifier: both receipt outcomes, all vector mutations, and closed membership passed');
} finally { await vite.close(); }

import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {verifySharing} from './verify_public_deploy.mjs';

const png = await readFile(new URL('../frontend/public/og-preview.png', import.meta.url));
test('sharing verifies the HTML identity and actual image response', async t => {
  let bytes, type, status;
  const server = createServer((_, res) => { res.writeHead(status, {'Content-Type': type}); res.end(bytes); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const app = new URL(`http://127.0.0.1:${server.address().port}/`);
  const html = `<link rel="canonical" href="${app}"><meta content="${app}" property="og:url"><meta property="og:image" content="${app}og-preview.png"><meta name="twitter:image" content="${app}og-preview.png">`;
  bytes = png; type = 'image/png'; status = 200;
  await verifySharing(app, html);
  for (const tag of ['canonical','og:url','og:image','twitter:image']) {
    const bad = html.replace(/<[^>]+>/g, m => m.includes(`"${tag}"`) ? m.replace('127.0.0.1','localhost') : m);
    await assert.rejects(verifySharing(app,bad), /origin/);
  }
  status = 201; await assert.rejects(verifySharing(app,html), /status/); status = 200;
  bytes = Buffer.from('<html>not an image</html>'); type = 'text/html'; await assert.rejects(verifySharing(app,html), /content type/);
  type = 'image/png'; await assert.rejects(verifySharing(app,html), /signature/);
  for (const [offset, message] of [[7,/signature/],[11,/IHDR/],[12,/IHDR/],[19,/dimensions/],[23,/dimensions/]]) {
    bytes = Buffer.from(png); bytes[offset] ^= 1; await assert.rejects(verifySharing(app,html),message);
  }
});

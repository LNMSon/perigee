// Offline browser integration, run from frontend: node scripts/test-triage-watchlist.mjs
import { createServer } from "vite";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { once } from "node:events";

let assetFault;
const server = await createServer({
  server: { host: "127.0.0.1", port: 0 },
  plugins: [
    {
      name: "simulate-offline-evidence",
      configureServer(s) {
        s.middlewares.use((req, res, next) => {
          if (
            !assetFault ||
            req.url?.split("?")[0] !== "/src/triage-watchlist-data/map.json" ||
            req.url.includes("import")
          )
            return next();
          res.statusCode = assetFault === "missing" ? 404 : 200;
          res.end("{}");
        });
      },
    },
  ],
});
await server.listen();
const dir = await mkdtemp(join(tmpdir(), "perigee-views-"));
const chrome = spawn(
  process.env.CHROMIUM_BIN ?? "chromium",
  [
    "--headless",
    "--no-sandbox",
    "--disable-gpu",
    "--disable-dev-shm-usage",
    "--remote-debugging-port=0",
    `--user-data-dir=${dir}`,
    "about:blank",
  ],
  { stdio: ["ignore", "ignore", "pipe"] },
);
const exited = once(chrome, "exit");
let socket;
try {
  const endpoint = await new Promise((resolve, reject) => {
    chrome.stderr.on("data", (b) => {
      const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(String(b));
      if (m) resolve(m[1]);
    });
    chrome.once("error", reject);
    chrome.once("exit", () => reject(Error("Browser exited")));
  });
  const targets = await (
    await fetch(new URL("/json/list", endpoint.replace("ws:", "http:")))
  ).json();
  const target = targets.find(
    (t) => t.type === "page" && t.url === "about:blank",
  );
  assert.ok(target);
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await once(socket, "open");
  let seq = 0;
  const pending = new Map();
  socket.addEventListener("message", ({ data }) => {
    const r = JSON.parse(data);
    if (!r.id) return;
    const p = pending.get(r.id);
    pending.delete(r.id);
    if (r.error) p.reject(Error(r.error.message));
    else p.resolve(r.result);
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      pending.set(++seq, { resolve, reject });
      socket.send(JSON.stringify({ id: seq, method, params }));
    });
  const run = async (expression) => {
    const r = await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails)
      throw Error(
        r.exceptionDetails.exception?.description ?? r.exceptionDetails.text,
      );
    return r.result.value;
  };
  socket.addEventListener("message", ({ data }) => {
    const event = JSON.parse(data);
    if (event.method === "Runtime.exceptionThrown")
      console.error(event.params.exceptionDetails);
    if (event.method === "Log.entryAdded")
      console.error(event.params.entry.text);
  });
  await send("Runtime.enable");
  await send("Log.enable");
  const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
  async function visit(view, expected) {
    const nav = await send("Page.navigate", { url: `${url}?view=${view}` });
    assert.ok(!nav.errorText, nav.errorText);
    for (let i = 0; i < 100; i++) {
      if (await run(expected)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw Error(await run("document.body.innerText.slice(0,1000)"));
  }
  const disclose = async (id) => {
    const selector = `[data-testid="${id}"]`;
    await run(`(() => { const d=document.querySelector('${selector}'); if (!d.open) d.querySelector('summary').click(); })()`);
    assert.equal(await run(`document.querySelector('${selector}').open`), true);
  };
  await send("Emulation.setDeviceMetricsOverride", {width:390, height:844, deviceScaleFactor:1, mobile:true});
  await visit(
    "triage",
    `document.querySelector('[data-testid="reference-point"]')!==null`,
  );
  const count = (selector) => run(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
  const shot = async (name) => {
    if (!process.env.VIEW_PROOF) return;
    await run("scrollTo(0,0)");
    const image = await send("Page.captureScreenshot");
    await writeFile(join(process.env.VIEW_PROOF, `${name}.png`), Buffer.from(image.data, "base64"));
  };
  await shot("triage-mobile-first");
  assert.deepEqual(await run(`[...document.querySelectorAll('.tw-factor strong')].map(n => parseInt(n.textContent))`), [32,1,13,11,8]);
  assert.equal(await count('[data-testid="reference-point"][opacity="0.16"]'), 594);
  assert.equal(await count('[data-testid="reference-point"][opacity="0.85"]'), 6);
  assert.equal(await run(`document.querySelector('[data-testid="feature-map"]').open`), false);
  assert.equal(await run(`document.querySelector('[data-testid="priority-factor"]:last-of-type').getBoundingClientRect().bottom < innerHeight`), true);
  await disclose("feature-map");
  await disclose("map-legend");
  assert.equal(await run(`document.querySelectorAll('.tw-legend li').length`), 6);
  assert.equal(await run(`document.querySelectorAll('.tw-reticle[tabindex="0"]').length`), 1);
  await run(`document.querySelector('.tw-reticle[tabindex="0"]').focus()`);
  await send("Input.dispatchKeyEvent", {type:"keyDown", key:"ArrowRight", code:"ArrowRight"});
  assert.equal(await run(`document.activeElement === document.querySelectorAll('.tw-reticle')[1]`), true);
  assert.deepEqual(
    await run(
      `['reference-point','encounter-reticle','triage-entry','priority-factor'].map(k=>document.querySelectorAll('[data-testid="'+k+'"]').length)`,
    ),
    [600, 22, 22, 5],
  );
  await run(`document.querySelectorAll('.tw-reticle')[2].focus()`);
  for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", {type, key:"Enter", code:"Enter"});
  assert.equal(await run(`document.activeElement.getAttribute('aria-pressed')`), "true");
  await run(
    `Array.from(document.querySelectorAll('[data-testid="triage-entry"]')).find(b=>b.innerText.includes('2023 XH3')).click()`,
  );
  assert.match(
    await run(
      `document.querySelector('[aria-label="Selected priority breakdown"]').innerText`,
    ),
    /99\.39[\s\S]*top 0\.6%[\s\S]*not danger/i,
  );
  for (const width of [1440, 390, 320]) {
    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height: width === 320 ? 740 : width === 390 ? 844 : 900,
      deviceScaleFactor: 1,
      mobile: width < 500,
    });
    assert.equal(await run("document.documentElement.scrollWidth <= innerWidth"), true, `Triage overflow at ${width}`);
    await send("Emulation.setTouchEmulationEnabled", {
      enabled: true,
      maxTouchPoints: 1,
    });
    const tap = async (x, y) => {
      await send("Input.dispatchTouchEvent", {type:"touchStart", touchPoints:[{x,y}]});
      await send("Input.dispatchTouchEvent", {type:"touchEnd", touchPoints:[]});
    };
    let choices = 0,
      isolated = 0;
    for (const [dx, dy] of width === 1440
      ? [[0, 0]]
      : [
          [0, 0],
          [21, 0],
          [-21, 0],
          [0, 21],
          [0, -21],
          [-21, -21],
          [21, 21],
          [-21, 21],
          [21, -21],
        ]) {
      for (let i = 0; i < 22; i++) {
        const [x, y, name] = await run(
          `(()=>{const g=document.querySelectorAll('.tw-reticle')[${i}];g.scrollIntoView({block:'center'});const p=new DOMPoint().matrixTransform(g.getScreenCTM());return [p.x,p.y,g.querySelector('title').textContent.split(' · ')[0]]})()`,
        );
        assert.ok(
          await run(
            `document.elementFromPoint(${x + dx},${y + dy})?.closest('.tw-map') != null`,
          ),
          `${name} outside map at ${dx},${dy}`,
        );
        await tap(x + dx, y + dy);
        if (await run("!!document.querySelector('.tw-nearby')")) {
          const [x, y, w, h] = await run(
            `(()=>{const b=[...document.querySelectorAll('.tw-nearby button')].find(b=>b.textContent===${JSON.stringify(name)});b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2,r.width,r.height]})()`,
          );
          assert.ok(w >= 44 && h >= 44);
          await tap(x, y);
          choices++;
        } else isolated++;
        assert.equal(
          await run(
            `document.querySelectorAll('.tw-reticle')[${i}].getAttribute('aria-pressed')`,
          ),
          "true",
          `${width}: ${name}`,
        );
      }
    }
    assert.ok(choices > 0);
    if (width === 1440) assert.ok(isolated > 0);
    await shot(`triage-${width}`);
  }
  await visit(
    "watchlist",
    `document.querySelector('[data-testid="log-replay"]')?.textContent.includes('36')`,
  );
  assert.equal(await count('[data-testid="watch-match"]'), 3);
  await shot("watchlist-mobile-first");
  assert.match(await run(`document.querySelector('[data-testid="watchlist"]').innerText`), /3 matched.*no revisions in this capture/i);
  for (const id of ["revision-log", "sentry-ranking", "revision-rules"]) {
    assert.equal(await run(`document.querySelector('[data-testid="${id}"]').open`), false);
    await disclose(id);
  }
  await run(`document.querySelector('[data-testid="log-replay"]').click()`);
  assert.equal(await count('[data-testid="alert-row"]'), 36);
  assert.deepEqual(
    await run(
      `Array.from(document.querySelectorAll('[data-testid="sentry-table"] tbody tr')).map(r=>r.cells.length)`,
    ),
    Array(25).fill(11),
  );
  assert.match(
    await run(
      `document.querySelector('[data-testid="sentry-table"]').innerText`,
    ),
    /Not reported/,
  );
  await run(
    `document.querySelectorAll('[data-testid="watch-match"]')[1].click()`,
  );
  assert.equal(
    await run(
      `document.querySelectorAll('[data-testid="watch-match"]')[1].getAttribute('aria-pressed')`,
    ),
    "true",
  );
  for (const width of [1280, 390]) {
    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height: 850,
      deviceScaleFactor: 1,
      mobile: false,
    });
    assert.equal(
      await run("document.documentElement.scrollWidth <= innerWidth"),
      true,
      `Watchlist overflow at ${width}`,
    );
    await shot(`watchlist-${width}`);
  }
  await send("Network.enable");
  await send("Network.setCacheDisabled", { cacheDisabled: true });
  for (const fault of ["missing", "corrupt"]) {
    assetFault = fault;
    await visit(
      "triage",
      `document.querySelectorAll('[data-testid="triage-entry"]').length===22`,
    );
    await new Promise((r) => setTimeout(r, 250));
    assert.equal(await count('[data-testid="reference-point"]'), 0);
    assert.match(
      await run("document.body.innerText"),
      /No verified display projection/,
    );
  }
  console.log(
    "Chromium: 600 references; all 22 reticles selected by direct taps including overlap choices at 1440, 390 and 320; keyboard selection, five factors, 36 replay changes and Top 25 verified.",
  );
} finally {
  socket?.close();
  chrome.kill();
  await exited;
  await server.close();
  await rm(dir, { recursive: true, force: true, maxRetries: 3 });
}

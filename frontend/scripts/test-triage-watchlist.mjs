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
  process.env.CHROMIUM ?? "chromium",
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
  await visit(
    "triage",
    `document.querySelector('[data-testid="reference-point"]')!==null`,
  );
  assert.deepEqual(
    await run(
      `['reference-point','encounter-reticle','triage-entry','priority-factor'].map(k=>document.querySelectorAll('[data-testid="'+k+'"]').length)`,
    ),
    [600, 22, 22, 5],
  );
  await run(
    `document.querySelectorAll('[data-testid="encounter-reticle"]')[2].focus()`,
  );
  await send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Enter",
    code: "Enter",
  });
  await send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Enter",
    code: "Enter",
  });
  assert.equal(
    await run(`document.activeElement.getAttribute('aria-pressed')`),
    "true",
  );
  await run(
    `Array.from(document.querySelectorAll('[data-testid="triage-entry"]')).find(b=>b.innerText.includes('2023 XH3')).click()`,
  );
  assert.match(
    await run(
      `document.querySelector('[aria-label="Selected priority breakdown"]').innerText`,
    ),
    /99\.39/,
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
      `Triage overflow at ${width}`,
    );
    if (process.env.VIEW_PROOF) {
      await run("scrollTo(0,0)");
      const shot = await send("Page.captureScreenshot");
      await writeFile(
        join(process.env.VIEW_PROOF, `triage-${width}.png`),
        Buffer.from(shot.data, "base64"),
      );
    }
  }
  await visit(
    "watchlist",
    `document.querySelector('[data-testid="log-replay"]')?.innerText.includes('36')`,
  );
  assert.equal(
    await run(
      `document.querySelectorAll('[data-testid="watch-match"]').length`,
    ),
    3,
  );
  await run(`document.querySelector('[data-testid="log-replay"]').click()`);
  assert.equal(
    await run(`document.querySelectorAll('[data-testid="alert-row"]').length`),
    36,
  );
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
    if (process.env.VIEW_PROOF) {
      await run("scrollTo(0,0)");
      const shot = await send("Page.captureScreenshot");
      await writeFile(
        join(process.env.VIEW_PROOF, `watchlist-${width}.png`),
        Buffer.from(shot.data, "base64"),
      );
    }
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
    assert.equal(
      await run(
        `document.querySelectorAll('[data-testid="reference-point"]').length`,
      ),
      0,
    );
    assert.match(
      await run("document.body.innerText"),
      /No verified display projection/,
    );
  }
  console.log(
    "Chromium: 600 references, 22 selectable reticles/register entries, five factors, 36 historical revisions, three linked matches, 25 complete rows with nulls; keyboard selection and desktop/mobile widths passed.",
  );
} finally {
  socket?.close();
  chrome.kill();
  await exited;
  await server.close();
  await rm(dir, { recursive: true, force: true });
}

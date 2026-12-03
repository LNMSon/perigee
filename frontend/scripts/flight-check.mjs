// Loopback-only gesture, route, fallback and capture checks. Node 22+, Chromium.
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, extname, resolve } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
const root = process.env.PERIGEE_TEST_DIST ? resolve(process.env.PERIGEE_TEST_DIST) + "/" : fileURLToPath(new URL("../dist/", import.meta.url)),
  cap = process.env.CAPTURE_DIR;
const types = {
  ".html": "text/html",
  ".json": "application/json",
  ".geojson": "application/json",
  ".css": "text/css",
  ".js": "text/javascript",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost"),
      path = resolve(
        root,
        "." + (url.pathname === "/" ? "/index.html" : url.pathname),
      );
    if (!path.startsWith(root)) throw Error();
    const body = await readFile(path);
    res.writeHead(200, {
      "Content-Type": types[extname(path)] ?? "application/octet-stream",
    });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = `http://127.0.0.1:${server.address().port}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(probe) {
  const end = Date.now() + 24000;
  let last;
  while (Date.now() < end) {
    try {
      const v = await probe();
      if (v) return v;
    } catch (e) {
      last = e;
    }
    await sleep(80);
  }
  throw Error(`Timed out: ${probe} ${last ?? ""}`);
}
const profile = await mkdtemp(join(tmpdir(), "perigee-check-"));
const child = spawn(
  process.env.CHROMIUM_BIN ?? "chromium",
  [
    "--headless",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--disable-background-networking",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    ...(process.argv.includes("--no-webgl") ? ["--disable-webgl"] : []),
    `--user-data-dir=${profile}`,
    "--remote-debugging-port=0",
    "about:blank",
  ],
  { stdio: "ignore" },
);
try {
  const port = await until(async () =>
    Number(
      (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split(
        "\n",
      )[0],
    ),
  );
  const targets = await (
    await fetch(`http://127.0.0.1:${port}/json/list`)
  ).json();
  const page = targets.find(
    (t) => t.type === "page" && t.url === "about:blank",
  );
  assert.ok(page);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await once(ws, "open");
  let seq = 0;
  const pending = new Map(),
    errors = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id) {
      const [ok, no] = pending.get(m.id);
      pending.delete(m.id);
      m.error ? no(Error(m.error.message)) : ok(m.result);
    } else if (
      m.method === "Runtime.exceptionThrown" ||
      (m.method === "Log.entryAdded" && m.params.entry.level === "error") ||
      (m.method === "Runtime.consoleAPICalled" && m.params.type === "error")
    )
      errors.push(m.params);
  };
  const cmd = (method, params = {}) =>
    new Promise((ok, no) => {
      pending.set(++seq, [ok, no]);
      ws.send(JSON.stringify({ id: seq, method, params }));
    });
  const js = async (expression) => {
    const r = await cmd("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (r.exceptionDetails)
      throw Error(r.exceptionDetails.exception?.description ?? expression);
    return r.result.value;
  };
  const check = async (expression) => {
    try {
      return await until(() => js(expression));
    } catch {
      throw Error(
        `${expression}\n${await js("location.href+' '+document.body.innerText.slice(0,800)")}\n${JSON.stringify(errors)}`,
      );
    }
  };
  const click = async (expression) => {
    const [x, y] = await js(
      `(()=>{const e=(${expression});if(!e)throw Error('missing control');e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`,
    );
    await cmd("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x,
      y,
      button: "left",
      clickCount: 1,
    });
    await cmd("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x,
      y,
      button: "left",
      clickCount: 1,
    });
  };
  async function disclose(selector) {
    const panel = `document.querySelector(${JSON.stringify(selector)})`;
    if (!(await js(`${panel}.open`))) await click(`${panel}.querySelector('summary')`);
    await check(`${panel}.open`);
  }
  await Promise.all(
    ["Page", "Runtime", "Log"].map((domain) => cmd(domain + ".enable")),
  );
  async function visit(path = "") {
    await cmd("Page.navigate", { url: base + "/" + path });
    await check("document.querySelector('main[data-source=capture]')!==null");
    await js("document.fonts.ready.then(()=>true)");
  }
  async function viewport(width, height) {
    await cmd("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width <= 400,
    });
    await cmd("Emulation.setTouchEmulationEnabled", {
      enabled: width <= 400,
      maxTouchPoints: 2,
    });
  }
  async function fit(w, h) {
    assert.deepEqual(
      await js(
        "[innerWidth,innerHeight,document.documentElement.scrollWidth-document.documentElement.clientWidth]",
      ),
      [w, h, 0],
    );
    const bad = await js(
      `Array.from(document.querySelectorAll('button,select,summary,input[type=range],nav a')).filter(e=>e.offsetWidth&&e.getBoundingClientRect().height<43.9).map(e=>[e.textContent.trim(),e.getBoundingClientRect().height])`,
    );
    assert.deepEqual(bad, []);
  }
  async function shot(name) {
    if (!cap) return;
    await mkdir(cap, { recursive: true });
    await js(
      name === "desktop-radar"
        ? "document.querySelector('.target-heading').scrollIntoView({block:'start'})"
        : "scrollTo(0,0)",
    );
    await sleep(180);
    const r = await cmd("Page.captureScreenshot", { format: "png" });
    const path = join(cap, name + ".png");
    const bytes = Buffer.from(r.data, "base64");
    await writeFile(path, bytes);
    if (bytes.length >= 400000)
      execFileSync(process.env.PYTHON || "python", [
        "-c",
        "from PIL import Image; import sys; p=sys.argv[1]; Image.open(p).convert('RGB').quantize(colors=256).save(p,optimize=True)",
        path,
      ]);
    assert.ok((await readFile(path)).length < 400000);
    await js("scrollTo(0,0)");
  }
  const canvas = 'document.querySelector("canvas")';
  const webgl = async () => {
    await check(
      `document.querySelector('.rs-marker')?.style.left && ${canvas}?.getContext('webgl2') != null`,
    );
    const renderer = await js(
      `(()=>{const gl=${canvas}.getContext('webgl2');return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)})()`,
    );
    assert.match(renderer, /SwiftShader/i);
    return renderer;
  };
  if (process.argv.includes("--no-webgl")) {
    await viewport(390, 844);
    await visit();
    await check(
      "document.querySelector('.rs-chart') && !document.querySelector('canvas')",
    );
    assert.match(
      await js("document.querySelector('.rs-status').innerText"),
      /WebGL unavailable/i,
    );
    const value = await js("document.querySelector('.rs-time input').value");
    await click(
      "Array.from(document.querySelectorAll('.rs-transport button')).find(b=>b.textContent==='Next')",
    );
    assert.equal(
      await js("Number(document.querySelector('.rs-time input').value)"),
      Number(value) + 1,
    );
    await visit("?view=orbit-lab");
    await check("!!document.querySelector('.rs-chart circle[cx]')");
    await click("document.querySelector('.rs-chart circle[cx]')");
    const range = "document.querySelector('.rs-time input')";
    assert.equal(await js(`${range}.value`), "0", "tap selects the first original six-hour knot");
    await js("document.querySelector('.rs-stage').focus()");
    await cmd("Input.dispatchKeyEvent", {type:"keyDown", key:"]"});
    await check(`${range}.value==='1'`);
    assert.match(await js("document.querySelector('.rs-data').innerText"), /06:00:00/);
    await fit(390, 844);
    assert.deepEqual(errors, []);
    console.log(
      "Cold GPU-disabled Chromium: direct SVG knot selection, keyboard and playback steps passed.",
    );
  } else {
    for (const [w, h] of [
      [1440, 900],
      [390, 844],
      [320, 740],
    ]) {
      await viewport(w, h);
      await visit();
      assert.equal(await js("location.search"), "");
      console.log(w, h, await webgl());
      await fit(w, h);
      if (w === 1440)
        assert.ok(
          await js(
            "(()=>{const r=document.querySelector('.rs-stage').getBoundingClientRect(), p=document.querySelector('.rs-time').getBoundingClientRect();return r.height>=320 && r.height<innerHeight && p.top>=r.bottom-1})()",
          ),
          "desktop stage leaves room for playback directly below it",
        );
      await check(
        "document.fonts.check('16px Space') && performance.getEntriesByType('resource').some(e=>e.name.endsWith('stars.js'))",
      );
      if (w !== 320) await shot(w === 1440 ? "desktop-radar" : "mobile-radar");
      for (const [i, view] of [
        [1, "triage"],
        [2, "watchlist"],
        [3, "orbit-lab"],
      ]) {
        await click(`document.querySelectorAll('nav button')[${i}]`);
        await check(`location.search.includes('view=${view}')`);
        if (view === "triage") {
          assert.equal(await js("document.querySelector('.tw-map-panel').open"), w > 760);
          await disclose(".tw-map-panel");
          await check("document.querySelectorAll('[data-testid=reference-point]').length===600");
        }
        if (view === "orbit-lab") {
          await webgl();
          assert.ok(await js(`document.querySelector('.ol-comparison').innerText.includes('+496.581 km') &&
            document.querySelector('.ol-comparison').getBoundingClientRect().bottom <= document.querySelector('.rs-stage').getBoundingClientRect().top`));
          const samples = "details:has([aria-label='Source samples in TDB and Cartesian kilometers'])";
          await disclose(samples);
          assert.equal(await js(`document.querySelectorAll("${samples} tbody tr").length`), 9);
          await click(`document.querySelector("${samples} > summary")`);
        }
        await fit(w, h);
        if (w === 1440 && view !== "watchlist") await shot("desktop-" + view);
        if (view === "triage") {
          assert.deepEqual(
            await js(
              "[document.querySelectorAll('[data-testid=reference-point]').length,document.querySelectorAll('[data-testid=encounter-reticle]').length]",
            ),
            [600, 22],
          );
          await click(
            "document.querySelectorAll('[data-testid=triage-entry]')[1]",
          );
          await check(
            "document.querySelectorAll('[data-testid=triage-entry]')[1].getAttribute('aria-pressed')==='true'",
          );
        }
      }
      await js("history.back()");
      await check(
        "document.querySelector('nav [aria-current]').textContent.toLowerCase().includes('watchlist')",
      );
    }
    await viewport(1440, 900);
    await visit();
    await webgl();
    const snap = JSON.parse(
        await readFile(join(root, "bundle/snapshot.json"), "utf8"),
      ),
      tracks = JSON.parse(
        await readFile(join(root, "bundle/trajectories.json"), "utf8"),
      ).tracks;
    const earthPosition = "document.querySelector('.rs-earth').style.cssText";
    // The point is a fixed source knot: only camera motion moves the Earth label.
    await sleep(600);
    await js(`void(window.radarCanvas=${canvas})`);
    await click(`Array.from(document.querySelectorAll('.queue-row')).find(e=>e.textContent.includes(${JSON.stringify(tracks[1].des)}))`);
    await check(`document.querySelector('.rs-marker:not(.rs-earth)').textContent===${JSON.stringify(tracks[1].des)}`);
    assert.ok(await js(`window.radarCanvas===${canvas}`), "selection retains the WebGL renderer");
    const early = await js(earthPosition);
    await check(`${earthPosition}!==${JSON.stringify(early)}`);
    await sleep(600);
    const settled = await js(earthPosition);
    await sleep(150);
    assert.equal(await js(earthPosition), settled, "camera settles on verified selection");
    // Interrupt a verified selection fly-to with native input, not synthetic DOM events.
    for (const [i, gesture] of ["pointer","touch","wheel"].entries()) {
      // Start each input mode in its own document, without residual mobile scroll momentum.
      await viewport(gesture === "touch" ? 390 : 1440, gesture === "touch" ? 844 : 900);
      await visit("?view=orbit-lab");
      await cmd("Emulation.resetPageScaleFactor");
      await webgl();
      await js(`${canvas}.scrollIntoView({block:'center',behavior:'instant'})`);
      await sleep(600);
      const track = tracks[i];
      const original = await js(earthPosition);
      await js(`(()=>{const s=document.querySelector('.ol-picker select');s.value=${JSON.stringify(track.id)};s.dispatchEvent(new Event('change',{bubbles:true}))})()`);
      await check(`document.querySelector('.rs-marker:not(.rs-earth)').textContent===${JSON.stringify(track.des)} && ${earthPosition}!==${JSON.stringify(original)}`);
      const center = await js(`(()=>{const c=${canvas}; c.scrollIntoView({block:'center',behavior:'instant'});
        const r=c.getBoundingClientRect(), x=r.x+r.width/2, y=r.y+r.height/2;
        return document.elementFromPoint(x,y)===c ? {x,y} : null})()`);
      assert.ok(center, `${gesture} must land on the current canvas`);
      const eventType = {touch:"touchstart", pointer:"pointerdown", wheel:"wheel"}[gesture];
      await js(`${canvas}.addEventListener(${JSON.stringify(eventType)},()=>window.flightInputDelivered=true,{once:true})`);
      if (gesture === "touch") {
        await cmd("Input.dispatchTouchEvent", {type:"touchStart",touchPoints:[{...center,id:1}]});
        await cmd("Input.dispatchTouchEvent", {type:"touchEnd",touchPoints:[]});
      } else if (gesture === "pointer") {
        await cmd("Input.dispatchMouseEvent",{type:"mousePressed",...center,button:"left",buttons:1,clickCount:1});
        await cmd("Input.dispatchMouseEvent",{type:"mouseReleased",...center,button:"left",clickCount:1});
      } else {
        await cmd("Input.dispatchMouseEvent",{type:"mouseWheel",...center,deltaX:0,deltaY:50});
      }
      await check("window.flightInputDelivered===true");
      await js("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))");
      const interrupted = await js(earthPosition);
      await sleep(520);
      assert.equal(await js(earthPosition), interrupted, `${gesture} cancels the fly-to`);
      assert.equal(await js("document.querySelectorAll('.ol-scroll[aria-label] tbody tr').length"), track.samples.length);
    }
    await viewport(1440, 900);
    await visit();
    await webgl();
    for (const [label, expected] of [
      ["7d", snap.encounters.filter((r) => r.within_7d).length],
      ["3D", tracks.length],
      ["Sentry", snap.encounters.filter((r) => r.sentry).length],
      ["Tier 1–2", snap.encounters.filter((r) => r.priority.tier <= 2).length],
      ["All 14d", snap.encounters.length],
    ]) {
      await click(
        `Array.from(document.querySelectorAll('.filters button')).find(b=>b.textContent===${JSON.stringify(label)})`,
      );
      assert.equal(
        await js("document.querySelectorAll('.queue-row').length"),
        expected,
      );
    }
    const gap = snap.encounters.find((r) => !tracks.some((t) => t.id === r.id));
    await click(
      `Array.from(document.querySelectorAll('.queue-row')).find(e=>e.textContent.includes(${JSON.stringify(gap.des)}))`,
    );
    await check(
      "document.querySelector('.cad-range')?.textContent.includes('No vector available')",
    );
    await cmd("Page.reload");
    await check("document.querySelector('.cad-range')!=null");
    assert.equal(
      await js("new URLSearchParams(location.search).get('target')"),
      gap.id,
    );
    await visit(
      "?view=radar&scale=true&target=" + encodeURIComponent(tracks[1].id),
    );
    await webgl();
    const range = "document.querySelector('.rs-time input')";
    const sample = () => js(`${range}.value`);
    const selector = (label) =>
      `Array.from(document.querySelectorAll('.radar-scene button')).find(b=>b.textContent==='${label}')`;
    const initial = await sample();
    await disclose(".rs-settings");
    assert.equal(
      await js(`(${selector("True scale")}).getAttribute('aria-pressed')`),
      "true",
    );
    await click(selector("Compressed"));
    await check(`(${selector("Compressed")}).getAttribute('aria-pressed')==='true'`);
    await click(selector("True scale"));
    await check(`new URLSearchParams(location.search).get('scale')==='true'`);
    const selectedSample = tracks[1].samples[Number(initial)];
    for (const quantity of [
      Math.hypot(...selectedSample.xyz_km).toLocaleString("en-US", {
        minimumFractionDigits: 3,
        maximumFractionDigits: 3,
      }),
      Math.hypot(...selectedSample.velocity_km_s).toFixed(3),
    ])
      assert.ok(
        (await js("document.querySelector('.rs-data').innerText")).includes(
          quantity,
        ),
      );
    await click(selector("Play"));
    await cmd("Page.reload");
    await webgl();
    await sleep(710);
    assert.equal(await sample(), initial);
    assert.ok(await js(`!!(${selector("Play")})`));
    await click(selector("Next"));
    assert.equal(Number(await sample()), Number(initial) + 1);
    await click(selector("Play"));
    await check(`${range}.value>${Number(initial) + 1}`);
    await click(selector("Pause"));
    const paused = await sample();
    await sleep(800);
    assert.equal(await sample(), paused);
    await click(selector("Reset"));
    assert.equal(await sample(), initial);
    const marker =
      "document.querySelector('.rs-marker:not(.rs-earth)').style.cssText";
    await js(`${canvas}.scrollIntoView({block:'center',behavior:'instant'})`);
    const [x, y] = await js(
      `(()=>{const r=${canvas}.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`,
    );
    assert.ok(
      await js(
        `document.elementFromPoint(${x},${y})===${canvas} && document.elementFromPoint(${x + 45},${y + 20})===${canvas}`,
      ),
      "drag must start and finish on the visible radar canvas",
    );
    const before = await js(marker);
    await cmd("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x,
      y,
      button: "left",
      buttons: 1,
      clickCount: 1,
    });
    await cmd("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: x + 45,
      y: y + 20,
      buttons: 1,
    });
    await cmd("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: x + 45,
      y: y + 20,
      button: "left",
      clickCount: 1,
    });
    await check(`${marker}!==${JSON.stringify(before)}`);
    await viewport(390, 844);
    await js(`${canvas}.scrollIntoView({block:'center'})`);
    const [tx, ty] = await js(
      `(()=>{const r=${canvas}.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`,
    );
    const touch = async (type, dist) =>
      cmd("Input.dispatchTouchEvent", {
        type,
        touchPoints: dist
          ? [
              { x: tx - dist, y: ty, id: 1 },
              { x: tx + dist, y: ty, id: 2 },
            ]
          : [],
      });
    const start = await js(marker);
    await touch("touchStart", 20);
    await touch("touchMove", 36);
    await touch("touchMove", 50);
    await touch("touchEnd", 0);
    await check(`${marker}!==${JSON.stringify(start)}`);
    await js("scrollTo(0,0)");
    const scrollPoint = await js(
      "(()=>{const r=document.querySelector('.radar-heading').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()",
    );
    await cmd("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [scrollPoint],
    });
    for (let d = 20; d <= 100; d += 20)
      await cmd("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: scrollPoint.x, y: scrollPoint.y - d }],
      });
    await cmd("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await check("scrollY>0");
    assert.equal(
      await js("document.querySelector('.target-heading h2').textContent"),
      tracks[1].des,
    );
    await js(
      `const e=document.querySelector('.rs-time select');e.value='6';e.dispatchEvent(new Event('change',{bubbles:true}))`,
    );
    await click(selector("Next"));
    await disclose(".rs-settings");
    await click(selector("GPS"));
    const instrument = `[${range}.getAttribute('aria-valuetext'),document.querySelector('.rs-data').innerText,(${selector("GPS")}).getAttribute('aria-pressed'),(${selector("True scale")}).getAttribute('aria-pressed')]`;
    const retained = await js(instrument);
    assert.deepEqual(retained.slice(2), ["true", "true"]);
    await cmd("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    await check(
      `${canvas}===null && document.querySelector('.rs-chart')!=null`,
    );
    assert.deepEqual(await js(instrument), retained);
    assert.equal(
      await js(
        `document.querySelectorAll('.rs-chart circle[r="1.9"],.rs-chart circle[r="0.6"]').length`,
      ),
      49,
    );
    await cmd("Emulation.setEmulatedMedia", { features: [] });
    await webgl();
    await js(
      `${canvas}.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()`,
    );
    await check(
      `${canvas}===null && document.querySelector('.rs-chart')!=null`,
    );
    assert.deepEqual(await js(instrument), retained);
    assert.equal(
      await js("document.querySelector('.target-heading h2').textContent"),
      tracks[1].des,
    );
    assert.deepEqual(errors, []);
    console.log(
      "Routes, deep link, scalar interval, restore, back, reduced motion, context loss, accessible targets and viewport checks passed.",
    );
  }
  ws.close();
} finally {
  child.kill("SIGTERM");
  await once(child, "exit");
  server.closeAllConnections();
  server.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}

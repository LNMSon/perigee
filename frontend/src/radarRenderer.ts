import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { Track } from "./types/perigee";
import {
  project,
  radius,
  SHELLS,
  shellNames,
  type Scale,
  type Shell,
} from "./radarMath";

export type CameraAction =
  | "home"
  | "top"
  | "side"
  | "left"
  | "right"
  | "up"
  | "down"
  | "in"
  | "out";
export interface RadarView {
  update(scale: Scale, index: number, shells: Set<Shell>): void;
  camera(action: CameraAction): void;
  dispose(): void;
}
const TAU = Math.PI * 2,
  DEG = Math.PI / 180;
function sphere(lon: number, lat: number, r: number) {
  return new T.Vector3(
    r * Math.cos(lat) * Math.cos(lon),
    r * Math.cos(lat) * Math.sin(lon),
    r * Math.sin(lat),
  );
}
export function mountRadar(
  canvas: HTMLCanvasElement,
  track: Track,
  mark: HTMLElement,
  globeLabel: HTMLElement,
  assetIssue: (message: string) => void,
): RadarView {
  const context = canvas.getContext("webgl2", {
    alpha: true,
    antialias: true,
    powerPreference: "low-power",
  });
  if (!context) throw new Error("WebGL 2 unavailable");
  const renderer = new T.WebGLRenderer({ canvas, context, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  const scene = new T.Scene(),
    world = new T.Group();
  scene.add(world);
  const camera = new T.OrthographicCamera(-4, 4, 4, -4, 0.01, 100000);
  camera.up.set(0, 0, 1);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.enableDamping = false;
  controls.minZoom = 0.22;
  controls.maxZoom = 180;
  const abort = new AbortController();
  let dead = false,
    frame = 0,
    span = 4,
    scale: Scale | undefined;
  const v = new T.Vector3(),
    origin = new T.Vector3();
  const selectedPoint = new T.Vector3();
  function label(node: HTMLElement, p: T.Vector3, dy: number) {
    v.copy(p).project(camera);
    node.hidden =
      Math.abs(v.x) > 0.96 || Math.abs(v.y) > 0.94 || v.z > 1 || v.z < -1;
    node.style.left = `${(v.x + 1) * 50}%`;
    node.style.top = `calc(${(1 - v.y) * 50}% + ${dy}px)`;
  }
  function draw() {
    frame = 0;
    if (dead || !canvas.clientWidth || !canvas.clientHeight) return;
    renderer.render(scene, camera);
    label(mark, selectedPoint, -20);
    label(globeLabel, origin, 6);
  }
  function request() {
    if (!dead && !frame) frame = requestAnimationFrame(draw);
  }
  function resize() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    const a = w / h;
    camera.top = span / Math.min(1, a);
    camera.bottom = -camera.top;
    camera.right = camera.top * a;
    camera.left = -camera.right;
    camera.updateProjectionMatrix();
    request();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  controls.addEventListener("change", request);
  function line(
    points: T.Vector3[],
    color: number,
    opacity = 1,
    segmented = false,
  ) {
    const geom = new T.BufferGeometry().setFromPoints(points);
    const mat = new T.LineBasicMaterial({
      color,
      transparent: opacity < 1,
      opacity,
      depthWrite: false,
    });
    return segmented ? new T.LineSegments(geom, mat) : new T.Line(geom, mat);
  }
  const earth = new T.Group();
  world.add(earth);
  const body = new T.Mesh(
    new T.SphereGeometry(1, 96, 64),
    new T.MeshPhongMaterial({
      color: 0x19536b,
      specular: 0x558899,
      shininess: 18,
    }),
  );
  earth.add(body);
  scene.add(new T.AmbientLight(0x9ec9ec, 0.48));
  const sun = new T.DirectionalLight(0xe2faff, 2.3);
  sun.position.set(-3, -4, 6);
  scene.add(sun);
  // Earth is a fixed cartographic reference, not an Earth-rotation solution.
  earth.rotation.x = -23.4393 * DEG;
  const grid: T.Vector3[] = [];
  for (let lat = -75; lat <= 75; lat += 15)
    for (let d = 0; d < 360; d += 4)
      grid.push(
        sphere(d * DEG, lat * DEG, 1.002),
        sphere((d + 4) * DEG, lat * DEG, 1.002),
      );
  for (let lon = 0; lon < 360; lon += 15)
    for (let d = -90; d < 90; d += 3)
      grid.push(
        sphere(lon * DEG, d * DEG, 1.002),
        sphere(lon * DEG, (d + 3) * DEG, 1.002),
      );
  earth.add(line(grid, 0x96dfea, 0.26, true));
  const halo = new T.Mesh(
    new T.SphereGeometry(1.042, 72, 48),
    new T.ShaderMaterial({
      side: T.BackSide,
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      vertexShader:
        "varying vec3 n; void main(){n=normalize(normalMatrix*normal);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
      fragmentShader:
        "varying vec3 n;void main(){float a=pow(max(0.,1.-abs(normalize(n).z)),5.);gl_FragColor=vec4(.27,.77,1.,a*.62);}",
    }),
  );
  earth.add(halo);
  const base = import.meta.env.BASE_URL + "assets/";
  async function asset(name: string) {
    const r = await fetch(base + name, { signal: abort.signal });
    if (!r.ok) throw Error(name);
    return r;
  }
  void asset("coastline.geojson")
    .then((r) => r.json())
    .then(
      (data: {
        features: { geometry: { coordinates: [number, number][] } }[];
      }) => {
        if (dead) return;
        const vertices: T.Vector3[] = [];
        for (const f of data.features) {
          let last: T.Vector3 | undefined;
          for (const [lon, lat] of f.geometry.coordinates) {
            const next = sphere(lon * DEG, lat * DEG, 1.007);
            if (last) vertices.push(last, next);
            last = next;
          }
        }
        earth.add(line(vertices, 0xa8edff, 0.91, true));
        request();
      },
    )
    .catch(() => {
      if (!dead) assetIssue("Coastlines unavailable");
    });
  // Regional HYG chart in a screen-fixed star plate, not astrometric pointing.
  const starsScene = new T.Scene(),
    starsCamera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  starsCamera.position.z = 1;
  renderer.autoClear = false;
  renderer.setClearColor(0x030b10, 0);
  scene.onBeforeRender = () => {
    renderer.clear();
    renderer.render(starsScene, starsCamera);
    renderer.clearDepth();
  };
  void asset("stars.js")
    .then((r) => r.text())
    .then((text) => {
      if (dead) return;
      const start = text.indexOf("const chartStars=");
      if (start < 0) throw Error("catalog");
      const rows = JSON.parse(
        text
          .slice(start + "const chartStars=".length)
          .trim()
          .replace(/;$/, ""),
      ) as [number, number, number, string][];
      const points: number[] = [],
        colors: number[] = [];
      for (const [ra, dec, mag] of rows) {
        points.push(-(ra - 105) / 42, (dec - 7) / 23, 0);
        const b = Math.max(0.2, 1.1 - 0.112 * mag);
        colors.push(0.63 * b, 0.84 * b, b);
      }
      const geom = new T.BufferGeometry();
      geom.setAttribute("position", new T.Float32BufferAttribute(points, 3));
      geom.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
      starsScene.add(
        new T.Points(
          geom,
          new T.PointsMaterial({
            size: 1.5,
            sizeAttenuation: false,
            vertexColors: true,
            transparent: true,
            opacity: 0.65,
          }),
        ),
      );
      request();
    })
    .catch(() => {
      if (!dead) assetIssue("HYG star plate unavailable");
    });
  const circles = new Map<Shell, T.Line>();
  const ring = Array.from({ length: 181 }, (_, i) =>
    sphere((i * TAU) / 180, 0, 1),
  );
  for (const name of shellNames) {
    const c = line(ring, name === "LD" ? 0x67a7bc : 0x5c859c, 0.62);
    world.add(c);
    circles.set(name, c);
  }
  const frameGroup = new T.Group();
  world.add(frameGroup);
  frameGroup.add(line(ring, 0x46707d, 0.56));
  const ticks: T.Vector3[] = [];
  for (let i = 0; i < 120; i++) {
    const a = (i * TAU) / 120;
    ticks.push(sphere(a, 0, i % 10 === 0 ? 0.947 : 0.984), sphere(a, 0, 1));
  }
  frameGroup.add(line(ticks, 0x87afbd, 0.64, true));
  // Equatorial latitude zero in ecliptic J2000; never imply an Earth rotation epoch.
  const equator = new T.Group();
  equator.rotation.x = -23.4393 * DEG;
  equator.scale.setScalar(0.94);
  equator.add(line(ring, 0x578da1, 0.45), line(ticks, 0x578da1, 0.48, true));
  frameGroup.add(equator);
  frameGroup.add(
    line(
      [
        new T.Vector3(-1.04, 0, 0),
        new T.Vector3(1.04, 0, 0),
        new T.Vector3(0, -1.04, 0),
        new T.Vector3(0, 1.04, 0),
        new T.Vector3(0, 0, -0.4),
        new T.Vector3(0, 0, 0.68),
      ],
      0x67909d,
      0.4,
      true,
    ),
  );
  const pathGeo = new T.BufferGeometry(),
    positions = new T.Float32BufferAttribute(
      new Float32Array(track.samples.length * 3),
      3,
    );
  pathGeo.setAttribute("position", positions);
  const path = new T.Line(
    pathGeo,
    new T.LineBasicMaterial({ color: 0x75f4bf }),
  );
  world.add(path);
  world.add(
    new T.Points(
      pathGeo,
      new T.PointsMaterial({
        color: 0xb4ffe0,
        size: 3.4,
        sizeAttenuation: false,
      }),
    ),
  );
  const ruler = line([origin, origin], 0xb0e8e8, 0.77);
  ruler.frustumCulled = false;
  world.add(ruler);
  const marker = new T.Points(
    new T.BufferGeometry().setFromPoints([origin]),
    new T.PointsMaterial({ color: 0xf6fff6, size: 8, sizeAttenuation: false }),
  );
  world.add(marker);
  const closest = track.samples.reduce(
    (best, s) =>
      Math.abs(s.jd - track.closest_six_hour_jd) <
      Math.abs(best.jd - track.closest_six_hour_jd)
        ? s
        : best,
    track.samples[0]!,
  );
  const reference = new T.Vector3(...closest.xyz_km).normalize();
  const home = new T.Vector3(-reference.y, reference.x, 0)
    .normalize()
    .addScaledVector(new T.Vector3(0, 0, 1), 0.5)
    .normalize();
  function cameraAction(action: CameraAction) {
    const dir = camera.position.clone().sub(controls.target);
    const d = span * 3;
    if (action === "home" || action === "side" || action === "top") {
      dir
        .copy(
          action === "home"
            ? home
            : action === "side"
              ? new T.Vector3(0, -1, 0.001)
              : new T.Vector3(0, -0.0001, 1),
        )
        .normalize()
        .multiplyScalar(d);
      camera.zoom = 1;
    } else if (action === "in" || action === "out")
      camera.zoom = T.MathUtils.clamp(
        camera.zoom * (action === "in" ? 1.3 : 1 / 1.3),
        controls.minZoom,
        controls.maxZoom,
      );
    else if (action === "left" || action === "right")
      dir.applyAxisAngle(camera.up, action === "left" ? -0.16 : 0.16);
    else {
      const axis = new T.Vector3().crossVectors(camera.up, dir).normalize();
      dir.applyAxisAngle(axis, action === "up" ? -0.13 : 0.13);
    }
    camera.position.copy(controls.target).add(dir);
    camera.updateProjectionMatrix();
    controls.update();
    request();
  }
  return {
    camera: cameraAction,
    update(mode, index, shells) {
      if (scale !== mode) {
        const first = scale === undefined;
        scale = mode;
        let max = 1;
        track.samples.forEach((s, i) => {
          const p = project(s.xyz_km, mode);
          positions.setXYZ(i, ...p);
          max = Math.max(max, Math.hypot(...p));
        });
        positions.needsUpdate = true;
        pathGeo.computeBoundingSphere();
        for (const [name, c] of circles)
          c.scale.setScalar(radius(SHELLS[name], mode));
        span = Math.max(max, radius(SHELLS.LD, mode)) * 1.12;
        frameGroup.scale.setScalar(span * 0.89);
        const direction = first
          ? home
          : camera.position.clone().sub(controls.target).normalize();
        controls.target.set(0, 0, 0);
        camera.position.copy(direction).multiplyScalar(span * 3);
        camera.far = span * 8;
        camera.near = span * 0.0001;
        controls.update();
        resize();
      }
      for (const [name, c] of circles) c.visible = shells.has(name);
      selectedPoint.fromBufferAttribute(positions, index);
      marker.position.copy(selectedPoint);
      const rp = ruler.geometry.getAttribute("position");
      rp.setXYZ(1, selectedPoint.x, selectedPoint.y, selectedPoint.z);
      rp.needsUpdate = true;
      request();
    },
    dispose() {
      dead = true;
      abort.abort();
      cancelAnimationFrame(frame);
      observer.disconnect();
      controls.dispose();
      const resources = new Set<T.BufferGeometry | T.Material>();
      for (const root of [scene, starsScene])
        root.traverse((obj) => {
          if (
            obj instanceof T.Mesh ||
            obj instanceof T.Line ||
            obj instanceof T.Points
          ) {
            resources.add(obj.geometry);
            for (const m of Array.isArray(obj.material)
              ? obj.material
              : [obj.material])
              resources.add(m);
          }
        });
      for (const res of resources) res.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}

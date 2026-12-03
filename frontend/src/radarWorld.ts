import * as T from "three";
import {shellNames, type Shell} from "./radarMath";
const TAU = Math.PI * 2,
  DEG = Math.PI / 180;
function sphere(lon: number, lat: number, r: number) {
  return new T.Vector3(
    r * Math.cos(lat) * Math.cos(lon),
    r * Math.cos(lat) * Math.sin(lon),
    r * Math.sin(lat),
  );
}
export function line(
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
export function buildWorld(scene:T.Scene, world:T.Group, renderer:T.WebGLRenderer, abort:AbortController, request:()=>void, assetIssue:(msg:string)=>void) {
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
        "varying vec3 n;void main(){float a=pow(max(0.,1.-abs(normalize(n).z)),5.);gl_FragColor=vec4(.14,.91,1.,a*.88);}",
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
        if (abort.signal.aborted) return;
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
      if (!abort.signal.aborted) assetIssue("Coastlines unavailable");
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
      if (abort.signal.aborted) return;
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
      if (!abort.signal.aborted) assetIssue("HYG star plate unavailable");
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
  return {circles, frameGroup, starsScene};
}

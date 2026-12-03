import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { Track } from "./types/perigee";
import { buildWorld, line } from "./radarWorld";
import { cameraFlight } from "./radarFlight";
import {
  project,
  radius,
  SHELLS,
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
  update(track: Track, scale: Scale, index: number, shells: Set<Shell>, focus: number): void;
  camera(action: CameraAction): void;
  dispose(): void;
}
export function mountRadar(
  canvas: HTMLCanvasElement,
  mark: HTMLElement,
  globeLabel: HTMLElement,
  shellLabels: Record<"GEO" | "LD", HTMLElement>,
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
  const flight = cameraFlight(camera, controls, canvas, abort.signal);
  let currentTrack: Track | undefined, lastFocus = -1;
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
  function draw(now: number) {
    frame = 0;
    if (dead || !canvas.clientWidth || !canvas.clientHeight) return;
    if (flight.advance(now)) request();
    renderer.render(scene, camera);
    label(mark, selectedPoint, -20);
    label(globeLabel, origin, 6);
    for (const name of ["GEO", "LD"] as const) {
      const ring = circles.get(name)!;
      const node = shellLabels[name];
      if (!ring.visible) node.hidden = true;
      else label(node, v.set(name === "LD" ? -ring.scale.x : ring.scale.x, 0, 0), 4);
    }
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
  const {circles, frameGroup, starsScene} = buildWorld(scene, world, renderer, abort, request, assetIssue);
  const pathGeo = new T.BufferGeometry();
  let positions: T.Float32BufferAttribute;
  const path = new T.Line(
    pathGeo,
    new T.LineBasicMaterial({ color: 0x38bdf8, transparent:true, blending:T.AdditiveBlending }),
  );
  world.add(path);
  world.add(
    new T.Points(
      pathGeo,
      new T.PointsMaterial({
        color: 0xbae6fd,
        size: 3.4,
        sizeAttenuation: false,
      }),
    ),
  );
  const glints = new T.Points(pathGeo, new T.PointsMaterial({
    color: 0x38bdf8, size: 8, sizeAttenuation:false, depthWrite:false, transparent:true,
    opacity:0.22, blending:T.AdditiveBlending,
  }));
  glints.material.onBeforeCompile = shader => { shader.fragmentShader = shader.fragmentShader.replace("#include <color_fragment>", "#include <color_fragment>\n diffuseColor.a *= pow(max(0., 1. - length(gl_PointCoord-.5)*2.),2.);"); };
  world.add(glints);
  const ruler = line([origin, origin], 0xb0e8e8, 0.77);
  ruler.frustumCulled = false;
  world.add(ruler);
  const marker = new T.Points(
    new T.BufferGeometry().setFromPoints([origin]),
    new T.PointsMaterial({ color: 0xf6fff6, size: 8, sizeAttenuation: false }),
  );
  world.add(marker);
  const home = new T.Vector3(), direction = new T.Vector3();
  function cameraAction(action: CameraAction) {
    flight.cancel();
    if(action === "home") controls.target.set(0,0,0);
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
    update(track, mode, index, shells, focus) {
      const changed = track !== currentTrack;
      const first = !currentTrack;
      if (changed || scale !== mode) {
        flight.cancel();
        if (!positions || positions.count !== track.samples.length) {
          pathGeo.dispose();
          positions = new T.Float32BufferAttribute(new Float32Array(track.samples.length*3), 3);
          pathGeo.setAttribute("position", positions);
        }
        const previousSpan = span;
        currentTrack = track;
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
        const p = track.samples[index]!.xyz_km;
        home.set(-p[1], p[0], 0).normalize();
        home.z = 0.5; home.normalize();
        if(first) camera.position.copy(home).multiplyScalar(span * 3);
        else {
          controls.target.multiplyScalar(span / previousSpan);
          camera.position.multiplyScalar(span / previousSpan);
        }
        camera.far = span * 8;
        camera.near = span * 0.0001;
        controls.update();
        resize();
      }
      for (const [name, c] of circles) c.visible = shells.has(name);
      selectedPoint.fromBufferAttribute(positions, index);
      if (changed || focus !== lastFocus) {
        lastFocus = focus;
        direction.copy(changed ? home : camera.position).sub(changed ? origin : controls.target).normalize();
        if (first) {
          controls.target.copy(selectedPoint).multiplyScalar(0.32);
          camera.position.copy(direction).multiplyScalar(span * 3).add(controls.target);
          controls.update();
        } else flight.begin(selectedPoint, direction, span);
      }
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

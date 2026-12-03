import * as T from "three";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";

// Camera framing is illustrative. The marker and path never use these interpolated coordinates.
export function cameraFlight(camera: T.OrthographicCamera, controls: OrbitControls, canvas: HTMLCanvasElement, signal: AbortSignal) {
  const startEye = new T.Vector3(), endEye = new T.Vector3();
  const startTarget = new T.Vector3(), endTarget = new T.Vector3();
  let start: number | null = null;
  const cancel = () => { start = null; };
  for (const event of ["pointerdown", "touchstart", "wheel"]) {
    canvas.addEventListener(event, cancel, { capture: true, passive: true, signal });
  }
  return {
    cancel,
    begin(point: T.Vector3, direction: T.Vector3, span:number) {
      startEye.copy(camera.position);
      startTarget.copy(controls.target);
      endTarget.copy(point).multiplyScalar(0.32);
      endEye.copy(direction).multiplyScalar(span * 3).add(endTarget);
      start = performance.now();
    },
    advance(now:number) {
      if (start === null) return false;
      const t = Math.min(1, Math.max(0, (now-start)/480)), ease = t*t*(3-2*t);
      camera.position.lerpVectors(startEye,endEye,ease);
      controls.target.lerpVectors(startTarget,endTarget,ease);
      controls.update();
      if(t === 1) cancel();
      return t < 1;
    },
  };
}

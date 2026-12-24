// 3Dモデルの「タップした部材を調べる」「部材を光らせる」「選んだ部材だけ出す」仕組み。
// GLBは色と区画ごとにまとめた少数の形でできている（部材ごとに分けると描画が重くなる）ため、
// 頂点に付いている部材番号 _PART（three.js では小文字の _part）をシェーダーで使う。
import * as THREE from 'three';

/** 光らせる部材（sel）と、同じ製品の範囲（lo〜hi）、出す部材の表（shown）、製作済みの部材の表（done）。番号は PartTable の行の位置。 */
export interface PartState {
  sel: { value: number }; lo: { value: number }; hi: { value: number };
  shown: { value: THREE.DataTexture };
  done: { value: THREE.DataTexture };
}

/** 部材の番号順に 1 / 0 を並べた画像。シェーダーから番号で引く。載っていない番号は rest とみなす。 */
function flagTexture(flags: Uint8Array | null, rest: 0 | 1): THREE.DataTexture {
  const size = Math.max(1, Math.ceil(Math.sqrt(flags?.length ?? 1)));
  const data = new Uint8Array(size * size).fill(rest * 255);
  flags?.forEach((v, i) => { data[i] = v ? 255 : 0; });
  const tex = new THREE.DataTexture(data, size, size, THREE.RedFormat, THREE.UnsignedByteType);
  tex.needsUpdate = true;
  return tex;
}
export const createPartState = (): PartState => ({ sel: { value: -1 }, lo: { value: 0 }, hi: { value: -1 }, shown: { value: flagTexture(null, 1) }, done: { value: flagTexture(null, 0) } });
export function setShown(state: PartState, flags: Uint8Array) {
  state.shown.value.dispose();
  state.shown.value = flagTexture(flags, 1);
}
/** 製作済みの部材に色を付ける（null はすべて元の色） */
export function setDone(state: PartState, flags: Uint8Array | null) {
  state.done.value.dispose();
  state.done.value = flagTexture(flags, 0);
}

// 隠す部材は、全頂点を画面の外の同じ1点に集めて描かれなくする（三角形は部材をまたがない）
const HIDE_HEAD = 'attribute float _part;\nuniform sampler2D uShown;\n';
const HIDE = `{
  int id = int(_part + 0.5), w = textureSize(uShown, 0).x;
  if (id < w * w && texelFetch(uShown, ivec2(id % w, id / w), 0).r < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;

export const SELECTED_COLOR = '#ff7a1a';
export const PRODUCT_COLOR = '#ffd766';
export const DONE_COLOR = '#2fa866';
const glsl = (hex: string) => { const c = new THREE.Color(hex); return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`; };

export function withPartState<M extends THREE.Material>(material: M, h: PartState): M {
  material.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uSel: h.sel, uLo: h.lo, uHi: h.hi, uShown: h.shown, uDone: h.done });
    sh.vertexShader = `${HIDE_HEAD}uniform sampler2D uDone;\nvarying float vPart;\nvarying float vDone;\n`
      + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\nvPart = _part;
{ int id = int(_part + 0.5), w = textureSize(uDone, 0).x; vDone = id < w * w ? texelFetch(uDone, ivec2(id % w, id / w), 0).r : 0.0; }`)
        .replace('#include <project_vertex>', `#include <project_vertex>\n${HIDE}`);
    sh.fragmentShader = 'uniform float uSel;\nuniform float uLo;\nuniform float uHi;\nvarying float vPart;\nvarying float vDone;\n'
      + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
if (vDone > 0.5) diffuseColor.rgb = ${glsl(DONE_COLOR)};
if (abs(vPart - uSel) < 0.5) diffuseColor.rgb = ${glsl(SELECTED_COLOR)};
else if (vPart > uLo - 0.5 && vPart < uHi + 0.5) diffuseColor.rgb = ${glsl(PRODUCT_COLOR)};`);
  };
  return material;
}

type Attribute = THREE.BufferAttribute | THREE.InterleavedBufferAttribute;
type Numbers = Parameters<typeof THREE.MathUtils.denormalize>[1];
/** 頂点の数字の並び。数百万あるので、1つずつ換算せずにそのまま読む */
const numbersOf = (a: Attribute) => (a instanceof THREE.InterleavedBufferAttribute
  ? { v: a.data.array as Numbers, step: a.data.stride, at: a.offset } : { v: a.array as Numbers, step: a.itemSize, at: 0 });

/** 部材ごとに囲む箱（ワールド座標）。形の無い部材は入らない。 */
export function boxesOfParts(root: THREE.Object3D): Map<number, THREE.Box3> {
  const boxes = new Map<number, THREE.Box3>();
  root.updateWorldMatrix(true, true);
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    const part = mesh.isMesh ? mesh.geometry.getAttribute('_part') : null;
    if (!part) return;
    const position = mesh.geometry.getAttribute('position'), id = numbersOf(part), p = numbersOf(position);
    const point = (x: number[]) => new THREE.Vector3(...(position.normalized ? x.map((n) => THREE.MathUtils.denormalize(n, p.v)) : x));
    for (let i = 0; i < part.count;) {
      // 同じ部材の頂点は続いているので、変わり目までをまとめて読む
      const n = id.v[id.at + i * id.step], lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (; i < part.count && id.v[id.at + i * id.step] === n; i++) {
        for (let k = 0; k < 3; k++) { const q = p.v[p.at + i * p.step + k]; if (q < lo[k]) lo[k] = q; if (q > hi[k]) hi[k] = q; }
      }
      const box = new THREE.Box3(point(lo), point(hi)).applyMatrix4(mesh.matrixWorld);
      boxes.set(n, boxes.get(n)?.union(box) ?? box);
    }
  });
  return boxes;
}

/** いくつかの部材をまとめて囲む箱。 */
export function boxOfAll(boxes: ReadonlyMap<number, THREE.Box3>, parts: Iterable<number>): THREE.Box3 {
  const all = new THREE.Box3();
  for (const i of parts) { const b = boxes.get(i); if (b) all.union(b); }
  return all;
}

/**
 * 画面上の位置(CSS px)にある部材の番号を返す。無ければ null。
 * 部材番号を色として小さな枠に描いて読み取る。三角形の総当たりより、大きいモデルでも速い。
 * 指では細い部材をぴったり押せないので、枠の中で中心にいちばん近いものを選ぶ。
 */
export function createPicker(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, state: PartState) {
  const SIZE = 13;
  const target = new THREE.WebGLRenderTarget(SIZE, SIZE);
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { uShown: state.shown },
    vertexShader: `${HIDE_HEAD}varying float vId;
void main() {
  vId = _part + 1.0;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  ${HIDE}
}`,
    fragmentShader: `varying float vId;
void main() {
  float n = floor(vId + 0.5);
  gl_FragColor = vec4(mod(n, 256.0), mod(floor(n / 256.0), 256.0), floor(n / 65536.0), 255.0) / 255.0;
}`,
  });
  const px = new Uint8Array(SIZE * SIZE * 4);
  return {
    pick(x: number, y: number): number | null {
      const el = renderer.domElement;
      const background = scene.background;
      const layers = camera.layers.mask;
      const clearColor = renderer.getClearColor(new THREE.Color()), clearAlpha = renderer.getClearAlpha();
      const view = { offsetX: 0, offsetY: 0, ...camera.view }; // 画面での写す位置（lib/fitView.ts の aimBeside）
      camera.setViewOffset(el.clientWidth, el.clientHeight, x - SIZE / 2 + view.offsetX, y - SIZE / 2 + view.offsetY, SIZE, SIZE);
      camera.layers.set(0); // 部材だけを描く（通り芯は別のレイヤー）
      scene.background = null;
      scene.overrideMaterial = material;
      renderer.setRenderTarget(target);
      renderer.setClearColor(0x000000, 0);
      try {
        renderer.clear();
        renderer.render(scene, camera);
        renderer.readRenderTargetPixels(target, 0, 0, SIZE, SIZE, px);
      } finally {
        renderer.setRenderTarget(null);
        renderer.setClearColor(clearColor, clearAlpha);
        scene.overrideMaterial = null;
        scene.background = background;
        camera.layers.mask = layers;
        camera.setViewOffset(el.clientWidth, el.clientHeight, view.offsetX, view.offsetY, el.clientWidth, el.clientHeight);
      }
      const mid = (SIZE - 1) / 2;
      let best: number | null = null, bestD = Infinity;
      for (let i = 0; i < SIZE * SIZE; i++) {
        const n = px[i * 4] + px[i * 4 + 1] * 256 + px[i * 4 + 2] * 65536;
        const d = ((i % SIZE) - mid) ** 2 + (Math.floor(i / SIZE) - mid) ** 2;
        if (n > 0 && d < bestD) { best = n - 1; bestD = d; }
      }
      return best;
    },
    dispose() { target.dispose(); material.dispose(); },
  };
}

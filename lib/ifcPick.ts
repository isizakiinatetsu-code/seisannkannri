// 3Dモデルの「タップした部材を調べる」「部材を光らせる」「選んだ部材だけ出す」仕組み。
// GLBは色と区画ごとにまとめた少数の形でできている（部材ごとに分けると描画が重くなる）ため、
// 頂点に付いている部材番号 _PART（three.js では小文字の _part）をシェーダーで使う。
import * as THREE from 'three';

/** 光らせる部材（sel）と、同じ製品の範囲（lo〜hi）、出す部材の表（shown）。番号は PartTable の行の位置。 */
export interface PartState {
  sel: { value: number }; lo: { value: number }; hi: { value: number };
  shown: { value: THREE.DataTexture };
}

/** 1=出す / 0=隠す を部材の番号順に並べた画像。シェーダーから番号で引く。null はすべて出す。 */
function shownTexture(flags: Uint8Array | null): THREE.DataTexture {
  const size = Math.max(1, Math.ceil(Math.sqrt(flags?.length ?? 1)));
  const data = new Uint8Array(size * size).fill(255);
  flags?.forEach((v, i) => { data[i] = v ? 255 : 0; });
  const tex = new THREE.DataTexture(data, size, size, THREE.RedFormat, THREE.UnsignedByteType);
  tex.needsUpdate = true;
  return tex;
}
export const createPartState = (): PartState => ({ sel: { value: -1 }, lo: { value: 0 }, hi: { value: -1 }, shown: { value: shownTexture(null) } });
export function setShown(state: PartState, flags: Uint8Array | null) {
  state.shown.value.dispose();
  state.shown.value = shownTexture(flags);
}

// 隠す部材は、全頂点を画面の外の同じ1点に集めて描かれなくする（三角形は部材をまたがない）
const HIDE_HEAD = 'attribute float _part;\nuniform sampler2D uShown;\n';
const HIDE = `{
  int id = int(_part + 0.5), w = textureSize(uShown, 0).x;
  if (id < w * w && texelFetch(uShown, ivec2(id % w, id / w), 0).r < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;

export const SELECTED_COLOR = '#ff7a1a';
export const PRODUCT_COLOR = '#ffd766';
const glsl = (hex: string) => { const c = new THREE.Color(hex); return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`; };

export function withPartState<M extends THREE.Material>(material: M, h: PartState): M {
  material.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uSel: h.sel, uLo: h.lo, uHi: h.hi, uShown: h.shown });
    sh.vertexShader = `${HIDE_HEAD}varying float vPart;\n`
      + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvPart = _part;')
        .replace('#include <project_vertex>', `#include <project_vertex>\n${HIDE}`);
    sh.fragmentShader = 'uniform float uSel;\nuniform float uLo;\nuniform float uHi;\nvarying float vPart;\n'
      + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
if (abs(vPart - uSel) < 0.5) diffuseColor.rgb = ${glsl(SELECTED_COLOR)};
else if (vPart > uLo - 0.5 && vPart < uHi + 0.5) diffuseColor.rgb = ${glsl(PRODUCT_COLOR)};`);
  };
  return material;
}

/** 部材ごとに囲む箱（ワールド座標）。形の無い部材は入れない。頂点は数百万あるので、まとめて1回で調べる。 */
export function boxesOfParts(root: THREE.Object3D, ids: number[]): Map<number, THREE.Box3> {
  const wanted = new Set(ids), boxes = new Map<number, THREE.Box3>(), v = new THREE.Vector3();
  if (!wanted.size) return boxes;
  root.updateWorldMatrix(true, true);
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    const part = mesh.isMesh ? mesh.geometry.getAttribute('_part') : null;
    if (!part) return;
    const pos = mesh.geometry.getAttribute('position');
    let last = -1, box: THREE.Box3 | undefined; // 同じ部材の頂点は続いているので、変わり目だけ探す
    for (let i = 0; i < part.count; i++) {
      const n = part.getX(i);
      if (n !== last) {
        last = n;
        box = boxes.get(n);
        if (!box && wanted.has(n)) boxes.set(n, (box = new THREE.Box3()));
      }
      box?.expandByPoint(v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld));
    }
  });
  return boxes;
}

/** 番号が lo〜hi の部材を囲む箱（ワールド座標）。 */
export function boxOfParts(root: THREE.Object3D, lo: number, hi: number): THREE.Box3 {
  const all = new THREE.Box3();
  for (const b of boxesOfParts(root, Array.from({ length: hi - lo + 1 }, (_, i) => lo + i)).values()) all.union(b);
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
      camera.setViewOffset(el.clientWidth, el.clientHeight, x - SIZE / 2, y - SIZE / 2, SIZE, SIZE);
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
        camera.clearViewOffset();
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

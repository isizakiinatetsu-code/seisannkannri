// 3Dモデルの「タップした部材を調べる」「部材を光らせる」仕組み。
// GLBは色と区画ごとにまとめた少数の形でできている（部材ごとに分けると描画が重くなる）ため、
// 頂点に付いている部材番号 _PART（three.js では小文字の _part）をシェーダーで使う。
import * as THREE from 'three';

/** 光らせる部材（sel）と、同じ製品の範囲（lo〜hi）。番号は PartTable の行の位置。 */
export interface Highlight { sel: { value: number }; lo: { value: number }; hi: { value: number } }
export const createHighlight = (): Highlight => ({ sel: { value: -1 }, lo: { value: 0 }, hi: { value: -1 } });

export const SELECTED_COLOR = '#ff7a1a';
export const PRODUCT_COLOR = '#ffd766';
const glsl = (hex: string) => { const c = new THREE.Color(hex); return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`; };

export function withHighlight<M extends THREE.Material>(material: M, h: Highlight): M {
  material.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uSel: h.sel, uLo: h.lo, uHi: h.hi });
    sh.vertexShader = 'attribute float _part;\nvarying float vPart;\n'
      + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvPart = _part;');
    sh.fragmentShader = 'uniform float uSel;\nuniform float uLo;\nuniform float uHi;\nvarying float vPart;\n'
      + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
if (abs(vPart - uSel) < 0.5) diffuseColor.rgb = ${glsl(SELECTED_COLOR)};
else if (vPart > uLo - 0.5 && vPart < uHi + 0.5) diffuseColor.rgb = ${glsl(PRODUCT_COLOR)};`);
  };
  return material;
}

/**
 * 画面上の位置(CSS px)にある部材の番号を返す。無ければ null。
 * 部材番号を色として小さな枠に描いて読み取る。三角形の総当たりより、大きいモデルでも速い。
 * 指では細い部材をぴったり押せないので、枠の中で中心にいちばん近いものを選ぶ。
 */
export function createPicker(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
  const SIZE = 13;
  const target = new THREE.WebGLRenderTarget(SIZE, SIZE);
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    vertexShader: `attribute float _part;
varying float vId;
void main() { vId = _part + 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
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
      const clearColor = renderer.getClearColor(new THREE.Color()), clearAlpha = renderer.getClearAlpha();
      camera.setViewOffset(el.clientWidth, el.clientHeight, x - SIZE / 2, y - SIZE / 2, SIZE, SIZE);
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

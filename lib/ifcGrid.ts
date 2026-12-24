// 3Dモデルに重ねる通り芯（一点鎖線と、両端の通り名）。
import * as THREE from 'three';

/** 変換時に scripts/ifc-to-glb.cjs がGLBへ入れる形。axes は [通り名, [x, z, x, z, …]]、単位はm。 */
export interface GridData { y: number; axes: [string, number[]][] }

/** 通り芯だけが使う表示レイヤー。部材のタップ判定（レイヤー0だけを描く）に写り込ませないため分ける。 */
export const GRID_LAYER = 1;
const LABEL_PX = 24;

function label(tag: string): THREE.Sprite {
  const S = 64; // 描画の細かさ
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const font = `bold ${S * 0.6}px sans-serif`;
  ctx.font = font;
  canvas.width = Math.max(S, Math.ceil(ctx.measureText(tag).width + S * 0.5));
  canvas.height = S;
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#1f2937';
  ctx.lineWidth = 3;
  ctx.beginPath();
  // 両端が丸い札（roundRect は古いiPadに無い）
  ctx.arc(S / 2, S / 2, S / 2 - 2, Math.PI * 0.5, Math.PI * 1.5);
  ctx.arc(canvas.width - S / 2, S / 2, S / 2 - 2, -Math.PI * 0.5, Math.PI * 0.5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.font = font; // 大きさを変えると設定が消えるため、もう一度
  ctx.fillStyle = '#111827';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(tag, canvas.width / 2, S / 2 + 2);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  // 拡大しても文字は同じ大きさ。奥の通り名は建物の陰に隠す（手前に描くと、屋根の上にあるように見える）
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, sizeAttenuation: false, alphaTest: 0.5 }));
  // 真上から見るとき（平面図の見方）は建物の下に隠れてしまうので、手前に出す
  sprite.onBeforeRender = (_r, _s, camera) => { sprite.material.depthTest = camera.matrixWorld.elements[9] < 0.95; };
  sprite.userData.aspect = canvas.width / S;
  return sprite;
}

export function createGrid(data: GridData) {
  const group = new THREE.Group();
  const ends: THREE.Vector3[] = [];
  const labels: THREE.Sprite[] = [];
  const dash: number[] = [];
  const at = (line: number[], i: number) => new THREE.Vector3(line[i * 2], data.y, line[i * 2 + 1]);

  const span = Math.max(1, ...data.axes.map(([, l]) => at(l, 0).distanceTo(at(l, l.length / 2 - 1))));
  const period = span / 45;
  for (const [tag, line] of data.axes) {
    const n = line.length / 2;
    for (let i = 0; i + 1 < n; i++) {
      const a = at(line, i), b = at(line, i + 1);
      const len = a.distanceTo(b);
      const put = (from: number, to: number) => {
        if (from < len) dash.push(...a.clone().lerp(b, from / len).toArray(), ...a.clone().lerp(b, Math.min(1, to / len)).toArray());
      };
      for (let d = 0; d < len; d += period) { put(d, d + period * 0.62); put(d + period * 0.76, d + period * 0.86); }
    }
    for (const p of [at(line, 0), at(line, n - 1)]) {
      const s = label(tag);
      s.position.copy(p);
      labels.push(s);
      ends.push(p);
      group.add(s);
    }
  }
  const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(dash, 3));
  const material = new THREE.LineBasicMaterial({ color: 0xc3cedb });
  group.add(new THREE.LineSegments(geometry, material));
  group.traverse((o) => o.layers.set(GRID_LAYER));

  return {
    group,
    /** 通り名の場所（全体表示で画面に入れるための点。モデルの中での座標） */
    ends: () => ends.map((p) => p.clone().add(group.position)),
    /** 置く高さを変える。null なら元の高さ（いちばん下の階） */
    moveTo(y: number | null) { group.position.y = y === null ? 0 : y - data.y; },
    /** 通り名を画面上でいつも同じ大きさにする。表示の高さ(px)が変わるたびに呼ぶ。 */
    resize(height: number, fov: number) {
      const h = (LABEL_PX * 2 * Math.tan((fov * Math.PI) / 360)) / height;
      for (const s of labels) s.scale.set(h * s.userData.aspect, h, 1);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      for (const s of labels) { s.material.map?.dispose(); s.material.dispose(); }
    },
  };
}

// 3Dモデルを画面いっぱいに収めるカメラの距離を求める。
import * as THREE from 'three';

/** 開いたとき・「全体表示」の向き（斜め上から） */
export const FIRST_VIEW = new THREE.Vector3(1, 0.7, 1).normalize();
// 右下の軸で切り替えられる向き。切り替えてもはみ出さないよう、いちばん遠くが要る向きに合わせる
// （真下からは普段見ないので、そのために小さく映ることのないよう除く）
const VIEWS = [FIRST_VIEW, ...[[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, -1]].map((v) => new THREE.Vector3(...v))];
const MARGIN = 1.1; // 通り名の文字の分と、まわりの余白

export const boxCorners = (b: THREE.Box3): THREE.Vector3[] =>
  [b.min.x, b.max.x].flatMap((x) => [b.min.y, b.max.y].flatMap((y) => [b.min.z, b.max.z].map((z) => new THREE.Vector3(x, y, z))));

/** center を見るカメラを、すべての点が写る距離まで離す。fov は縦の画角（度）。 */
export function fitDistance(points: THREE.Vector3[], center: THREE.Vector3, fov: number, aspect: number): number {
  const halfH = Math.tan((fov * Math.PI) / 360) / MARGIN;
  const halfW = halfH * aspect;
  const p = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3();
  let dist = 0;
  for (const dir of VIEWS) {
    right.set(0, 1, 0).cross(dir);
    if (right.lengthSq() < 1e-6) right.set(1, 0, 0); // 真上
    right.normalize();
    up.crossVectors(dir, right);
    for (const q of points) {
      p.subVectors(q, center);
      dist = Math.max(dist, p.dot(dir) + Math.abs(p.dot(right)) / halfW, p.dot(dir) + Math.abs(p.dot(up)) / halfH);
    }
  }
  return dist;
}

/**
 * 一覧で隠れる所（左の幅・上の高さ、px）をよけて、見ている所を残りの真ん中に写す。画角はそのまま。
 * 返すのは、残りの所だけで見た画角と縦横比（fitDistance に渡す）。
 */
export function aimBeside(camera: THREE.PerspectiveCamera, w: number, h: number, left: number, top: number): { fov: number; aspect: number } {
  camera.setViewOffset(w, h, -left / 2, -top / 2, w, h);
  return { fov: (Math.atan((Math.tan((camera.fov * Math.PI) / 360) * (h - top)) / h) * 360) / Math.PI, aspect: (w - left) / (h - top) };
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { boxCorners, fitDistance, FIRST_VIEW } from '../lib/fitView.ts';

const FOV = 50;
// その向き・距離に実際のカメラを置いて、点が画面のどこに写るか（-1〜1 が画面の中）
function edge(points: THREE.Vector3[], center: THREE.Vector3, dir: THREE.Vector3, dist: number, aspect: number) {
  const cam = new THREE.PerspectiveCamera(FOV, aspect, 0.1, 10000);
  if (Math.abs(dir.y) > 0.99) cam.up.set(0, 0, -1);
  cam.position.copy(dir).multiplyScalar(dist).add(center);
  cam.lookAt(center);
  cam.updateMatrixWorld();
  return Math.max(...points.map((p) => { const v = p.clone().project(cam); return Math.max(Math.abs(v.x), Math.abs(v.y)); }));
}
const views = [FIRST_VIEW, ...[[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, -1]].map((v) => new THREE.Vector3(...v))];

for (const [name, size] of [['高い建物', [22, 40, 22]], ['平たい建物', [60, 12, 30]]] as const) {
  for (const aspect of [1.7, 0.5]) {
    test(`${name}・縦横比${aspect}: 最初の向きと、真上・正面・横のどれでも、すべての点が画面に収まる`, () => {
      const center = new THREE.Vector3(5, 3, -7);
      const s = new THREE.Vector3(...size);
      const points = [
        ...boxCorners(new THREE.Box3().setFromCenterAndSize(center, s)),
        // 通り名: 建物の足元で、外へ5m出たところ
        ...[-1, 1].flatMap((k) => [new THREE.Vector3(k * (s.x / 2 + 5), -s.y / 2, 0), new THREE.Vector3(0, -s.y / 2, k * (s.z / 2 + 5))].map((p) => p.add(center))),
      ];
      const dist = fitDistance(points, center, FOV, aspect);
      const edges = views.map((d) => edge(points, center, d, dist, aspect));
      assert.ok(Math.max(...edges) <= 0.95, `はみ出し: ${edges}`);
      assert.ok(Math.max(...edges) > 0.85, `小さすぎ: ${edges}`);
    });
  }
}

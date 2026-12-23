import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { boxesOfParts, boxOfParts } from '../lib/ifcPick.ts';

// 2つの部材(7と8)が1つの形にまとまっていて、横へ10m・2倍に置かれている
const geometry = new THREE.BufferGeometry();
geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 2, 1, 5, 5, 5, 0, -1, 0], 3));
geometry.setAttribute('_part', new THREE.Float32BufferAttribute([7, 7, 8, 7], 1));
const mesh = new THREE.Mesh(geometry);
mesh.position.set(10, 0, 0);
mesh.scale.setScalar(2);
const root = new THREE.Group().add(mesh);
const size = (b: THREE.Box3 | undefined) => b && [b.min.toArray(), b.max.toArray()];

test('部材ごとの場所: 頼んだ部材だけを、置かれている場所で返す。形の無い部材は入れない', () => {
  const boxes = boxesOfParts(root, [7, 9]);
  assert.deepEqual([...boxes.keys()], [7]);
  assert.deepEqual(size(boxes.get(7)), [[10, -2, 0], [12, 4, 2]]);
});

test('番号の範囲を囲む箱', () => {
  assert.deepEqual(size(boxOfParts(root, 7, 8)), [[10, -2, 0], [20, 10, 10]]);
});

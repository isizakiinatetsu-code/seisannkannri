import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { boxesOfParts, boxOfAll } from '../lib/ifcPick.ts';

// 2つの部材(7と8)が1つの形にまとまっていて、横へ10m・2倍に置かれている
const geometry = new THREE.BufferGeometry();
geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 2, 1, 5, 5, 5, 0, -1, 0], 3));
geometry.setAttribute('_part', new THREE.Float32BufferAttribute([7, 7, 8, 7], 1));
const mesh = new THREE.Mesh(geometry);
mesh.position.set(10, 0, 0);
mesh.scale.setScalar(2);
const root = new THREE.Group().add(mesh);
const size = (b: THREE.Box3 | undefined) => b && [b.min.toArray(), b.max.toArray()];

test('部材ごとの場所: 置かれている場所で返す。形の無い部材は入れない', () => {
  const boxes = boxesOfParts(root);
  assert.deepEqual([...boxes.keys()], [7, 8]);
  assert.deepEqual(size(boxes.get(7)), [[10, -2, 0], [12, 4, 2]]);
  assert.deepEqual(size(boxes.get(8)), [[20, 10, 10], [20, 10, 10]]);
});

test('いくつかの部材をまとめて囲む箱。形の無い部材（9）は無視する', () => {
  const boxes = boxesOfParts(root);
  assert.deepEqual(size(boxOfAll(boxes, [7, 8, 9])), [[10, -2, 0], [20, 10, 10]]);
  assert.ok(boxOfAll(boxes, [9]).isEmpty());
});

test('変換した3Dモデルの、整数に縮めて詰めた頂点も同じように読む', () => {
  // 1つの頂点 = 位置(整数3つ)＋空き＋部材番号(小数1つ)。位置は 32767 が 1 にあたる
  const bytes = new ArrayBuffer(3 * 12), short = new Int16Array(bytes), float = new Float32Array(bytes);
  [[0, 0, 0, 3], [32767, -32767, 0, 3], [0, 0, 32767, 4]].forEach(([x, y, z, id], i) => { short.set([x, y, z], i * 6); float[i * 3 + 2] = id; });
  const packed = new THREE.BufferGeometry();
  packed.setAttribute('position', new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(short, 6), 3, 0, true));
  packed.setAttribute('_part', new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(float, 3), 1, 2));
  const boxes = boxesOfParts(new THREE.Group().add(new THREE.Mesh(packed)));
  assert.deepEqual([size(boxes.get(3)), size(boxes.get(4))], [[[0, -1, 0], [1, 0, 0]], [[0, 0, 1], [0, 0, 1]]]);
});

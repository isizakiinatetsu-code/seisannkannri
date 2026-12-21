#!/usr/bin/env node
/*
 * IFC(.ifc) → GLB(.glb) 変換ワーカー（サーバー側・別プロセスで実行）。
 *
 * なぜ別プロセスか: web-ifc の解析は同期的で数十秒〜数分・大量メモリを使うため、
 * 本体の Next サーバー内で動かすと全ユーザーが固まる。アップロードAPIはこのスクリプトを
 * 子プロセスとして起動し（キューで直列化）、即座に応答を返す。
 *
 * 流れ: IFC解析(web-ifc node版) → 色ごとにメッシュ抽出 → 位置で溶接(簡略化できる連結化)
 *       → 高さ軸を判定して正しい向き(柱ベースが下)に → glTF化 → meshopt圧縮 → GLB出力
 *       → DBの documents 行を更新(model_status/model_path)。
 *
 * CLI:   node --max-old-space-size=6144 scripts/ifc-to-glb.cjs <docId> <ifcPath> <glbPath> <glbPublicPath>
 * module: require して weld / detectUpAxis / orientQuaternion / convert をテストに使える。
 */
'use strict';
const fs = require('fs');
const path = require('path');

// ---- 幾何ヘルパ（テスト対象・副作用なし） ----

// 色キー（量子化して同色をまとめる）
function colorKey(c) { const q = (v) => Math.round(v * 100); return `${q(c.x)}_${q(c.y)}_${q(c.z)}_${q(c.w)}`; }

// 面法線から頂点法線を再計算
function recomputeNormals(pos, idx) {
  const nrm = new Float32Array(pos.length);
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    nrm[a] += nx; nrm[a + 1] += ny; nrm[a + 2] += nz;
    nrm[b] += nx; nrm[b + 1] += ny; nrm[b + 2] += nz;
    nrm[c] += nx; nrm[c + 1] += ny; nrm[c + 2] += nz;
  }
  for (let i = 0; i < nrm.length; i += 3) { const l = Math.hypot(nrm[i], nrm[i + 1], nrm[i + 2]) || 1; nrm[i] /= l; nrm[i + 1] /= l; nrm[i + 2] /= l; }
  return nrm;
}

// 位置で頂点を溶接する。web-ifc は面ごとに頂点を分けて出すため辺が共有されず、
// そのままでは簡略化も圧縮も効きにくい。同じ位置の頂点を1つに統合して連結メッシュにする。
function weld(pos, idx) {
  let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) { const v = pos[i + k]; if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v; }
  const tol = (Math.max(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) || 1) * 1e-5;
  const map = new Map(); const nv = []; const vw = new Int32Array(pos.length / 3);
  for (let o = 0; o < pos.length / 3; o++) {
    const x = pos[o * 3], y = pos[o * 3 + 1], z = pos[o * 3 + 2];
    const key = Math.round(x / tol) + '_' + Math.round(y / tol) + '_' + Math.round(z / tol);
    let w = map.get(key); if (w === undefined) { w = nv.length / 3; map.set(key, w); nv.push(x, y, z); } vw[o] = w;
  }
  const wi = new Uint32Array(idx.length); for (let k = 0; k < idx.length; k++) wi[k] = vw[idx[k]];
  return { pos: Float32Array.from(nv), idx: wi };
}

// バウンディングボックスの一番長い軸を「高さ軸」とみなす（多層の鉄骨建物は高さが最長）。
// 0=X, 1=Y, 2=Z を返す。
function detectUpAxis(extent) {
  let up = 0; if (extent[1] > extent[up]) up = 1; if (extent[2] > extent[up]) up = 2; return up;
}

// 高さ軸→three.jsの上(+Y)へ、かつ軸の最小側(ベース)が下になる回転クォータニオン [x,y,z,w]。
function orientQuaternion(upAxis) {
  const s = Math.SQRT1_2; // sin45 = cos45
  if (upAxis === 1) return [0, 0, 0, 1];      // 既にY-up（このIFCはこれ）
  if (upAxis === 2) return [-s, 0, 0, s];     // Z-up: X軸まわり-90°（+Z→+Y, 最小Z→下）
  return [0, 0, s, s];                         // X-up: Z軸まわり+90°（+X→+Y, 最小X→下）
}

// ---- IFC抽出＋GLB化本体 ----

// IFCバイト列 → 色グループ配列 [{color:[r,g,b,a], pos, nrm, idx}]（溶接・向き補正・法線再計算済み）
async function extractGroups(ifcBytes, opts = {}) {
  const ratio = opts.ratio ?? 1.0; // 1.0=間引きなし（フル原寸）
  const { IfcAPI } = require('web-ifc');
  const api = new IfcAPI();
  try { await api.Init(); } catch (_e) { api.SetWasmPath(path.dirname(require.resolve('web-ifc/web-ifc-node.wasm')) + '/'); await api.Init(); }
  const modelID = api.OpenModel(new Uint8Array(ifcBytes), { COORDINATE_TO_ORIGIN: true });
  const groups = new Map();
  api.StreamAllMeshes(modelID, (mesh) => {
    const pl = mesh.geometries, n = pl.size();
    for (let i = 0; i < n; i++) {
      const pg = pl.get(i);
      const geo = api.GetGeometry(modelID, pg.geometryExpressID);
      const vS = geo.GetVertexDataSize(), iS = geo.GetIndexDataSize();
      if (vS > 0 && iS > 0) {
        const verts = api.GetVertexArray(geo.GetVertexData(), vS);
        const indices = api.GetIndexArray(geo.GetIndexData(), iS);
        const te = pg.flatTransformation;
        const key = colorKey(pg.color);
        let g = groups.get(key);
        if (!g) { g = { color: [pg.color.x, pg.color.y, pg.color.z, pg.color.w], pos: [], idx: [], base: 0 }; groups.set(key, g); }
        const vcc = verts.length / 6;
        for (let v = 0; v < verts.length; v += 6) {
          const x = verts[v], y = verts[v + 1], z = verts[v + 2];
          g.pos.push(te[0] * x + te[4] * y + te[8] * z + te[12], te[1] * x + te[5] * y + te[9] * z + te[13], te[2] * x + te[6] * y + te[10] * z + te[14]);
        }
        for (let k = 0; k < indices.length; k++) g.idx.push(g.base + indices[k]);
        g.base += vcc;
      }
      geo.delete();
    }
  });
  api.CloseModel(modelID);

  // 生座標の全体バウンディングボックス → 高さ軸判定
  let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (const g of groups.values()) { const p = g.pos; for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { const v = p[i + k]; if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v; } }
  const extent = [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]];
  const upAxis = detectUpAxis(extent);
  const quat = orientQuaternion(upAxis);

  // 溶接＋（任意の簡略化は将来用、既定は等倍）＋法線再計算
  let MeshoptSimplifier = null;
  if (ratio < 0.999) { ({ MeshoptSimplifier } = require('meshoptimizer')); await MeshoptSimplifier.ready; }
  const out = [];
  for (const g of groups.values()) {
    if (!g.idx.length) continue;
    const pos0 = Float32Array.from(g.pos), idx0 = Uint32Array.from(g.idx);
    const w = weld(pos0, idx0);
    let outPos = w.pos, outIdx = w.idx;
    if (MeshoptSimplifier) {
      const target = Math.max(3, Math.floor((w.idx.length * ratio) / 3) * 3);
      const [dst] = MeshoptSimplifier.simplify(w.idx, w.pos, 3, target, 1.0, []);
      const remap = new Int32Array(w.pos.length / 3).fill(-1); let n2 = 0; const ni = new Uint32Array(dst.length);
      for (let i = 0; i < dst.length; i++) { const o = dst[i]; let r = remap[o]; if (r < 0) { r = n2++; remap[o] = r; } ni[i] = r; }
      const np = new Float32Array(n2 * 3);
      for (let o = 0; o < remap.length; o++) { const r = remap[o]; if (r >= 0) { np[r * 3] = w.pos[o * 3]; np[r * 3 + 1] = w.pos[o * 3 + 1]; np[r * 3 + 2] = w.pos[o * 3 + 2]; } }
      outPos = np; outIdx = ni;
    }
    out.push({ color: g.color, pos: outPos, nrm: recomputeNormals(outPos, outIdx), idx: outIdx });
  }
  return { groups: out, quat, upAxis, extent };
}

// 色グループ → gltf-transform Document → meshopt圧縮 → GLB(Uint8Array)
async function groupsToGlb(groups, quat) {
  const { Document, NodeIO } = require('@gltf-transform/core');
  const { reorder, quantize } = require('@gltf-transform/functions');
  const { EXTMeshoptCompression, KHRMeshQuantization } = require('@gltf-transform/extensions');
  const { MeshoptEncoder } = require('meshoptimizer');
  await MeshoptEncoder.ready;

  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene();
  const node = doc.createNode('model').setRotation(quat);
  scene.addChild(node);
  const mesh = doc.createMesh();
  node.setMesh(mesh);
  for (const g of groups) {
    const pos = doc.createAccessor().setType('VEC3').setArray(g.pos).setBuffer(buffer);
    const nrm = doc.createAccessor().setType('VEC3').setArray(g.nrm).setBuffer(buffer);
    const idx = doc.createAccessor().setType('SCALAR').setArray(g.idx).setBuffer(buffer);
    const a = g.color[3];
    const mat = doc.createMaterial()
      .setBaseColorFactor([g.color[0], g.color[1], g.color[2], a])
      .setMetallicFactor(0.1).setRoughnessFactor(0.75)
      .setDoubleSided(true)
      .setAlphaMode(a < 0.98 ? 'BLEND' : 'OPAQUE');
    const prim = doc.createPrimitive().setAttribute('POSITION', pos).setAttribute('NORMAL', nrm).setIndices(idx).setMaterial(mat);
    mesh.addPrimitive(prim);
  }

  // 圧縮に向けて並べ替え＋量子化（位置16bit=約0.6mm精度, 法線8bit）→ meshopt圧縮
  await doc.transform(
    reorder({ encoder: MeshoptEncoder, target: 'size' }),
    quantize({ quantizePosition: 16, quantizeNormal: 8 }),
  );
  doc.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  const io = new NodeIO()
    .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
  return io.writeBinary(doc); // Uint8Array
}

async function convert(ifcBytes, opts = {}) {
  const { groups, quat, upAxis, extent } = await extractGroups(ifcBytes, opts);
  const glb = await groupsToGlb(groups, quat);
  const verts = groups.reduce((s, g) => s + g.pos.length / 3, 0);
  const tris = groups.reduce((s, g) => s + g.idx.length / 3, 0);
  return { glb, stats: { upAxis, extent, groups: groups.length, verts, tris, glbBytes: glb.length } };
}

// ---- DB更新 ----

async function updateDb(docId, status, modelPath) {
  const url = process.env.DATABASE_URL;
  if (!url || !docId) return; // ローカル検証(DBなし)ではスキップ
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: url });
  try {
    await pool.query('update documents set model_status = $1, model_path = $2 where id = $3', [status, modelPath, docId]);
  } finally { await pool.end(); }
}

// ---- CLI ----

if (require.main === module) {
  (async () => {
    const [docId, ifcPath, glbPath, glbPublic] = process.argv.slice(2);
    if (!ifcPath || !glbPath) { console.error('usage: ifc-to-glb.cjs <docId> <ifcPath> <glbPath> <glbPublicPath>'); process.exit(2); }
    const t0 = Date.now();
    try {
      const bytes = fs.readFileSync(ifcPath);
      const { glb, stats } = await convert(bytes, {});
      fs.writeFileSync(glbPath, Buffer.from(glb.buffer, glb.byteOffset, glb.byteLength));
      await updateDb(docId, 'ready', glbPublic || null);
      console.log('IFC→GLB OK', JSON.stringify(stats), `${((Date.now() - t0) / 1000).toFixed(1)}s`);
    } catch (e) {
      console.error('IFC→GLB FAILED', e && e.stack ? e.stack : e);
      try { await updateDb(docId, 'failed', null); } catch (_e) { /* ignore */ }
      process.exit(1);
    }
  })();
}

module.exports = { weld, recomputeNormals, detectUpAxis, orientQuaternion, extractGroups, groupsToGlb, convert };

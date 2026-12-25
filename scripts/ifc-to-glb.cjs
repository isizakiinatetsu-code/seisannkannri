#!/usr/bin/env node
/*
 * IFC(.ifc) → GLB(.glb) 変換（サーバー側・別プロセスで実行）。
 *
 * 時間のほぼ全ては web-ifc の形状計算（ボルト穴の切り欠き等）で、1プロセスでは順番にしか
 * 進まない。そこで部材を分担して複数の子プロセスで並列に計算し、最後に1つのGLBへまとめる。
 *
 * 流れ: 親が並列数を決める → 子(--part i n)が担当部材を抽出し中間ファイルへ → 親が合成・圧縮。
 *
 * - 向き: web-ifc は常に「Y が上」で出力する。見た目の寸法から高さ軸を推測してはいけない
 *   （横に長い建物が横倒しになる）。
 * - 精度: 頂点の統合は部材ごと・0.05mm以内だけ。座標の量子化(16bit)は約12m角の区画ごとに行う。
 * - 法線は持たない。ビューア側が面ごとの陰影(flatShading)で描くので、鋼材の角がくっきり出る。
 * - 部材情報: 頂点ごとに「何番目の部材か」(_PART)を持ち、名前・断面・材質などの表を
 *   シーンの extras.parts に入れる。形は lib/ifcParts.ts の PartTable。
 * - 通り芯: 名前と線を extras.grid に入れる。形は lib/ifcGrid.ts の GridData。
 * - 階: 名前と高さ(m)を extras.floors に [[名前, 高さ], …] で入れる。使うのは lib/ifcFloors.ts。
 * - DBは触らない。成否は終了コードで返し、状態の更新は lib/prepareQueue.ts が行う。
 *
 * CLI: node scripts/ifc-to-glb.cjs <ifcPath> <glbPath>
 *      標準出力の「@progress <0-100>」が進捗。
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const WELD_M = 0.00005; // 頂点を同じとみなす距離(m)
const CELL_M = 12; // 量子化の区画(m)
const MAX_CELLS = 120; // これを超える広い敷地では区画を大きくして描画負荷を抑える
const MAX_WORKERS = 6;

// ---- 部品（テスト対象） ----

// 1部材ぶんの頂点を位置で統合し、潰れた三角形を捨てる。pos は [x,y,z,...]。
function weld(pos, idx) {
  const n = pos.length / 3;
  let cap = 16;
  while (cap < n * 2) cap *= 2;
  const table = new Int32Array(cap).fill(-1);
  const remap = new Uint32Array(n);
  const keys = [];
  const out = [];
  for (let v = 0; v < n; v++) {
    const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
    const kx = Math.round(x / WELD_M), ky = Math.round(y / WELD_M), kz = Math.round(z / WELD_M);
    let h = (Math.imul(kx, 73856093) ^ Math.imul(ky, 19349663) ^ Math.imul(kz, 83492791)) & (cap - 1);
    for (;;) {
      const e = table[h];
      if (e < 0) {
        const id = out.length / 3;
        table[h] = id;
        keys.push(kx, ky, kz);
        out.push(x, y, z);
        remap[v] = id;
        break;
      }
      if (keys[e * 3] === kx && keys[e * 3 + 1] === ky && keys[e * 3 + 2] === kz) { remap[v] = e; break; }
      h = (h + 1) & (cap - 1);
    }
  }
  const tri = [];
  for (let t = 0; t + 2 < idx.length; t += 3) {
    const a = remap[idx[t]], b = remap[idx[t + 1]], c = remap[idx[t + 2]];
    if (a !== b && b !== c && a !== c) tri.push(a, b, c);
  }
  return { pos: out, idx: tri };
}

// 並列数。1プロセスあたりの使用メモリを見積もり、空きメモリの7割・CPU-1・上限のいずれも超えない。
function chooseWorkers({ fileBytes, cpus, freeMem }) {
  const each = 300e6 + fileBytes * 8;
  return Math.max(1, Math.min(MAX_WORKERS, cpus - 1, Math.floor((freeMem * 0.7) / each)));
}

// 伸びる TypedArray（通常の配列は1要素8バイト＋再確保で数GBに膨らむため使わない）
class Grow {
  constructor(Type) { this.a = new Type(3072); this.n = 0; }
  reserve(m) {
    if (this.n + m <= this.a.length) return;
    let c = this.a.length * 2;
    while (c < this.n + m) c *= 2;
    const b = new this.a.constructor(c);
    b.set(this.a.subarray(0, this.n));
    this.a = b;
  }
  view() { return this.a.subarray(0, this.n); }
}

// ---- 子プロセス: 担当部材の形状を抽出 ----

function linesOf(api, model, type) {
  const v = api.GetLineIDsWithType(model, type);
  return Array.from({ length: v.size() }, (_, i) => v.get(i));
}

// 全部材を決まった順に並べる。並び順＝部材の番号なので、どの子プロセスでも同じ結果になること。
// 同じ製品（柱1本・梁1本などの集まり）の部材は番号が連続する（表示側で製品全体を範囲で光らせるため）。
function listElements(api, model) {
  const { IFCOPENINGELEMENT, IFCOPENINGSTANDARDCASE, IFCSPACE, IFCRELAGGREGATES } = require('web-ifc');
  const skip = new Set([IFCOPENINGELEMENT, IFCOPENINGSTANDARDCASE, IFCSPACE]);
  const typeOf = new Map(); // 行番号 → 型
  for (const type of api.GetIfcEntityList(model)) {
    if (skip.has(type) || !api.IsIfcElement(type)) continue;
    for (const id of linesOf(api, model, type)) typeOf.set(id, type);
  }
  const parent = new Map(); // 部材 → 製品
  for (const id of linesOf(api, model, IFCRELAGGREGATES)) {
    const rel = api.GetLine(model, id);
    const p = rel.RelatingObject?.value;
    if (!typeOf.has(p)) continue; // 階や建物への所属は製品ではない
    for (const o of rel.RelatedObjects ?? []) if (typeOf.has(o.value)) parent.set(o.value, p);
  }
  const key = (id) => parent.get(id) ?? id;
  const own = (id) => (parent.has(id) ? 1 : 0); // 製品そのものは部材の前に置き、連続を崩さない
  const ids = [...typeOf.keys()].sort((a, b) => key(a) - key(b) || own(a) - own(b) || a - b);
  return { ids, parent, typeOf };
}

// 部材の名前・断面・材質・属性の表。同じ文字が大量に出るので、文字列は1か所にまとめて番号で指す。
function readPartTable(api, model, { ids, parent, typeOf }) {
  const { IFCRELDEFINESBYPROPERTIES, IFCRELASSOCIATESMATERIAL, IFCRELCONTAINEDINSPATIALSTRUCTURE, IFCBUILDINGSTOREY } = require('web-ifc');
  const push = (map, k, v) => { const a = map.get(k); if (a) a.push(v); else map.set(k, [v]); };
  const psets = new Map(); // 部材 → プロパティセットの行番号
  for (const id of linesOf(api, model, IFCRELDEFINESBYPROPERTIES)) {
    const rel = api.GetLine(model, id);
    for (const d of [rel.RelatingPropertyDefinition].flat()) {
      for (const o of rel.RelatedObjects ?? []) if (d && typeOf.has(o.value)) push(psets, o.value, d.value);
    }
  }
  const material = new Map();
  for (const id of linesOf(api, model, IFCRELASSOCIATESMATERIAL)) {
    const rel = api.GetLine(model, id);
    const name = rel.RelatingMaterial && api.GetLine(model, rel.RelatingMaterial.value)?.Name?.value;
    if (name) for (const o of rel.RelatedObjects ?? []) material.set(o.value, name);
  }
  const floor = new Map(); // 部材 → 置かれている階
  for (const id of linesOf(api, model, IFCRELCONTAINEDINSPATIALSTRUCTURE)) {
    const rel = api.GetLine(model, id), place = rel.RelatingStructure?.value;
    if (!place || api.GetLineType(model, place) !== IFCBUILDINGSTOREY) continue;
    const name = api.GetLine(model, place).Name?.value;
    if (name) for (const o of rel.RelatedElements ?? []) floor.set(o.value, name);
  }

  const s = [];
  const at = new Map();
  const intern = (v) => { let i = at.get(v); if (i === undefined) { i = s.push(v) - 1; at.set(v, i); } return i; };
  const setCache = new Map();
  const readSet = (id) => {
    let kv = setCache.get(id);
    if (!kv) {
      kv = [];
      for (const h of api.GetLine(model, id)?.HasProperties ?? []) {
        const q = api.GetLine(model, h.value);
        const v = q?.NominalValue?.value; // 単一の値だけを扱う
        if (q?.Name?.value && v !== undefined && v !== null) kv.push([q.Name.value, typeof v === 'number' ? v : String(v)]);
      }
      setCache.set(id, kv);
    }
    return kv;
  };
  const indexOf = new Map(ids.map((id, i) => [id, i]));
  const p = ids.map((id) => {
    const line = api.GetLine(model, id);
    const row = new Map([
      ['@class', api.GetNameFromTypeCode(typeOf.get(id)).toUpperCase()],
      ['@name', line.Name?.value], ['@desc', line.Description?.value], ['@type', line.ObjectType?.value],
      ['@mat', material.get(id)],
    ]);
    for (const set of psets.get(id) ?? []) for (const [k, v] of readSet(set)) if (!row.has(k)) row.set(k, v);
    if (!row.has('Data_Floor')) row.set('@floor', floor.get(id));
    const out = [parent.has(id) ? indexOf.get(parent.get(id)) : -1];
    for (const [k, v] of row) if (v !== undefined && v !== null && String(v).trim() !== '') out.push(intern(k), intern(v));
    return out;
  });
  return { s, p };
}

// 配置された点を、建物全体の座標（Zが上・m）へ移す関数。長さの単位が分からなければ null。
function worldOf(api, model) {
  const { IFCSIUNIT } = require('web-ifc');
  const PREFIX = { MILLI: 1e-3, CENTI: 1e-2, DECI: 1e-1 };
  const unit = linesOf(api, model, IFCSIUNIT).map((id) => api.GetLine(model, id)).find((u) => u.UnitType?.value === 'LENGTHUNIT');
  if (!unit) return null;
  const scale = unit.Prefix ? PREFIX[unit.Prefix.value] : 1;
  if (!scale) return null;

  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unitVec = (v) => { const l = Math.hypot(...v) || 1; return v.map((q) => q / l); };
  return (p, placement) => {
    for (let pl = placement; pl; pl = pl.PlacementRelTo) {
      const a = pl.RelativePlacement;
      const z = a.Axis ? unitVec(nums(a.Axis.DirectionRatios)) : [0, 0, 1];
      const y = unitVec(cross(z, a.RefDirection ? nums(a.RefDirection.DirectionRatios) : [1, 0, 0]));
      const x = cross(y, z);
      const o = nums(a.Location.Coordinates);
      p = [0, 1, 2].map((k) => x[k] * p[0] + y[k] * p[1] + z[k] * p[2] + o[k]);
    }
    return p.map((q) => q * scale);
  };
}
// web-ifc は座標を {value}、向き(DirectionRatios)をただの数で返す
const nums = (p) => [0, 1, 2].map((k) => (typeof p?.[k] === 'number' ? p[k] : p?.[k]?.value ?? 0));

// 階の名前と高さ。形状と同じ単位(m)で返す。無ければ null。
function readFloors(api, model) {
  const { IFCBUILDINGSTOREY } = require('web-ifc');
  const toWorld = worldOf(api, model);
  if (!toWorld) return null;
  // 置き場所の書かれていない階は、書かれている高さ(Elevation)をそのまま使う
  const floors = linesOf(api, model, IFCBUILDINGSTOREY).map((id) => api.GetLine(model, id, true)).filter((f) => f.Name?.value)
    .map((f) => [f.Name.value, toWorld([0, 0, f.ObjectPlacement ? 0 : f.Elevation?.value ?? 0], f.ObjectPlacement)[2]]);
  return floors.length ? floors : null;
}

// 通り芯。形状と同じ向き・単位（Yが上・m）の座標で返す。無ければ null。
function readGrid(api, model) {
  const { IFCGRID } = require('web-ifc');
  const toWorld = worldOf(api, model);
  if (!toWorld) return null;

  // 階ごとに同じ通りが入っているので、下の階から順に、まだ無い名前だけを採る
  const found = [];
  for (const id of linesOf(api, model, IFCGRID)) {
    const grid = api.GetLine(model, id, true);
    for (const axis of [grid.UAxes, grid.VAxes, grid.WAxes].flatMap((a) => a ?? [])) {
      const points = axis.AxisCurve?.Points; // 直線・折れ線だけを扱う
      if (!axis.AxisTag?.value || !Array.isArray(points) || points.length < 2) continue;
      const world = points.map((q) => toWorld(nums(q.Coordinates), grid.ObjectPlacement));
      found.push({ tag: axis.AxisTag.value, y: world[0][2], line: world.flatMap((q) => [q[0], -q[1]]) });
    }
  }
  if (!found.length) return null;
  found.sort((a, b) => a.y - b.y); // 安定ソートなので、同じ階の中の並びは変わらない
  const axes = new Map();
  for (const f of found) if (!axes.has(f.tag)) axes.set(f.tag, f.line);
  return { y: found[0].y, axes: [...axes] };
}

async function extractPart(ifcPath, part, parts, outPath, onProgress) {
  const { IfcAPI } = require('web-ifc');
  const api = new IfcAPI();
  api.SetWasmPath(path.dirname(require.resolve('web-ifc')) + path.sep, true);
  await api.Init();
  // 原点寄せ(COORDINATE_TO_ORIGIN)は「最初に読んだ部材」が基準になり子ごとに食い違うため使わず、
  // 倍精度の配置行列に対して自前で引く。
  const model = api.OpenModel(new Uint8Array(fs.readFileSync(ifcPath)), { COORDINATE_TO_ORIGIN: false });
  if (model < 0) throw new Error('IFCとして読み込めませんでした');
  const elements = listElements(api, model);
  const table = part === 0 ? readPartTable(api, model, elements) : null; // 表は1つでよい
  // 通り芯と階の高さはおまけなので、読めない書き方でもモデルは作る
  const extra = (read, what) => {
    if (part !== 0) return null;
    try { return read(api, model); } catch (e) { console.error(`${what}を読み取れませんでした:`, e.message); return null; }
  };
  const grid = extra(readGrid, '通り芯'), floors = extra(readFloors, '階の高さ');
  const numbers = new Map(elements.ids.map((id, i) => [id, i]));
  const ids = elements.ids.filter((_, i) => i % parts === part);

  let origin = null;
  const groups = new Map();
  let last = -1;
  api.StreamMeshes(model, ids, (mesh, index) => {
    const number = numbers.get(mesh.expressID);
    for (let i = 0, n = mesh.geometries.size(); i < n; i++) {
      const pg = mesh.geometries.get(i);
      const geo = api.GetGeometry(model, pg.geometryExpressID);
      const vs = geo.GetVertexDataSize(), is = geo.GetIndexDataSize();
      if (vs > 0 && is > 0) {
        const v = api.GetVertexArray(geo.GetVertexData(), vs); // [x,y,z,nx,ny,nz,...]
        const m = pg.flatTransformation;
        const count = v.length / 6;
        const abs = new Float64Array(count * 3);
        const mid = [0, 0, 0];
        for (let k = 0; k < count; k++) {
          const x = v[k * 6], y = v[k * 6 + 1], z = v[k * 6 + 2];
          for (let r = 0; r < 3; r++) {
            const w = m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r];
            abs[k * 3 + r] = w;
            mid[r] += w / count;
          }
        }
        if (mid.every(Number.isFinite)) {
          if (!origin) origin = mid.map(Math.round);
          for (let k = 0; k < abs.length; k++) abs[k] -= origin[k % 3];
          const w = weld(abs, api.GetIndexArray(geo.GetIndexData(), is));
          const c = pg.color;
          const color = [c.x, c.y, c.z, c.w].map((q) => Math.round(q * 100) / 100);
          const cell = mid.map((q) => Math.floor(q / CELL_M));
          const key = JSON.stringify([color, cell]);
          let g = groups.get(key);
          if (!g) { g = { color, cell, pos: new Grow(Float32Array), idx: new Grow(Uint32Array), part: new Grow(Float32Array) }; groups.set(key, g); }
          const base = g.pos.n / 3;
          g.pos.reserve(w.pos.length); g.pos.a.set(w.pos, g.pos.n); g.pos.n += w.pos.length;
          g.part.reserve(w.pos.length / 3); g.part.a.fill(number, g.part.n, g.part.n + w.pos.length / 3); g.part.n += w.pos.length / 3;
          g.idx.reserve(w.idx.length);
          for (let k = 0; k < w.idx.length; k++) g.idx.a[g.idx.n++] = base + w.idx[k];
        }
      }
      geo.delete(); // WASMメモリを解放
    }
    const pct = Math.floor(((index + 1) / ids.length) * 100);
    if (pct !== last) { last = pct; onProgress(pct); }
  });
  api.CloseModel(model);

  // 中間ファイル: [ヘッダ長 u32][ヘッダJSON(4の倍数に空白詰め)][位置・インデックス・部材番号…]
  const list = [...groups.values()].filter((g) => g.idx.n > 0);
  let head = JSON.stringify({
    origin: origin || [0, 0, 0],
    table,
    grid,
    floors,
    groups: list.map((g) => ({ color: g.color, cell: g.cell, pos: g.pos.n, idx: g.idx.n })),
  });
  head = Buffer.from(head + ' '.repeat((4 - (Buffer.byteLength(head) % 4)) % 4));
  const len = Buffer.alloc(4);
  len.writeUInt32LE(head.length);
  const fd = fs.openSync(outPath, 'w');
  try {
    const put = (b) => { for (let o = 0; o < b.length;) o += fs.writeSync(fd, b, o, b.length - o); };
    put(len); put(head);
    for (const g of list) for (const a of [g.pos.view(), g.idx.view(), g.part.view()]) put(Buffer.from(a.buffer, a.byteOffset, a.byteLength));
  } finally { fs.closeSync(fd); }
}

function readPart(file) {
  const b = fs.readFileSync(file);
  const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
  const hl = b.readUInt32LE(0);
  const head = JSON.parse(b.toString('utf8', 4, 4 + hl));
  let o = 4 + hl;
  for (const g of head.groups) {
    g.pos = new Float32Array(ab, o, g.pos); o += g.pos.byteLength;
    g.idx = new Uint32Array(ab, o, g.idx); o += g.idx.byteLength;
    g.part = new Float32Array(ab, o, g.pos.length / 3); o += g.part.byteLength;
  }
  return head;
}

// ---- 親プロセス: 分担・合成・圧縮 ----

function runPart(ifcPath, part, parts, outPath, onProgress) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [__filename, '--part', String(part), String(parts), ifcPath, outPath], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let err = '';
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d;
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const l of lines) { const m = /^@progress (\d+)/.exec(l); if (m) onProgress(Number(m[1])); }
    });
    child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`部材の抽出に失敗(${part + 1}/${parts}, code=${code}, signal=${signal}) ${err}`));
    });
  });
}

async function buildGlb(partFiles) {
  const { Document, NodeIO } = require('@gltf-transform/core');
  const { reorder, quantize } = require('@gltf-transform/functions');
  const { EXTMeshoptCompression, KHRMeshQuantization } = require('@gltf-transform/extensions');
  const { MeshoptEncoder } = require('meshoptimizer');
  await MeshoptEncoder.ready;

  const files = partFiles.map(readPart);
  const parts = files.filter((p) => p.groups.length);
  if (!parts.length) throw new Error('表示できる部材がありません');
  const origin = parts[0].origin;

  // 区画が多すぎる場合は、上限に収まるまで区画を2倍ずつ大きくする
  let scale = 1;
  const cellKey = (c) => c.map((q) => Math.floor(q / scale)).join(',');
  while (new Set(parts.flatMap((p) => p.groups.map((g) => cellKey(g.cell)))).size > MAX_CELLS) scale *= 2;

  const cells = new Map(); // 区画 → 色 → 断片の配列
  for (const p of parts) {
    const shift = p.origin.map((q, k) => q - origin[k]);
    for (const g of p.groups) {
      const ck = cellKey(g.cell), col = g.color.join(',');
      if (!cells.has(ck)) cells.set(ck, new Map());
      const colors = cells.get(ck);
      if (!colors.has(col)) colors.set(col, []);
      colors.get(col).push({ ...g, shift });
    }
  }

  const doc = new Document();
  const buffer = doc.createBuffer();
  const mm = (q) => Math.round(q * 1000) / 1000;
  const grid = files.find((p) => p.grid)?.grid;
  if (grid) {
    grid.y = mm(grid.y - origin[1]);
    grid.axes = grid.axes.map(([tag, line]) => [tag, line.map((q, k) => mm(q - origin[k % 2 ? 2 : 0]))]);
  }
  const floors = files.find((p) => p.floors)?.floors.map(([name, y]) => [name, mm(y - origin[1])]);
  const scene = doc.createScene().setExtras({ parts: files.find((p) => p.table).table, ...(grid && { grid }), ...(floors && { floors }) });
  const materials = new Map();
  let verts = 0, tris = 0;
  for (const [ck, colors] of cells) {
    const mesh = doc.createMesh();
    scene.addChild(doc.createNode(ck).setMesh(mesh));
    for (const [col, list] of colors) {
      const pos = new Float32Array(list.reduce((s, g) => s + g.pos.length, 0));
      const idx = new Uint32Array(list.reduce((s, g) => s + g.idx.length, 0));
      const part = new Float32Array(pos.length / 3);
      let po = 0, io = 0;
      for (const g of list) {
        const base = po / 3;
        part.set(g.part, base);
        for (let k = 0; k < g.pos.length; k++) pos[po + k] = g.pos[k] + g.shift[k % 3];
        for (let k = 0; k < g.idx.length; k++) idx[io + k] = base + g.idx[k];
        po += g.pos.length; io += g.idx.length;
      }
      verts += pos.length / 3; tris += idx.length / 3;
      if (!materials.has(col)) {
        const c = list[0].color;
        materials.set(col, doc.createMaterial().setBaseColorFactor(c).setMetallicFactor(0.1).setRoughnessFactor(0.75)
          .setDoubleSided(true).setAlphaMode(c[3] < 0.98 ? 'BLEND' : 'OPAQUE'));
      }
      mesh.addPrimitive(doc.createPrimitive()
        .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(pos).setBuffer(buffer))
        .setAttribute('_PART', doc.createAccessor().setType('SCALAR').setArray(part).setBuffer(buffer))
        .setIndices(doc.createAccessor().setType('SCALAR').setArray(idx).setBuffer(buffer))
        .setMaterial(materials.get(col)));
    }
  }
  await doc.transform(reorder({ encoder: MeshoptEncoder, target: 'size' }), quantize({ quantizePosition: 16, pattern: /^POSITION$/ }));
  doc.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  const glb = await new NodeIO()
    .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder })
    .writeBinary(doc);
  return { glb, stats: { cells: cells.size, colors: materials.size, verts, tris, glbBytes: glb.length } };
}

async function convertFile(ifcPath, glbPath, opts = {}) {
  const onProgress = opts.onProgress || (() => {});
  const workers = opts.workers || chooseWorkers({
    fileBytes: fs.statSync(ifcPath).size,
    cpus: os.availableParallelism(),
    freeMem: os.freemem(),
  });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ifc-to-glb-'));
  const out = `${glbPath}.tmp`; // 書き終えてから改名する（途中のファイルを配信しない）
  try {
    const files = Array.from({ length: workers }, (_, i) => path.join(tmp, `${i}.bin`));
    const pct = new Array(workers).fill(0);
    const run = (i) => runPart(ifcPath, i, workers, files[i], (p) => {
      pct[i] = p;
      onProgress(Math.floor((pct.reduce((a, b) => a + b, 0) / workers) * 0.95));
    });
    const results = await Promise.allSettled(files.map((_, i) => run(i)));
    // メモリ不足などで落ちた担当分は、他が終わって空いた状態で1つずつやり直す
    for (let i = 0; i < workers; i++) {
      if (results[i].status === 'fulfilled') continue;
      if (workers === 1) throw results[i].reason;
      console.error('再試行:', results[i].reason.message);
      await run(i);
    }
    const { glb, stats } = await buildGlb(files);
    fs.writeFileSync(out, glb);
    fs.renameSync(out, glbPath);
    onProgress(100);
    return { workers, ...stats };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(out, { force: true });
  }
}

// ---- CLI ----

if (require.main === module) {
  (async () => {
    const args = process.argv.slice(2);
    const progress = (p) => process.stdout.write(`@progress ${p}\n`);
    try { os.setPriority(10); } catch { /* 優先度を下げられなくても続ける */ }
    if (args[0] === '--part') {
      await extractPart(args[3], Number(args[1]), Number(args[2]), args[4], progress);
      return;
    }
    const [ifcPath, glbPath] = args;
    if (!ifcPath || !glbPath) throw new Error('usage: ifc-to-glb.cjs <ifcPath> <glbPath>');
    const t0 = Date.now();
    let last = -1;
    const stats = await convertFile(ifcPath, glbPath, { onProgress: (p) => { if (p !== last) { last = p; progress(p); } } });
    console.log('IFC→GLB OK', JSON.stringify(stats), `${((Date.now() - t0) / 1000).toFixed(1)}s`);
  })().catch((e) => {
    console.error(e && e.stack ? e.stack : e);
    process.exitCode = 1;
  });
}

module.exports = { weld, chooseWorkers, convertFile };

// IFC（BIM 3Dモデル）を別スレッド（Web Worker）で解析する。
// 40MBのIFCで解析に数十秒かかるため、メインスレッド（画面）を止めないようWorkerで処理し、
// 進捗（index/total）を送る。解析後は「色ごとにまとめた頂点/法線/インデックス」を
// メインスレッドへ転送し、three.js で表示する。PC推奨（大きいモデルはメモリ・時間を要する）。
import { IfcAPI } from 'web-ifc';

// self へ型安全に postMessage するためのラッパ（webworker lib 非依存）。
const ctx = self as unknown as { postMessage: (m: unknown, t?: Transferable[]) => void };
const post = (m: unknown, t?: Transferable[]) => ctx.postMessage(m, t ?? []);

type Group = {
  color: [number, number, number, number];
  pos: number[];
  nrm: number[];
  idx: number[];
  base: number; // そのグループ内の現在の頂点数（インデックスのオフセット）
};

function colorKey(c: { x: number; y: number; z: number; w: number }): string {
  const q = (v: number) => Math.round(v * 100);
  return `${q(c.x)}_${q(c.y)}_${q(c.z)}_${q(c.w)}`;
}

self.addEventListener('message', async (ev: MessageEvent) => {
  const data = ev.data as { buffer?: ArrayBuffer };
  if (!data?.buffer) return;

  const api = new IfcAPI();
  api.SetWasmPath('/web-ifc/', true); // public/web-ifc/web-ifc.wasm を読む（単一スレッド版）
  try {
    await api.Init();
  } catch (e) {
    post({ type: 'error', message: '3Dエンジンの初期化に失敗しました: ' + String(e).slice(0, 200) });
    return;
  }

  let modelID = -1;
  try {
    const bytes = new Uint8Array(data.buffer as ArrayBuffer);
    // COORDINATE_TO_ORIGIN: IFCは座標が巨大なことがある。原点寄せで float 精度の乱れを防ぐ。
    modelID = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: true } as never);

    const groups = new Map<string, Group>();
    let lastPct = -1;
    let totalVerts = 0;

    api.StreamAllMeshes(modelID, (mesh, index: number, total: number) => {
      const placed = mesh.geometries;
      const n = placed.size();
      for (let i = 0; i < n; i++) {
        const pg = placed.get(i);
        const geo = api.GetGeometry(modelID, pg.geometryExpressID);
        const vSize = geo.GetVertexDataSize();
        const iSize = geo.GetIndexDataSize();
        if (vSize > 0 && iSize > 0) {
          const verts = api.GetVertexArray(geo.GetVertexData(), vSize); // [x,y,z, nx,ny,nz, ...]
          const indices = api.GetIndexArray(geo.GetIndexData(), iSize);
          const te = pg.flatTransformation; // 4x4（three.js Matrix4.fromArray と同じ列優先）

          const key = colorKey(pg.color);
          let g = groups.get(key);
          if (!g) {
            g = { color: [pg.color.x, pg.color.y, pg.color.z, pg.color.w], pos: [], nrm: [], idx: [], base: 0 };
            groups.set(key, g);
          }
          const vertCount = verts.length / 6;
          for (let v = 0; v < verts.length; v += 6) {
            const x = verts[v], y = verts[v + 1], z = verts[v + 2];
            const nx = verts[v + 3], ny = verts[v + 4], nz = verts[v + 5];
            // 位置: M * p
            g.pos.push(
              te[0] * x + te[4] * y + te[8] * z + te[12],
              te[1] * x + te[5] * y + te[9] * z + te[13],
              te[2] * x + te[6] * y + te[10] * z + te[14],
            );
            // 法線: 回転部(3x3)のみ、正規化
            let rx = te[0] * nx + te[4] * ny + te[8] * nz;
            let ry = te[1] * nx + te[5] * ny + te[9] * nz;
            let rz = te[2] * nx + te[6] * ny + te[10] * nz;
            const len = Math.hypot(rx, ry, rz) || 1;
            rx /= len; ry /= len; rz /= len;
            g.nrm.push(rx, ry, rz);
          }
          for (let k = 0; k < indices.length; k++) g.idx.push(g.base + indices[k]);
          g.base += vertCount;
          totalVerts += vertCount;
        }
        geo.delete(); // WASMメモリを解放（大きいモデルのメモリ逼迫を防ぐ）
      }

      const pct = total > 0 ? Math.floor(((index + 1) / total) * 100) : 0;
      if (pct !== lastPct) { lastPct = pct; post({ type: 'progress', pct, index: index + 1, total }); }
    });

    // 色グループ → 転送用の TypedArray に変換
    const out: { color: number[]; positions: Float32Array; normals: Float32Array; indices: Uint32Array }[] = [];
    const transfer: Transferable[] = [];
    for (const g of groups.values()) {
      if (g.idx.length === 0) continue;
      const positions = new Float32Array(g.pos);
      const normals = new Float32Array(g.nrm);
      const indices = new Uint32Array(g.idx);
      out.push({ color: g.color, positions, normals, indices });
      transfer.push(positions.buffer, normals.buffer, indices.buffer);
    }

    post({ type: 'done', groups: out, totalVerts }, transfer);
  } catch (e) {
    post({ type: 'error', message: 'IFCの解析に失敗しました: ' + String(e).slice(0, 200) });
  } finally {
    try { if (modelID >= 0) api.CloseModel(modelID); } catch { /* ignore */ }
  }
});

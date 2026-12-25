import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { weld, chooseWorkers, convertFile } = require('../scripts/ifc-to-glb.cjs');

// 横に長い箱(幅40m×奥行6m×高さ3m)を2本、離して置いた最小のIFC。高さはZ方向（IFCの約束どおり）。
function wideIfc(extra = ''): string {
  const box = (n: number, x: number) => `
#${n}=IFCCARTESIANPOINT((${x}.,0.,0.));
#${n + 1}=IFCAXIS2PLACEMENT3D(#${n},$,$);
#${n + 2}=IFCLOCALPLACEMENT($,#${n + 1});
#${n + 3}=IFCRECTANGLEPROFILEDEF(.AREA.,$,#32,20000.,6000.);
#${n + 4}=IFCEXTRUDEDAREASOLID(#${n + 3},#31,#33,3000.);
#${n + 5}=IFCSHAPEREPRESENTATION(#20,'Body','SweptSolid',(#${n + 4}));
#${n + 6}=IFCPRODUCTDEFINITIONSHAPE($,$,(#${n + 5}));
#${n + 7}=IFCBUILDINGELEMENTPROXY('${String(n).padStart(22, '0')}',$,'B${n}',$,$,#${n + 2},#${n + 6},$,$);`;
  return `ISO-10303-21;
HEADER;
FILE_DESCRIPTION((''),'2;1');
FILE_NAME('t','2026-01-01T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('IFC2X3'));
ENDSEC;
DATA;
#10=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);
#11=IFCUNITASSIGNMENT((#10));
#20=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#31,$);
#21=IFCPROJECT('0000000000000000000001',$,'P',$,$,$,$,(#20),#11);
#30=IFCCARTESIANPOINT((0.,0.,0.));
#31=IFCAXIS2PLACEMENT3D(#30,$,$);
#33=IFCDIRECTION((0.,0.,1.));
#34=IFCCARTESIANPOINT((0.,0.));
#32=IFCAXIS2PLACEMENT2D(#34,$);${box(100, 0)}${box(200, 20000)}${extra}
ENDSEC;
END-ISO-10303-21;
`;
}

test('weld は同じ位置の頂点を1つにまとめ、潰れた三角形を捨てる', () => {
  const pos = [0, 0, 0, 1, 0, 0, 0, 1, 0, /* 重複 */ 1, 0, 0, 0, 1, 0, 1, 1, 0];
  const w = weld(pos, [0, 1, 2, 3, 5, 4, 0, 0, 1]);
  assert.equal(w.pos.length / 3, 4);
  assert.equal(w.idx.length, 6);
});

test('chooseWorkers は空きメモリが少なければ1、多くても上限まで', () => {
  const GB = 1024 ** 3;
  assert.equal(chooseWorkers({ fileBytes: 100e6, cpus: 8, freeMem: 1 * GB }), 1);
  assert.ok(chooseWorkers({ fileBytes: 100e6, cpus: 8, freeMem: 16 * GB }) > 1);
  assert.equal(chooseWorkers({ fileBytes: 1e6, cpus: 1, freeMem: 16 * GB }), 1);
  assert.ok(chooseWorkers({ fileBytes: 1e6, cpus: 64, freeMem: 64 * GB }) <= 6);
});

async function readGlb(glb: string) {
  const { NodeIO } = require('@gltf-transform/core');
  const { EXTMeshoptCompression, KHRMeshQuantization } = require('@gltf-transform/extensions');
  const { MeshoptDecoder } = require('meshoptimizer');
  await MeshoptDecoder.ready;
  return new NodeIO()
    .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
    .read(glb);
}

for (const workers of [1, 2]) {
  test(`部材情報: どの頂点がどの部材かと、名前・材質・属性・製品が分かる（並列数${workers}）`, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifcglb-'));
    try {
      const ifc = path.join(dir, 'p.ifc');
      const glb = path.join(dir, 'p.glb');
      // 2本の箱(#107,#207)を製品 K-1 にまとめ、片方だけに材質と属性を付ける。製品の行番号は部材より小さい。
      fs.writeFileSync(ifc, wideIfc(`
#50=IFCELEMENTASSEMBLY('0000000000000000000050',$,'K-1',$,$,$,$,$,$,$);
#301=IFCRELAGGREGATES('0000000000000000000301',$,$,$,#50,(#107,#207));
#302=IFCMATERIAL('SS400');
#303=IFCRELASSOCIATESMATERIAL('0000000000000000000303',$,$,$,(#107),#302);
#304=IFCPROPERTYSINGLEVALUE('Data_Floor',$,IFCLABEL('2\\X2\\968E\\X0\\'),$);
#305=IFCPROPERTYSINGLEVALUE('Data_Length',$,IFCLENGTHMEASURE(20000.5),$);
#306=IFCPROPERTYSET('0000000000000000000306',$,'Pset_X',$,(#304,#305));
#307=IFCRELDEFINESBYPROPERTIES('0000000000000000000307',$,$,$,(#107),#306);`));
      await convertFile(ifc, glb, { workers });
      const scene = (await readGlb(glb)).getRoot().listScenes()[0];
      const { s, p } = scene.getExtras().parts as { s: (string | number)[]; p: number[][] };
      const props = (row: number[]) => {
        const o: Record<string, string | number> = {};
        for (let k = 1; k < row.length; k += 2) o[s[row[k]] as string] = s[row[k + 1]];
        return o;
      };
      const all = p.map(props);
      const at = (name: string) => all.findIndex((o) => o['@name'] === name);
      const [a, b, asm] = [at('B100'), at('B200'), at('K-1')];
      assert.deepEqual(all[a], { '@class': 'IFCBUILDINGELEMENTPROXY', '@name': 'B100', '@mat': 'SS400', Data_Floor: '2階', Data_Length: 20000.5 });
      assert.deepEqual(all[b], { '@class': 'IFCBUILDINGELEMENTPROXY', '@name': 'B200' });
      assert.deepEqual([p[a][0], p[b][0], p[asm][0]], [asm, asm, -1]); // 先頭は製品の番号
      assert.equal(Math.abs(a - b), 1); // 同じ製品の部材は番号が連続する

      // 頂点の番号と位置が対応している（B100は左側の20m、B200は右側の20m）
      const xs = new Map<number, number[]>();
      for (const node of scene.listChildren()) for (const prim of node.getMesh()!.listPrimitives()) {
        const pos = prim.getAttribute('POSITION')!, part = prim.getAttribute('_PART')!;
        const m = node.getWorldMatrix();
        for (let i = 0; i < pos.getCount(); i++) {
          const id = part.getScalar(i);
          if (!xs.has(id)) xs.set(id, []);
          xs.get(id)!.push(pos.getElement(i, [0, 0, 0])[0] * m[0] + m[12]);
        }
      }
      assert.deepEqual([...xs.keys()].sort(), [a, b].sort());
      const range = (id: number) => [Math.min(...xs.get(id)!), Math.max(...xs.get(id)!)];
      assert.ok(Math.abs(range(a)[1] - range(b)[0]) < 0.002 && range(a)[0] < range(b)[0], `${range(a)} / ${range(b)}`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test(`横に長い建物も横倒しにせず、寸法を保つ（並列数${workers}）`, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifcglb-'));
    try {
      const ifc = path.join(dir, 'w.ifc');
      const glb = path.join(dir, 'w.glb');
      fs.writeFileSync(ifc, wideIfc());
      await convertFile(ifc, glb, { workers });
      const { getBounds } = require('@gltf-transform/core');
      const doc = await readGlb(glb);
      const b = getBounds(doc.getRoot().listScenes()[0]);
      const size = [0, 1, 2].map((k) => b.max[k] - b.min[k]);
      assert.ok(Math.abs(size[0] - 40) < 0.002, `幅 ${size[0]}`);
      assert.ok(Math.abs(size[1] - 3) < 0.002, `高さ ${size[1]}`);
      assert.ok(Math.abs(size[2] - 6) < 0.002, `奥行 ${size[2]}`);
      assert.deepEqual(fs.readdirSync(dir).sort(), ['w.glb', 'w.ifc']); // 作業ファイルを残さない
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

test('壊れたIFCは成功扱いにせず、GLBも残さない', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifcglb-'));
  try {
    const ifc = path.join(dir, 'x.ifc');
    const glb = path.join(dir, 'x.glb');
    fs.writeFileSync(ifc, 'これはIFCではない');
    await assert.rejects(convertFile(ifc, glb, { workers: 1 }));
    assert.equal(fs.existsSync(glb), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('通り芯: 名前と位置を形状と同じ座標で持つ。各階に同じ通りがあれば、いちばん下の1組だけ', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifcglb-'));
  try {
    const ifc = path.join(dir, 'g.ifc');
    const glb = path.join(dir, 'g.glb');
    // 箱は x=-10〜30m, y=-3〜3m。X1 は x=0（1つ目の箱の中心）、Y1 は y=3（箱の端）。上の階(4m)にも X1 がある。
    fs.writeFileSync(ifc, wideIfc(`
#401=IFCCARTESIANPOINT((0.,-5000.));
#402=IFCCARTESIANPOINT((0.,9000.));
#403=IFCPOLYLINE((#401,#402));
#404=IFCGRIDAXIS('X1',#403,.T.);
#405=IFCCARTESIANPOINT((-15000.,3000.));
#406=IFCCARTESIANPOINT((35000.,3000.));
#407=IFCPOLYLINE((#405,#406));
#408=IFCGRIDAXIS('Y1',#407,.T.);
#410=IFCCARTESIANPOINT((0.,0.,4000.));
#411=IFCAXIS2PLACEMENT3D(#410,$,$);
#412=IFCLOCALPLACEMENT($,#411);
#413=IFCGRID('0000000000000000000413',$,'2FL',$,$,#412,$,(#404),(#408),$);
#414=IFCLOCALPLACEMENT($,#417);
#415=IFCGRID('0000000000000000000415',$,'GL',$,$,#414,$,(#404),(#408),$);
#416=IFCDIRECTION((1.,0.,0.));
#417=IFCAXIS2PLACEMENT3D(#30,#33,#416);
#420=IFCCARTESIANPOINT((3000.,0.,0.));
#421=IFCDIRECTION((0.,1.,0.));
#422=IFCAXIS2PLACEMENT3D(#420,#33,#421);
#423=IFCLOCALPLACEMENT(#414,#422);
#424=IFCCARTESIANPOINT((1000.,0.));
#425=IFCCARTESIANPOINT((2000.,0.));
#426=IFCPOLYLINE((#424,#425));
#427=IFCGRIDAXIS('K',#426,.T.);
#428=IFCGRID('0000000000000000000428',$,'GL',$,$,#423,$,(#427),(),$);`));
    await convertFile(ifc, glb, { workers: 2 });
    const { getBounds } = require('@gltf-transform/core');
    const scene = (await readGlb(glb)).getRoot().listScenes()[0];
    const b = getBounds(scene);
    const grid = scene.getExtras().grid as { y: number; axes: [string, number[]][] };
    const near = (a: number, e: number, what: string) => assert.ok(Math.abs(a - e) < 0.002, `${what}: ${a} / ${e}`);
    assert.deepEqual(grid.axes.map((a) => a[0]), ['X1', 'Y1', 'K']);
    near(grid.y, b.min[1], '高さ');
    const [x1, y1, k] = grid.axes.map((a) => a[1]);
    near(x1[0], b.min[0] + 10, 'X1の位置');
    near(x1[2], b.min[0] + 10, 'X1の位置');
    near(Math.abs(x1[3] - x1[1]), 14, 'X1の長さ');
    // IFCの+Y は 3D表示では -Z（奥）
    near(y1[1], b.min[2], 'Y1の位置');
    near(y1[0], b.min[0] - 5, 'Y1の端');
    // K は x=3m へずらして90度回した通り。線は +Y へ 1m→2m
    [b.min[0] + 13, b.max[2] - 4, b.min[0] + 13, b.max[2] - 5].forEach((e, i) => near(k[i], e, `K[${i}]`));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('通り芯が読み取れない書き方のIFCでも、モデルは作る', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifcglb-'));
  try {
    const ifc = path.join(dir, 'g.ifc');
    const glb = path.join(dir, 'g.glb');
    fs.writeFileSync(ifc, wideIfc(`
#401=IFCCARTESIANPOINT((0.,-5000.));
#402=IFCCARTESIANPOINT((0.,9000.));
#403=IFCPOLYLINE((#401,#402));
#404=IFCGRIDAXIS('X1',#403,.T.);
#405=IFCLOCALPLACEMENT($,$);
#406=IFCGRID('0000000000000000000406',$,'GL',$,$,#405,$,(#404),(),$);`));
    await convertFile(ifc, glb, { workers: 2 });
    const extras = (await readGlb(glb)).getRoot().listScenes()[0].getExtras();
    assert.ok(extras.parts);
    assert.equal(extras.grid, undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('階: 名前と高さを形状と同じ座標で持ち、階が書かれていない部材には、置かれている階を付ける', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifcglb-'));
  try {
    const ifc = path.join(dir, 'f.ifc');
    const glb = path.join(dir, 'f.glb');
    // 箱の底は z=0。GL は建物の配置（1m）の上、2FL は配置が無く、書かれた高さ（4.5m）だけ
    fs.writeFileSync(ifc, wideIfc(`
#401=IFCCARTESIANPOINT((0.,0.,1000.));
#402=IFCAXIS2PLACEMENT3D(#401,$,$);
#403=IFCLOCALPLACEMENT($,#402);
#404=IFCLOCALPLACEMENT(#403,#31);
#405=IFCBUILDINGSTOREY('0000000000000000000405',$,'GL',$,$,#404,$,$,.ELEMENT.,0.);
#406=IFCBUILDINGSTOREY('0000000000000000000406',$,'2FL',$,$,$,$,$,.ELEMENT.,4500.);
#407=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000407',$,$,$,(#107),#405);
#408=IFCRELCONTAINEDINSPATIALSTRUCTURE('0000000000000000000408',$,$,$,(#207),#406);
#409=IFCPROPERTYSINGLEVALUE('Data_Floor',$,IFCLABEL('3FL'),$);
#410=IFCPROPERTYSET('0000000000000000000410',$,'Pset_X',$,(#409));
#411=IFCRELDEFINESBYPROPERTIES('0000000000000000000411',$,$,$,(#207),#410);`));
    await convertFile(ifc, glb, { workers: 2 });
    const { getBounds } = require('@gltf-transform/core');
    const scene = (await readGlb(glb)).getRoot().listScenes()[0];
    const { floors, parts } = scene.getExtras() as { floors: [string, number][]; parts: { s: (string | number)[]; p: number[][] } };
    const bottom = getBounds(scene).min[1];
    assert.deepEqual(floors.map((f) => f[0]), ['GL', '2FL']);
    assert.ok(Math.abs(floors[0][1] - bottom - 1) < 0.002 && Math.abs(floors[1][1] - bottom - 4.5) < 0.002, `${floors} / ${bottom}`);
    const rows = parts.p.map((row) => row.slice(1).map((n) => parts.s[n]).join(' '));
    assert.deepEqual(rows.filter((r) => r.includes('PROXY')).sort(), [
      '@class IFCBUILDINGELEMENTPROXY @name B100 @floor GL',
      '@class IFCBUILDINGELEMENTPROXY @name B200 Data_Floor 3FL',
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

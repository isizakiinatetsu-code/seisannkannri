import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { weld, chooseWorkers, convertFile } = require('../scripts/ifc-to-glb.cjs');

// 横に長い箱(幅40m×奥行6m×高さ3m)を2本、離して置いた最小のIFC。高さはZ方向（IFCの約束どおり）。
function wideIfc(): string {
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
#32=IFCAXIS2PLACEMENT2D(#34,$);${box(100, 0)}${box(200, 20000)}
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

for (const workers of [1, 2]) {
  test(`横に長い建物も横倒しにせず、寸法を保つ（並列数${workers}）`, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ifcglb-'));
    try {
      const ifc = path.join(dir, 'w.ifc');
      const glb = path.join(dir, 'w.glb');
      fs.writeFileSync(ifc, wideIfc());
      await convertFile(ifc, glb, { workers });
      const { NodeIO, getBounds } = require('@gltf-transform/core');
      const { EXTMeshoptCompression, KHRMeshQuantization } = require('@gltf-transform/extensions');
      const { MeshoptDecoder } = require('meshoptimizer');
      await MeshoptDecoder.ready;
      const doc = await new NodeIO()
        .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
        .registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
        .read(glb);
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

// 物品实例回归：验证复杂 WILD 物品在放置后仍保留内部引用、材质与整体编辑语义。
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Euler, Vector3 } from 'three';
import { build } from 'vite';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const output = await mkdtemp(join(tmpdir(), 'wild-item-placement-'));
const virtualEntry = `
export { createBlockPlacement } from './src/wild/blockPlacement.ts';
export { applyPatchToBlueprint, createGeometryRemovalOperations, createPatch } from './src/wild/scenePatch.ts';
export { createGeometryRotationOperations, createGeometryTranslationOperations } from './src/wild/componentDrag.ts';
export { expandItemSelection } from './src/wild/itemGroups.ts';
export { parseWildBlueprint, reconstructWildEntity } from './src/renderer/wildCoreAdapter.ts';
`;

let failures = 0;
const check = (condition, message) => {
  if (condition) return;
  failures += 1;
  console.error(`✗ ${message}`);
};

try {
  await build({
    root,
    logLevel: 'silent',
    plugins: [{
      name: 'item-placement-smoke',
      resolveId(id) { if (id === 'virtual:item-placement-smoke') return '\0virtual:item-placement-smoke'; },
      load(id) { if (id === '\0virtual:item-placement-smoke') return virtualEntry; },
    }],
    build: {
      outDir: output,
      emptyOutDir: false,
      minify: false,
      modulePreload: false,
      rollupOptions: {
        input: 'virtual:item-placement-smoke',
        preserveEntrySignatures: 'exports-only',
        output: { format: 'es', entryFileNames: 'probe.mjs' },
      },
    },
  });
  const api = await import(`${pathToFileURL(join(output, 'probe.mjs')).href}?t=${Date.now()}`);
  const blueprint = {
    meta: { version: '1.0', type: 'scene', name: 'probe' },
    geometry: { elements: [] },
    materials: {},
    editor: { groups: {} },
  };
  const asset = {
    itemId: 'boolean-chair',
    materials: {
      wood: { baseColor: [0.4, 0.2, 0.1], roughness: 0.7, metallic: 0, albedo: 1, lightingCondition: 'D65_noon' },
    },
    assets: {},
    parts: [
      { type: 'primitive', id: 'left', shape: 'box', position: [-0.5, 0.5, 0], dimensions: [1, 1, 1], material: 'wood' },
      { type: 'primitive', id: 'right', shape: 'box', position: [0.5, 0.5, 0], dimensions: [1, 1, 1], material: 'wood' },
      { type: 'solid', id: 'seat', kind: 'boolean', operation: 'union', operands: ['left', 'right'], material: 'wood' },
    ],
  };
  const draft = api.createBlockPlacement(
    { kind: 'item', id: 'item_probe', label: '测试椅', asset },
    blueprint,
    [4, 0, 5],
  );
  const placed = api.applyPatchToBlueprint(blueprint, api.createPatch(0, draft.operations));
  const ids = placed.geometry.elements.map(element => element.id);
  const boolean = placed.geometry.elements.find(element => element.id === 'item_probe_seat');
  check(ids.length === 3 && ids.every(id => id.startsWith('item_probe_')), '每次放置必须命名空间化全部零件 id');
  check(boolean?.operands?.join(',') === 'item_probe_left,item_probe_right', '布尔 operands 必须同步重写');
  check(placed.geometry.elements.every(element => element.material === 'item_boolean-chair_wood'), '零件材质引用必须同步重写');
  check(Boolean(placed.materials?.['item_boolean-chair_wood']), '物品材质定义必须进入场景');
  check(placed.editor.groups.item_probe.elements.length === 3, '物品实例必须持久化编辑分组');
  check(api.expandItemSelection(placed, ['item_probe_left']).length === 3, '点击任一零件必须展开为整件选择');

  const move = api.createGeometryTranslationOperations(placed, ['item_probe_left'], [1, 0, 0]);
  check(move.length === 2, '移动整件时应更新两个实体输入，布尔结果不写非法 transform');
  const rotate = api.createGeometryRotationOperations(placed, draft.selectionIds);
  check(rotate.length === 2, '旋转整件时应围绕共同中心更新所有实体输入');
  const remove = api.createGeometryRemovalOperations(placed, ['item_probe_right']);
  check(remove.length === 3, '删除任一零件必须删除完整物品');

  const bed = JSON.parse(await readFile(new URL('../../wild-server/storage/item_catalog/items/double_bed.wild', import.meta.url), 'utf8'));
  const bedRequest = { kind: 'item', id: 'bed_probe', label: bed.meta.name,
    asset: { itemId: 'double_bed', parts: bed.geometry.elements, materials: bed.materials, assets: {} } };
  const bedDraft = api.createBlockPlacement(bedRequest, blueprint, [4, 0, 5]);
  const placedBed = api.applyPatchToBlueprint(blueprint, api.createPatch(0, bedDraft.operations));
  const quilt = placedBed.geometry.elements.find(element => element.id === 'bed_probe_quilt');
  const originalQuilt = bed.geometry.elements.find(element => element.id === 'quilt');
  check(quilt?.shape === 'surface' && JSON.stringify(quilt.controlGrid) === JSON.stringify(originalQuilt.controlGrid), '放置必须保留床品曲面控制点');
  check(quilt?.position?.[0] === originalQuilt.position[0] + 4 && quilt?.position?.[2] === originalQuilt.position[2] + 5, '仅平移曲面的局部原点');
  check(placedBed.materials[quilt?.material]?.surfacePattern === 'linen', '放置后保留织物材质');
  check(api.expandItemSelection(placedBed, ['bed_probe_quilt']).length === bed.geometry.elements.length, '选中床品仍可整体编辑家具');

  for (const [id, partId] of [['bentwood_chair', 'curved_back'], ['travertine_dining_table', 'stone_top']]) {
    const item = JSON.parse(await readFile(new URL(`../../wild-server/storage/item_catalog/items/${id}.wild`, import.meta.url), 'utf8'));
    const part = item.geometry.elements.find(element => element.id === partId);
    delete part.position;
    const draft = api.createBlockPlacement({ kind: 'item', id: 'solid_probe', label: item.meta.name,
      asset: { itemId: id, parts: item.geometry.elements, materials: item.materials, assets: {} } }, blueprint, [4, 1, 5]);
    const placedPart = draft.operations.find(operation => operation.element?.id === `solid_probe_${partId}`)?.element;
    check(placedPart?.position?.join(',') === '4,1,5', `${id} 的放样实体应从默认原点随物品一起平移`);
  }

  const catalog = new URL('../../wild-server/storage/item_catalog/', import.meta.url);
  const { items } = JSON.parse(await readFile(new URL('manifest.json', catalog), 'utf8'));
  async function catalogRequest(itemId) {
    const { file, mount, footprint } = items.find(item => item.id === itemId);
    const asset = api.parseWildBlueprint(await readFile(new URL(file, catalog), 'utf8'));
    return { kind: 'item', id: `probe_${itemId}`, label: asset.meta.name,
      asset: { itemId, mount, footprint, parts: asset.geometry.elements, materials: asset.materials, assets: {} } };
  }

  const wall = { type: 'wall', id: 'diagonal', from: [0, 3, 0], to: [6, 6.2, 8], thickness: .22 };
  const ceiling = { type: 'floor', id: 'ceiling', from: [-3, 6.2, -3], to: [9, 6.2, 10], thickness: .16 };
  const room = { ...blueprint, meta: { version: '1.1', type: 'building', name: '安装回归' },
    geometry: { elements: [wall, ceiling], components: [] } };
  const [shower, lamp, planter] = await Promise.all([
    catalogRequest('rain_shower_column'), catalogRequest('linear_dining_pendant'), catalogRequest('planter_bench'),
  ]);
  const wallFacePoint = [2.4 + .088, 4.65, 3.2 - .066];
  const wallOptions = { surfaceHit: { id: wall.id, normal: [.8, 0, -.6] }, levelBase: 3 };
  const ceilingOptions = { surfaceHit: { id: ceiling.id, normal: [0, -1, 0] }, levelBase: 3 };
  const upperPoint = [3, 6.2, 1];
  const point = new Vector3();
  for (const side of [1, -1]) {
    const normal = new Vector3(.8 * side, 0, -.6 * side);
    const center = new Vector3(2.4, 4.65, 3.2).addScaledVector(normal, .11);
    const draft = api.createBlockPlacement(shower, room, center.toArray(), wall.id,
      { ...wallOptions, surfaceHit: { id: wall.id, normal: normal.toArray() } });
    const placed = api.applyPatchToBlueprint(room, api.createPatch(0, draft.operations));
    const riser = placed.geometry.elements.find(element => element.id === `${shower.id}_riser`);
    assert.deepEqual(riser.path, shower.asset.parts.find(element => element.id === 'riser').path);
    assert.equal(draft.hostId, wall.id);
    const entity = await api.reconstructWildEntity(placed);
    assert.deepEqual(entity.diagnostics.filter(issue => issue.level === 'error'), []);
    let closest = Infinity, farthest = -Infinity;
    for (const mesh of entity.meshes.filter(mesh => mesh.elementId?.startsWith(`${shower.id}_`))) {
      const rotation = new Euler(...(mesh.transform?.rotation ?? [0, 0, 0]));
      const position = new Vector3(...(mesh.transform?.position ?? [0, 0, 0]));
      for (let i = 0; i < mesh.geometry.length; i += 3) {
        const clearance = point.fromArray(mesh.geometry, i).applyEuler(rotation).add(position).sub(center).dot(normal);
        closest = Math.min(closest, clearance);
        farthest = Math.max(farthest, clearance);
      }
    }
    assert.ok(closest > .001 && closest < .003 && farthest < .6 && farthest > .5,
      `旋转后的淋浴柱应位于目标墙面外侧：${closest}, ${farthest}`);
  }
  const planDraft = api.createBlockPlacement(shower, room, [wallFacePoint[0], 3, wallFacePoint[2]], wall.id,
    { useDefaultHeight: true, levelBase: 3 });
  assert.equal(planDraft.anchor[1] + shower.asset.mount.anchor[1], 3 + shower.asset.mount.height);
  const withWindow = { ...room, geometry: { ...room.geometry, components: [
    { type: 'window', id: 'obstruction', parentWall: wall.id, from: [3.85, 4.9, 0], width: 1.1, height: .7 },
  ] } };
  assert.throws(() => api.createBlockPlacement(shower, withWindow, wallFacePoint, wall.id, wallOptions), /避开门窗洞口/);
  assert.throws(() => api.createBlockPlacement(shower, room, [.088, 4.65, -.066], wall.id, wallOptions), /超出墙面/);
  assert.throws(() => api.createBlockPlacement(shower, room, wallFacePoint, wall.id,
    { surfaceHit: { id: wall.id, normal: [0, 1, 0] } }), /选择直墙/);
  assert.throws(() => api.createBlockPlacement(lamp, room, upperPoint, undefined, { useDefaultHeight: true }), /3D/);
  assert.throws(() => api.createBlockPlacement(lamp, room, upperPoint, undefined,
    { surfaceHit: { id: ceiling.id, normal: [0, 1, 0] } }), /顶面的下表面/);

  const lampDraft = api.createBlockPlacement(lamp, room, upperPoint, undefined, ceilingOptions);
  assert.equal(lampDraft.hostId, ceiling.id);
  assert.ok(Math.abs(lampDraft.anchor[1] + lamp.asset.mount.anchor[1] - (upperPoint[1] - .002)) < 1e-8);
  const withLamp = api.applyPatchToBlueprint(room, api.createPatch(0, lampDraft.operations));
  const withPlanter = api.applyPatchToBlueprint(withLamp, api.createPatch(0,
    api.createBlockPlacement(planter, withLamp, [1, 3, 3]).operations));
  const roundTrip = api.parseWildBlueprint(JSON.stringify(withPlanter));
  const lampGroup = roundTrip.editor.groups[lamp.id];
  const firstPart = roundTrip.geometry.elements.find(element => element.id === lampGroup.elements[0]);
  assert.equal(firstPart.position[1] + lampGroup.planeOffset, 3);
  assert.equal(lampGroup.sourceItemId, lamp.asset.itemId);
  assert.equal(api.expandItemSelection(roundTrip, [firstPart.id]).length, lamp.asset.parts.length);
  const rebuilt = await api.reconstructWildEntity(roundTrip);
  assert.deepEqual(rebuilt.diagnostics.filter(issue => issue.level === 'error'), []);
  const basin = planter.asset.parts.find(part => part.kind === 'boolean');
  assert.ok(rebuilt.meshes.some(mesh => mesh.elementId === `${planter.id}_${basin.id}`));

  console.log('✓ 斜墙双面安装、洞口和墙边检查、顶板下表面安装及导出重建通过');
  if (!failures) console.log('✓ 物品放置、引用、材质、整体选择/移动/旋转/删除回归通过');
} finally {
  await rm(output, { recursive: true, force: true });
}

process.exit(failures ? 1 : 0);

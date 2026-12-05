import * as THREE from 'three'
import { createModelThumbnailRenderer } from '/src/renderer/modelThumbnail.ts'
import { BUILDING_TOOLS } from '/src/wild/buildingTools.ts'
import { buildToolOperations, makeWallToolDraft } from '/src/wild/buildingToolGeometry.ts'
import { createPlanWall, getFloorPlan } from '/src/wild/floorPlan.ts'
import { applyPatchToBlueprint } from '/src/wild/scenePatch.ts'
import { createBlockPlacement } from '/src/wild/blockPlacement.ts'
import { getModelingPresets } from '/src/wild/modelingPresets.ts'

const rectangle = [[-2.1, -1.5], [2.1, -1.5], [2.1, 1.5], [-2.1, 1.5]]
const polygon = [[-2.1, -1.5], [1.05, -1.5], [2.1, -.3], [2.1, 1.5], [-2.1, 1.5]]
const mountedOutside = new Set(['sill', 'canopy', 'balcony', 'bay_window', 'shadedWindow'])
const lines = new Set(['pipe', 'lineset', 'liquidLine'])

function buildSample(tool, { label, mode }) {
  const elements = []
  if (mode === 'wall') {
    const detailedDoor = tool.endsWith('Door')
    const halfWidth = detailedDoor ? 1.04 : tool === 'shadedWindow' ? 1.08 : tool === 'niche' ? .62 : 1.3
    const height = detailedDoor ? 2.54 : tool === 'shadedWindow' ? 2.3 : tool === 'niche' || tool === 'sill' ? 1.65 : 2.85
    const start = detailedDoor ? halfWidth : -halfWidth
    elements.push(createPlanWall('backdrop', [start, 0], [-start, 0], 0, height, .28))
  }
  if (tool === 'slabHole') {
    elements.push({ type: 'floor', id: 'backdrop', from: [-2.1, -.24, -1.5], to: [2.1, -.24, 1.5], thickness: .24 })
  }
  const source = { meta: { version: '1.1', type: 'building', name: label }, materials: {}, geometry: { elements, components: [] } }
  const context = { blueprint: source, plan: getFloorPlan(source, 0), base: 0, wallHeight: 2.85, wallThickness: .22, upperLevel: 2.85, selection: [] }
  if (mode === 'wall') {
    const { operations } = makeWallToolDraft(tool, [0, .1], 'backdrop', tool === 'shadedWindow' ? 1.25 : undefined, tool, context)
    const door = operations.find(operation => operation.op === 'add_component' && operation.component.type === 'door')?.component
    if (door?.leaves) door.interaction = { mode: 'swing', openAngle: 33, initiallyOpen: true }
    return applyPatchToBlueprint(source, { operations })
  }
  const points = {
    point: [[0, 0]],
    segment: lines.has(tool) ? [[-.72, 0], [.72, 0]] : [[-2, 0], [2, 0]],
    arc: [[-2, -.2], [2, -.2], [0, 1.25]],
    rectangle: tool === 'slabHole' ? [[-.95, -.7], [.95, -.7], [.95, .7], [-.95, .7]] : rectangle,
    polygon,
  }[mode]
  return applyPatchToBlueprint(source, { operations: buildToolOperations(tool, points, tool, context) })
}

window.renderBuildingToolThumbnails = (selected = [], size = 144) => renderSamples(Object.entries(BUILDING_TOOLS)
  .filter(([tool, { mode }]) => mode !== 'select' && (!selected.length || selected.includes(tool)))
  .map(([tool, definition]) => ({ tool, definition, blueprint: buildSample(tool, definition) })), size)

window.renderCatalogPreviews = (assets, size) => renderSamples(assets.map(({ id, blueprint, direction }) => ({
  tool: id, definition: { label: blueprint.meta.name }, blueprint, direction,
})), size)

window.renderModelingPresetThumbnails = () => renderSamples(getModelingPresets().map(({ id, choice }) => {
  const roof = choice.kind === 'component' && choice.type === 'cornice'
    ? { id: 'roof', type: 'roof', roofType: 'gable', position: [0, 0, 0], span: 3.8, depth: 2.8, height: 1, thickness: .16 }
    : undefined
  const blueprint = { meta: { version: '1.1', type: 'building', name: choice.label }, materials: {},
    geometry: { elements: roof ? [roof] : [], components: [] } }
  const { operations } = createBlockPlacement({ ...choice, id }, blueprint, [0, 0, 0], roof?.id)
  return { tool: id, definition: { label: choice.label }, blueprint: applyPatchToBlueprint(blueprint, { operations }) }
}), 144)

async function renderSamples(samples, size) {
  const renderer = createModelThumbnailRenderer(size)
  document.body.replaceChildren()
  document.body.style.cssText = `margin:12px;background:#20252c;color:#edf3fa;font:14px sans-serif;display:grid;grid-template-columns:repeat(${size > 200 ? 3 : 7},1fr);gap:9px`
  const previews = {}
  try {
    for (const sample of samples) {
      const { tool, definition, blueprint } = sample
      previews[tool] = await renderer.render(blueprint, bounds => {
        const sign = mountedOutside.has(tool) && Math.abs(bounds.min.z) > bounds.max.z ? -1 : 1
        return sample.direction ? new THREE.Vector3(...sample.direction)
        : tool === 'register' || tool === 'ceiling' ? new THREE.Vector3(.55, -1.65, 1.6)
        : tool === 'pipeCover' ? new THREE.Vector3(1.1, 2.4, -1.5)
        : tool === 'chimney' ? new THREE.Vector3(1.15, 2.8, 1.65)
        : tool === 'duct' || tool === 'pipe' ? new THREE.Vector3(2.1, .65, 1.6)
        : tool === 'bay_window' ? new THREE.Vector3(1.8, .82, 2 * sign)
        : tool === 'niche' ? new THREE.Vector3(-.34, .35, 2.6)
        : blueprint.geometry.components?.some(component => component.type === 'door' && component.leaves)
          ? new THREE.Vector3(1.12, .78, 2.5)
        : tool === 'slabHole' || definition.mode === 'polygon' ? new THREE.Vector3(1.45, 2.7, 2.25)
        : definition.mode === 'wall' ? new THREE.Vector3(.68, .52, 2.5 * sign)
        : new THREE.Vector3(1.45, 1.15, 2.5)
      })
      const card = document.createElement('div')
      card.style.cssText = 'display:grid;place-items:center;padding:5px;background:#313943;border-radius:8px'
      const displaySize = size > 200 ? Math.min(300, size) : 86
      const image = new Image(displaySize, displaySize)
      image.src = previews[tool]
      card.append(image, definition.label)
      document.body.append(card)
    }
    return previews
  } finally {
    renderer.dispose()
  }
}

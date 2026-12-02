import { BUILDING_TOOLS } from './buildingTools'
import { buildComponentEntries, entryComponentType } from './componentDisplay'
import type { BlockPlacementChoice } from './blockPlacement'

const basicPresets = [
  { id: 'sign', description: '创建建筑招牌', choice: { kind: 'element', label: '招牌', defaults: {
    type: 'primitive', shape: 'box', position: [0, 2, 0], dimensions: [3, 0.7, 0.12], material: 'default', label: { text: '建筑名称' },
  } } },
  { id: 'sphere', description: '创建参数化球体', choice: { kind: 'element', label: '通用球体', defaults: {
    type: 'primitive', shape: 'sphere', position: [0, 0.5, 0], radius: 0.5, segments: 32, material: 'default',
  } } },
] satisfies { id: string; description: string; choice: BlockPlacementChoice }[]

export function getModelingPresets() {
  const components = buildComponentEntries()
    // 屋顶烟囱与立放烟道的几何和宿主不同。
    .filter(entry => entry.type === 'chimney' || !Object.hasOwn(BUILDING_TOOLS, entry.type))
    .map(entry => ({
      id: entry.type === 'chimney' ? 'roof_chimney' : entry.fixtureType ? `${entry.type}_${entry.fixtureType}` : entry.type,
      description: entry.description,
      choice: { kind: 'component', label: entry.label, type: entryComponentType(entry), fixtureType: entry.fixtureType } as const,
    }))
  return [...basicPresets, ...components]
}

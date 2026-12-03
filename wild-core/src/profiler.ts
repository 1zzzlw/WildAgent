import type { ReconstructedEntity } from './primitive/types'

export type CompileStage = 'components.expand' | 'parse.validate' | 'geometry' | 'merge'

interface ElementCounts {
  sourceElements: number
  sourceComponents: number
  expandedElements: number
}

export interface CompileObserver {
  start(stage: CompileStage): () => void
  expansion(counts: ElementCounts): void
}

export interface CompileProfile {
  totalMs: number
  stages: Partial<Record<CompileStage, number>>
  elements: ElementCounts | null
  meshes: number
  materialReferences: number
  vertices: number
  triangles: number
  vertexBytes: number
  indexBytes: number
  bytesPerVertex: number | null
}

/** 为一次编译创建观测器。报告只包含数值，可直接跨线程传输。 */
export function createCompileProfiler(now = () => performance.now()) {
  const started = now()
  const stages: CompileProfile['stages'] = {}
  let elements: ElementCounts | null = null
  const observer: CompileObserver = {
    start(stage) {
      const start = now()
      return () => { stages[stage] = (stages[stage] ?? 0) + now() - start }
    },
    expansion(counts) { elements = counts },
  }

  function finish(entity: Pick<ReconstructedEntity, 'meshes'>): CompileProfile {
    const totalMs = now() - started
    const materials = new Set<string>()
    let vertices = 0
    let triangles = 0
    let vertexBytes = 0
    let indexBytes = 0
    for (const mesh of entity.meshes) {
      const vertexCount = mesh.geometry.length / 3
      vertices += vertexCount
      triangles += (mesh.indices?.length ?? vertexCount) / 3
      vertexBytes += mesh.geometry.byteLength + (mesh.normals?.byteLength ?? 0)
        + (mesh.uvs?.byteLength ?? 0) + (mesh.vertexColors?.byteLength ?? 0)
      indexBytes += mesh.indices?.byteLength ?? 0
      materials.add(mesh.materialRef)
    }
    return {
      totalMs,
      stages: { ...stages },
      elements,
      meshes: entity.meshes.length,
      materialReferences: materials.size,
      vertices,
      triangles,
      vertexBytes,
      indexBytes,
      bytesPerVertex: vertices ? vertexBytes / vertices : null,
    }
  }

  return { observer, finish }
}

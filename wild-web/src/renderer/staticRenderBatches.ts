import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

interface Batch { mesh: THREE.Mesh; sources: THREE.Mesh[] }

/** 批次只在渲染调用内替换静态对象。编辑、拾取和导出继续使用源网格。 */
export class StaticRenderBatches {
  private readonly group = new THREE.Group()
  private batches: Batch[] = []
  private root: THREE.Group | null = null
  private prepared = false

  constructor() {
    this.group.name = 'WildStaticRenderBatches'
    this.group.userData.wildRenderRoot = true
    this.group.matrixAutoUpdate = false
    this.group.visible = false
  }

  setRoot(root: THREE.Group | null): void {
    this.group.removeFromParent()
    for (const { mesh } of this.batches) mesh.geometry.dispose()
    this.group.clear()
    this.batches = []
    this.root = root
    this.prepared = false
  }

  draw(render: () => void, enabled: boolean): void {
    const root = this.root
    if (!enabled || !root?.visible || !root.parent) { render(); return }
    if (!this.prepared) this.prepare(root)
    if (!this.batches.length) { render(); return }
    if (this.group.parent !== root.parent) root.parent.add(this.group)
    if (root.matrixAutoUpdate) root.updateMatrix()
    this.group.matrix.copy(root.matrix)
    this.group.matrixWorldNeedsUpdate = true
    this.group.visible = true
    const active: Batch[] = []
    try {
      for (const batch of this.batches) {
        batch.mesh.visible = batch.sources.every(mesh => mesh.visible && mesh.layers.mask === batch.mesh.layers.mask)
        if (!batch.mesh.visible) continue
        active.push(batch)
        for (const source of batch.sources) source.visible = false
      }
      render()
    } finally {
      this.group.visible = false
      for (const batch of active) for (const source of batch.sources) source.visible = true
    }
  }

  private prepare(root: THREE.Group): void {
    this.prepared = true
    if (root.children.length < 800) return
    const buckets = new Map<string, { sources: THREE.Mesh[]; vertices: number }>()
    const center = new THREE.Vector3(), extent = new THREE.Vector3()
    for (const source of root.children) {
      if (!(source instanceof THREE.Mesh) || source instanceof THREE.InstancedMesh || source.children.length
        || source.userData.interactive || source.userData.visualOnly || source.userData.isError || source.userData.draggable
        || Array.isArray(source.material) || !(source.material instanceof THREE.MeshStandardMaterial) || source.material.transparent
        || (source.material instanceof THREE.MeshPhysicalMaterial && source.material.transmission > 0)
        || source.material.userData.planarReflection || source.material.userData.wildWaterSurface
        || source.material.alphaTest > 0 || source.material.displacementMap || !source.frustumCulled
        || source.scale.x <= 0 || source.scale.y <= 0 || source.scale.z <= 0) continue
      const size = source.geometry.getAttribute('position')?.count || 0
      if (!size || size > 4096 || source.geometry.drawRange.start || Number.isFinite(source.geometry.drawRange.count)) continue
      if (!source.geometry.boundingBox) source.geometry.computeBoundingBox()
      const bounds = source.geometry.boundingBox
      if (!bounds) continue
      bounds.getSize(extent).multiply(source.scale)
      if (Math.max(extent.x, extent.y, extent.z) > 64) continue
      if (source.matrixAutoUpdate) source.updateMatrix()
      const attributes = Object.keys(source.geometry.attributes).sort().join(',')
      bounds.getCenter(center).applyMatrix4(source.matrix)
      const cell = [center.x, center.y, center.z].map(value => Math.floor(value / 32)).join(',')
      const key = [source.material.uuid, cell, attributes, !!source.geometry.index, source.castShadow,
        source.receiveShadow, source.layers.mask, source.renderOrder].join(':')
      let bucket = buckets.get(key)
      if (bucket && bucket.vertices + size > 48000) {
        this.addBatch(bucket.sources)
        buckets.delete(key)
        bucket = undefined
      }
      if (!bucket) buckets.set(key, bucket = { sources: [], vertices: 0 })
      bucket.sources.push(source)
      bucket.vertices += size
    }
    for (const bucket of buckets.values()) this.addBatch(bucket.sources)
  }

  private addBatch(sources: THREE.Mesh[]): void {
    if (sources.length < 4) return
    const first = sources[0]!
    const origin = first.position.clone()
    const matrix = new THREE.Matrix4()
    const fragments = sources.map(source => {
      if (source.matrixAutoUpdate) source.updateMatrix()
      matrix.copy(source.matrix)
      matrix.elements[12]! -= origin.x
      matrix.elements[13]! -= origin.y
      matrix.elements[14]! -= origin.z
      return source.geometry.clone().applyMatrix4(matrix)
    })
    const geometry = mergeGeometries(fragments)
    fragments.forEach(fragment => fragment.dispose())
    if (!geometry) return
    geometry.computeBoundingBox()
    geometry.computeBoundingSphere()
    const mesh = new THREE.Mesh(geometry, first.material)
    mesh.position.copy(origin)
    mesh.castShadow = first.castShadow
    mesh.receiveShadow = first.receiveShadow
    mesh.layers.mask = first.layers.mask
    mesh.renderOrder = first.renderOrder
    mesh.userData.visualOnly = true
    mesh.raycast = () => {}
    this.group.add(mesh)
    this.batches.push({ mesh, sources })
  }
}

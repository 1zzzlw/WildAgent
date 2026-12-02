import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import type { Blueprint } from '../types/blueprint'
import { clearSceneObjectResources, createSceneGroupFromEntity } from './renderEntity'
import { reconstructWildEntity } from './wildCoreAdapter'

export function createModelThumbnailRenderer(size = 144) {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true })
  renderer.setSize(size, size)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  const pmrem = new THREE.PMREMGenerator(renderer)
  const room = new RoomEnvironment()
  const environment = pmrem.fromScene(room, .04)
  const scene = new THREE.Scene()
  scene.environment = environment.texture
  scene.add(new THREE.HemisphereLight(0xf2f7ff, 0x67636c, 1.4))
  const light = new THREE.DirectionalLight(0xfff7e9, 2.4)
  light.position.set(-3, 6, 6)
  scene.add(light)
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 100)

  return {
    async render(blueprint: Blueprint, direction = (_bounds: THREE.Box3) => new THREE.Vector3(1.45, 1.15, 2.5)) {
      const entity = await reconstructWildEntity(blueprint)
      const errors = entity.diagnostics.filter(issue => issue.level === 'error')
      if (!entity.meshes.length || errors.length) throw new Error(`${blueprint.meta.name} 无法生成缩略图：${errors.map(issue => issue.message).join('；')}`)
      const group = createSceneGroupFromEntity(entity)
      scene.add(group)
      try {
        fitCamera(camera, group, direction(new THREE.Box3().setFromObject(group)))
        renderer.render(scene, camera)
        return renderer.domElement.toDataURL('image/webp', .9)
      } finally {
        scene.remove(group)
        clearSceneObjectResources(group)
      }
    },
    dispose() {
      environment.dispose()
      room.dispose()
      pmrem.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
}

function fitCamera(camera: THREE.OrthographicCamera, group: THREE.Group, direction: THREE.Vector3) {
  group.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(group)
  const center = box.getCenter(new THREE.Vector3())
  const distance = Math.max(25, 2 * box.getSize(new THREE.Vector3()).length())
  camera.far = distance * 4
  camera.position.copy(center).addScaledVector(direction.normalize(), distance)
  camera.lookAt(center)
  camera.updateMatrixWorld()
  const bounds = new THREE.Box3(), point = new THREE.Vector3(), instance = new THREE.Matrix4()
  group.traverse(object => {
    if (!(object instanceof THREE.Mesh) || !object.visible) return
    const vertices = object.geometry.getAttribute('position')
    if (!vertices) return
    instance.identity()
    const count = object instanceof THREE.InstancedMesh ? object.count : 1
    for (let index = 0; index < count; index++) {
      if (object instanceof THREE.InstancedMesh) object.getMatrixAt(index, instance)
      for (let i = 0; i < vertices.count; i++) {
        point.fromBufferAttribute(vertices, i).applyMatrix4(instance).applyMatrix4(object.matrixWorld).applyMatrix4(camera.matrixWorldInverse)
        bounds.expandByPoint(point)
      }
    }
  })
  const size = bounds.getSize(new THREE.Vector3()), midpoint = bounds.getCenter(new THREE.Vector3())
  const radius = Math.max(size.x, size.y, .001) * .57
  camera.left = midpoint.x - radius
  camera.right = midpoint.x + radius
  camera.top = midpoint.y + radius
  camera.bottom = midpoint.y - radius
  camera.updateProjectionMatrix()
}

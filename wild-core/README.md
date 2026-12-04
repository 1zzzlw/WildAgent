# wild-core

`wild-core` 是 WildAgent 的 WILD 蓝图几何引擎。它读取声明式蓝图，展开门窗等组合构件，求解构件的位置关系，再生成网格、材质参数和诊断信息。调用方可以用这些数据做几何检查，也可以把它们交给 Three.js 等渲染器绘制。

## 安装

```bash
npm install wild-core
```

## 重建一面带窗的墙

在 Node.js 项目根目录创建 `demo.wild`。`wall` 是基础墙体，`window` 通过 `parentWall` 关联墙体。坐标使用 `[x, y, z]`，`y` 向上，长度单位是米。

```json
{
  "meta": { "version": "1.0", "type": "building", "name": "带窗的墙" },
  "geometry": {
    "elements": [
      { "type": "wall", "id": "wall", "from": [-2, 0, 0], "to": [2, 3, 0], "thickness": 0.2, "material": "plaster" }
    ],
    "components": [
      { "type": "window", "id": "window", "parentWall": "wall", "from": [0, 0.9, 0], "width": 1.2, "height": 1.2, "frameMaterial": "plaster", "glassMaterial": "glass" }
    ]
  },
  "materials": {
    "plaster": { "baseColor": [0.85, 0.82, 0.75], "roughness": 0.8, "metallic": 0, "albedo": 1, "lightingCondition": "D65_noon" },
    "glass": { "baseColor": [0.65, 0.8, 0.9], "roughness": 0.1, "metallic": 0, "albedo": 1, "lightingCondition": "D65_noon", "materialClass": "glass", "transmission": 0.9 }
  }
}
```

在同一目录下创建 `demo.mjs`。

```js
import { readFile } from 'node:fs/promises'
import { compileBlueprintComponents, parseBlueprint, reconstructEntity } from 'wild-core'

const source = await readFile(new URL('./demo.wild', import.meta.url), 'utf8')
const blueprint = parseBlueprint(source)
const compilation = compileBlueprintComponents(blueprint)
const entity = await reconstructEntity(compilation.blueprint)
const diagnostics = [...compilation.diagnostics, ...entity.diagnostics]

for (const issue of diagnostics) {
  console.log(issue.level, issue.code, issue.elementId, issue.message)
}
if (diagnostics.some(issue => issue.level === 'error')) {
  throw new Error('蓝图重建存在错误，请检查上面的诊断')
}

console.log('网格数量', entity.meshes.length)
console.log('场景包围盒', entity.boundingBox)
```

运行 `node demo.mjs`，终端会输出网格数量和场景包围盒。浏览器项目可以通过 `fetch()` 获取蓝图文本，然后从 `parseBlueprint()` 开始走同一套流程。

## 读取重建结果

| 字段 | 用途 |
| --- | --- |
| `entity.meshes` | 每个网格的顶点、可选索引、法线、UV、顶点颜色和变换。`elementId` 可用于定位来源元素。 |
| `entity.materialParams` | 与 `meshes` 按索引对应的材质参数，例如基础色、粗糙度和透射。 |
| `entity.boundingBox` | 整个实体在世界坐标中的轴对齐包围盒，包含 `min` 和 `max`。 |
| `compilation.mapping` | 组合构件与展开后元素的对应关系，可用于把网格拾取还原到源构件。 |
| `compilation.diagnostics`、`entity.diagnostics` | 分别记录构件展开和几何重建阶段的诊断。 |

## 用 Three.js 绘制蓝图

下面用 Vite 启动一个独立的网页示例。先安装依赖，并保留前面的 `demo.wild`。

```bash
npm install three
npm install -D vite
```

在同一目录创建 `index.html`。

```html
<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>WILD 蓝图预览</title>
    <style>
      body { margin: 0; }
      canvas { display: block; }
    </style>
  </head>
  <body>
    <script type="module" src="/main.js"></script>
  </body>
</html>
```

创建 `main.js`，将 Core 返回的每份网格数据转换成一个 Three.js 网格。

```js
import * as THREE from 'three'
import { compileBlueprintComponents, parseBlueprint, reconstructEntity } from 'wild-core'

const response = await fetch(new URL('./demo.wild', import.meta.url))
if (!response.ok) throw new Error(`蓝图读取失败：HTTP ${response.status}`)

const blueprint = parseBlueprint(await response.text())
const compilation = compileBlueprintComponents(blueprint)
const entity = await reconstructEntity(compilation.blueprint)
const errors = [...compilation.diagnostics, ...entity.diagnostics]
  .filter(issue => issue.level === 'error')
if (errors.length) throw new Error(errors.map(issue => issue.message).join('\n'))

const scene = new THREE.Scene()
scene.background = new THREE.Color(0xe8eef4)
const building = new THREE.Group()
scene.add(building)

for (const [index, data] of entity.meshes.entries()) {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(data.geometry, 3))
  if (data.indices) geometry.setIndex(new THREE.BufferAttribute(data.indices, 1))
  if (data.uvs) geometry.setAttribute('uv', new THREE.BufferAttribute(data.uvs, 2))
  if (data.normals) {
    geometry.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3))
  } else {
    geometry.computeVertexNormals()
  }

  const params = entity.materialParams[index]
  const material = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color().setRGB(...params.baseColor, THREE.SRGBColorSpace),
    roughness: params.roughness,
    metalness: params.metallic,
    transmission: params.transmission ?? 0,
    opacity: params.opacity,
    transparent: params.opacity < 1,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.position.set(...data.transform.position)
  mesh.rotation.set(...data.transform.rotation)
  mesh.scale.set(...data.transform.scale)
  building.add(mesh)
}

scene.add(new THREE.HemisphereLight(0xffffff, 0x78828d, 2))
const sun = new THREE.DirectionalLight(0xffffff, 2)
sun.position.set(4, 6, 5)
scene.add(sun)

const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100)
camera.position.set(4, 3, 6)
camera.lookAt(0, 1.5, 0)

const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
document.body.append(renderer.domElement)

function draw() {
  const width = window.innerWidth
  const height = window.innerHeight
  camera.aspect = width / height
  camera.updateProjectionMatrix()
  renderer.setSize(width, height)
  renderer.render(scene, camera)
}

window.addEventListener('resize', draw)
draw()
```

执行 `npx vite`，打开终端给出的地址即可看到带窗的墙。这里演示了基础材质和玻璃透射。移除建筑时，可对示例创建的几何体和材质分别调用 `dispose()` 释放资源。

## 核心方法

下面的方法都可以从 `wild-core` 导入。

| 方法 | 行为与返回值 |
| --- | --- |
| `parseBlueprint(json)` | 解析 JSON 文本、归一化字段并校验蓝图结构，返回 `Blueprint`。输入无效时抛出异常。 |
| `compileBlueprintComponents(blueprint)` | 将 `geometry.components` 展开为基础元素，返回展开后的 `blueprint`、构件映射 `mapping` 和 `diagnostics`。当输入含有门窗等组合构件时，使用返回的 `blueprint` 进行重建。 |
| `reconstructEntity(blueprint, geometryCache?)` | 异步重建网格并求解空间关系，返回 `ReconstructedEntity`。连续重建同一个场景时，可传同一个 `ElementGeometryCache` 实例。 |
| `getEngineCapabilities()` | 查询原语构建能力及支持状态。 |
| `getComponentCapabilities()` | 查询组合构件的支持范围与参数约定。 |
| `triangulatePolygon(points, holes?)` | 对二维多边形及其可选内洞进行三角化。 |
| `validateWorldDocument(document)` | 校验多蓝图世界文档，返回问题列表。 |

## 按用途导入

| 导入路径 | 常用导出 |
| --- | --- |
| `wild-core/compiler` | `compileBlueprintComponents`、`getComponentCapabilities`、`getRecipeDefaults` |
| `wild-core/primitive` | `parseBlueprint`、`reconstructEntity`、`ElementGeometryCache`、`triangulatePolygon` |
| `wild-core/materials` | `BUILTIN_MATERIAL_PRESETS`、`parseMaterialPackageManifest`、`createRenderMaterialDescriptor` |
| `wild-core/relationships` | `buildGeometryRelationIndex`、`collectGeometryDependents`、`validateGeometryRelations` |
| `wild-core/world` | `validateWorldDocument` 和 `WorldDocument` 等世界文档类型 |
| `wild-core/profiler` | `createCompileProfiler`，用于统计解析、构件展开和几何重建耗时。 |
| `wild-core/types` | `Blueprint`、`GeometryElement` 等语言类型，通过 `import type` 使用。 |
| `wild-core/schema.json` | WILD 蓝图的 JSON Schema。 |
| `wild-core/material-presets.json` | 内置材质预设的原始 JSON 数据。 |

```ts
import type { Blueprint, GeometryElement } from 'wild-core/types'
import type { MeshData, ReconstructedEntity } from 'wild-core/primitive'
```

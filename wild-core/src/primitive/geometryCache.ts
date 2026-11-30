import type { MeshData } from './types';

type Builder = (element: any, metricUVs: boolean) => MeshData[];
interface Entry { builder: Builder; meshes: MeshData[]; bytes: number }

/** 缓存 builder 的原始结果；每次返回副本，后续 UV、材质烘焙和 Worker 转移不会污染缓存。 */
export class ElementGeometryCache {
  private readonly entries = new Map<string, Entry>();
  private bytes = 0;
  readonly stats = { hits: 0, builds: 0 };

  clear(): void {
    this.entries.clear();
    this.bytes = 0;
    this.stats.hits = this.stats.builds = 0;
  }

  build(element: object, metricUVs: boolean, builder: Builder): MeshData[] {
    // 输入已经完成宿主、洞口和模板解析；依赖变化自然改变键，不按实体名称猜测失效范围。
    const key = JSON.stringify([element, metricUVs]);
    const previous = this.entries.get(key);
    if (previous?.builder === builder) {
      this.entries.delete(key);
      this.entries.set(key, previous);
      this.stats.hits++;
      return structuredClone(previous.meshes);
    }
    this.stats.builds++;
    const meshes = builder(element, metricUVs);
    let bytes = key.length * 2 + meshes.length * 512;
    const buffers = new Set<ArrayBufferLike>();
    for (const mesh of meshes) {
      for (const array of [mesh.geometry, mesh.indices, mesh.normals, mesh.uvs, mesh.vertexColors]) {
        if (!array || buffers.has(array.buffer)) continue;
        buffers.add(array.buffer);
        bytes += array.buffer.byteLength;
      }
    }
    if (previous) {
      this.bytes -= previous.bytes;
      this.entries.delete(key);
    }
    if (bytes <= 64 * 1024 * 1024) {
      this.entries.set(key, { builder, meshes: structuredClone(meshes), bytes });
      this.bytes += bytes;
    }
    while (this.bytes > 64 * 1024 * 1024 || this.entries.size > 4096) {
      const oldest = this.entries.keys().next().value!;
      this.bytes -= this.entries.get(oldest)!.bytes;
      this.entries.delete(oldest);
    }
    return meshes;
  }
}

import { defineConfig } from 'tsdown'

export default defineConfig({
    entry: {
        index: './src/index.ts',
        types: './types.ts',
        primitive: './src/primitive/index.ts',
        materials: './src/materials/index.ts',
        world: './src/world/index.ts',
        compiler: './src/compiler/index.ts',
        profiler: './src/profiler.ts',
        relationships: './src/relationships.ts',
    },
    format: 'esm',
    outDir: './dist',
    dts: true,
})
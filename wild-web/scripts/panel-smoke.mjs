// 渲染建模面板，验证绘制、放置和物品目录的入口及预览地址。
//
// 为什么需要它：类型检查只能证明「字段对得上」，证明不了「模板里那个 computed
// 真的渲染出了东西」。面板漏条目、分组空掉、把 undefined 当字符串渲染，
// 都不会让 vue-tsc 变红。
//
// 走 vite 的 SSR dev 通道（`ssrLoadModule`）而不是 build：SFC 由 @vitejs/plugin-vue
// 现场编译，不需要为一条冒烟测试维护第二份构建配置。
//
// 用法：node scripts/panel-smoke.mjs
import { readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const entryPath = join(root, '.panel-smoke-entry.ts');
const entryUrl = '/.panel-smoke-entry.ts';

const entry = `
import { createApp, h } from 'vue'
import { createPinia } from 'pinia'
import { ElIcon } from 'element-plus'
import { renderToString } from 'vue/server-renderer'
import BuildingToolsPanel from './src/components/panels/BuildingToolsPanel.vue'
import BuildingCatalog from './src/components/panels/BuildingCatalog.vue'
import { useItemCatalogStore } from './src/stores/itemCatalogStore'

export async function render(items) {
  const pinia = createPinia()
  const app = createApp({ render: () => h('main', [h(BuildingToolsPanel, { active: false }), h(BuildingCatalog, { active: false })]) })
  app.use(pinia)
  app.component('ElIcon', ElIcon)
  useItemCatalogStore(pinia).items = items
  return await renderToString(app)
}
`;

let failures = 0;
let server;
try {
  await writeFile(entryPath, entry, 'utf8');
  // 不在这里再传一次 vue()：vite 会自动加载 vite.config.ts，那份里已经有插件。
  // 重复应用会让 plugin-vue 二次解析已编译产物，报「缺 template/script」这类假错。
  server = await createServer({
    root,
    logLevel: 'silent',
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
  });

  const module = await server.ssrLoadModule(entryUrl);
  const { items } = JSON.parse(await readFile(new URL('../../wild-server/storage/item_catalog/manifest.json', import.meta.url), 'utf8'));
  const html = await module.render(items);

  const expected = [
    '绘制', '放置组件', '家具与物品', '墙体', '地板、天花与屋顶', '专业构件与形体',
    '直墙', '地板', '天花板', '双坡屋顶', '飘窗', '檐口', '灯泡', '台灯', '电梯', '胡桃木单扇门', '橡木双开门',
    '吊扇', '烟囱', '百叶格栅', '双人床', 'building-tools/items/double_bed.webp',
    'data-item-type="bed"', 'data-item-type="chair"', 'data-item-type="sofa"', 'data-item-type="table"', 'data-item-type="storage"',
    'building-tools/items/oak_platform_bed.webp', 'building-tools/items/bentwood_chair.webp',
    'building-tools/items/travertine_dining_table.webp', 'building-tools/items/linen_sectional_sofa.webp',
    'building-tools/items/opal_globe_table_lamp.webp',
  ];
  const missing = expected.filter(text => !html.includes(text));
  if (missing.length > 0) {
    console.error(`✗ 面板没有渲染出: ${missing.join('、')}`);
    failures += 1;
  }

  // 渲染出 undefined / NaN 说明某个 computed 拿到空值还在往外吐。
  if (/>\s*(undefined|NaN)\s*</.test(html)) {
    console.error('✗ 面板里出现了 undefined / NaN 文本');
    failures += 1;
  }

  const tools = [...html.matchAll(/data-modeling-tool="([^"]+)"/g)].map(match => match[1]);
  const presets = [...html.matchAll(/data-modeling-preset="([^"]+)"/g)].map(match => match[1]);
  const options = [...tools, ...presets];
  if (tools.length !== 44 || new Set(options).size !== options.length) {
    console.error('✗ 建模面板存在重复或缺失的工具入口');
    failures += 1;
  }
  if (presets.some(id => !html.includes(`building-tools/presets/${id}.webp`))) {
    console.error('✗ 部分专业构件缺少真实缩略图地址');
    failures += 1;
  }

  if (failures === 0) {
    console.log(`✓ 建模面板渲染通过：${tools.length - 1} 项建模工具、${presets.length} 项独有预设`);
  }
} catch (error) {
  console.error(`✗ 面板渲染抛错: ${error?.stack || error}`);
  failures += 1;
} finally {
  if (server) await server.close();
  await rm(entryPath, { force: true });
}

process.exit(failures === 0 ? 0 : 1);

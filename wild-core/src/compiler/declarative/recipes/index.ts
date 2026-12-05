import type { ComponentRecipe } from '../types'
import fan from './fan.json'
import chimney from './chimney.json'
import louverPanel from './louver_panel.json'
import videoScreen from './video_screen.json'
import cabinet from './cabinet.json'
import cabinetBay from './parts/cabinet_bay.json'
import mountedLouver from './parts/mounted_louver.json'

/**
 * 数据化构件的清单。
 *
 * 新增一个构件 = 放一份同名 `.json` 进本目录 + 在这里加一行 import。
 * 普通新构件使用通用配方槽位，专用协议字段由两份 schema 一起定义。
 *
 * 为什么不用 `import.meta.glob` 自动扫描：`wild-core` 要能被 tsc 独立
 * typecheck，glob 只存在于 vite 里。显式清单换来的是两侧都能编译。
 */
export const RECIPES: readonly ComponentRecipe[] = [
  fan as ComponentRecipe,
  chimney as ComponentRecipe,
  louverPanel as ComponentRecipe,
  videoScreen as ComponentRecipe,
  cabinet as ComponentRecipe,
]

/** 仅供配方及宿主组件引用的零件配方。 */
export const RECIPE_PARTS: readonly ComponentRecipe[] = [
  cabinetBay as ComponentRecipe,
  mountedLouver as ComponentRecipe,
]

# 数据化构件配方（recipes）

本目录顶层的 `.json` 是对外注册的构件配方，`parts/` 存放可复用的零件配方。

## 今天加一个构件要做什么

1. 复制一份现有配方改成你的；
2. 在 `index.ts` 的 `RECIPES` 里加一行 import；
3. 跑 `node wild-web/scripts/component-golden.mjs`。

使用通用配方槽位时，构件注册、默认值和编辑控件由配方驱动。公开的专用字段按下文同步 Schema。

对比迁移前：加「风扇」要改 9 处（6 处是登记性重复声明）。现在只剩数据。

> 显示名 `label` / 图标 `icon` / 拖入初始值 `defaults` / 材质字段 `materialFields`
> 也写在配方里。构件面板、属性面板、拖入默认值三处全部从配方读 ——
> 所以这三种「面板登记」同样不用改代码。

## 配方结构

| 字段 | 作用 |
|---|---|
| `type` | 对应 `component.type`，全局唯一 |
| `host` | 宿主种类，**闭集**：`position` / `none` / `roof` / `wall` |
| `coordinates` | `local` 在原点构造零件，再用实例的 `position` 和 XYZ 弧度 `rotation` 移动、旋转 |
| `params` | 参数表，字段名即作用域变量名，同时供属性面板使用 |
| `guards` | 参数校验，`expr` 为假则拒绝编译（替代手写 `throw`） |
| `elements[]` | 元素模板或子配方实例。元素模板的 `id`、`type`、`repeat`、`behavior` 由解释器处理 |

### 表达式

任何值写成 `{ "$": "表达式" }` 就参与求值，否则按字面量处理。

作用域变量 = 组件自身的全部字段（`width` / `radius` / `material` …），外加：

| 变量 | 含义 |
|---|---|
| `id` | 组件 id |
| `pos.x / pos.y / pos.z` | `position` 的分量视图（数组没有 `.x`，所以单列） |
| `i` / `n` / `t` | 仅在 `repeat` 内：序号 / 总数 / 归一化进度 |
| `angle` | 仅 `polar`：当前角度（弧度） |

可用函数：`min max abs round floor ceil sqrt hypot clamp if default cos sin tan deg`。
运算符：`+ - * / %`、`== != < <= > >=`、`&& || !`、`a ? b : c`、`a ?? b`。
数值缺失时用 `radius ?? 0.65` 写默认值 —— **不要在配方里另建一层默认值表**。

### 复制

```json
"repeat": { "kind": "polar",  "count": "bladeCount ?? 4" }
"repeat": { "kind": "linear", "count": "slatCount ?? 12", "step": ["0", "0", "0"] }
"repeat": { "kind": "stack",  "count": "floorCount", "stepY": "floorHeight" }
```

单构件副本上限 512，超了直接报错（防止一份坏配方把浏览器打死）。

### 子配方与安装坐标

子节点使用 `type: "component"`，通过 `recipe` 引用已注册的 `host: "position"`、`coordinates: "local"` 配方。`parameters` 用当前父配方的参数求值，`position` 和 `rotation` 在父坐标中生效，`repeat` 可复制整个子组件。用父实例 ID 和重复序号组成子实例 ID，保证尺寸和位姿变化时仍能定位相应零件。编译器检查循环、重复 ID、嵌套深度和累计展开量。

`cabinet.json` 通过 `parts/cabinet_bay.json` 重复柜格，`parts/mounted_louver.json` 通过 `louver_panel` 重复百叶分幅。子配方与装配表达式写在项目配方中。`.wild` 文件记录组件实例、安装关系和参数。下例是一条外百叶窗实例。

```json
{"type":"window","id":"w_01","parentWall":"wall_01","from":[1.2,0.9,0],"width":1.6,"height":1.25,"shade":{"panels":2,"slatCount":12,"slatAngle":28}}
```

窗洞随宿主重算，百叶以选定的墙表面为安装面。通过 `shade.side` 可沿墙法线显式选择正侧或负侧，省略时由布局推断外侧。带外百叶的窗使用固定、推拉或升降窗扇。`cabinet` 的 `position` 在柜底中心，局部 +Z 朝柜门。路径栏杆用 `infillLayout: "between_posts"` 按立柱分块，保留贴合斜边的玻璃和夹件。

公开字段的专用契约需要同步维护 `wild-core/schema.json` 和后端部署使用的 `wild-server/storage/knowledge_base/schema.json`。

## 通用能力与扩展

- **宿主角是闭集**。`wall`（沿墙距离/标高/法向偏移 → 世界坐标）、`roof`（屋面高度求解）
  需要读相邻元素，只能由引擎实现。要一种新的宿主语义，仍然得动引擎。
- **行为按能力注册**。已有 `rotor` / `elevator` / `light` / `opening` 保持兼容；新增能力使用
  `{"kind":"extension","capability":"能力名","config":{...}}`。Core 的
  `registerExtensionBehaviorCapability()` 声明并校验数据，前端的
  `registerElementBehaviorRuntime()` 接入创建、交互、逐帧更新和释放。定义须随 Core 公共入口加载，
  使主线程、Worker 和离线编译一致；运行状态与 DOM/GPU 资源只保留在前端实例中。
- **不跑任意代码**。表达式只解释白名单语法树，`primitive/registry.ts` 的
  「蓝图不能携带或执行 JavaScript」同样适用于这里。加一行 `eval` 就等于把数据格式
  变成代码执行入口。

新增组件优先只增加配方与清单；新增通用能力时才扩充求解或运行时，并通过同一入口被其他组件复用。

### 视频表面

`video_screen.json` 是可复用于电视、显示器和广告屏的配方。源数据示例：

```json
{"type":"video_screen","id":"display_01","position":[0,1,0],"width":1.6,"height":0.9,"src":"/videos/demo.webm"}
```

示例视频地址需替换为实际可访问的资源。空地址显示待配置屏幕；属性面板按配方参数显示地址输入。
屏幕正面朝 +Z，`position` 为底部中心；右键播放/暂停，默认静音循环。任意配方的平面屏幕零件都可复用：

```json
"behavior": {"kind":"extension","capability":"video","config":{"src":{"$":"src"},"loop":true,"muted":true,"autoplay":false}}
```

支持 HTTP(S)、相对资源路径及 blob URL；外部资源须允许浏览器访问。本地磁盘路径须先经资源接口提供。
视频帧复用视口的按需渲染；不支持视频帧回调时使用视口逐帧更新，移除或更换源时释放播放器、纹理及回调。
能力配置中可声明 `autoplay`、`loop` 和 `muted` 布尔值；浏览器拒绝播放时保留可再次交互的屏幕及失败状态。

## 验证

```bash
node wild-web/scripts/component-golden.mjs           # 比对 + 引擎重建 + 面板覆盖
node wild-web/scripts/component-golden.mjs --write    # 只在确认改动是有意的时候
node wild-web/scripts/panel-smoke.mjs                 # 真渲染构件面板，检查条目文案
```

`component-golden.mjs` 做四件事：
1. 原有 12 种构件 + 新构件的 element 序列与基线**逐字段**比对
   （round 到 1e-6 米，浮点末位噪声不会假红）；
2. 真跑一次 `reconstructEntity`，任何 error / 空几何 / 0 三角形都算失败 ——
   编译通过不等于引擎能重建；
3. 能力清单必须包含 fixture 里的每种类型；
4. `getRecipeDefaults()` 必须给出 `position`，且 `buildComponentEntries()` 覆盖全部类型。

`panel-smoke.mjs` 用 vite 的 SSR 通道把 `LibraryPanel.vue` 真渲染成 HTML，
检查关键文案与格子数量 —— 面板漏一格不会让任何类型检查变红。

export type BuildingToolMode = 'select' | 'segment' | 'rectangle' | 'arc' | 'polygon' | 'wall' | 'point'

type ToolDefinition = { label: string; icon: string | null; mode: BuildingToolMode; instruction: string; shortcut?: string; walls?: boolean }

export const BUILDING_TOOLS = {
  select: { label: '选择', icon: null, mode: 'select', instruction: '' },
  wall: { label: '直墙', icon: 'wall.webp', mode: 'segment', instruction: '点击两点连续画墙', shortcut: 'b', walls: true },
  rectangle: { label: '矩形墙', icon: 'room.webp', mode: 'rectangle', instruction: '点击矩形的两个对角', walls: true },
  arc: { label: '弧墙', icon: 'walllow.webp', mode: 'arc', instruction: '依次点击起点、终点和弧上经过点', shortcut: 'h', walls: true },
  polygonWall: { label: '多边形墙', icon: 'polygon-room.webp', mode: 'polygon', instruction: '沿房间轮廓点击，闭合后生成墙段', walls: true },
  floor: { label: '地板', icon: 'floor.webp', mode: 'polygon', instruction: '沿地板轮廓点击' },
  exterior: { label: '外部区域', icon: 'zone.webp', mode: 'polygon', instruction: '沿室外铺地区域点击' },
  door: { label: '门', icon: 'door.webp', mode: 'wall', instruction: '点击墙体放置门' },
  window: { label: '窗', icon: 'window.webp', mode: 'wall', instruction: '点击墙体放置窗' },
  bay_window: { label: '飘窗', icon: 'window.webp', mode: 'wall', instruction: '点击墙体放置外凸窗' },
  opening: { label: '门窗洞', icon: 'wallcut.webp', mode: 'wall', instruction: '点击直墙生成贯通洞口' },
  column: { label: '柱子', icon: 'column.webp', mode: 'point', instruction: '点击定位柱子的中心' },
  beam: { label: '梁', icon: 'beam.svg', mode: 'segment', instruction: '点击梁的两个端点' },
  stair: { label: '楼梯', icon: 'stairs.webp', mode: 'segment', instruction: '先点击起步点，再点击上楼方向的终点' },
  chimney: { label: '烟道', icon: 'chimney.webp', mode: 'point', instruction: '点击定位中空烟道' },
  slabHole: { label: '楼板洞口', icon: 'wallcut.webp', mode: 'rectangle', instruction: '在楼板内点击洞口的两个对角' },
  pipeCover: { label: '包管', icon: 'box-vent.webp', mode: 'point', instruction: '点击定位包管外壳' },
  sill: { label: '飘窗台', icon: 'floor.webp', mode: 'wall', instruction: '点击直墙添加向外伸出的窗台' },
  niche: { label: '壁龛', icon: 'wallcut.webp', mode: 'wall', instruction: '点击直墙放置有底的凹龛' },
  ceiling: { label: '天花板', icon: 'ceiling.webp', mode: 'polygon', instruction: '沿天花板轮廓点击' },
  roof: { label: '双坡屋顶', icon: 'roof.webp', mode: 'rectangle', instruction: '点击屋顶投影的两个对角' },
  elevator: { label: '电梯', icon: 'elevator.webp', mode: 'point', instruction: '点击定位电梯井，楼板洞口单独绘制' },
  shelf: { label: '置物架', icon: 'shelf.webp', mode: 'point', instruction: '点击放置置物架' },
  railing: { label: '栏杆', icon: 'fence.webp', mode: 'segment', instruction: '点击栏杆的两个端点' },
  fence: { label: '围栏', icon: 'fence.webp', mode: 'segment', instruction: '点击围栏的两个端点' },
  post: { label: '立柱', icon: 'column1.webp', mode: 'point', instruction: '点击定位立柱的中心' },
  ramp: { label: '坡道', icon: 'terrain-raise.webp', mode: 'segment', instruction: '从坡道底端点击到上坡终点' },
  terrace: { label: '露台', icon: 'floor.webp', mode: 'polygon', instruction: '沿露台板轮廓点击' },
  balcony: { label: '阳台', icon: 'room.webp', mode: 'wall', instruction: '点击直墙定位阳台' },
  canopy: { label: '雨棚', icon: 'ceiling.webp', mode: 'wall', instruction: '点击直墙定位雨棚' },
  lawn: { label: '草地', icon: 'garden-lawn.webp', mode: 'polygon', instruction: '沿草地轮廓点击' },
  planting: { label: '种植池', icon: 'garden-planting.webp', mode: 'polygon', instruction: '沿种植池轮廓点击' },
  hedge: { label: '绿篱', icon: 'garden-hedge.webp', mode: 'segment', instruction: '点击绿篱的两个端点' },
  tree: { label: '树木', icon: 'garden-tree.webp', mode: 'point', instruction: '点击定位树干' },
  rock: { label: '景石', icon: 'garden-rock.webp', mode: 'point', instruction: '点击放置景石' },
  duct: { label: '通风管', icon: 'duct.webp', mode: 'segment', instruction: '点击两个端点布置矩形风管' },
  pipe: { label: '排水管', icon: 'dwv-pipes.webp', mode: 'segment', instruction: '点击两个端点布置圆管' },
  lineset: { label: '冷媒管', icon: 'lineset.webp', mode: 'segment', instruction: '点击两个端点布置冷媒管' },
  liquidLine: { label: '液管', icon: 'lineset.webp', mode: 'segment', instruction: '点击两个端点布置液管' },
  register: { label: '风口面板', icon: 'registers.webp', mode: 'point', instruction: '点击定位天花板风口面板' },
  hvac: { label: '空调设备', icon: 'HVAC.webp', mode: 'point', instruction: '点击摆放空调设备外形' },
} as const satisfies Record<string, ToolDefinition>

export type PlanTool = keyof typeof BUILDING_TOOLS

export function buildingTool(tool: PlanTool): ToolDefinition {
  return BUILDING_TOOLS[tool]
}

export const BUILDING_TOOL_GROUPS: { title: string; tools: readonly PlanTool[]; collapsed?: boolean }[] = [
  { title: '画房间', tools: ['select', 'wall', 'rectangle', 'arc', 'polygonWall', 'exterior', 'floor'] },
  { title: '放门窗', tools: ['door', 'window', 'bay_window', 'opening'] },
  { title: '加结构', tools: ['column', 'beam', 'stair', 'chimney', 'slabHole', 'pipeCover', 'sill', 'niche', 'ceiling', 'roof', 'elevator', 'shelf'] },
  { title: '室外构件', tools: ['fence', 'railing', 'post', 'ramp', 'terrace', 'balcony', 'canopy', 'lawn', 'planting', 'hedge', 'tree', 'rock'], collapsed: true },
  { title: '机电几何', tools: ['duct', 'pipe', 'lineset', 'liquidLine', 'register', 'hvac'], collapsed: true },
]

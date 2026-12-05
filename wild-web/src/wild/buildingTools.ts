export type BuildingToolMode = 'select' | 'segment' | 'rectangle' | 'arc' | 'polygon' | 'wall' | 'point'

type ToolDefinition = { label: string; mode: BuildingToolMode; instruction: string; shortcut?: string; walls?: boolean }

export const BUILDING_TOOLS = {
  select: { label: '选择', mode: 'select', instruction: '' },
  wall: { label: '直墙', mode: 'segment', instruction: '点击两点连续画墙', shortcut: 'b', walls: true },
  rectangle: { label: '矩形墙', mode: 'rectangle', instruction: '点击矩形的两个对角', walls: true },
  arc: { label: '弧墙', mode: 'arc', instruction: '依次点击起点、终点和弧上经过点', shortcut: 'h', walls: true },
  polygonWall: { label: '多边形墙', mode: 'polygon', instruction: '沿房间轮廓点击，闭合后生成墙段', walls: true },
  floor: { label: '地板', mode: 'polygon', instruction: '沿地板轮廓点击' },
  exterior: { label: '外部区域', mode: 'polygon', instruction: '沿室外铺地区域点击' },
  door: { label: '门', mode: 'wall', instruction: '点击墙体放置门' },
  walnutDoor: { label: '胡桃木单扇门', mode: 'wall', instruction: '点击墙体放置胡桃木单扇门' },
  oakDoubleDoor: { label: '橡木双开门', mode: 'wall', instruction: '点击墙体放置橡木双开门' },
  window: { label: '窗', mode: 'wall', instruction: '点击墙体放置窗' },
  shadedWindow: { label: '外百叶窗', mode: 'wall', instruction: '点击直墙放置带外百叶的推拉窗' },
  bay_window: { label: '飘窗', mode: 'wall', instruction: '点击墙体放置外凸窗' },
  opening: { label: '门窗洞', mode: 'wall', instruction: '点击直墙生成贯通拱形洞口' },
  column: { label: '柱子', mode: 'point', instruction: '点击定位柱子的中心' },
  beam: { label: '梁', mode: 'segment', instruction: '点击梁的两个端点' },
  stair: { label: '楼梯', mode: 'segment', instruction: '先点击起步点，再点击上楼方向的终点' },
  chimney: { label: '烟道', mode: 'point', instruction: '点击定位中空烟道' },
  slabHole: { label: '楼板洞口', mode: 'rectangle', instruction: '在楼板内点击洞口的两个对角' },
  pipeCover: { label: '包管', mode: 'point', instruction: '点击定位包管外壳' },
  sill: { label: '飘窗台', mode: 'wall', instruction: '点击直墙添加向外伸出的窗台' },
  niche: { label: '壁龛', mode: 'wall', instruction: '点击直墙放置有底的凹龛' },
  ceiling: { label: '天花板', mode: 'polygon', instruction: '沿天花板轮廓点击' },
  roof: { label: '双坡屋顶', mode: 'rectangle', instruction: '点击屋顶投影的两个对角' },
  elevator: { label: '电梯', mode: 'point', instruction: '点击定位电梯井，楼板洞口单独绘制' },
  shelf: { label: '置物架', mode: 'point', instruction: '点击放置置物架' },
  cabinet: { label: '模块地柜', mode: 'point', instruction: '点击放置地柜，可编辑柜格数和台面尺寸' },
  railing: { label: '玻璃栏杆', mode: 'segment', instruction: '点击栏杆的两个端点，沿立柱分块安装玻璃' },
  fence: { label: '围栏', mode: 'segment', instruction: '点击围栏的两个端点' },
  post: { label: '立柱', mode: 'point', instruction: '点击定位立柱的中心' },
  ramp: { label: '坡道', mode: 'segment', instruction: '从坡道底端点击到上坡终点' },
  terrace: { label: '露台', mode: 'polygon', instruction: '沿露台板轮廓点击' },
  balcony: { label: '阳台', mode: 'wall', instruction: '点击直墙定位阳台' },
  canopy: { label: '雨棚', mode: 'wall', instruction: '点击直墙定位雨棚' },
  lawn: { label: '草地', mode: 'polygon', instruction: '沿草地轮廓点击' },
  planting: { label: '种植池', mode: 'polygon', instruction: '沿种植池轮廓点击' },
  hedge: { label: '绿篱', mode: 'segment', instruction: '点击绿篱的两个端点' },
  tree: { label: '树木', mode: 'point', instruction: '点击定位树干' },
  rock: { label: '景石', mode: 'point', instruction: '点击放置景石' },
  duct: { label: '通风管', mode: 'segment', instruction: '点击两个端点布置矩形风管' },
  pipe: { label: '排水管', mode: 'segment', instruction: '点击两个端点布置圆管' },
  lineset: { label: '冷媒管', mode: 'segment', instruction: '点击两个端点布置冷媒管' },
  liquidLine: { label: '液管', mode: 'segment', instruction: '点击两个端点布置液管' },
  register: { label: '风口面板', mode: 'point', instruction: '点击定位天花板风口面板' },
  hvac: { label: '空调设备', mode: 'point', instruction: '点击摆放空调设备外形' },
} as const satisfies Record<string, ToolDefinition>

export type PlanTool = keyof typeof BUILDING_TOOLS

export function buildingTool(tool: PlanTool): ToolDefinition {
  return BUILDING_TOOLS[tool]
}

export const BUILDING_TOOL_GROUPS: { section: 'draw' | 'place'; title: string; tools: readonly PlanTool[]; collapsed?: boolean }[] = [
  { section: 'draw', title: '墙体', tools: ['select', 'wall', 'rectangle', 'arc', 'polygonWall'] },
  { section: 'draw', title: '地板、天花与屋顶', tools: ['floor', 'ceiling', 'slabHole', 'roof'] },
  { section: 'draw', title: '梁、楼梯与栏杆', tools: ['beam', 'stair', 'railing', 'fence', 'ramp'], collapsed: true },
  { section: 'draw', title: '室外铺地与绿化', tools: ['exterior', 'terrace', 'lawn', 'planting', 'hedge'], collapsed: true },
  { section: 'draw', title: '管线', tools: ['duct', 'pipe', 'lineset', 'liquidLine'], collapsed: true },
  { section: 'place', title: '门', tools: ['door', 'walnutDoor', 'oakDoubleDoor'] },
  { section: 'place', title: '窗与贴墙构件', tools: ['window', 'shadedWindow', 'bay_window', 'opening', 'sill', 'niche', 'balcony', 'canopy'] },
  { section: 'place', title: '结构、机电与景观', tools: ['column', 'post', 'elevator', 'chimney', 'pipeCover', 'register', 'hvac', 'tree', 'rock'], collapsed: true },
  { section: 'place', title: '置物架与地柜', tools: ['shelf', 'cabinet'], collapsed: true },
]

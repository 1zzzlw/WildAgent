/**
 * 原语引擎参考实现 v1.0 — 内部类型定义
 * 
 * 引擎内部类型定义。
 * 语言规范类型从 ../../types 导入（纯类型，使用 import type）。
 */

import type {
  Vec3, Color, Meta, GeometryElement, MaterialDef,
  PBRTextureSetAsset,
  PhysicsData, ScriptData, AnimationParams, Blueprint, Placement,
  WallParams, FloorParams, ColumnParams, BeamParams, RoofParams,
  OpeningParams, StairParams, FurnitureParams, DenseBrickParams, BodyParams,
  PrimitiveParams, SolidParams, SolidProfile,
  InteractiveElementBehavior,
  WeatheringEffect, MossEffect, EdgeWearEffect, GrainEffect, EffectLayer,
  ConstraintData, HingeConstraint, SliderConstraint,
  ScriptCondition, ActionData,
  InstanceRef
} from '../../types.ts';
import type { RenderMaterialDescriptor } from '../materials/contracts';

// 重新导出语言规范类型,供引擎其他模块使用
export type {
  Vec3, Color, Meta, GeometryElement, MaterialDef, PBRTextureSetAsset, PhysicsData, ScriptData, AnimationParams, Blueprint, Placement,
  WallParams, FloorParams, ColumnParams, BeamParams, RoofParams, OpeningParams, StairParams,
  FurnitureParams, DenseBrickParams, BodyParams,
  PrimitiveParams, SolidParams, SolidProfile,
  InteractiveElementBehavior,
  WeatheringEffect, MossEffect, EdgeWearEffect, GrainEffect, EffectLayer,
  ConstraintData, HingeConstraint, SliderConstraint,
  ScriptCondition, ActionData,
  InstanceRef
};

/** 引擎输出的网格数据 */
export interface MeshData {
  geometry: Float32Array;
  indices?: Uint32Array;
  /** 法线（逐顶点，同 geometry 长度） */
  normals?: Float32Array;
  /** UV（逐顶点，每个顶点 2 个分量） */
  uvs?: Float32Array;
  /** 逐顶点颜色 [R,G,B,...]，用于程序化纹理 */
  vertexColors?: Float32Array;
  /** 附着在原构件上的外观几何，碰撞和拾取仍使用原构件。 */
  visualOnly?: boolean;
  /** 植被远景使用索引的前 indexCount 项，leafSize 是局部坐标中的叶片尺寸估计。 */
  plantCoverLod?: { indexCount: number; leafSize: number };
  transform: {
    position: Vec3;
    rotation: Vec3;
    scale: Vec3;
  };
  /** 该网格来自哪个原始构件（如 "front_door"、"main_roof"） */
  elementId?: string;
  materialRef: string;
  /** stone_block 图案的缝隙颜色（来自蓝图 surface.mortarColor） */
  patternMortarColor?: [number, number, number];
  /**
   * 引擎标记该网格是否可交互（门、开关等可点击构件）。
   * 由引擎根据 behaviors.physics.constraints 中的 hinge/slider 自动推导，
   * viewer 无需猜测。
   */
  interactive?: boolean;
  /** renderer 用于右键开合门窗的确定性变换。 */
  interaction?: InteractiveElementBehavior;
  /** 编辑器可将同一组合构件的网格作为整体拖动。 */
  draggable?: boolean;
  label?: import('../../types').TextLabel;
}

/** 引擎输出的材质参数 */
export interface MaterialParams {
  baseColor: Color;
  roughness: number;
  metallic: number;
  albedo: number;
  emissive: Color;
  opacity: number;
  effects: import('../../types').EffectLayer[];
  lightingCondition: string;
  embeddedImage?: import('../../types').EmbeddedImageData;
  textures?: import('../../types').MaterialDef['textures'];
  normalScale?: number;
  uvScale?: [number, number];
  materialClass?: import('../../types').MaterialDef['materialClass'];
  planarReflection?: import('../../types').MaterialDef['planarReflection'];
  side?: import('../../types').MaterialDef['side'];
  transmission?: number;
  ior?: number;
  thickness?: number;
  attenuationColor?: import('../../types').Color;
  attenuationDistance?: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  anisotropy?: number;
  anisotropyRotation?: number;
  sheen?: number;
  sheenColor?: import('../../types').Color;
  emissiveIntensity?: number;
  procedural?: import('../../types').MaterialDef['procedural'];
  renderDescriptor: RenderMaterialDescriptor;
}

export interface EngineDiagnostic {
  level: 'info' | 'warning' | 'error';
  code: string;
  message: string;
  elementId?: string;
  elementType?: string;
}

export interface EngineCapability {
  type: string;
  status: 'stable' | 'partial' | 'experimental';
  description: string;
}

/** 轴对齐包围盒 */
export interface AABB {
  min: Vec3;
  max: Vec3;
}

/** 引擎重建后的完整实体 */
export interface ReconstructedEntity {
  /** 已成功参与布尔运算且不再单独显示的输入实体。 */
  hiddenElementIds?: string[];
  meshes: MeshData[];
  materialParams: MaterialParams[];
  boundingBox: AABB;  // 所有网格在世界空间中的轴对齐包围盒
  physics?: PhysicsData;
  scripts?: ScriptData[];
  animation?: AnimationParams;
  diagnostics: EngineDiagnostic[];
}

/** 空间索引：快速查找相邻构件 */
export interface SpatialIndex {
  // 按构件 ID 索引
  byId: Map<string, GeometryElement>;
  // 按三维空间网格索引（每个单元存储其内的构件 ID 集合）
  grid: Map<string, Set<string>>;
  // 网格单元大小（米）
  cellSize: number;
}

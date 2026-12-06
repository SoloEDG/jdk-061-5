// 核心数据类型：描述一次「凸纹透明片偏折测量」实验中的观测与结论。
// 纯类型声明，浏览器与 Node 原型共用。

export type Vec2 = Readonly<{ x: number; y: number }>

/** 机位标识：3×3 阵列中的整数坐标，如 {x:-1,y:-1} 为左上相机。 */
export type Camera = Vec2

/** 一张原始照片的标识与角色。 */
export type FrameRole = 'reference' | 'sample'

export type FrameId = string

export type Frame = Readonly<{
  id: FrameId
  role: FrameRole
  camera: Camera
  /** 透明片与棋盘的间距 g；参考照（无片）记为 0。 */
  gap: number
  label: string
  width: number
  height: number
  /** 灰度像素，行优先，取值 0..255。 */
  gray: Uint8ClampedArray
}>

/** 棋盘交点（网格点）的真值/参考描述。 */
export type GridNode = Readonly<{
  id: string
  i: number
  j: number
  /** 该点在零视差投影下的板面坐标（世界坐标，单位像素）。 */
  world: Vec2
}>

/** 单张照片里对某个网格点的一次观测。 */
export type CornerObservation = Readonly<{
  frameId: FrameId
  camera: Camera
  gap: number
  nodeId: string
  /** 检测到的亚像素位置；null 表示该交点在这张原照中缺失。 */
  pos: Vec2 | null
  /** 同机位参考照中该交点的位置（视差基准）。 */
  ref: Vec2
}>

export type FailureClass =
  | 'refracted-out' // 反推位置落在画面之外：光被折射出视野
  | 'occluded'      // 反推位置在画面内、但落在板缘遮挡区：被边缘挡住
  | 'ambiguous'     // 存在多个光路（偏折方向符号）均可解释现有观测
  | 'unexplained'   // 画面内、无遮挡却缺失：证据不足，需补拍

export type DeflectionStatus = 'confirmed' | FailureClass

/** 一条入射方向的回溯记录，绑定到具体原照。 */
export type IncidentTrace = Readonly<{
  frameId: FrameId
  camera: Camera
  gap: number
  /** 入射方向（板面坐标内的斜率，单位：像素/间距单位）。 */
  direction: Vec2
  /** 该方向所依据的观测交点位置。 */
  observedAt: Vec2 | null
}>

export type DeflectionResult = Readonly<{
  nodeId: string
  /** 拟合得到的局部偏折方向 β（像素/间距单位）。 */
  beta: Vec2
  /** 视差项拟合值 P = -k·c（像素/间距单位）。 */
  parallax: Vec2
  /** 拟合残差 RMSE（像素）。 */
  rmse: number
  status: DeflectionStatus
  /** 多光路解释：ambiguous 时列出全部候选 β，confirmed 时仅一个。 */
  candidates: readonly Vec2[]
  /** 参与联合证实的独立观测（机位 × 间距）。 */
  evidence: readonly string[]
}>

export type FailureReport = Readonly<{
  frameId: FrameId
  camera: Camera
  gap: number
  nodeId: string
  classification: FailureClass
  /** 用另一间距照片反推得到的棋盘交点位置。 */
  backProjected: Vec2 | null
  /** 反推所用的另一间距原照。 */
  partnerFrameId: FrameId | null
  /** 回到各入射方向的原照清单。 */
  traces: readonly IncidentTrace[]
  explanation: string
}>

export type StudyReport = Readonly<{
  /** 全局视差系数 k（每轴），由全部参考照联合标定。 */
  parallaxScale: Vec2
  results: readonly DeflectionResult[]
  failures: readonly FailureReport[]
  frames: readonly Frame[]
  nodes: readonly GridNode[]
  /** 每个机位参考照中各节点的检测位置（叠加层定位用）。 */
  referencePositions: Readonly<Record<string, Readonly<Record<string, Vec2>>>>
}>

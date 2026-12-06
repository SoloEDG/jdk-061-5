// 合成实验生成器。
//
// 生成 3×3 机位 × {参考(无片), 间距 g1, 间距 g2} 共 27 张照片，并注入：
//   1. 平滑的局部偏折场 β(u)（凸纹各段把光弯向不同方向）；
//   2. 两条反向凸脊：正视机位读数接近，离轴/增大间距后符号被分离；
//   3. 强偏折节点：大间距 + 一侧机位时交点被折射出画面；
//   4. 板缘遮罩：底部边框在部分机位整列挡住交点（两间距都缺）；
//   5. 局部镀膜脱落区：仅大间距出现的额外缺失，制造证据稀薄的多光路情形。
// 真值 betaTruth 仅用于测试比对，测量管线不会读取它。

import { add, mul, scale, sub, v } from './geometry.ts'
import { buildGrid, renderChecker, type GridSpec } from './grid.ts'
import type { Camera, Frame, GridNode, Vec2 } from './types.ts'

export type StudyConfig = Readonly<{
  spec: GridSpec
  cameras: readonly Camera[]
  gap1: number
  gap2: number
  parallaxScale: Vec2
  referenceDepth: number
  noise: number
}>

export type GeneratedStudy = Readonly<{
  config: StudyConfig
  frames: readonly Frame[]
  nodes: readonly GridNode[]
  betaTruth: readonly Vec2[]
  /** 板缘遮挡判定（true 表示该像素被边框挡住）。 */
  occluder: (x: number, y: number) => boolean
  /** 镀膜脱落区（仅在 gap2 生效）内的节点 id。 */
  dropoutNodes: ReadonlySet<string>
  /** 双稳态光路区（两间距等效偏折不同）内的节点 id。 */
  bistableNodes: ReadonlySet<string>
  /** 出框凸纹区（大间距右离轴时折射出视野）内的节点 id。 */
  outOfFrameNodes: ReadonlySet<string>
}>

const CAMERAS: Camera[] = [-1, 0, 1].flatMap(cy => [-1, 0, 1].map(cx => v(cx, cy)))

export const DEFAULT_CONFIG: StudyConfig = {
  spec: { nodesX: 8, nodesY: 7, square: 32, margin: 48, width: 312, height: 270 },
  cameras: CAMERAS,
  gap1: 1,
  gap2: 2,
  parallaxScale: v(5, 4),
  referenceDepth: 1.2,
  noise: 4,
}

function trueBeta(nodes: readonly GridNode[], spec: GridSpec): Vec2[] {
  const { nodesX, nodesY } = spec
  return nodes.map(node => {
    const { i, j } = node
    // 最右列：强向右凸脊，大间距离轴时出框（最大位移控制在一个方格内，保证可测）。
    if (i >= nodesX - 1) return v(12, 0)
    // 最左列：强向左凸脊，与右列构成「正视读数相近、离轴反向」的一对。
    if (i === 0) return v(-12, 0)
    // 底行：向下偏折，配合底部边框造成遮挡。
    if (j >= nodesY - 1) return v(0, 10)
    // 其余：随位置缓慢变化的凸纹场。
    return v(
      2.2 * Math.sin((2 * Math.PI * i) / (nodesX - 1)),
      2.2 * Math.cos((2 * Math.PI * j) / (nodesY - 1)),
    )
  })
}

/** 参考照（无片）中的位置：仅含视差。 */
function referencePosition(world: Vec2, camera: Camera, cfg: StudyConfig): Vec2 {
  return sub(world, scale(mul(cfg.parallaxScale, camera), cfg.referenceDepth))
}

/** 放片后位置：参考位置 + 间距 × (偏折 - 视差项)。 */
function samplePosition(ref: Vec2, camera: Camera, gap: number, beta: Vec2, cfg: StudyConfig): Vec2 {
  const term = sub(beta, mul(cfg.parallaxScale, camera))
  return add(ref, scale(term, gap))
}

export function generateStudy(config: StudyConfig = DEFAULT_CONFIG): GeneratedStudy {
  const cfg = config
  const { spec, cameras, gap1, gap2, noise } = cfg
  const { nodes } = buildGrid(spec)
  const betaTruth = trueBeta(nodes, spec)
  const { width: w, height: h } = spec

  // 板缘遮罩：底板比棋盘略宽，底部不透明边框占一条。
  const rimTop = h - 22
  const occluder = (x: number, y: number) => y >= rimTop && x >= 30 && x <= w - 30

  // 镀膜脱落：仅 gap2 出现，选内部两个节点制造证据稀薄区。
  const dropoutNodes = new Set<string>([`n-${Math.floor(spec.nodesX / 2)}-${Math.floor(spec.nodesY / 2)}`,
    `n-${Math.floor(spec.nodesX / 2) + 1}-${Math.floor(spec.nodesY / 2)}`])

  // 双稳态凸纹区：内部节点在不同间距下等效偏折显著跳变（光路存在两个稳定方向），
  // 这些节点不出框、不被遮挡，单一恒定 β 无法同时解释两个间距，是纯粹的「多光路」来源。
  const bistableNodes = new Set<string>(['n-3-3', 'n-4-3'])
  const bistableShift = v(11, 0)

  // 出框凸纹区：与最右列主脊重合，取略大的恒定偏折，使小间距仍在画面内可测、
  // 大间距叠加离轴视差时交点被推出画面（折射出视野）。
  const outOfFrameNodes = new Set<string>(['n-7-1', 'n-7-2'])
  const outOfFrameExtra = v(2, 0)

  const frames: Frame[] = []
  for (const camera of cameras) {
    const tag = `c${camera.x + 1}${camera.y + 1}`
    const refPos = nodes.map(n => referencePosition(n.world, camera, cfg))
    const make = (gap: number, label: string, withPlate: boolean, dropout: boolean): Frame => {
      const ordered = nodes.map((node, u) => {
        if (!withPlate) return refPos[u]
        // 双稳态区的额外偏折只在大间距出现；出框区为恒定强偏折（两间距一致）。
        let beta = betaTruth[u]
        if (bistableNodes.has(node.id) && gap === gap2) beta = add(beta, bistableShift)
        if (outOfFrameNodes.has(node.id)) beta = add(beta, outOfFrameExtra)
        let p = samplePosition(refPos[u], camera, gap, beta, cfg)
        if (dropout && dropoutNodes.has(node.id)) {
          // 脱落区交点在该照片中不可见：推到画面外，渲染/检测都会缺失。
          p = v(p.x + w, p.y + h)
        }
        return p
      })
      const mask = withPlate ? occluder : null
      const gray = renderChecker(spec, ordered, mask, noise)
      return {
        id: `${tag}-${label}`,
        role: withPlate ? 'sample' : 'reference',
        camera,
        gap: withPlate ? gap : 0,
        label: `机位(${camera.x},${camera.y}) ${withPlate ? `间距${gap}` : '参考'}`,
        width: w,
        height: h,
        gray,
      }
    }
    frames.push(make(0, 'ref', false, false))
    frames.push(make(gap1, 'g1', true, false))
    frames.push(make(gap2, 'g2', true, true))
  }
  return { config: cfg, frames, nodes, betaTruth, occluder, dropoutNodes, bistableNodes, outOfFrameNodes }
}

/** 仅供测试：返回某节点在指定机位/间距下的理论成像位置。 */
export function truthPosition(study: GeneratedStudy, nodeIndex: number, camera: Camera, gap: number): Vec2 {
  const cfg = study.config
  const ref = referencePosition(study.nodes[nodeIndex].world, camera, cfg)
  if (gap === 0) return ref
  const node = study.nodes[nodeIndex]
  let beta = study.betaTruth[nodeIndex]
  if (study.bistableNodes.has(node.id) && gap === cfg.gap2) beta = add(beta, v(11, 0))
  if (study.outOfFrameNodes.has(node.id)) beta = add(beta, v(2, 0))
  return samplePosition(ref, camera, gap, beta, cfg)
}

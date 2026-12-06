// 把检测到的鞍点匹配到参考网格节点。
// 以参考照建立的网格位置为先验，每张照片在搜索半径内做全局最近邻唯一分配；
// 匹配不到的节点记为缺失（pos=null），交由后续失败分类处理。

import { len, sub } from './geometry.ts'
import type { Corner } from './grid.ts'
import type { CornerObservation, Frame, GridNode, Vec2 } from './types.ts'

export type MatchOptions = Readonly<{
  /** 相对方格边长的搜索半径比例。 */
  radiusFraction: number
  square: number
}>

type Assignment = Readonly<{ nodeId: string; pos: Vec2 | null }>

export function matchFrame(
  frame: Frame,
  nodes: readonly GridNode[],
  referencePos: ReadonlyMap<string, Vec2>,
  detected: readonly Corner[],
  options: MatchOptions,
): Assignment[] {
  const radius = options.radiusFraction * options.square
  // 贪心：按距离升序处理所有 (节点, 角点) 候选，保证全局唯一分配。
  const candidates: { nodeIndex: number; cornerIndex: number; d: number }[] = []
  nodes.forEach((node, nodeIndex) => {
    const ref = referencePos.get(node.id)
    if (!ref) return
    detected.forEach((corner, cornerIndex) => {
      const d = len(sub(corner.pos, ref))
      if (d <= radius) candidates.push({ nodeIndex, cornerIndex, d })
    })
  })
  candidates.sort((a, b) => a.d - b.d)
  const usedCorner = new Set<number>()
  const placed = new Map<number, Vec2>()
  for (const cand of candidates) {
    if (usedCorner.has(cand.cornerIndex) || placed.has(cand.nodeIndex)) continue
    usedCorner.add(cand.cornerIndex)
    placed.set(cand.nodeIndex, detected[cand.cornerIndex].pos)
  }
  return nodes.map((node, nodeIndex) => ({
    nodeId: node.id,
    pos: placed.has(nodeIndex) ? placed.get(nodeIndex)! : null,
  }))
}

export function toObservations(
  frame: Frame,
  nodes: readonly GridNode[],
  referencePos: ReadonlyMap<string, Vec2>,
  assignment: readonly Assignment[],
): CornerObservation[] {
  const out: CornerObservation[] = []
  for (const a of assignment) {
    const ref = referencePos.get(a.nodeId)
    if (!ref) continue
    out.push({
      frameId: frame.id,
      camera: frame.camera,
      gap: frame.gap,
      nodeId: a.nodeId,
      pos: a.pos,
      ref,
    })
  }
  return out
}

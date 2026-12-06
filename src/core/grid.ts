// 棋盘渲染（合成数据）与棋盘交点（鞍点）检测。
// 渲染把每个方格当作双线性四边形逐像素反走样填充，因此局部偏折、视差、
// 遮挡都会真实改变交点在图像里的位置，检测端不接触任何真值。

import type { GridNode, Vec2 } from './types.ts'

export const BLACK = 28
export const WHITE = 228
export const BG = 110

export type GridSpec = Readonly<{
  nodesX: number
  nodesY: number
  square: number
  margin: number
  width: number
  height: number
}>

export function buildGrid(spec: GridSpec): { nodes: GridNode[]; nodesX: number; nodesY: number } {
  const { nodesX, nodesY, square, margin } = spec
  const nodes: GridNode[] = []
  for (let j = 0; j < nodesY; j++) {
    for (let i = 0; i < nodesX; i++) {
      nodes.push({
        id: `n-${i}-${j}`,
        i,
        j,
        world: Object.freeze({ x: margin + i * square, y: margin + j * square }),
      })
    }
  }
  return { nodes, nodesX, nodesY }
}

const inside = (p: Vec2, w: number, h: number) => p.x >= 0 && p.y >= 0 && p.x < w && p.y < h

/**
 * 按每个节点的实际成像位置渲染棋盘。nodePos[u] 为节点 u 的像素位置；
 * plateMask 为 true 的像素会被板缘遮挡（填背景）。
 */
export function renderChecker(
  spec: GridSpec,
  orderedPos: readonly Vec2[],
  plateMask: ((x: number, y: number) => boolean) | null,
  noise: number,
): Uint8ClampedArray {
  const { width: w, height: h, nodesX, nodesY } = spec
  const gray = new Uint8ClampedArray(w * h)
  gray.fill(BG)
  const at = (i: number, j: number) => orderedPos[j * nodesX + i]
  // 方格 (si,sj) 的四角是节点 (si,sj)..(si+1,sj+1)。
  for (let sj = 0; sj < nodesY - 1; sj++) {
    for (let si = 0; si < nodesX - 1; si++) {
      const p00 = at(si, sj), p10 = at(si + 1, sj), p01 = at(si, sj + 1), p11 = at(si + 1, sj + 1)
      const shade = (si + sj) % 2 === 0 ? BLACK : WHITE
      rasterQuad(gray, w, h, p00, p10, p11, p01, shade, plateMask)
    }
  }
  if (noise > 0) {
    for (let p = 0; p < gray.length; p++) {
      gray[p] = Math.max(0, Math.min(255, gray[p] + (Math.random() - 0.5) * 2 * noise))
    }
  }
  return gray
}

function rasterQuad(
  gray: Uint8ClampedArray, w: number, h: number,
  p00: Vec2, p10: Vec2, p11: Vec2, p01: Vec2,
  shade: number,
  plateMask: ((x: number, y: number) => boolean) | null,
) {
  const minX = Math.max(0, Math.floor(Math.min(p00.x, p10.x, p11.x, p01.x)))
  const maxX = Math.min(w - 1, Math.ceil(Math.max(p00.x, p10.x, p11.x, p01.x)))
  const minY = Math.max(0, Math.floor(Math.min(p00.y, p10.y, p11.y, p01.y)))
  const maxY = Math.min(h - 1, Math.ceil(Math.max(p00.y, p10.y, p11.y, p01.y)))
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const uv = invertBilinear(p00, p10, p11, p01, { x: x + 0.5, y: y + 0.5 })
      if (!uv || uv.u < 0 || uv.v < 0 || uv.u > 1 || uv.v > 1) continue
      if (plateMask && plateMask(x, y)) continue
      gray[y * w + x] = shade
    }
  }
}

/** 牛顿迭代求双线性四边形的逆映射，返回参数 (u,v)。 */
function invertBilinear(p00: Vec2, p10: Vec2, p11: Vec2, p01: Vec2, target: Vec2) {
  let u = 0.5, v = 0.5
  for (let iter = 0; iter < 12; iter++) {
    const w00 = (1 - u) * (1 - v), w10 = u * (1 - v), w11 = u * v, w01 = (1 - u) * v
    const px = w00 * p00.x + w10 * p10.x + w11 * p11.x + w01 * p01.x
    const py = w00 * p00.y + w10 * p10.y + w11 * p11.y + w01 * p01.y
    const dx = px - target.x, dy = py - target.y
    if (dx * dx + dy * dy < 1e-8) return { u, v }
    // 雅可比
    const dxu = -(1 - v) * p00.x + (1 - v) * p10.x + v * p11.x - v * p01.x
    const dxv = -(1 - u) * p00.x - u * p10.x + u * p11.x + (1 - u) * p01.x
    const dyu = -(1 - v) * p00.y + (1 - v) * p10.y + v * p11.y - v * p01.y
    const dyv = -(1 - u) * p00.y - u * p10.y + u * p11.y + (1 - u) * p01.y
    const det = dxu * dyv - dxv * dyu
    if (Math.abs(det) < 1e-9) return null
    u -= (dyv * dx - dxv * dy) / det
    v -= (-dyu * dx + dxu * dy) / det
  }
  return null
}

export type Corner = Readonly<{ pos: Vec2; strength: number }>

/**
 * 网格锚定检测（边缘零交叉法，适配近乎硬边的棋盘）。
 * 棋盘交点是一条水平边缘与一条垂直边缘的交汇：在先验的搜索窗内，
 * 分别用横向/纵向梯度极值定位垂直边缘的亚像素 x、水平边缘的亚像素 y，
 * 二者组合即交点。窗内找不到足够强的两条正交边缘则判为缺失（出框/遮挡）。
 */
export function detectAnchored(
  gray: Uint8ClampedArray,
  w: number,
  h: number,
  priors: readonly Vec2[],
  searchRadius: number,
  _strengthFloor = 8,
  radius?: number,
): Corner[] {
  const out: Corner[] = []
  const band = 2
  // 边缘搜索限制在半格内：窗内至多含一条对应边缘，避免大间距位移时抓到相邻平行边。
  const edgeRadius = radius ?? Math.max(6, Math.round(searchRadius * 0.45))
  // 画面安全余量：真实交点需两侧都有完整边缘；离边过近的响应多为出框伪影，判缺失。
  const margin = edgeRadius
  for (const prior of priors) {
    const px = Math.round(prior.x), py = Math.round(prior.y)
    if (px < margin || py < margin || px >= w - margin || py >= h - margin) continue
    const ex = verticalEdgeX(gray, w, h, px, py, edgeRadius, band)
    const ey = horizontalEdgeY(gray, w, h, px, py, edgeRadius, band)
    if (ex === null || ey === null) continue
    const pos = Object.freeze({ x: ex.value, y: ey.value })
    // 定位结果也必须落在安全区内，排除画面边缘的假角点。
    if (pos.x < margin || pos.y < margin || pos.x >= w - margin || pos.y >= h - margin) continue
    if (Math.hypot(pos.x - prior.x, pos.y - prior.y) > searchRadius) continue
    out.push({ pos, strength: ex.strength + ey.strength })
  }
  return out
}

type EdgeHit = Readonly<{ value: number; strength: number }>

/** 在 (px,py) 附近搜索垂直边缘，返回亚像素 x 位置与梯度强度。 */
function verticalEdgeX(gray: Uint8ClampedArray, w: number, h: number, px: number, py: number, R: number, band: number): EdgeHit | null {
  const gx = (x: number) => {
    let s = 0
    for (let dy = -band; dy <= band; dy++) { const y = py + dy; if (y >= 0 && y < h && x >= 1 && x < w - 1) s += Math.abs(gray[y * w + (x + 1)] - gray[y * w + (x - 1)]) }
    return s
  }
  // 在合格强边缘中取距先验最近者，避免大位移时跳到更强的邻近平行边。
  let bestX: number | null = null, bestG = 0, bestDist = Number.POSITIVE_INFINITY
  for (let x = px - R; x <= px + R; x++) {
    if (x < 1 || x >= w - 1) continue
    const g = gx(x)
    if (g < EDGE_FLOOR) continue
    const d = Math.abs(x - px)
    if (d < bestDist || (d === bestDist && g > bestG)) { bestDist = d; bestG = g; bestX = x }
  }
  if (bestX === null) return null
  // 中心差分 |I(x+1)-I(x-1)| 的峰名义位于像素 x，真实边缘在 x 与 x+1 之间，补半像素原点偏移。
  return { value: clusterCentroid(gx, bestX, bestG, px, R) + 0.5, strength: bestG }
}

/** 在 (px,py) 附近搜索水平边缘，返回亚像素 y 位置与梯度强度。 */
function horizontalEdgeY(gray: Uint8ClampedArray, w: number, h: number, px: number, py: number, R: number, band: number): EdgeHit | null {
  const gy = (y: number) => {
    let s = 0
    for (let dx = -band; dx <= band; dx++) { const x = px + dx; if (x >= 0 && x < w && y >= 1 && y < h - 1) s += Math.abs(gray[(y + 1) * w + x] - gray[(y - 1) * w + x]) }
    return s
  }
  let bestY: number | null = null, bestG = 0, bestDist = Number.POSITIVE_INFINITY
  for (let y = py - R; y <= py + R; y++) {
    if (y < 1 || y >= h - 1) continue
    const g = gy(y)
    if (g < EDGE_FLOOR) continue
    const d = Math.abs(y - py)
    if (d < bestDist || (d === bestDist && g > bestG)) { bestDist = d; bestG = g; bestY = y }
  }
  if (bestY === null) return null
  // 同垂直边缘：中心差分的半像素原点偏移校正。
  return { value: clusterCentroid(gy, bestY, bestG, py, R) + 0.5, strength: bestG }
}

/**
 * 峰簇梯度矩：从峰值向两侧扩展，收集同一边缘上强度超过峰值 25% 的连续像素，
 * 在该簇上以梯度为权重求重心。硬边的梯度分布在 1–2 个像素，重心即真实边缘，
 * 不受单峰取整与抛物插值的半像素偏差影响；柔边则自然退化为多像素加权中心。
 */
function clusterCentroid(response: (i: number) => number, peak: number, peakValue: number, center: number, R: number): number {
  const floor = peakValue * 0.25
  let lo = peak, hi = peak
  while (lo - 1 >= center - R && response(lo - 1) >= floor) lo--
  while (hi + 1 <= center + R && response(hi + 1) >= floor) hi++
  let sw = 0, si = 0
  for (let i = lo; i <= hi; i++) { const g = response(i); sw += g; si += i * g }
  return sw > 0 ? si / sw : peak
}

const EDGE_FLOOR = 200

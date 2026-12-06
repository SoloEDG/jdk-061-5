// 几何与线性模型。
//
// 测量模型（每个轴独立、单位均为像素，间距记为 g）：
//   设 R_c(u) 为机位 c 的参考照（无透明片）中网格点 u 的位置。
//   放上透明片、间距 g 后，同一点出现在
//     d(c, g, u) = R_c(u) + g · (P(c, u) + β(u))
//   其中
//     P(c, u) = -k ∘ c   是视差项（k 为全局视差系数，∘ 表示逐轴相乘），
//     β(u)    是透明片在该点的局部偏折方向（待测量，与机位、间距无关）。
//   于是残差
//     r = d - R_c(u)，满足  r/g = β(u) - k ∘ c 。
//
// 两块板面可在正视（c≈0）时位移相同：此时 -k∘c≈0，r/g≈β，无法区分；
// 一旦离轴 c≠0 或增大 g，视差项与偏折项分离，符号相反的两块板即可被分辨。

import type { Camera, Vec2 } from './types.ts'

export const v = (x: number, y: number): Vec2 => Object.freeze({ x, y })
export const add = (a: Vec2, b: Vec2): Vec2 => v(a.x + b.x, a.y + b.y)
export const sub = (a: Vec2, b: Vec2): Vec2 => v(a.x - b.x, a.y - b.y)
export const scale = (a: Vec2, s: number): Vec2 => v(a.x * s, a.y * s)
export const mul = (a: Vec2, b: Vec2): Vec2 => v(a.x * b.x, a.y * b.y)
export const len = (a: Vec2): number => Math.hypot(a.x, a.y)
export const rmse = (vals: readonly number[]): number =>
  vals.length ? Math.sqrt(vals.reduce((s, x) => s + x * x, 0) / vals.length) : Number.NaN

/** 稠密线性方程组 Ax=b 的高斯-若尔当求解（带部分主元），返回 x。 */
export function solveLinear(A: Float64Array, b: Float64Array, n: number): Float64Array {
  const m = Float64Array.from(A)
  const x = Float64Array.from(b)
  for (let col = 0; col < n; col++) {
    let pivot = col
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r * n + col]) > Math.abs(m[pivot * n + col])) pivot = r
    if (Math.abs(m[pivot * n + col]) < 1e-12) throw new Error('线性方程组奇异，无法标定视差系数。')
    if (pivot !== col) {
      for (let k = 0; k < n; k++) {
        const t = m[col * n + k]; m[col * n + k] = m[pivot * n + k]; m[pivot * n + k] = t
      }
      const t = x[col]; x[col] = x[pivot]; x[pivot] = t
    }
    const piv = m[col * n + col]
    for (let k = 0; k < n; k++) m[col * n + k] /= piv
    x[col] /= piv
    for (let r = 0; r < n; r++) {
      if (r === col) continue
      const f = m[r * n + col]
      if (f === 0) continue
      for (let k = 0; k < n; k++) m[r * n + k] -= f * m[col * n + k]
      x[r] -= f * x[col]
    }
  }
  return x
}

export type Residual = Readonly<{
  camera: Camera
  gap: number
  nodeIndex: number
  /** y = (d - R) / g，逐轴。 */
  y: Vec2
}>

/**
 * 单轴加性模型  y = β[node] - k · coord(camera) 的联合最小二乘。
 * coord 取机位的 x 或 y 分量。返回 { beta, k }。
 * 规范条件：sum(beta)=0，以消除整体平移自由度。
 */
function fitAxis(residuals: readonly Residual[], nodeCount: number, axis: 'x' | 'y') {
  const unknowns = nodeCount + 1
  const betaIdx = (u: number) => u
  const kIdx = nodeCount
  const A = new Float64Array(unknowns * unknowns)
  const b = new Float64Array(unknowns)
  for (const r of residuals) {
    const coord = axis === 'x' ? r.camera.x : r.camera.y
    const u = betaIdx(r.nodeIndex)
    // 未知量系数：β_u 为 +1，k 为 -coord。
    A[u * unknowns + u] += 1
    A[u * unknowns + kIdx] += -coord
    A[kIdx * unknowns + u] += -coord
    A[kIdx * unknowns + kIdx] += coord * coord
    const y = r.y[axis]
    b[u] += y
    b[kIdx] += -coord * y
  }
  // 检查该轴是否有足够的机位坐标变化来识别 k；否则秩亏，退化为 k=0、仅估计 β。
  const coordVariance = (() => {
    const coords = residuals.map(r => axis === 'x' ? r.camera.x : r.camera.y)
    const m = coords.reduce((a, b) => a + b, 0) / (coords.length || 1)
    return coords.reduce((a, c) => a + (c - m) ** 2, 0)
  })()
  if (coordVariance < 1e-9) {
    const sums = new Float64Array(nodeCount)
    const counts = new Float64Array(nodeCount)
    for (const r of residuals) {
      sums[r.nodeIndex] += r.y[axis]
      counts[r.nodeIndex] += 1
    }
    const beta = Float64Array.from({ length: nodeCount }, (_, u) => counts[u] ? sums[u] / counts[u] : 0)
    const mean = beta.reduce((a, b) => a + b, 0) / nodeCount
    for (let u = 0; u < nodeCount; u++) beta[u] -= mean
    return { beta, k: 0 }
  }
  // 规范：sum β = 0。对全部 β 对角项加弱岭正则，避免无观测节点造成奇异行；
  // 再以大权重锚定 β_0 求解，最后整体平移使 β 均值为 0。
  const ridge = 1e-6
  for (let u = 0; u < nodeCount; u++) A[u * unknowns + u] += ridge
  const anchor = 1e6
  A[0] += anchor
  const sol = solveLinear(A, b, unknowns)
  let mean = 0
  for (let u = 0; u < nodeCount; u++) mean += sol[betaIdx(u)]
  mean /= nodeCount
  const beta = Float64Array.from({ length: nodeCount }, (_, u) => sol[betaIdx(u)] - mean)
  return { beta, k: sol[kIdx] }
}

export type GlobalFit = Readonly<{
  k: Vec2
  betas: readonly Vec2[]
  rmse: Vec2
}>

/** 用全部有效观测联合标定全局视差系数 k 与每个网格点的偏折 β。 */
export function fitGlobal(residuals: readonly Residual[], nodeCount: number): GlobalFit {
  const fx = fitAxis(residuals, nodeCount, 'x')
  const fy = fitAxis(residuals, nodeCount, 'y')
  const betas: Vec2[] = Array.from({ length: nodeCount }, (_, u) => v(fx.beta[u], fy.beta[u]))
  const ex: number[] = []
  const ey: number[] = []
  for (const r of residuals) {
    ex.push(r.y.x - (fx.beta[r.nodeIndex] - fx.k * r.camera.x))
    ey.push(r.y.y - (fy.beta[r.nodeIndex] - fy.k * r.camera.y))
  }
  return { k: v(fx.k, fy.k), betas, rmse: v(rmse(ex), rmse(ey)) }
}

/**
 * 鲁棒全局拟合：迭代剔除模型残差超过物理阈值的粗差（来自跨节点误匹配/出框点）。
 * 阈值取「检测噪声地板与相对离散度」的较大者，避免把真实的极端偏折节点误判为粗差。
 * 返回内点残差索引与最终拟合。
 */
export function fitGlobalRobust(
  residuals: readonly Residual[],
  nodeCount: number,
  physicalFloor = 2.2,
  protectedNodes: ReadonlySet<number> = new Set(),
): GlobalFit & { inlierIndex: Int32Array } {
  let active = Int32Array.from(residuals, (_, i) => i)
  for (let iter = 0; iter < 8; iter++) {
    const subset = Array.from(active, i => residuals[i])
    const fit = fitGlobal(subset, nodeCount)
    const errs = subset.map((r, local) => {
      // 受保护节点（已识别的多光路）的偏离是物理信号，不参与粗差判定。
      if (protectedNodes.has(r.nodeIndex)) return 0
      return Math.hypot(
        r.y.x - (fit.betas[r.nodeIndex].x - fit.k.x * r.camera.x),
        r.y.y - (fit.betas[r.nodeIndex].y - fit.k.y * r.camera.y))
    })
    const med = median(errs.filter(e => e > 0))
    const mad = median(errs.filter(e => e > 0).map(e => Math.abs(e - (med ?? 0)))) || 1e-6
    const cutoff = Math.max(physicalFloor, (med ?? 0) + 3.5 * 1.4826 * mad)
    const next: number[] = []
    subset.forEach((r, local) => {
      if (protectedNodes.has(r.nodeIndex) || errs[local] <= cutoff) next.push(active[local])
    })
    if (next.length === active.length || next.length < nodeCount) {
      return { ...fit, inlierIndex: Int32Array.from(active) }
    }
    active = Int32Array.from(next)
  }
  const subset = Array.from(active, i => residuals[i])
  return { ...fitGlobal(subset, nodeCount), inlierIndex: active }
}

const median = (xs: readonly number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  return s[s.length >> 1]
}

/**
 * 仅用「两间距内部一致」的节点估计视差系数 k。
 * 对每个节点分别求其在 gap1、gap2 下的等效 β，差异过大者（双稳态/异常光路）
 * 不参与全局 k 标定，从而把物理多光路与全局视差解耦。
 */
export function estimateKFromConsistentNodes(
  residuals: readonly Residual[],
  nodeCount: number,
  consistencyThreshold: number,
): Vec2 {
  const usable = new Set<number>()
  for (let u = 0; u < nodeCount; u++) {
    const nodeRes = residuals.filter(r => r.nodeIndex === u)
    const byGap = new Map<number, Residual[]>()
    nodeRes.forEach(r => {
      const list = byGap.get(r.gap) ?? []
      list.push(r)
      byGap.set(r.gap, list)
    })
    const gaps = [...byGap.values()]
    if (gaps.length !== 2) continue
    const centroid = (list: Residual[]): Vec2 => {
      let sx = 0, sy = 0
      list.forEach(r => { sx += r.y.x; sy += r.y.y })
      return v(sx / list.length, sy / list.length)
    }
    // 用零阶 k 先看两间距原始 y 质心差，剔除明显分歧节点（视差项在相减时抵消）。
    if (len(sub(centroid(gaps[0]), centroid(gaps[1]))) <= consistencyThreshold) usable.add(u)
  }
  if (usable.size < Math.max(4, nodeCount / 4)) return v(0, 0)
  const clean = residuals.filter(r => usable.has(r.nodeIndex))
  return fitGlobal(clean, nodeCount).k
}

/** 固定全局 k 后，单节点 β 的加权最小二乘与逐观测残差。 */
export function fitNode(
  nodeResiduals: readonly Residual[],
  k: Vec2,
): { beta: Vec2; residual: number; cameras: ReadonlySet<string> } {
  let sx = 0, sy = 0, n = 0
  const cameras = new Set<string>()
  const errs: number[] = []
  for (const r of nodeResiduals) {
    // y = β - k∘c  =>  β = y + k∘c
    sx += r.y.x + k.x * r.camera.x
    sy += r.y.y + k.y * r.camera.y
    n += 1
    cameras.add(`${r.camera.x},${r.camera.y}`)
  }
  if (!n) return { beta: v(0, 0), residual: Number.NaN, cameras }
  const beta = v(sx / n, sy / n)
  for (const r of nodeResiduals) {
    const px = beta.x - k.x * r.camera.x
    const py = beta.y - k.y * r.camera.y
    errs.push(r.y.x - px, r.y.y - py)
  }
  return { beta, residual: rmse(errs) / Math.SQRT2, cameras }
}

/** 给定 k、β，预测某机位/间距下网格点的成像位置。 */
export function projectPoint(ref: Vec2, camera: Camera, gap: number, k: Vec2, beta: Vec2): Vec2 {
  const shift = v(gap * (beta.x - k.x * camera.x), gap * (beta.y - k.y * camera.y))
  return add(ref, shift)
}

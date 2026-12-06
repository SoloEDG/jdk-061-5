// 重建管线：把 27 张原照变成可被多机位、多间距独立观测共同证实的
// 局部偏折方向，并对每个失败位置给出分类与原照回溯。

import { add, estimateKFromConsistentNodes, fitGlobalRobust, fitNode, len, projectPoint, scale, sub, v, type Residual } from './geometry.ts'
import { detectAnchored } from './grid.ts'
import { matchFrame, toObservations } from './matching.ts'
import type {
  Camera, CornerObservation, DeflectionResult, DeflectionStatus, FailureClass, FailureReport,
  Frame, GridNode, IncidentTrace, StudyReport, Vec2,
} from './types.ts'

export type PipelineOptions = Readonly<{
  square: number
  radiusFraction: number
  strengthFloor: number
  /** 判定为多光路解释时，候选方向差异阈值（像素/间距单位）。 */
  ambiguityThreshold: number
}>

export const DEFAULT_OPTIONS: PipelineOptions = {
  square: 32,
  radiusFraction: 0.9,
  strengthFloor: 8,
  ambiguityThreshold: 6,
}

type Indexed = { nodeIndex: number; obs: CornerObservation }

const camKey = (c: Camera) => `${c.x},${c.y}`

export function runPipeline(
  frames: readonly Frame[],
  nodes: readonly GridNode[],
  occluder: ((x: number, y: number) => boolean) | null,
  options: PipelineOptions = DEFAULT_OPTIONS,
): StudyReport {
  const nodeIndexById = new Map(nodes.map((n, u) => [n.id, u]))
  const referenceFrames = frames.filter(f => f.role === 'reference')
  const sampleFrames = frames.filter(f => f.role === 'sample')

  // 1) 参考照：以规则网格世界坐标为先验做锚定检测，建立每机位参考位置。
  const referenceByCamera = new Map<string, Frame>()
  const refPosByCamera = new Map<string, Map<string, Vec2>>()
  const search = Math.round(options.square * options.radiusFraction)
  const fitRadius = Math.max(3, Math.round(options.square / 3))
  const worldPriors = nodes.map(n => n.world)
  const zeroCamera = { x: 0, y: 0 }

  // 1a) 正视机位（视差为零）以世界坐标先验检测，得到最可靠的基准网格。
  const frontal = referenceFrames.find(f => f.camera.x === 0 && f.camera.y === 0) ?? referenceFrames[0]
  const frontalDetected = detectAnchored(frontal.gray, frontal.width, frontal.height, worldPriors,
    search, options.strengthFloor, fitRadius)
  const frontalPrior = new Map(nodes.map(n => [n.id, n.world]))
  const frontalAssignment = matchFrame(frontal, nodes, frontalPrior, frontalDetected, options)
  const frontalPos = new Map<string, Vec2>()
  frontalAssignment.forEach(a => { if (a.pos) frontalPos.set(a.nodeId, a.pos) })

  // 1b) 其余机位：以正视网格为基准，按「目标机位坐标 × 视差步长」构造先验。
  // 视差步长未知，先用世界坐标的小步长迭代（首遍），检测后用实测整体位移回填，
  // 再迭代两轮使先验收敛到真实位置（边缘检测在贴近真值的先验下亚像素精度）。
  const refPosByCameraInit = new Map<string, Map<string, Vec2>>()
  refPosByCameraInit.set(camKey(frontal.camera), new Map(frontalPos))
  referenceByCamera.set(camKey(frontal.camera), frontal)
  const otherRefs = referenceFrames.filter(f => f !== frontal)

  // 首遍：用世界先验 + 大搜索窗获得初始检测，估计各机位相对正视的整体视差。
  for (const frame of otherRefs) {
    const detected = detectAnchored(frame.gray, frame.width, frame.height, worldPriors,
      search, options.strengthFloor, fitRadius)
    const assignment = matchFrame(frame, nodes, frontalPrior, detected, options)
    const map = new Map<string, Vec2>()
    assignment.forEach(a => { if (a.pos) map.set(a.nodeId, a.pos) })
    referenceByCamera.set(camKey(frame.camera), frame)
    refPosByCameraInit.set(camKey(frame.camera), map)
  }

  // 估计每机位相对正视的整体视差（共有命中点的位移中位数）。
  const parallaxByCamera = new Map<string, Vec2>()
  for (const frame of otherRefs) {
    const map = refPosByCameraInit.get(camKey(frame.camera))!
    parallaxByCamera.set(camKey(frame.camera), estimateShift(map, frontalPos))
  }

  // 次遍：用「正视位置 + 该机位视差」作为贴近真值的先验，小窗精确重检。
  for (const frame of otherRefs) {
    const shift = parallaxByCamera.get(camKey(frame.camera))!
    const priors = nodes.map(n => add(frontalPos.get(n.id) ?? n.world, shift))
    const detected = detectAnchored(frame.gray, frame.width, frame.height, priors,
      Math.round(search * 0.55), options.strengthFloor, fitRadius)
    const priorMap = new Map(nodes.map((n, u) => [n.id, priors[u]]))
    const assignment = matchFrame(frame, nodes, priorMap, detected, options)
    const map = new Map<string, Vec2>()
    assignment.forEach(a => { if (a.pos) map.set(a.nodeId, a.pos) })
    refPosByCamera.set(camKey(frame.camera), map)
  }
  refPosByCamera.set(camKey(frontal.camera), new Map(frontalPos))

  // 2) 间距照片：两遍检测。第一遍宽窗粗检，第二遍用模型预测位置做小窗精检，
  // 既容忍强偏折的大位移，又避免在等间距平行边缘间抓错。
  const allObs: CornerObservation[] = []
  const missing: Indexed[] = []

  // 2a) 宽窗粗检，收集初步残差以估计初始 β。
  const coarseResiduals: Residual[] = []
  for (const frame of sampleFrames) {
    const refMap = refPosByCamera.get(camKey(frame.camera))
    if (!refMap) continue
    const priors = nodes.map(n => refMap.get(n.id) ?? n.world)
    const detected = detectAnchored(frame.gray, frame.width, frame.height, priors,
      search, options.strengthFloor, Math.round(options.square * 0.45))
    const assignment = matchFrame(frame, nodes, refMap, detected, options)
    const obs = toObservations(frame, nodes, refMap, assignment)
    for (const o of obs) {
      if (o.pos !== null) {
        coarseResiduals.push({
          camera: o.camera, gap: o.gap,
          nodeIndex: nodeIndexById.get(o.nodeId)!,
          y: scale(sub(o.pos, o.ref), 1 / o.gap),
        })
      }
    }
  }
  // 初始视差 k 与各节点 β，用于预测真实交点。
  const seedK = estimateKFromConsistentNodes(coarseResiduals, nodes.length, options.ambiguityThreshold)
  const seedFit = fitGlobalRobust(coarseResiduals, nodes.length)
  const seedBeta = seedK.x !== 0 || seedK.y !== 0 ? seedFit.betas : seedFit.betas

  // 2b) 小窗精检：先验 = 参考位置 + g·(β − k∘c)，窗内至多一条对应边缘。
  const fineRadius = Math.max(6, Math.round(options.square * 0.32))
  for (const frame of sampleFrames) {
    const refMap = refPosByCamera.get(camKey(frame.camera))
    if (!refMap) continue
    const priors = nodes.map((n, u) => {
      const ref = refMap.get(n.id) ?? n.world
      return projectPoint(ref, frame.camera, frame.gap, seedK, seedBeta[u])
    })
    const detected = detectAnchored(frame.gray, frame.width, frame.height, priors,
      Math.round(search * 0.7), options.strengthFloor, fineRadius)
    // 匹配以预测先验为基准：预测落在画面外的出框节点窗内无角点，正确判缺失。
    const priorMap = new Map(nodes.map((n, u) => [n.id, priors[u]]))
    const rawAssignment = matchFrame(frame, nodes, priorMap, detected, options)
    // 边界强约束：模型预测已越出画面安全区时，即便画面内检出邻近角点也判缺失，
    // 因为该节点真实交点已被折射出视野，画面内的角点属于相邻节点。
    const safe = fineRadius + 1
    const assignment = rawAssignment.map((a, u) => {
      const p = priors[u]
      const outside = p.x < safe || p.y < safe || p.x >= frame.width - safe || p.y >= frame.height - safe
      return outside ? { nodeId: a.nodeId, pos: null } : a
    })
    const obs = toObservations(frame, nodes, refMap, assignment)
    for (let u = 0; u < obs.length; u++) {
      allObs.push(obs[u])
      if (obs[u].pos === null) {
        missing.push({ nodeIndex: nodeIndexById.get(obs[u].nodeId)!, obs: obs[u] })
      }
    }
  }

  // 3) 残差 y = (d - R)/g。
  const residuals: Residual[] = []
  for (const obs of allObs) {
    if (obs.pos === null) continue
    const u = nodeIndexById.get(obs.nodeId)!
    const y = scale(sub(obs.pos, obs.ref), 1 / obs.gap)
    residuals.push({ camera: obs.camera, gap: obs.gap, nodeIndex: u, y })
  }

  // 3.1) 先用两间距内部一致的节点估出可靠 k（双稳态/异常光路不参与全局视差）。
  const reliableK = estimateKFromConsistentNodes(residuals, nodes.length, options.ambiguityThreshold)
  // 3.2) 用可靠 k 在全部原始残差上检测多光路（视差校正准确，可识别真双稳态）。
  const ambiguity = detectAmbiguity(residuals, reliableK, options.ambiguityThreshold)
  const ambiguousNodes = new Set(ambiguity.keys())
  // 3.3) 鲁棒拟合剔除误匹配粗差；多光路节点豁免、保留其两间距观测作为证据。
  const robust = fitGlobalRobust(residuals, nodes.length, 2.2, ambiguousNodes)
  const global = { k: robust.k, betas: robust.betas, rmse: robust.rmse }
  const inlierSet = new Set<number>(Array.from(robust.inlierIndex))
  const inlierResiduals = residuals.filter((_, i) => inlierSet.has(i))

  // 4) 逐节点复核：固定 k 求 β、残差、平均视差项，并统计独立证据数。
  // 多光路节点保留两间距的全部原始观测作为证据。
  const results: MutableResult[] = nodes.map((node, u) => {
    const isAmb = ambiguousNodes.has(u)
    const nodeRes = isAmb ? residuals.filter(r => r.nodeIndex === u) : inlierResiduals.filter(r => r.nodeIndex === u)
    const { beta, residual } = fitNode(nodeRes, global.k)
    const px = nodeRes.length ? -global.k.x * mean(nodeRes.map(r => r.camera.x)) : 0
    const py = nodeRes.length ? -global.k.y * mean(nodeRes.map(r => r.camera.y)) : 0
    const evidence = Array.from(new Set(nodeRes.map(r => `${camKey(r.camera)}@g${r.gap}`)))
    const amb = ambiguity.get(u)
    const status: DeflectionResult['status'] = amb
      ? 'ambiguous'
      : nodeRes.length === 0 ? 'unexplained' : 'confirmed'
    return {
      nodeId: node.id,
      beta,
      parallax: v(px, py),
      rmse: Number.isNaN(residual) ? Number.POSITIVE_INFINITY : residual,
      status,
      candidates: amb ? amb.candidates : [beta],
      evidence,
    }
  })

  // 5) 失败分类与原照回溯。
  const failures = classifyFailures(missing, allObs, frames, nodes, global.k, global.betas,
    referenceByCamera, occluder, options)

  const referencePositions: Record<string, Record<string, Vec2>> = {}
  for (const [cam, map] of refPosByCamera) {
    referencePositions[cam] = Object.fromEntries(map)
  }

  return {
    parallaxScale: global.k,
    results,
    failures,
    frames,
    nodes,
    referencePositions,
  }
}

const mean = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / xs.length

/** 用两机位共有的命中点估计整体位移（中位数，抗个别误匹配）。 */
function estimateShift(source: Map<string, Vec2>, frontal: Map<string, Vec2>): Vec2 {
  const dx: number[] = []
  const dy: number[] = []
  for (const [id, p] of source) {
    const base = frontal.get(id)
    if (base) { dx.push(p.x - base.x); dy.push(p.y - base.y) }
  }
  if (!dx.length) return v(0, 0)
  return v(median(dx), median(dy))
}

const median = (xs: readonly number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  return s[s.length >> 1]
}

/** 用同机位另一间距的照片反推缺失交点的位置。 */
function backProject(
  missingObs: CornerObservation,
  allObs: readonly CornerObservation[],
  k: Vec2,
  betas: readonly Vec2[],
  nodeIndex: number,
): { pos: Vec2 | null; partnerFrameId: string | null } {
  const beta = betas[nodeIndex]
  // 首选同机位、另一间距的有效观测，按间距比例直接外推（不依赖全局 β，对强偏折更稳）。
  const partner = allObs.find(o =>
    o.nodeId === missingObs.nodeId && o.pos !== null &&
    camKey(o.camera) === camKey(missingObs.camera) && o.gap !== missingObs.gap)
  if (partner && partner.pos) {
    // 同机位视差项相同，d(g) = R + (g/g_partner)·(d_partner − R)。
    const ratio = missingObs.gap / partner.gap
    const pos = v(
      missingObs.ref.x + ratio * (partner.pos.x - partner.ref.x),
      missingObs.ref.y + ratio * (partner.pos.y - partner.ref.y),
    )
    return { pos, partnerFrameId: partner.frameId }
  }
  // 退路：任意机位的有效观测，借全局模型预测缺失机位。
  const anyHit = allObs.find(o => o.nodeId === missingObs.nodeId && o.pos !== null)
  if (anyHit) {
    const pos = projectPoint(missingObs.ref, missingObs.camera, missingObs.gap, k, beta)
    return { pos, partnerFrameId: anyHit.frameId }
  }
  return { pos: null, partnerFrameId: null }
}

function classifyFailures(
  missing: readonly Indexed[],
  allObs: readonly CornerObservation[],
  frames: readonly Frame[],
  _nodes: readonly GridNode[],
  k: Vec2,
  betas: readonly Vec2[],
  referenceByCamera: Map<string, Frame>,
  occluder: ((x: number, y: number) => boolean) | null,
  options: PipelineOptions,
): FailureReport[] {
  const frameById = new Map(frames.map(f => [f.id, f]))
  return missing.map(({ nodeIndex, obs }) => {
    const { pos, partnerFrameId } = backProject(obs, allObs, k, betas, nodeIndex)
    const frame = frameById.get(obs.frameId)!
    let classification: FailureClass
    if (!pos) {
      classification = 'ambiguous'
    } else {
      const outOfFrame = pos.x < 0 || pos.y < 0 || pos.x >= frame.width || pos.y >= frame.height
      const blocked = occluder ? occluder(Math.round(pos.x), Math.round(pos.y)) : false
      if (outOfFrame) classification = 'refracted-out'
      else if (blocked) classification = 'occluded'
      else classification = checkAmbiguous(obs, allObs, k, options.ambiguityThreshold)
    }
    const traces = buildTraces(nodeIndex, obs, allObs, referenceByCamera, k)
    return {
      frameId: obs.frameId,
      camera: obs.camera,
      gap: obs.gap,
      nodeId: obs.nodeId,
      classification,
      backProjected: pos,
      partnerFrameId,
      traces,
      explanation: explain(classification, pos, frame),
    }
  })
}

/**
 * 多光路判定：只在与缺失帧同机位、两个间距都有有效观测时比较。
 * 同机位下视差项相同，两间距反推的 β 若显著冲突才是真正的多光路；
 * 跨机位平均会被离轴缺失系统性拉偏，制造假歧义。
 */
function checkAmbiguous(
  missing: CornerObservation,
  allObs: readonly CornerObservation[],
  k: Vec2,
  threshold: number,
): FailureClass {
  const sameCamera = allObs.filter(o =>
    o.nodeId === missing.nodeId && o.pos !== null &&
    o.camera.x === missing.camera.x && o.camera.y === missing.camera.y)
  const byGap = new Map<number, Vec2>()
  for (const gap of [missing.gap === 1 ? 2 : 1, missing.gap]) {
    const hits = sameCamera.filter(o => o.gap === gap)
    if (!hits.length) continue
    let sx = 0, sy = 0
    hits.forEach(o => {
      const y = scale(sub(o.pos!, o.ref), 1 / gap)
      sx += y.x + k.x * o.camera.x
      sy += y.y + k.y * o.camera.y
    })
    byGap.set(gap, v(sx / hits.length, sy / hits.length))
  }
  if (byGap.size === 2) {
    const [a, b] = [...byGap.values()]
    if (len(sub(a, b)) > threshold) return 'ambiguous'
  }
  return 'unexplained'
}

/** 收集回到各入射方向（各机位参考原照）的回溯记录。 */
function buildTraces(
  nodeIndex: number,
  missing: CornerObservation,
  allObs: readonly CornerObservation[],
  referenceByCamera: Map<string, Frame>,
  k: Vec2,
): IncidentTrace[] {
  const cameras = new Map<string, Camera>()
  allObs.filter(o => o.nodeId === missing.nodeId).forEach(o => cameras.set(camKey(o.camera), o.camera))
  cameras.set(camKey(missing.camera), missing.camera)
  const traces: IncidentTrace[] = []
  for (const camera of cameras.values()) {
    const refFrame = referenceByCamera.get(camKey(camera))
    if (!refFrame) continue
    const hit = allObs.find(o =>
      o.nodeId === missing.nodeId && camKey(o.camera) === camKey(camera) && o.gap === missing.gap && o.pos)
    traces.push({
      frameId: refFrame.id,
      camera,
      gap: 0,
      direction: v(k.x * camera.x, k.y * camera.y),
      observedAt: hit ? hit.pos : null,
    })
  }
  return traces
}

type MutableResult = {
  nodeId: string
  beta: Vec2
  parallax: Vec2
  rmse: number
  status: DeflectionStatus
  candidates: Vec2[]
  evidence: string[]
}

/**
 * 基于原始残差按间距分组求各自的等效 β，识别系统性多光路。
 * 要求两间距各有多机位支撑，整体方向差超过阈值，且主导冲突轴上
 * 各机位偏差同号（系统性跳变）而非随机抖动。
 * 返回节点索引 → 两个候选方向。
 */
function detectAmbiguity(
  residuals: readonly Residual[],
  k: Vec2,
  threshold: number,
): Map<number, { candidates: Vec2[] }> {
  const byNode = new Map<number, Residual[]>()
  for (const r of residuals) {
    const list = byNode.get(r.nodeIndex) ?? []
    list.push(r)
    byNode.set(r.nodeIndex, list)
  }
  const out = new Map<number, { candidates: Vec2[] }>()
  for (const [u, nodeRes] of byNode) {
    const byGap = new Map<number, Residual[]>()
    nodeRes.forEach(x => {
      const list = byGap.get(x.gap) ?? []
      list.push(x)
      byGap.set(x.gap, list)
    })
    const gaps = [...byGap.entries()]
    if (gaps.length !== 2) continue
    const [, listA] = gaps[0]
    const [, listB] = gaps[1]
    if (new Set(listA.map(x => camKey(x.camera))).size < 2 ||
        new Set(listB.map(x => camKey(x.camera))).size < 2) continue
    const betaOf = (list: Residual[]) => {
      let sx = 0, sy = 0
      list.forEach(x => { sx += x.y.x + k.x * x.camera.x; sy += x.y.y + k.y * x.camera.y })
      return v(sx / list.length, sy / list.length)
    }
    const betaA = betaOf(listA), betaB = betaOf(listB)
    const meanDelta = sub(betaB, betaA)
    if (len(meanDelta) <= threshold) continue
    // 逐机位计算两间距的等效 β 之差；真实双稳态在每个机位都同向跳变。
    const perCamera = new Map<string, { ax: number; ay: number; bx: number; by: number }>()
    for (const ra of listA) {
      const prev = perCamera.get(camKey(ra.camera)) ?? { ax: 0, ay: 0, bx: 0, by: 0 }
      prev.ax = ra.y.x + k.x * ra.camera.x
      prev.ay = ra.y.y + k.y * ra.camera.y
      perCamera.set(camKey(ra.camera), prev)
    }
    for (const rb of listB) {
      const prev = perCamera.get(camKey(rb.camera)) ?? { ax: 0, ay: 0, bx: 0, by: 0 }
      prev.bx = rb.y.x + k.x * rb.camera.x
      prev.by = rb.y.y + k.y * rb.camera.y
      perCamera.set(camKey(rb.camera), prev)
    }
    const deltas = [...perCamera.values()].map(p => ({ x: p.bx - p.ax, y: p.by - p.ay }))
    if (deltas.length < 3) continue
    const agreeX = deltas.filter(d => Math.sign(d.x) === Math.sign(meanDelta.x) && Math.abs(d.x) > 0.5).length
    const agreeY = deltas.filter(d => Math.sign(d.y) === Math.sign(meanDelta.y) && Math.abs(d.y) > 0.5).length
    const dominantAgree = Math.max(agreeX, agreeY) / deltas.length
    if (dominantAgree < 0.85) continue
    out.set(u, { candidates: [betaA, betaB] })
  }
  return out
}

function explain(c: FailureClass, pos: Vec2 | null, frame: Frame): string {
  switch (c) {
    case 'refracted-out':
      return `反推交点 (${fmt(pos)}) 落在 ${frame.width}×${frame.height} 画面之外，该凸纹把光折射出了视野。`
    case 'occluded':
      return `反推交点 (${fmt(pos)}) 在画面内但落在透明片底缘遮挡区，棋盘格被边缘挡住。`
    case 'ambiguous':
      return '两条间距给出的偏折方向互不相容，存在多个光路解释，需增加机位或间距才能定案。'
    default:
      return '反推位置在画面内且无遮挡却未检测到交点，现有证据不足以判定，建议补拍。'
  }
}

const fmt = (p: Vec2 | null) => p ? `${p.x.toFixed(1)}, ${p.y.toFixed(1)}` : '—'

// 端到端量化验证（Node 直跑，不依赖浏览器/DOM）。
// 运行：node --experimental-strip-types scripts/prototype.ts
import { generateStudy, truthPosition } from '../src/core/generator.ts'
import { detectAnchored } from '../src/core/grid.ts'
import { runPipeline } from '../src/core/pipeline.ts'
import { len, sub } from '../src/core/geometry.ts'

const study = generateStudy()
const { frames, nodes, betaTruth, config } = study

console.log(`生成 ${frames.length} 张照片（3×3 机位 × {参考, 间距${config.gap1}, 间距${config.gap2}}），网格 ${nodes.length} 点，画面 ${config.spec.width}×${config.spec.height}`)

// 1) 检测器上界：在真值先验附近的边缘零交叉召回与亚像素精度。
let totalRef = 0, hitRef = 0
const locErr: number[] = []
for (const f of frames.filter(f => f.role === 'reference')) {
  const priors = nodes.map((_, u) => truthPosition(study, u, f.camera, 0))
  const corners = detectAnchored(f.gray, f.width, f.height, priors, 16, 8, 11)
  for (let u = 0; u < nodes.length; u++) {
    totalRef++
    const truth = truthPosition(study, u, f.camera, 0)
    const best = corners.map(c => len(sub(c.pos, truth))).sort((a, b) => a - b)[0]
    if (best !== undefined && best < 3) { hitRef++; locErr.push(best) }
  }
}
locErr.sort((a, b) => a - b)
console.log(`\n[检测] 真值先验下召回 ${hitRef}/${totalRef}=${(100 * hitRef / totalRef).toFixed(1)}%，定位中位误差 ${locErr[locErr.length >> 1].toFixed(2)}px，p90 ${locErr[Math.floor(locErr.length * 0.9)].toFixed(2)}px`)

// 2) 完整管线。
const report = runPipeline(frames, nodes, study.occluder)
console.log(`\n[标定] 视差系数 k=(${report.parallaxScale.x.toFixed(3)},${report.parallaxScale.y.toFixed(3)})，真值 (${config.parallaxScale.x},${config.parallaxScale.y})`)

// 3) β 恢复（confirmed）。
const errs: number[] = []
const signMismatch: string[] = []
for (const [u, r] of report.results.entries()) {
  if (r.status === 'confirmed') {
    errs.push(len(sub(r.beta, betaTruth[u])))
    if (Math.sign(r.beta.x) !== Math.sign(betaTruth[u].x) && Math.abs(betaTruth[u].x) > 5) signMismatch.push(r.nodeId)
  }
}
errs.sort((a, b) => a - b)
console.log(`[偏折] confirmed ${errs.length}/${nodes.length}；β 误差 中位 ${errs[errs.length >> 1].toFixed(2)}px，p90 ${errs[Math.floor(errs.length * 0.9)].toFixed(2)}px，最大 ${errs[errs.length - 1].toFixed(2)}px；强脊符号错误 ${signMismatch.length} 个`)

// 4) 反向凸脊：正视读数接近、离轴符号相反。取同脊上有证据的节点（顶角零证据会正确判 unexplained）。
const nx = config.spec.nodesX
const leftU = nx // u=8 → i=0,j=1（左脊，非顶角）
const rightU = 3 * nx + 7 // u=31 → i=nx-1,j=3（右脊内部节点，非出框区）
const ctr = { x: 0, y: 0 }, off = { x: -1, y: -1 }
for (const [name, u] of [['左脊', leftU], ['右脊', rightU]] as const) {
  const d0 = sub(truthPosition(study, u, ctr, config.gap2), truthPosition(study, u, ctr, 0))
  const dOff = sub(truthPosition(study, u, off, config.gap2), truthPosition(study, u, off, 0))
  console.log(`[反向脊] ${name} 真值β=(${betaTruth[u].x},${betaTruth[u].y}) 正视位移(${d0.x.toFixed(1)},${d0.y.toFixed(1)}) 离轴位移(${dOff.x.toFixed(1)},${dOff.y.toFixed(1)})`)
}
const lb = report.results[leftU].beta, rb = report.results[rightU].beta
console.log(`[反向脊] 拟合 β 左脊(${lb.x.toFixed(1)},${lb.y.toFixed(1)}) 右脊(${rb.x.toFixed(1)},${rb.y.toFixed(1)})，符号相反：${Math.sign(lb.x) === -Math.sign(rb.x) && lb.x !== 0}`)

// 5) 失败分类统计与抽样。
const byClass = new Map<string, number>()
for (const f of report.failures) byClass.set(f.classification, (byClass.get(f.classification) ?? 0) + 1)
console.log(`\n[失败] 共 ${report.failures.length} 条缺失记录：`, [...byClass.entries()].map(([k, n]) => `${k}×${n}`).join('，'))
for (const cls of ['refracted-out', 'occluded', 'ambiguous', 'unexplained'] as const) {
  const s = report.failures.find(f => f.classification === cls)
  if (!s) continue
  console.log(`  · ${cls}: 节点${s.nodeId} 原照${s.frameId} 机位(${s.camera.x},${s.camera.y}) g=${s.gap} → 对照原照 ${s.partnerFrameId ?? '—'}，回溯 ${s.traces.length} 个入射方向`)
}

// 6) 节点状态分布。
const sc = new Map<string, number>()
for (const r of report.results) sc.set(r.status, (sc.get(r.status) ?? 0) + 1)
console.log(`\n[结论] 节点状态：`, [...sc.entries()].map(([k, n]) => `${k}×${n}`).join('，'))

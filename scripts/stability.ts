// 多种子稳定性评估
import { generateStudy, DEFAULT_CONFIG } from '../src/core/generator.ts'
import { runPipeline } from '../src/core/pipeline.ts'
import { len, sub } from '../src/core/geometry.ts'

const runs = 8
const summary: { confirmed: number; kx: number; ky: number; medErr: number; cls: Record<string, number> }[] = []
for (let seed = 0; seed < runs; seed++) {
  const study = generateStudy()
  const report = runPipeline(study.frames, study.nodes, study.occluder)
  const errs: number[] = []
  report.results.forEach((r, u) => { if (r.status === 'confirmed') errs.push(len(sub(r.beta, study.betaTruth[u]))) })
  errs.sort((a, b) => a - b)
  const cls: Record<string, number> = {}
  report.failures.forEach(f => { cls[f.classification] = (cls[f.classification] ?? 0) + 1 })
  const confirmed = report.results.filter(r => r.status === 'confirmed').length
  summary.push({ confirmed, kx: report.parallaxScale.x, ky: report.parallaxScale.y, medErr: errs[errs.length >> 1], cls })
}
const avg = (f: (s: typeof summary[0]) => number) => summary.reduce((a, s) => a + f(s), 0) / runs
console.log(`平均 confirmed=${avg(s => s.confirmed).toFixed(1)}/56`)
console.log(`平均 k=(${avg(s => s.kx).toFixed(3)}, ${avg(s => s.ky).toFixed(3)})（真值5,4）`)
console.log(`平均 β 中位误差=${avg(s => s.medErr).toFixed(3)}px`)
const clsKeys = new Set(summary.flatMap(s => Object.keys(s.cls)))
for (const key of clsKeys) console.log(`  ${key} 平均 ${avg(s => s.cls[key] ?? 0).toFixed(1)} 条`)

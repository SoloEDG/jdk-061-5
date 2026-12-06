import { STATUS_COLOR, STATUS_LABEL } from '../core/render.ts'
import type { DeflectionResult, FailureReport, StudyReport } from '../core/types.ts'

function StatGrid({ report }: { report: StudyReport }) {
  const counts = new Map<string, number>()
  for (const r of report.results) counts.set(r.status, (counts.get(r.status) ?? 0) + 1)
  const failCounts = new Map<string, number>()
  for (const f of report.failures) failCounts.set(f.classification, (failCounts.get(f.classification) ?? 0) + 1)
  return (
    <section className="panel control">
      <div className="panel-heading"><h2>联合证实结论</h2></div>
      <div className="stat-grid">
        <div className="stat"><b>{report.results.length}</b><span>网格节点</span></div>
        <div className="stat"><b style={{ color: STATUS_COLOR.confirmed }}>{counts.get('confirmed') ?? 0}</b><span>已证实偏折</span></div>
      </div>
      <ul className="legend">
        {['confirmed', 'refracted-out', 'occluded', 'ambiguous', 'unexplained'].map(key => (
          <li key={key}>
            <i style={{ background: STATUS_COLOR[key] }} />
            {STATUS_LABEL[key]}
            <em>{key === 'confirmed' ? counts.get(key) ?? 0 : failCounts.get(key) ?? 0}{key === 'confirmed' ? ' 节点' : ' 条缺失'}</em>
          </li>
        ))}
      </ul>
      <p className="mono">标定视差系数 k = ({report.parallaxScale.x.toFixed(2)}, {report.parallaxScale.y.toFixed(2)})</p>
    </section>
  )
}

function NodeDetail({ result, report, failures, onClose }: {
  result: DeflectionResult
  report: StudyReport
  failures: readonly FailureReport[]
  onClose: () => void
}) {
  const node = report.nodes.find(n => n.id === result.nodeId)!
  return (
    <section className="panel control node-detail">
      <div className="panel-heading">
        <h2>节点 {node.id}（格 {node.i},{node.j}）</h2>
        <button type="button" className="quiet" onClick={onClose}>关闭</button>
      </div>
      <p className="mono">状态：
        <b style={{ color: STATUS_COLOR[result.status] }}> {STATUS_LABEL[result.status]}</b>
      </p>
      <p className="mono">局部偏折 β = ({result.beta.x.toFixed(2)}, {result.beta.y.toFixed(2)}) px/间距</p>
      <p className="mono">独立观测证据：{result.evidence.length} 条（机位 × 间距）</p>
      {result.status === 'ambiguous' && result.candidates.length > 1 && (
        <div className="candidates">
          <span>多个光路候选：</span>
          {result.candidates.map((c, i) => (
            <code key={i}>({c.x.toFixed(1)}, {c.y.toFixed(1)})</code>
          ))}
        </div>
      )}
      {failures.length > 0 && (
        <div className="trace-list">
          <h3>失败位置与入射方向回溯（{failures.length} 张原照）</h3>
          {failures.slice(0, 6).map(f => (
            <article key={`${f.frameId}-${f.nodeId}`} className="trace-card">
              <header>
                <i style={{ background: STATUS_COLOR[f.classification] }} />
                <b>{STATUS_LABEL[f.classification]}</b>
                <code>{f.frameId}</code>
              </header>
              <p>{f.explanation}</p>
              <p className="mono small">对照反推原照：{f.partnerFrameId ?? '—'}；回溯 {f.traces.length} 个入射方向</p>
              <details>
                <summary>各入射方向原照</summary>
                <ul className="trace-rows">
                  {f.traces.map((t, i) => (
                    <li key={i} className="mono">
                      <code>{t.frameId}</code>
                      <span>机位({t.camera.x},{t.camera.y})</span>
                      <span>方向({t.direction.x.toFixed(1)},{t.direction.y.toFixed(1)})</span>
                      <em>{t.observedAt ? '命中' : '缺失'}</em>
                    </li>
                  ))}
                </ul>
              </details>
            </article>
          ))}
          {failures.length > 6 && <p className="small muted">其余 {failures.length - 6} 条见完整报告…</p>}
        </div>
      )}
    </section>
  )
}

export function ResultsPanel({ report, selectedNode, nodeFailures, onClose }: {
  report: StudyReport
  selectedNode: string | null
  nodeFailures: readonly FailureReport[]
  onClose: () => void
}) {
  if (!selectedNode) return <StatGrid report={report} />
  const result = report.results.find(r => r.nodeId === selectedNode)
  if (!result) return <StatGrid report={report} />
  return <NodeDetail result={result} report={report} failures={nodeFailures} onClose={onClose} />
}

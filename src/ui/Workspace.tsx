import { CameraPad } from './CameraPad.tsx'
import { FrameCanvas } from './FrameCanvas.tsx'
import { FrameStrip } from './FrameStrip.tsx'
import { ResultsPanel } from './ResultsPanel.tsx'
import { useRefractionLab } from './useRefractionLab.ts'

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  )
}

export function Workspace() {
  const lab = useRefractionLab()
  return (
    <div className="workspace">
      <header className="masthead">
        <div className="wordmark">
          <span className="brand-icon" aria-hidden="true"><i /><i /><i /></span>
          <div>
            <h1>凸纹偏折测量台</h1>
            <p>多机位 · 双间距 · 局部折射方向重建</p>
          </div>
        </div>
        <div className="import-controls">
          <button type="button" onClick={lab.regenerate}>重新生成实验</button>
        </div>
      </header>

      <div className="study-title">
        <div>
          <span>REFRACTION FIELD SURVEY</span>
          <h2>哪段凸纹，把光弯去了哪里</h2>
        </div>
        <p>3×3 机位 × 3 张<span>/</span> {lab.study.config.spec.width} × {lab.study.config.spec.height} px</p>
      </div>

      <div className="workspace-grid">
        <div className="canvas-column">
          <section className="panel preview">
            <div className="preview-heading">
              <div className="preview-name">
                <span className="signal" />
                <h2>{lab.frame.label}</h2>
              </div>
              <div className="mode-switch">
                <Toggle label="偏折矢量" checked={lab.showVectors} onChange={lab.setShowVectors} />
                <Toggle label="失败标记" checked={lab.showFailures} onChange={lab.setShowFailures} />
              </div>
            </div>
            <FrameCanvas frame={lab.frame} report={lab.report}
              showVectors={lab.showVectors} showFailures={lab.showFailures}
              onPickNode={lab.setSelectedNode} />
            <div className="preview-foot">
              <span>点击网格节点查看测量与原照回溯</span>
              <span>gap = {lab.frame.gap}</span>
            </div>
          </section>
          <FrameStrip frames={lab.framesForCamera} selected={lab.frame.id} choose={lab.setSelectedFrame} />
        </div>

        <aside className="controls" aria-label="测量控制与结论">
          <CameraPad camera={lab.camera} choose={lab.chooseCamera} />
          <ResultsPanel report={lab.report} selectedNode={lab.selectedNode}
            nodeFailures={lab.nodeFailures} onClose={() => lab.setSelectedNode(null)} />
        </aside>
      </div>

      <p className="help">
        模型 d = R(c) + g·(β − k∘c)：参考照 R 扣除视差，两种间距 g 联合拟合局部偏折 β 与全局视差系数 k。
        正视机位两块板位移可相同，离轴或增大间距后视差项使折射方向符号分离。缺失交点按「折射出视野 / 边缘遮挡 / 多光路歧义 / 证据不足」分类，并用另一间距原照反推交点、回溯各入射方向。
      </p>
    </div>
  )
}

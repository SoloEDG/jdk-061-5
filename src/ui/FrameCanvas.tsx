import { useEffect, useRef } from 'react'
import { paintGray, paintOverlay } from '../core/render.ts'
import type { Frame, StudyReport } from '../core/types.ts'

export function FrameCanvas({
  frame, report, showVectors, showFailures, onPickNode,
}: {
  frame: Frame
  report: StudyReport
  showVectors: boolean
  showFailures: boolean
  onPickNode: (nodeId: string | null) => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    canvas.width = frame.width
    canvas.height = frame.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    paintGray(ctx, frame)
    paintOverlay(ctx, { frame, report, showVectors, showFailures })
  }, [frame, report, showVectors, showFailures])

  function handleClick(event: React.MouseEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const x = (event.clientX - rect.left) * (frame.width / rect.width)
    const y = (event.clientY - rect.top) * (frame.height / rect.height)
    // 找点击位置最近的节点（按该机位参考坐标）。
    const cam = `${frame.camera.x},${frame.camera.y}`
    let best: string | null = null
    let bestD = 14
    for (const node of report.nodes) {
      const anchor = report.referencePositions[cam]?.[node.id] ?? node.world
      const d = Math.hypot(anchor.x - x, anchor.y - y)
      if (d < bestD) { bestD = d; best = node.id }
    }
    onPickNode(best)
  }

  return (
    <div className="picture">
      <canvas ref={canvasRef} onClick={handleClick} role="img"
        aria-label={`原照 ${frame.label}，点击网格节点查看测量与回溯`} />
    </div>
  )
}

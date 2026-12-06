// 画布绘制：把灰度原照、网格交点、偏折矢量、失败分类渲染到 2D 画布。
import type { FailureReport, Frame, StudyReport, Vec2 } from './types'

export const STATUS_COLOR: Record<string, string> = {
  confirmed: '#7ee2a8',
  'refracted-out': '#ff7a7a',
  occluded: '#ffc46b',
  ambiguous: '#c9a0ff',
  unexplained: '#8fb4ff',
}

export const STATUS_LABEL: Record<string, string> = {
  confirmed: '已证实',
  'refracted-out': '折射出视野',
  occluded: '边缘遮挡',
  ambiguous: '多光路歧义',
  unexplained: '证据不足',
}

export function paintGray(ctx: CanvasRenderingContext2D, frame: Frame) {
  const img = ctx.createImageData(frame.width, frame.height)
  for (let p = 0; p < frame.gray.length; p++) {
    const g = frame.gray[p]
    img.data[p * 4] = g
    img.data[p * 4 + 1] = g
    img.data[p * 4 + 2] = g
    img.data[p * 4 + 3] = 255
  }
  ctx.putImageData(img, 0, 0)
}

export type OverlayOptions = Readonly<{
  showVectors: boolean
  showFailures: boolean
  report: StudyReport
  frame: Frame
}>

/** 在原照上叠加节点状态与偏折矢量。 */
export function paintOverlay(ctx: CanvasRenderingContext2D, opts: OverlayOptions) {
  const { report, frame, showVectors, showFailures } = opts
  const nodeById = new Map(report.nodes.map(n => [n.id, n]))
  const resultByNode = new Map(report.results.map(r => [r.nodeId, r]))
  // 该帧相关的失败记录。
  const failuresHere = new Map<string, FailureReport>()
  for (const fail of report.failures) {
    if (fail.frameId === frame.id) failuresHere.set(fail.nodeId, fail)
  }

  ctx.lineWidth = 1.4
  for (const node of report.nodes) {
    const result = resultByNode.get(node.id)!
    const color = STATUS_COLOR[result.status] ?? STATUS_COLOR.confirmed
    const isFailure = failuresHere.has(node.id)
    if (isFailure && !showFailures) continue
    const pos = anchorFor(frame, node.id, report)
    if (!pos) continue
    // 节点标记
    ctx.beginPath()
    ctx.arc(pos.x, pos.y, isFailure ? 5 : 3.2, 0, Math.PI * 2)
    ctx.fillStyle = color
    ctx.fill()
    if (isFailure) {
      ctx.strokeStyle = color
      ctx.beginPath()
      ctx.arc(pos.x, pos.y, 8, 0, Math.PI * 2)
      ctx.stroke()
    }
    // 偏折矢量（仅已证实、且在本帧画面内）
    if (showVectors && result.status === 'confirmed') {
      drawArrow(ctx, pos, { x: pos.x + result.beta.x * 1.6, y: pos.y + result.beta.y * 1.6 }, color)
    }
    // 失败处画出反推交点
    if (isFailure && showFailures) {
      const fail = failuresHere.get(node.id)!
      if (fail.backProjected && inFrame(fail.backProjected, frame)) {
        ctx.strokeStyle = STATUS_COLOR[fail.classification]
        ctx.setLineDash([3, 3])
        ctx.beginPath()
        ctx.moveTo(pos.x, pos.y)
        ctx.lineTo(fail.backProjected.x, fail.backProjected.y)
        ctx.stroke()
        ctx.setLineDash([])
        ctx.strokeRect(fail.backProjected.x - 4, fail.backProjected.y - 4, 8, 8)
      }
    }
  }
}

/** 找到某节点在指定帧对应机位下的参考锚点。 */
function anchorFor(frame: Frame, nodeId: string, report: StudyReport): Vec2 | null {
  const fail = report.failures.find(f => f.frameId === frame.id && f.nodeId === nodeId)
  if (fail?.backProjected && inFrame(fail.backProjected, frame)) return fail.backProjected
  const cam = `${frame.camera.x},${frame.camera.y}`
  const atCamera = report.referencePositions[cam]?.[nodeId]
  if (atCamera) return atCamera
  const node = report.nodes.find(n => n.id === nodeId)
  return node ? node.world : null
}

const inFrame = (p: Vec2, f: Frame) => p.x >= 0 && p.y >= 0 && p.x < f.width && p.y < f.height

function drawArrow(ctx: CanvasRenderingContext2D, from: Vec2, to: Vec2, color: string) {
  const angle = Math.atan2(to.y - from.y, to.x - from.x)
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(from.x, from.y)
  ctx.lineTo(to.x, to.y)
  ctx.stroke()
  const head = 5
  ctx.beginPath()
  ctx.moveTo(to.x, to.y)
  ctx.lineTo(to.x - head * Math.cos(angle - 0.4), to.y - head * Math.sin(angle - 0.4))
  ctx.lineTo(to.x - head * Math.cos(angle + 0.4), to.y - head * Math.sin(angle + 0.4))
  ctx.closePath()
  ctx.fill()
}

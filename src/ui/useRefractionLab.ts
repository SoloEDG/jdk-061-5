import { useMemo, useState } from 'react'
import { generateStudy, type GeneratedStudy } from '../core/generator.ts'
import { runPipeline, DEFAULT_OPTIONS } from '../core/pipeline.ts'
import type { Camera, FailureReport, Frame, StudyReport } from '../core/types.ts'

const firstFrameId = (study: GeneratedStudy, camera: Camera) =>
  study.frames.find(f => f.camera.x === camera.x && f.camera.y === camera.y)!.id

export function useRefractionLab() {
  const [study, setStudy] = useState<GeneratedStudy>(() => generateStudy())
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0 })
  const [selectedFrame, setSelectedFrame] = useState<string>(() => firstFrameId(study, { x: 0, y: 0 }))
  const [showVectors, setShowVectors] = useState(true)
  const [showFailures, setShowFailures] = useState(true)
  const [selectedNode, setSelectedNode] = useState<string | null>(null)

  const report: StudyReport = useMemo(
    () => runPipeline(study.frames, study.nodes, study.occluder, DEFAULT_OPTIONS),
    [study],
  )

  const frame: Frame = report.frames.find(f => f.id === selectedFrame) ?? report.frames[0]

  const framesForCamera = useMemo(
    () => report.frames.filter(f => f.camera.x === camera.x && f.camera.y === camera.y),
    [report, camera],
  )

  const nodeFailures = useMemo(
    () => selectedNode
      ? report.failures.filter(f => f.nodeId === selectedNode)
      : [] as FailureReport[],
    [report, selectedNode],
  )

  function regenerate() {
    const next = generateStudy()
    const home: Camera = { x: 0, y: 0 }
    setStudy(next)
    setCamera(home)
    setSelectedFrame(firstFrameId(next, home))
    setSelectedNode(null)
  }

  function chooseCamera(next: Camera) {
    setCamera(next)
    const first = report.frames.find(f => f.camera.x === next.x && f.camera.y === next.y)
    if (first) setSelectedFrame(first.id)
  }

  return {
    study, report, frame, framesForCamera, camera,
    showVectors, showFailures, selectedNode, nodeFailures,
    setShowVectors, setShowFailures, setSelectedNode,
    setSelectedFrame, chooseCamera, regenerate,
  }
}

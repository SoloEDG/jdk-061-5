import { useEffect, useRef } from 'react'
import type { Frame } from '../core/types.ts'

function Thumb({ frame }: { frame: Frame }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const scale = 96 / frame.width
    canvas.width = 96
    canvas.height = Math.round(frame.height * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const img = ctx.createImageData(frame.width, frame.height)
    for (let p = 0; p < frame.gray.length; p++) {
      const g = frame.gray[p]
      img.data[p * 4] = g; img.data[p * 4 + 1] = g; img.data[p * 4 + 2] = g; img.data[p * 4 + 3] = 255
    }
    const off = document.createElement('canvas')
    off.width = frame.width; off.height = frame.height
    off.getContext('2d')!.putImageData(img, 0, 0)
    ctx.drawImage(off, 0, 0, canvas.width, canvas.height)
  }, [frame])
  return <canvas ref={ref} />
}

const ROLE: Record<string, string> = { reference: '参考(无片)', sample: '放片' }

export function FrameStrip({
  frames, selected, choose,
}: {
  frames: readonly Frame[]
  selected: string
  choose: (id: string) => void
}) {
  return (
    <section className="panel filmstrip">
      <div className="film-head"><h2>该机位三张原照</h2><span>参考 + 两种已知间距</span></div>
      <div className="frames three">
        {frames.map(f => (
          <button key={f.id} type="button" className="frame" aria-pressed={f.id === selected} onClick={() => choose(f.id)}>
            <Thumb frame={f} />
            <span>{f.gap === 0 ? '参考' : `间距 ${f.gap}`}</span>
            <small>{ROLE[f.role]}</small>
          </button>
        ))}
      </div>
    </section>
  )
}

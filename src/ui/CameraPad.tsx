import type { Camera } from '../core/types.ts'

const CAMERAS: Camera[] = [-1, 0, 1].flatMap(cy => [-1, 0, 1].map(cx => ({ x: cx, y: cy })))

export function CameraPad({ camera, choose }: { camera: Camera; choose: (c: Camera) => void }) {
  return (
    <section className="panel control">
      <div className="panel-heading"><h2>机位阵列 3 × 3</h2></div>
      <div className="array-pad camera-pad">
        {CAMERAS.map(c => {
          const active = c.x === camera.x && c.y === camera.y
          return <button key={`${c.x},${c.y}`} type="button"
            className={`camera-cell ${active ? 'active' : ''}`}
            style={{ gridColumn: c.x + 2, gridRow: c.y + 2 }}
            aria-pressed={active} aria-label={`机位 (${c.x}, ${c.y})`}
            onClick={() => choose(c)}>
            {c.x === 0 && c.y === 0 ? '正' : `${c.x},${c.y}`}
          </button>
        })}
      </div>
      <p>正视机位视差为零；离轴机位下视差项与局部偏折分离，可分辨方向符号。</p>
    </section>
  )
}

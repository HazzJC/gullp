import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from 'react'
import { ZoomIn, ZoomOut } from 'lucide-react'
import { clamp } from '../desktop/plan.mjs'
import { modKey, time, type Edit, type Source, type Crop } from './model'
import { Worker, Burst } from './Crew'

export function CropBox({ crop, update }: { crop: Crop; update: (c: Crop) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [corner, setCorner] = useState('br')
  function resize(e: PointerEvent, edge: string) {
    if (edge !== 'move') setCorner(edge)
    e.stopPropagation()
    const box = ref.current!.getBoundingClientRect()
    const { x, y, w, h } = crop
    const move = (event: globalThis.PointerEvent) => {
      const dx = (event.clientX - e.clientX) / box.width,
        dy = (event.clientY - e.clientY) / box.height
      if (edge === 'move') return update({ ...crop, x: clamp(x + dx, 0, 1 - w), y: clamp(y + dy, 0, 1 - h) })
      const left = edge.includes('l') ? clamp(x + dx, 0, x + w - 0.08) : x
      const top = edge.includes('t') ? clamp(y + dy, 0, y + h - 0.08) : y
      update({
        x: left,
        y: top,
        w: (edge.includes('r') ? clamp(x + w + dx, x + 0.08, 1) : x + w) - left,
        h: (edge.includes('b') ? clamp(y + h + dy, y + 0.08, 1) : y + h) - top,
      })
    }
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
  }
  return (
    <div className="cropFrame" ref={ref}>
      <div
        className="cropBox"
        style={{
          left: crop.x * 100 + '%',
          top: crop.y * 100 + '%',
          width: crop.w * 100 + '%',
          height: crop.h * 100 + '%',
        }}
        onPointerDown={(e) => resize(e, 'move')}
      >
        {['tl', 'tr', 'bl', 'br'].map((edge) => (
          <b key={edge} className={edge} onPointerDown={(e) => resize(e, edge)} />
        ))}
        <span className={'cropper at-' + corner}>
          <Worker job="snip" flip={corner.includes('l')} />
        </span>
      </div>
    </div>
  )
}

function Filmstrip({ source }: { source: Source }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    // A background playback copy may still be on its way.
    if (!source.url) return
    const video = document.createElement('video')
    const canvas = ref.current!,
      ctx = canvas.getContext('2d')!
    video.muted = true
    let i = 0
    let alive = true
    const next = () => {
      if (!alive || i >= 12) return
      video.currentTime = ((i + 0.5) * source.duration) / 12
    }
    video.onloadedmetadata = next
    video.onseeked = () => {
      if (!alive) return
      if (video.videoWidth) {
        const w = video.videoWidth,
          h = video.videoHeight,
          scale = Math.max(120 / w, 80 / h)
        ctx.drawImage(
          video,
          (w - 120 / scale) / 2,
          (h - 80 / scale) / 2,
          120 / scale,
          80 / scale,
          i * 120,
          0,
          120,
          80
        )
      }
      i++
      next()
    }
    video.onerror = () => {
      if (!alive) return
      i++
      if (i < 12) next()
    }
    video.src = source.url
    return () => {
      alive = false
      video.onloadedmetadata = video.onseeked = video.onerror = null
      video.removeAttribute('src')
      video.load()
    }
  }, [source])
  return <canvas className="filmstrip" ref={ref} width="1440" height="80" />
}

// Take a copy of the selected frames before the cut flies off the timeline.
function Offcut({ from, to, duration }: { from: number; to: number; duration: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!
    const strip = canvas.closest('.timeline')!.querySelector<HTMLCanvasElement>('.filmstrip')!
    const x = (strip.width * from) / duration
    const width = Math.max(1, (strip.width * (to - from)) / duration)
    canvas.width = Math.round(width)
    canvas.getContext('2d')?.drawImage(strip, x, 0, width, strip.height, 0, 0, canvas.width, canvas.height)
  }, [from, to, duration])
  return (
    <canvas
      className="offcut"
      ref={ref}
      height={80}
      style={{ left: (from * 100) / duration + '%', width: ((to - from) * 100) / duration + '%' }}
    />
  )
}

function parseTimeText(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const parts = trimmed.split(':').map((part) => part.trim())
  if (parts.length > 3 || parts.some((p) => !p || !Number.isFinite(Number(p)))) return null
  const nums = parts.map(Number)
  if (nums.some((n) => n < 0)) return null
  if (nums.length === 1) return nums[0]
  if (nums.length === 2) return nums[0] * 60 + nums[1]
  return nums[0] * 3600 + nums[1] * 60 + nums[2]
}

function TimeField({ value, change }: { value: number; change: (n: number) => void }) {
  const [text, setText] = useState(time(value, true))
  useEffect(() => setText(time(value, true)), [value])
  return (
    <input
      className="timeField"
      value={text}
      title="Enter seconds, MM:SS, or HH:MM:SS"
      onFocus={(e) => e.target.select()}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
      }}
      onBlur={() => {
        const parsed = parseTimeText(text)
        setText(time(value, true))
        if (parsed != null) change(parsed)
      }}
    />
  )
}

function Waveform({
  peaks,
  duration,
  start,
  end,
}: {
  peaks: number[]
  duration: number
  start: number
  end: number
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas || !peaks.length) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const w = canvas.width
    const h = canvas.height
    ctx.clearRect(0, 0, w, h)
    const barW = w / peaks.length
    const sIdx = (start / duration) * peaks.length
    const eIdx = (end / duration) * peaks.length
    peaks.forEach((v, i) => {
      const barH = Math.max(2, v * (h - 4))
      const x = i * barW
      const y = (h - barH) / 2
      const active = i >= sIdx && i <= eIdx
      ctx.fillStyle = active ? '#63d2e8' : '#7b99aa66'
      ctx.fillRect(x, y, Math.max(1, barW - 0.5), barH)
    })
  }, [peaks, duration, start, end])
  if (!peaks.length) return null
  return <canvas className="waveform" ref={ref} width={1440} height={36} aria-hidden="true" />
}

export function Timeline({
  source,
  edit,
  at,
  peaks,
  seek,
  update,
  mark,
  snip,
  reset,
  restoreCut,
  playhead,
}: {
  source: Source
  edit: Edit
  at: number
  peaks: number[]
  seek: (n: number) => void
  update: (v: Partial<Edit>) => void
  reset: () => void
  restoreCut?: (index: number) => void
  mark?: number
  snip?: { id: number; from: number; to: number }
  // The editor moves the playhead itself during playback, once per frame.
  playhead?: RefObject<HTMLElement | null>
}) {
  const ref = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const zoomAnchor = useRef<number | null>(null)
  const { duration: d } = source
  const [zoom, setZoom] = useState(1)
  const [trimming, setTrimming] = useState('')
  const [last, setLast] = useState<{ from: number; to: number; id: number }>()
  const [edge, setEdge] = useState('')
  const timer = useRef<number>(0)
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    setZoom(1)
  }, [source.url])
  function release(part: string) {
    setEdge(part)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setEdge(''), 1350)
  }
  useEffect(() => {
    if (!snip) return
    setLast(snip)
    release('cut')
  }, [snip])
  useLayoutEffect(() => {
    const scroller = scrollRef.current
    if (!scroller || zoomAnchor.current == null) return
    const frac = zoomAnchor.current
    zoomAnchor.current = null
    if (zoom > 1) scroller.scrollLeft = frac * scroller.scrollWidth - scroller.clientWidth / 2
  }, [zoom])
  // Keep playhead scrolled into view when zoomed in.
  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller || zoom <= 1 || trimming) return
    const headX = (at / d) * scroller.scrollWidth
    const pad = scroller.clientWidth * 0.12
    if (headX < scroller.scrollLeft + pad) scroller.scrollLeft = Math.max(0, headX - pad)
    else if (headX > scroller.scrollLeft + scroller.clientWidth - pad)
      scroller.scrollLeft = headX - scroller.clientWidth + pad
  }, [at, zoom, d, trimming])
  function changeZoom(next: number) {
    const clamped = clamp(next, 1, 16)
    zoomAnchor.current = at / Math.max(0.01, d)
    setZoom(clamped)
  }
  const { start, end, cuts } = edit
  const pct = (v: number) => (100 * v) / d + '%'
  function set(part: string, t: number) {
    const min = Math.min(0.25, d)
    if (part === 'start') {
      t = clamp(t, 0, end - min)
      update({ start: t })
    }
    if (part === 'end') {
      t = clamp(t, start + min, d)
      update({ end: t })
    }
    seek(t)
  }
  function drag(e: PointerEvent, part: string) {
    e.stopPropagation()
    if (part !== 'seek') {
      setTrimming(part)
      setEdge('')
    }
    let position = part === 'start' ? start : end
    const move = (event: { clientX: number }) => {
      const stripEl = ref.current
      if (!stripEl) return
      const rect = stripEl.getBoundingClientRect()
      const t = clamp((event.clientX - rect.left) / rect.width, 0, 1) * d
      position =
        part === 'start' ? Math.min(end - Math.min(0.25, d), t) : Math.max(start + Math.min(0.25, d), t)
      set(part, t)
    }
    const stop = () => {
      setTrimming('')
      if (part !== 'seek') {
        const before = part === 'start' ? start : end
        const removed = part === 'start' ? position > before : position < before
        setLast(
          removed
            ? { from: Math.min(before, position), to: Math.max(before, position), id: performance.now() }
            : undefined
        )
        release(part)
      }
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
    }
    if (part === 'seek') move(e)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
  }
  function handleTrimKey(part: 'start' | 'end', e: React.KeyboardEvent) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    e.stopPropagation()
    const step = e.shiftKey ? 1 / Math.max(1, source.fps) : 0.5
    const delta = e.key === 'ArrowRight' ? step : -step
    set(part, (part === 'start' ? start : end) + delta)
    release(part)
  }
  const operation = trimming || (mark != null ? 'mark' : edge)
  const location =
    operation === 'start' ? start : operation === 'end' ? end : operation === 'cut' ? (last?.to ?? at) : at
  const flip = location < d * 0.5
  const stripWidth = zoom > 1 ? `calc(${zoom * 100}% - 18px)` : undefined
  return (
    <div className="timeline">
      <div
        className={'stripScroll ' + (zoom > 1 ? 'zoomed' : '')}
        ref={scrollRef}
        onScroll={(e) => {
          const scroller = e.currentTarget
          scroller.parentElement!.style.setProperty('--scroll', -scroller.scrollLeft + 'px')
        }}
        onWheel={(e) => {
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault()
            changeZoom(e.deltaY < 0 ? zoom * 2 : zoom / 2)
          }
        }}
      >
        <div
          className={'strip ' + (peaks.length ? 'withWave' : '')}
          ref={ref}
          style={{ width: stripWidth }}
          onPointerDown={(e) => drag(e, 'seek')}
        >
          <Filmstrip source={source} />
          <Waveform peaks={peaks} duration={d} start={start} end={end} />
          <div className="shade" style={{ width: pct(start) }} />
          <div className="shade" style={{ left: pct(end), right: 0 }} />
          {cuts.map(([a, b], i) => (
            <div
              className="removed"
              key={a}
              style={{ left: pct(a), width: pct(b - a), cursor: restoreCut ? 'pointer' : undefined }}
              title={`Cut ${time(a, true)} – ${time(b, true)}${restoreCut ? ' (click to restore)' : ''}`}
              onPointerDown={(e) => {
                if (restoreCut) e.stopPropagation()
              }}
              onClick={(e) => {
                if (!restoreCut) return
                e.stopPropagation()
                restoreCut(i)
              }}
            />
          ))}
          <div className="selection" style={{ left: pct(start), right: pct(d - end) }}>
            <b
              role="slider"
              tabIndex={0}
              aria-label="Trim start"
              aria-valuemin={0}
              aria-valuemax={Number(end.toFixed(2))}
              aria-valuenow={Number(start.toFixed(2))}
              title="Trim start (I)"
              onKeyDown={(e) => handleTrimKey('start', e)}
              onPointerDown={(e) => drag(e, 'start')}
            />
            <b
              role="slider"
              tabIndex={0}
              aria-label="Trim end"
              aria-valuemin={Number(start.toFixed(2))}
              aria-valuemax={Number(d.toFixed(2))}
              aria-valuenow={Number(end.toFixed(2))}
              title="Trim end (O)"
              onKeyDown={(e) => handleTrimKey('end', e)}
              onPointerDown={(e) => drag(e, 'end')}
            />
          </div>
          <i className="head" ref={playhead} style={{ left: pct(at) }} />
          {mark != null && (
            <div
              className="markRange"
              style={{ left: pct(Math.min(at, mark)), width: pct(Math.abs(mark - at)) }}
            />
          )}
        </div>
      </div>
      {/* Above the scrolling viewport so the gull and flying frames aren't clipped. */}
      <div className="trimEffects" aria-hidden>
        <div style={{ width: stripWidth }}>
          {operation && (
            <div
              className={
                'trimGull ' + (flip ? 'rightOfBlade' : '') + (trimming || mark != null ? '' : ' departing')
              }
              style={{ left: pct(location) }}
              key={trimming || mark != null ? 'working' : last?.id}
            >
              <Worker job="snip" flip={flip} />
              {!trimming && mark == null && <Burst />}
            </div>
          )}
          {last && edge && !trimming && mark == null && <Offcut key={last.id} {...last} duration={d} />}
        </div>
      </div>
      <div className="bounds">
        <label>
          Start{' '}
          <TimeField
            value={start}
            change={(t) => {
              set('start', t)
              setLast(undefined)
              release('start')
            }}
          />
        </label>
        <div className="timelineTools">
          <div className="timelineZoom" title={`Timeline zoom (or ${modKey}scroll)`}>
            <button
              type="button"
              title="Zoom out timeline"
              disabled={zoom <= 1}
              onClick={() => changeZoom(zoom / 2)}
            >
              <ZoomOut />
            </button>
            <button type="button" title="Reset timeline zoom" onClick={() => changeZoom(1)}>
              {zoom}×
            </button>
            <button
              type="button"
              title="Zoom in timeline"
              disabled={zoom >= 16}
              onClick={() => changeZoom(zoom * 2)}
            >
              <ZoomIn />
            </button>
          </div>
          <button onClick={reset}>Reset trim &amp; cuts</button>
        </div>
        <label>
          End{' '}
          <TimeField
            value={end}
            change={(t) => {
              set('end', t)
              setLast(undefined)
              release('end')
            }}
          />
        </label>
      </div>
    </div>
  )
}

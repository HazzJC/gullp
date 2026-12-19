import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { ZoomIn, ZoomOut, Play, Pause, Volume2, VolumeX, ChevronsLeftRight, Columns2 } from 'lucide-react'
import { clamp, plan, codecs, devices } from '../desktop/plan.mjs'
import { time, type Result, type Source } from './model'
import { Modal } from './common'

export function Compare({
  source,
  result,
  p,
  close,
}: {
  source: Source
  result: Result
  p: ReturnType<typeof plan>
  close: () => void
}) {
  const [zoom, setZoom] = useState(1),
    [split, setSplit] = useState(50)
  const [pos, setPos] = useState({ x: 0, y: 0 })
  const [holding, setHolding] = useState(false)
  const [intro, setIntro] = useState(true)
  // Some PCs can't decode HEVC or AV1. Show a near-lossless H.264 copy of the result instead.
  const [afterUrl, setAfterUrl] = useState(result.url)
  const [converting, setConverting] = useState(false)
  useEffect(
    () => () => {
      if (afterUrl !== result.url) window.gull.discard(afterUrl)
    },
    [afterUrl]
  )
  async function playable() {
    if (afterUrl !== result.url || converting) return
    setConverting(true)
    try {
      setAfterUrl(await window.gull.playable(result.url))
    } catch {
      // Leave the error state. The note below still explains the encode.
    } finally {
      setConverting(false)
    }
  }
  const shown = holding ? 100 : split
  const comparing = shown > 0 && shown < 100
  const isGif = result.codec === 'gif'
  const qualityTone = !result.quality
    ? ''
    : result.quality.score >= 85
      ? 'good'
      : result.quality.score >= 68
        ? 'mid'
        : 'low'
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'KeyB' && !e.ctrlKey && !e.altKey) {
        setHolding(true)
        setIntro(false)
      }
    }
    const up = (e: KeyboardEvent) => {
      if (e.code === 'KeyB') setHolding(false)
    }
    const blur = () => setHolding(false)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
    }
  }, [])
  const [at, setAt] = useState(0),
    [play, setPlay] = useState(false),
    [mute, setMute] = useState(true)
  const left = useRef<HTMLVideoElement>(null),
    right = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const a = left.current!,
      b = right.current
    if (!b || !a) return
    a.playbackRate = p.speed
    let id: number
    function sync() {
      if (!b) return
      setAt(b.currentTime)
      let t = b.currentTime * p.speed
      for (const [start, end] of result.spans) {
        if (t < end - start || end === result.spans.at(-1)?.[1]) {
          const goal = Math.min(end, start + t)
          if (a.readyState >= 1 && Math.abs(a.currentTime - goal) > (b.paused ? 0.012 : 0.07))
            a.currentTime = goal
          break
        }
        t -= end - start
      }
      if (!b.paused) id = requestAnimationFrame(sync)
    }
    function start() {
      cancelAnimationFrame(id)
      setPlay(true)
      void a.play().catch(() => {})
      sync()
    }
    function pause() {
      cancelAnimationFrame(id)
      a.pause()
      setPlay(false)
      sync()
    }
    a.onloadedmetadata = sync
    b.onplaying = start
    b.onpause = pause
    b.onseeked = () => {
      if (b.paused) sync()
    }
    sync()
    return () => {
      cancelAnimationFrame(id)
      a.onloadedmetadata = b.onplaying = b.onpause = b.onseeked = null
      a.pause()
      b.pause()
    }
  }, [result, afterUrl, p.speed])
  function scale(n: number) {
    setZoom(clamp(n, 1, 8))
    setPos({ x: 0, y: 0 })
  }
  const style: CSSProperties = { transform: `translate(${pos.x}px,${pos.y}px) scale(${zoom})` }
  const original = source.proxy || source.hdr ? 'Playback copy' : 'Original'
  return (
    <Modal title="Compare preview" wide close={close}>
      <div className="compareTools">
        <div className="viewModes">
          {['Before', 'Split', 'After'].map((name, i) => (
            <button
              key={name}
              aria-pressed={i === 1 ? comparing : shown === 100 - i * 50}
              onClick={() => {
                setIntro(i === 1)
                setSplit(100 - i * 50)
              }}
            >
              {i === 1 ? <Columns2 /> : <i />}
              {name}
            </button>
          ))}
        </div>
        <div className="compareMid">
          {result.quality && (
            <span className={'qualityBadge ' + qualityTone} title={`Measured with ${result.quality.metric}`}>
              Quality <strong>{result.quality.score}/100</strong>
            </span>
          )}
        </div>
        <div>
          <button title="Zoom out" onClick={() => scale(zoom / 2)}>
            <ZoomOut />
          </button>
          <button onClick={() => scale(1)} title="Reset zoom">
            {zoom}×
          </button>
          <button title="Zoom in" onClick={() => scale(zoom * 2)}>
            <ZoomIn />
          </button>
        </div>
      </div>
      <div
        className={'compareStage ' + (intro && comparing ? 'reveal' : '')}
        style={{ '--boundary': shown + '%' } as CSSProperties}
        onPointerDownCapture={() => setIntro(false)}
      >
        <div
          className="compareFrame"
          style={
            {
              aspectRatio: p.outputW / p.outputH,
              '--ratio': p.outputW / p.outputH,
              cursor: zoom > 1 ? 'grab' : 'default',
            } as CSSProperties
          }
          onWheel={(e) => scale(e.deltaY < 0 ? zoom * 2 : zoom / 2)}
          onPointerDown={(e) => {
            if (zoom <= 1) return
            const rect = e.currentTarget.getBoundingClientRect()
            const dx = (rect.width * (zoom - 1)) / 2,
              dy = (rect.height * (zoom - 1)) / 2
            const move = (m: PointerEvent) =>
              setPos({
                x: clamp(pos.x + m.clientX - e.clientX, -dx, dx),
                y: clamp(pos.y + m.clientY - e.clientY, -dy, dy),
              })
            window.addEventListener('pointermove', move)
            window.addEventListener('pointerup', () => window.removeEventListener('pointermove', move), {
              once: true,
            })
          }}
        >
          <div className="layer" style={style}>
            <video src={afterUrl} ref={right} muted={mute} loop={isGif} autoPlay={isGif} onError={playable} />
          </div>
          <div className="layer beforeLayer">
            <div className="layer" style={style}>
              <video
                src={source.url}
                muted
                ref={left}
                style={{
                  width: (100 * source.width) / p.w + '%',
                  height: (100 * source.height) / p.h + '%',
                  left: (-100 * p.x) / p.w + '%',
                  top: (-100 * p.y) / p.h + '%',
                }}
              />
            </div>
          </div>
          {comparing && (
            <div
              className="splitLine"
              role="slider"
              tabIndex={0}
              aria-label="Before and after divider"
              aria-valuemin={2}
              aria-valuemax={98}
              aria-valuenow={Math.round(split)}
              aria-valuetext={Math.round(split) + '% before'}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
                e.preventDefault()
                setIntro(false)
                setSplit(clamp(split + (e.key === 'ArrowLeft' ? -5 : 5), 2, 98))
              }}
              onDoubleClick={() => setSplit(50)}
              onPointerDown={(e) => {
                e.stopPropagation()
                const rect = e.currentTarget.parentElement!.getBoundingClientRect()
                const move = (m: PointerEvent) =>
                  setSplit(clamp(((m.clientX - rect.left) * 100) / rect.width, 2, 98))
                window.addEventListener('pointermove', move)
                window.addEventListener('pointerup', () => window.removeEventListener('pointermove', move), {
                  once: true,
                })
              }}
            >
              <b>
                <ChevronsLeftRight />
              </b>
            </div>
          )}
        </div>
        {converting && <div className="converting">Preparing a playable copy…</div>}
        {shown > 0 && (
          <div className="comparisonLabel before">
            <b>Before</b>
            <span>
              {original}
              {original === 'Original' && ` · ${source.width} × ${source.height}`}
            </span>
          </div>
        )}
        {shown < 100 && (
          <div className="comparisonLabel after">
            <b>After</b>
            <span>
              Compressed · {codecs[result.codec].label} · {p.outputW} × {p.outputH}
            </span>
          </div>
        )}
      </div>
      <div className="playbar">
        <button
          title={play ? 'Pause' : 'Play'}
          onClick={() => (play ? right.current?.pause() : void right.current?.play())}
        >
          {play ? <Pause /> : <Play />}
        </button>
        <input
          type="range"
          aria-label="Preview time"
          min={0}
          max={result.duration}
          value={at}
          step=".01"
          onChange={(e) => {
            if (right.current) right.current.currentTime = +e.target.value
          }}
        />
        {time(at, true)} / {time(result.duration, true)}
        {p.sound > 0 && (
          <button title={mute ? 'Unmute' : 'Mute'} onClick={() => setMute(!mute)}>
            {mute ? <VolumeX /> : <Volume2 />}
          </button>
        )}
      </div>
      <p className="note">
        {result.captionsEmpty && 'No speech detected for captions. '}
        {result.rate} kbps · {devices[result.device]}
        {result.quality ? ` · ${result.quality.metric} ${result.quality.score}/100` : ''}
        {isGif || afterUrl !== result.url ? ' · After shown as a high-quality H.264 copy' : ''} ·{' '}
        {zoom > 1 ? 'Drag to pan.' : 'Scroll to zoom.'} {comparing ? 'Drag the divider to compare. ' : ''}Hold{' '}
        <kbd>B</kbd> for Before.
        {original !== 'Original' ? ' Before uses a playback copy.' : ''}
      </p>
    </Modal>
  )
}

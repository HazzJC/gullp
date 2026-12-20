import { useEffect, useRef, useState, type CSSProperties } from 'react'
import {
  ZoomIn,
  ZoomOut,
  Play,
  Pause,
  Volume2,
  VolumeX,
  ChevronsLeftRight,
  Columns2,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react'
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
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(
    () => () => {
      if (afterUrl !== result.url) window.gull.discard(afterUrl)
    },
    [afterUrl, result.url]
  )
  async function playable() {
    if (afterUrl !== result.url || converting) return
    setConverting(true)
    try {
      const next = await window.gull.playable(result.url)
      if (!mounted.current) {
        window.gull.discard(next)
        return
      }
      setAfterUrl(next)
    } catch {
      // Leave the error state. The note below still explains the encode.
    } finally {
      if (mounted.current) setConverting(false)
    }
  }
  const hasBeforeRef = !!result.beforeUrl
  const beforeSrc = result.beforeUrl || source.url
  const effSpeed = hasBeforeRef ? 1 : (result.speed ?? p.speed)
  const effFrameRate = Math.max(1, result.frameRate ?? p.frameRate)
  const effCrop = result.crop ?? { x: p.x, y: p.y, w: p.w, h: p.h }
  const effOutW = result.width || p.outputW
  const effOutH = result.height || p.outputH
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
  const [at, setAt] = useState(0),
    [play, setPlay] = useState(false),
    [mute, setMute] = useState(true)
  const left = useRef<HTMLVideoElement>(null),
    right = useRef<HTMLVideoElement>(null),
    frameRef = useRef<HTMLDivElement>(null)

  function stepFrame(delta: number) {
    const b = right.current
    if (!b) return
    b.pause()
    b.currentTime = clamp(b.currentTime + delta / effFrameRate, 0, result.duration)
  }

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'KeyB' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        setHolding(true)
        setIntro(false)
      } else if (
        (e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        !(e.target as Element)?.closest('[role="slider"], input')
      ) {
        e.preventDefault()
        stepFrame(e.key === 'ArrowRight' ? 1 : -1)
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
  }, [effFrameRate, result.duration])

  useEffect(() => {
    const a = left.current!,
      b = right.current
    if (!b || !a) return
    a.playbackRate = effSpeed
    let rafId = 0
    let vfcId = 0
    let playWait = 0
    let onSeekReady: (() => void) | null = null
    const cancelSchedule = () => {
      cancelAnimationFrame(rafId)
      if (vfcId && typeof (b as any).cancelVideoFrameCallback === 'function') {
        ;(b as any).cancelVideoFrameCallback(vfcId)
      }
      rafId = 0
      vfcId = 0
    }
    const clearPlayWait = () => {
      if (playWait) clearTimeout(playWait)
      playWait = 0
      if (onSeekReady) {
        a.removeEventListener('seeked', onSeekReady)
        onSeekReady = null
      }
    }
    const mapGoal = (bTime: number) => {
      if (hasBeforeRef) return clamp(bTime, 0, result.duration)
      let t = bTime * effSpeed
      for (const [start, end] of result.spans) {
        if (t < end - start || end === result.spans.at(-1)?.[1]) return Math.min(end, start + t)
        t -= end - start
      }
      return result.spans[0]?.[0] ?? 0
    }
    const sync = (force = false) => {
      if (!b) return
      setAt(b.currentTime)
      const goal = mapGoal(b.currentTime)
      if (a.readyState < 1) return
      const diff = goal - a.currentTime
      const absDiff = Math.abs(diff)
      if (force || b.paused) {
        a.playbackRate = effSpeed
        if (absDiff > (force ? 0.001 : 0.004)) a.currentTime = goal
        return
      }
      if (absDiff > 0.15) {
        a.playbackRate = effSpeed
        a.currentTime = goal
      } else if (absDiff > 0.015) {
        a.playbackRate = clamp(effSpeed * (1 + clamp(diff * 2.5, -0.18, 0.18)), 0.5, 4)
      } else if (a.playbackRate !== effSpeed) {
        a.playbackRate = effSpeed
      }
    }
    const schedule = () => {
      cancelSchedule()
      if (b.paused) return
      if (typeof (b as any).requestVideoFrameCallback === 'function') {
        vfcId = (b as any).requestVideoFrameCallback(() => {
          sync()
          schedule()
        })
      } else {
        rafId = requestAnimationFrame(() => {
          sync()
          schedule()
        })
      }
    }
    let aligningStart = false
    const start = () => {
      if (aligningStart) return
      cancelSchedule()
      clearPlayWait()
      setPlay(true)
      a.playbackRate = effSpeed
      const goal = mapGoal(b.currentTime)
      if (a.readyState >= 1 && Math.abs(a.currentTime - goal) > 0.012) {
        aligningStart = true
        b.pause()
        a.currentTime = goal
        const go = () => {
          clearPlayWait()
          aligningStart = false
          void a.play().catch(() => {})
          void b.play().catch(() => {})
          schedule()
        }
        onSeekReady = go
        a.addEventListener('seeked', go, { once: true })
        playWait = window.setTimeout(go, 150)
      } else {
        void a.play().catch(() => {})
        schedule()
      }
    }
    const pause = () => {
      if (aligningStart) return
      cancelSchedule()
      clearPlayWait()
      a.pause()
      a.playbackRate = effSpeed
      setPlay(false)
      sync(true)
    }
    const onSeeked = () => sync(true)
    a.onloadedmetadata = () => sync(true)
    a.onloadeddata = () => sync(true)
    b.onplaying = start
    b.onpause = pause
    b.onseeked = onSeeked
    sync(true)
    return () => {
      cancelSchedule()
      clearPlayWait()
      a.onloadedmetadata = a.onloadeddata = b.onplaying = b.onpause = b.onseeked = null
      a.pause()
      b.pause()
    }
  }, [result, afterUrl, effSpeed, hasBeforeRef])

  function scale(n: number) {
    setZoom(clamp(n, 1, 8))
    setPos({ x: 0, y: 0 })
  }
  useEffect(() => {
    const el = frameRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      setZoom((prev) => clamp(e.deltaY < 0 ? prev * 2 : prev / 2, 1, 8))
      setPos({ x: 0, y: 0 })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])
  const style: CSSProperties = { transform: `translate(${pos.x}px,${pos.y}px) scale(${zoom})` }
  const original = hasBeforeRef ? 'Original (matched)' : source.proxy ? 'Playback copy' : 'Original'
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
            <span
              className={'qualityBadge ' + qualityTone}
              title={
                `Measured with ${result.quality.metric}` +
                (result.quality.captioned ? ' · Includes burned-in captions, which lower the raw score' : '')
              }
            >
              Quality <strong>{result.quality.score}/100</strong>
              {result.quality.captioned ? ' *' : ''}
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
          ref={frameRef}
          className="compareFrame"
          style={
            {
              aspectRatio: effOutW / effOutH,
              '--ratio': effOutW / effOutH,
              cursor: zoom > 1 ? 'grab' : 'default',
            } as CSSProperties
          }
          onPointerDown={(e) => {
            if (zoom <= 1) return
            const rect = e.currentTarget.getBoundingClientRect()
            const dx = (rect.width * (zoom - 1)) / 2,
              dy = (rect.height * (zoom - 1)) / 2
            const startX = e.clientX
            const startY = e.clientY
            const origin = pos
            const move = (m: PointerEvent) =>
              setPos({
                x: clamp(origin.x + m.clientX - startX, -dx, dx),
                y: clamp(origin.y + m.clientY - startY, -dy, dy),
              })
            const stop = () => {
              window.removeEventListener('pointermove', move)
              window.removeEventListener('pointerup', stop)
              window.removeEventListener('pointercancel', stop)
            }
            window.addEventListener('pointermove', move)
            window.addEventListener('pointerup', stop)
            window.addEventListener('pointercancel', stop)
          }}
        >
          <div className="layer" style={style}>
            <video src={afterUrl} ref={right} muted={mute} loop={isGif} autoPlay={isGif} onError={playable} />
          </div>
          <div className="layer beforeLayer">
            <div className="layer" style={style}>
              <video
                src={beforeSrc}
                muted
                ref={left}
                style={
                  hasBeforeRef
                    ? { width: '100%', height: '100%', left: 0, top: 0 }
                    : {
                        width: (100 * source.width) / effCrop.w + '%',
                        height: (100 * source.height) / effCrop.h + '%',
                        left: (-100 * effCrop.x) / effCrop.w + '%',
                        top: (-100 * effCrop.y) / effCrop.h + '%',
                      }
                }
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
                e.stopPropagation()
                setIntro(false)
                setSplit(clamp(split + (e.key === 'ArrowLeft' ? -5 : 5), 2, 98))
              }}
              onDoubleClick={() => setSplit(50)}
              onPointerDown={(e) => {
                e.stopPropagation()
                const parent = e.currentTarget.parentElement!
                const move = (m: PointerEvent) => {
                  const rect = parent.getBoundingClientRect()
                  setSplit(clamp(((m.clientX - rect.left) * 100) / rect.width, 2, 98))
                }
                const stop = () => {
                  window.removeEventListener('pointermove', move)
                  window.removeEventListener('pointerup', stop)
                  window.removeEventListener('pointercancel', stop)
                }
                window.addEventListener('pointermove', move)
                window.addEventListener('pointerup', stop)
                window.addEventListener('pointercancel', stop)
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
              {hasBeforeRef && result.beforeWidth && result.beforeHeight
                ? ` · ${result.beforeWidth} × ${result.beforeHeight}`
                : original === 'Original'
                  ? ` · ${source.width} × ${source.height}`
                  : ''}
            </span>
          </div>
        )}
        {shown < 100 && (
          <div className="comparisonLabel after">
            <b>After</b>
            <span>
              Compressed · {codecs[result.codec].label} · {effOutW} × {effOutH}
            </span>
          </div>
        )}
      </div>
      <div className="playbar">
        <button title="Previous frame (←)" onClick={() => stepFrame(-1)}>
          <ChevronLeft />
        </button>
        <button
          title={play ? 'Pause' : 'Play'}
          onClick={() => (play ? right.current?.pause() : void right.current?.play())}
        >
          {play ? <Pause /> : <Play />}
        </button>
        <button title="Next frame (→)" onClick={() => stepFrame(1)}>
          <ChevronRight />
        </button>
        <input
          type="range"
          aria-label="Preview time"
          min={0}
          max={result.duration}
          value={at}
          step={1 / effFrameRate}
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
        {result.quality
          ? ` · ${result.quality.metric} ${result.quality.score}/100${result.quality.captioned ? ' (*includes captions)' : ''}`
          : ''}
        {isGif || afterUrl !== result.url ? ' · After shown as a high-quality H.264 copy' : ''} ·{' '}
        {zoom > 1 ? 'Drag to pan.' : 'Scroll to zoom.'} {comparing ? 'Drag the divider to compare. ' : ''}Hold{' '}
        <kbd>B</kbd> for Before.
        {hasBeforeRef
          ? ' Before matched to preview timeline.'
          : original !== 'Original'
            ? ' Before uses a playback copy.'
            : ''}
      </p>
    </Modal>
  )
}

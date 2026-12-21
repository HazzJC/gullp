import { useEffect, useLayoutEffect, useRef, type CSSProperties } from 'react'
import { flushSync } from 'react-dom'
import './motion.css'

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

// Animate a change of scene (landing and editor) or a closing dialog. The update always runs, even
// when the browser skips the animation.
let current: ViewTransition | undefined
export function morph(kind: 'scene' | 'dialog', update: () => void) {
  if (calm() || !document.startViewTransition || document.hidden) return update()
  const root = document.documentElement
  root.dataset.morph = kind
  const transition = document.startViewTransition(() => flushSync(update))
  const done = () => {
    if (current === transition) delete root.dataset.morph
  }
  current = transition
  transition.ready.catch(() => {})
  transition.finished.then(done, done)
}

// A number that rolls to its new value. It writes straight to the page, so it never re-renders React.
export function Count({
  value,
  from,
  format,
  duration = 380,
  delay = 0,
}: {
  value: number
  from?: number
  format: (n: number) => string
  duration?: number
  delay?: number
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const shown = useRef(from ?? value)
  const latest = useRef(format)
  latest.current = format
  useLayoutEffect(() => {
    const el = ref.current!
    const start = shown.current
    const paint = (n: number) => {
      shown.current = n
      el.textContent = latest.current(n)
    }
    if (start === value || calm() || !Number.isFinite(value - start)) return paint(value)
    paint(start)
    const began = performance.now() + delay
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, Math.max(0, (now - began) / duration))
      paint(t === 1 ? value : start + (value - start) * (1 - (1 - t) ** 4))
      if (t < 1) frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [value])
  // A new unit, such as MiB, changes the text without changing the number.
  useLayoutEffect(() => {
    ref.current!.textContent = latest.current(shown.current)
  })
  return <span ref={ref} className="count" />
}

// FFmpeg reports in steps. Glide between them so the bar always moves, and estimate the time left.
export function useGlide(value: number) {
  const bar = useRef<HTMLDivElement>(null)
  const percent = useRef<HTMLElement>(null)
  const left = useRef<HTMLElement>(null)
  const goal = useRef(value)
  const origin = useRef({ value, at: performance.now() })
  if (value < goal.current - 0.02) origin.current = { value, at: performance.now() }
  goal.current = value
  useEffect(() => {
    let frame: number
    let shown = goal.current
    let before = performance.now()
    let wrote = 0
    function step(now: number) {
      const passed = Math.min(100, now - before)
      before = now
      // A new stage starts from the beginning again, so jump back instead of draining the bar.
      if (goal.current < shown - 0.02 || calm()) shown = goal.current
      else shown += (goal.current - shown) * (1 - Math.exp(-passed / 140))
      if (goal.current - shown < 0.0005) shown = goal.current
      bar.current?.style.setProperty('--p', shown.toFixed(4))
      if (percent.current) percent.current.textContent = Math.round(shown * 100) + '%'
      if (left.current && now - wrote > 500) {
        const { value: base, at } = origin.current
        const gained = goal.current - base
        const elapsed = now - at
        const remaining = gained > 0 ? (elapsed * (1 - goal.current)) / gained / 1000 : Infinity
        const useful = elapsed > 900 && gained > 0.04 && remaining < 86400
        left.current.textContent = !useful
          ? ''
          : remaining < 1.5
            ? 'Almost done'
            : remaining < 90
              ? `About ${Math.ceil(remaining)}s left`
              : `About ${Math.round(remaining / 60)} min left`
        wrote = now
      }
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [])
  return { bar, percent, left }
}

// Rings and droplets where a file lands on the water.
export type SplashPoint = { id: number; x: number; y: number }
export function Splash({ x, y, done }: SplashPoint & { done: () => void }) {
  useEffect(() => {
    const timer = setTimeout(done, 950)
    return () => clearTimeout(timer)
  }, [])
  return (
    <span className="dropSplash" style={{ left: x, top: y }} aria-hidden>
      <b />
      <b />
      <b />
      {Array.from({ length: 11 }, (_, i) => (
        <i
          key={i}
          style={
            {
              '--x': Math.round(Math.sin((i - 5) * 0.29) * (72 + (i % 3) * 26)) + 'px',
              '--y': -Math.round(Math.cos((i - 5) * 0.29) * (84 + (i % 4) * 21)) + 'px',
              '--wait': (i % 3) * 25 + 'ms',
            } as CSSProperties
          }
        />
      ))}
    </span>
  )
}

export function Confetti() {
  return (
    <span className="shower" aria-hidden>
      {Array.from({ length: 34 }, (_, i) => (
        <i
          key={i}
          style={
            {
              '--left': ((i * 61) % 100) + '%',
              '--sway': ((i * 37) % 90) - 45 + 'px',
              '--turn': 260 + ((i * 83) % 420) + 'deg',
              '--wait': ((i * 47) % 420) + 'ms',
              '--fall': 1500 + ((i * 131) % 900) + 'ms',
            } as CSSProperties
          }
        />
      ))}
    </span>
  )
}

// The original squeezed down to the size of the export.
export function Shrink({ from, to, format }: { from: number; to: number; format: (n: number) => string }) {
  const ratio = Math.min(1, to / from)
  const times = from / to
  return (
    <div className="shrink" style={{ '--ratio': ratio } as CSSProperties}>
      <div className="shrinkTrack">
        <i />
      </div>
      <div className="shrinkText">
        <s>{format(from)}</s>
        <strong>
          {times >= 2
            ? `${+times.toFixed(times < 10 ? 1 : 0)}× smaller`
            : `${Math.round(100 - ratio * 100)}% smaller`}
        </strong>
        <b>
          <Count from={from} value={to} format={format} duration={1050} delay={260} />
        </b>
      </div>
    </div>
  )
}

import { useRef, type CSSProperties } from 'react'
import { clamp, resolutionStops } from '../desktop/plan.mjs'

type Shape = { floor: number; ceiling: number; aspect: number; outputW: number; outputH: number }

// A slider with evenly spaced notches at the usual sizes, in the clip's own shape. Sizes between two
// notches are still there, and dragging near a notch lands exactly on it.
export function Resolution({ shape, change }: { shape: Shape; change: (height: number) => void }) {
  const { floor, ceiling, outputW, outputH } = shape
  const stops = resolutionStops(shape)
  const dragging = useRef(false)
  // The track runs from the smallest allowed size through each notch.
  const marks = stops[0].height > floor ? [floor, ...stops.map((s) => s.height)] : stops.map((s) => s.height)
  const last = marks.length - 1
  const place = (height: number) => {
    const i = clamp(marks.findIndex((m) => m >= height) - 1, 0, Math.max(0, last - 1))
    return last ? i + (height - marks[i]) / (marks[i + 1] - marks[i]) : 0
  }
  const heightAt = (at: number) => {
    const near = Math.round(at)
    if (dragging.current && Math.abs(at - near) < 0.12) return marks[near]
    const i = clamp(Math.floor(at), 0, last - 1)
    return Math.round((marks[i] + (marks[i + 1] - marks[i]) * (at - i)) / 2) * 2
  }
  const short = Math.min(outputW, outputH)
  const size = short === 2160 ? '4K' : short + 'p'
  return (
    <div className="resolution">
      <label>
        Resolution <strong title={`${outputW} × ${outputH}`}>{size}</strong>
        <input
          aria-label="Resolution"
          aria-valuetext={`${size}, ${outputW} by ${outputH}`}
          type="range"
          min={0}
          max={last}
          step="any"
          disabled={!last}
          value={place(outputH)}
          onPointerDown={() => (dragging.current = true)}
          onPointerUp={() => (dragging.current = false)}
          onPointerCancel={() => (dragging.current = false)}
          onChange={(e) => change(heightAt(+e.target.value))}
          onKeyDown={(e) => {
            const way = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]
            if (!way) return
            e.preventDefault()
            // Arrows go from notch to notch. Shift makes the smallest possible change.
            const next = e.shiftKey
              ? clamp(outputH + way * 2, floor, ceiling)
              : way > 0
                ? marks.find((m) => m > outputH)
                : marks.filter((m) => m < outputH).pop()
            if (next && next !== outputH) change(next)
          }}
        />
      </label>
      <div className="notches">
        {stops.map((stop) => (
          <button
            key={stop.height}
            type="button"
            className={stop.height === outputH ? 'on' : ''}
            aria-pressed={stop.height === outputH}
            style={{ '--at': last ? place(stop.height) / last : 0 } as CSSProperties}
            title={`${stop.width} × ${stop.height}${stop.original ? ' (original size)' : ''}`}
            onClick={() => change(stop.height)}
          >
            {stop.label}
          </button>
        ))}
      </div>
    </div>
  )
}

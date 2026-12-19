import type { CSSProperties } from 'react'
import { Play } from 'lucide-react'
import './crew.css'

type Job = 'snip' | 'press' | 'wave' | 'sleep' | 'shine' | 'scan' | 'fly'
const speed = { snip: 1.25, press: 1.92, wave: 4.4, sleep: 3.6, shine: 1.85, scan: 2.75, fly: 1.12 }

// The transparent sheets are rendered in Blender. Only the visible frames are painted.
export function Worker({ job, flip = false }: { job: Job; flip?: boolean }) {
  return (
    <span
      aria-hidden
      className={`worker ${job} ${flip ? 'flip' : ''}`}
      style={
        {
          '--cycle': speed[job] + 's',
          backgroundImage: `url("./crew/${job}.webp")`,
        } as CSSProperties
      }
    />
  )
}

export function Sparks() {
  return (
    <span className="sparks" aria-hidden>
      <i />
      <i />
      <i />
      <i />
    </span>
  )
}

export function HomeCrew({ drag }: { drag: boolean }) {
  return (
    <div className="homeCrew" aria-hidden>
      <span className="crewLeft">
        <Worker job={drag ? 'fly' : 'snip'} />
      </span>
      <span className="crewMiddle">
        <Worker job={drag ? 'wave' : 'press'} />
      </span>
      <span className="crewRight">
        <Worker flip job={drag ? 'fly' : 'scan'} />
      </span>
    </div>
  )
}

export function Burst() {
  return (
    <span className="burst" aria-hidden>
      {Array.from({ length: 16 }, (_, i) => (
        <i
          key={i}
          style={
            {
              '--angle': i * 22.5 + 'deg',
              '--length': 65 + (i % 3) * 21 + 'px',
              '--wait': (i % 4) * 50 + 'ms',
            } as CSSProperties
          }
        />
      ))}
    </span>
  )
}

export function Success() {
  return (
    <div className="successCrew" aria-hidden>
      <Burst />
      <Worker job="wave" />
      <Sparks />
    </div>
  )
}

export function Workshop({ job, compact = false }: { job: Job; compact?: boolean }) {
  return (
    <div className={`workshop ${compact ? 'compact' : ''} doing-${job}`} aria-hidden>
      <div className="belt">
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
        <i />
      </div>
      <div className="cargo">
        {[0, 1, 2].map((n) => (
          <span key={n}>
            <Play fill="currentColor" />
          </span>
        ))}
      </div>
      {!compact && (
        <div className="helper">
          <Worker job={job === 'scan' ? 'snip' : 'scan'} />
        </div>
      )}
      <div className="operator" key={job}>
        <Worker job={job} />
      </div>
      <Sparks />
      {job === 'scan' && <i className="scanBeam" />}
      {!compact && (
        <div className="polisher">
          <Worker job={job === 'shine' ? 'wave' : 'shine'} flip />
        </div>
      )}
    </div>
  )
}

export function Processing({
  label,
  value,
  detail,
  cancel,
}: {
  label: string
  value: number
  detail?: string
  cancel: () => void
}) {
  const job = /motion|Checking|Looking|Getting/.test(label)
    ? 'scan'
    : /Compressing|size/.test(label)
      ? 'press'
      : 'shine'
  return (
    <div className="progress">
      <Workshop job={job} />
      <div className="progressRow">
        <span>{detail || 'Working locally'}</span>
        <strong>{Math.round(value * 100)}%</strong>
      </div>
      <progress aria-label={label} max={1} value={value} />
      <button className="secondary" onClick={cancel}>
        Cancel
      </button>
    </div>
  )
}

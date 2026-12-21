import { memo, type CSSProperties } from 'react'
import { Music, Music2, Play } from 'lucide-react'
import { useGlide, Confetti } from './motion'
import './crew.css'
import './workshop.css'

const speed = {
  snip: 1.25,
  press: 1.92,
  wave: 4.4,
  sleep: 3.6,
  shine: 1.85,
  scan: 2.75,
  fly: 1.12,
  listen: 1.48,
  cheer: 2.4,
  deliver: 1.24,
}
type Job = keyof typeof speed
type Task = Exclude<Job, 'wave' | 'sleep' | 'fly'>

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
        {drag ? (
          <Worker job="deliver" />
        ) : (
          <>
            <Worker job="press" />
            <Impact />
          </>
        )}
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

function Impact() {
  return (
    <span className="impact" style={{ animationDuration: speed.press + 's' }}>
      <i />
      <i />
    </span>
  )
}

function Landmark({ job }: { job: Task }) {
  if (job === 'snip') {
    return (
      <g className="fairground" transform="translate(57 66)">
        <path d="M-18 40 0 0 18 40" fill="none" stroke="#79566b" strokeWidth="5" />
        <circle r="31" fill="none" stroke="#a35553" strokeWidth="2" />
        <g className="ferrisWheel">
          {Array.from({ length: 8 }, (_, i) => (
            <g key={i} transform={`rotate(${i * 45})`}>
              <path d="M0 0V-31" stroke="#875976" />
              <circle cy="-31" r="5.6" fill={i % 2 ? '#ffea92' : '#dc5948'} />
            </g>
          ))}
        </g>
        <circle r="6" fill="#fff5cc" />
      </g>
    )
  }
  if (job === 'shine') {
    return (
      <g className="palms">
        {['translate(64 48)', 'translate(25 69) scale(-.72 .72)', 'translate(379 72) scale(-.64 .64)'].map(
          (transform) => (
            <g key={transform} transform={transform}>
              <path fill="#896049" d="M-26 59Q-21 15 0 0Q-15 23-16 59Z" />
              <g className="fronds">
                <path fill="#238873" d="M0 0Q-24-23-40 7L-17 0 -25 4 0 3Q35-2 38 14Q35-12 0 0Z" />
                <path fill="#39aa75" d="M0 3Q-7-24-25-22L-14-8ZM0 0Q17-31 35-14L20-11 24-10Z" />
                <path fill="#246f65" d="M0 0Q-23 1-30 25L-12 10 -16 19ZM0 0Q26 2 23 27L13 15 15 12Z" />
              </g>
            </g>
          )
        )}
      </g>
    )
  }
  if (job === 'listen') {
    return (
      <>
        {[-1, 1].map((side) => (
          <g key={side} transform={`translate(${side === 1 ? 0 : 420} 0) scale(${side} 1)`}>
            <path fill="#204960" d="M0 36 24 79 16 76 33 104H0ZM42 60 57 87 51 85 63 107H23L34 85 29 87Z" />
            <path d="M-4 18Q86 62 195-8" stroke="#324463" strokeWidth="2" fill="none" />
            {[28, 36, 37, 34, 27, 15].map((y, i) => (
              <g key={i} transform={`translate(${12 + i * 28} ${y})`}>
                <circle className="bulb" r="11" fill="#fff7aa" style={{ animationDelay: -i * 0.38 + 's' }} />
                <circle r="4.5" fill={i % 2 ? '#ff9452' : '#fff8a8'} />
              </g>
            ))}
          </g>
        ))}
      </>
    )
  }
  return (
    <g className="miniLight">
      <path fill="#fff2cd" d="M48 69h12l4 35H44Z" />
      <path fill="#ed643d" d="M47 79h14l1 8H46ZM45 95h18v6H45ZM44 60l10-8 10 8Z" />
      <path fill="#244960" d="M47 60h14v8h3v3H44v-3h3Z" />
      <path fill="#ffdd87" d="M50 62h8v5h-8Z" />
    </g>
  )
}

function Backdrop({ job }: { job: Task }) {
  if (job === 'deliver') {
    return (
      <svg className="backdrop" viewBox="0 0 420 180" preserveAspectRatio="none">
        <path
          className="highCloud"
          d="M-10 95 32 53 63 49 88 71 133 78 202 120 268 94 311 98 362 49 436 28V188H-10Z"
        />
        <g className="cloudBank">
          <path d="M0 117 38 106 89 131 162 145 212 127 245 127 266 139 306 129 348 84 396 72 437 99 521 124 580 130V180H0Z" />
          <path opacity=".6" d="M74 46 114 33 163 32 246 38ZM332 60 360 53 476 50Z" />
        </g>
      </svg>
    )
  }
  return (
    <svg className="backdrop" viewBox="0 0 420 180" preserveAspectRatio="none">
      <g className="miniClouds" fill="#fffdf1">
        <path d="M-30 48 4 31 33 36 52 23 78 26 96 42 117 47ZM97 57l31-9 22 4 14 5Z" />
        <path d="M294 69 318 57 336 60 353 49 381 46 412 57 448 70ZM256 76l115-4-35 6Z" />
      </g>
      <path
        className="hillsFar"
        d="M0 71 42 80 73 96 105 90 173 119H0ZM242 119 298 92 330 95 401 65 420 71V119Z"
      />
      <path
        className="hillsNear"
        d="M0 81 41 91 59 105 90 108 132 119H0ZM298 119 347 99 364 101 420 74V119Z"
      />
      <Landmark job={job} />
      <path className="cliff" d="M0 90 29 98 68 99 88 114 108 125H0ZM349 121 383 110 402 89 420 87V121Z" />
      <path
        className="miniWake"
        fill="#e6fffe"
        d="M-17 130 97 128 45 133ZM82 139l86-6-51 7ZM317 125l94 4-56 2ZM271 156l93-8-34 7ZM20 165l112-7-47 6Z"
      />
      {job === 'cheer' &&
        [-1, 1].map((side) => (
          <g key={side} transform={`translate(${side === 1 ? 0 : 420} 0) scale(${side} 1)`}>
            <path d="M0 10Q78 53 164-2" stroke="#375875" strokeWidth="2" fill="none" />
            {['#ff7053', '#ffcf4e', '#16bca8', '#ff7053', '#ffcf4e', '#16bca8'].map((fill, i) => (
              <g
                key={i}
                transform={`translate(${i * 25 + 11} ${[15, 24, 28, 28, 23, 14][i]}) rotate(${23 - i * 10})`}
              >
                <path
                  className="flag"
                  style={{ animationDelay: -i * 0.21 + 's' }}
                  fill={fill}
                  d="M-10 0H10L0 22Z"
                />
              </g>
            ))}
          </g>
        ))}
    </svg>
  )
}

function Conveyor() {
  return (
    <>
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
    </>
  )
}

function Activity({ job }: { job: Task }) {
  switch (job) {
    case 'press':
      return <Impact />
    case 'cheer':
      return (
        <>
          <Burst />
          <Sparks />
        </>
      )
    case 'deliver':
      return (
        <span className="wind">
          <i />
          <i />
          <i />
        </span>
      )
    case 'shine':
      return (
        <>
          <span className="bubbles">
            <i />
            <i />
            <i />
            <i />
            <i />
          </span>
          <Sparks />
        </>
      )
    case 'scan':
      return (
        <span className="viewfinder">
          <Play fill="currentColor" />
          <i />
        </span>
      )
    case 'snip':
      return (
        <span className="trimmings">
          <i />
          <i />
          <i />
        </span>
      )
    case 'listen':
      return (
        <>
          <Music />
          <Music2 />
          {['left', 'right'].map((side) => (
            <span key={side} className={`soundBars ${side}`}>
              {[28, 58, 85, 48, 100, 66, 38, 57, 24].map((height, i) => (
                <i key={i} style={{ height: height + '%', animationDelay: -i * 0.27 + 's' }} />
              ))}
            </span>
          ))}
        </>
      )
  }
}

// Progress and playback update frequently, while the scene changes only between tasks.
export const Workshop = memo(function Workshop({
  job,
  compact = false,
  success = false,
}: {
  job: Task
  compact?: boolean
  success?: boolean
}) {
  return (
    <div
      className={`workshop doing-${job} ${compact ? 'compact' : ''} ${success ? 'successCrew' : ''}`}
      aria-hidden
    >
      <Backdrop job={job} />
      {job === 'press' ? (
        <>
          <Conveyor />
          {!compact && (
            <>
              <div className="helper">
                <Worker job="scan" />
              </div>
              <div className="polisher">
                <Worker job="shine" flip />
              </div>
            </>
          )}
        </>
      ) : (
        job !== 'deliver' && <div className="jetty" />
      )}
      <div className="operator" key={job}>
        <Worker job={job} />
        <Activity job={job} />
      </div>
    </div>
  )
})

export function Success({ saved }: { saved: boolean }) {
  return (
    <>
      <Workshop success job={saved ? 'deliver' : 'cheer'} />
      {!saved && <Confetti />}
    </>
  )
}

function processingJob(label: string): Task {
  if (/download|keeping the original/i.test(label)) return 'deliver'
  if (/speech|loud moments/i.test(label)) return 'listen'
  if (/split/i.test(label)) return 'snip'
  if (/motion|checking|looking|getting|measuring|playback/i.test(label)) return 'scan'
  if (/compressing|size|spare space/i.test(label)) return 'press'
  return 'shine'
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
  const { bar, percent, left } = useGlide(value)
  return (
    <div className="progress">
      <Workshop job={processingJob(label)} />
      <div className="progressRow">
        <span>{detail || 'Working locally'}</span>
        <strong ref={percent} className="count" />
      </div>
      <div className="flight" ref={bar}>
        <div className="flightTrack">
          <div className="flightWater" />
        </div>
        <div className="flightGull">
          <Worker job="fly" />
        </div>
        <progress aria-label={label} max={1} value={value} />
      </div>
      <small className="timeLeft" ref={left} />
      <button className="secondary" onClick={cancel}>
        Cancel
      </button>
    </div>
  )
}

import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { Workshop } from '../../src/Crew'

const root = createRoot(document.getElementById('root')!)
let loop = 0
let parts: { animation: Animation; start: number; span: number }[] = []

Object.assign(window, {
  // Show one of the app's scenes and stop its clocks.
  async show(job: 'press' | 'deliver' | 'cheer', seconds: number) {
    flushSync(() => root.render(<Workshop key={job} job={job} success={job === 'cheer'} />))
    loop = seconds * 1000
    await Promise.all(
      [...document.querySelectorAll<HTMLElement>('.worker')].map((worker) => {
        const image = new Image()
        image.src = getComputedStyle(worker).backgroundImage.slice(5, -2)
        return image.decode()
      })
    )
    parts = []
    for (const animation of document.getAnimations()) {
      const { duration, delay = 0, iterations, direction } = animation.effect!.getComputedTiming()
      animation.pause()
      if (iterations !== Infinity) {
        animation.finish()
        continue
      }
      // Nudge every period so that a whole number of them fits the loop, which then has no seam.
      const period = Number(duration) * (direction === 'alternate' ? 2 : 1)
      const turns = Math.max(1, Math.round(loop / period))
      parts.push({ animation, start: Math.max(0, delay), span: turns * period })
    }
  },
  step(phase: number) {
    for (const { animation, start, span } of parts) animation.currentTime = start + phase * span
  },
})

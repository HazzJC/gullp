;(function () {
  const root = document.documentElement
  const themeBtn = document.getElementById('theme-toggle')
  const stored = localStorage.getItem('gullp-docs-theme')
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches

  function setTheme(dark) {
    if (dark) root.setAttribute('data-theme', 'dark')
    else root.removeAttribute('data-theme')
    if (themeBtn) {
      themeBtn.setAttribute('aria-pressed', String(dark))
      themeBtn.title = dark ? 'Switch to Day harbour' : 'Switch to Night harbour'
    }
    updateTourImage()
  }

  // Interactive Day/Night hero split slider
  const split = document.getElementById('harbour-split')
  const handle = document.getElementById('split-handle')
  let dragging = false

  function setPos(pct) {
    const clamped = Math.max(4, Math.min(96, pct))
    split.style.setProperty('--pos', clamped + '%')
    handle.setAttribute('aria-valuenow', String(Math.round(clamped)))
  }

  function updateFromClientX(clientX) {
    const rect = split.getBoundingClientRect()
    const pct = ((clientX - rect.left) / rect.width) * 100
    setPos(pct)
  }

  if (split && handle) {
    split.addEventListener('pointerdown', (e) => {
      dragging = true
      split.setPointerCapture(e.pointerId)
      updateFromClientX(e.clientX)
    })
    split.addEventListener('pointermove', (e) => {
      if (dragging) updateFromClientX(e.clientX)
    })
    split.addEventListener('pointerup', () => {
      dragging = false
    })
    handle.addEventListener('keydown', (e) => {
      const cur = Number(handle.getAttribute('aria-valuenow') || 52)
      if (e.key === 'ArrowLeft') setPos(cur - 5)
      else if (e.key === 'ArrowRight') setPos(cur + 5)
      else if (e.key === 'Home') setPos(10)
      else if (e.key === 'End') setPos(90)
    })
  }

  // Tabbed screen tour
  const tourData = {
    editor: {
      day: 'media/editor-day.png',
      night: 'media/editor-night.png',
      alt: 'Gullp! video editor with timeline handles and live size estimate',
      title: 'Simple timeline with live size estimate',
      desc: 'Trim the start and end, cut out up to 15 middle sections, or spot quiet and loud parts automatically while watching the estimated file size update live.',
      bullets: [
        'Start cut and End cut with full undo and redo (Ctrl+Z / Ctrl+Shift+Z)',
        'Find downtime spots silence or frozen video; Find highlights jumps to loud moments',
        'Pick OBS audio tracks, adjust volume, even out loudness, and add Auto captions',
      ],
    },
    compare: {
      day: 'media/compare-night.png',
      night: 'media/compare-night.png',
      alt: 'Gullp! before and after comparison slider with quality score',
      title: 'See how it looks before exporting',
      desc: 'Preview creates a short 3, 5, 10, or 15 second test clip so you can check sharpness and quality before compressing the whole video.',
      bullets: [
        'Drag the Before/After divider or hold B to peek at the original',
        'Zoom in up to 8× and drag around to check small text and details',
        'Shows a simple 0 to 100 quality score alongside the active encoder',
      ],
    },
    export: {
      day: 'media/export-ready.png',
      night: 'media/export-ready.png',
      alt: 'Gullp! Ready to share card with drag-into-Discord and clipboard copy',
      title: 'Straight into Discord in one move',
      desc: 'Every finished video is checked against your chosen limit and automatically retried slightly smaller if it ever comes out too big.',
      bullets: [
        'Drag the finished file card directly into any Discord channel or DM',
        'Click Copy to clipboard and paste with Ctrl+V, or save it to a folder',
        'Split longer clips into multiple Discord-sized parts automatically',
      ],
    },
    harbour: {
      day: 'media/harbour-day.png',
      night: 'media/harbour-night.png',
      alt: 'Gullp! coastal harbour welcome screen with animated seagull crew',
      title: 'Coastal harbour, day or night',
      desc: 'Drop any video onto the shore, open a file with Ctrl+O, or click Try a sample to test compression right away.',
      bullets: [
        'One-click presets for 10 MB, 50 MB, 500 MB, or any custom size',
        'Clips inbox watches your recordings folder for new captures',
        'Follows your system reduced-motion setting automatically',
      ],
    },
  }

  let activeTab = 'editor'
  const tourImg = document.getElementById('tour-img')
  const tourTitle = document.getElementById('tour-title')
  const tourDesc = document.getElementById('tour-desc')
  const tourBullets = document.getElementById('tour-bullets')
  const tabs = document.querySelectorAll('.tour-tab')

  function updateTourImage() {
    const item = tourData[activeTab]
    if (!item || !tourImg) return
    const dark = root.getAttribute('data-theme') === 'dark'
    tourImg.src = dark ? item.night : item.day
    tourImg.alt = item.alt
  }

  function selectTab(key) {
    const item = tourData[key]
    if (!item) return
    activeTab = key
    tabs.forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === key)))
    updateTourImage()
    tourTitle.textContent = item.title
    tourDesc.textContent = item.desc
    tourBullets.innerHTML = item.bullets.map((b) => '<li>' + b + '</li>').join('')
  }

  tabs.forEach((btn) => btn.addEventListener('click', () => selectTab(btn.dataset.tab)))

  // Copy build commands
  const copyBtn = document.getElementById('copy-build')
  const buildCode = document.getElementById('build-code')
  if (copyBtn && buildCode) {
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(buildCode.textContent.trim())
        copyBtn.textContent = 'Copied'
        setTimeout(() => (copyBtn.textContent = 'Copy'), 1600)
      } catch {
        copyBtn.textContent = 'Copy failed'
      }
    })
  }

  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      const next = root.getAttribute('data-theme') !== 'dark'
      localStorage.setItem('gullp-docs-theme', next ? 'dark' : 'light')
      setTheme(next)
    })
  }

  setTheme(stored ? stored === 'dark' : prefersDark)
  selectTab('editor')
})()

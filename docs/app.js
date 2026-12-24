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
      day: 'media/editor-day.webp',
      night: 'media/editor-night.webp',
      alt: 'Gullp! video editor with timeline handles and live size estimate',
      title: 'Simple timeline with live size estimate',
      desc: 'Trim the start and end, cut out up to 50 middle sections, or spot quiet and loud parts automatically while watching the estimated file size update live.',
      bullets: [
        'Start cut and End cut with full undo and redo (Ctrl+Z / Ctrl+Shift+Z)',
        'Find downtime spots silence or frozen video; Find highlights jumps to loud moments',
        'Presets, quality mode, speeds from 0.5× to 4×, fades, audio track mixing and Auto captions',
      ],
    },
    captions: {
      day: 'media/captions.webp',
      night: 'media/captions.webp',
      alt: 'Gullp! captions with a colour for each person talking',
      title: "Captions that know who's talking",
      desc: 'Gullp! writes captions on your computer, tells up to eight people apart and gives each one a colour.',
      bullets: [
        'Your own lines are labelled "You" when your mic has its own track',
        'Fix words, rename people or change who said it',
        'Captions stay in place when you trim, cut or change the speed',
      ],
    },
    compare: {
      day: 'media/compare-night.webp',
      night: 'media/compare-night.webp',
      alt: 'Gullp! before and after comparison slider with quality score',
      title: 'See how it looks before exporting',
      desc: 'Preview creates a short 3, 5, 10, or 15 second test clip so you can check sharpness and quality before compressing the whole video.',
      bullets: [
        'Before is frame-matched to the preview, so it stays in sync through cuts and speed changes',
        'Drag the divider, hold B to peek at the original, or step frame by frame with the arrow keys',
        'Zoom in up to 8× and check the 0 to 100 quality score, which counts only compression',
      ],
    },
    export: {
      day: 'media/export-ready.webp',
      night: 'media/export-ready.webp',
      alt: 'Gullp! Ready to share card with drag-into-Discord and clipboard copy',
      title: 'Straight into Discord in one move',
      desc: 'Every finished video is checked against your chosen limit and automatically retried slightly smaller if it ever comes out too big.',
      bullets: [
        'Drag the finished file card directly into any Discord channel or DM',
        'Click Copy to clipboard and paste with Ctrl+V, or save it to a folder',
        'Split longer clips into Discord-sized parts, or batch compress several videos at once',
      ],
    },
    harbour: {
      day: 'media/harbour-day.webp',
      night: 'media/harbour-night.webp',
      alt: 'Gullp! coastal harbour welcome screen with animated seagull crew',
      title: 'Coastal harbour, day or night',
      desc: 'Drop any video onto the shore, open a file with Ctrl+O, or click Try a sample to test compression right away.',
      bullets: [
        'One-click presets for 20 MB, 50 MB, 1000 MB, or any custom size',
        'Clips inbox watches your recording folders; compress one new clip or all of them',
        'Crabs, skipping fish, aurora nights and a seagull crew, with reduced motion respected',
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

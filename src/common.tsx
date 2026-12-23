import { useEffect, useRef, type ReactNode } from 'react'
import { CheckCircle2, X } from 'lucide-react'
import { morph } from './motion'

export function Modal({
  title,
  children,
  close,
  wide = false,
}: {
  title: string
  children: ReactNode
  close?: () => void
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  const leave = close && (() => morph('dialog', close))
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : ''}
      onCancel={(e) => {
        e.preventDefault()
        leave?.()
      }}
      aria-label={title}
    >
      <div className="dialogTop">
        <h2>{title}</h2>
        {close && (
          <button type="button" className="icon" title="Close" onClick={leave}>
            <X />
          </button>
        )}
      </div>
      {children}
    </dialog>
  )
}

export function Confirm({
  title,
  message,
  action,
  keep = 'Keep editing',
  close,
  confirm,
}: {
  title: string
  message: string
  action: string
  keep?: string
  close: () => void
  confirm: () => void
}) {
  return (
    <Modal title={title} close={close}>
      <p className="note">{message}</p>
      <div className="confirmActions">
        <button className="secondary" onClick={close} autoFocus>
          {keep}
        </button>
        <button className="primary" onClick={confirm}>
          {action}
        </button>
      </div>
    </Modal>
  )
}

export type Notice = { id: number; message: string; undo?: () => void }
export function Toast({ notice, done }: { notice: Notice; done: () => void }) {
  useEffect(() => {
    const timer = setTimeout(done, 6000)
    return () => clearTimeout(timer)
  }, [notice.id])
  return (
    <div className="toast" role="status">
      {notice.message}
      {notice.undo && (
        <button
          onClick={() => {
            notice.undo?.()
            done()
          }}
        >
          Undo
        </button>
      )}
    </div>
  )
}

// What Discord accepts per upload on each plan.
const discordLimits: [number, string][] = [
  [20, 'Discord Free'],
  [50, 'Nitro Basic'],
  [1000, 'Nitro'],
]
export function Targets({
  value,
  change,
  mini = false,
  useMiB = false,
}: {
  value: number
  change: (n: number) => void
  mini?: boolean
  useMiB?: boolean
}) {
  const unit = useMiB ? 'MiB' : 'MB'
  const custom = !discordLimits.some(([size]) => size === value)
  const input = useRef<HTMLInputElement>(null)
  // Undo, redo and restored preferences also change the field outside typing.
  useEffect(() => {
    if (input.current && document.activeElement !== input.current) {
      input.current.value = custom && value ? String(value) : ''
    }
  }, [custom, value])
  return (
    <div className={'targets ' + (mini ? 'mini' : '')}>
      <div className="targetTitle">
        <div>
          <h2>Target size</h2>
          {!mini && <small>Choose a limit for Discord</small>}
        </div>
      </div>
      <div className="presetRow">
        {discordLimits.map(([n, plan]) => (
          <button
            key={n}
            className={'preset ' + (value === n ? 'active' : '')}
            aria-pressed={value === n}
            onClick={() => {
              change(n)
              if (input.current) input.current.value = ''
            }}
          >
            <span>
              {n} {unit}
            </span>
            {!mini && <small>{plan}</small>}
            {!mini && value === n && <CheckCircle2 size={19} />}
          </button>
        ))}
        <label className={'preset custom ' + (custom ? 'active' : '')}>
          <input
            ref={input}
            type="number"
            min=".1"
            step=".1"
            max="100000"
            placeholder="Custom"
            title={`Custom size in ${unit}`}
            aria-label={`Custom size in ${unit}`}
            defaultValue={custom ? value : ''}
            onChange={(e) => {
              const raw = e.target.value.trim()
              if (!raw) return
              const parsed = Number(raw)
              if (Number.isFinite(parsed) && parsed > 0) change(parsed)
            }}
          />
          <span>{unit}</span>
        </label>
      </div>
    </div>
  )
}

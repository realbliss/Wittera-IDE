import { type ButtonHTMLAttributes, type ReactNode, useEffect, useRef, useState } from 'react'
import {
  Braces,
  ChevronRight,
  File,
  FileText,
  GitMerge,
  X,
  Search,
  Code,
  Hash,
  Settings2,
} from 'lucide-react'
import { ext, lookup, nameOf, type Hit, type Notify } from './core'

export function Mark({ size = 25 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 36" fill="currentColor" aria-hidden>
      <path d="M0 5H7.4L13 22.8L17.4 9H23L27.4 22.8L33 5H40L31 31H24L20 19L16 31H9Z" />
    </svg>
  )
}
export function Icon({
  title,
  children,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={'icon ' + className} title={title} aria-label={title} {...rest}>
      {children}
    </button>
  )
}
export function FIcon({ path }: { path: string }) {
  const kind = ext(path)
  if (kind === 'ts' || kind === 'js' || kind === 'mjs' || kind === 'jsx' || kind === 'tsx')
    return <b className={'lang-icon ' + kind}>{kind.includes('ts') ? 'TS' : 'JS'}</b>
  if (kind === 'json')
    return (
      <Braces
        size={15}
        strokeWidth={2.2}
        color={nameOf(path) === 'tsconfig.json' ? 'var(--text)' : 'var(--text)'}
      />
    )
  if (kind === 'md') return <span className="md-icon">M↓</span>
  if (kind === 'gitignore') return <GitMerge size={14} color="var(--text)" />
  if (kind === 'py') return <b className="lang-icon py">Py</b>
  if (kind === 'rs') return <Settings2 color="var(--text)" size={15} />
  if (kind === 'html') return <Code size={15} color="var(--text)" />
  if (kind === 'css') return <Hash size={15} color="var(--text)" />
  if (kind === 'txt') return <FileText size={14} />
  return <File size={14} color="var(--text)" />
}
export function Modal({
  title,
  close,
  children,
  wide = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  wide?: boolean
}) {
  return (
    <div
      className="shade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div
        role="dialog"
        aria-label={title}
        className={'modal ' + (wide ? 'wide' : '')}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            close()
          }
        }}
      >
        <div className="modalHead">
          <h2>{title}</h2>
          <Icon title="Закрыть" onClick={close}>
            <X />
          </Icon>
        </div>
        {children}
      </div>
    </div>
  )
}
export function useLookup(root: string, q: string, names: boolean, notify: Notify) {
  const [results, set] = useState<Hit[]>([])
  useEffect(() => {
    let live = true
    set([])
    if (!root || (!q.trim() && !names)) return
    const t = setTimeout(
      () =>
        lookup(root, q, names)
          .then((r) => live && set(r))
          .catch((e) => live && notify(String(e))),
      names ? 80 : 280,
    )
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [q, root, names])
  return results
}
export function Picker({
  root,
  pick,
  title,
  close,
  notify,
  projectMap,
}: {
  root: string
  pick: (path: string) => void
  title: string
  close: () => void
  notify: Notify
  projectMap?: () => void
}) {
  const [q, set] = useState(''),
    [active, select] = useState(0)
  const files = useLookup(root, q, true, notify)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => ref.current?.children[active]?.scrollIntoView({ block: 'nearest' }), [active])
  return (
    <Modal title={title} close={close}>
      <div className="field search">
        <Search size={16} />
        <input
          autoFocus
          placeholder="Введите имя файла…"
          value={q}
          onChange={(e) => {
            set(e.target.value)
            select(0)
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') select(Math.min(active + 1, Math.max(0, files.length - 1)))
            if (e.key === 'ArrowUp') select(Math.max(0, active - 1))
            if (e.key === 'Enter' && files[active]) pick(files[active].path)
          }}
        />
        <kbd>Esc</kbd>
      </div>
      {projectMap && (
        <button className="profile" onClick={projectMap}>
          <Braces size={16} />
          Структура проекта<small>Только пути · до 200 файлов</small>
        </button>
      )}
      <div className="pickList" ref={ref}>
        {files.map((f, i) => (
          <button key={f.path} className={active === i ? 'sel' : ''} onClick={() => pick(f.path)}>
            <FIcon path={f.path} />
            {nameOf(f.path)}
            <small>{f.path}</small>
            <ChevronRight size={14} />
          </button>
        ))}
        {!files.length && <p className="hint">Нет подходящих файлов</p>}
      </div>
    </Modal>
  )
}

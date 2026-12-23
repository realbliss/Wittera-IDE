import { mac, terminalName, shortcut } from './platform'
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { Channel } from '@tauri-apps/api/core'
import {
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Folder,
  FolderOpen,
  RefreshCw,
  FilePlus2,
  Search,
  PanelBottom,
  Trash2,
  Square,
  Terminal as Cmd,
  X,
  GitBranch,
} from 'lucide-react'
import { nameOf, call, type Entry, type Open, type Notify } from './core'
import { FIcon, Icon, useLookup } from './ui'

type TreeProps = {
  root: string
  path: string
  depth: number
  open: Open
  active: string
  version: number
  notify: Notify
  expanded: string[]
  toggle: (path: string) => void
}
function Tree(props: TreeProps) {
  const { root, path, depth, open, active, version, notify, expanded, toggle } = props
  const [files, list] = useState<Entry[]>([])
  useEffect(() => {
    let live = true
    if (root)
      call<Entry[]>('listing', { root, path })
        .then((f) => live && list(f))
        .catch((e) => live && notify(String(e)))
    return () => {
      live = false
    }
  }, [root, path, version])
  return (
    <>
      {files.map(({ path: p, dir }) => {
        const show = expanded.includes(p)
        return (
          <div key={p}>
            <button
              title={p}
              style={{ paddingLeft: 10 + depth * 15 + (dir ? 0 : 16) }}
              className={'treeItem ' + (active === p ? 'sel' : '')}
              onClick={() => (dir ? toggle(p) : open(p))}
            >
              {dir ? (
                <>
                  <span className="twisty">
                    {show ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </span>
                  {show ? <FolderOpen className="folder" /> : <Folder className="folder" />}
                </>
              ) : (
                <FIcon path={p} />
              )}
              <span>{nameOf(p)}</span>
            </button>
            {dir && show && <Tree {...props} path={p} depth={depth + 1} />}
          </div>
        )
      })}
    </>
  )
}
export type Side = 'files' | 'search' | 'git' | ''
export function Explorer({
  root,
  open,
  active,
  version,
  notify,
  side,
  refresh,
  add,
  choose,
  git,
  branch,
}: {
  root: string
  open: Open
  active: string
  version: number
  notify: Notify
  side: Side
  refresh: () => void
  add: () => void
  choose: () => void
  git: string[]
  branch: string
}) {
  const [expanded, expand] = useState(['', 'src'])
  const [q, set] = useState('')
  const hits = useLookup(root, q, false, notify)
  function toggle(p: string) {
    expand((old) => (old.includes(p) ? old.filter((x) => x !== p) : [...old, p]))
  }
  useEffect(() => {
    if (active)
      expand((old) => [
        ...new Set([
          ...old,
          '',
          ...active
            .split('/')
            .slice(0, -1)
            .map((_, i) =>
              active
                .split('/')
                .slice(0, i + 1)
                .join('/'),
            ),
        ]),
      ])
  }, [active])
  return (
    <section className="explorer" style={{ display: side ? 'flex' : 'none' }}>
      <div className="panelHead">
        <b>{{ files: 'Проводник', search: 'Поиск', git: 'Изменения', '': '' }[side]}</b>
        <span className="space" />
        {side === 'files' && (
          <>
            <Icon title={shortcut('Новый файл · Ctrl+N')} onClick={add}>
              <FilePlus2 />
            </Icon>
            <Icon title={shortcut('Открыть папку · Ctrl+O')} onClick={choose}>
              <FolderOpen />
            </Icon>
          </>
        )}
        {side !== 'search' && (
          <Icon title="Обновить" onClick={refresh}>
            <RefreshCw />
          </Icon>
        )}
      </div>
      <div className="sideBody">
        {side === 'files' && (
          <>
            <button className="treeRoot" onClick={() => toggle('')} title={root}>
              {expanded.includes('') ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              <span>{nameOf(root)}</span>
            </button>
            {expanded.includes('') && (
              <Tree {...{ root, open, active, version, notify, expanded, toggle }} depth={0} path="" />
            )}
          </>
        )}
        {side === 'search' && (
          <>
            <div className="field search">
              <Search size={14} />
              <input
                autoFocus
                value={q}
                placeholder="Поиск по проекту"
                onChange={(e) => set(e.target.value)}
              />
            </div>
            {q && (
              <p className="hint">
                Совпадения · {hits.length}
                {hits.length === 200 ? '+' : ''}
              </p>
            )}
            {hits.map((f) => (
              <button
                className="searchHit"
                key={f.path + ':' + f.line}
                title={f.path}
                onClick={() => open(f.path, f.line)}
              >
                <span>
                  <FIcon path={f.path} />
                  {nameOf(f.path)} · {f.line}
                </span>
                <small>{f.preview}</small>
              </button>
            ))}
          </>
        )}
        {side === 'git' && (
          <>
            <p className="hint">
              {branch ? (
                <>
                  <GitBranch size={13} /> {branch} ·{' '}
                  {git.length ? git.length + ' изменений' : 'Нет изменений'}
                </>
              ) : (
                'Репозиторий Git не найден'
              )}
            </p>
            {git.map((s) => (
              <button key={s} title={s.slice(3)} className="treeItem" onClick={() => open(s.slice(3))}>
                <strong className="accent">{s.slice(0, 2)}</strong>
                <FIcon path={s.slice(3)} />
                <span>{s.slice(3)}</span>
              </button>
            ))}
          </>
        )}
      </div>
      <button className="openFolder" title={root} onClick={choose}>
        <FolderOpen size={16} />
        Открыть папку<kbd>{shortcut('Ctrl O')}</kbd>
      </button>
    </section>
  )
}

export type ConsoleHandle = { run: (cmd: string) => void; focus: () => void }
export function Terminal({
  root,
  terminal,
  close,
  running,
  busy,
  logs,
  refresh,
  big,
  toggle,
}: {
  root: string
  terminal: Ref<ConsoleHandle>
  close: () => void
  running: (v: boolean) => void
  busy: boolean
  logs: string[]
  refresh: () => void
  big: boolean
  toggle: () => void
}) {
  const [output, print] = useState(''),
    [input, set] = useState(''),
    [log, logView] = useState(false)
  const ref = useRef<HTMLInputElement>(null),
    view = useRef<HTMLDivElement>(null)
  const history = useRef<string[]>([]),
    index = useRef(0),
    working = useRef(false)
  function focus() {
    logView(false)
    requestAnimationFrame(() => ref.current?.focus())
  }
  useImperativeHandle(terminal, () => ({ run, focus }))
  useEffect(() => {
    if (view.current) view.current.scrollTop = view.current.scrollHeight
  }, [output, log, logs, busy])
  async function run(command: string) {
    if (!command.trim() || working.current) return
    set('')
    logView(false)
    history.current.push(command)
    index.current = history.current.length
    if (/^(cls|clear)$/i.test(command.trim())) {
      print('')
      return
    }
    const onOutput = new Channel<string>()
    onOutput.onmessage = (s) => print((v) => (v + s).slice(-200000))
    working.current = true
    running(true)
    print((v) => v + (mac ? '' : 'PS ') + nameOf(root) + (mac ? ' % ' : ' > ') + command + '\n')
    try {
      const code = await call<number>('execute', { root, command, onOutput })
      if (code) print((v) => v + '\nКод выхода · ' + code + '\n')
    } catch (e) {
      print((v) => v + String(e) + '\n')
    } finally {
      working.current = false
      running(false)
      refresh()
      focus()
    }
  }
  return (
    <section className="terminal">
      <div className="panelHead">
        <button className={!log ? 'under' : ''} onClick={focus}>
          Терминал
        </button>
        <button className={log ? 'under' : ''} onClick={() => logView(true)}>
          Вывод
        </button>
        <span className="space" />
        {!log && (
          <span className="shellName">
            <Cmd size={14} />
            {terminalName}
          </span>
        )}
        {busy && !log && (
          <Icon title="Остановить команду" onClick={() => call('stop_shell')}>
            <Square />
          </Icon>
        )}
        {!log && (
          <Icon title="Очистить" onClick={() => print('')}>
            <Trash2 />
          </Icon>
        )}
        <Icon title={big ? 'Восстановить' : 'Развернуть'} onClick={toggle}>
          {big ? <PanelBottom /> : <ChevronUp />}
        </Icon>
        <Icon title="Закрыть панель" onClick={close}>
          <X />
        </Icon>
      </div>
      <div
        className="terminalView"
        ref={view}
        onClick={() => {
          if (!log && !window.getSelection()?.toString()) ref.current?.focus()
        }}
      >
        {log ? (
          <pre>{logs.join('\n')}</pre>
        ) : (
          <>
            <pre>{output}</pre>
            {!busy ? (
              <div className="prompt" title={root}>
                {!mac && <span>PS</span>} <b>{nameOf(root)}</b> <span>❯</span>
                <input
                  ref={ref}
                  aria-label={'Команда ' + terminalName}
                  value={input}
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(e) => set(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') run(input)
                    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                      e.preventDefault()
                      index.current = Math.max(
                        0,
                        Math.min(history.current.length, index.current + (e.key === 'ArrowUp' ? -1 : 1)),
                      )
                      set(history.current[index.current] || '')
                    }
                    if (e.ctrlKey && e.code === 'KeyL') {
                      e.preventDefault()
                      print('')
                    }
                  }}
                />
              </div>
            ) : (
              <span className="accent">Выполняется…</span>
            )}
          </>
        )}
      </div>
    </section>
  )
}

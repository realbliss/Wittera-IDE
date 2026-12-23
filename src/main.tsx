import { useEffect, useRef, useState, type MouseEvent, type CSSProperties } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Github,
  Moon,
  Sun,
  ChevronRight,
  Files,
  FolderOpen,
  GitBranch,
  KeyRound,
  Minus,
  PanelBottom,
  PanelLeft,
  PanelRight,
  Play,
  Plus,
  Save,
  Search,
  Settings,
  Square,
  SquareTerminal,
  X,
  WrapText,
  FilePlus2,
  CodeXml,
  ChevronLeft,
  Copy,
  Folder,
} from 'lucide-react'
import { EditorView } from '@codemirror/view'
import { undo, redo, selectAll } from '@codemirror/commands'
import { openSearchPanel } from '@codemirror/search'
import '@fontsource-variable/inter'
import '@fontsource/jetbrains-mono/400.css'
import './styles.css'
import './desktop.css'
import './design.css'
import { DesignMenu, currentDesign, designs, Outline, type Design } from './Design'
import { Monogram } from './Monogram'
import { GitHub } from './GitHub'
import {
  call,
  dirty,
  format,
  language,
  nameOf,
  normalize,
  read,
  runner,
  win,
  write,
  type Doc,
  type Profile,
} from './core'
import { FIcon, Icon, Mark, Modal, Picker } from './ui'
import { Editor, type Cursor } from './Editor'
import { Agent } from './Agent'
import { Connections } from './Connections'
import { Explorer, Terminal, type Side, type ConsoleHandle } from './Panels'

type Action = { name: string; key?: string; run: () => void }
const pref = (key: string, value: number) => Number(localStorage.getItem(key)) || value
function App() {
  const [design, setDesign] = useState<Design>(currentDesign)
  function changeDesign(next: Design) {
    dropdown('')
    if (next === design) return
    setDesign(next)
    localStorage.setItem('design', next)
    if (next === 'focus') {
      panel('')
      if (!busy) terminal(false)
    } else {
      panel('files')
      terminal(true)
    }
    agent(true)
    maxPanel(false)
  }
  const [night, darken] = useState(localStorage.getItem('theme') === 'night')
  useEffect(() => {
    const theme = night ? 'night' : 'mist'
    document.documentElement.dataset.theme = theme
    localStorage.setItem('theme', theme)
  }, [night])

  const [root, project] = useState(''),
    [docs, tabs] = useState<Doc[]>([]),
    [active, activate] = useState('')
  const [position, cursor] = useState<Cursor>({ line: 1, col: 1, selected: '' })
  const [side, panel] = useState<Side>(design === 'focus' ? '' : 'files'),
    [right, agent] = useState(true),
    [bottom, terminal] = useState(design !== 'focus'),
    [big, maxPanel] = useState(false)
  const [modal, dialog] = useState(''),
    [menu, dropdown] = useState(''),
    [request, ask] = useState<Action>()
  const [version, tick] = useState(0),
    [git, status] = useState<string[]>([]),
    [path, newPath] = useState('')
  const [message, toast] = useState(''),
    [logs, record] = useState<string[]>([])
  const [width, left] = useState(pref('sidebar', Math.min(254, Math.max(207, window.innerWidth * 0.17))))
  const [chatWidth, resize] = useState(
    pref('chat', Math.min(426, Math.max(328, window.innerWidth * 0.277))),
  )
  const [height, up] = useState(pref('terminal', Math.round(window.innerHeight * 0.196)))
  const [font, change] = useState(pref('font', 14)),
    [wrap, wrapLines] = useState(localStorage.getItem('wrap') === 'true')
  const [busy, working] = useState(false),
    [generating, generation] = useState(false)
  const [maximized, maximize] = useState(false)
  const [profiles, connections] = useState<Profile[]>([]),
    [profileId, select] = useState(localStorage.getItem('model') || '')
  const [session, reset] = useState(0)
  const profile = profiles.find((p) => p.id === profileId) || profiles[0]
  const doc = docs.find((d) => d.path === active),
    command = runner(active)
  const views = useRef(new Map<string, EditorView>()),
    shell = useRef<ConsoleHandle>(null),
    timer = useRef(0)
  const histories = useRef<string[]>([]),
    step = useRef(-1),
    exiting = useRef(false),
    loaded = useRef('')
  const ref = useRef({ docs, busy, generating })
  ref.current = { docs, busy, generating }
  const branch = git[0]?.replace(/^## (No commits yet on )?/, '').split('...')[0] || ''
  const refresh = () => tick((n) => n + 1)
  const log = (s: string) =>
    record((l) => [...l.slice(-199), new Date().toLocaleTimeString('ru-RU') + '  ' + s])
  function notify(s: string) {
    toast(s)
    log(s)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => toast(''), 4200)
  }
  function close() {
    dialog('')
    dropdown('')
    ask(undefined)
  }
  function requestQuit() {
    const quit = async () => {
      if (exiting.current) return
      exiting.current = true
      try {
        await win.destroy()
      } catch (e) {
        exiting.current = false
        notify('Не удалось закрыть окно · ' + String(e))
      }
    }
    const current = ref.current
    if (current.docs.some(dirty) || current.busy || current.generating) {
      askDiscard(quit, 'Есть несохранённые изменения или активные задачи. Закрыть Wittera?')
    } else quit()
  }
  function askDiscard(run: () => void, name = 'Есть несохранённые файлы. Продолжить без сохранения?') {
    ask({ name, run })
  }
  function remember(path: string) {
    if (histories.current[step.current] !== path) {
      histories.current = histories.current
        .slice(0, step.current + 1)
        .concat(path)
        .slice(-100)
      step.current = histories.current.length - 1
    }
  }
  function focus(p: string, line?: number) {
    requestAnimationFrame(() => {
      const view = views.current.get(p)
      if (!view) return
      view.focus()
      if (line) {
        const pos = view.state.doc.line(Math.min(view.state.doc.lines, line)).from
        view.dispatch({ selection: { anchor: pos }, scrollIntoView: true })
      }
      document.querySelector('.tab.current')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    })
  }
  async function open(path: string, line?: number, navigate = true) {
    if (!path) return
    try {
      if (!docs.some((d) => d.path === path)) {
        const saved = await read(root, path)
        if (loaded.current !== root) return
        tabs((old) =>
          old.some((d) => d.path === path) ? old : [...old, { path, text: normalize(saved), saved }],
        )
      }
      if (navigate) remember(path)
      activate(path)
      focus(path, line)
    } catch (e) {
      notify(String(e))
    }
  }
  function move(n: number) {
    const p = histories.current[step.current + n]
    if (p) {
      step.current += n
      open(p, undefined, false)
    }
  }
  function remove(d: Doc) {
    const run = () => {
      const rest = docs.filter((x) => x.path !== d.path)
      tabs(rest)
      if (active === d.path) {
        const next = rest[Math.max(0, docs.indexOf(d) - 1)]?.path || ''
        activate(next)
        if (next) focus(next)
      }
    }
    if (dirty(d)) askDiscard(run, 'Закрыть ' + nameOf(d.path) + ' без сохранения?')
    else run()
  }
  async function save(d = doc) {
    if (!d) return false
    if (!dirty(d)) return true
    try {
      const data = format(d.text, d.saved)
      await write(root, d.path, data, d.saved)
      tabs((old) => old.map((x) => (x.path === d.path ? { ...x, saved: data } : x)))
      log('Сохранено · ' + d.path)
      refresh()
      return true
    } catch (e) {
      notify(String(e))
      return false
    }
  }
  async function start(dir: string) {
    loaded.current = dir
    project(dir)
    tabs([])
    activate('')
    status([])
    histories.current = []
    step.current = -1
    reset((v) => v + 1)
    panel(currentDesign() === 'focus' ? '' : 'files')
    record([])
    log('Открыт проект · ' + dir)
    refresh()
    const paths =
      nameOf(dir) === 'nova-agent' ? ['src/agent.ts', 'src/index.ts', 'README.md'] : ['README.md']
    const initial: Doc[] = []
    for (const p of paths) {
      try {
        const saved = await read(dir, p)
        initial.push({ path: p, text: normalize(saved), saved })
      } catch {}
    }
    if (loaded.current !== dir) return
    tabs(initial)
    if (initial[0]) {
      remember(initial[0].path)
      activate(initial[0].path)
    }
  }
  function choose() {
    if (busy || generating) {
      notify('Сначала остановите команду или запрос модели')
      return
    }
    const run = () =>
      call<string | null>('choose')
        .then((p) => {
          if (p) return start(p)
        })
        .catch((e) => notify(String(e)))
    if (docs.some(dirty)) askDiscard(run)
    else run()
  }
  function newFile() {
    newPath('')
    dialog('new')
  }
  async function create() {
    const file = path.trim().replaceAll('\\', '/')
    if (!file) return
    try {
      await write(root, file, '', null)
      close()
      refresh()
      await open(file)
    } catch (e) {
      notify(String(e))
    }
  }
  function applied(path: string, saved: string) {
    const v = views.current.get(path)
    if (v) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: normalize(saved) } })
    const next = { path, saved, text: normalize(saved) }
    tabs((old) =>
      old.some((x) => x.path === path) ? old.map((x) => (x.path === path ? next : x)) : [...old, next],
    )
    remember(path)
    activate(path)
    focus(path)
    refresh()
  }
  function showConsole(on = !bottom) {
    terminal(on)
    if (on) requestAnimationFrame(() => shell.current?.focus())
  }
  async function run() {
    if (command && !busy && (await save())) {
      terminal(true)
      shell.current?.run(command)
    }
  }
  function showSide(s: Side) {
    panel(side === s ? '' : s)
    if (s === 'git') refresh()
  }
  function connect() {
    if (generating) notify('Сначала остановите генерацию')
    else dialog('connections')
  }
  function selectProfile(id: string, list = profiles) {
    const current = list.find((p) => p.id === id)
    if (
      profile &&
      (profile.id !== id || profile.endpoint !== current?.endpoint || profile.model !== current?.model)
    )
      reset((v) => v + 1)
    select(id)
    localStorage.setItem('model', id)
  }
  function adjust(e: MouseEvent, kind: 'left' | 'right' | 'up') {
    e.preventDefault()
    const drag = (event: globalThis.MouseEvent) => {
      const x = event.clientX,
        y = event.clientY
      if (kind === 'left')
        left(
          Math.min(
            window.innerWidth * 0.3,
            Math.max(
              165,
              design === 'console'
                ? window.innerWidth - x
                : (design === 'atlas' || design === 'wittera') && window.innerWidth >= 1060
                  ? x
                  : x - 49,
            ),
          ),
        )
      if (kind === 'right')
        resize(
          Math.min(
            window.innerWidth * 0.46,
            Math.max(310, design === 'console' ? x - 50 : window.innerWidth - x),
          ),
        )
      if (kind === 'up') {
        maxPanel(false)
        up(Math.max(100, Math.min(window.innerHeight * 0.65, window.innerHeight - y - 25)))
      }
    }
    document.body.style.cursor = kind === 'up' ? 'row-resize' : 'col-resize'
    window.addEventListener('mousemove', drag)
    window.addEventListener(
      'mouseup',
      () => {
        window.removeEventListener('mousemove', drag)
        document.body.style.cursor = ''
      },
      { once: true },
    )
  }
  useEffect(() => {
    async function init() {
      try {
        const dir = await call<string>('current')
        await start(dir)
        connections(await call<Profile[]>('profiles'))
      } catch (e) {
        notify(String(e))
      } finally {
        await win.show()
        maximize(await win.isMaximized())
      }
    }
    init()
    const max = win.onResized(async () => maximize(await win.isMaximized()))
    const quit = win.onCloseRequested((e) => {
      e.preventDefault()
      requestQuit()
    })
    return () => {
      max.then((f) => f())
      quit.then((f) => f())
    }
  }, [])
  useEffect(() => {
    if (!root) return
    let live = true
    call<string[]>('git_status', { root })
      .then((v) => live && status(v))
      .catch(() => live && status([]))
    return () => {
      live = false
    }
  }, [root, version])
  useEffect(() => {
    if (root) win.setTitle([active, nameOf(root), 'Wittera'].filter(Boolean).join(' — '))
  }, [root, active])
  useEffect(() => {
    for (const [k, v] of Object.entries({
      font,
      wrap,
      sidebar: width,
      chat: chatWidth,
      terminal: height,
    }))
      localStorage.setItem(k, String(v))
    views.current.forEach((v) => v.requestMeasure())
  }, [width, height, chatWidth, font, wrap])
  function edit(fn: (view: EditorView) => unknown) {
    const v = views.current.get(active)
    if (v) {
      v.focus()
      fn(v)
    }
  }
  const menus: Record<string, Action[]> = {
    Файл: [
      { name: 'Новый файл', key: 'Ctrl N', run: newFile },
      { name: 'Открыть папку…', key: 'Ctrl O', run: choose },
      { name: 'Перейти к файлу', key: 'Ctrl P', run: () => dialog('pick') },
      { name: 'Сохранить', key: 'Ctrl S', run: () => save() },
      { name: 'Сохранить всё', run: () => docs.filter(dirty).forEach((d) => save(d)) },
      { name: 'Модели и API-ключи', run: connect },
      {
        name: 'GitHub',
        run: () => {
          refresh()
          dialog('github')
        },
      },
      { name: 'Выход', key: 'Alt F4', run: requestQuit },
    ],
    Правка: [
      { name: 'Отменить', key: 'Ctrl Z', run: () => edit(undo) },
      { name: 'Повторить', key: 'Ctrl Y', run: () => edit(redo) },
      { name: 'Выделить всё', key: 'Ctrl A', run: () => edit(selectAll) },
      { name: 'Найти и заменить', key: 'Ctrl F', run: () => edit(openSearchPanel) },
      { name: 'Поиск в проекте', key: 'Ctrl Shift F', run: () => panel('search') },
    ],
    Вид: [
      { name: 'Боковая панель', key: 'Ctrl B', run: () => panel(side ? '' : 'files') },
      { name: 'Панель агента', key: 'Ctrl L', run: () => agent(!right) },
      { name: 'Терминал', key: 'Ctrl `', run: () => showConsole() },
      { name: 'Перенос строк', key: wrap ? '✓' : '', run: () => wrapLines(!wrap) },
      { name: 'Настройки', key: 'Ctrl ,', run: () => dialog('settings') },
    ],
    Терминал: [
      { name: 'Открыть терминал', run: () => showConsole(true) },
      {
        name: 'Запустить файл',
        key: 'F5',
        run: () => (command ? run() : notify('Нет команды запуска для этого типа файла')),
      },
      { name: 'Остановить команду', run: () => call('stop_shell') },
    ],
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        close()
        return
      }
      if (modal || request || document.querySelector('[role=dialog]')) return
      if (e.key === 'F5') {
        e.preventDefault()
        menus['Терминал'][1].run()
        return
      }
      if (!e.ctrlKey || e.altKey) return
      const action: Record<string, () => void> = {
        KeyS: () => save(),
        KeyN: newFile,
        KeyO: choose,
        KeyW: () => doc && remove(doc),
        KeyP: () => dialog('pick'),
        Backquote: () => showConsole(),
        KeyB: () => panel(side ? '' : 'files'),
        KeyL: () => agent(!right),
        Comma: () => dialog('settings'),
      }
      if (e.shiftKey && e.code === 'KeyF') {
        e.preventDefault()
        panel('search')
      } else if (action[e.code]) {
        e.preventDefault()
        action[e.code]()
      }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  })
  const toggleMenu = (s: string) => dropdown(menu === s ? '' : s)
  return (
    <main
      data-design={design}
      data-side={side ? 'visible' : 'hidden'}
      data-agent={right ? 'visible' : 'hidden'}
      style={
        {
          '--left': width + 'px',
          '--chat': chatWidth + 'px',
          '--term': big ? '60vh' : height + 'px',
          '--fontSize': font + 'px',
        } as CSSProperties
      }
    >
      <header data-tauri-drag-region>
        <div className="brand" data-tauri-drag-region>
          <Monogram />
          <span>Wittera</span>
        </div>
        <nav>
          {Object.keys(menus).map((k) => (
            <div key={k}>
              <button className={menu === k ? 'hover' : ''} onClick={() => toggleMenu(k)}>
                {k}
              </button>
              {menu === k && (
                <div className="menu">
                  {menus[k].map((a) => (
                    <button
                      key={a.name}
                      onClick={() => {
                        dropdown('')
                        a.run()
                      }}
                    >
                      {a.name}
                      <kbd>{a.key}</kbd>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </nav>
        <div className="finder">
          <Icon title="Назад" disabled={step.current < 1} onClick={() => move(-1)}>
            <ChevronLeft />
          </Icon>
          <Icon
            title="Вперёд"
            disabled={step.current >= histories.current.length - 1}
            onClick={() => move(1)}
          >
            <ChevronRight />
          </Icon>
          <button className="locator" title="Быстрый переход к файлу" onClick={() => dialog('pick')}>
            <Search size={14} />
            <span>{nameOf(root)}</span>
            <kbd>Ctrl P</kbd>
          </button>
        </div>
        <span className="space" data-tauri-drag-region />
        <DesignMenu
          value={design}
          toggle={() => toggleMenu('design')}
          shown={menu === 'design'}
          pick={changeDesign}
        />
        <div className="layout">
          <Icon title={night ? 'Светлая тема' : 'Ночной режим'} onClick={() => darken(!night)}>
            {night ? <Sun /> : <Moon />}
          </Icon>
          <Icon
            className={side ? 'on' : ''}
            title="Боковая панель · Ctrl+B"
            onClick={() => panel(side ? '' : 'files')}
          >
            <PanelLeft />
          </Icon>
          <Icon className={bottom ? 'on' : ''} title="Терминал" onClick={() => showConsole()}>
            <PanelBottom />
          </Icon>
          <Icon className={right ? 'on' : ''} title="Агент · Ctrl+L" onClick={() => agent(!right)}>
            <PanelRight />
          </Icon>
        </div>
        <div className="windows">
          <Icon title="Свернуть" onClick={() => win.minimize()}>
            <Minus />
          </Icon>
          <Icon title="Размер окна" onClick={() => win.toggleMaximize()}>
            {maximized ? <Copy /> : <Square />}
          </Icon>
          <Icon title="Закрыть" onClick={requestQuit}>
            <X />
          </Icon>
        </div>
      </header>
      {menu && <div className="backdrop" onClick={() => dropdown('')} />}
      <div className="workspace">
        <aside className="rail">
          <Icon
            title="Проводник"
            className={side === 'files' ? 'active' : ''}
            onClick={() => showSide('files')}
          >
            <Files />
          </Icon>
          <Icon
            title="Поиск · Ctrl+Shift+F"
            className={side === 'search' ? 'active' : ''}
            onClick={() => showSide('search')}
          >
            <Search />
          </Icon>
          <Icon
            title="GitHub"
            onClick={() => {
              refresh()
              dialog('github')
            }}
          >
            <Github />
          </Icon>
          <Icon title="Git" className={side === 'git' ? 'active' : ''} onClick={() => showSide('git')}>
            <GitBranch />
          </Icon>
          <Icon title="Терминал" onClick={() => showConsole()}>
            <SquareTerminal />
          </Icon>
          <span className="space" />
          <Icon title="Модели и API-ключи" onClick={connect}>
            <KeyRound />
          </Icon>
          <Icon title="Настройки · Ctrl+," onClick={() => dialog('settings')}>
            <Settings />
          </Icon>
        </aside>
        <Explorer
          key={root}
          {...{ root, open, active, version, notify, side, refresh, choose, branch }}
          add={newFile}
          git={git.slice(1)}
        />
        {side && <div className="sash filesSash" onMouseDown={(e) => adjust(e, 'left')} />}
        <div className="center">
          {doc ? (
            <>
              <div className="tabBar">
                <div className="tabScroll" onWheel={(e) => (e.currentTarget.scrollLeft += e.deltaY)}>
                  {docs.map((d) => (
                    <div
                      key={d.path}
                      className={'tab ' + (d === doc ? 'current' : '')}
                      title={d.path}
                      onClick={() => open(d.path)}
                      onMouseDown={(e) => {
                        if (e.button === 1) remove(d)
                      }}
                    >
                      <FIcon path={d.path} />
                      <span>{nameOf(d.path)}</span>
                      <Icon
                        title="Закрыть файл"
                        className={dirty(d) ? 'changed' : ''}
                        onClick={(e) => {
                          e.stopPropagation()
                          remove(d)
                        }}
                      >
                        <X />
                      </Icon>
                    </div>
                  ))}
                  <Icon title="Новый файл · Ctrl+N" onClick={newFile}>
                    <Plus />
                  </Icon>
                </div>
                <div className="editActions">
                  {command && (
                    <Icon
                      className="run"
                      title={'Запустить · ' + command + ' (F5)'}
                      disabled={busy}
                      onClick={run}
                    >
                      <Play />
                    </Icon>
                  )}
                  <Icon title="Сохранить · Ctrl+S" disabled={!dirty(doc)} onClick={() => save()}>
                    <Save />
                  </Icon>
                  <Icon
                    title="Перенос строк"
                    className={wrap ? 'accent' : ''}
                    onClick={() => wrapLines(!wrap)}
                  >
                    <WrapText />
                  </Icon>
                </div>
              </div>
              <div className="crumbs">
                {active.split('/').map((p, i, all) => (
                  <span key={i}>
                    {i > 0 && <ChevronRight size={13} />}
                    {i === all.length - 1 ? <FIcon path={p} /> : null}
                    {p}
                  </span>
                ))}
              </div>
              <div className="codeFrame">
                <div className="code">
                  {docs.map((d) => (
                    <Editor
                      key={root + d.path}
                      doc={d}
                      active={doc === d}
                      wrap={wrap}
                      register={(v) => (v ? views.current.set(d.path, v) : views.current.delete(d.path))}
                      update={(text) =>
                        tabs((old) => old.map((x) => (x.path === d.path ? { ...x, text } : x)))
                      }
                      cursor={cursor}
                    />
                  ))}
                </div>
                {design === 'focus' && (
                  <Outline doc={doc} line={position.line} jump={(line) => focus(active, line)} />
                )}
              </div>
            </>
          ) : (
            <div className="empty">
              <Mark size={65} />
              <h1>Wittera</h1>
              <button onClick={choose}>
                <FolderOpen />
                Открыть папку<kbd>Ctrl O</kbd>
              </button>
              <button onClick={newFile}>
                <FilePlus2 />
                Новый файл<kbd>Ctrl N</kbd>
              </button>
              <button onClick={() => dialog('pick')}>
                <Search />
                Найти файл<kbd>Ctrl P</kbd>
              </button>
            </div>
          )}
          {bottom && <div className="sash horizontal" onMouseDown={(e) => adjust(e, 'up')} />}
          <div style={{ display: bottom ? 'flex' : 'none' }} className="termWrap">
            <Terminal
              key={root}
              {...{ root, busy, logs, refresh, big }}
              running={working}
              close={() => terminal(false)}
              toggle={() => maxPanel(!big)}
              terminal={shell}
            />
          </div>
        </div>
        {right && <div className="sash agentSash" onMouseDown={(e) => adjust(e, 'right')} />}
        <div className="agentWrap" style={{ display: right ? 'flex' : 'none' }}>
          <Agent
            design={design}
            jump={(line) => focus(active, line)}
            key={session}
            {...{ root, doc, docs, profiles, profile, connect, notify, applied }}
            selection={doc ? position.selected : ''}
            running={generation}
            select={(id) => selectProfile(id)}
            hide={() => agent(false)}
          />
        </div>
      </div>
      <footer>
        <button title="Открыть проект" onClick={choose}>
          <Folder size={13} />
          {nameOf(root)}
        </button>
        {branch && (
          <button onClick={() => showSide('git')}>
            <GitBranch size={13} />
            {branch}
          </button>
        )}
        <button onClick={() => showConsole()}>
          <SquareTerminal size={14} />
          {busy ? 'Выполняется' : 'PowerShell'}
        </button>
        <span className="space" />
        {doc && (
          <>
            <span>
              Стр {position.line}, стлб {position.col}
            </span>
            <span>UTF-8</span>
            <span>{doc.saved.includes('\r\n') ? 'CRLF' : 'LF'}</span>
            <span>
              <CodeXml size={14} />
              {language(active)}
            </span>
          </>
        )}
        <button onClick={() => agent(!right)} className="accent">
          <Mark size={14} />
          Агент
        </button>
      </footer>
      {modal === 'github' && (
        <GitHub
          {...{ root, branch, close, refresh }}
          git={git.slice(1)}
          blocked={busy || generating || docs.some(dirty)}
          reopen={(dir) => {
            close()
            start(dir)
          }}
        />
      )}
      {modal === 'connections' && (
        <Connections
          {...{ profiles, close }}
          current={profile}
          changed={(list, id) => {
            connections(list)
            selectProfile(id || '', list)
          }}
        />
      )}
      {modal === 'pick' && (
        <Picker
          {...{ root, notify, close }}
          title="Перейти к файлу"
          pick={(p) => {
            close()
            open(p)
          }}
        />
      )}
      {modal === 'new' && (
        <Modal title="Новый файл" close={close}>
          <div className="field">
            <FilePlus2 size={16} />
            <input
              autoFocus
              value={path}
              placeholder="src/example.ts"
              onChange={(e) => newPath(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && create()}
            />
          </div>
          <p className="hint">
            Путь относительно папки {nameOf(root)}. Недостающие папки будут созданы.
          </p>
          <div className="actions">
            <button className="primary" onClick={create}>
              Создать
            </button>
          </div>
        </Modal>
      )}
      {modal === 'settings' && (
        <Modal title="Настройки" close={close}>
          <div className="prefs">
            <label>
              Оформление
              <select value={design} onChange={(e) => changeDesign(e.target.value as Design)}>
                {designs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Ночной режим
              <input type="checkbox" checked={night} onChange={() => darken(!night)} />
            </label>
            <button
              className="secondary"
              onClick={() => {
                refresh()
                dialog('github')
              }}
            >
              <Github size={16} />
              GitHub
            </button>
            <label>
              Размер шрифта редактора{' '}
              <input
                type="range"
                min="11"
                max="22"
                value={font}
                onChange={(e) => change(+e.target.value)}
              />
              {font} px
            </label>
            <label>
              Перенос длинных строк{' '}
              <input type="checkbox" checked={wrap} onChange={(e) => wrapLines(e.target.checked)} />
            </label>
            <button className="secondary" onClick={connect}>
              <KeyRound size={15} />
              Модели и API-ключи
            </button>
            <p className="hint">Wittera · 0.2.0 · Rust + Tauri</p>
          </div>
        </Modal>
      )}
      {request && (
        <Modal title="Подтверждение" close={close}>
          <p>{request.name}</p>
          <div className="actions">
            <button className="secondary" autoFocus onClick={close}>
              Отмена
            </button>
            <button
              className="primary"
              onClick={() => {
                close()
                request.run()
              }}
            >
              Продолжить
            </button>
          </div>
        </Modal>
      )}
      {message && (
        <div className="toast" onClick={() => toast('')}>
          {message}
        </div>
      )}
    </main>
  )
}
createRoot(document.getElementById('root')!).render(<App />)

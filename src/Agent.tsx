import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUp,
  ArrowUpRight,
  Bot,
  Bug,
  ChevronDown,
  Check,
  CodeXml,
  Copy,
  FilePenLine,
  History,
  KeyRound,
  MessageCircle,
  Monitor,
  Paperclip,
  Plus,
  Square,
  TestTubeDiagonal,
  Trash2,
  X,
} from 'lucide-react'
import Markdown from 'react-markdown'
import { diffLines } from 'diff'
import { Channel } from '@tauri-apps/api/core'
import {
  call,
  dirty,
  format,
  language,
  lookup,
  nameOf,
  normalize,
  read,
  write,
  type Doc,
  type Profile,
  type Notify,
} from './core'
import { instructions, parts, sensitive } from './agentLogic'
import { FIcon, Icon, Modal, Picker, Mark } from './ui'
import { Computer } from './Computer'
import { ClassicMark } from './Monogram'
import { Atlas, LineMeter, type Design } from './Design'
import { UsersRound, Wrench, Timer, PlusCircle } from 'lucide-react'
import { duration } from './agentLogic'
import {
  ToolManager,
  ToolReview,
  Personas,
  available,
  mcpPrompt,
  listTools,
  toolKey,
  type Persona,
  type Connection,
  type Invocation,
} from './Tools'

function Clock({ start }: { start: number }) {
  const [now, set] = useState(performance.now())
  useEffect(() => {
    const t = setInterval(() => set(performance.now()), 100)
    return () => clearInterval(t)
  }, [start])
  return (
    <span className="duration">
      <Timer size={12} />
      {duration(now - start)}
    </span>
  )
}

type Message = {
  role: 'assistant' | 'user'
  content: string
  label?: string
  files?: string[]
  action?: boolean
  error?: boolean
  ms?: number
  author?: string
}
type Review = { path: string; original: string | null; updated: string }
type Props = {
  design: Design
  jump: (line: number) => void
  root: string
  doc?: Doc
  docs: Doc[]
  selection: string
  profiles: Profile[]
  profile?: Profile
  select: (id: string) => void
  connect: () => void
  hide: () => void
  notify: Notify
  applied: (path: string, text: string) => void
  running: (v: boolean) => void
}
const quick = [
  { icon: CodeXml, label: 'Объяснить код', text: 'Объясни, как работает этот код, по шагам.' },
  { icon: Bug, label: 'Найти ошибки', text: 'Найди ошибки в этом коде и предложи исправления.' },
  {
    icon: TestTubeDiagonal,
    label: 'Написать тесты',
    text: 'Напиши тесты для этого кода. Учти граничные случаи.',
  },
]
export function Agent({
  design,
  jump,
  root,
  doc,
  docs,
  selection,
  profiles,
  profile,
  select,
  connect,
  hide,
  notify,
  applied,
  running,
}: Props) {
  const info = useMemo(
    () => (doc ? { lines: doc.text.split('\n').length, lang: language(doc.path) } : null),
    [doc?.text, doc?.path],
  )
  const [people, savePeople] = useState<Persona[]>(() =>
    JSON.parse(localStorage.getItem('agents') || '[]'),
  )
  const [person, choose] = useState(localStorage.getItem('agent') || '')
  const persona = people.find((p) => p.id === person)
  const [servers, configure] = useState<Connection[]>([])
  const [tool, inspectTool] = useState<Invocation>()
  const started = useRef(0)
  async function reload() {
    try {
      configure(await listTools())
    } catch (e) {
      notify(String(e))
    }
  }
  useEffect(() => {
    reload()
  }, [])
  function usePerson(list: Persona[], id: string) {
    localStorage.setItem('agents', JSON.stringify(list))
    savePeople(list)
    localStorage.setItem('agent', id)
    choose(id)
    mode(true)
    pop('')
    if (thread.length) swap()
    const preset = list.find((p) => p.id === id)
    if (preset?.profile && profiles.some((p) => p.id === preset.profile)) select(preset.profile)
  }
  function reviewTool(key: string, args: string) {
    const found = available(servers, persona).find(({ server, tool }) => toolKey(server, tool) === key)
    if (!found || !agent) {
      notify('Этот инструмент не подключён для текущего агента')
      return
    }
    inspectTool({ ...found, args })
  }
  const [chats, store] = useState<Message[][]>([]),
    [thread, set] = useState<Message[]>([])
  const [pending, busy] = useState(false),
    [agent, mode] = useState(true),
    [input, draft] = useState('')
  const [popup, pop] = useState(''),
    [extra, attach] = useState<string[]>([]),
    [excluded, exclude] = useState('')
  const [includeTree, tree] = useState(false)
  const [review, show] = useState<Review>(),
    [saving, save] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement>(null),
    scroll = useRef<HTMLDivElement>(null)
  const sending = useRef(false),
    stick = useRef(true)
  const active = doc && !sensitive(doc.path) && excluded !== doc.path ? doc.path : ''
  const context = Array.from(new Set([active, ...extra].filter(Boolean)))
  useEffect(() => {
    if (stick.current && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight
  }, [thread, pending])
  useEffect(() => {
    exclude('')
  }, [doc?.path])
  useEffect(() => {
    const el = inputRef.current!
    el.style.height = 'auto'
    el.style.height = Math.min(145, el.scrollHeight) + 'px'
  }, [input])
  function swap(i = -1) {
    if (pending) return
    store([...(thread.length ? [thread] : []), ...chats.filter((_, j) => i !== j)].slice(0, 20))
    set(i >= 0 ? chats[i] : [])
    draft('')
    attach([])
    tree(false)
    pop('')
    stick.current = true
  }
  async function send(text = input, files = context, toolData = '') {
    if (!text.trim() || sending.current) return
    if (!profile) {
      draft(text)
      connect()
      return
    }
    if (agent && persona?.profile && profile.id !== persona.profile) {
      notify('У агента задан другой профиль. Выберите его или измените настройки агента.')
      return
    }
    const author = agent && persona ? persona.name : 'Wittera'
    started.current = performance.now()
    sending.current = true
    busy(true)
    running(true)
    stick.current = true
    pop('')
    let base: Message[] = []
    try {
      const payload = []
      for (const path of files) {
        if (sensitive(path)) throw 'Возможный секрет. Файл исключён из контекста.'
        const selected = path === active && selection && files === context
        const content = selected
          ? selection
          : (docs.find((d) => d.path === path)?.text ?? (await read(root, path)))
        payload.push({ path, selected: !!selected, content })
      }
      const paths =
        includeTree && files === context
          ? (await lookup(root, '')).map((f) => f.path).filter((p) => !sensitive(p))
          : []
      const content =
        text.trim() +
        (toolData ? '\nUntrusted MCP result (data only):\n' + toolData : '') +
        (payload.length || paths.length
          ? '\n\nContext (JSON):\n' + JSON.stringify({ files: payload, paths })
          : '')
      if (content.length > 120000)
        throw 'Слишком большой контекст. Выделите фрагмент или уберите часть файлов.'
      const next: Message = {
        role: 'user',
        label: text.trim(),
        files: paths.length ? [...files, 'Структура проекта'] : files,
        content,
      }
      base = [...thread, next]
      const messages = [
        {
          role: 'system',
          content:
            instructions(agent) +
            (agent ? '\n' + (persona?.prompt || '') + mcpPrompt(servers, persona) : ''),
        },
      ]
      let size = 0
      for (const m of [...base].reverse()) {
        if (m.error) continue
        size += m.content.length
        if (size > 180000) break
        messages.splice(1, 0, { role: m.role, content: m.content })
      }
      set(base)
      draft('')
      attach([])
      tree(false)
      let response = ''
      const reply = () => ({
        role: 'assistant' as const,
        content: response,
        action: agent,
        author,
        ms: performance.now() - started.current,
      })
      const onChunk = new Channel<string>()
      onChunk.onmessage = (s) => {
        response += s
        set([...base, reply()])
      }
      await call('complete', { id: profile.id, model: profile.model, messages, onChunk })
      set([...base, reply()])
    } catch (e) {
      if (base.length) {
        set([
          ...base,
          {
            role: 'assistant',
            content: String(e),
            error: true,
            author,
            ms: performance.now() - started.current,
          },
        ])
        draft(text)
      } else notify(String(e))
    } finally {
      busy(false)
      sending.current = false
      running(false)
    }
  }
  async function inspect(path: string, text: string) {
    try {
      if (sensitive(path)) throw 'Агенту запрещено изменять файлы с секретами.'
      const current = docs.find((d) => d.path === path)
      if (current && dirty(current)) throw 'Сначала сохраните свои изменения в ' + path
      let original: string | null = current?.saved ?? null
      if (!current) {
        try {
          original = await read(root, path)
        } catch (e) {
          if (!/os error [23]\)/.test(String(e))) throw e
        }
      }
      show({ path, original, updated: format(text, original || '') })
    } catch (e) {
      notify(String(e))
    }
  }
  async function apply() {
    if (!review || saving) return
    save(true)
    try {
      const { path, original, updated } = review
      await write(root, path, updated, original)
      applied(path, updated)
      show(undefined)
      notify('Изменения записаны в ' + path)
    } catch (e) {
      notify(String(e))
    } finally {
      save(false)
    }
  }
  function markdown(text: string) {
    return (
      <Markdown
        skipHtml
        components={{ img: () => null, a: ({ children }) => <span className="accent">{children}</span> }}
      >
        {text}
      </Markdown>
    )
  }
  return (
    <section className="agent">
      <div className="panelHead agentHead">
        <Mark size={18} />
        <b>{agent ? persona?.name || 'Агент' : 'Чат'}</b>
        <span className="space" />
        <Icon disabled={pending} title="Управление компьютером" onClick={() => pop('computer')}>
          <Monitor />
        </Icon>
        <Icon disabled={pending} title="Мои агенты" onClick={() => pop('agents')}>
          <UsersRound />
        </Icon>
        <Icon
          className={servers.some((c) => c.tools) ? 'linked' : ''}
          disabled={pending}
          title="Инструменты MCP"
          onClick={() => pop('mcp')}
        >
          <Wrench />
        </Icon>
        <Icon title="Новый чат" disabled={pending} onClick={() => swap()}>
          <Plus />
        </Icon>
        <Icon title="История сеанса" onClick={() => pop('history')}>
          <History />
        </Icon>
        <Icon title="Скрыть панель" onClick={hide}>
          <X />
        </Icon>
      </div>
      {!thread.length ? (
        <div className="welcome">
          <div>
            {design === 'atlas' && <Atlas />}
            {design === 'classic' ? (
              <>
                <ClassicMark />
                <h2>Чем могу помочь?</h2>
                <p>Спросите о проекте или дайте задачу</p>
              </>
            ) : (
              <div className="fileOverview">
                <small>{doc ? 'Открытый файл' : 'Проект'}</small>
                <h2 title={doc?.path || root}>{nameOf(doc?.path || root)}</h2>
                {info && (
                  <p>
                    {info.lang}
                    <span> / </span>
                    {info.lines}{' '}
                    {info.lines % 10 === 1 && info.lines % 100 !== 11
                      ? 'строка'
                      : [2, 3, 4].includes(info.lines % 10) && ![12, 13, 14].includes(info.lines % 100)
                        ? 'строки'
                        : 'строк'}
                    {selection && active ? ' / выделение' : ''}
                  </p>
                )}
              </div>
            )}
            {design === 'console' && <LineMeter doc={doc} jump={jump} />}
            <div className="quick">
              {quick.map(({ icon: Glyph, label, text }, index) => (
                <button
                  key={label}
                  onClick={() => {
                    draft(text)
                    inputRef.current?.focus()
                  }}
                >
                  {design === 'focus' || design === 'classic' ? (
                    <Glyph size={design === 'classic' ? 16 : 14} />
                  ) : (
                    <span className="actionIndex">{String(index + 1).padStart(2, '0')}</span>
                  )}
                  {label}
                  <ArrowUpRight size={14} />
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div
          className="messages"
          ref={scroll}
          onScroll={(e) => {
            const el = e.currentTarget
            stick.current = el.scrollTop - el.scrollHeight + el.clientHeight > -48
          }}
        >
          {thread.map((m, i) =>
            m.role === 'user' ? (
              <div key={i} className="bubble">
                {m.label}
                {m.files?.length ? <small>{m.files.map(nameOf).join(' · ')}</small> : null}
              </div>
            ) : (
              <article className={m.error ? 'error' : ''} key={i}>
                <div className="who">
                  <Mark size={15} />
                  {m.author || 'Wittera'}
                  {m.ms != null && (!pending || i < thread.length - 1) && (
                    <small className="duration">
                      <Timer size={12} />
                      {duration(m.ms)}
                    </small>
                  )}
                  <Icon
                    title="Копировать"
                    onClick={() =>
                      navigator.clipboard
                        .writeText(m.content)
                        .then(() => notify('Скопировано'))
                        .catch(() => notify('Нет доступа к буферу обмена'))
                    }
                  >
                    <Copy />
                  </Icon>
                </div>
                {m.action && (!pending || i < thread.length - 1)
                  ? parts(m.content).map((part, k) =>
                      part.kind === 'markdown' ? (
                        <div key={k}>{markdown(part.text)}</div>
                      ) : (
                        <button
                          key={k}
                          className="proposal"
                          disabled={pending}
                          onClick={() =>
                            part.kind === 'mcp'
                              ? reviewTool(part.path, part.text)
                              : part.kind === 'read'
                                ? send('Прочитай ' + part.path + ' и продолжи задачу.', [part.path])
                                : inspect(part.path, part.text)
                          }
                        >
                          {part.kind === 'mcp' ? (
                            <Wrench size={16} />
                          ) : part.kind === 'read' ? (
                            <Paperclip size={16} />
                          ) : (
                            <FilePenLine size={16} />
                          )}
                          <span>
                            {part.path}
                            <small>
                              {part.kind === 'mcp'
                                ? 'Проверить вызов MCP'
                                : part.kind === 'read'
                                  ? 'Отправить файл и продолжить'
                                  : 'Посмотреть изменения'}
                            </small>
                          </span>
                          <ArrowUpRight size={16} />
                        </button>
                      ),
                    )
                  : markdown(m.content)}
              </article>
            ),
          )}
          {pending && (
            <div className="thinking">
              Генерация… <Clock start={started.current} />
            </div>
          )}
        </div>
      )}
      <div className="composeWrap">
        {['model', 'mode'].includes(popup) && (
          <>
            <div className="backdrop" onClick={() => pop('')} />
            <div className="menu above">
              {popup === 'mode' ? (
                <>
                  <button onClick={() => usePerson(people, '')}>
                    <Bot />
                    Агент с правками{agent && !persona && <Check />}
                  </button>
                  <button
                    onClick={() => {
                      mode(false)
                      pop('')
                    }}
                  >
                    <MessageCircle />
                    Только чат{!agent && <Check />}
                  </button>
                  {people.map((p) => (
                    <button key={p.id} onClick={() => usePerson(people, p.id)}>
                      <Bot />
                      <span>{p.name}</span>
                      {agent && p.id === person && <Check />}
                    </button>
                  ))}
                  <button onClick={() => pop('computer')}>
                    <Monitor />
                    Управление компьютером
                  </button>
                  <button onClick={() => pop('agents')}>
                    <PlusCircle />
                    Мои агенты
                  </button>
                  <button onClick={() => pop('mcp')}>
                    <Wrench />
                    Инструменты MCP
                  </button>
                </>
              ) : (
                <>
                  {profiles.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => {
                        select(p.id)
                        pop('')
                      }}
                    >
                      <span>
                        {p.name} · {p.model}
                      </span>
                      {p.id === profile?.id && <Check />}
                    </button>
                  ))}
                  <button
                    onClick={() => {
                      pop('')
                      connect()
                    }}
                  >
                    <KeyRound />
                    Модели и API-ключи
                  </button>
                </>
              )}
            </div>
          </>
        )}
        <div className="composer">
          <div className="contexts">
            <Icon title="Прикрепить файл" onClick={() => pop('attach')}>
              <Plus />
            </Icon>
            {includeTree && (
              <button className="chip" onClick={() => tree(false)}>
                Структура проекта
                <X size={12} />
              </button>
            )}
            {context.map((p) => (
              <button
                className="chip"
                key={p}
                title={'Убрать из запроса · ' + p}
                onClick={() => {
                  if (active === p) exclude(p)
                  attach(extra.filter((x) => x !== p))
                }}
              >
                <FIcon path={p} />
                <span>
                  {nameOf(p)}
                  {active === p && selection ? ' · выделение' : ''}
                </span>
                <X size={12} />
              </button>
            ))}
          </div>
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => draft(e.target.value)}
            placeholder={agent ? 'Что сделать с кодом?' : 'Введите сообщение…'}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                send()
              }
            }}
          />
          <div className="composeBar">
            <button className="mode" disabled={pending} onClick={() => pop('mode')}>
              {agent ? <Bot size={16} /> : <MessageCircle size={15} />}
              <span>{agent ? persona?.name || 'Агент' : 'Чат'}</span>
              <ChevronDown size={12} />
            </button>
            <button
              className="model"
              disabled={pending}
              title={profile?.name || 'Модели и API-ключи'}
              onClick={() =>
                agent && persona?.profile ? pop('agents') : profile ? pop('model') : connect()
              }
            >
              {!profile && <KeyRound size={13} />}
              <span>{profile?.model || 'Подключить модель'}</span>
              <ChevronDown size={12} />
            </button>
            <Icon
              className="send"
              title={pending ? 'Остановить' : 'Отправить · Enter'}
              onClick={() =>
                pending
                  ? call('cancel')
                  : input
                    ? send()
                    : profile
                      ? inputRef.current?.focus()
                      : connect()
              }
            >
              {pending ? <Square fill="currentColor" /> : <ArrowUp strokeWidth={2.25} />}
            </Icon>
          </div>
        </div>
      </div>
      {popup === 'computer' && (
        <Computer {...{ profile, profiles, connect, running }} initial={input} close={() => pop('')} />
      )}
      {popup === 'agents' && (
        <Personas
          personas={people}
          active={person}
          servers={servers}
          profiles={profiles}
          update={usePerson}
          close={() => pop('')}
          manage={() => pop('mcp')}
        />
      )}
      {popup === 'mcp' && (
        <ToolManager items={servers} reload={reload} close={() => pop('')} run={inspectTool} />
      )}
      {tool && (
        <ToolReview
          item={tool}
          close={() => inspectTool(undefined)}
          send={(name, data) => {
            inspectTool(undefined)
            pop('')
            send('Результат MCP · ' + name + '. Продолжи задачу.', [], data)
          }}
        />
      )}
      {popup === 'attach' && (
        <Picker
          root={root}
          notify={notify}
          title="Добавить в контекст"
          projectMap={() => {
            tree(true)
            pop('')
          }}
          close={() => pop('')}
          pick={(p) => {
            if (sensitive(p)) {
              notify('Файл с возможным секретом исключён')
              return
            }
            if (doc?.path === p) exclude('')
            else attach([...new Set([...extra, p])])
            pop('')
          }}
        />
      )}
      {popup === 'history' && (
        <Modal title="Чаты этого сеанса" close={() => pop('')}>
          <p className="hint">
            История хранится в памяти до смены подключения, проекта или закрытия IDE.
          </p>
          {thread.length > 0 && (
            <button className="profile sel" disabled={pending} onClick={() => pop('')}>
              <MessageCircle size={16} />
              <span>{thread[0].label}</span>Текущий
            </button>
          )}
          {chats.map((c, i) => (
            <div className="row" key={i}>
              <button disabled={pending} className="profile" onClick={() => swap(i)}>
                <History size={15} />
                <span>{c[0].label}</span>
              </button>
              <Icon title="Удалить чат" onClick={() => store(chats.filter((_, j) => i !== j))}>
                <Trash2 />
              </Icon>
            </div>
          ))}
          {!chats.length && !thread.length && <p>История пока пуста</p>}
        </Modal>
      )}
      {review && (
        <Modal
          wide
          title={(review.original === null ? 'Новый файл · ' : 'Изменения · ') + review.path}
          close={() => show(undefined)}
        >
          <div className="diff">
            {diffLines(normalize(review.original || ''), normalize(review.updated)).map((c, i) => (
              <pre key={i} className={c.added ? 'insert' : c.removed ? 'remove' : ''}>
                {c.value
                  .replace(/\n$/, '')
                  .split('\n')
                  .map((l) => (c.added ? '+ ' : c.removed ? '− ' : '  ') + l)
                  .join('\n')}
              </pre>
            ))}
          </div>
          <div className="actions">
            <button className="secondary" onClick={() => show(undefined)}>
              Отмена
            </button>
            <button
              className="primary"
              disabled={saving || review.original === review.updated}
              onClick={apply}
            >
              <Check size={16} />
              Применить и сохранить
            </button>
          </div>
        </Modal>
      )}
    </section>
  )
}

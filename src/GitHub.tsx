import { useEffect, useState } from 'react'
import { Channel } from '@tauri-apps/api/core'
import {
  Github,
  GitBranch,
  GitPullRequest,
  History,
  ChevronRight,
  Minus,
  Plus,
  RefreshCw,
  LoaderCircle,
  Lock,
  ArrowDown,
  ArrowUp,
  Copy,
  ArrowLeft,
} from 'lucide-react'
import { call, nameOf, read } from './core'
import { Modal, Icon, FIcon } from './ui'

type Props = {
  root: string
  git: string[]
  branch: string
  blocked: boolean
  close: () => void
  refresh: () => void
  reopen: (dir: string) => void
}
type Row = {
  number?: number
  title?: string
  author?: { login: string }
  headRefName?: string
  baseRefName?: string
  displayTitle?: string
  status?: string
  conclusion?: string
  workflowName?: string
  databaseId?: number
  headBranch?: string
  name?: string
  private?: boolean
}
type Info = Row & {
  body?: string
  comments?: { author?: { login: string }; body: string }[]
  jobs?: { name: string; status: string; conclusion: string }[]
  url?: string
  mergeable?: string
  headRefOid?: string
}
type Page = 'changes' | 'repos' | 'prs' | 'issues' | 'runs'
const pages: Record<Page, string> = {
  changes: 'Изменения',
  repos: 'Репозитории',
  prs: 'Pull requests',
  issues: 'Задачи',
  runs: 'Actions',
}
export function GitHub({ root, git, branch, blocked, close, refresh, reopen }: Props) {
  const [page, go] = useState<Page>('changes'),
    [account, login] = useState(''),
    [info, status] = useState(''),
    [error, fail] = useState('')
  const [busy, wait] = useState(false),
    [list, show] = useState<Row[]>([]),
    [detail, inspect] = useState<Info>()
  const [commit, message] = useState(''),
    [newBranch, branchName] = useState(''),
    [branches, assign] = useState<string[]>([]),
    [text, preview] = useState('')
  const [clone, path] = useState(''),
    [repo, setRepo] = useState(''),
    [publish, name] = useState(''),
    [visible, visibility] = useState(false)
  const [title, subject] = useState(''),
    [body, describe] = useState(''),
    [target, base] = useState('main'),
    [comment, reply] = useState('')
  const [confirm, ask] = useState<{ title: string; run: () => void }>()
  const [creating, create] = useState(false),
    [code, progress] = useState('')
  const staged = git.filter((s) => ![' ', '?'].includes(s[0]))
  const changed = git.filter((s) => s[1] !== ' ')
  const action = page === 'prs' ? 'pr' : page === 'issues' ? 'issue' : 'run'
  const id = String(detail?.number ?? detail?.databaseId)
  const request = (action: string, ...values: string[]) => {
    const stream = new Channel<string>()
    stream.onmessage = (line) => progress((old) => old + '\n' + line)
    return call<string>('github', { root, action, values, progress: stream })
  }
  async function perform(task: () => Promise<unknown>) {
    if (busy) return
    wait(true)
    fail('')
    status('')
    progress('')
    try {
      await task()
    } catch (e) {
      fail(String(e))
    } finally {
      wait(false)
    }
  }
  function guard(title: string, run: () => Promise<unknown>, files = false) {
    if (files && blocked) {
      fail('Сохраните файлы и дождитесь завершения активных задач.')
      return
    }
    ask({ title, run: () => perform(run) })
  }
  async function load(p: Page) {
    show([])
    inspect(undefined)
    preview('')
    create(false)
    reply('')
    subject('')
    describe('')
    setRepo('')
    if (p === 'changes') {
      refresh()
      if (branch) assign((await request('branches')).split('\n').filter(Boolean))
    } else {
      if (p !== 'repos') {
        const data = JSON.parse(await request('repo'))
        setRepo(data.nameWithOwner)
        base(data.defaultBranchRef?.name || 'main')
      }
      show(JSON.parse(await request(p)))
    }
  }
  function change(p: Page) {
    go(p)
    perform(() => load(p))
  }
  useEffect(() => {
    if (branch) perform(() => load('changes'))
  }, [])
  function signin(web: boolean) {
    perform(async () => {
      if (web) await request('login')
      const who = await request('account')
      login(who)
      progress('')
      status('Подключён аккаунт @' + who)
    })
  }
  async function update(cmd: string, ...args: string[]) {
    const log = await request(cmd, ...args)
    if (cmd === 'commit') message('')
    if (['switch', 'pull', 'prCheckout'].includes(cmd)) {
      reopen(root)
      return
    }
    refresh()
    preview('')
    status(log || 'Готово')
    if (cmd === 'newBranch') {
      assign([...branches, args[0]])
      branchName('')
    }
    if (['comment', 'issueCreate', 'issueClose', 'prCreate', 'merge', 'rerun'].includes(cmd))
      await load(page)
  }
  function doClone(input: string) {
    const value = input
      .trim()
      .replace(/^https:\/\/github\.com\//, '')
      .replace(/\/$/, '')
      .replace(/\.git$/, '')
    guard(
      'Клонировать ' + value + ' и открыть в Wittera? Выберите родительскую папку на следующем шаге.',
      async () => {
        const dest = await call<string | null>('clone_repo', { repo: value })
        if (dest) reopen(dest)
      },
      true,
    )
  }
  function files(entries: string[], index: boolean) {
    return (
      <div className="gitFiles">
        <div className="eyebrow">
          {index ? 'В индексе' : 'Изменения'} · {entries.length}
        </div>
        {entries.map((line) => {
          const file = line.slice(3)
          return (
            <div className="row" key={line}>
              <button
                title={file}
                className="profile"
                onClick={() =>
                  perform(async () => {
                    const data = line.startsWith('??')
                      ? await read(root, file)
                      : await request(index ? 'cached' : 'diff', file)
                    preview(data || 'Нет текстовых изменений')
                  })
                }
              >
                <FIcon path={file} />
                <span>{file}</span>
                <small>{line[index ? 0 : 1]}</small>
              </button>
              <Icon
                title={index ? 'Убрать из индекса' : 'Включить в коммит'}
                onClick={() => perform(() => update(index ? 'unstage' : 'stage', file))}
              >
                {index ? <Minus /> : <Plus />}
              </Icon>
            </div>
          )
        })}
      </div>
    )
  }
  return (
    <Modal title="Git и GitHub" wide close={() => !busy && close()}>
      <div className="github">
        <div className="row account">
          <Github size={20} />
          <b>{account ? '@' + account : nameOf(root)}</b>
          <span className="space" />
          {busy && <LoaderCircle className="spin" size={16} />}
          <button disabled={busy} className="secondary" onClick={() => signin(false)}>
            Проверить вход
          </button>
          <button disabled={busy} className="primary" onClick={() => signin(true)}>
            Войти через GitHub
          </button>
        </div>
        {code && <pre className="result">{code}</pre>}
        <fieldset disabled={busy || !!confirm}>
          <div className="row repoTabs">
            {(Object.keys(pages) as Page[]).map((p) => (
              <button className={p === page ? 'sel' : ''} key={p} onClick={() => change(p)}>
                {pages[p]}
              </button>
            ))}
            <span className="space" />
            <Icon title="Обновить" onClick={() => change(page)}>
              <RefreshCw />
            </Icon>
          </div>
          {page === 'changes' && (
            <>
              {!branch ? (
                <div className="repoEmpty">
                  <GitBranch />
                  <p>В этой папке нет репозитория</p>
                  <button className="primary" onClick={() => perform(() => update('init'))}>
                    Создать репозиторий Git
                  </button>
                  <button className="secondary" onClick={() => change('repos')}>
                    Клонировать с GitHub
                  </button>
                </div>
              ) : (
                <>
                  <div className="row">
                    <GitBranch size={16} />
                    <select
                      aria-label="Текущая ветка"
                      value={branch}
                      onChange={(e) => {
                        const to = e.target.value
                        guard(
                          'Переключиться на ' + to + ' и переоткрыть проект?',
                          () => update('switch', to),
                          true,
                        )
                      }}
                    >
                      {[...new Set([branch, ...branches])].map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                    <input
                      placeholder="Новая ветка"
                      value={newBranch}
                      onChange={(e) => branchName(e.target.value)}
                    />
                    <Icon
                      title="Создать ветку"
                      disabled={!newBranch.trim()}
                      onClick={() => perform(() => update('newBranch', newBranch))}
                    >
                      <Plus />
                    </Icon>
                    <span className="space" />
                    <Icon
                      title="История коммитов"
                      onClick={() => perform(async () => preview(await request('log')))}
                    >
                      <History />
                    </Icon>
                    <button className="secondary" onClick={() => perform(() => update('fetch'))}>
                      Fetch
                    </button>
                    <button
                      className="secondary"
                      onClick={() =>
                        guard(
                          'Получить изменения из origin в ' + branch + ' и переоткрыть проект?',
                          () => update('pull'),
                          true,
                        )
                      }
                    >
                      <ArrowDown size={13} />
                      Pull
                    </button>
                    <button
                      className="secondary"
                      onClick={() =>
                        guard('Отправить коммиты ветки ' + branch + ' в origin?', () => update('push'))
                      }
                    >
                      <ArrowUp size={13} />
                      Push
                    </button>
                  </div>
                  <div className="row">
                    <input
                      value={commit}
                      onChange={(e) => message(e.target.value)}
                      placeholder="Сообщение коммита"
                    />
                    <button
                      className="primary"
                      disabled={!staged.length || !commit.trim()}
                      onClick={() => perform(() => update('commit', commit))}
                    >
                      Commit · {staged.length}
                    </button>
                  </div>
                  {blocked && <small>Git использует сохранённые версии файлов на диске.</small>}
                  {files(staged, true)}
                  {files(changed, false)}
                  {!git.length && <p className="hint">Рабочая папка чиста</p>}
                </>
              )}
            </>
          )}
          {page === 'repos' && (
            <>
              <div className="row">
                <input
                  placeholder="owner/repo или ссылка на GitHub"
                  value={clone}
                  onChange={(e) => path(e.target.value)}
                />
                <button disabled={!clone.trim()} className="primary" onClick={() => doClone(clone)}>
                  Клонировать
                </button>
              </div>
              {branch && (
                <div className="row">
                  <input
                    value={publish}
                    onChange={(e) => name(e.target.value)}
                    placeholder="Имя нового репозитория"
                  />
                  <label>
                    <input
                      type="checkbox"
                      checked={visible}
                      onChange={(e) => visibility(e.target.checked)}
                    />
                    Публичный
                  </label>
                  <button
                    disabled={!publish.trim()}
                    className="secondary"
                    onClick={() =>
                      guard(
                        'Создать ' +
                          (visible ? 'публичный' : 'приватный') +
                          ' репозиторий ' +
                          publish +
                          ' на GitHub и отправить историю текущего проекта?',
                        () => update('publish', publish, visible ? 'public' : 'private'),
                      )
                    }
                  >
                    Опубликовать проект
                  </button>
                </div>
              )}
              <div className="eyebrow">Мои репозитории</div>
            </>
          )}
          {repo && (
            <div className="row">
              <b>{repo}</b>
              <span className="space" />
              {detail || creating ? (
                <button
                  className="secondary"
                  onClick={() => {
                    inspect(undefined)
                    preview('')
                    reply('')
                    create(false)
                  }}
                >
                  <ArrowLeft size={14} />К списку
                </button>
              ) : (
                page !== 'runs' && (
                  <button className="secondary" onClick={() => create(true)}>
                    <Plus size={14} />
                    {page === 'prs' ? 'Открыть PR' : 'Новая задача'}
                  </button>
                )
              )}
            </div>
          )}
          {creating && (
            <div className="settingsForm">
              {page === 'prs' && (
                <div className="row">
                  <GitPullRequest size={16} />
                  {branch} →{' '}
                  <input
                    aria-label="Целевая ветка"
                    value={target}
                    onChange={(e) => base(e.target.value)}
                  />
                  <small>Сначала отправьте ветку через Push</small>
                </div>
              )}
              <input value={title} placeholder="Заголовок" onChange={(e) => subject(e.target.value)} />
              <textarea
                rows={5}
                value={body}
                placeholder="Описание"
                onChange={(e) => describe(e.target.value)}
              />
              <button
                disabled={!title.trim()}
                className="primary"
                onClick={() =>
                  guard('Опубликовать в ' + repo + ' — ' + title + '?', () =>
                    update(action + 'Create', title, body, target),
                  )
                }
              >
                Создать на GitHub
              </button>
            </div>
          )}
          {detail ? (
            <div className="repoDetail">
              <h3>
                #{id} · {detail.title || detail.displayTitle}
              </h3>
              <div className="row">
                <small>
                  {detail.headRefName
                    ? detail.headRefName + ' → ' + detail.baseRefName + ' · ' + detail.mergeable
                    : detail.conclusion}
                </small>
                <span className="space" />
                {detail.url && (
                  <Icon
                    title="Копировать ссылку"
                    onClick={() =>
                      navigator.clipboard
                        .writeText(detail.url!)
                        .then(() => status('Ссылка скопирована'))
                        .catch(() => status(detail.url!))
                    }
                  >
                    <Copy />
                  </Icon>
                )}
                {page === 'prs' && (
                  <>
                    <button
                      className="secondary"
                      onClick={() => perform(async () => preview(await request('prDiff', id)))}
                    >
                      Diff
                    </button>
                    <button
                      className="secondary"
                      onClick={() =>
                        guard(
                          'Открыть ветку PR #' + id + ' и переоткрыть проект?',
                          () => update('prCheckout', id),
                          true,
                        )
                      }
                    >
                      Checkout
                    </button>
                    <button
                      className="primary"
                      onClick={() =>
                        guard(
                          'Объединить PR #' + id + ' с ' + detail.baseRefName + ' методом squash?',
                          () => update('merge', id, detail.headRefOid || ''),
                        )
                      }
                    >
                      Merge
                    </button>
                  </>
                )}
                {page === 'issues' && (
                  <button
                    className="secondary"
                    onClick={() => guard('Закрыть задачу #' + id + '?', () => update('issueClose', id))}
                  >
                    Закрыть задачу
                  </button>
                )}
                {page === 'runs' && detail.conclusion === 'failure' && (
                  <button
                    className="secondary"
                    onClick={() =>
                      guard('Повторить упавшие задания на GitHub?', () => update('rerun', id))
                    }
                  >
                    Перезапустить
                  </button>
                )}
              </div>
              <pre>{detail.body}</pre>
              {detail.jobs?.map((job, i) => (
                <div className="row" key={i}>
                  {job.name}
                  <span className="space" />
                  {job.conclusion || job.status}
                </div>
              ))}
              {detail.comments?.map((c, i) => (
                <pre key={i}>
                  @{c.author?.login} · {c.body}
                </pre>
              ))}
              {page !== 'runs' && (
                <div className="row">
                  <input
                    placeholder="Комментарий"
                    value={comment}
                    onChange={(e) => reply(e.target.value)}
                  />
                  <button
                    disabled={!comment.trim()}
                    className="secondary"
                    onClick={() =>
                      guard('Опубликовать комментарий к #' + id + '?', () =>
                        update('comment', id, comment, action),
                      )
                    }
                  >
                    Отправить
                  </button>
                </div>
              )}
            </div>
          ) : (
            !creating &&
            page !== 'changes' && (
              <div className="repoList">
                {list.map((r) => (
                  <button
                    className="profile"
                    key={r.name ?? r.number ?? r.databaseId}
                    onClick={() =>
                      page === 'repos'
                        ? doClone(r.name!)
                        : perform(async () => {
                            inspect({
                              ...r,
                              ...JSON.parse(await request(action, String(r.number ?? r.databaseId))),
                            })
                          })
                    }
                  >
                    {r.private && <Lock size={14} />}
                    <span>
                      {r.name || r.title || r.displayTitle}
                      <small>
                        {r.number
                          ? '#' + r.number + ' · @' + r.author?.login
                          : r.headBranch || 'Клонировать'}{' '}
                        {r.workflowName} {r.conclusion || r.status}
                      </small>
                    </span>
                    <ChevronRight size={14} />
                  </button>
                ))}
                {!list.length && !busy && !error && <p className="hint">Список пуст</p>}
              </div>
            )
          )}
          {text && <pre className="result">{text}</pre>}
        </fieldset>
        {confirm && (
          <div className="confirmBox">
            {confirm.title}
            <div className="actions">
              <button className="secondary" onClick={() => ask(undefined)}>
                Отмена
              </button>
              <button
                className="primary"
                onClick={() => {
                  ask(undefined)
                  confirm.run()
                }}
              >
                Подтвердить
              </button>
            </div>
          </div>
        )}
        {error && <pre className="error">{error}</pre>}
        {info && <pre className="good">{info}</pre>}
      </div>
    </Modal>
  )
}

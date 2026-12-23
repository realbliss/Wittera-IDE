import { mac, osName } from './platform'
import { useEffect, useRef, useState } from 'react'
import { Camera, Check, Crosshair, Monitor, RefreshCw, Send, Square, Timer } from 'lucide-react'
import { call, type Profile } from './core'
import { Modal, Icon } from './ui'
import { duration } from './agentLogic'
import './computer.css'

type Target = { handle: number; pid: number; title: string }
type Frame = { id: number; width: number; height: number; image: string }
type Step =
  | { kind: 'click' | 'double_click' | 'right_click'; x: number; y: number }
  | { kind: 'scroll'; x: number; y: number; steps: number }
  | { kind: 'key'; key: string }
  | { kind: 'type'; text: string }
  | { kind: 'done'; message: string }

function describe(step: Step) {
  switch (step.kind) {
    case 'key':
      return 'Клавиша · ' + step.key
    case 'type':
      return 'Ввести в активное поле · ' + JSON.stringify(step.text)
    case 'done':
      return step.message
    default: {
      const label =
        step.kind === 'scroll'
          ? 'Прокрутить ' + (step.steps > 0 ? 'вверх' : 'вниз') + ' на ' + Math.abs(step.steps)
          : step.kind === 'double_click'
            ? 'Двойной щелчок'
            : step.kind === 'right_click'
              ? 'Правая кнопка'
              : 'Щелчок'
      return label + ' · x ' + step.x + ', y ' + step.y
    }
  }
}
const identity = (t: Target) => t.pid + '-' + t.handle
type Props = {
  profile?: Profile
  profiles: Profile[]
  initial: string
  close: () => void
  connect: () => void
  running: (b: boolean) => void
}
export function Computer({ profile, profiles, initial, close, connect, running }: Props) {
  const [list, setList] = useState<Target[]>([])
  const [selected, select] = useState('')
  const [model, pick] = useState(profile?.id || profiles[0]?.id || '')
  const recipient = profiles.find((p) => p.id === model)
  const target = list.find((w) => identity(w) === selected)
  const [frame, setFrame] = useState<Frame>()
  const [step, offer] = useState<Step>()
  const [task, edit] = useState(initial)
  const [log, record] = useState<string[]>([])
  const [error, warn] = useState('')
  const [status, wait] = useState('')
  const [elapsed, time] = useState<number>()
  const live = useRef(true)
  const locked = useRef(false)
  const timer = useRef<ReturnType<typeof setInterval>>(undefined)
  function reset() {
    offer(undefined)
    setFrame(undefined)
    warn('')
    time(undefined)
    void call('computer_stop').catch(() => {})
  }
  function leave() {
    live.current = false
    clearInterval(timer.current)
    void call('computer_stop').catch(() => {})
    running(false)
    close()
  }
  async function run(label: string, op: () => Promise<void>) {
    if (locked.current) return
    locked.current = true
    wait(label)
    warn('')
    running(true)
    try {
      await op()
    } catch (e) {
      if (live.current) warn(String(e))
    } finally {
      locked.current = false
      if (live.current) {
        wait('')
        running(false)
      }
    }
  }
  async function refresh() {
    const items = await call<Target[]>('computer_windows')
    if (!live.current) return
    setList(items)
    if (!items.some((w) => identity(w) === selected)) select('')
  }
  useEffect(() => {
    live.current = true
    void run('Поиск окон…', refresh)
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        leave()
      }
    }
    window.addEventListener('keydown', escape, true)
    return () => {
      live.current = false
      clearInterval(timer.current)
      window.removeEventListener('keydown', escape, true)
      void call('computer_stop').catch(() => {})
    }
  }, [])
  function capture() {
    if (!target) return
    void run('Создаю снимок…', async () => {
      setFrame(undefined)
      offer(undefined)
      time(undefined)
      const next = await call<Frame>('computer_capture', { target })
      if (live.current) setFrame(next)
    })
  }
  function plan() {
    if (!frame || !recipient || !task.trim()) return
    void run('Модель выбирает шаг…', async () => {
      const start = performance.now()
      time(0)
      timer.current = setInterval(() => time(performance.now() - start), 100)
      try {
        const next = await call<Step>('computer_plan', {
          id: frame.id,
          profile: recipient.id,
          task: task.trim(),
          history: log.slice(-10),
        })
        if (live.current) offer(next)
      } finally {
        clearInterval(timer.current)
        if (live.current) time(performance.now() - start)
      }
    })
  }
  function perform() {
    if (!frame || !step || step.kind === 'done') return
    void run('Выполняю один шаг…', async () => {
      try {
        await call('computer_act', { id: frame.id })
        if (!live.current) return
        record([...log, describe(step)])
        await refresh()
      } finally {
        setFrame(undefined)
        offer(undefined)
      }
    })
  }
  const busy = !!status
  const point = step && 'x' in step ? step : null
  return (
    <Modal title="Управление компьютером" wide close={leave}>
      <div className="computer">
        {mac && (
          <div className="pcPrivacy">
            Для снимков разрешите запись экрана, для ввода — универсальный доступ в настройках
            конфиденциальности macOS.
          </div>
        )}
        <div className="pcGrid">
          <label>
            Окно {osName}
            <div className="pcSelect">
              <select
                aria-label={'Окно ' + osName}
                disabled={busy}
                value={selected}
                onChange={(e) => {
                  reset()
                  record([])
                  select(e.target.value)
                }}
              >
                <option value="">{list.length ? 'Выберите окно…' : 'Нет доступных окон'}</option>
                {list.map((w) => (
                  <option key={identity(w)} value={identity(w)}>
                    {w.title} · {w.pid}
                  </option>
                ))}
              </select>
              <Icon
                title="Обновить список окон"
                disabled={busy}
                onClick={() => {
                  reset()
                  void run('Обновляю список…', refresh)
                }}
              >
                <RefreshCw />
              </Icon>
            </div>
          </label>
          <label>
            Модель с поддержкой изображений
            {recipient ? (
              <select
                aria-label="Модель управления"
                value={model}
                disabled={busy}
                onChange={(e) => {
                  reset()
                  record([])
                  pick(e.target.value)
                }}
              >
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {p.model}
                  </option>
                ))}
              </select>
            ) : (
              <button
                className="secondary"
                disabled={busy}
                onClick={() => {
                  leave()
                  connect()
                }}
              >
                Подключить модель
              </button>
            )}
          </label>
        </div>
        <textarea
          aria-label="Задача для модели"
          maxLength={3500}
          rows={2}
          placeholder="Что сделать в выбранном окне?"
          value={task}
          disabled={busy || !!step}
          onChange={(e) => edit(e.target.value)}
        />
        <div className="pcCanvas">
          {frame ? (
            <div className="pcShot">
              <img alt="Локальный снимок выбранного окна" src={frame.image} draggable={false} />
              {point && (
                <Crosshair
                  aria-hidden
                  style={{
                    left: ((point.x + 0.5) * 100) / frame.width + '%',
                    top: ((point.y + 0.5) * 100) / frame.height + '%',
                  }}
                />
              )}
            </div>
          ) : (
            <div className="pcEmpty">
              <Monitor size={30} strokeWidth={1.4} />
              <b>{log.length ? 'Проверьте результат в окне' : 'Сначала сделайте локальный снимок'}</b>
              <span>
                {log.length
                  ? 'Для следующего шага нужен свежий снимок.'
                  : 'Откройте нужное приложение и оставьте окно развёрнутым. Снимок останется на компьютере до отправки.'}
              </span>
            </div>
          )}
        </div>
        <div className="pcInfo" aria-live="polite">
          <span>
            {status ||
              (step
                ? step.kind === 'done'
                  ? 'Ответ модели'
                  : 'Предложено действие'
                : frame
                  ? frame.width + ' × ' + frame.height + ' · Снимок готов'
                  : 'Ожидание снимка')}
          </span>
          {elapsed != null && (
            <span className="duration">
              <Timer size={12} />
              {duration(elapsed)}
            </span>
          )}
        </div>
        {error && (
          <div className="pcError" role="alert">
            {error}
          </div>
        )}
        {step ? (
          <div className="pcReview">
            <strong dir="auto">{describe(step)}</strong>
            {step.kind !== 'done' && (
              <div>
                Сверьте окно, фокус и действие. Если содержимое изменилось, обновите снимок. Во время
                ввода не трогайте мышь и клавиатуру.
              </div>
            )}
          </div>
        ) : (
          <div className="pcPrivacy">
            {recipient && (
              <div>
                Получатель изображения и задачи — <strong>{recipient.endpoint}</strong>
              </div>
            )}
            Скройте пароли и личные данные. Для каждого шага нужно подтверждение. Завершить сеанс можно
            клавишей Esc в Wittera.
          </div>
        )}
        {!!log.length && (
          <details>
            <summary>Выполнено шагов · {log.length}</summary>
            <ol>
              {log.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
          </details>
        )}
        <div className="actions">
          <button className="secondary pcStop" onClick={leave}>
            <Square size={13} />
            Остановить
          </button>
          <button
            className={frame ? 'secondary' : 'primary'}
            disabled={busy || !target}
            onClick={capture}
          >
            <Camera size={15} />
            {frame ? 'Обновить снимок' : 'Сделать снимок'}
          </button>
          {step ? (
            step.kind === 'done' ? (
              <button className="primary" onClick={leave}>
                Готово
              </button>
            ) : (
              <button className="primary" disabled={busy} onClick={perform}>
                <Check size={16} />
                Выполнить один шаг
              </button>
            )
          ) : (
            frame && (
              <button className="primary" disabled={busy || !task.trim() || !recipient} onClick={plan}>
                <Send size={14} />
                Отправить снимок
              </button>
            )
          )}
        </div>
      </div>
    </Modal>
  )
}

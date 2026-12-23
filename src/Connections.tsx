import { protection } from './platform'
import { useState } from 'react'
import {
  Check,
  CirclePlus,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  ShieldCheck,
  Trash2,
  PlugZap,
} from 'lucide-react'
import { call, type Profile } from './core'
import { Icon, Modal } from './ui'

const presets = [
  ['OpenAI', 'https://api.openai.com/v1', 'gpt-4o-mini'],
  ['Google Gemini', 'https://generativelanguage.googleapis.com/v1beta/openai', 'gemini-2.5-flash'],
  ['DeepSeek', 'https://api.deepseek.com/v1', 'deepseek-chat'],
  ['OpenRouter', 'https://openrouter.ai/api/v1', 'openai/gpt-4o-mini'],
  ['Ollama', 'http://127.0.0.1:11434/v1', 'qwen2.5-coder:7b'],
  ['LM Studio', 'http://127.0.0.1:1234/v1', 'local-model'],
  ['llama.cpp', 'http://127.0.0.1:8080/v1', 'local-model'],
  ['Другой адрес', '', ''],
]
function create(i = 0): Profile {
  const [name, endpoint, model] = presets[i]
  return { id: crypto.randomUUID(), name, model, endpoint, hasKey: false }
}
export function Connections({
  profiles,
  current,
  close,
  changed,
}: {
  profiles: Profile[]
  current?: Profile
  close: () => void
  changed: (v: Profile[], id?: string) => void
}) {
  const [p, set] = useState<Profile>(() => current || create())
  const [key, setKey] = useState(''),
    [removeKey, remove] = useState(false),
    [show, reveal] = useState(false)
  const [busy, wait] = useState(false),
    [status, message] = useState(''),
    [models, list] = useState<string[]>([]),
    [del, confirm] = useState(false)
  const [local, found] = useState<Profile[]>([])
  async function discover() {
    wait(true)
    message('')
    try {
      const data = await call<Profile[]>('discover_local')
      found(data)
      if (!data.length)
        message('Нет локальных моделей. Запустите Ollama, LM Studio или llama.cpp и загрузите модель.')
    } catch (e) {
      message(String(e))
    } finally {
      wait(false)
    }
  }
  const saved = profiles.some((x) => x.id === p.id)
  function pick(v: Profile) {
    set(v)
    setKey('')
    remove(false)
    reveal(false)
    message('')
    list([])
    confirm(false)
  }
  function patch(ch: Partial<Profile>) {
    set({ ...p, ...ch })
    message('')
    confirm(false)
  }
  async function save(test: boolean) {
    wait(true)
    message('')
    try {
      const data = await call<Profile>('save_profile', {
        profile: { ...p, model: p.model.trim(), name: p.name.trim() },
        key: removeKey ? '' : key.trim() || null,
      })
      pick(data)
      changed([...profiles.filter((x) => x.id !== p.id), data], data.id)
      if (!test) {
        close()
        return
      }
      const names = await call<string[]>('check_profile', { id: p.id })
      list(names.sort())
      message(
        '✓ Подключено · моделей в /models — ' +
          names.length +
          (names.includes(p.model) ? '' : ' · Выберите доступную модель'),
      )
    } catch (e) {
      message(String(e))
    } finally {
      wait(false)
    }
  }
  async function drop() {
    if (!del) {
      confirm(true)
      return
    }
    try {
      await call('delete_profile', { id: p.id })
      const rest = profiles.filter((x) => x.id !== p.id)
      changed(rest, current?.id === p.id ? rest[0]?.id : current?.id)
      pick(rest[0] || create())
    } catch (e) {
      message(String(e))
    }
  }
  return (
    <Modal title="Модели и API-ключи" close={close} wide>
      <div className="settingsSplit">
        <aside>
          <div className="eyebrow">Подключения</div>
          {profiles.map((x) => (
            <button
              key={x.id}
              className={'profile ' + (p.id === x.id ? 'sel' : '')}
              disabled={busy}
              onClick={() => pick(x)}
            >
              <KeyRound size={15} />
              <span>
                {x.name}
                <small>{x.model}</small>
              </span>
              {current?.id === x.id && <Check size={14} />}
            </button>
          ))}
          <button className="add" disabled={busy} onClick={() => pick(create())}>
            <CirclePlus size={16} />
            Добавить
          </button>
          <button className="add" disabled={busy} onClick={discover}>
            <PlugZap size={16} />
            Найти локальные
          </button>
          {local.map((v) => (
            <button
              className="profile"
              key={v.endpoint + v.model}
              title={v.model}
              disabled={busy}
              onClick={() => pick({ ...create(), ...v })}
            >
              <span>
                {v.model}
                <small>{v.name}</small>
              </span>
            </button>
          ))}
        </aside>
        <fieldset disabled={busy} className="settingsForm">
          <label>
            Провайдер
            <select
              value={Math.max(
                0,
                presets.findIndex((v) => v[1] === p.endpoint || !v[1]),
              )}
              onChange={(e) => pick({ ...create(+e.target.value), id: p.id, hasKey: p.hasKey })}
            >
              {presets.map(([n], i) => (
                <option value={i} key={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label>
            Название профиля
            <input value={p.name} onChange={(e) => patch({ name: e.target.value })} />
          </label>
          <label>
            Базовый URL
            <input
              spellCheck={false}
              value={p.endpoint}
              placeholder="https://api.example.com/v1"
              onChange={(e) => {
                patch({ endpoint: e.target.value })
                list([])
              }}
            />
          </label>
          <label>
            Модель
            <input
              spellCheck={false}
              list="available"
              value={p.model}
              onChange={(e) => patch({ model: e.target.value })}
              placeholder="Идентификатор модели"
            />
            <datalist id="available">
              {models.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </label>
          <div>
            <label>
              API-ключ
              <div className="field">
                <input
                  spellCheck={false}
                  type={show ? 'text' : 'password'}
                  autoComplete="off"
                  disabled={removeKey}
                  value={key}
                  placeholder={
                    p.hasKey && !removeKey
                      ? '••••••••  Сохранён'
                      : 'Для локальной модели можно пропустить'
                  }
                  onChange={(e) => setKey(e.target.value)}
                />
                <Icon title={show ? 'Скрыть' : 'Показать'} onClick={() => reveal(!show)}>
                  {show ? <EyeOff /> : <Eye />}
                </Icon>
              </div>
            </label>
            {p.hasKey && (
              <label className="check">
                <input type="checkbox" checked={removeKey} onChange={(e) => remove(e.target.checked)} />
                Убрать сохранённый ключ
              </label>
            )}
          </div>
          <div className="secure">
            <ShieldCheck size={16} />
            Защита ключа — {protection}. Запросы идут на указанный адрес.
          </div>
          {status && <div className={status.startsWith('✓') ? 'good' : 'error'}>{status}</div>}
          <div className="actions">
            {saved && (
              <button className="danger" onClick={drop}>
                <Trash2 size={15} />
                {del && 'Удалить?'}
              </button>
            )}
            <span className="space" />
            <button
              className="secondary"
              title="Сохранить профиль и запросить список моделей"
              onClick={() => save(true)}
            >
              {busy ? <LoaderCircle className="spin" size={15} /> : <PlugZap size={15} />}Сохранить и
              проверить
            </button>
            <button className="primary" onClick={() => save(false)}>
              Сохранить
            </button>
          </div>
        </fieldset>
      </div>
    </Modal>
  )
}

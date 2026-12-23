import { memo, useMemo, useState } from 'react'
import { Check, ChevronDown, PanelTop, PanelLeft, PanelsTopLeft } from 'lucide-react'
import type { Doc } from './core'
import { symbols } from './outline'

export const designs = [
  {
    id: 'wittera',
    name: 'Wittera style',
    note: 'Компоновка «Атласа» без иллюстрации',
    icon: PanelsTopLeft,
  },
  { id: 'classic', name: 'Classic', note: 'Панель инструментов слева, агент справа', icon: PanelLeft },
  { id: 'atlas', name: 'Атлас', note: 'Проект слева, разбор файла справа', icon: PanelsTopLeft },
  { id: 'console', name: 'Пульт', note: 'Агент слева, навигация по строкам', icon: PanelLeft },
  { id: 'focus', name: 'Фокус', note: 'Широкий редактор, диалог под кодом', icon: PanelTop },
] as const
export type Design = (typeof designs)[number]['id']
export function currentDesign(): Design {
  return designs.find((d) => d.id === localStorage.getItem('design'))?.id || 'wittera'
}
export function DesignMenu({
  value,
  pick,
  toggle,
  shown,
}: {
  value: Design
  pick: (v: Design) => void
  toggle: () => void
  shown: boolean
}) {
  const active = designs.find((d) => d.id === value)!
  return (
    <div className="designMenu">
      <button className="designTrigger" aria-expanded={shown} title="Оформление" onClick={toggle}>
        <active.icon size={15} />
        <span>{active.name}</span>
        <ChevronDown size={12} />
      </button>
      {shown && (
        <div className="menu designChoices">
          {designs.map((d) => (
            <button key={d.id} data-design-option={d.id} onClick={() => pick(d.id)}>
              <d.icon size={19} />
              <span>
                {d.name}
                <small>{d.note}</small>
              </span>
              {value === d.id && <Check size={15} />}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// Each contour follows a broken ridgeline. The decreasing distance between
// strokes darkens the foreground in the same way as a line engraving.
const ridges = [
  [87, 78, 82, 66, 74, 57, 51, 60, 54, 68, 71, 61, 57, 68, 56, 66, 64, 76, 71, 80, 74],
  [73, 80, 87, 77, 82, 86, 75, 72, 78, 84, 76, 67, 61, 46, 51, 34, 48, 57, 48, 65, 57],
  [66, 77, 68, 51, 61, 77, 87, 82, 97, 103, 90, 84, 94, 83, 86, 75, 78, 64, 72, 69, 77],
  [91, 96, 88, 84, 93, 99, 104, 111, 113, 102, 109, 96, 103, 92, 87, 91, 77, 82, 75, 69, 66],
  [80, 87, 91, 89, 102, 97, 108, 116, 112, 123, 128, 121, 119, 122, 116, 108, 115, 107, 104, 95, 85],
]
function line(x: number, layer: number) {
  const n = x / 18,
    i = Math.min(19, Math.floor(n))
  const a = ridges[layer]
  return (
    a[i] +
    (a[i + 1] - a[i]) * (n - i) +
    Math.sin(n * 10 + layer) * 0.98 +
    Math.sin(1.7 * x) * 0.61 +
    Math.cos(0.71 * x - layer) * 0.8
  )
}
const strokes = ridges.map((_, k) => {
  const contours = Array.from({ length: 34 }, (_, j) => {
    const y = j * [3.7, 3.3, 2.7, 2.35, 1.9][k]
    let path = ''
    for (let x = 0; x <= 360; x += 2) {
      const offset = 11 * Math.sin(y * 0.036) * Math.cos(0.044 * x + 2 * k)
      const point =
        line(Math.max(0, Math.min(360, x + offset)), k) + y + Math.sin(y * 0.17 + x * 0.043) * 1.3
      path += (x === 0 ? 'M' : 'L') + x + ' ' + point.toFixed(1)
    }
    return path
  })
  return { top: contours[0] + ' L360 145 H0Z', lines: contours.join('') }
})
export const Atlas = memo(function Atlas() {
  return (
    <svg className="atlasArt" viewBox="0 0 360 142" fill="none" aria-hidden="true">
      <defs>
        <pattern id="engrave" width="4" height="2.6" patternUnits="userSpaceOnUse">
          <path d="M0 .6 H4" stroke="currentColor" strokeWidth="1.25" />
        </pattern>
        <linearGradient id="wash" x1="0" x2="0" y1="0" y2="1">
          <stop offset=".66" stopColor="white" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </linearGradient>
        <mask id="horizon">
          <rect width="360" height="142" fill="url(#wash)" />
        </mask>
      </defs>
      <g mask="url(#horizon)">
        <circle cx="207" cy="48" r="31" fill="url(#engrave)" stroke="currentColor" strokeWidth=".6" />
        <path
          d="M16 45H65m-26 4h52m124-16h67m-32-3h56M75 26h44"
          stroke="currentColor"
          strokeWidth=".55"
          opacity=".58"
        />
        {strokes.map(({ top, lines }, k) => (
          <g key={k}>
            <path d={top} fill="var(--atlas-paper)" stroke="currentColor" strokeWidth=".7" />
            <path
              d={lines}
              stroke="currentColor"
              opacity={0.48 + k * 0.12}
              strokeWidth={0.49 + k * 0.12}
            />
          </g>
        ))}
        <path
          d="M110 32q5 0 7 3q2-4 8-5M132 20q4-1 6 2q2-3 6-4M135 41q3 0 5 2q2-3 5-3"
          stroke="currentColor"
          strokeWidth="1.2"
        />
      </g>
    </svg>
  )
})

export function LineMeter({ doc, jump }: { doc?: Doc; jump: (line: number) => void }) {
  const lines = useMemo(() => doc?.text.split('\n') ?? [], [doc?.text])
  const [hover, point] = useState(-1)
  if (!lines.length) return null
  const n = Math.min(80, lines.length)
  const data = Array.from({ length: n }, (_, i) => {
    const start = Math.floor((i * lines.length) / n),
      end = Math.floor(((i + 1) * lines.length) / n)
    let longest = start
    for (let k = start + 1; k < end; k++) if (lines[k].length > lines[longest].length) longest = k
    return { line: longest + 1, width: lines[longest].length }
  })
  const max = Math.max(...data.map((x) => x.width), 1)
  return (
    <div className="meter" onMouseLeave={() => point(-1)}>
      <div className="meterScale">
        <span>001</span>
        <span>{data[hover] ? 'Строка ' + data[hover].line : 'Карта строк'}</span>
        <span>{String(lines.length).padStart(3, '0')}</span>
      </div>
      <div className="meterBars">
        {data.map(({ line, width }, i) => (
          <button
            key={line}
            title={'Строка ' + line + ' · ' + lines[line - 1].trim().slice(0, 60)}
            onMouseEnter={() => point(i)}
            onClick={() => jump(line)}
          >
            <i style={{ height: Math.max(3, Math.round((100 * width) / max)) + '%' }} />
          </button>
        ))}
      </div>
      <div className="ruler" />
    </div>
  )
}

export function Outline({ doc, jump, line }: { doc: Doc; jump: (line: number) => void; line: number }) {
  const entries = useMemo(() => symbols(doc.text), [doc.text])
  if (!entries.length) return null
  const selected = entries.filter((item) => item.line <= line).at(-1)
  return (
    <aside className="outline">
      <div>Структура</div>
      {entries.map((item) => (
        <button
          key={item.line}
          onClick={() => jump(item.line)}
          title={item.label}
          className={selected === item ? 'reading' : ''}
        >
          <small>{String(item.line).padStart(2, '0')}</small>
          <span>{item.label}</span>
        </button>
      ))}
    </aside>
  )
}

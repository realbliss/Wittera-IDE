import { Check, ChevronDown, PanelLeft, PanelsTopLeft } from 'lucide-react'
export const designs = [
  {
    id: 'wittera',
    name: 'Wittera style',
    note: 'Инструменты над проводником, действия с файлом',
    icon: PanelsTopLeft,
  },
  { id: 'classic', name: 'Classic', note: 'Панель инструментов слева, агент справа', icon: PanelLeft },
] as const
export type Design = (typeof designs)[number]['id']
export function currentDesign(): Design {
  const saved = localStorage.getItem('design')
  const design = designs.find((d) => d.id === saved)?.id || 'wittera'
  if (saved && design !== saved) localStorage.setItem('design', design)
  return design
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

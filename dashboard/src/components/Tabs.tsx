import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'

export interface TabItem {
  id: string
  label: string
  content: ReactNode
}

interface TabsProps {
  label: string
  items: TabItem[]
}

export function Tabs({ label, items }: TabsProps) {
  const baseId = useId()
  const [active, setActive] = useState(items[0]?.id ?? '')
  const refs = useRef<Record<string, HTMLButtonElement | null>>({})

  function activate(nextId: string) {
    setActive(nextId)
    refs.current[nextId]?.focus()
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (items.length === 0) {
      return
    }
    let nextIndex: number | null = null
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % items.length
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + items.length) % items.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = items.length - 1
    }
    if (nextIndex !== null) {
      event.preventDefault()
      activate(items[nextIndex].id)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <div role="tablist" aria-label={label} className="flex flex-wrap gap-1 border-b border-border">
        {items.map((item, index) => {
          const selected = item.id === active
          return (
            <button
              key={item.id}
              ref={(node) => {
                refs.current[item.id] = node
              }}
              type="button"
              role="tab"
              id={`${baseId}-tab-${item.id}`}
              aria-selected={selected}
              aria-controls={`${baseId}-panel-${item.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActive(item.id)}
              onKeyDown={(event) => onKeyDown(event, index)}
              className="ui-tab"
            >
              {item.label}
            </button>
          )
        })}
      </div>
      {items.map((item) => (
        <div
          key={item.id}
          role="tabpanel"
          id={`${baseId}-panel-${item.id}`}
          aria-labelledby={`${baseId}-tab-${item.id}`}
          tabIndex={0}
          hidden={item.id !== active}
          className="min-w-0 rounded-md focus:outline-none"
        >
          {item.content}
        </div>
      ))}
    </div>
  )
}

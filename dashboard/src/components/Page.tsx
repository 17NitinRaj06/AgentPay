import { type ReactNode } from 'react'

interface PageProps {
  title: string
  description?: string
  children: ReactNode
}

export function Page({ title, description, children }: PageProps) {
  return (
    <section className="mx-auto flex w-full max-w-[1120px] flex-col gap-8 px-6 py-8 lg:px-8 lg:py-8">
      <header className="flex flex-col gap-2">
        <h1 className="text-xl">{title}</h1>
        {description ? <p className="max-w-[72ch] text-base text-ink-2">{description}</p> : null}
      </header>
      {children}
    </section>
  )
}

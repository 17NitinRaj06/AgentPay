import { Page } from '../components/Page'

interface PlaceholderPageProps {
  title: string
  description: string
}

/** Shell placeholder for screens built in later phases. */
export function PlaceholderPage({ title, description }: PlaceholderPageProps) {
  return (
    <Page title={title} description={description}>
      <section className="ui-card p-6">
        <h2 className="text-md font-semibold">Not built yet</h2>
        <p className="mt-1 max-w-[60ch] text-sm text-ink-2">
          This screen ships in a later phase. The shell, authentication and API client are in place.
        </p>
      </section>
    </Page>
  )
}

import { reasonText } from '../lib/reason-codes'

export function ReasonCodeList({ codes }: { codes: string[] }) {
  if (codes.length === 0) {
    return <p className="text-sm text-ink-2">No reason codes.</p>
  }
  return (
    <ul className="flex flex-col gap-2 text-sm">
      {codes.map((code) => (
        <li key={code} className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <code className="ui-code">{code}</code>
          <span className="text-ink-2">{reasonText(code)}</span>
        </li>
      ))}
    </ul>
  )
}

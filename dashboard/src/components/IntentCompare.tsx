import { useId } from 'react'

import { MoneyText } from './MoneyText'

interface IntentCompareProps {
  instruction: string
  reason: string
  amountPaise: number
  payeeVpa: string
  category: string
  note: string
}

export function IntentCompare({
  instruction,
  reason,
  amountPaise,
  payeeVpa,
  category,
  note,
}: IntentCompareProps) {
  const baseId = useId()
  const instructionId = `${baseId}-instruction`
  const requestId = `${baseId}-request`
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <section aria-labelledby={instructionId} className="min-w-0 rounded-lg bg-recessed p-5">
        <h3 id={instructionId} className="ui-kicker">
          User instruction (as stated by agent)
        </h3>
        <p className="mt-2 whitespace-pre-wrap break-words text-sm text-ink">
          {instruction || 'No instruction supplied.'}
        </p>
        {reason ? (
          <>
            <h4 className="ui-kicker mt-4">Agent reason</h4>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm text-ink-2">{reason}</p>
          </>
        ) : null}
      </section>

      <section aria-labelledby={requestId} className="ui-card min-w-0 p-5">
        <h3 id={requestId} className="ui-kicker">
          Requested payment
        </h3>
        <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
          <dt className="text-ink-2">Amount</dt>
          <dd className="text-right md:text-left">
            <MoneyText paise={amountPaise} />
          </dd>
          <dt className="text-ink-2">Payee</dt>
          <dd className="break-all font-mono text-xs">{payeeVpa}</dd>
          <dt className="text-ink-2">Category</dt>
          <dd>{category}</dd>
          <dt className="text-ink-2">Note</dt>
          <dd className="whitespace-pre-wrap break-words">{note || '-'}</dd>
        </dl>
      </section>
    </div>
  )
}

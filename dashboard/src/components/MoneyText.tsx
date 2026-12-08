import { type ReactNode } from 'react'

import { formatPaise } from '../lib/format'

type Size = 'sm' | 'md' | 'lg'

const sizeClasses: Record<Size, string> = {
  sm: 'text-sm',
  md: 'text-base',
  lg: 'text-xl font-semibold tracking-tight',
}

interface MoneyTextProps {
  /** Integer paise. Never a float. */
  paise: number
  size?: Size
  className?: string
  children?: ReactNode
}

/**
 * Renders integer paise as INR with tabular numerals so columns align.
 * Pass children to append context, e.g. a held badge.
 */
export function MoneyText({ paise, size = 'md', className = '', children }: MoneyTextProps) {
  return (
    <span className={`num ${sizeClasses[size]} ${className}`}>
      {formatPaise(paise)}
      {children}
    </span>
  )
}

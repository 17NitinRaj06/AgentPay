import { describe, expect, it } from 'vitest'

import { formatInrInput, parseInrToPaise } from './money'

describe('parseInrToPaise', () => {
  it('converts whole rupees to paise', () => {
    expect(parseInrToPaise('500')).toBe(50000)
  })

  it('keeps one decimal place as tens of paise', () => {
    expect(parseInrToPaise('500.5')).toBe(50050)
  })

  it('keeps two decimal places as paise', () => {
    expect(parseInrToPaise('500.25')).toBe(50025)
  })

  it('accepts a zero value', () => {
    expect(parseInrToPaise('0')).toBe(0)
  })

  it('rejects fractional paise', () => {
    expect(parseInrToPaise('500.555')).toBeNull()
  })

  it('rejects negative and non numeric input', () => {
    expect(parseInrToPaise('-1')).toBeNull()
    expect(parseInrToPaise('abc')).toBeNull()
  })
})

describe('formatInrInput', () => {
  it('formats paise back to rupees', () => {
    expect(formatInrInput(50000)).toBe('500.00')
    expect(formatInrInput(50025)).toBe('500.25')
  })
})

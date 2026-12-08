const inrPattern = /^\d+(?:\.\d{1,2})?$/

export function parseInrToPaise(input: string): number | null {
  const trimmed = input.trim()
  if (!inrPattern.test(trimmed)) {
    return null
  }
  const [wholePart, fractionPart = ''] = trimmed.split('.')
  const whole = wholePart === '' ? '0' : wholePart
  const fraction = fractionPart.padEnd(2, '0')
  const paise = Number(whole) * 100 + Number(fraction)
  if (!Number.isSafeInteger(paise)) {
    return null
  }
  return paise
}

export function formatInrInput(paise: number): string {
  const safe = Number.isSafeInteger(paise) ? paise : 0
  const whole = Math.trunc(safe / 100)
  const fraction = safe % 100
  return `${whole}.${String(fraction).padStart(2, '0')}`
}

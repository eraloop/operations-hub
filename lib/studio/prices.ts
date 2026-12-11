/**
 * A safety net under "never invent a price": the amounts written with a
 * currency in the AI's text that are neither a price of the catalog nor in what
 * the person typed. The person is told to check them before publishing.
 */

/** 15,000 XAF · 15 000 FCFA · 15.000 F CFA · 15000 F */
const AMOUNT = /(\d{1,3}(?:[ .,  ]\d{3})+|\d+)\s?(XAF|FCFA|F\s?CFA|CFA|F)(?![\p{L}\p{N}])/giu

const valueOf = (digits: string) => Number(digits.replace(/[^\d]/g, ''))

/** The currency amounts in a text, as written and as numbers. */
export function amountsIn(text: string): { text: string; value: number }[] {
  return [...text.matchAll(AMOUNT)]
    .filter((match) => match[2] !== 'f' && match[2] !== 'cfa') // "f" or "cfa" in small letters is a word, not a currency
    .map((match) => ({ text: match[0].trim(), value: valueOf(match[1]) }))
    .filter((amount) => amount.value >= 100)
}

/** Amounts in the texts that the business did not give: neither its prices nor numbers it typed. */
export function unknownPrices(texts: string[], known: { prices: number[]; typed: string }): string[] {
  const allowed = new Set(known.prices)
  for (const match of known.typed.matchAll(/\d{1,3}(?:[ .,  ]\d{3})+|\d+/g)) allowed.add(valueOf(match[0]))
  const found = new Map<number, string>()
  for (const text of texts) {
    for (const amount of amountsIn(text)) if (!allowed.has(amount.value) && !found.has(amount.value)) found.set(amount.value, amount.text)
  }
  return [...found.values()]
}

'use client'

import { LangProvider } from '@/components/lang-provider'
import { fr } from '@/lib/i18n/fr'

/**
 * The French screens. A module of its own, so that the French (which grows with every screen) is a chunk that only a person who reads French loads,
 * is cached by the browser, and is not sent again with the page each time it is shown again.
 */
export function FrenchProvider({ children }: { children: React.ReactNode }) {
  return (
    <LangProvider lang="fr" dict={fr}>
      {children}
    </LangProvider>
  )
}

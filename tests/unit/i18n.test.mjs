// The staff screens in French: the translator, the dictionary, and a check that every text a translated screen shows has its French (npm run test:unit).
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { LangProvider } from '@/components/lang-provider'
import { interpolate, isSingular, LANGS, localeOf, makeTranslator, msg, toLang } from '@/lib/i18n'
import { formatXaf } from '@/lib/plans'
import { fr } from '@/lib/i18n/fr'
import { parseWinback } from '@/lib/today/format'

import { reset, state } from '../mocks/state.mjs'
import { authState } from './review-mocks/review-auth.mjs'
import { jar, resetJar } from './review-mocks/review-next-headers.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))

describe('the translator', () => {
  const french = makeTranslator('fr', { Today: 'Aujourd’hui', 'Hello {name}': 'Bonjour {name}', '{n} visit': '{n} visite', '{n} visits': '{n} visites' })
  const english = makeTranslator('en', null)

  test('English shows the text itself; French shows its French, and the English of what has none', () => {
    assert.equal(english.t('Today'), 'Today')
    assert.equal(french.t('Today'), 'Aujourd’hui')
    assert.equal(french.t('Not translated yet'), 'Not translated yet')
    assert.equal(makeTranslator('fr', null).t('Today'), 'Today', 'French without a dictionary is English')
    assert.equal(makeTranslator('en', { Today: 'Aujourd’hui' }).t('Today'), 'Today', 'English never reads a dictionary')
  })

  test('values go in by name; a name with no value stays as it is; values are text, never a pattern', () => {
    assert.equal(french.t('Hello {name}', { name: 'Ada' }), 'Bonjour Ada')
    assert.equal(english.t('Hello {name}', { name: 'Ada' }), 'Hello Ada')
    assert.equal(english.t('Hello {name} and {other}', { name: 'Ada' }), 'Hello Ada and {other}')
    assert.equal(english.t('Hello {name}', { name: '$& {name} $1' }), 'Hello $& {name} $1')
    assert.equal(interpolate('{n} h', { n: 0 }), '0 h')
    assert.equal(interpolate('No values'), 'No values')
    assert.equal(interpolate('{toString}', {}), '{toString}', 'a name the object happens to have is not a value')
  })

  test('a text that is also a word of Object is only a text', () => {
    const dict = { ok: 'd’accord' }
    for (const word of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) assert.equal(makeTranslator('fr', dict).t(word), word, word)
  })

  test('a count: English has one for exactly one; French for nought and one; the count is {n}', () => {
    assert.deepEqual([0, 1, 2].map((n) => english.tn(n, '{n} visit', '{n} visits')), ['0 visits', '1 visit', '2 visits'])
    assert.deepEqual([0, 1, 2, 21].map((n) => french.tn(n, '{n} visit', '{n} visits')), ['0 visite', '1 visite', '2 visites', '21 visites'])
    assert.equal(isSingular('fr', 1.5), true, 'one and a half is still singular in French')
    assert.equal(isSingular('en', 1.5), false)
    assert.equal(english.tn(3, '{n} of {total}', '{n} of {total}', { total: 9 }), '3 of 9')
  })

  test('languages and locales', () => {
    assert.deepEqual([...LANGS], ['en', 'fr'])
    assert.equal(toLang('fr'), 'fr')
    for (const bad of ['FR', 'fr-FR', '', null, undefined, 'de', 3]) assert.equal(toLang(bad), null, String(bad))
    assert.deepEqual([localeOf('en'), localeOf('fr')], ['en-GB', 'fr-FR'])
    assert.equal(msg('A text'), 'A text')
  })

  test('amounts in francs follow the language: a comma in English, a space in French', () => {
    assert.equal(formatXaf(12000), '12,000 XAF')
    assert.equal(formatXaf(12000, 'en'), '12,000 XAF')
    assert.match(formatXaf(12000, 'fr'), /^12[\s\u00a0\u202f]000 XAF$/)
    assert.match(formatXaf(1234567, 'fr'), /^1[\s\u00a0\u202f]234[\s\u00a0\u202f]567 XAF$/)
    assert.equal(formatXaf(950, 'fr'), '950 XAF')
  })
})

describe('the dictionary', () => {
  const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

  test('every French is written, keeps the values of its English, and is not the English again by mistake', () => {
    const entries = Object.entries(fr)
    assert.ok(entries.length > 100, 'the dictionary has what the translated screens need')
    for (const [english, french] of entries) {
      assert.ok(french.trim().length > 0, `empty French for "${english}"`)
      assert.equal(french, french.trim(), `spaces around the French of "${english}"`)
      assert.equal(english, english.trim(), `spaces around "${english}"`)
      assert.ok(!/\n/.test(english), `a line break in "${english}"`)
      assert.deepEqual(placeholders(french), placeholders(english), `the values of "${english}" are not those of its French`)
    }
  })

  test('what is said about one person, whoever they are, is said without he or she, in French too', () => {
    // (written out: “they” is often several customers or things, where the French plural is right)
    const aboutAnyone = [
      'They lose access at once.',
      'Everything they did stays.',
      'Done: they will not come up again for 30 days.',
      'They agree to this one too',
      'They agree to these too',
      'They were not on the waitlist any more.',
      'Added to the waitlist. If a time is free that day, they get an offer on WhatsApp within a minute.',
    ]
    for (const english of aboutAnyone) {
      assert.ok(Object.hasOwn(fr, english), `"${english}" has a French`)
      assert.doesNotMatch(fr[english], /\b(?:il|elle|ils|elles)\b/i, `"${english}" is about anyone: no gender in "${fr[english]}"`)
    }
  })

  test('the French is French: no straight apostrophe in the French where a curly one is used, and no leftover English markers', () => {
    for (const [english, french] of Object.entries(fr)) {
      assert.doesNotMatch(french, /\b(?:TODO|FIXME|XXX)\b/, english)
      assert.doesNotMatch(french, /[A-Za-z]'[A-Za-z]/, `a straight apostrophe in the French of "${english}": use ’`)
    }
  })
})

// ---- every text a translated screen shows has its French ---------------------------------------------------------------

const SKIP = new Set(['node_modules', '.next', 'ui'])
function* sources(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name) || name.startsWith('.')) continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) yield* sources(full)
    else if (/\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts')) yield full
  }
}

/** The arguments of each call of `name(` in a source, as text, respecting strings, templates and brackets. */
function callsOf(source, name) {
  const calls = []
  const pattern = new RegExp(`(?<![\\w.$])${name}\\(`, 'g')
  let match
  while ((match = pattern.exec(source))) {
    let i = match.index + match[0].length
    const args = []
    let depth = 0
    let current = ''
    for (; i < source.length; i++) {
      const c = source[i]
      if (c === "'" || c === '"' || c === '`') {
        let j = i + 1
        while (j < source.length && source[j] !== c) j += source[j] === '\\' ? 2 : 1
        current += source.slice(i, j + 1)
        i = j
        continue
      }
      if ('([{'.includes(c)) depth++
      if (')]}'.includes(c)) {
        if (depth === 0) break
        depth--
      }
      if (c === ',' && depth === 0) {
        args.push(current.trim())
        current = ''
        continue
      }
      current += c
    }
    if (current.trim()) args.push(current.trim())
    calls.push(args)
  }
  return calls
}

/** The text of a quoted argument (one string, nothing joined to it), or null when it is not one. */
function literal(arg) {
  const m = /^(['"])((?:[^\\]|\\.)*)\1$/s.exec(arg ?? '')
  if (!m || m[2].includes(m[1] === "'" ? "'" : '"') && /(?<!\\)['"]/.test(m[2]) && false) return null
  return m[2].replace(/\\(['"\\])/g, '$1').replace(/\\n/g, '\n')
}

/** A page whose header says it is translated (`<PageHeader translated …>`): its title and description are texts to be found in the French. */
const hasTranslatedHeader = (source) => /<PageHeader\b[^>]*\btranslated\b/s.test(source)

/** Texts a translated screen passes to `t` as something other than one quoted text (the text is marked with msg() where it is written). */
const DYNAMIC_T = new Set(['item.title', 'cameFrom.what', 'group.label', 'mod.label', 'page.label', 'tab.label', 'day.label', 'idle', 'OVERLAP', 'refusal', 'PAST_SALE_REFUSAL', 'stylistMsg', 'stylistProblem', 'RISK_LABELS[level].label', 'VALUE_LABELS.vip', 'risk.meaning', 'risk.label', 'result.reason', 'soldProblem', 'choice.label', 'label[status]', "label ?? msg('Share link / QR')", 'label', 'text', 'PACKAGE_STATE_LABELS[p.state]', 'description', 'roleLabel(person.role)', 'roleLabel(role)', 'ROLE_HELP[role]', 'ROLE_WORDS[role]', 'name', 'RISK_LABELS[insight.risk_level].label', 'RISK_LABELS[insight.risk_level].meaning', 'group.name', 'group.description', 'found.message', 'batch.message', 'phone.error', 'candidate.problem', 'result.message', 'label[set]', 'place', 'UNIT_STATUS_LABELS.sold', 'wayLabel(friend.via)', 'STATUS[grant.status].label', 'error.message'])

/** A source without its comments (an example in a comment is not a text of a screen). */
const withoutComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')

const dynamic = []

/** Every text the sources ask to have translated, with where it is. */
function wanted() {
  const found = []
  dynamic.length = 0
  for (const dir of ['app', 'components', 'lib']) {
    for (const file of sources(path.join(root, dir))) {
      const where = path.relative(root, file)
      // (the translator itself, and the French, are not screens)
      if (where.startsWith('lib/i18n/')) continue
      const source = withoutComments(readFileSync(file, 'utf8'))
      const add = (text, how) => text !== null && found.push({ text, where, how })
      // (a page where `t` means something else asks for its translator under another name: `const { t: words } = await getT()`)
      const names = /\bt: words\b/.test(source) ? ['t', 'words'] : ['t']
      for (const [first] of names.flatMap((name) => callsOf(source, name))) {
        if (first?.startsWith('`')) assert.fail(`${where}: t(${first.slice(0, 40)}…) uses a template: write the text with {name} and give the values`)
        if (literal(first) === null && first !== undefined) dynamic.push({ expression: first, where })
        add(literal(first), 't')
      }
      for (const [, one, many] of callsOf(source, 'tn')) {
        add(literal(one), 'tn')
        add(literal(many), 'tn')
      }
      for (const [first] of callsOf(source, 'msg')) add(literal(first), 'msg')
      for (const m of source.matchAll(/<T(?:\s[^>]*)?>\s*([^<>{}]+?)\s*<\/T>/g)) add(m[1].replace(/\s+/g, ' '), 'T')
      for (const m of source.matchAll(/<T(?:\s[^>]*)?>\s*\{(['"])((?:[^\\]|\\.)*?)\1\}\s*<\/T>/g)) add(m[2].replace(/\\(['"\\])/g, '$1'), 'T')
      for (const m of source.matchAll(/<Rich\b[^>]*?\btext="([^"]*)"/gs)) add(m[1].replace(/\s+/g, ' '), 'Rich')
      // The title and description of a page are plain text the header translates.
      if (hasTranslatedHeader(source)) {
        for (const m of source.matchAll(/\b(?:title|description)="([^"{}]*)"/g)) add(m[1], 'PageHeader')
      }
    }
  }
  return found
}

describe('what the screens ask for, and what the dictionary has', () => {
  const asked = wanted()

  test('there is something to check (the scanner finds the translated screens)', () => {
    assert.ok(asked.length > 100, `only ${asked.length} texts found`)
    for (const needle of ['Reply to', 'Today', 'Sign out', 'Nobody yet.']) assert.ok(asked.some((a) => a.text === needle), needle)
    // (the pages whose header is translated are found by what they say, not listed by hand)
    for (const page of ['today', 'team', 'resellers']) assert.ok(asked.some((a) => a.where === `app/(app)/${page}/page.tsx` && a.how === 'PageHeader'), `the header of ${page}`)
  })

  test('a text that is not written in the call is one of the few that are marked where they are written (so that none is missed)', () => {
    // (a table of labels, each written with msg() where the table is: `STATUS_LABELS[item.status]`, and the two helpers that return such a label)
    const TABLE = /^[A-Z][A-Z_]*\[[\w.]+\]$|^(?:depositLabel|mediumLabel)\([\w.]+\)!?$|^msg\('(?:[^'\\]|\\.)*'\)$/
    const unknown = dynamic.filter((d) => !DYNAMIC_T.has(d.expression) && !TABLE.test(d.expression)).map((d) => `${d.expression}  (${d.where})`)
    assert.deepEqual(unknown, [], 't() of something that is not a quoted text: write the text, or mark it with msg() where it is written and list it in DYNAMIC_T')
  })

  test('no two files give a different French to one English text, and a text is given once', async () => {
    const files = ['shell', 'today', 'team', 'visits', 'appointments', 'inbox', 'contacts', 'catalog', 'rewards', 'events', 'giveaways']
    const seen = new Map()
    const twice = []
    for (const file of files) {
      const mod = await import(`@/lib/i18n/fr/${file}`)
      for (const key of Object.keys(mod[file])) {
        if (seen.has(key)) twice.push(`"${key}" is in ${seen.get(key)} and in ${file}`)
        seen.set(key, file)
      }
    }
    assert.deepEqual(twice, [], 'a text given in two files (one would silently replace the other)')
    assert.equal(seen.size, Object.keys(fr).length, 'all the files are in the dictionary (and the dictionary has nothing else)')
  })

  test('every text asked for has a French', () => {
    const missing = asked.filter((a) => !Object.hasOwn(fr, a.text))
    // (for the person translating: I18N_LIST=file writes what is missing, as JSON lines)
    if (process.env.I18N_LIST) writeFileSync(process.env.I18N_LIST, [...new Set(missing.map((a) => a.text))].map((text) => JSON.stringify(text)).join('\n'))
    assert.deepEqual(
      missing.map((a) => `${a.text}  (${a.where}, ${a.how})`),
      [],
      'texts shown by a screen that has no French',
    )
  })

  test('every French is used by a screen (nothing is kept that nothing asks for)', () => {
    const used = new Set(asked.map((a) => a.text))
    const unused = Object.keys(fr).filter((key) => !used.has(key))
    assert.deepEqual(unused, [], 'French that no screen asks for (a text that was changed, or a screen not wired)')
  })
})

/** Words in a translated file that are not for translating: brands, units, an example address. */
const NOT_TEXT = /^(?:XAF|WhatsApp|Operations Hub|name@example\.com|\/price|OK|Promise|Record|Array|Set|Map|Partial|Pick|Omit)$/

/** English that a translated file shows without asking for a French: text between tags, and the words of some attributes. */
function bareEnglish() {
  const found = []
  for (const dir of ['app', 'components', 'lib']) {
    for (const file of sources(path.join(root, dir))) {
      const where = path.relative(root, file)
      if (where.startsWith('lib/i18n/') || !file.endsWith('.tsx')) continue
      let source = withoutComments(readFileSync(file, 'utf8'))
      // (a file is a translated screen when it asks for translations itself)
      if (!/\buseT\(|\bgetT\(|<T>/.test(source)) continue
      source = source.replace(/<T(?:\s[^>]*)?>[\s\S]*?<\/T>/g, '')
      // (a piece of code written in a sentence, `<code>.csv</code>`, and the keys of the parts given to a sentence, `parts={{ a: <b>x</b>, b: … }}`, are not text)
      source = source.replace(/<code>[^<]*<\/code>/g, '').replace(/>\s*,\s*\w+:\s*</g, '><')
      for (const m of source.matchAll(/>([^<>{}=;&|()]+)</g)) {
        const text = m[1].replace(/\s+/g, ' ').trim()
        // (a type written in the file, such as `rows: Row[]`, is not text)
        if (/[A-Za-z]{3,}/.test(text) && !NOT_TEXT.test(text) && !/\[\]|\bRecord\b|: (?:string|number|boolean)\b|\breturn\b|\bcase\b/.test(text)) found.push({ where, text })
      }
      // A table of labels written with msg() is only marked: shown as it is, it stays English. It is shown through t().
      for (const m of source.matchAll(/\{\s*(?!LANG_NAMES)([A-Z][A-Z_]*(?:LABELS|NOTE|NAMES|STATES)\[[^}\]]*\])\s*\}/g)) found.push({ where, text: `{${m[1]}} shown without t()` })
      for (const m of source.matchAll(/\b(?:placeholder|aria-label|alt|tooltip|label|pendingLabel|submitLabel)="([^"{}]+)"/g)) {
        if (/[A-Za-z]{3,}/.test(m[1]) && !NOT_TEXT.test(m[1])) found.push({ where, text: m[0] })
      }
    }
  }
  return found
}

describe('a translated file does not show English it did not ask a French for', () => {
  test('every text between tags and every label is asked for through t() or <T>', () => {
    assert.deepEqual(
      bareEnglish().map((b) => `${b.text}  (${b.where})`),
      [],
      'English written straight into a translated screen',
    )
  })
})

describe('the resellers’ list in French', () => {
  test('the month, the amounts, the sentences and the names the database could not give are all in French', async () => {
    const { ResellerMonthView } = await import('@/app/(app)/resellers/_components/reseller-month')
    const { groupByReseller, parseSales } = await import('@/lib/resellers/format')
    const sale = { reseller_id: 'r1', reseller_name: '', visit_id: 'v1', sold_at: '2026-12-15T09:30:00+00:00', buyer_name: '', items: '', subtotal: 12000, discount: 0, paid: 12000 }
    const groups = groupByReseller(parseSales([sale]), [])
    const view = (lang, dict, list, month = '2026-12') => renderToStaticMarkup(h(LangProvider, { lang, dict }, h(ResellerMonthView, { month, thisMonth: '2026-12', groups: list, timeZone: 'UTC' })))
    const french = view('fr', fr, groups)
    for (const text of ['décembre 2026', '1 vente en décembre 2026', 'Un revendeur', 'à un client', 'Aucun article', 'vendu : 12', 'payé : 12']) assert.ok(french.includes(text), `French: "${text}"`)
    assert.match(french, /12[\s\u00a0\u202f]000 XAF/, 'the amounts have a space between thousands')
    for (const text of ['December', 'A reseller', 'A customer', 'Nothing listed', 'sold', 'sales in']) assert.ok(!french.includes(text), `no English left: "${text}"`)
    const empty = view('fr', fr, [], '2026-10')
    assert.ok(empty.includes('Aucune vente enregistrée en octobre 2026'), 'a month with no sale')
    const english = view('en', null, groups)
    for (const text of ['December 2026', '1 sale in December 2026', 'A reseller', 'to a customer', 'Nothing listed', '12,000 XAF']) assert.ok(english.includes(text), `English: "${text}"`)
  })
})

describe('a screen in French', () => {
  test('the Today board speaks French when the language is French, and English otherwise', async () => {
    const { TodayBoard } = await import('@/app/(app)/today/_components/today-board')
    const props = {
      replies: [{ id: 'c1', name: 'Ada', preview: 'Bonjour', at: '2026-12-14T07:00:00Z', unread: 3 }],
      confirms: [{ id: 'a1', name: 'Bo', service: 'Braids', startsAt: '2026-12-16T09:00:00Z' }],
      showConfirm: true,
      winback: parseWinback({ total: 1, people: [{ contact_id: 'c2', name: 'Cy', phone: '+237670000003', last_visit_at: '2026-09-01T10:00:00Z', visits: 1 }] }),
      timeZone: 'UTC',
      language: 'fr',
      businessName: 'Salon Ama',
      bookingUrl: null,
      now: Date.parse('2026-12-14T10:00:00Z'),
    }
    const french = renderToStaticMarkup(h(LangProvider, { lang: 'fr', dict: fr }, h(TodayBoard, props)))
    for (const text of ['À répondre', 'Confirmer', 'Faire revenir', 'Écrire sur WhatsApp', 'Pas maintenant', 'En attente depuis 3 h', '3 messages', '1 visite', 'dernière visite il y a 104 jours']) {
      assert.ok(french.includes(text), `French: "${text}"`)
    }
    for (const text of ['Reply to', 'Win back', 'Not now', 'Waiting']) assert.ok(!french.includes(text), `no English left: "${text}"`)
    assert.match(french, /mer\.? 16 déc\.? 2026/i, 'the date is in French too')
    const english = renderToStaticMarkup(h(TodayBoard, props))
    for (const text of ['Reply to', 'Win back', 'Waiting 3 h', '3 messages', '1 visit', 'last came 104 days ago']) assert.ok(english.includes(text), `English: "${text}"`)
    const withProvider = renderToStaticMarkup(h(LangProvider, { lang: 'en', dict: null }, h(TodayBoard, props)))
    assert.equal(withProvider.replace(/<!-- -->/g, ''), english.replace(/<!-- -->/g, ''), 'English with or without a provider is the same')
  })
})

describe('Contacts in French', () => {
  const view = (lang, element) => renderToStaticMarkup(h(LangProvider, { lang, dict: lang === 'fr' ? fr : null }, element))
  const rule = {
    id: 'r1',
    active: true,
    startsOn: '2026-12-01',
    validDays: 60,
    terms: { audience: 'customers', kind: 'visits', target: 'Hair', needed: 3, windowKind: 'from_first', windowMonths: 3, calendarPeriod: null, reward: { kind: 'percent', percent: 15, amount: null, item: null, text: null } },
    ids: { categoryId: 'c1', itemId: null, rewardItemId: null },
  }

  test('a customer’s rewards: the rule, how far they are, and the reward, in the language of the screen', async () => {
    const { ContactRewards } = await import('@/app/(app)/contacts/_components/contact-rewards')
    const grant = { id: 'g1', code: 'RW1A2B3C', status: 'available', earnedOn: '2026-12-10', validUntil: '2027-02-08', usedAt: null, withdrawnReason: null, reward: { kind: 'percent', percent: 15, amount: null, item: null, text: null } }
    const props = { contactId: 'c1', isReseller: false, rules: [rule], progress: [{ ruleId: 'r1', state: 'counting', counted: 2, needed: 3, windowEnd: '2027-01-31' }], grants: [grant] }
    const french = view('fr', h(ContactRewards, props))
    assert.ok(french.includes('2 sur 3, jusqu’au'), 'the progress')
    assert.ok(french.includes('15 % de réduction'), 'the reward')
    assert.doesNotMatch(french, /2 of 3|until|off their next visit/)
    const english = view('en', h(ContactRewards, props))
    assert.match(english, /2 of 3, until 31 Jan 2027/)
    assert.match(english, /15% off their next visit/)
  })

  test('packages: the state badge and the offer line are French, the English is as it was', async () => {
    const { ContactPackages } = await import('@/app/(app)/contacts/_components/contact-packages')
    const pkg = (state) => ({ id: state, name: 'Braids x5', catalogItemId: null, categoryId: null, covers: 'Braids', usesTotal: 5, usesUsed: 5, usesLeft: 0, expiresOn: '2027-03-01', state, pricePaid: 80000, soldAt: '2026-12-01T10:00:00Z', cancelledAt: null, cancelNote: null, refundedAmount: null, soldOn: '2026-12-01' })
    const props = { contactId: 'c1', packages: [pkg('used_up'), pkg('expired'), pkg('cancelled')], offers: [], canChange: false, canMessage: false }
    const french = view('fr', h(ContactPackages, props))
    for (const word of ['Épuisé', 'Expiré', 'Annulé']) assert.ok(french.includes(word), word)
    for (const word of ['Used up', 'Expired', 'Cancelled']) assert.ok(!french.includes(word), `no English: ${word}`)
    assert.match(view('en', h(ContactPackages, props)), /Used up/)
  })

  test('the summary of an offer in both languages', async () => {
    const { offerSummary, validity } = await import('@/lib/packages/format')
    const offer = { uses: 5, priceAmount: 80000, validDays: 180 }
    assert.equal(offerSummary(offer), '5 uses · 80,000 XAF · 6 months')
    assert.equal(offerSummary({ ...offer, uses: 1, validDays: 365 }), '1 use · 80,000 XAF · 1 year')
    const words = makeTranslator('fr', fr)
    assert.match(offerSummary(offer, words), /^5 utilisations · 80[\s  ]000 XAF · 6 mois$/)
    assert.equal(validity(45, words), '45 jours')
    assert.equal(validity(730, words), '2 ans')
    assert.equal(validity(30), '1 month')
  })

  test('what the actions refuse with (a field error) is shown in French, and the tag limits say what the numbers are', async () => {
    const { FieldError } = await import('@/components/ui/field')
    assert.ok(view('fr', h(FieldError, null, 'Enter a name')).includes('Saisissez un nom'))
    assert.ok(view('en', h(FieldError, null, 'Enter a name')).includes('Enter a name'))
    assert.ok(view('fr', h(FieldError, null, 'Not a text of any screen')).includes('Not a text of any screen'), 'what has no French stays as it is')
    const tags = await import('@/lib/contacts/tags')
    assert.equal(tags.TAG_TOO_LONG_MESSAGE, `Tags are limited to ${tags.TAG_MAX_LENGTH} characters`)
    assert.equal(tags.TAG_TOO_LONG_SENTENCE, `Tags are limited to ${tags.TAG_MAX_LENGTH} characters.`)
    assert.equal(tags.TAG_AT_MOST_LENGTH, `At most ${tags.TAG_MAX_LENGTH} characters`)
    assert.equal(tags.TAG_COUNT_MESSAGE, `At most ${tags.MAX_TAGS_PER_CONTACT} tags`)
  })

  test('the problems of a spreadsheet import are said in the language of the screen', async () => {
    const { prepareImport } = await import('@/lib/contacts/csv')
    const mapping = ['phone', 'email']
    const records = [['+237670000001', 'x@y.cm'], ['+237670000001', 'bad'], ['', 'a@b.cm'], ['12', '']]
    const messages = (words) => prepareImport(records, mapping, { defaultRegion: 'CM', dateOrder: 'dmy', words }).issues.map((i) => i.message)
    assert.deepEqual(messages(undefined), [
      'Duplicate of line 2 (+237 6 70 00 00 01)',
      'No phone number',
      'Not a valid phone number: "12"',
    ])
    assert.deepEqual(messages(makeTranslator('fr', fr)), [
      'Doublon de la ligne 2 (+237 6 70 00 00 01)',
      'Pas de numéro de téléphone',
      'Numéro de téléphone non valide : « 12 »',
    ])
  })

  test('where a customer came from: the names the system gives are said in French, the business’s own words are kept', async () => {
    const { sourceName, describeRules } = await import('@/lib/customers/insights')
    const french = makeTranslator('fr', fr)
    assert.equal(sourceName('walk_in', french.t), 'passage en boutique')
    assert.equal(sourceName('instagram_ad', french.t), 'instagram ad')
    assert.equal(sourceName('walk_in', makeTranslator('en', null).t), 'walk in')
    assert.match(describeRules({ sources: ['walk_in', 'whatsapp'] }, {}, french).join(' '), /passage en boutique/)
  })

  test('a friend’s dates are the business’s days, not “Invalid Date”', async () => {
    const { ContactInvitesCard } = await import('@/app/(app)/contacts/_components/contact-invites')
    const { parseContactInvites } = await import('@/lib/invites/staff')
    const invites = parseContactInvites({
      code: 'ABCDEFGH',
      invited_by: null,
      brought: [{ contact_id: 'c1', name: 'Neo', via: 'booking', since: '2026-12-02T23:30:00Z', first_visit_at: '2026-12-03T10:00:00Z' }],
    })
    const props = { contactId: 'c9', invites, linkBase: 'https://hub.example/c/k/join/', canSetInviter: true, timeZone: 'Africa/Douala' }
    const french = view('fr', h(ContactInvitesCard, props))
    assert.doesNotMatch(french, /Invalid Date/)
    assert.match(french, /par réservation, 3 déc/, '23:30 UTC is already the 3rd in Douala')
    assert.match(view('en', h(ContactInvitesCard, props)), /by booking, 3 Dec 2026/)
  })
})

describe('Catalog, Rewards and Events in French', () => {
  const view = (lang, element) => renderToStaticMarkup(h(LangProvider, { lang, dict: lang === 'fr' ? fr : null }, element))
  const english = /\b(?:Reward|Rule|Customers?|Unit|Units|Event|Events|Sold|Held|Waiting|earned|valid until|signed up|Looking|For sale|Kept back|Delete|Edit|Cancel|Publish|Services|Products|Packages)\b/

  test('the rules and the rewards: sentences, labels and dates are French', async () => {
    const { RewardsManager } = await import('@/app/(app)/rewards/_components/rewards-manager')
    const { EarnedRewards, WhoIsClose } = await import('@/app/(app)/rewards/_components/rewards-board')
    const { PendingRewards } = await import('@/app/(app)/rewards/_components/pending-rewards')
    const rule = {
      id: 'r1', active: true, startsOn: '2026-12-01', validDays: 60,
      terms: { audience: 'customers', kind: 'visits', target: 'Hair', needed: 3, windowKind: 'from_first', windowMonths: 3, calendarPeriod: null, reward: { kind: 'percent', percent: 15, amount: null, item: null, text: null } },
      ids: { categoryId: 'c1', itemId: null, rewardItemId: null },
    }
    const manager = view('fr', h(RewardsManager, { rules: [rule], categories: [], items: [], canEdit: true }))
    assert.ok(manager.includes('Un client qui a 3 visites (Hair) en 3 mois à partir de la première gagne 15 % de réduction sur sa prochaine visite.'), 'the rule as a sentence')
    assert.ok(manager.includes('Active depuis le') && manager.includes('Récompense valable : 60 j'))
    assert.doesNotMatch(manager, english)
    assert.match(view('en', h(RewardsManager, { rules: [rule], categories: [], items: [], canEdit: true })), /A customer who has 3 Hair visits within 3 months of the first earns 15% off their next visit\./)
    const earned = [
      { id: 'g1', contactId: 'c1', name: 'Ada', ruleId: 'r1', code: 'RW1A2B3C', status: 'available', earnedOn: '2026-12-10', validUntil: '2027-02-08', usedAt: null, withdrawnReason: null, reward: { kind: 'percent', percent: 15, amount: null, item: null, text: null } },
      { id: 'g2', contactId: 'c2', name: 'Bo', ruleId: 'r1', code: 'RW2', status: 'withdrawn', earnedOn: '2026-12-09', validUntil: '2027-02-07', usedAt: null, withdrawnReason: 'Erreur', reward: { kind: 'free_item', percent: null, amount: null, item: 'Nails', text: null } },
    ]
    const board = view('fr', h(EarnedRewards, { earned }))
    for (const text of ['gagnée le', 'valable jusqu’au', 'Reprise', 'En attente', 'Reprendre']) assert.ok(board.includes(text), text)
    assert.doesNotMatch(board, english)
    const close = view('fr', h(WhoIsClose, { close: [{ contactId: 'c1', name: 'Ada', ruleId: 'r1', counted: 2, needed: 3, windowEnd: '2027-01-31' }], rules: [rule] }))
    assert.ok(close.includes('2 sur 3') && close.includes('jusqu’au'))
    const pending = view('fr', h(PendingRewards, { rewards: [{ id: 'g3', contactId: 'c1', name: 'Ada', phone: '+237670000001', ruleId: 'r1', earnedAt: '2026-12-12T10:00:00Z', reward: { kind: 'percent', percent: 10, amount: null, item: null, text: null }, friends: [{ contactId: 'c9', name: 'Neo', phone: null, via: 'booking', event: null, at: '2026-12-11T10:00:00Z', paid: 12000 }] }] }))
    for (const text of ['À approuver', 'Approuver', 'Refuser', 'L’ami', 'première visite', 'par réservation', 'a payé']) assert.ok(pending.includes(text), text)
    assert.doesNotMatch(pending, /To approve|Decline|first visit|paid /)
  })

  test('stock by unit and the wanted list are French', async () => {
    const { UnitsManager } = await import('@/app/(app)/catalog/_components/units-manager')
    const { WantedRows } = await import('@/app/(app)/catalog/_components/wanted-list')
    const unit = (over = {}) => ({ id: 'u1', productId: 'p1', productName: 'HP EliteBook', serial: '5CG1', grade: 'a', batteryHealth: 92, specs: 'i7 · 16 GB', notes: null, priceAmount: null, price: 185000, imageUrls: [], withdrawn: false, status: 'available', receivedOn: '2026-12-01', soldAt: null, soldPrice: null, soldContactId: null, soldVisitId: null, warrantyUntil: null, hold: null, ...over })
    const props = { units: [unit(), unit({ id: 'u2', status: 'sold', soldAt: '2026-12-10T10:00:00Z', soldPrice: 170000, warrantyUntil: '2027-12-10' })], products: [{ id: 'p1', name: 'HP EliteBook', priceAmount: 185000 }], today: '2026-12-15', timeZone: 'UTC', soldShown: 100, isOwner: true }
    const fr1 = view('fr', h(UnitsManager, { ...props }))
    for (const text of ['Ajouter une unité', 'État A', 'batterie 92 %', 'N° de série 5CG1', 'En stock depuis le']) assert.ok(fr1.includes(text), text)
    assert.match(fr1, /185[\s  ]000 XAF/)
    assert.doesNotMatch(fr1, /Add unit|Grade A|battery|S\/N|In stock since/)
    const search = { id: 'w1', contactId: 'c1', customer: 'Ada', productId: 'p1', productName: 'HP EliteBook', terms: ['16gb'], maxPrice: 200000, minGrade: 'a', status: 'open', source: 'assistant', note: null, expiresOn: '2027-02-08', alerts: 1, lastAlertAt: null, createdAt: '2026-12-10T10:00:00Z', matches: 1, lastAlert: { unit: 'HP · État A', sentAt: '2026-12-11T10:00:00Z', answer: 'held', failed: null, onItsWay: false }, waiting: null }
    const rows = view('fr', h(WantedRows, { searches: [search, { ...search, id: 'w2', status: 'ended', source: 'staff', lastAlert: null, matches: undefined }], timeZone: 'UTC', showCustomer: true }))
    for (const text of ['jusqu’à 200', 'état A ou mieux', 'Demandé sur WhatsApp le', 'Prévenu pour HP · État A le', 'a gardé l’unité', '1 en vente correspond maintenant', 'Terminée par l’équipe', 'Ajouté par l’équipe le']) assert.ok(rows.includes(text), text)
    assert.doesNotMatch(rows, /up to|or better|Asked on|Told about|they held it|for sale fits|Ended by|Added by/)
  })

  test('events: the list, the dates and the labels are French', async () => {
    const { EventsManager } = await import('@/app/(app)/events/_components/events-manager')
    const { AttendeeList } = await import('@/app/(app)/events/_components/attendee-list')
    const event = { id: 'e1', key: 'k1', title: 'Atelier tresses', description: null, kind: 'in_person', location: 'Douala', onlineUrl: null, startsAt: '2026-12-20T09:00:00Z', endsAt: '2026-12-20T11:00:00Z', capacity: 20, status: 'published', signups: 5, attended: 2 }
    const manager = view('fr', h(EventsManager, { events: [event], canEdit: true, timeZone: 'Africa/Douala', linkBase: 'https://hub.example/c/k/event/', now: Date.parse('2026-12-15T10:00:00Z') }))
    for (const text of ['Nouvel événement', 'Publié', 'Sur place', 'Inscrits : 5 sur 20 places · Venus : 2', 'La liste']) assert.ok(manager.includes(text), text)
    assert.match(manager, /dim\.? 20 déc/i, 'the date is in French')
    assert.doesNotMatch(manager, /New event|Published|In person|signed up|The list/)
    const attendees = [{ id: 's1', contactId: 'c1', name: 'Ada', phone: '+237670000001', status: 'registered', via: 'app', attendedAt: null, signedUpAt: '2026-12-12T10:00:00Z' }]
    const list = view('fr', h(AttendeeList, { event, attendees, timeZone: 'Africa/Douala', link: 'https://hub.example/c/k/event/k1', now: Date.parse('2026-12-20T08:30:00Z') }))
    for (const text of ['Venu', 'Pas venu', 'Inscrit', 'leur appli', 'Ajouter à la liste']) assert.ok(list.includes(text), text)
    assert.doesNotMatch(list, /Did not come|Signed up|their app/)
  })

  test('the catalog: kinds, prices and stock are French; the shared picker and copy button too', async () => {
    const { CatalogManager } = await import('@/app/(app)/catalog/_components/catalog-manager')
    const { ContactPicker } = await import('@/components/contact-picker')
    const { CopyButton } = await import('@/components/copy-button')
    const category = { id: 'cat1', name: 'Coiffure', kind: 'service', description: null, message_label: null, is_active: true, show_on_checkin: true, include_in_winback: true, return_cycle_days: null, inactivity_days: null, sort_order: 0 }
    const item = (over = {}) => ({ id: 'i1', category_id: 'cat1', item_type: 'service', name: 'Tresses', description: null, image_urls: [], price_display: 'from', price_amount: 12000, duration_mins: 90, buffer_mins: 0, is_active: true, in_stock: true, stock_quantity: null, low_stock_threshold: 0, tracked_by_unit: false, deposit_amount: 5000, archived_at: null, visible_on_checkin: true, bookable_on_whatsapp: true, aftercare_notes: null, rebook_days: null, warranty_days: null, ...over })
    const items = [item(), item({ id: 'i2', item_type: 'product', name: 'Huile', price_display: 'fixed', price_amount: 8000, stock_quantity: 2, low_stock_threshold: 3, tracked_by_unit: false })]
    const html = view('fr', h(CatalogManager, { categories: [category], items, suggestions: {}, canEdit: true }))
    for (const text of ['Dès 12 000 XAF', 'Acompte 5 000 XAF', 'Service', 'Produit', '2 en stock', 'Tous les actifs', 'Nouvelle catégorie', '1 produit est presque épuisé ou en rupture']) assert.ok(html.replace(/[  ]/g, ' ').includes(text), text)
    assert.doesNotMatch(html, /New category|All active|In stock|low or out of stock|From 12/)
    const en = view('en', h(CatalogManager, { categories: [category], items, suggestions: {}, canEdit: true }))
    for (const text of ['From 12,000 XAF', 'Deposit 5,000 XAF', '2 in stock', '1 product is low or out of stock', 'All active']) assert.ok(en.includes(text), text)
    assert.ok(view('fr', h(CopyButton, { value: 'x' })).includes('Copier'))
    assert.ok(view('fr', h(ContactPicker, { value: null, onChange() {} })).includes('Rechercher un nom, un téléphone ou un e-mail'))
  })
})

describe('words with two meanings, and the small helpers of the owner screens', () => {
  const french = makeTranslator('fr', fr)
  const english = makeTranslator('en', null)

  test('a context after a bar is for the translators: it is never shown', () => {
    assert.equal(english.t('New|condition of an item'), 'New')
    assert.equal(french.t('New'), 'Nouvelle', 'the inbox’s button')
    assert.equal(french.t('New|condition of an item'), 'Neuf', 'an item’s condition')
    assert.equal(makeTranslator('fr', {}).t('New|condition of an item'), 'New', 'with no French: the English, without the context')
    assert.equal(english.t('Tags cannot contain commas, semicolons or |'), 'Tags cannot contain commas, semicolons or |', 'a bar at the end of a text is a bar')
    assert.equal(english.t('from|starting from a price'), 'from')
    assert.equal(french.t('from'), 'de')
    assert.equal(french.t('from|starting from a price'), 'à partir de')
  })

  test('units, packages, names and photo errors say themselves in the language of the screen', async () => {
    const { unitSummary, gradeLabel } = await import('@/lib/units/format')
    const unit = { grade: 'new', batteryHealth: null, specs: 'i7', serial: 'X1' }
    assert.equal(unitSummary(unit), 'New · i7 · S/N X1')
    assert.equal(unitSummary(unit, french), 'Neuf · i7 · N° de série X1')
    assert.equal(unitSummary({ ...unit, grade: 'a', batteryHealth: 92 }, french), 'État A · batterie 92 % · i7 · N° de série X1')
    assert.equal(gradeLabel('new', french.t), 'Neuf')
    assert.equal(gradeLabel('b', french.t), 'État B (légères traces d’usage)')
    const { coversText } = await import('@/lib/packages/format')
    assert.equal(coversText({ categoryId: 'c1', covers: 'Any Coiffure' }, french), 'Toute la catégorie Coiffure')
    assert.equal(coversText({ categoryId: 'c1', covers: 'Any Coiffure' }, english), 'Any Coiffure')
    assert.equal(coversText({ categoryId: null, covers: 'Tresses' }, french), 'Tresses')
    const { shownName } = await import('@/lib/i18n')
    assert.equal(shownName('A customer', french.t), 'Un client')
    assert.equal(shownName('Other', french.t), 'Other', 'a person’s own name is never translated, whatever it says')
    const { MediaError, mediaErrorText } = await import('@/lib/social/browser-media')
    assert.equal(mediaErrorText(new MediaError('Photos can be up to 25 MB.'), french.t), 'Les photos peuvent peser jusqu’à 25 Mo.')
    assert.equal(mediaErrorText(new MediaError('The upload failed: network down'), french.t), 'Le téléversement a échoué : network down')
    assert.equal(mediaErrorText(new MediaError('Photos can be up to 25 MB.'), english.t), 'Photos can be up to 25 MB.')
  })

  test('the rule of a reward as a sentence, in French, for every kind', async () => {
    const { ruleSentence } = await import('@/lib/rewards/sentence')
    const base = { audience: 'customers', kind: 'visits', target: 'Hair', needed: 3, minSpend: null, windowKind: 'from_first', windowMonths: 3, calendarPeriod: null, reward: { kind: 'percent', percent: 15, amount: null, item: null, text: null } }
    assert.equal(ruleSentence(base, 'fr'), 'Un client qui a 3 visites (Hair) en 3 mois à partir de la première gagne 15 % de réduction sur sa prochaine visite.')
    assert.equal(ruleSentence({ ...base, kind: 'items', target: 'Laptops', needed: 5, windowKind: 'calendar', windowMonths: null, calendarPeriod: 'year', audience: 'resellers' }, 'fr'), 'Un revendeur qui achète 5 articles (Laptops) dans la même année gagne 15 % de réduction sur sa prochaine visite.')
    assert.equal(ruleSentence({ ...base, kind: 'friends', target: null, needed: 2, windowKind: 'none', windowMonths: null, reward: { kind: 'free_item', percent: null, amount: null, item: 'Manucure', text: null } }, 'fr'), 'Un client qui amène 2 amis gagne en cadeau : Manucure.')
    assert.equal(ruleSentence({ ...base, kind: 'sales', target: 'Laptops', needed: 1, windowKind: 'none', windowMonths: null, audience: 'resellers' }, 'fr'), 'Un revendeur qui fait 1 vente de Laptops gagne 15 % de réduction sur sa prochaine visite.')
    assert.equal(ruleSentence(base), 'A customer who has 3 Hair visits within 3 months of the first earns 15% off their next visit.')
  })
})

describe('choosing the language', () => {
  test('the choice is kept on this browser for a year, for the whole site, and the page is shown again', async () => {
    const { chooseLanguage } = await import('@/components/lang-provider')
    const keep = { document: globalThis.document, window: globalThis.window }
    try {
      for (const [protocol, secure] of [['https:', true], ['http:', false]]) {
        globalThis.document = { cookie: '' }
        globalThis.window = { location: { protocol } }
        let shown = 0
        chooseLanguage('fr', () => shown++)
        assert.equal(shown, 1, 'the page is shown again')
        assert.equal(globalThis.document.cookie, `hub_lang=fr; path=/; max-age=31536000; samesite=lax${secure ? '; secure' : ''}`)
      }
    } finally {
      globalThis.document = keep.document
      globalThis.window = keep.window
    }
  })
})

describe('the language of a request', () => {
  beforeEach(() => {
    reset()
    resetJar()
    authState.role = 'staff'
  })
  const businessWrites = (language) => {
    state.tables.business_settings = () => ({ data: [{ customer_language: language }], error: null })
  }

  test('the one chosen on this browser; else the language the business writes to its customers in; else English', async () => {
    const { getLang, getT } = await import('@/lib/i18n/server')
    businessWrites('en')
    assert.equal(await getLang(), 'en')
    businessWrites('fr')
    assert.equal(await getLang(), 'fr', 'a business that writes in French is run in French')
    jar.values.set('hub_lang', 'en')
    assert.equal(await getLang(), 'en', 'what the person chose comes first')
    jar.values.set('hub_lang', 'fr')
    businessWrites('en')
    assert.equal(await getLang(), 'fr')
    for (const bad of ['de', 'FR', '', 'fr-FR', '<script>', 'x'.repeat(500)]) {
      jar.values.set('hub_lang', bad)
      businessWrites('fr')
      assert.equal(await getLang(), 'fr', `a cookie that is no language (${bad.slice(0, 12)}) is ignored: the business decides`)
    }
    resetJar()
    state.tables.business_settings = () => ({ data: null, error: { message: 'boom' } })
    assert.equal(await getLang(), 'en', 'when the business cannot be read: English')
    state.tables.business_settings = () => {
      throw new Error('down')
    }
    assert.equal(await getLang(), 'en', 'and when reading it fails: English too')
    jar.values.set('hub_lang', 'fr')
    const french = await getT()
    assert.deepEqual([french.lang, french.t('Reply to'), french.tn(2, '{n} visit', '{n} visits')], ['fr', 'À répondre', '2 visites'])
  })

  test('what an action says to the team is in their language', async () => {
    const { markWinback } = await import('@/app/(app)/today/actions')
    businessWrites('en')
    const english = await markWinback('not-an-id')
    assert.equal(english.message, 'This customer does not exist any more.')
    jar.values.set('hub_lang', 'fr')
    const french = await markWinback('not-an-id')
    assert.equal(french.message, 'Ce client n’existe plus.')
    state.rpc.mark_winback = () => ({ data: true, error: null })
    const done = await markWinback('0b000000-0000-4000-8000-0000000000c1')
    assert.equal(done.message, 'C’est noté : cette fiche ne réapparaîtra pas dans la liste avant 30 jours.')
  })

  test('the pages are given the language, and the menu changes it (what the layout and the menu are wired to)', () => {
    const source = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8')
    const layout = source('app/(app)/layout.tsx')
    assert.match(layout, /lang === 'fr' \? \(\s*<FrenchProvider>\{frame\}<\/FrenchProvider>/, 'French readers get the French provider (a chunk of their own)')
    assert.match(layout, /<LangProvider lang="en" dict=\{null\}>/, 'and the others get no dictionary')
    assert.doesNotMatch(layout, /@\/lib\/i18n\/fr/, 'the layout never sends the French itself')
    assert.match(source('components/french-provider.tsx'), /<LangProvider lang="fr" dict=\{fr\}>/)
    assert.match(source('components/nav-user-menu.tsx'), /chooseLanguage\(other, \(\) => router\.refresh\(\)\)/, 'the menu changes the language and shows the page again')
    const sidebar = source('components/app-sidebar.tsx')
    assert.match(sidebar, /<span>\{t\(mod\.label\)\}<\/span>/, 'the menu entries are translated')
    assert.match(sidebar, /tooltip=\{t\(mod\.label\)\}/, 'and so are their tooltips')
    assert.match(sidebar, /<span>\{t\(page\.label\)\}<\/span>/, 'and so are sub-menu pages')
    assert.match(source('components/page-header.tsx'), /translated && typeof title === 'string' \? <T>\{title\}<\/T> : title/, 'a plain title is translated only when the page says so')
    assert.match(source('components/page-header.tsx'), /translated && typeof description === 'string' \? <T>\{description\}<\/T> : description/, 'a plain description too')
    assert.match(source('components/lang-provider.tsx'), /return \(\) => \{[^}]*document\.documentElement\.lang = 'en'/s, 'leaving the translated pages, the page language goes back to English')
    assert.match(source('components/nav-user-menu.tsx'), /\{switchable \? \(/, 'the menu offers the switch only where it is asked to')
    assert.match(source('components/lang-provider.tsx'), /startsWith\(`\$\{LANG_COOKIE\}=`\)\)\) saveLanguage\(lang\)/, 'the first time on a browser, the language is kept')
    assert.match(source('app/(app)/layout.tsx'), /switchable/, 'the switch is offered where the screens can change')
    assert.doesNotMatch(source('app/(platform)/layout.tsx'), /switchable/, 'and not in the platform area')
  })
})

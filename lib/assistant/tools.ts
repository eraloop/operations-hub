/**
 * The assistant's tools: what the model may ask the app to do for the customer
 * who writes. Strict schemas (the API checks the shape); the values are checked
 * again here before anything runs. Booking tools exist only where the business
 * lets the assistant book; setting a product aside, only where products are in
 * stock. Never a contact or business id: the app fills those in.
 */
import type { BetaTool } from '@anthropic-ai/sdk/resources/beta/messages/messages'
import { z } from 'zod'

import { PARTS_OF_DAY } from '@/lib/appointments/waitlist'

export const HANDOVER_REASONS = ['customer_asked', 'complaint', 'health', 'payment', 'cannot_answer', 'other'] as const

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.')
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM, 24-hour clock.')
const ref = (prefix: string) => z.string().trim().toUpperCase().regex(new RegExp(`^${prefix}\\d{1,4}$`), `Use a reference like ${prefix}1.`)

export const TOOL_INPUTS = {
  find_times: z.object({ service: ref('S'), from_date: date.nullable(), days: z.number().int().min(1).max(14) }),
  book_appointment: z.object({ service: ref('S'), date, time }),
  move_appointment: z.object({ booking: ref('A'), date, time }),
  cancel_appointment: z.object({ booking: ref('A') }),
  join_waitlist: z.object({ service: ref('S'), date, part_of_day: z.enum(PARTS_OF_DAY) }),
  send_photos: z.object({ item: z.string().trim().toUpperCase().regex(/^[SPUH]\d{1,4}$/, 'Use a reference like S1, P1, U1 or H1.') }),
  reserve_product: z.object({ product: ref('P'), quantity: z.number().int().min(1, 'At least 1.').max(20, 'At most 20.') }),
  hold_unit: z.object({ unit: ref('U') }),
  release_hold: z.object({ hold: ref('H') }),
  want_unit: z.object({
    product: ref('P').nullable(),
    words: z.array(z.string().trim().min(1, 'No empty word.').max(40, 'At most 40 characters a word.')).max(4, 'At most 4 words.'),
    max_price: z.number().int().min(1).max(100_000_000).nullable(),
    min_grade: z.enum(['any', 'new', 'a', 'b', 'c']),
  }),
  stop_wanted: z.object({ search: ref('W') }),
  hand_over: z.object({ reason: z.enum(HANDOVER_REASONS), summary: z.string().trim().min(1).max(1500) }),
  stop_promotions: z.object({}),
} as const

export type ToolName = keyof typeof TOOL_INPUTS
export type ToolInput<N extends ToolName> = z.infer<(typeof TOOL_INPUTS)[N]>

export const BOOKING_TOOLS: readonly ToolName[] = ['find_times', 'book_appointment', 'move_appointment', 'cancel_appointment']
/** Only where the assistant books and the business turned the waitlist on. */
export const WAITLIST_TOOLS: readonly ToolName[] = ['join_waitlist']
/** Only where the catalog has a product in stock (one not sold unit by unit). */
export const PRODUCT_TOOLS: readonly ToolName[] = ['reserve_product']
/** Only where units (laptops…) are listed for sale. */
export const UNIT_TOOLS: readonly ToolName[] = ['hold_unit']
/** Wherever units can be held: the business sells by unit (even with none for sale now), or the customer holds one. */
export const HOLD_TOOLS: readonly ToolName[] = ['release_hold']
/** Where the business keeps a wanted list (it sells by unit and turned it on). */
export const WANTED_TOOLS: readonly ToolName[] = ['want_unit', 'stop_wanted']

const DEFINITIONS: Record<ToolName, Omit<BetaTool, 'name'>> = {
  find_times: {
    description:
      'Free appointment times for one service, day by day, in the business time zone. Call it before offering times, and offer only times it returns.',
    input_schema: {
      type: 'object',
      properties: {
        service: { type: 'string', description: 'The service reference from the catalog, e.g. "S2".' },
        from_date: { type: ['string', 'null'], description: 'The first day to look at, YYYY-MM-DD in the business time zone; null for today.' },
        days: { type: 'integer', description: 'How many days to look at, from 1 to 14.' },
      },
      required: ['service', 'from_date', 'days'],
      additionalProperties: false,
    },
  },
  book_appointment: {
    description:
      'Books the service for the customer who writes, at a time find_times returned. Only after the customer said yes to this exact service, day and time.',
    input_schema: {
      type: 'object',
      properties: {
        service: { type: 'string', description: 'The service reference, e.g. "S2".' },
        date: { type: 'string', description: 'YYYY-MM-DD, business time zone.' },
        time: { type: 'string', description: 'HH:MM, 24-hour clock, business time zone.' },
      },
      required: ['service', 'date', 'time'],
      additionalProperties: false,
    },
  },
  move_appointment: {
    description:
      "Moves one of the customer's upcoming bookings (a reference like \"A1\" from the system message) to a free time of the same length. Only after the customer said yes to the new day and time.",
    input_schema: {
      type: 'object',
      properties: {
        booking: { type: 'string', description: 'The booking reference, e.g. "A1".' },
        date: { type: 'string', description: 'The new day, YYYY-MM-DD.' },
        time: { type: 'string', description: 'The new time, HH:MM.' },
      },
      required: ['booking', 'date', 'time'],
      additionalProperties: false,
    },
  },
  cancel_appointment: {
    description: "Cancels one of the customer's upcoming bookings. Only after the customer clearly asked for it and confirmed.",
    input_schema: {
      type: 'object',
      properties: { booking: { type: 'string', description: 'The booking reference, e.g. "A1".' } },
      required: ['booking'],
      additionalProperties: false,
    },
  },
  join_waitlist: {
    description:
      'Puts the customer who writes on the waitlist for one day that has no free time for the service (find_times found none). When a time opens up that day, the app offers it to them on WhatsApp with buttons. Only after the customer said yes to waiting.',
    input_schema: {
      type: 'object',
      properties: {
        service: { type: 'string', description: 'The service reference, e.g. "S2".' },
        date: { type: 'string', description: 'The day, YYYY-MM-DD, business time zone.' },
        part_of_day: {
          type: 'string',
          enum: [...PARTS_OF_DAY],
          description: 'When that day suits them: any, morning (before 12:00), afternoon (12:00 to 17:00) or evening (from 17:00).',
        },
      },
      required: ['service', 'date', 'part_of_day'],
      additionalProperties: false,
    },
  },
  send_photos: {
    description:
      'Sends the photos of a catalog item, of one unit for sale, or of a unit held for the customer, to the customer on WhatsApp (up to three), with its name and price.',
    input_schema: {
      type: 'object',
      properties: { item: { type: 'string', description: 'The reference: a catalog item ("S3", "P1"), a unit ("U2") or a unit held for them ("H1").' } },
      required: ['item'],
      additionalProperties: false,
    },
  },
  reserve_product: {
    description:
      'Sets a product from the catalog aside for the customer who writes: the business keeps it for them for 14 days, and they pay when they pick it up there (no delivery). Only after the customer said yes to this product and how many.',
    input_schema: {
      type: 'object',
      properties: {
        product: { type: 'string', description: 'The product reference, e.g. "P2".' },
        quantity: { type: 'integer', description: 'How many in all, from 1 to 20 (if some is already set aside for them, the new total).' },
      },
      required: ['product', 'quantity'],
      additionalProperties: false,
    },
  },
  hold_unit: {
    description:
      'Holds one unit for sale (a reference like "U3": that very item, e.g. one laptop) for the customer who writes: the business keeps it for them for 3 days, and they pay when they pick it up there (no delivery). Only after the customer said yes to that unit.',
    input_schema: {
      type: 'object',
      properties: { unit: { type: 'string', description: 'The unit reference, e.g. "U3".' } },
      required: ['unit'],
      additionalProperties: false,
    },
  },
  release_hold: {
    description:
      'Ends a hold of a unit kept for the customer who writes (a reference like "H1" from the system message), when they no longer want it or want another one instead. Only when they said so.',
    input_schema: {
      type: 'object',
      properties: { hold: { type: 'string', description: 'The hold reference, e.g. "H1".' } },
      required: ['hold'],
      additionalProperties: false,
    },
  },
  want_unit: {
    description:
      'Adds a search to the wanted list for the customer who writes: when a unit for sale fits it (that product if one is given, every word in its name or the unit\'s details, at most that price, at least that condition), the app tells them on WhatsApp and they can hold it with a button. Only after the customer said yes to being told; ask what matters to them first. The same product and words again update that search.',
    input_schema: {
      type: 'object',
      properties: {
        product: { type: ['string', 'null'], description: 'A product sold by unit from the catalog, e.g. "P3"; null for any model.' },
        words: {
          type: 'array',
          items: { type: 'string' },
          description: 'Up to 4 short words or terms its name or details must have, e.g. ["16 GB", "i7"] or ["MacBook"]; empty when a product is given and nothing else matters.',
        },
        max_price: { type: ['integer', 'null'], description: 'Their top price in XAF; null for none.' },
        min_grade: {
          type: 'string',
          enum: ['any', 'new', 'a', 'b', 'c'],
          description: 'The lowest condition they accept: new, a (like new), b (light signs of use), c (visible wear), or any.',
        },
      },
      required: ['product', 'words', 'max_price', 'min_grade'],
      additionalProperties: false,
    },
  },
  stop_wanted: {
    description:
      'Ends one of the searches of the customer who writes on the wanted list (a reference like "W1" from the system message), when they no longer want to be told. Only when they said so.',
    input_schema: {
      type: 'object',
      properties: { search: { type: 'string', description: 'The search reference, e.g. "W1".' } },
      required: ['search'],
      additionalProperties: false,
    },
  },
  hand_over: {
    description:
      'Hands the chat over to a person on the team: you stop answering in it until they give it back. Afterwards, tell the customer in one or two sentences that a person will answer here.',
    input_schema: {
      type: 'object',
      properties: {
        reason: { type: 'string', enum: [...HANDOVER_REASONS], description: 'Why a person is needed.' },
        summary: { type: 'string', description: 'For the team: who, what they want, what you told them, what to check. A few sentences.' },
      },
      required: ['reason', 'summary'],
      additionalProperties: false,
    },
  },
  stop_promotions: {
    description: 'Records that the customer does not want offers or promotions any more (their marketing consent is withdrawn).',
    input_schema: { type: 'object', properties: {}, required: [], additionalProperties: false },
  },
}

/** The tools for a turn, in a fixed order (part of the cached prompt). */
export function assistantTools({
  canBook,
  waitlist = false,
  products = false,
  units = false,
  holds = false,
  wanted = false,
}: {
  canBook: boolean
  waitlist?: boolean
  products?: boolean
  units?: boolean
  holds?: boolean
  wanted?: boolean
}): BetaTool[] {
  return (Object.keys(DEFINITIONS) as ToolName[])
    .filter((name) => canBook || !BOOKING_TOOLS.includes(name))
    .filter((name) => (canBook && waitlist) || !WAITLIST_TOOLS.includes(name))
    .filter((name) => products || !PRODUCT_TOOLS.includes(name))
    .filter((name) => units || !UNIT_TOOLS.includes(name))
    .filter((name) => holds || units || !HOLD_TOOLS.includes(name))
    .filter((name) => wanted || !WANTED_TOOLS.includes(name))
    .map((name) => ({ name, ...DEFINITIONS[name], strict: true }))
}

export type ParsedToolCall = { [N in ToolName]: { name: N; input: ToolInput<N> } }[ToolName]

/** The call checked against its schema, or why it cannot run. */
export function parseToolCall(name: string, input: unknown): { ok: true; call: ParsedToolCall } | { ok: false; error: string } {
  if (!Object.hasOwn(TOOL_INPUTS, name)) return { ok: false, error: `There is no tool called ${name}.` }
  const parsed = TOOL_INPUTS[name as ToolName].safeParse(input ?? {})
  if (!parsed.success) return { ok: false, error: `Invalid input: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')}` }
  return { ok: true, call: { name, input: parsed.data } as ParsedToolCall }
}

import 'server-only'

import type { ChatImage, StoredMessage } from '@/lib/assistant/history'
import { WEEK, type BusinessKnowledge, type CatalogRow, type KnowledgeUnit, type WeekDay } from '@/lib/assistant/knowledge'
import { unitPrice } from '@/lib/units/format'
import { describeWanted } from '@/lib/wanted/format'
import { localTime } from '@/lib/appointments/calendar'
import { customerLanguage } from '@/lib/customer-language.mjs'
import { MEDIA_BUCKET } from '@/lib/inbox/queries'

import { businessDb } from '../business-db'
import { getWhatsAppApi } from '../meta'
import { supabaseAdmin } from '../supabase-admin'

export interface TurnContact {
  id: string
  full_name: string | null
  whatsapp_profile_name: string | null
  phone_e164: string | null
  wa_id: string | null
  whatsapp_user_id: string | null
  total_visits_count: number
  last_visit_at: string | null
  last_service_name: string | null
}

export interface TurnBooking {
  ref: string
  id: string
  startTime: string
  endTime: string
  serviceName: string | null
  status: string
}

export interface TurnData {
  knowledge: BusinessKnowledge
  bookingEnabled: boolean
  keywords: { booking: string[]; optOut: string[] }
  conversation: { id: string; assistant_last_reply_at: string | null }
  /** What earlier turns of the chat saw: customer messages stored later are new. */
  seenUntil: string | null
  contact: TurnContact
  bookings: TurnBooking[]
  /** Their prepaid packages with uses left. */
  packages?: TurnPackage[]
  /** Products set aside for them, not picked up yet. */
  reservations?: TurnReservation[]
  /** The units held for them (also in reservations), with references for the tools. */
  holds?: TurnHold[]
  /** Their open searches on the wanted list ("W1"…). */
  wanted?: TurnWanted[]
  chat: (StoredMessage & { wamid: string | null; media_url: string | null; created_at: string })[]
}

export interface TurnPackage {
  name: string
  covers: string | null
  /** It pays for any service of a category (covers is the category's name). */
  category: boolean
  left: number
  total: number
  /** Its last day (YYYY-MM-DD). */
  until: string
}

export interface TurnReservation {
  product: string
  quantity: number
  /** Its last day (YYYY-MM-DD). */
  until: string
  /** A hold of one unit: that unit in words (no serial number). */
  unit?: string | null
}

/** A unit held for the customer who writes ("H1"…): left out of the catalog, so here with what the tools need. */
export interface TurnHold {
  ref: string
  reservationId: string
  unitId: string
  productName: string
  grade: KnowledgeUnit['grade']
  batteryHealth: number | null
  specs: string | null
  price: number | null
  priceFrom: boolean
  photos: string[]
  until: string
}

/** A search of the customer who writes on the wanted list ("W1"…): told on WhatsApp when a unit fits. */
export interface TurnWanted {
  ref: string
  id: string
  /** For the model and the team: "Lenovo ThinkPad T480 · “16gb” · up to 200,000 XAF" (made of the search's fields). */
  what: string
  /** Its last day (YYYY-MM-DD). */
  until: string
}

/** Messages of a chat the assistant reads (the newest), and photos it looks at (of the messages it answers). */
const CHAT_LIMIT = 60
const MAX_IMAGES = 3
/** Claude takes images up to 5 MB once encoded (base64 adds a third). */
const MAX_IMAGE_BYTES = 3.7 * 1024 * 1024
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp'])

/** Everything a turn needs, read with the service role for that business only. Null when the chat is gone. */
export async function loadTurnData(businessId: string, conversationId: string): Promise<TurnData | null> {
  const db = businessDb(businessId)
  const [settingsResult, businessResult, conversationResult] = await Promise.all([
    db
      .from('business_settings')
      .select(
        'business_name, timezone, customer_language, business_hours, service_names, booking_enabled, booking_auto_confirm, booking_horizon_days, booking_lead_minutes, booking_deposit_instructions, booking_keywords, opt_out_keywords, assistant_name, assistant_instructions, assistant_can_book, waitlist_enabled, waitlist_offer_minutes, wanted_enabled',
      )
      .single(),
    supabaseAdmin().from('businesses').select('name').eq('id', businessId).single(),
    db.from('conversations').select('id, contact_id, assistant_last_reply_at').eq('id', conversationId).maybeSingle(),
  ])
  if (settingsResult.error) throw new Error(`Could not read the settings: ${settingsResult.error.message}`)
  if (conversationResult.error) throw new Error(`Could not read the chat: ${conversationResult.error.message}`)
  const settings = settingsResult.data
  const conversation = conversationResult.data
  if (!conversation) return null

  const nowIso = new Date().toISOString()
  const today = localTime(Date.now(), settings.timezone).date
  const [contactResult, bookingsResult, chatResult, categoriesResult, itemsResult, seenResult, packagesResult, reservationsResult, unitsResult, heldResult, billedResult, wantedResult] = await Promise.all([
    db
      .from('contacts')
      .select('id, full_name, whatsapp_profile_name, phone_e164, wa_id, whatsapp_user_id, total_visits_count, last_visit_at, last_service_name')
      .eq('id', conversation.contact_id)
      .maybeSingle(),
    db
      .from('appointments')
      .select('id, start_time, end_time, service_name, status')
      .eq('contact_id', conversation.contact_id)
      .in('status', ['pending', 'confirmed'])
      .gt('start_time', nowIso)
      .order('start_time')
      .limit(5),
    db
      .from('messages')
      .select('id, direction, type, content, status, message_at, created_at, wamid, media_url, assistant_turn_id, sent_by, from_business_app, payload')
      .eq('conversation_id', conversationId)
      .is('deleted_at', null)
      .order('message_at', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(CHAT_LIMIT),
    db.from('catalog_categories').select('id, name').eq('is_active', true),
    db
      .from('catalog_items')
      .select(
        'id, category_id, item_type, name, description, price_amount, price_display, duration_mins, deposit_amount, in_stock, stock_quantity, image_urls, bookable_on_whatsapp, aftercare_notes, tracked_by_unit, warranty_days',
      )
      .eq('is_active', true)
      .is('archived_at', null)
      .order('sort_order')
      .order('name'),
    db
      .from('assistant_turns')
      .select('seen_until')
      .eq('conversation_id', conversationId)
      .in('status', ['answered', 'handed_over', 'skipped'])
      .not('seen_until', 'is', null)
      .order('seen_until', { ascending: false })
      .limit(1)
      .maybeSingle(),
    db.rpc('contact_packages', { p_contact_id: conversation.contact_id }),
    db
      .from('product_reservations')
      .select(
        'id, product_name, quantity, reserved_until, product_unit_id, unit:product_units(grade, battery_health, specs, price_amount, image_urls, product:catalog_items(price_amount, price_display))',
      )
      .eq('contact_id', conversation.contact_id)
      .eq('status', 'reserved')
      .gte('reserved_until', today)
      .order('created_at')
      .limit(10),
    // Units for sale (products tracked by unit), and those held for anyone: not offered to others.
    db
      .from('product_units')
      .select('id, catalog_item_id, grade, battery_health, specs, price_amount, image_urls')
      .eq('status', 'available')
      .order('price_amount', { nullsFirst: false })
      .order('received_on')
      .order('id')
      .limit(1000),
    db.from('product_reservations').select('product_unit_id').eq('status', 'reserved').not('product_unit_id', 'is', null).gte('reserved_until', today),
    // Units on the bill of a visit still open (a customer in the shop is buying them): not offered either.
    // Only visits opened in the last day: one left open by mistake does not hide a unit for good.
    db
      .from('visit_items')
      .select('product_unit_id, visit:visits!inner(status, checked_in_at)')
      .not('product_unit_id', 'is', null)
      .in('visit.status', ['checked_in', 'in_progress'])
      .gte('visit.checked_in_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
      .limit(1000),
    // Their open searches on the wanted list.
    db
      .from('wanted_requests')
      .select('id, terms, max_price, min_grade, expires_on, product:catalog_items(name)')
      .eq('contact_id', conversation.contact_id)
      .eq('status', 'open')
      .order('created_at')
      .limit(10),
  ])
  for (const result of [contactResult, bookingsResult, chatResult, categoriesResult, itemsResult, seenResult, packagesResult, reservationsResult, unitsResult, heldResult, billedResult, wantedResult]) {
    if (result.error) throw new Error(`Could not read what the assistant needs: ${result.error.message}`)
  }
  const contact = contactResult.data
  if (!contact) return null

  const categories = new Map((categoriesResult.data ?? []).map((c) => [c.id, c.name]))
  const catalog: CatalogRow[] = (itemsResult.data ?? [])
    // Items of a hidden category are hidden too.
    .filter((item) => categories.has(item.category_id))
    .map((item) => ({
      id: item.id,
      item_type: item.item_type,
      name: item.name,
      description: item.description,
      category_name: categories.get(item.category_id) ?? null,
      price_amount: item.price_amount,
      price_display: item.price_display,
      duration_mins: item.duration_mins,
      deposit_amount: item.deposit_amount,
      in_stock: item.in_stock,
      stock_quantity: item.stock_quantity,
      image_urls: (item.image_urls ?? []).filter((url) => /^https:\/\//.test(url)),
      bookable_on_whatsapp: item.bookable_on_whatsapp,
      aftercare_notes: item.aftercare_notes,
      tracked_by_unit: item.tracked_by_unit,
      warranty_days: item.warranty_days,
    }))
  const held = new Set([...(heldResult.data ?? []), ...(billedResult.data ?? [])].map((r) => r.product_unit_id))
  const productOf = new Map(catalog.map((item) => [item.id, item]))
  const photosOf = (urls: string[] | null) => (urls ?? []).filter((url) => /^https:\/\//.test(url))
  const units: KnowledgeUnit[] = (unitsResult.data ?? [])
    .filter((u) => !held.has(u.id) && productOf.get(u.catalog_item_id)?.tracked_by_unit)
    .map((u) => {
      // A price the team quotes stays theirs to give; a "from" price stays one.
      const price = unitPrice(u.price_amount, productOf.get(u.catalog_item_id) ?? null)
      return {
        id: u.id,
        productId: u.catalog_item_id,
        grade: u.grade as KnowledgeUnit['grade'],
        batteryHealth: u.battery_health,
        specs: u.specs,
        price: price?.amount ?? null,
        priceFrom: price?.from ?? false,
        photos: photosOf(u.image_urls),
      }
    })
  type HeldUnit = {
    grade: string
    battery_health: number | null
    specs: string | null
    price_amount: number | null
    image_urls: string[] | null
    product: { price_amount: number | null; price_display: 'fixed' | 'from' | 'hidden' } | null
  }
  const holds: TurnHold[] = (reservationsResult.data ?? [])
    .filter((r) => r.product_unit_id && r.unit)
    .map((r, i) => {
      const unit = r.unit as unknown as HeldUnit
      const price = unitPrice(unit.price_amount, unit.product)
      return {
        ref: `H${i + 1}`,
        reservationId: r.id,
        unitId: r.product_unit_id as string,
        productName: r.product_name,
        grade: unit.grade as KnowledgeUnit['grade'],
        batteryHealth: unit.battery_health,
        specs: unit.specs,
        price: price?.amount ?? null,
        priceFrom: price?.from ?? false,
        photos: photosOf(unit.image_urls),
        until: r.reserved_until,
      }
    })

  const knowledge: BusinessKnowledge = {
    name: settings.business_name?.trim() || businessResult.data?.name || 'the business',
    language: customerLanguage(settings.customer_language),
    timeZone: settings.timezone,
    assistantName: settings.assistant_name,
    instructions: settings.assistant_instructions,
    hours: readHours(settings.business_hours),
    booking: {
      assistantBooks: settings.booking_enabled && settings.assistant_can_book,
      autoConfirm: settings.booking_auto_confirm,
      horizonDays: settings.booking_horizon_days,
      leadMinutes: settings.booking_lead_minutes,
      depositInstructions: settings.booking_deposit_instructions,
      waitlist: settings.waitlist_enabled ? { offerMinutes: settings.waitlist_offer_minutes } : null,
    },
    catalog,
    extraServices: settings.service_names ?? [],
    units,
    wanted: settings.wanted_enabled && catalog.some((item) => item.tracked_by_unit),
  }

  return {
    knowledge,
    bookingEnabled: settings.booking_enabled,
    keywords: { booking: settings.booking_keywords ?? [], optOut: settings.opt_out_keywords ?? [] },
    conversation: { id: conversation.id, assistant_last_reply_at: conversation.assistant_last_reply_at },
    seenUntil: seenResult.data?.seen_until ?? null,
    contact,
    bookings: (bookingsResult.data ?? []).map((a, i) => ({
      ref: `A${i + 1}`,
      id: a.id,
      startTime: a.start_time,
      endTime: a.end_time,
      serviceName: a.service_name,
      status: a.status,
    })),
    packages: (packagesResult.data ?? [])
      .filter((p) => p.state === 'active')
      .map((p) => ({ name: p.name, covers: p.covers, category: p.category_id !== null, left: p.uses_left, total: p.uses_total, until: p.expires_on })),
    // Holds of a whole product (the units held come as holds, with references).
    reservations: (reservationsResult.data ?? [])
      .filter((r) => !r.product_unit_id)
      .map((r) => ({ product: r.product_name, quantity: r.quantity, until: r.reserved_until })),
    holds,
    // Only while the business keeps the list (the tools to add and end them go with it).
    wanted: (knowledge.wanted ? (wantedResult.data ?? []) : []).map((w, i) => ({
      ref: `W${i + 1}`,
      id: w.id,
      what: describeWanted({
        productName: (w.product as { name: string } | null)?.name ?? null,
        terms: w.terms,
        maxPrice: w.max_price,
        minGrade: w.min_grade as 'new' | 'a' | 'b' | 'c' | null,
      }),
      until: w.expires_on,
    })),
    chat: (chatResult.data ?? []).reverse(),
  }
}

function readHours(value: unknown): BusinessKnowledge['hours'] {
  const source = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  const hours: BusinessKnowledge['hours'] = {}
  for (const day of WEEK) {
    const ranges = Array.isArray(source[day]) ? (source[day] as unknown[]) : []
    hours[day as WeekDay] = ranges.filter(
      (r): r is { open: string; close: string } =>
        typeof r === 'object' && r !== null && typeof (r as { open?: unknown }).open === 'string' && typeof (r as { close?: unknown }).close === 'string',
    )
  }
  return hours
}

/** The WhatsApp media id of a photo message, from the message as WhatsApp gave it. */
function mediaIdOf(payload: unknown): string | null {
  const image = typeof payload === 'object' && payload !== null ? (payload as { image?: { id?: unknown } }).image : undefined
  return typeof image?.id === 'string' ? image.id : null
}

/**
 * The photos among the messages a turn answers (the newest, at most three):
 * from the private bucket the webhook copies them to, or from WhatsApp itself
 * while that copy is still on its way. A photo too big or of another type is
 * left out (the model reads "[Photo]").
 */
export async function loadChatImages(
  businessId: string,
  messages: { id: string; type: string; media_url: string | null; payload?: unknown }[],
): Promise<Map<string, ChatImage>> {
  const images = new Map<string, ChatImage>()
  const wanted = messages.filter((m) => m.type === 'image' && (m.media_url || mediaIdOf(m.payload))).slice(-MAX_IMAGES)
  const bucket = businessDb(businessId).storage.from(MEDIA_BUCKET)
  const keep = (id: string, mimeType: string, bytes: Uint8Array) => {
    const type = mimeType.split(';')[0].trim().toLowerCase()
    if (IMAGE_TYPES.has(type) && bytes.byteLength <= MAX_IMAGE_BYTES) {
      images.set(id, { mediaType: type as ChatImage['mediaType'], data: Buffer.from(bytes).toString('base64') })
    }
  }
  await Promise.all(
    wanted.map(async (message) => {
      try {
        if (message.media_url) {
          const { data, error } = await bucket.download(message.media_url)
          if (!error && data) return keep(message.id, data.type || '', new Uint8Array(await data.arrayBuffer()))
        }
        const mediaId = mediaIdOf(message.payload)
        if (!mediaId) return
        const file = await (await getWhatsAppApi(businessId, { receiving: true })).downloadMedia(mediaId)
        keep(message.id, file.mimeType, file.data)
      } catch (error) {
        console.warn('[assistant] could not read a photo', { messageId: message.id, error })
      }
    }),
  )
  return images
}

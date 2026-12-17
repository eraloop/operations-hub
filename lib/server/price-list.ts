import 'server-only'

import { createHash } from 'node:crypto'

import type { BetaContentBlockParam, BetaTextBlockParam } from '@anthropic-ai/sdk/resources/beta/messages/messages'

import { isAiModel, type AiModel } from '@/lib/assistant/models'
import { PRICE_LIST_INSTRUCTIONS, priceListSchema, PRICE_PHOTO_TYPES } from '@/lib/catalog/price-list'
import { writeWithClaude, type Spent } from '@/lib/studio/claude'
import type { z } from 'zod'

import { anthropicClient, getAiCredentials } from './assistant/credentials'
import { StudioUnavailableError } from './studio'

/**
 * Claude reads the photo of a price list and says what is written on it. The photo is sent once and not kept anywhere. Held to a schema, under
 * one deadline; the cost comes back (and counts even when the answer is refused). Throws StudioError / StudioUnavailableError with a
 * message for the person.
 */
export async function readPriceListPhoto(input: {
  businessId: string
  userId: string
  /** base64 of the picture, no prefix. */
  image: string
  mediaType: (typeof PRICE_PHOTO_TYPES)[number]
  language: 'en' | 'fr'
  deadline: number
}): Promise<{ output: z.infer<typeof priceListSchema> } & Spent> {
  const found = await getAiCredentials()
  if (!found.apiKey || !isAiModel(found.model)) throw new StudioUnavailableError()
  const model: AiModel = found.model
  const system: BetaTextBlockParam[] = [{ type: 'text', text: PRICE_LIST_INSTRUCTIONS }]
  const content: BetaContentBlockParam[] = [
    { type: 'image', source: { type: 'base64', media_type: input.mediaType, data: input.image } },
    { type: 'text', text: `Read this price list. The sheet is probably in ${input.language === 'fr' ? 'French' : 'English'}; keep the names in the language they are written in.` },
  ]
  const userId = createHash('sha256').update(`${input.businessId}:${input.userId}`).digest('hex').slice(0, 32)
  const written = await writeWithClaude({ client: anthropicClient(found.apiKey), model, system, content, schema: priceListSchema, deadline: input.deadline, userId })
  return { output: written.output, usage: written.usage, costUsd: written.costUsd }
}

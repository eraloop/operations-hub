'use client'

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

import { SecretForm, TextForm, type TextField } from '../../_components/forms'
import { saveClientToken, saveConnection } from '../actions'

const ASSET_FIELDS = [
  { name: 'whatsappBusinessAccountId', label: 'WhatsApp Business Account ID', hint: 'WhatsApp → API Setup.' },
  { name: 'whatsappPhoneNumberId', label: 'Phone number ID', hint: 'The ID of the sending number, not the number itself.' },
  { name: 'facebookPageId', label: 'Facebook Page ID', hint: 'Page → About → Page transparency.' },
  { name: 'instagramAccountId', label: 'Instagram account ID', hint: 'The Instagram professional account linked to the Page.' },
] as const satisfies readonly TextField[]

/** Connects a client by hand with accounts its access tokens reach. */
export function ConnectionForm({ clientId, initial }: { clientId: string; initial: Record<(typeof ASSET_FIELDS)[number]['name'], string> }) {
  return (
    <TextForm
      title="Accounts"
      description="The client’s own accounts. Meta is asked whether the access tokens reach them."
      fields={ASSET_FIELDS}
      initial={initial}
      action={saveConnection.bind(null, clientId)}
      submit="Connect"
    />
  )
}

const TOKENS = [
  {
    kind: 'whatsapp_token',
    label: 'WhatsApp access token',
    hint: 'With whatsapp_business_messaging and whatsapp_business_management for the client’s WhatsApp account.',
  },
  {
    kind: 'social_token',
    label: 'Facebook and Instagram access token',
    hint: 'With pages_manage_posts and instagram_content_publish for its Page and Instagram account. May be the same token.',
  },
] as const

export function TokensCard({ clientId, configured }: { clientId: string; configured: { whatsapp: boolean; social: boolean } }) {
  const status = { whatsapp_token: configured.whatsapp, social_token: configured.social }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Access tokens</CardTitle>
        <CardDescription>
          Stored encrypted in Supabase Vault and only ever read by the server. Saved values are never shown again; paste a new value to
          replace one.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {TOKENS.map((token) => (
          <SecretForm key={token.kind} {...token} configured={status[token.kind]} action={saveClientToken.bind(null, clientId)} />
        ))}
      </CardContent>
    </Card>
  )
}

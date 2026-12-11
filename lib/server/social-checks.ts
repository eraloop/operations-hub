import 'server-only'

import { blocking, mediaFactsOf, PLATFORMS, postProblems, readCaptions, type MediaFacts } from '@/lib/social/rules'
import type { ServerClient } from '@/lib/supabase/server'

// What stops a post from going out (the social posts composer and the community's updates).

/** Why publishing to these platforms cannot start (they are not connected), or null. */
export async function connectionProblem(supabase: ServerClient, platforms: string[]): Promise<string | null> {
  const { data } = await supabase
    .from('business_settings')
    .select(
      'facebook_page_id, instagram_business_account_id, tiktok_token_vault_id, linkedin_token_vault_id, linkedin_author_urn, website_provider, website_url, website_secret_vault_id',
    )
    .maybeSingle()
  const missing = [
    platforms.includes('facebook') && !data?.facebook_page_id ? 'Facebook Page' : null,
    platforms.includes('instagram') && !data?.instagram_business_account_id ? 'Instagram account' : null,
    platforms.includes('tiktok') && !data?.tiktok_token_vault_id ? 'TikTok account' : null,
    platforms.includes('linkedin') && !(data?.linkedin_token_vault_id && data?.linkedin_author_urn) ? 'LinkedIn account' : null,
    platforms.includes('website') && !(data?.website_provider && data?.website_url && data?.website_secret_vault_id)
      ? 'Website / Blog connection'
      : null,
  ].filter(Boolean)
  return missing.length ? `Connect your ${missing.join(', ')} in Settings first.` : null
}

/** The first thing that would stop the post from being accepted, or null. */
export function publishProblem(post: {
  platforms: string[]
  caption: string | null
  captions?: unknown
  media_urls: string[]
  blog_title?: string | null
  blog_body?: string | null
}): string | null {
  const media = post.media_urls.map(mediaFactsOf).filter((facts): facts is MediaFacts => facts !== null)
  const platforms = PLATFORMS.filter((p) => post.platforms.includes(p))
  return (
    blocking(
      postProblems({
        platforms,
        caption: post.caption ?? '',
        captions: readCaptions(post.captions),
        media,
        blogTitle: post.blog_title,
        blogBody: post.blog_body,
      }),
    )[0]?.message ?? null
  )
}

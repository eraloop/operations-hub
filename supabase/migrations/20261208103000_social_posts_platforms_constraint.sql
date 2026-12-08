-- =============================================================================
-- Allow all 5 social/blog platforms in social_posts.platforms and allow blog
-- posts with blog_title/blog_body without requiring a separate caption.
-- =============================================================================

alter table public.social_posts
  drop constraint if exists social_posts_platforms_valid,
  add constraint social_posts_platforms_valid check (
    platforms <@ array['facebook', 'instagram', 'tiktok', 'linkedin', 'website']::text[]
  ),
  drop constraint if exists social_posts_has_content,
  add constraint social_posts_has_content check (
    status = 'draft'
    or cardinality(media_urls) > 0
    or btrim(coalesce(caption, '')) <> ''
    or btrim(coalesce(blog_title, '')) <> ''
    or btrim(coalesce(blog_body, '')) <> ''
  );


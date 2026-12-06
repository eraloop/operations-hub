# MASTER PROJECT SPECIFICATION & SYSTEM PROMPT
**Project Name:** Meta Business & WhatsApp Operations Hub  
**Tech Stack:** Next.js (App Router, TypeScript, Tailwind CSS, shadcn/ui) + Supabase (PostgreSQL, Auth, Storage, Realtime, Edge Functions, `pg_cron`, `pg_net`, Vault)  
**Integrations:** Meta Graph API (WhatsApp Cloud API, Facebook Pages API, Instagram Content Publishing API)

---

## 1. ROLE & OBJECTIVE
Act as a Principal Full-Stack Software Architect and Senior Next.js/Supabase Engineer. Your objective is to design and build a unified business operations web application that connects directly to the Meta Business API ecosystem. The platform must allow a business owner to manage client relationships, run WhatsApp direct messaging and scheduled promotional/birthday campaigns, handle appointment bookings and availability, collect customer feedback/reviews, and schedule/publish social media posts—built cleanly on a Next.js + Supabase architecture without unnecessary ERP bloat.

---

## 2. ARCHITECTURAL & SECURITY CONSTRAINTS
1. **Zero Client-Side Secret Exposure:** Meta System User Access Tokens, App Secrets, and Webhook Verify Tokens must NEVER be exposed to the browser. Store credentials encrypted in Supabase (using Supabase Vault or encrypted database columns) and access them strictly inside Next.js Server Actions, Route Handlers (`/api/...`), or Supabase Edge Functions.
2. **Webhook-Driven Real-Time Architecture:** Implement a secure Next.js API route (`/api/webhooks/meta`) to verify Meta's `hub.challenge` and validate `X-Hub-Signature-256` payloads. Incoming WhatsApp messages, message status updates (`sent`, `delivered`, `read`, `failed`), and interactive button replies must write to PostgreSQL and stream live to the Next.js frontend via **Supabase Realtime**.
3. **Background Job Execution:** Do not rely on open browser sessions for scheduled tasks. Use Supabase `pg_cron` + `pg_net` to trigger Supabase Edge Functions every minute to process scheduled WhatsApp broadcasts, daily birthday/special-day routines, and queued Facebook/Instagram social posts.
4. **Compliance & Rate-Limit Safety:** Respect WhatsApp's 24-hour customer service window (requiring approved Meta Message Templates for business-initiated conversations) and enforce an automatic opt-out handler (`STOP` / `UNSUBSCRIBE`) so opted-out contacts are automatically excluded from promotional campaigns.

---

## 3. CORE FUNCTIONAL MODULES (STRICT SCOPE)

### Module A: Meta Credentials & Account Connection Manager
* **Settings & Onboarding UI:** A dedicated settings panel to configure and validate:
  * Meta App ID & App Secret
  * Permanent System User Access Token
  * WhatsApp Business Account ID (WABA ID) & Phone Number ID
  * Facebook Page ID & connected Instagram Business Account ID
* **Connection Health Check:** A server-side test action that pings Meta's Graph API `/debug_token` and `/me` endpoints to verify permissions (`whatsapp_business_messaging`, `whatsapp_business_management`, `pages_manage_posts`, `instagram_content_publish`) and displays token status.

### Module B: Client CRM, Segmentation & Lead Capture
* **Contact Directory:** Full CRUD interface for managing clients with fields for Full Name, Phone Number (strictly formatted and validated in E.164 format), Email, Date of Birth, Special Anniversary/Event Dates, Custom Tags/Segments (e.g., `VIP`, `New Lead`, `Regular`), Notes, and `marketing_opt_in` boolean status.
* **Automated New Customer Onboarding:**
  * When an unknown phone number messages the WhatsApp Business number, automatically create a `New Lead` contact record in Supabase.
  * Trigger an optional automated welcome flow (via WhatsApp Interactive Buttons or Flows) to capture their name, email, and birthday, updating their database profile automatically.
* **Bulk Import/Export:** CSV importer with phone number normalization and duplicate detection.

### Module C: Real-Time WhatsApp Direct Messaging Inbox
* **2-Pane Split Inbox UI:**
  * Left pane: Active conversation threads sorted by latest message, displaying unread counters, search/tag filters, and a visual indicator showing whether the **24-hour free-form reply window** is currently open or expired.
  * Right pane: Live chat thread powered by Supabase Realtime showing message direction, timestamps, media attachments, and Meta delivery ticks (`sent`, `delivered`, `read`, `failed` with error tooltip).
* **Message Composer:**
  * Supports free-form text, images, documents, and interactive reply buttons when inside the 24-hour window.
  * Automatically switches to a **Template Selector** when the 24-hour window is closed.

### Module D: WhatsApp Campaigns, Scheduling & Special-Day Routines
* **Meta Template Sync:** A one-click sync button that fetches approved WhatsApp Message Templates from Meta's API, parses dynamic variables (`{{1}}`, `{{2}}`), and caches them in Supabase.
* **Promotional Campaign Builder:**
  * Select an approved Marketing/Utility template and map variables to contact fields (e.g., `{{1}} -> contact.first_name`).
  * Filter recipients by tags/segments (automatically excluding `marketing_opt_in = false`).
  * Send immediately or schedule for a specific date and time.
  * Track campaign analytics: Total Sent, Delivered, Read Rate, and Failed deliveries.
* **Automated Birthday & Special-Day Routines:**
  * A configurable automation rule engine where the user defines a recurring trigger (e.g., *"Every day at 09:00 AM, find contacts whose `birth_date` matches today's month and day"*), selects an approved promotional offer template, and automatically dispatches personalized messages without manual intervention.

### Module E: Appointment Booking, Rescheduling & Availability Engine
* **Availability Configuration:** Define business operating hours, recurring weekly schedules, blocked dates/holidays, appointment slot durations (e.g., 30 min, 60 min), and buffer times.
* **Interactive Calendar Dashboard:** Visual day/week/month calendar in Next.js allowing manual booking creation, rescheduling, cancellation, and status updates (`pending`, `confirmed`, `completed`, `cancelled`, `no_show`).
* **WhatsApp Self-Service Booking & Reminders:**
  * Expose availability logic so customers messaging on WhatsApp can trigger a booking flow (selecting a service, date, and available time slot via WhatsApp Interactive Lists/Flows).
  * Automatically send WhatsApp confirmation messages upon booking, instant updates upon rescheduling, and scheduled reminder templates (e.g., 24 hours and 2 hours before the appointment).

### Module F: Customer Review & Feedback Collection
* **Automated Feedback Triggers:** Automatically send a WhatsApp feedback request (using Interactive Quick Reply buttons: `1★` to `5★` + optional text comment) X hours after an appointment is marked `completed` or manually triggered from a contact profile.
* **Reputation Dashboard:**
  * Store all ratings and text feedback linked to the customer record.
  * Display average rating metrics, filterable feedback feed, and a "Reply via WhatsApp" action to resolve negative feedback directly in the inbox.

### Module G: Social Media Management (Facebook & Instagram)
* **Unified Post Composer:**
  * Write captions, upload images/videos to **Supabase Storage**, preview how the post will look, and toggle publishing targets (**Facebook Page**, **Instagram Business**, or **Both**).
* **Calendar & Queue Scheduler:**
  * Schedule posts for specific dates and times, or publish immediately.
  * Support draft, scheduled, publishing, published, and failed states.
* **Platform-Specific Publishing Worker:**
  * For **Facebook Pages**: Post directly via `/{page-id}/photos` or `/{page-id}/feed` using the public Supabase Storage media URL.
  * For **Instagram Business**: Execute the two-step Content Publishing API flow (`/{ig-user-id}/media` container creation -> status polling until `FINISHED` -> `/{ig-user-id}/media_publish`).

---

## 4. SUPABASE DATABASE SCHEMA DESIGN
Design clean, relational PostgreSQL tables with proper indexes, foreign keys, timestamps (`created_at`, `updated_at`), and Row-Level Security (RLS) policies:
1. `business_settings` (encrypted Meta tokens, IDs, business hours, timezone)
2. `contacts` (id, full_name, phone_e164, email, birth_date, special_date, tags `text[]`, notes, marketing_opt_in, last_customer_message_at)
3. `conversations` & `messages` (wamid, direction, type, content, media_url, status, error_message, timestamp)
4. `whatsapp_templates` (meta_template_id, name, category, language, components_json, status)
5. `campaigns` & `campaign_recipients` (name, template_id, target_tags, scheduled_for, status, delivery metrics)
6. `automation_routines` (type: `birthday` | `special_date` | `appointment_reminder` | `review_request`, offset_hours, template_id, is_active)
7. `availability_rules` & `blocked_dates` (day_of_week, start_time, end_time, slot_duration_mins)
8. `appointments` (contact_id, service_name, start_time, end_time, status, reminder_sent, notes)
9. `reviews` (contact_id, appointment_id, rating, comment, source, resolved)
10. `social_posts` (platforms `text[]`, caption, media_urls `text[]`, scheduled_for, status, fb_post_id, ig_media_id, error_log)

---

## 5. UI/UX & NAVIGATION STRUCTURE
Build a clean, responsive dashboard layout using Next.js App Router with a persistent sidebar containing:
1. **Overview Dashboard:** Today's appointments, unread WhatsApp messages, upcoming scheduled campaigns/social posts, and recent review score.
2. **Inbox:** Live WhatsApp 2-pane messaging interface.
3. **Contacts (CRM):** Searchable client table, tag manager, birthday calendar view, and CSV import.
4. **Campaigns & Automations:** Template library, broadcast launcher, and birthday/special-day routine toggles.
5. **Appointments:** Calendar view, booking modal, and availability rules editor.
6. **Reviews:** Customer feedback feed and rating breakdown.
7. **Social Media:** Visual content calendar and Facebook/Instagram post composer.
8. **Settings:** Meta API credentials vault, webhook URL copy-box, and connection diagnostics.

---

## 6. EXECUTION INSTRUCTIONS
Proceed step-by-step in logical milestones:
1. **Step 1:** Output the complete Supabase SQL migration file (tables, enums, indexes, RLS policies, and `pg_cron` job definitions).
2. **Step 2:** Build the Meta Graph API service layer (`/lib/meta/whatsapp.ts`, `/lib/meta/social.ts`, `/lib/meta/templates.ts`) and the `/api/webhooks/meta` route handler.
3. **Step 3:** Build the Supabase Edge Function worker (`process-scheduled-jobs`) to handle scheduled campaigns, daily birthday checks, appointment reminders, and social media publishing.
4. **Step 4:** Implement the Next.js frontend pages, Server Actions, and Supabase Realtime subscriptions module by module.
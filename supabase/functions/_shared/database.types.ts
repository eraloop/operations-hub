// Generated from the SQL in supabase/migrations (catalog of a local Postgres with the
// migrations applied). Once the Supabase CLI is set up, regenerate with:
//   npx supabase gen types typescript --local > supabase/functions/_shared/database.types.ts

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "12"
  }
  public: {
    Tables: {
      appointment_messages: {
        Row: {
          business_id: string
          event: string
          template_id: string | null
          variable_mapping: Json
          is_active: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          business_id?: string
          event: string
          template_id?: string | null
          variable_mapping?: Json
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          business_id?: string
          event?: string
          template_id?: string | null
          variable_mapping?: Json
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "appointment_messages_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointment_messages_template_id_fkey"
            columns: ["business_id", "template_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_templates"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      appointments: {
        Row: {
          id: string
          business_id: string
          contact_id: string
          service_name: string | null
          start_time: string
          end_time: string
          status: Database["public"]["Enums"]["appointment_status"]
          source: Database["public"]["Enums"]["appointment_source"]
          reminder_sent: boolean
          completed_at: string | null
          notes: string | null
          created_at: string
          updated_at: string
          catalog_item_id: string | null
          assigned_to: string | null
          quoted_price: number | null
          deposit_amount: number | null
          deposit_paid: boolean
          acquisition_source: string | null
        }
        Insert: {
          id?: string
          business_id?: string
          contact_id: string
          service_name?: string | null
          start_time: string
          end_time: string
          status?: Database["public"]["Enums"]["appointment_status"]
          source?: Database["public"]["Enums"]["appointment_source"]
          reminder_sent?: boolean
          completed_at?: string | null
          notes?: string | null
          created_at?: string
          updated_at?: string
          catalog_item_id?: string | null
          assigned_to?: string | null
          quoted_price?: number | null
          deposit_amount?: number | null
          deposit_paid?: boolean
          acquisition_source?: string | null
        }
        Update: {
          id?: string
          business_id?: string
          contact_id?: string
          service_name?: string | null
          start_time?: string
          end_time?: string
          status?: Database["public"]["Enums"]["appointment_status"]
          source?: Database["public"]["Enums"]["appointment_source"]
          reminder_sent?: boolean
          completed_at?: string | null
          notes?: string | null
          created_at?: string
          updated_at?: string
          catalog_item_id?: string | null
          assigned_to?: string | null
          quoted_price?: number | null
          deposit_amount?: number | null
          deposit_paid?: boolean
          acquisition_source?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "appointments_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointments_contact_id_fkey"
            columns: ["business_id", "contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      automation_routines: {
        Row: {
          id: string
          business_id: string
          name: string
          type: Database["public"]["Enums"]["routine_type"]
          template_id: string | null
          variable_mapping: Json
          send_time: string | null
          offset_hours: number | null
          is_active: boolean
          last_run_at: string | null
          winback_config: Json
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          business_id?: string
          name: string
          type: Database["public"]["Enums"]["routine_type"]
          template_id?: string | null
          variable_mapping?: Json
          send_time?: string | null
          offset_hours?: number | null
          is_active?: boolean
          last_run_at?: string | null
          winback_config?: Json
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          name?: string
          type?: Database["public"]["Enums"]["routine_type"]
          template_id?: string | null
          variable_mapping?: Json
          send_time?: string | null
          offset_hours?: number | null
          is_active?: boolean
          last_run_at?: string | null
          winback_config?: Json
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "automation_routines_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automation_routines_template_id_fkey"
            columns: ["business_id", "template_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_templates"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      availability_rules: {
        Row: {
          id: string
          business_id: string
          day_of_week: number
          start_time: string
          end_time: string
          slot_duration_mins: number
          buffer_mins: number
          is_active: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          business_id?: string
          day_of_week: number
          start_time: string
          end_time: string
          slot_duration_mins?: number
          buffer_mins?: number
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          day_of_week?: number
          start_time?: string
          end_time?: string
          slot_duration_mins?: number
          buffer_mins?: number
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "availability_rules_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      blocked_dates: {
        Row: {
          id: string
          business_id: string
          start_date: string
          end_date: string
          reason: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          business_id?: string
          start_date: string
          end_date: string
          reason?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          start_date?: string
          end_date?: string
          reason?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "blocked_dates_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      business_members: {
        Row: {
          business_id: string
          user_id: string
          role: Database["public"]["Enums"]["member_role"]
          created_at: string
          joined_at: string | null
        }
        Insert: {
          business_id: string
          user_id: string
          role?: Database["public"]["Enums"]["member_role"]
          created_at?: string
          joined_at?: string | null
        }
        Update: {
          business_id?: string
          user_id?: string
          role?: Database["public"]["Enums"]["member_role"]
          created_at?: string
          joined_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "business_members_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "business_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      business_plans: {
        Row: {
          business_id: string
          plan_code: string
          paid_until: string | null
          extra_messages: number
          reminded_for: string | null
          reminders_sent: number
          updated_at: string
        }
        Insert: {
          business_id: string
          plan_code?: string
          paid_until?: string | null
          extra_messages?: number
          reminded_for?: string | null
          reminders_sent?: number
          updated_at?: string
        }
        Update: {
          business_id?: string
          plan_code?: string
          paid_until?: string | null
          extra_messages?: number
          reminded_for?: string | null
          reminders_sent?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "business_plans_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: true
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "business_plans_plan_code_fkey"
            columns: ["plan_code"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["code"]
          },
        ]
      }
      business_settings: {
        Row: {
          business_id: string
          business_name: string | null
          timezone: string
          default_phone_region: string
          business_hours: Json
          service_names: string[]
          opt_out_keywords: string[]
          customer_language: string
          templates_to_switch: string[]
          welcome_flow_enabled: boolean
          welcome_message: string | null
          welcome_flow_id: string | null
          whatsapp_business_account_id: string | null
          whatsapp_phone_number_id: string | null
          whatsapp_display_phone_number: string | null
          facebook_page_id: string | null
          instagram_business_account_id: string | null
          whatsapp_connected_at: string | null
          whatsapp_connected_via: string | null
          whatsapp_access_ends_at: string | null
          whatsapp_on_business_app: boolean
          whatsapp_setup: Json
          whatsapp_notice: string | null
          whatsapp_disconnected_at: string | null
          whatsapp_disconnect_reason: string | null
          social_connected_at: string | null
          social_connected_via: string | null
          social_access_ends_at: string | null
          social_portfolio_id: string | null
          social_pages: Json
          social_notice: string | null
          social_disconnected_at: string | null
          social_disconnect_reason: string | null
          privacy_policy_url: string | null
          terms_version: string | null
          terms_accepted_at: string | null
          terms_accepted_by: string | null
          terms_accepted_email: string | null
          whatsapp_token_vault_id: string | null
          whatsapp_pin_vault_id: string | null
          social_token_vault_id: string | null
          token_status: Database["public"]["Enums"]["meta_token_status"]
          token_expires_at: string | null
          token_scopes: string[]
          health_checked_at: string | null
          health_check_result: Json | null
          created_at: string
          updated_at: string
          booking_enabled: boolean
          booking_keywords: string[]
          booking_auto_confirm: boolean
          booking_lead_minutes: number
          booking_horizon_days: number
          checkin_slug: string
          checkin_enabled: boolean
          checkin_headline: string | null
          checkin_questions: Json
          checkin_match_hours: number
          tiktok_open_id: string | null
          tiktok_username: string | null
          tiktok_display_name: string | null
          tiktok_privacy_level: string
          tiktok_connected_at: string | null
          tiktok_access_ends_at: string | null
          tiktok_refresh_ends_at: string | null
          tiktok_token_vault_id: string | null
          tiktok_refresh_token_vault_id: string | null
          tiktok_notice: string | null
          linkedin_author_urn: string | null
          linkedin_author_name: string | null
          linkedin_targets: Json
          linkedin_connected_at: string | null
          linkedin_access_ends_at: string | null
          linkedin_token_vault_id: string | null
          linkedin_refresh_token_vault_id: string | null
          linkedin_notice: string | null
          website_provider: string | null
          website_name: string | null
          website_url: string | null
          website_username: string | null
          website_default_status: string
          website_connected_at: string | null
          website_secret_vault_id: string | null
          website_notice: string | null
          booking_capacity: number
          web_booking_enabled: boolean
          booking_deposit_instructions: string | null
          google_review_url: string | null
          blog_cta_enabled: boolean
          instagram_token_vault_id: string | null
          instagram_access_ends_at: string | null
          instagram_username: string | null
          instagram_notice: string | null
          tiktok_client_key: string | null
          tiktok_client_secret_vault_id: string | null
          linkedin_client_id: string | null
          linkedin_client_secret_vault_id: string | null
        }
        Insert: {
          business_id: string
          business_name?: string | null
          timezone?: string
          default_phone_region?: string
          business_hours?: Json
          service_names?: string[]
          opt_out_keywords?: string[]
          customer_language?: string
          templates_to_switch?: string[]
          welcome_flow_enabled?: boolean
          welcome_message?: string | null
          welcome_flow_id?: string | null
          whatsapp_business_account_id?: string | null
          whatsapp_phone_number_id?: string | null
          whatsapp_display_phone_number?: string | null
          facebook_page_id?: string | null
          instagram_business_account_id?: string | null
          whatsapp_connected_at?: string | null
          whatsapp_connected_via?: string | null
          whatsapp_access_ends_at?: string | null
          whatsapp_on_business_app?: boolean
          whatsapp_setup?: Json
          whatsapp_notice?: string | null
          whatsapp_disconnected_at?: string | null
          whatsapp_disconnect_reason?: string | null
          social_connected_at?: string | null
          social_connected_via?: string | null
          social_access_ends_at?: string | null
          social_portfolio_id?: string | null
          social_pages?: Json
          social_notice?: string | null
          social_disconnected_at?: string | null
          social_disconnect_reason?: string | null
          privacy_policy_url?: string | null
          terms_version?: string | null
          terms_accepted_at?: string | null
          terms_accepted_by?: string | null
          terms_accepted_email?: string | null
          whatsapp_token_vault_id?: string | null
          whatsapp_pin_vault_id?: string | null
          social_token_vault_id?: string | null
          token_status?: Database["public"]["Enums"]["meta_token_status"]
          token_expires_at?: string | null
          token_scopes?: string[]
          health_checked_at?: string | null
          health_check_result?: Json | null
          created_at?: string
          updated_at?: string
          booking_enabled?: boolean
          booking_keywords?: string[]
          booking_auto_confirm?: boolean
          booking_lead_minutes?: number
          booking_horizon_days?: number
          checkin_slug?: string
          checkin_enabled?: boolean
          checkin_headline?: string | null
          checkin_questions?: Json
          checkin_match_hours?: number
          tiktok_open_id?: string | null
          tiktok_username?: string | null
          tiktok_display_name?: string | null
          tiktok_privacy_level?: string
          tiktok_connected_at?: string | null
          tiktok_access_ends_at?: string | null
          tiktok_refresh_ends_at?: string | null
          tiktok_token_vault_id?: string | null
          tiktok_refresh_token_vault_id?: string | null
          tiktok_notice?: string | null
          linkedin_author_urn?: string | null
          linkedin_author_name?: string | null
          linkedin_targets?: Json
          linkedin_connected_at?: string | null
          linkedin_access_ends_at?: string | null
          linkedin_token_vault_id?: string | null
          linkedin_refresh_token_vault_id?: string | null
          linkedin_notice?: string | null
          website_provider?: string | null
          website_name?: string | null
          website_url?: string | null
          website_username?: string | null
          website_default_status?: string
          website_connected_at?: string | null
          website_secret_vault_id?: string | null
          website_notice?: string | null
          booking_capacity?: number
          web_booking_enabled?: boolean
          booking_deposit_instructions?: string | null
          google_review_url?: string | null
          blog_cta_enabled?: boolean
        }
        Update: {
          business_id?: string
          business_name?: string | null
          timezone?: string
          default_phone_region?: string
          business_hours?: Json
          service_names?: string[]
          opt_out_keywords?: string[]
          customer_language?: string
          templates_to_switch?: string[]
          welcome_flow_enabled?: boolean
          welcome_message?: string | null
          welcome_flow_id?: string | null
          whatsapp_business_account_id?: string | null
          whatsapp_phone_number_id?: string | null
          whatsapp_display_phone_number?: string | null
          facebook_page_id?: string | null
          instagram_business_account_id?: string | null
          whatsapp_connected_at?: string | null
          whatsapp_connected_via?: string | null
          whatsapp_access_ends_at?: string | null
          whatsapp_on_business_app?: boolean
          whatsapp_setup?: Json
          whatsapp_notice?: string | null
          whatsapp_disconnected_at?: string | null
          whatsapp_disconnect_reason?: string | null
          social_connected_at?: string | null
          social_connected_via?: string | null
          social_access_ends_at?: string | null
          social_portfolio_id?: string | null
          social_pages?: Json
          social_notice?: string | null
          social_disconnected_at?: string | null
          social_disconnect_reason?: string | null
          privacy_policy_url?: string | null
          terms_version?: string | null
          terms_accepted_at?: string | null
          terms_accepted_by?: string | null
          terms_accepted_email?: string | null
          whatsapp_token_vault_id?: string | null
          whatsapp_pin_vault_id?: string | null
          social_token_vault_id?: string | null
          token_status?: Database["public"]["Enums"]["meta_token_status"]
          token_expires_at?: string | null
          token_scopes?: string[]
          health_checked_at?: string | null
          health_check_result?: Json | null
          created_at?: string
          updated_at?: string
          booking_enabled?: boolean
          booking_keywords?: string[]
          booking_auto_confirm?: boolean
          booking_lead_minutes?: number
          booking_horizon_days?: number
          checkin_slug?: string
          checkin_enabled?: boolean
          checkin_headline?: string | null
          checkin_questions?: Json
          checkin_match_hours?: number
          tiktok_open_id?: string | null
          tiktok_username?: string | null
          tiktok_display_name?: string | null
          tiktok_privacy_level?: string
          tiktok_connected_at?: string | null
          tiktok_access_ends_at?: string | null
          tiktok_refresh_ends_at?: string | null
          tiktok_token_vault_id?: string | null
          tiktok_refresh_token_vault_id?: string | null
          tiktok_notice?: string | null
          linkedin_author_urn?: string | null
          linkedin_author_name?: string | null
          linkedin_targets?: Json
          linkedin_connected_at?: string | null
          linkedin_access_ends_at?: string | null
          linkedin_token_vault_id?: string | null
          linkedin_refresh_token_vault_id?: string | null
          linkedin_notice?: string | null
          website_provider?: string | null
          website_name?: string | null
          website_url?: string | null
          website_username?: string | null
          website_default_status?: string
          website_connected_at?: string | null
          website_secret_vault_id?: string | null
          website_notice?: string | null
          booking_capacity?: number
          web_booking_enabled?: boolean
          booking_deposit_instructions?: string | null
          google_review_url?: string | null
          blog_cta_enabled?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "business_settings_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: true
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "business_settings_terms_accepted_by_fkey"
            columns: ["terms_accepted_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      businesses: {
        Row: {
          id: string
          name: string
          status: Database["public"]["Enums"]["business_status"]
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          name: string
          status?: Database["public"]["Enums"]["business_status"]
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          name?: string
          status?: Database["public"]["Enums"]["business_status"]
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      campaign_recipients: {
        Row: {
          id: string
          business_id: string
          campaign_id: string
          contact_id: string | null
          message_id: string | null
          status: Database["public"]["Enums"]["recipient_status"]
          attempts: number
          error_code: number | null
          error_message: string | null
          sent_at: string | null
          delivered_at: string | null
          read_at: string | null
          failed_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          business_id?: string
          campaign_id: string
          contact_id?: string | null
          message_id?: string | null
          status?: Database["public"]["Enums"]["recipient_status"]
          attempts?: number
          error_code?: number | null
          error_message?: string | null
          sent_at?: string | null
          delivered_at?: string | null
          read_at?: string | null
          failed_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          campaign_id?: string
          contact_id?: string | null
          message_id?: string | null
          status?: Database["public"]["Enums"]["recipient_status"]
          attempts?: number
          error_code?: number | null
          error_message?: string | null
          sent_at?: string | null
          delivered_at?: string | null
          read_at?: string | null
          failed_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "campaign_recipients_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaign_recipients_campaign_id_fkey"
            columns: ["business_id", "campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "campaign_recipients_contact_id_fkey"
            columns: ["business_id", "contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "campaign_recipients_message_id_fkey"
            columns: ["business_id", "message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      campaigns: {
        Row: {
          id: string
          business_id: string
          name: string
          template_id: string
          variable_mapping: Json
          target_tags: string[]
          scheduled_for: string | null
          status: Database["public"]["Enums"]["campaign_status"]
          started_at: string | null
          completed_at: string | null
          recipients_total: number
          sent_count: number
          delivered_count: number
          read_count: number
          failed_count: number
          skipped_count: number
          last_error: string | null
          created_at: string
          updated_at: string
          usage_month: string | null
          messages_from_plan: number | null
          messages_from_packs: number | null
        }
        Insert: {
          id?: string
          business_id?: string
          name: string
          template_id: string
          variable_mapping?: Json
          target_tags?: string[]
          scheduled_for?: string | null
          status?: Database["public"]["Enums"]["campaign_status"]
          started_at?: string | null
          completed_at?: string | null
          recipients_total?: number
          sent_count?: number
          delivered_count?: number
          read_count?: number
          failed_count?: number
          skipped_count?: number
          last_error?: string | null
          created_at?: string
          updated_at?: string
          usage_month?: string | null
          messages_from_plan?: number | null
          messages_from_packs?: number | null
        }
        Update: {
          id?: string
          business_id?: string
          name?: string
          template_id?: string
          variable_mapping?: Json
          target_tags?: string[]
          scheduled_for?: string | null
          status?: Database["public"]["Enums"]["campaign_status"]
          started_at?: string | null
          completed_at?: string | null
          recipients_total?: number
          sent_count?: number
          delivered_count?: number
          read_count?: number
          failed_count?: number
          skipped_count?: number
          last_error?: string | null
          created_at?: string
          updated_at?: string
          usage_month?: string | null
          messages_from_plan?: number | null
          messages_from_packs?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "campaigns_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaigns_template_id_fkey"
            columns: ["business_id", "template_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_templates"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      charges: {
        Row: {
          id: string
          business_id: string
          description: string
          amount: number
          status: Database["public"]["Enums"]["charge_status"]
          created_by_email: string | null
          created_at: string
          paid_at: string | null
          cancelled_at: string | null
        }
        Insert: {
          id?: string
          business_id: string
          description: string
          amount: number
          status?: Database["public"]["Enums"]["charge_status"]
          created_by_email?: string | null
          created_at?: string
          paid_at?: string | null
          cancelled_at?: string | null
        }
        Update: {
          id?: string
          business_id?: string
          description?: string
          amount?: number
          status?: Database["public"]["Enums"]["charge_status"]
          created_by_email?: string | null
          created_at?: string
          paid_at?: string | null
          cancelled_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "charges_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      comment_replies: {
        Row: {
          id: number
          business_id: string
          post_id: string
          platform: string
          comment_id: string
          parent_comment_id: string | null
          commenter_id: string
          commenter_name: string | null
          comment_text: string | null
          keyword: string
          status: string
          public_reply_status: string | null
          error: string | null
          attempts: number
          next_attempt_at: string
          commented_at: string
          created_at: string
          sent_at: string | null
        }
        Insert: {
          id?: number
          business_id: string
          post_id: string
          platform: string
          comment_id: string
          parent_comment_id?: string | null
          commenter_id: string
          commenter_name?: string | null
          comment_text?: string | null
          keyword: string
          status?: string
          public_reply_status?: string | null
          error?: string | null
          attempts?: number
          next_attempt_at?: string
          commented_at: string
          created_at?: string
          sent_at?: string | null
        }
        Update: {
          id?: number
          business_id?: string
          post_id?: string
          platform?: string
          comment_id?: string
          parent_comment_id?: string | null
          commenter_id?: string
          commenter_name?: string | null
          comment_text?: string | null
          keyword?: string
          status?: string
          public_reply_status?: string | null
          error?: string | null
          attempts?: number
          next_attempt_at?: string
          commented_at?: string
          created_at?: string
          sent_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "comment_replies_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comment_replies_post_fkey"
            columns: ["business_id", "post_id"]
            isOneToOne: false
            referencedRelation: "social_posts"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      comment_reply_rules: {
        Row: {
          post_id: string
          business_id: string
          enabled: boolean
          keywords: string[]
          message: string
          whatsapp_button: boolean
          public_reply: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          post_id: string
          business_id?: string
          enabled?: boolean
          keywords: string[]
          message: string
          whatsapp_button?: boolean
          public_reply?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          post_id?: string
          business_id?: string
          enabled?: boolean
          keywords?: string[]
          message?: string
          whatsapp_button?: boolean
          public_reply?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "comment_reply_rules_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comment_reply_rules_post_fkey"
            columns: ["business_id", "post_id"]
            isOneToOne: false
            referencedRelation: "social_posts"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      contacts: {
        Row: {
          id: string
          business_id: string
          full_name: string | null
          first_name: string | null
          phone_e164: string | null
          wa_id: string | null
          whatsapp_profile_name: string | null
          email: string | null
          birth_date: string | null
          special_date: string | null
          special_date_label: string | null
          tags: string[]
          notes: string | null
          marketing_opt_in: boolean
          marketing_opt_in_changed_at: string | null
          last_customer_message_at: string | null
          created_at: string
          updated_at: string
          whatsapp_user_id: string | null
          whatsapp_username: string | null
          marketing_stopped_at: string | null
          total_visits_count: number
          service_visits_count: number
          last_visit_at: string | null
          last_service_visit_at: string | null
          last_service_name: string | null
          last_service_category_id: string | null
          last_service_category_name: string | null
          last_product_category_id: string | null
          last_product_category_name: string | null
          total_spent_amount: number
          acquisition_source: string | null
        }
        Insert: {
          id?: string
          business_id?: string
          full_name?: string | null
          first_name?: never
          phone_e164?: string | null
          wa_id?: string | null
          whatsapp_profile_name?: string | null
          email?: string | null
          birth_date?: string | null
          special_date?: string | null
          special_date_label?: string | null
          tags?: string[]
          notes?: string | null
          marketing_opt_in?: boolean
          marketing_opt_in_changed_at?: string | null
          last_customer_message_at?: string | null
          created_at?: string
          updated_at?: string
          whatsapp_user_id?: string | null
          whatsapp_username?: string | null
          marketing_stopped_at?: string | null
          total_visits_count?: number
          service_visits_count?: number
          last_visit_at?: string | null
          last_service_visit_at?: string | null
          last_service_name?: string | null
          last_service_category_id?: string | null
          last_service_category_name?: string | null
          last_product_category_id?: string | null
          last_product_category_name?: string | null
          total_spent_amount?: number
          acquisition_source?: string | null
        }
        Update: {
          id?: string
          business_id?: string
          full_name?: string | null
          first_name?: never
          phone_e164?: string | null
          wa_id?: string | null
          whatsapp_profile_name?: string | null
          email?: string | null
          birth_date?: string | null
          special_date?: string | null
          special_date_label?: string | null
          tags?: string[]
          notes?: string | null
          marketing_opt_in?: boolean
          marketing_opt_in_changed_at?: string | null
          last_customer_message_at?: string | null
          created_at?: string
          updated_at?: string
          whatsapp_user_id?: string | null
          whatsapp_username?: string | null
          marketing_stopped_at?: string | null
          total_visits_count?: number
          service_visits_count?: number
          last_visit_at?: string | null
          last_service_visit_at?: string | null
          last_service_name?: string | null
          last_service_category_id?: string | null
          last_service_category_name?: string | null
          last_product_category_id?: string | null
          last_product_category_name?: string | null
          total_spent_amount?: number
          acquisition_source?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "contacts_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      conversations: {
        Row: {
          id: string
          business_id: string
          contact_id: string
          last_message_at: string | null
          last_message_preview: string | null
          last_message_direction: Database["public"]["Enums"]["message_direction"] | null
          unread_count: number
          is_archived: boolean
          created_at: string
          updated_at: string
          assigned_to: string | null
        }
        Insert: {
          id?: string
          business_id?: string
          contact_id: string
          last_message_at?: string | null
          last_message_preview?: string | null
          last_message_direction?: Database["public"]["Enums"]["message_direction"] | null
          unread_count?: number
          is_archived?: boolean
          created_at?: string
          updated_at?: string
          assigned_to?: string | null
        }
        Update: {
          id?: string
          business_id?: string
          contact_id?: string
          last_message_at?: string | null
          last_message_preview?: string | null
          last_message_direction?: Database["public"]["Enums"]["message_direction"] | null
          unread_count?: number
          is_archived?: boolean
          created_at?: string
          updated_at?: string
          assigned_to?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "conversations_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_contact_id_fkey"
            columns: ["business_id", "contact_id"]
            isOneToOne: true
            referencedRelation: "contacts"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      data_deletion_requests: {
        Row: {
          id: string
          confirmation_code: string
          request_hash: string | null
          source: string
          received_at: string
          completed_at: string | null
        }
        Insert: {
          id?: string
          confirmation_code: string
          request_hash?: string | null
          source?: string
          received_at?: string
          completed_at?: string | null
        }
        Update: {
          id?: string
          confirmation_code?: string
          request_hash?: string | null
          source?: string
          received_at?: string
          completed_at?: string | null
        }
        Relationships: []
      }
      file_removals: {
        Row: {
          id: number
          business_id: string
          prefix: string
          attempts: number
          last_error: string | null
          next_attempt_at: string
          created_at: string
        }
        Insert: {
          id?: number
          business_id: string
          prefix: string
          attempts?: number
          last_error?: string | null
          next_attempt_at?: string
          created_at?: string
        }
        Update: {
          id?: number
          business_id?: string
          prefix?: string
          attempts?: number
          last_error?: string | null
          next_attempt_at?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "file_removals_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      message_packs: {
        Row: {
          id: string
          messages: number
          price: number
          for_sale: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          messages: number
          price: number
          for_sale?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          messages?: number
          price?: number
          for_sale?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      messages: {
        Row: {
          id: string
          business_id: string
          conversation_id: string
          wamid: string | null
          direction: Database["public"]["Enums"]["message_direction"]
          type: Database["public"]["Enums"]["message_type"]
          content: string | null
          media_url: string | null
          payload: Json
          status: Database["public"]["Enums"]["message_status"]
          error_code: number | null
          error_message: string | null
          context_wamid: string | null
          template_id: string | null
          campaign_id: string | null
          automation_routine_id: string | null
          appointment_id: string | null
          dedupe_key: string | null
          message_at: string
          sent_at: string | null
          delivered_at: string | null
          read_at: string | null
          failed_at: string | null
          created_at: string
          updated_at: string
          from_business_app: boolean
          edited_at: string | null
          deleted_at: string | null
        }
        Insert: {
          id?: string
          business_id?: string
          conversation_id: string
          wamid?: string | null
          direction: Database["public"]["Enums"]["message_direction"]
          type?: Database["public"]["Enums"]["message_type"]
          content?: string | null
          media_url?: string | null
          payload?: Json
          status: Database["public"]["Enums"]["message_status"]
          error_code?: number | null
          error_message?: string | null
          context_wamid?: string | null
          template_id?: string | null
          campaign_id?: string | null
          automation_routine_id?: string | null
          appointment_id?: string | null
          dedupe_key?: string | null
          message_at?: string
          sent_at?: string | null
          delivered_at?: string | null
          read_at?: string | null
          failed_at?: string | null
          created_at?: string
          updated_at?: string
          from_business_app?: boolean
          edited_at?: string | null
          deleted_at?: string | null
        }
        Update: {
          id?: string
          business_id?: string
          conversation_id?: string
          wamid?: string | null
          direction?: Database["public"]["Enums"]["message_direction"]
          type?: Database["public"]["Enums"]["message_type"]
          content?: string | null
          media_url?: string | null
          payload?: Json
          status?: Database["public"]["Enums"]["message_status"]
          error_code?: number | null
          error_message?: string | null
          context_wamid?: string | null
          template_id?: string | null
          campaign_id?: string | null
          automation_routine_id?: string | null
          appointment_id?: string | null
          dedupe_key?: string | null
          message_at?: string
          sent_at?: string | null
          delivered_at?: string | null
          read_at?: string | null
          failed_at?: string | null
          created_at?: string
          updated_at?: string
          from_business_app?: boolean
          edited_at?: string | null
          deleted_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "messages_appointment_id_fkey"
            columns: ["business_id", "appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "messages_automation_routine_id_fkey"
            columns: ["business_id", "automation_routine_id"]
            isOneToOne: false
            referencedRelation: "automation_routines"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "messages_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_campaign_id_fkey"
            columns: ["business_id", "campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "messages_conversation_id_fkey"
            columns: ["business_id", "conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "messages_template_id_fkey"
            columns: ["business_id", "template_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_templates"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      payments: {
        Row: {
          id: string
          business_id: string | null
          business_name: string
          purpose: Database["public"]["Enums"]["payment_purpose"]
          plan_code: string | null
          period: Database["public"]["Enums"]["plan_period"] | null
          messages: number | null
          charge_id: string | null
          description: string
          amount: number
          currency: string
          method: Database["public"]["Enums"]["payment_method"]
          status: Database["public"]["Enums"]["payment_status"]
          provider_ref: string | null
          provider_tx_id: string | null
          checkout_url: string | null
          expires_at: string | null
          next_check_at: string | null
          check_count: number
          checked_at: string | null
          created_by_email: string | null
          receipt_number: number | null
          paid_at: string | null
          refunded_at: string | null
          note: string | null
          error: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          business_id?: string | null
          business_name: string
          purpose: Database["public"]["Enums"]["payment_purpose"]
          plan_code?: string | null
          period?: Database["public"]["Enums"]["plan_period"] | null
          messages?: number | null
          charge_id?: string | null
          description: string
          amount: number
          currency?: string
          method: Database["public"]["Enums"]["payment_method"]
          status?: Database["public"]["Enums"]["payment_status"]
          provider_ref?: string | null
          provider_tx_id?: string | null
          checkout_url?: string | null
          expires_at?: string | null
          next_check_at?: string | null
          check_count?: number
          checked_at?: string | null
          created_by_email?: string | null
          receipt_number?: number | null
          paid_at?: string | null
          refunded_at?: string | null
          note?: string | null
          error?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          business_id?: string | null
          business_name?: string
          purpose?: Database["public"]["Enums"]["payment_purpose"]
          plan_code?: string | null
          period?: Database["public"]["Enums"]["plan_period"] | null
          messages?: number | null
          charge_id?: string | null
          description?: string
          amount?: number
          currency?: string
          method?: Database["public"]["Enums"]["payment_method"]
          status?: Database["public"]["Enums"]["payment_status"]
          provider_ref?: string | null
          provider_tx_id?: string | null
          checkout_url?: string | null
          expires_at?: string | null
          next_check_at?: string | null
          check_count?: number
          checked_at?: string | null
          created_by_email?: string | null
          receipt_number?: number | null
          paid_at?: string | null
          refunded_at?: string | null
          note?: string | null
          error?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "payments_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_charge_id_fkey"
            columns: ["charge_id"]
            isOneToOne: false
            referencedRelation: "charges"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_plan_code_fkey"
            columns: ["plan_code"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["code"]
          },
        ]
      }
      plan_usage: {
        Row: {
          business_id: string
          month: string
          campaign_messages: number
          posts_published: number
        }
        Insert: {
          business_id: string
          month: string
          campaign_messages?: number
          posts_published?: number
        }
        Update: {
          business_id?: string
          month?: string
          campaign_messages?: number
          posts_published?: number
        }
        Relationships: [
          {
            foreignKeyName: "plan_usage_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      plans: {
        Row: {
          code: string
          name: string
          price_month: number
          price_year: number
          customers: number | null
          campaign_messages: number | null
          team_members: number | null
          posts: number | null
          for_sale: boolean
          sort_order: number
          updated_at: string
        }
        Insert: {
          code: string
          name: string
          price_month?: number
          price_year?: number
          customers?: number | null
          campaign_messages?: number | null
          team_members?: number | null
          posts?: number | null
          for_sale?: boolean
          sort_order?: number
          updated_at?: string
        }
        Update: {
          code?: string
          name?: string
          price_month?: number
          price_year?: number
          customers?: number | null
          campaign_messages?: number | null
          team_members?: number | null
          posts?: number | null
          for_sale?: boolean
          sort_order?: number
          updated_at?: string
        }
        Relationships: []
      }
      platform_admins: {
        Row: {
          user_id: string
          created_at: string
        }
        Insert: {
          user_id: string
          created_at?: string
        }
        Update: {
          user_id?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "platform_admins_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      platform_settings: {
        Row: {
          id: number
          meta_app_id: string | null
          whatsapp_signup_config_id: string | null
          social_login_config_id: string | null
          operator_name: string | null
          operator_address: string | null
          contact_email: string | null
          dpo_email: string | null
          legal_updated_at: string | null
          meta_app_secret_vault_id: string | null
          webhook_verify_token_vault_id: string | null
          created_at: string
          updated_at: string
          fapshi_mode: string
          fapshi_api_user_vault_id: string | null
          fapshi_api_key_vault_id: string | null
          fapshi_webhook_secret_vault_id: string | null
          tiktok_client_key: string | null
          tiktok_domain_verification: string | null
          tiktok_client_secret_vault_id: string | null
          linkedin_client_id: string | null
          linkedin_client_secret_vault_id: string | null
          instagram_app_id: string | null
          instagram_app_secret_vault_id: string | null
        }
        Insert: {
          id?: number
          meta_app_id?: string | null
          whatsapp_signup_config_id?: string | null
          social_login_config_id?: string | null
          operator_name?: string | null
          operator_address?: string | null
          contact_email?: string | null
          dpo_email?: string | null
          legal_updated_at?: string | null
          meta_app_secret_vault_id?: string | null
          webhook_verify_token_vault_id?: string | null
          created_at?: string
          updated_at?: string
          fapshi_mode?: string
          fapshi_api_user_vault_id?: string | null
          fapshi_api_key_vault_id?: string | null
          fapshi_webhook_secret_vault_id?: string | null
          tiktok_client_key?: string | null
          tiktok_domain_verification?: string | null
          tiktok_client_secret_vault_id?: string | null
          linkedin_client_id?: string | null
          linkedin_client_secret_vault_id?: string | null
          instagram_app_id?: string | null
          instagram_app_secret_vault_id?: string | null
        }
        Update: {
          id?: number
          meta_app_id?: string | null
          whatsapp_signup_config_id?: string | null
          social_login_config_id?: string | null
          operator_name?: string | null
          operator_address?: string | null
          contact_email?: string | null
          dpo_email?: string | null
          legal_updated_at?: string | null
          meta_app_secret_vault_id?: string | null
          webhook_verify_token_vault_id?: string | null
          created_at?: string
          updated_at?: string
          fapshi_mode?: string
          fapshi_api_user_vault_id?: string | null
          fapshi_api_key_vault_id?: string | null
          fapshi_webhook_secret_vault_id?: string | null
          tiktok_client_key?: string | null
          tiktok_domain_verification?: string | null
          tiktok_client_secret_vault_id?: string | null
          linkedin_client_id?: string | null
          linkedin_client_secret_vault_id?: string | null
          instagram_app_id?: string | null
          instagram_app_secret_vault_id?: string | null
        }
        Relationships: []
      }
      reviews: {
        Row: {
          id: string
          business_id: string
          contact_id: string
          appointment_id: string | null
          rating: number
          comment: string | null
          source: Database["public"]["Enums"]["review_source"]
          resolved_at: string | null
          resolved: boolean | null
          created_at: string
          updated_at: string
          request_message_id: string | null
          rating_message_id: string | null
        }
        Insert: {
          id?: string
          business_id?: string
          contact_id: string
          appointment_id?: string | null
          rating: number
          comment?: string | null
          source?: Database["public"]["Enums"]["review_source"]
          resolved_at?: string | null
          resolved?: never
          created_at?: string
          updated_at?: string
          request_message_id?: string | null
          rating_message_id?: string | null
        }
        Update: {
          id?: string
          business_id?: string
          contact_id?: string
          appointment_id?: string | null
          rating?: number
          comment?: string | null
          source?: Database["public"]["Enums"]["review_source"]
          resolved_at?: string | null
          resolved?: never
          created_at?: string
          updated_at?: string
          request_message_id?: string | null
          rating_message_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "reviews_appointment_id_fkey"
            columns: ["business_id", "appointment_id"]
            isOneToOne: true
            referencedRelation: "appointments"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "reviews_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reviews_contact_id_fkey"
            columns: ["business_id", "contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "reviews_rating_message_id_fkey"
            columns: ["business_id", "rating_message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "reviews_request_message_id_fkey"
            columns: ["business_id", "request_message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      social_posts: {
        Row: {
          id: string
          business_id: string
          platforms: string[]
          caption: string | null
          media_urls: string[]
          scheduled_for: string | null
          status: Database["public"]["Enums"]["social_post_status"]
          fb_post_id: string | null
          ig_container_id: string | null
          ig_media_id: string | null
          published_at: string | null
          attempts: number
          last_attempt_at: string | null
          error_log: string | null
          created_at: string
          updated_at: string
          plan_month: string | null
          blog_title: string | null
          blog_slug: string | null
          blog_excerpt: string | null
          blog_body: string | null
          tiktok_publish_id: string | null
          tiktok_post_id: string | null
          linkedin_video_urn: string | null
          linkedin_post_id: string | null
          website_post_id: string | null
          website_post_url: string | null
        }
        Insert: {
          id?: string
          business_id?: string
          platforms?: string[]
          caption?: string | null
          media_urls?: string[]
          scheduled_for?: string | null
          status?: Database["public"]["Enums"]["social_post_status"]
          fb_post_id?: string | null
          ig_container_id?: string | null
          ig_media_id?: string | null
          published_at?: string | null
          attempts?: number
          last_attempt_at?: string | null
          error_log?: string | null
          created_at?: string
          updated_at?: string
          plan_month?: string | null
          blog_title?: string | null
          blog_slug?: string | null
          blog_excerpt?: string | null
          blog_body?: string | null
          tiktok_publish_id?: string | null
          tiktok_post_id?: string | null
          linkedin_video_urn?: string | null
          linkedin_post_id?: string | null
          website_post_id?: string | null
          website_post_url?: string | null
        }
        Update: {
          id?: string
          business_id?: string
          platforms?: string[]
          caption?: string | null
          media_urls?: string[]
          scheduled_for?: string | null
          status?: Database["public"]["Enums"]["social_post_status"]
          fb_post_id?: string | null
          ig_container_id?: string | null
          ig_media_id?: string | null
          published_at?: string | null
          attempts?: number
          last_attempt_at?: string | null
          error_log?: string | null
          created_at?: string
          updated_at?: string
          plan_month?: string | null
          blog_title?: string | null
          blog_slug?: string | null
          blog_excerpt?: string | null
          blog_body?: string | null
          tiktok_publish_id?: string | null
          tiktok_post_id?: string | null
          linkedin_video_urn?: string | null
          linkedin_post_id?: string | null
          website_post_id?: string | null
          website_post_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "social_posts_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_templates: {
        Row: {
          id: string
          business_id: string
          meta_template_id: string
          name: string
          language: string
          category: Database["public"]["Enums"]["template_category"]
          status: Database["public"]["Enums"]["template_status"]
          components_json: Json
          variables: Json
          last_synced_at: string
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          business_id?: string
          meta_template_id: string
          name: string
          language: string
          category: Database["public"]["Enums"]["template_category"]
          status: Database["public"]["Enums"]["template_status"]
          components_json?: Json
          variables?: Json
          last_synced_at?: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          meta_template_id?: string
          name?: string
          language?: string
          category?: Database["public"]["Enums"]["template_category"]
          status?: Database["public"]["Enums"]["template_status"]
          components_json?: Json
          variables?: Json
          last_synced_at?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_templates_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      catalog_categories: {
        Row: {
          id: string
          business_id: string
          name: string
          kind: Database["public"]["Enums"]["catalog_kind"]
          message_label: string | null
          description: string | null
          image_url: string | null
          inactivity_days: number | null
          winback_eligible: boolean
          sort_order: number
          is_active: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          business_id?: string
          name: string
          kind?: Database["public"]["Enums"]["catalog_kind"]
          message_label?: string | null
          description?: string | null
          image_url?: string | null
          inactivity_days?: number | null
          winback_eligible?: boolean
          sort_order?: number
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          name?: string
          kind?: Database["public"]["Enums"]["catalog_kind"]
          message_label?: string | null
          description?: string | null
          image_url?: string | null
          inactivity_days?: number | null
          winback_eligible?: boolean
          sort_order?: number
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "catalog_categories_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      catalog_items: {
        Row: {
          id: string
          business_id: string
          category_id: string
          item_type: Database["public"]["Enums"]["catalog_item_type"]
          name: string
          description: string | null
          image_urls: string[]
          price_amount: number | null
          price_display: Database["public"]["Enums"]["price_display"]
          duration_mins: number | null
          buffer_mins: number
          visible_on_checkin: boolean
          bookable_on_whatsapp: boolean
          in_stock: boolean
          sort_order: number
          is_active: boolean
          archived_at: string | null
          created_at: string
          updated_at: string
          stock_quantity: number | null
          low_stock_threshold: number
          deposit_amount: number | null
          aftercare_notes: string | null
          rebook_days: number | null
        }
        Insert: {
          id?: string
          business_id?: string
          category_id: string
          item_type?: Database["public"]["Enums"]["catalog_item_type"]
          name: string
          description?: string | null
          image_urls?: string[]
          price_amount?: number | null
          price_display?: Database["public"]["Enums"]["price_display"]
          duration_mins?: number | null
          buffer_mins?: number
          visible_on_checkin?: boolean
          bookable_on_whatsapp?: boolean
          in_stock?: boolean
          sort_order?: number
          is_active?: boolean
          archived_at?: string | null
          created_at?: string
          updated_at?: string
          stock_quantity?: number | null
          low_stock_threshold?: number
          deposit_amount?: number | null
          aftercare_notes?: string | null
          rebook_days?: number | null
        }
        Update: {
          id?: string
          business_id?: string
          category_id?: string
          item_type?: Database["public"]["Enums"]["catalog_item_type"]
          name?: string
          description?: string | null
          image_urls?: string[]
          price_amount?: number | null
          price_display?: Database["public"]["Enums"]["price_display"]
          duration_mins?: number | null
          buffer_mins?: number
          visible_on_checkin?: boolean
          bookable_on_whatsapp?: boolean
          in_stock?: boolean
          sort_order?: number
          is_active?: boolean
          archived_at?: string | null
          created_at?: string
          updated_at?: string
          stock_quantity?: number | null
          low_stock_threshold?: number
          deposit_amount?: number | null
          aftercare_notes?: string | null
          rebook_days?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "catalog_items_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "catalog_items_category_id_fkey"
            columns: ["business_id", "category_id"]
            isOneToOne: false
            referencedRelation: "catalog_categories"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      visits: {
        Row: {
          id: string
          business_id: string
          contact_id: string
          appointment_id: string | null
          status: Database["public"]["Enums"]["visit_status"]
          source: Database["public"]["Enums"]["visit_source"]
          request_notes: string | null
          intake_answers: Json
          staff_notes: string | null
          served_by: string | null
          checked_in_at: string
          started_at: string | null
          completed_at: string | null
          cancelled_at: string | null
          created_at: string
          updated_at: string
          subtotal_amount: number | null
          discount_amount: number
          amount_paid: number | null
          payment_method: Database["public"]["Enums"]["visit_payment_method"] | null
          payment_reference: string | null
          checked_out_at: string | null
          receipt_sent_at: string | null
          stock_deducted: boolean
        }
        Insert: {
          id?: string
          business_id?: string
          contact_id: string
          appointment_id?: string | null
          status?: Database["public"]["Enums"]["visit_status"]
          source?: Database["public"]["Enums"]["visit_source"]
          request_notes?: string | null
          intake_answers?: Json
          staff_notes?: string | null
          served_by?: string | null
          checked_in_at?: string
          started_at?: string | null
          completed_at?: string | null
          cancelled_at?: string | null
          created_at?: string
          updated_at?: string
          subtotal_amount?: number | null
          discount_amount?: number
          amount_paid?: number | null
          payment_method?: Database["public"]["Enums"]["visit_payment_method"] | null
          payment_reference?: string | null
          checked_out_at?: string | null
          receipt_sent_at?: string | null
          stock_deducted?: boolean
        }
        Update: {
          id?: string
          business_id?: string
          contact_id?: string
          appointment_id?: string | null
          status?: Database["public"]["Enums"]["visit_status"]
          source?: Database["public"]["Enums"]["visit_source"]
          request_notes?: string | null
          intake_answers?: Json
          staff_notes?: string | null
          served_by?: string | null
          checked_in_at?: string
          started_at?: string | null
          completed_at?: string | null
          cancelled_at?: string | null
          created_at?: string
          updated_at?: string
          subtotal_amount?: number | null
          discount_amount?: number
          amount_paid?: number | null
          payment_method?: Database["public"]["Enums"]["visit_payment_method"] | null
          payment_reference?: string | null
          checked_out_at?: string | null
          receipt_sent_at?: string | null
          stock_deducted?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "visits_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "visits_contact_id_fkey"
            columns: ["business_id", "contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "visits_appointment_id_fkey"
            columns: ["business_id", "appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      visit_items: {
        Row: {
          id: string
          business_id: string
          visit_id: string
          catalog_item_id: string | null
          category_id: string | null
          item_type: Database["public"]["Enums"]["catalog_item_type"]
          item_name: string
          category_name: string | null
          quantity: number
          unit_price: number | null
          duration_mins: number | null
          created_at: string
        }
        Insert: {
          id?: string
          business_id?: string
          visit_id: string
          catalog_item_id?: string | null
          category_id?: string | null
          item_type?: Database["public"]["Enums"]["catalog_item_type"]
          item_name: string
          category_name?: string | null
          quantity?: number
          unit_price?: number | null
          duration_mins?: number | null
          created_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          visit_id?: string
          catalog_item_id?: string | null
          category_id?: string | null
          item_type?: Database["public"]["Enums"]["catalog_item_type"]
          item_name?: string
          category_name?: string | null
          quantity?: number
          unit_price?: number | null
          duration_mins?: number | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "visit_items_visit_id_fkey"
            columns: ["business_id", "visit_id"]
            isOneToOne: false
            referencedRelation: "visits"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      winback_offers: {
        Row: {
          id: string
          business_id: string
          contact_id: string
          routine_id: string | null
          message_id: string | null
          code: string
          discount_percent: number
          service_or_category: string
          valid_from: string
          valid_until: string
          status: Database["public"]["Enums"]["winback_offer_status"]
          redeemed_visit_id: string | null
          redeemed_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          business_id?: string
          contact_id: string
          routine_id?: string | null
          message_id?: string | null
          code: string
          discount_percent: number
          service_or_category: string
          valid_from: string
          valid_until: string
          status?: Database["public"]["Enums"]["winback_offer_status"]
          redeemed_visit_id?: string | null
          redeemed_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          contact_id?: string
          routine_id?: string | null
          message_id?: string | null
          code?: string
          discount_percent?: number
          service_or_category?: string
          valid_from?: string
          valid_until?: string
          status?: Database["public"]["Enums"]["winback_offer_status"]
          redeemed_visit_id?: string | null
          redeemed_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "winback_offers_contact_id_fkey"
            columns: ["business_id", "contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "winback_offers_redeemed_visit_id_fkey"
            columns: ["business_id", "redeemed_visit_id"]
            isOneToOne: false
            referencedRelation: "visits"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      quick_replies: {
        Row: {
          id: string
          business_id: string
          shortcut: string
          title: string
          body: string
          sort_order: number
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          business_id?: string
          shortcut: string
          title: string
          body: string
          sort_order?: number
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          shortcut?: string
          title?: string
          body?: string
          sort_order?: number
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "quick_replies_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      conversation_notes: {
        Row: {
          id: string
          business_id: string
          conversation_id: string
          author_id: string | null
          author_label: string
          body: string
          created_at: string
        }
        Insert: {
          id?: string
          business_id?: string
          conversation_id: string
          author_id?: string | null
          author_label: string
          body: string
          created_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          conversation_id?: string
          author_id?: string | null
          author_label?: string
          body?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversation_notes_conversation_fkey"
            columns: ["business_id", "conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      set_channel_app_secret: {
        Args: {
          p_kind: string
          p_value: string
        }
        Returns: undefined
      }
      get_channel_app_credentials: {
        Args: Record<PropertyKey, never>
        Returns: {
          tiktok_client_key: string | null
          tiktok_client_secret: string | null
          tiktok_domain_verification: string | null
          linkedin_client_id: string | null
          linkedin_client_secret: string | null
          instagram_app_id: string | null
          instagram_app_secret: string | null
        }[]
      }
      get_platform_site_url: {
        Args: Record<PropertyKey, never>
        Returns: string | null
      }
      set_platform_site_url: {
        Args: {
          p_site_url: string
        }
        Returns: undefined
      }
      save_instagram_connection: {
        Args: {
          p_business_id: string
          p_instagram_id: string
          p_username?: string | null
          p_access_token?: string | null
          p_access_ends_at?: string | null
        }
        Returns: undefined
      }
      disconnect_instagram: {
        Args: {
          p_business_id: string
        }
        Returns: undefined
      }
      save_business_tiktok_app: {
        Args: {
          p_business_id: string
          p_client_key: string
          p_client_secret?: string | null
        }
        Returns: undefined
      }
      get_business_tiktok_app: {
        Args: {
          p_business_id: string
        }
        Returns: {
          tiktok_client_key: string | null
          tiktok_client_secret: string | null
        }[]
      }
      save_business_linkedin_app: {
        Args: {
          p_business_id: string
          p_client_id: string
          p_client_secret?: string | null
        }
        Returns: undefined
      }
      get_business_linkedin_app: {
        Args: {
          p_business_id: string
        }
        Returns: {
          linkedin_client_id: string | null
          linkedin_client_secret: string | null
        }[]
      }
      save_tiktok_connection: {
        Args: {
          p_business_id: string
          p_open_id: string | null
          p_username: string | null
          p_display_name: string | null
          p_privacy_level: string
          p_access_token: string
          p_refresh_token?: string | null
          p_access_ends_at?: string | null
          p_refresh_ends_at?: string | null
        }
        Returns: undefined
      }
      disconnect_tiktok: {
        Args: {
          p_business_id: string
        }
        Returns: boolean
      }
      save_linkedin_connection: {
        Args: {
          p_business_id: string
          p_author_urn: string
          p_author_name: string | null
          p_targets?: Json | null
          p_access_token: string
          p_refresh_token?: string | null
          p_access_ends_at?: string | null
        }
        Returns: undefined
      }
      choose_linkedin_target: {
        Args: {
          p_business_id: string
          p_author_urn: string
        }
        Returns: undefined
      }
      disconnect_linkedin: {
        Args: {
          p_business_id: string
        }
        Returns: boolean
      }
      save_website_connection: {
        Args: {
          p_business_id: string
          p_provider: string
          p_name: string | null
          p_url: string
          p_username?: string | null
          p_secret?: string | null
          p_default_status?: string
        }
        Returns: undefined
      }
      disconnect_website: {
        Args: {
          p_business_id: string
        }
        Returns: boolean
      }
      get_business_channel_credentials: {
        Args: {
          p_business_id: string
        }
        Returns: {
          business_name: string | null
          site_url: string | null
          tiktok_client_key: string | null
          tiktok_client_secret: string | null
          tiktok_open_id: string | null
          tiktok_username: string | null
          tiktok_privacy_level: string
          tiktok_token: string | null
          tiktok_refresh_token: string | null
          tiktok_access_ends_at: string | null
          linkedin_client_id: string | null
          linkedin_client_secret: string | null
          linkedin_author_urn: string | null
          linkedin_token: string | null
          linkedin_refresh_token: string | null
          linkedin_access_ends_at: string | null
          website_provider: string | null
          website_url: string | null
          website_username: string | null
          website_default_status: string
          website_secret: string | null
          instagram_app_id: string | null
          instagram_app_secret: string | null
          instagram_account_id: string | null
          instagram_username: string | null
          instagram_token: string | null
          instagram_access_ends_at: string | null
        }[]
      }
      public_checkin_catalog: {
        Args: {
          p_slug: string
        }
        Returns: Json
      }
      submit_public_checkin: {
        Args: {
          p_slug: string
          p_full_name: string
          p_phone_e164: string
          p_email?: string | null
          p_birth_date?: string | null
          p_marketing_opt_in?: boolean
          p_items?: Json
          p_request_notes?: string | null
          p_intake_answers?: Json
          p_source?: string | null
        }
        Returns: Json
      }
      public_booking_catalog: {
        Args: {
          p_slug: string
        }
        Returns: Json
      }
      public_booking_slots: {
        Args: {
          p_slug: string
          p_from?: string | null
          p_days?: number
          p_duration_mins?: number | null
        }
        Returns: Json
      }
      submit_public_booking: {
        Args: {
          p_slug: string
          p_full_name: string
          p_phone_e164: string
          p_slot_start: string
          p_service_id?: string | null
          p_email?: string | null
          p_notes?: string | null
          p_marketing_opt_in?: boolean
          p_source?: string | null
        }
        Returns: Json
      }
      save_staff_visit: {
        Args: {
          p_visit_id: string | null
          p_contact_id: string
          p_status: Database["public"]["Enums"]["visit_status"]
          p_items?: Json
          p_request_notes?: string | null
          p_staff_notes?: string | null
          p_redeem_offer_id?: string | null
          p_served_by?: string | null
          p_payment_method?: Database["public"]["Enums"]["visit_payment_method"] | null
          p_amount_paid?: number | null
          p_discount_amount?: number | null
          p_payment_reference?: string | null
        }
        Returns: string
      }
      redeem_winback_offer: {
        Args: {
          p_offer_id: string
          p_visit_id?: string | null
        }
        Returns: boolean
      }
      record_winback_sent: {
        Args: {
          p_routine_id: string
          p_contact_id: string
          p_message_id: string
          p_code: string
          p_discount_percent: number
          p_service_or_category: string
          p_valid_from: string
          p_valid_until: string
        }
        Returns: string | null
      }
      accept_terms: {
        Args: {
          p_business_id: string
          p_version: string
        }
        Returns: undefined
      }
      add_member: {
        Args: {
          p_business_id: string
          p_user_id: string
          p_role: Database["public"]["Enums"]["member_role"]
        }
        Returns: undefined
      }
      add_messages_by_hand: {
        Args: {
          p_business_id: string
          p_messages: number
          p_amount?: number
          p_note?: string
        }
        Returns: Database["public"]["Tables"]["payments"]["Row"]
        SetofOptions: {
          from: "*"
          to: "payments"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      adopt_standard_templates: {
        Args: {
          p_business_id: string
          p_language: string
          p_mappings: Json
        }
        Returns: number
      }
      apply_whatsapp_identity_change: {
        Args: {
          p_business_id: string
          p_previous_user_id?: string
          p_user_id?: string
          p_wa_id?: string
          p_previous_wa_id?: string
        }
        Returns: string
      }
      apply_whatsapp_marketing_preference: {
        Args: {
          p_business_id: string
          p_preference: string
          p_changed_at: string
          p_user_id?: string
          p_wa_id?: string
        }
        Returns: string
      }
      apply_whatsapp_status: {
        Args: {
          p_business_id: string
          p_wamid: string
          p_status: Database["public"]["Enums"]["message_status"]
          p_status_at: string
          p_error_code?: number
          p_error_message?: string
          p_recipient_user_id?: string
        }
        Returns: string
      }
      appointments_in_range: {
        Args: {
          p_from: string
          p_to: string
        }
        Returns: {
          id: string
          contact_id: string
          display_name: string
          phone_e164: string
          service_name: string
          start_time: string
          end_time: string
          status: Database["public"]["Enums"]["appointment_status"]
          source: Database["public"]["Enums"]["appointment_source"]
          notes: string
          reminder_sent: boolean
          created_at: string
        }[]
      }
      attach_checkout: {
        Args: {
          p_payment_id: string
          p_tx_id: string
          p_url: string
        }
        Returns: undefined
      }
      automation_routine_stats: {
        Args: {
          p_days?: number
        }
        Returns: {
          routine_id: string
          sent: number
          failed: number
          last_sent_at: string
        }[]
      }
      available_slots: {
        Args: {
          p_from?: string
          p_days?: number
          p_ignore_appointment_id?: string
          p_business_id?: string
          p_duration_mins?: number | null
        }
        Returns: {
          slot_start: string
          slot_end: string
          local_date: string
          local_time: string
          duration_mins: number
        }[]
      }
      begin_business_deletion: {
        Args: {
          p_business_id: string
          p_name: string
        }
        Returns: string
      }
      begin_payment: {
        Args: {
          p_business_id: string
          p_purpose: Database["public"]["Enums"]["payment_purpose"]
          p_plan_code?: string
          p_period?: Database["public"]["Enums"]["plan_period"]
          p_pack_id?: string
          p_charge_id?: string
        }
        Returns: Database["public"]["Tables"]["payments"]["Row"]
        SetofOptions: {
          from: "*"
          to: "payments"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      book_whatsapp_slot: {
        Args: {
          p_contact_id: string
          p_slot_start: string
          p_service_name?: string
        }
        Returns: {
          appointment_id: string
          status: Database["public"]["Enums"]["appointment_status"]
          start_time: string
          end_time: string
        }[]
      }
      business_files: {
        Args: {
          p_business_id: string
          p_limit?: number
        }
        Returns: {
          bucket_id: string
          name: string
        }[]
      }
      business_for_phone_number: {
        Args: {
          p_phone_number_id: string
        }
        Returns: {
          business_id: string
          is_active: boolean
        }[]
      }
      campaign_audience: {
        Args: {
          p_target_tags?: string[]
        }
        Returns: {
          recipients: number
          excluded: number
        }[]
      }
      campaign_recipient_list: {
        Args: {
          p_campaign_id: string
          p_status?: Database["public"]["Enums"]["recipient_status"]
          p_limit?: number
          p_offset?: number
        }
        Returns: {
          id: string
          contact_id: string
          display_name: string
          phone_e164: string
          status: Database["public"]["Enums"]["recipient_status"]
          error_message: string
          sent_at: string
          delivered_at: string
          read_at: string
          failed_at: string
          total: number
        }[]
      }
      cancel_campaign: {
        Args: {
          p_campaign_id: string
        }
        Returns: number
      }
      cancel_charge: {
        Args: {
          p_charge_id: string
        }
        Returns: undefined
      }
      cancel_checkout: {
        Args: {
          p_payment_id: string
          p_error: string
        }
        Returns: undefined
      }
      capture_review_comment: {
        Args: {
          p_message_id: string
        }
        Returns: string
      }
      change_whatsapp_message: {
        Args: {
          p_business_id: string
          p_wamid: string
          p_direction: Database["public"]["Enums"]["message_direction"]
          p_change: string
          p_changed_at: string
          p_content?: string
        }
        Returns: {
          message_id: string
          changed: boolean
          media_url: string
        }[]
      }
      choose_social_page: {
        Args: {
          p_business_id: string
          p_page_id: string
        }
        Returns: undefined
      }
      claim_campaign_recipients: {
        Args: {
          p_campaign_id: string
          p_limit?: number
        }
        Returns: {
          recipient_id: string
          contact_id: string
          message_id: string
          attempts: number
          contact: Json
        }[]
      }
      claim_comment_replies: {
        Args: {
          p_limit?: number
          p_ids?: number[]
        }
        Returns: {
          id: number
          business_id: string
          post_id: string
          platform: string
          comment_id: string
          parent_comment_id: string
          commenter_name: string
          attempts: number
          message: string
          whatsapp_button: boolean
          public_reply: string
          caption: string
          page_id: string
          whatsapp_number: string
          language: string
        }[]
      }
      claim_file_removals: {
        Args: {
          p_limit: number
        }
        Returns: Database["public"]["Tables"]["file_removals"]["Row"][]
        SetofOptions: {
          from: "*"
          to: "file_removals"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      claim_social_posts: {
        Args: {
          p_limit?: number
        }
        Returns: Database["public"]["Tables"]["social_posts"]["Row"][]
        SetofOptions: {
          from: "*"
          to: "social_posts"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      clear_business: {
        Args: {
          p_business_id: string
        }
        Returns: boolean
      }
      clients_for_meta: {
        Args: never
        Returns: {
          id: string
          name: string
          status: Database["public"]["Enums"]["business_status"]
          client_since: string
          owners: string[]
          whatsapp_business_account_id: string
          whatsapp_phone_number_id: string
          whatsapp_display_phone_number: string
          facebook_page_id: string
          instagram_business_account_id: string
          meta_business_portfolio_id: string
          privacy_policy_url: string
          terms_version: string
          terms_accepted_at: string
          terms_accepted_email: string
        }[]
      }
      complete_routine_run: {
        Args: {
          p_routine_id: string
        }
        Returns: boolean
      }
      contact_tag_counts: {
        Args: never
        Returns: {
          tag: string
          contacts: number
        }[]
      }
      contacts_celebrating: {
        Args: {
          p_month: number
        }
        Returns: {
          contact_id: string
          display_name: string
          kind: string
          celebrates_on: string
          day: number
          label: string
          marketing_opt_in: boolean
        }[]
      }
      create_business: {
        Args: {
          p_name: string
          p_owner_id?: string
          p_timezone?: string
          p_phone_region?: string
        }
        Returns: string
      }
      create_charge: {
        Args: {
          p_business_id: string
          p_description: string
          p_amount: number
        }
        Returns: Database["public"]["Tables"]["charges"]["Row"]
        SetofOptions: {
          from: "*"
          to: "charges"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      delete_business: {
        Args: {
          p_business_id: string
        }
        Returns: undefined
      }
      delete_business_logins: {
        Args: {
          p_business_id: string
        }
        Returns: string[]
      }
      delete_contact_tag: {
        Args: {
          p_tag: string
        }
        Returns: number
      }
      disconnect_social: {
        Args: {
          p_business_id: string
          p_reason?: string
          p_happened_at?: string
        }
        Returns: boolean
      }
      disconnect_whatsapp: {
        Args: {
          p_business_id: string
          p_reason?: string
          p_happened_at?: string
        }
        Returns: boolean
      }
      due_campaigns: {
        Args: {
          p_limit?: number
        }
        Returns: string[]
      }
      due_routines: {
        Args: {
          p_limit?: number
        }
        Returns: Database["public"]["Tables"]["automation_routines"]["Row"][]
        SetofOptions: {
          from: "*"
          to: "automation_routines"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      ensure_conversation: {
        Args: {
          p_contact_id: string
        }
        Returns: string
      }
      existing_contact_phones: {
        Args: {
          p_phones: string[]
        }
        Returns: string[]
      }
      finish_campaigns: {
        Args: never
        Returns: string[]
      }
      finish_comment_reply: {
        Args: {
          p_id: number
          p_sent: boolean
          p_error?: string
          p_retry?: boolean
          p_public_status?: string
        }
        Returns: undefined
      }
      finish_file_removal: {
        Args: {
          p_id: number
          p_error?: string
        }
        Returns: undefined
      }
      get_business_credentials: {
        Args: {
          p_business_id: string
        }
        Returns: {
          meta_app_id: string
          meta_app_secret: string
          whatsapp_token: string
          whatsapp_pin: string
          social_token: string
          instagram_token: string | null
          whatsapp_business_account_id: string
          whatsapp_phone_number_id: string
          facebook_page_id: string
          instagram_business_account_id: string
          is_active: boolean
        }[]
      }
      get_payment_credentials: {
        Args: never
        Returns: {
          mode: string
          api_user: string
          api_key: string
          webhook_secret: string
        }[]
      }
      get_platform_credentials: {
        Args: never
        Returns: {
          meta_app_id: string
          meta_app_secret: string
          webhook_verify_token: string
        }[]
      }
      give_plan: {
        Args: {
          p_business_id: string
          p_plan_code: string
          p_paid_until: string
          p_amount?: number
          p_note?: string
        }
        Returns: Database["public"]["Tables"]["payments"]["Row"]
        SetofOptions: {
          from: "*"
          to: "payments"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      import_contacts: {
        Args: {
          p_rows: Json
          p_update_existing?: boolean
        }
        Returns: {
          inserted: number
          updated: number
          skipped: number
        }[]
      }
      inbox_conversations: {
        Args: {
          p_view?: string
          p_search?: string
          p_tag?: string
          p_conversation_id?: string
          p_before_at?: string
          p_before_id?: string
          p_limit?: number
        }
        Returns: {
          id: string
          contact_id: string
          sort_at: string
          last_message_at: string
          last_message_preview: string
          last_message_direction: Database["public"]["Enums"]["message_direction"]
          unread_count: number
          is_archived: boolean
          display_name: string
          phone_e164: string
          whatsapp_user_id: string
          whatsapp_username: string
          tags: string[]
          marketing_opt_in: boolean
          last_customer_message_at: string
        }[]
      }
      inbox_unread_total: {
        Args: never
        Returns: number
      }
      ingest_whatsapp_echo: {
        Args: {
          p_business_id: string
          p_wamid: string
          p_type: Database["public"]["Enums"]["message_type"]
          p_message_at: string
          p_wa_id?: string
          p_user_id?: string
          p_content?: string
          p_payload?: Json
          p_context_wamid?: string
        }
        Returns: {
          message_id: string
          conversation_id: string
          contact_id: string
          message_created: boolean
        }[]
      }
      ingest_whatsapp_message: {
        Args: {
          p_business_id: string
          p_wamid: string
          p_type: Database["public"]["Enums"]["message_type"]
          p_message_at: string
          p_wa_id?: string
          p_user_id?: string
          p_profile_name?: string
          p_username?: string
          p_content?: string
          p_payload?: Json
          p_context_wamid?: string
        }
        Returns: {
          message_id: string
          conversation_id: string
          contact_id: string
          contact_created: boolean
          message_created: boolean
        }[]
      }
      join_business: {
        Args: {
          p_business_id: string
        }
        Returns: undefined
      }
      login_for_email: {
        Args: {
          p_email: string
        }
        Returns: {
          user_id: string
          confirmed: boolean
        }[]
      }
      mark_charge_paid: {
        Args: {
          p_charge_id: string
          p_note?: string
        }
        Returns: Database["public"]["Tables"]["payments"]["Row"]
        SetofOptions: {
          from: "*"
          to: "payments"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      mark_conversation_read: {
        Args: {
          p_conversation_id: string
        }
        Returns: string
      }
      note_plan_reminder: {
        Args: {
          p_business_id: string
          p_paid_until: string
          p_kind: number
        }
        Returns: boolean
      }
      note_whatsapp_setup: {
        Args: {
          p_business_id: string
          p_account_id: string
          p_phone_number_id: string
          p_step: string
          p_state: Json
          p_used?: string[]
        }
        Returns: boolean
      }
      payments_to_check: {
        Args: {
          p_limit?: number
        }
        Returns: Database["public"]["Tables"]["payments"]["Row"][]
        SetofOptions: {
          from: "*"
          to: "payments"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      plan_overview: {
        Args: {
          p_business_id: string
        }
        Returns: Json
      }
      plan_reminders_due: {
        Args: never
        Returns: {
          business_id: string
          business_name: string
          plan_name: string
          paid_until: string
          kind: number
          owner_emails: string[]
          time_zone: string
        }[]
      }
      platform_clients: {
        Args: {
          p_business_id?: string
        }
        Returns: {
          id: string
          name: string
          status: Database["public"]["Enums"]["business_status"]
          created_at: string
          people: number
          owners: string[]
          whatsapp_number: string
          has_whatsapp: boolean
          has_facebook: boolean
          has_instagram: boolean
          token_status: Database["public"]["Enums"]["meta_token_status"]
          needs_attention: boolean
        }[]
      }
      queue_whatsapp_message: {
        Args: {
          p_contact_id: string
          p_content: string
          p_payload: Json
          p_dedupe_key: string
          p_type?: Database["public"]["Enums"]["message_type"]
          p_template_id?: string
          p_campaign_id?: string
          p_campaign_recipient_id?: string
          p_automation_routine_id?: string
          p_appointment_id?: string
        }
        Returns: string
      }
      record_comment: {
        Args: {
          p_platform: string
          p_account_id: string
          p_post_ref: string
          p_comment_id: string
          p_commenter_id: string
          p_commenter_name: string
          p_text: string
          p_commented_at: string
          p_parent_id?: string
        }
        Returns: {
          reply_id: number
          outcome: string
        }[]
      }
      record_whatsapp_review: {
        Args: {
          p_contact_id: string
          p_message_id: string
          p_rating: number
          p_appointment_id?: string
          p_request_wamid?: string
        }
        Returns: {
          review_id: string
          outcome: string
        }[]
      }
      refund_payment: {
        Args: {
          p_payment_id: string
          p_note: string
        }
        Returns: undefined
      }
      release_campaign_recipients: {
        Args: {
          p_recipient_ids: string[]
          p_attempted?: boolean
        }
        Returns: undefined
      }
      remove_member: {
        Args: {
          p_business_id: string
          p_user_id: string
        }
        Returns: undefined
      }
      rename_contact_tag: {
        Args: {
          p_from: string
          p_to: string
        }
        Returns: number
      }
      replace_availability_rules: {
        Args: {
          p_rules: Json
        }
        Returns: number
      }
      review_feed: {
        Args: {
          p_filter?: string
          p_rating?: number
          p_search?: string
          p_contact_id?: string
          p_from?: string
          p_limit?: number
          p_offset?: number
        }
        Returns: {
          id: string
          contact_id: string
          appointment_id: string
          rating: number
          comment: string
          source: Database["public"]["Enums"]["review_source"]
          resolved_at: string
          created_at: string
          updated_at: string
          display_name: string
          phone_e164: string
          conversation_id: string
          service_name: string
          appointment_start: string
          total: number
        }[]
      }
      review_summary: {
        Args: {
          p_from?: string
          p_to?: string
        }
        Returns: {
          total: number
          average: number
          rating_1: number
          rating_2: number
          rating_3: number
          rating_4: number
          rating_5: number
          with_comment: number
          needs_attention: number
          previous_total: number
          previous_average: number
        }[]
      }
      routine_targets: {
        Args: {
          p_routine_id: string
          p_limit?: number
        }
        Returns: {
          contact_id: string
          appointment_id: string
          dedupe_key: string
          context: Json
        }[]
      }
      save_social_connection: {
        Args: {
          p_business_id: string
          p_via: string
          p_page_id?: string
          p_instagram_id?: string
          p_pages?: Json
          p_token?: string
          p_access_ends_at?: string
          p_portfolio_id?: string
        }
        Returns: undefined
      }
      save_whatsapp_connection: {
        Args: {
          p_business_id: string
          p_account_id: string
          p_phone_number_id: string
          p_display_phone_number: string
          p_via: string
          p_on_business_app?: boolean
          p_token?: string
          p_access_ends_at?: string
          p_automations?: boolean
        }
        Returns: undefined
      }
      save_whatsapp_pin: {
        Args: {
          p_business_id: string
          p_phone_number_id: string
          p_pin: string
        }
        Returns: undefined
      }
      scheduler_status: {
        Args: never
        Returns: Json
      }
      sending_campaigns: {
        Args: {
          p_limit?: number
        }
        Returns: Database["public"]["Tables"]["campaigns"]["Row"][]
        SetofOptions: {
          from: "*"
          to: "campaigns"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      set_business_secret: {
        Args: {
          p_business_id: string
          p_kind: Database["public"]["Enums"]["business_secret_kind"]
          p_value: string
        }
        Returns: undefined
      }
      set_business_status: {
        Args: {
          p_business_id: string
          p_status: Database["public"]["Enums"]["business_status"]
        }
        Returns: undefined
      }
      set_member_role: {
        Args: {
          p_business_id: string
          p_user_id: string
          p_role: Database["public"]["Enums"]["member_role"]
        }
        Returns: undefined
      }
      set_payment_secret: {
        Args: {
          p_kind: string
          p_value: string
        }
        Returns: undefined
      }
      set_platform_secret: {
        Args: {
          p_kind: Database["public"]["Enums"]["platform_secret_kind"]
          p_value: string
        }
        Returns: undefined
      }
      settle_payment: {
        Args: {
          p_payment_id: string
          p_fapshi_status: string
          p_amount?: number
          p_error?: string
        }
        Returns: Database["public"]["Tables"]["payments"]["Row"]
        SetofOptions: {
          from: "*"
          to: "payments"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      social_post_counts: {
        Args: never
        Returns: {
          status: Database["public"]["Enums"]["social_post_status"]
          posts: number
        }[]
      }
      social_posts_in_range: {
        Args: {
          p_from: string
          p_to: string
        }
        Returns: Database["public"]["Tables"]["social_posts"]["Row"][]
        SetofOptions: {
          from: "*"
          to: "social_posts"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      start_campaign: {
        Args: {
          p_campaign_id: string
        }
        Returns: {
          started: boolean
          recipients: number
          error: string
        }[]
      }
      team_members: {
        Args: {
          p_business_id?: string
        }
        Returns: {
          user_id: string
          email: string
          role: Database["public"]["Enums"]["member_role"]
          joined: boolean
          added_at: string
        }[]
      }
    }
    Enums: {
      appointment_source:
        | "manual"
        | "whatsapp"
        | "web"
      appointment_status:
        | "pending"
        | "confirmed"
        | "checked_in"
        | "in_progress"
        | "completed"
        | "cancelled"
        | "no_show"
      catalog_item_type:
        | "service"
        | "product"
      catalog_kind:
        | "service"
        | "product"
        | "mixed"
      business_secret_kind:
        | "whatsapp_token"
        | "social_token"
      business_status:
        | "active"
        | "suspended"
        | "deleting"
      campaign_status:
        | "draft"
        | "scheduled"
        | "sending"
        | "completed"
        | "cancelled"
        | "failed"
      charge_status:
        | "open"
        | "paid"
        | "cancelled"
      member_role:
        | "owner"
        | "staff"
      message_direction:
        | "inbound"
        | "outbound"
      message_status:
        | "pending"
        | "sent"
        | "delivered"
        | "read"
        | "failed"
        | "received"
      message_type:
        | "text"
        | "image"
        | "video"
        | "audio"
        | "document"
        | "sticker"
        | "location"
        | "contacts"
        | "interactive"
        | "button"
        | "template"
        | "reaction"
        | "order"
        | "system"
        | "unsupported"
      meta_token_status:
        | "unknown"
        | "valid"
        | "invalid"
        | "expired"
      payment_method:
        | "fapshi"
        | "manual"
      payment_purpose:
        | "plan"
        | "messages"
        | "charge"
      payment_status:
        | "pending"
        | "paid"
        | "failed"
        | "expired"
        | "cancelled"
        | "refunded"
      plan_period:
        | "month"
        | "year"
      platform_secret_kind:
        | "app_secret"
        | "webhook_verify_token"
      price_display:
        | "fixed"
        | "from"
        | "hidden"
      recipient_status:
        | "pending"
        | "sending"
        | "sent"
        | "delivered"
        | "read"
        | "failed"
        | "skipped"
      review_source:
        | "whatsapp"
        | "manual"
      routine_type:
        | "birthday"
        | "special_date"
        | "appointment_reminder"
        | "review_request"
        | "inactivity_winback"
      social_post_status:
        | "draft"
        | "scheduled"
        | "publishing"
        | "published"
        | "failed"
      template_category:
        | "marketing"
        | "utility"
        | "authentication"
      template_status:
        | "approved"
        | "pending"
        | "rejected"
        | "paused"
        | "disabled"
        | "in_appeal"
        | "pending_deletion"
        | "deleted"
        | "limit_exceeded"
        | "archived"
      visit_payment_method:
        | "cash"
        | "mtn_momo"
        | "orange_money"
        | "card"
        | "bank_transfer"
        | "other"
      visit_source:
        | "appointment"
        | "checkin_form"
        | "manual"
      visit_status:
        | "checked_in"
        | "in_progress"
        | "completed"
        | "cancelled"
      winback_offer_status:
        | "issued"
        | "redeemed"
        | "expired"
        | "cancelled"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type PublicSchema = Omit<Database, "__InternalSupabase">["public"]

export type Tables<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Row"]
export type TablesInsert<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Insert"]
export type TablesUpdate<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Update"]
export type Enums<T extends keyof PublicSchema["Enums"]> = PublicSchema["Enums"][T]

export const Constants = {
  public: {
    Enums: {
      appointment_source: ["manual", "whatsapp", "web"],
      appointment_status: ["pending", "confirmed", "checked_in", "in_progress", "completed", "cancelled", "no_show"],
      catalog_item_type: ["service", "product"],
      catalog_kind: ["service", "product", "mixed"],
      business_secret_kind: ["whatsapp_token", "social_token"],
      business_status: ["active", "suspended", "deleting"],
      campaign_status: ["draft", "scheduled", "sending", "completed", "cancelled", "failed"],
      charge_status: ["open", "paid", "cancelled"],
      member_role: ["owner", "staff"],
      message_direction: ["inbound", "outbound"],
      message_status: ["pending", "sent", "delivered", "read", "failed", "received"],
      message_type: ["text", "image", "video", "audio", "document", "sticker", "location", "contacts", "interactive", "button", "template", "reaction", "order", "system", "unsupported"],
      meta_token_status: ["unknown", "valid", "invalid", "expired"],
      payment_method: ["fapshi", "manual"],
      payment_purpose: ["plan", "messages", "charge"],
      payment_status: ["pending", "paid", "failed", "expired", "cancelled", "refunded"],
      plan_period: ["month", "year"],
      platform_secret_kind: ["app_secret", "webhook_verify_token"],
      price_display: ["fixed", "from", "hidden"],
      recipient_status: ["pending", "sending", "sent", "delivered", "read", "failed", "skipped"],
      review_source: ["whatsapp", "manual"],
      routine_type: ["birthday", "special_date", "appointment_reminder", "review_request", "inactivity_winback"],
      social_post_status: ["draft", "scheduled", "publishing", "published", "failed"],
      template_category: ["marketing", "utility", "authentication"],
      template_status: ["approved", "pending", "rejected", "paused", "disabled", "in_appeal", "pending_deletion", "deleted", "limit_exceeded", "archived"],
      visit_payment_method: ["cash", "mtn_momo", "orange_money", "card", "bank_transfer", "other"],
      visit_source: ["appointment", "checkin_form", "manual"],
      visit_status: ["checked_in", "in_progress", "completed", "cancelled"],
      winback_offer_status: ["issued", "redeemed", "expired", "cancelled"],
    },
  },
} as const

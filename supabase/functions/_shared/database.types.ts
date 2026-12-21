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
          stylist_id: string | null
          quoted_price: number | null
          deposit_amount: number | null
          deposit_paid: boolean
          acquisition_source: string | null
          confirmed_at: string | null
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
          stylist_id?: string | null
          quoted_price?: number | null
          deposit_amount?: number | null
          deposit_paid?: boolean
          acquisition_source?: string | null
          confirmed_at?: string | null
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
          stylist_id?: string | null
          quoted_price?: number | null
          deposit_amount?: number | null
          deposit_paid?: boolean
          acquisition_source?: string | null
          confirmed_at?: string | null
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
      assistant_turns: {
        Row: {
          id: string
          business_id: string
          conversation_id: string
          status: string
          message_id: string | null
          due_at: string
          locked_until: string | null
          attempts: number
          started_at: string | null
          finished_at: string | null
          seen_until: string | null
          model: string | null
          replies: number
          tool_calls: number
          input_tokens: number
          output_tokens: number
          cache_write_tokens: number
          cache_read_tokens: number
          cost_usd: number
          note: string | null
          created_at: string
        }
        Insert: {
          id?: string
          business_id: string
          conversation_id: string
          status?: string
          message_id?: string | null
          due_at?: string
          locked_until?: string | null
          attempts?: number
          started_at?: string | null
          finished_at?: string | null
          seen_until?: string | null
          model?: string | null
          replies?: number
          tool_calls?: number
          input_tokens?: number
          output_tokens?: number
          cache_write_tokens?: number
          cache_read_tokens?: number
          cost_usd?: number
          note?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          conversation_id?: string
          status?: string
          message_id?: string | null
          due_at?: string
          locked_until?: string | null
          attempts?: number
          started_at?: string | null
          finished_at?: string | null
          seen_until?: string | null
          model?: string | null
          replies?: number
          tool_calls?: number
          input_tokens?: number
          output_tokens?: number
          cache_write_tokens?: number
          cache_read_tokens?: number
          cost_usd?: number
          note?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "assistant_turns_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "assistant_turns_conversation_fkey"
            columns: ["business_id", "conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "assistant_turns_message_fkey"
            columns: ["business_id", "message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      events: {
        Row: {
          id: string
          business_id: string
          event_key: string
          title: string
          description: string | null
          kind: string
          location: string | null
          online_url: string | null
          starts_at: string
          ends_at: string
          capacity: number | null
          status: string
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          business_id: string
          event_key?: string
          title: string
          description?: string | null
          kind?: string
          location?: string | null
          online_url?: string | null
          starts_at: string
          ends_at: string
          capacity?: number | null
          status?: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          event_key?: string
          title?: string
          description?: string | null
          kind?: string
          location?: string | null
          online_url?: string | null
          starts_at?: string
          ends_at?: string
          capacity?: number | null
          status?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      checkout_payments: {
        Row: {
          id: string
          business_id: string
          contact_id: string | null
          visit_id: string | null
          amount: number
          status: string
          mode: string
          account_ref: string
          fapshi_trans_id: string | null
          link: string | null
          medium: string | null
          method: Database["public"]["Enums"]["visit_payment_method"] | null
          fapshi_status: string | null
          asked_at: string | null
          swept_at: string | null
          last_error: string | null
          created_by: string | null
          created_at: string
          paid_at: string | null
          closed_at: string | null
          deposit_ahead: number | null
          second_look_done: boolean
          sorted_at: string | null
          sorted_by: string | null
          sorted_note: string | null
        }
        Insert: {
          id?: string
          business_id: string
          contact_id?: string | null
          visit_id?: string | null
          amount: number
          status?: string
          mode: string
          account_ref: string
          fapshi_trans_id?: string | null
          link?: string | null
          medium?: string | null
          method?: Database["public"]["Enums"]["visit_payment_method"] | null
          fapshi_status?: string | null
          asked_at?: string | null
          swept_at?: string | null
          last_error?: string | null
          created_by?: string | null
          created_at?: string
          paid_at?: string | null
          closed_at?: string | null
          deposit_ahead?: number | null
          second_look_done?: boolean
          sorted_at?: string | null
          sorted_by?: string | null
          sorted_note?: string | null
        }
        Update: {
          id?: string
          business_id?: string
          contact_id?: string | null
          visit_id?: string | null
          amount?: number
          status?: string
          mode?: string
          account_ref?: string
          fapshi_trans_id?: string | null
          link?: string | null
          medium?: string | null
          method?: Database["public"]["Enums"]["visit_payment_method"] | null
          fapshi_status?: string | null
          asked_at?: string | null
          swept_at?: string | null
          last_error?: string | null
          created_by?: string | null
          created_at?: string
          paid_at?: string | null
          closed_at?: string | null
          deposit_ahead?: number | null
          second_look_done?: boolean
          sorted_at?: string | null
          sorted_by?: string | null
          sorted_note?: string | null
        }
        Relationships: []
      }
      day_closes: {
        Row: {
          id: string
          business_id: string
          day: string
          version: number
          opening_cash: number
          cash_paid_out: number
          paid_out_expenses: number
          cash_left: number | null
          note: string | null
          counted_by: string | null
          counted_at: string
        }
        Insert: {
          id?: string
          business_id: string
          day: string
          version: number
          opening_cash?: number
          cash_paid_out?: number
          paid_out_expenses?: number
          cash_left?: number | null
          note?: string | null
          counted_by?: string | null
          counted_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          day?: string
          version?: number
          opening_cash?: number
          cash_paid_out?: number
          paid_out_expenses?: number
          cash_left?: number | null
          note?: string | null
          counted_by?: string | null
          counted_at?: string
        }
        Relationships: []
      }
      day_close_lines: {
        Row: {
          close_id: string
          business_id: string
          method: string
          takings: number
          expected: number
          counted: number | null
        }
        Insert: {
          close_id: string
          business_id: string
          method: string
          takings: number
          expected: number
          counted?: number | null
        }
        Update: {
          close_id?: string
          business_id?: string
          method?: string
          takings?: number
          expected?: number
          counted?: number | null
        }
        Relationships: []
      }
      event_signups: {
        Row: {
          id: string
          business_id: string
          event_id: string
          contact_id: string
          status: string
          via: string
          attended_at: string | null
          first_attended_at: string | null
          created_at: string
        }
        Insert: {
          id?: string
          business_id: string
          event_id: string
          contact_id: string
          status?: string
          via: string
          attended_at?: string | null
          first_attended_at?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          event_id?: string
          contact_id?: string
          status?: string
          via?: string
          attended_at?: string | null
          first_attended_at?: string | null
          created_at?: string
        }
        Relationships: []
      }
      giveaways: {
        Row: {
          id: string
          business_id: string
          giveaway_key: string
          title: string
          prize: string
          details: string | null
          winners: number
          ends_at: string
          status: string
          drawn_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          business_id: string
          giveaway_key?: string
          title: string
          prize: string
          details?: string | null
          winners?: number
          ends_at: string
          status?: string
          drawn_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          giveaway_key?: string
          title?: string
          prize?: string
          details?: string | null
          winners?: number
          ends_at?: string
          status?: string
          drawn_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      giveaway_entries: {
        Row: {
          id: string
          business_id: string
          giveaway_id: string
          contact_id: string
          via: string
          offers: boolean
          winner_rank: number | null
          passed_at: string | null
          told_at: string | null
          created_at: string
        }
        Insert: {
          id?: string
          business_id: string
          giveaway_id: string
          contact_id: string
          via: string
          offers?: boolean
          winner_rank?: number | null
          passed_at?: string | null
          told_at?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          giveaway_id?: string
          contact_id?: string
          via?: string
          offers?: boolean
          winner_rank?: number | null
          passed_at?: string | null
          told_at?: string | null
          created_at?: string
        }
        Relationships: []
      }
      owner_summary_whatsapp: {
        Row: {
          business_id: string
          phone_e164: string
          enabled: boolean
          verified_at: string | null
          set_by: string | null
          updated_at: string
        }
        Insert: {
          business_id: string
          phone_e164: string
          enabled?: boolean
        }
        Update: {
          phone_e164?: string
          enabled?: boolean
        }
        Relationships: []
      }
      expenses: {
        Row: {
          id: string
          business_id: string
          day: string
          amount: number
          category: string
          paid_from: string
          note: string | null
          created_at: string
          recorded_by: string | null
          voided_at: string | null
          voided_by: string | null
          request_id: string | null
        }
        Insert: {
          id?: string
          business_id: string
          day: string
          amount: number
          category: string
          paid_from: string
          note?: string | null
          created_at?: string
          recorded_by?: string | null
          voided_at?: string | null
          voided_by?: string | null
          request_id?: string | null
        }
        Update: {
          id?: string
          business_id?: string
          day?: string
          amount?: number
          category?: string
          paid_from?: string
          note?: string | null
          created_at?: string
          recorded_by?: string | null
          voided_at?: string | null
          voided_by?: string | null
          request_id?: string | null
        }
        Relationships: []
      }
      shop_orders: {
        Row: {
          id: string
          business_id: string
          contact_id: string | null
          catalog_item_id: string | null
          item_name: string
          quantity: number
          unit_price: number | null
          total_amount: number | null
          customer_name: string | null
          customer_phone: string | null
          status: Database["public"]["Enums"]["shop_order_status"]
          payment_link: string | null
          checkout_payment_id: string | null
          notes: string | null
          created_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          business_id?: string
          contact_id?: string | null
          catalog_item_id?: string | null
          item_name: string
          quantity?: number
          unit_price?: number | null
          total_amount?: number | null
          customer_name?: string | null
          customer_phone?: string | null
          status?: Database["public"]["Enums"]["shop_order_status"]
          payment_link?: string | null
          checkout_payment_id?: string | null
          notes?: string | null
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          contact_id?: string | null
          catalog_item_id?: string | null
          item_name?: string
          quantity?: number
          unit_price?: number | null
          total_amount?: number | null
          customer_name?: string | null
          customer_phone?: string | null
          status?: Database["public"]["Enums"]["shop_order_status"]
          payment_link?: string | null
          checkout_payment_id?: string | null
          notes?: string | null
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "shop_orders_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shop_orders_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shop_orders_catalog_item_id_fkey"
            columns: ["catalog_item_id"]
            isOneToOne: false
            referencedRelation: "catalog_items"
            referencedColumns: ["id"]
          },
        ]
      }
      stylists: {
        Row: {
          id: string
          business_id: string
          name: string
          user_id: string | null
          own_hours: boolean
          sort_order: number
          archived_at: string | null
          created_at: string
        }
        Insert: {
          id?: string
          business_id: string
          name: string
          user_id?: string | null
          own_hours?: boolean
          sort_order?: number
          archived_at?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          name?: string
          user_id?: string | null
          own_hours?: boolean
          sort_order?: number
          archived_at?: string | null
          created_at?: string
        }
        Relationships: []
      }
      stylist_hours: {
        Row: {
          id: string
          business_id: string
          stylist_id: string
          day_of_week: number
          start_time: string
          end_time: string
        }
        Insert: {
          id?: string
          business_id: string
          stylist_id: string
          day_of_week: number
          start_time: string
          end_time: string
        }
        Update: {
          id?: string
          business_id?: string
          stylist_id?: string
          day_of_week?: number
          start_time?: string
          end_time?: string
        }
        Relationships: []
      }
      stylist_days_off: {
        Row: {
          id: string
          business_id: string
          stylist_id: string
          start_date: string
          end_date: string
          note: string | null
          created_at: string
        }
        Insert: {
          id?: string
          business_id: string
          stylist_id: string
          start_date: string
          end_date: string
          note?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          stylist_id?: string
          start_date?: string
          end_date?: string
          note?: string | null
          created_at?: string
        }
        Relationships: []
      }
      stylist_rates: {
        Row: {
          id: string
          business_id: string
          stylist_id: string
          from_day: string
          percent: number
          set_by: string | null
          set_at: string
        }
        Insert: {
          id?: string
          business_id: string
          stylist_id: string
          from_day: string
          percent: number
          set_by?: string | null
          set_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          stylist_id?: string
          from_day?: string
          percent?: number
          set_by?: string | null
          set_at?: string
        }
        Relationships: []
      }
      product_costs: {
        Row: {
          id: string
          business_id: string
          catalog_item_id: string
          amount: number | null
          from_day: string
          set_by: string | null
          set_at: string
        }
        Insert: {
          id?: string
          business_id: string
          catalog_item_id: string
          amount?: number | null
          from_day: string
          set_by?: string | null
          set_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          catalog_item_id?: string
          amount?: number | null
          from_day?: string
          set_by?: string | null
          set_at?: string
        }
        Relationships: []
      }
      unit_costs: {
        Row: {
          unit_id: string
          business_id: string
          amount: number
          set_by: string | null
          set_at: string
        }
        Insert: {
          unit_id: string
          business_id: string
          amount: number
          set_by?: string | null
          set_at?: string
        }
        Update: {
          unit_id?: string
          business_id?: string
          amount?: number
          set_by?: string | null
          set_at?: string
        }
        Relationships: []
      }
      owed_entries: {
        Row: {
          id: string
          business_id: string
          contact_id: string
          kind: string
          amount: number
          visit_id: string | null
          method: Database['public']['Enums']['visit_payment_method'] | null
          reference: string | null
          note: string | null
          due_on: string | null
          at: string
          settle_at: string
          created_at: string
          recorded_by: string | null
          voided_at: string | null
          voided_by: string | null
          voided_why: string | null
          request_id: string | null
        }
        Insert: {
          id?: string
          business_id: string
          contact_id: string
          kind: string
          amount: number
          visit_id?: string | null
          method?: Database['public']['Enums']['visit_payment_method'] | null
          reference?: string | null
          note?: string | null
          due_on?: string | null
          at?: string
          settle_at?: string
          created_at?: string
          recorded_by?: string | null
          voided_at?: string | null
          voided_by?: string | null
          voided_why?: string | null
          request_id?: string | null
        }
        Update: {
          id?: string
          business_id?: string
          contact_id?: string
          kind?: string
          amount?: number
          visit_id?: string | null
          method?: Database['public']['Enums']['visit_payment_method'] | null
          reference?: string | null
          note?: string | null
          due_on?: string | null
          at?: string
          settle_at?: string
          created_at?: string
          recorded_by?: string | null
          voided_at?: string | null
          voided_by?: string | null
          voided_why?: string | null
          request_id?: string | null
        }
        Relationships: []
      }
      receipt_links: {
        Row: {
          visit_id: string
          business_id: string
          key: string
          created_at: string
        }
        Insert: {
          visit_id: string
          business_id: string
          key?: string
          created_at?: string
        }
        Update: {
          visit_id?: string
          business_id?: string
          key?: string
          created_at?: string
        }
        Relationships: []
      }
      quotes: {
        Row: {
          id: string
          business_id: string
          contact_id: string
          key: string
          items: Json
          total: number
          note: string | null
          valid_until: string
          created_by: string | null
          created_at: string
          cancelled_at: string | null
          visit_id: string | null
          request_id: string | null
        }
        Insert: {
          id?: string
          business_id: string
          contact_id: string
          key?: string
          items: Json
          total: number
          note?: string | null
          valid_until: string
          created_by?: string | null
          created_at?: string
          cancelled_at?: string | null
          visit_id?: string | null
          request_id?: string | null
        }
        Update: {
          id?: string
          business_id?: string
          contact_id?: string
          key?: string
          items?: Json
          total?: number
          note?: string | null
          valid_until?: string
          created_by?: string | null
          created_at?: string
          cancelled_at?: string | null
          visit_id?: string | null
          request_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "quotes_contact_fkey"
            columns: ["business_id", "contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "quotes_visit_fkey"
            columns: ["business_id", "visit_id"]
            isOneToOne: false
            referencedRelation: "visits"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      send_list_done: {
        Row: {
          id: string
          business_id: string
          contact_id: string
          kind: string
          subject_key: string
          outcome: string
          done_at: string
          done_by: string | null
        }
        Insert: {
          id?: string
          business_id: string
          contact_id: string
          kind: string
          subject_key: string
          outcome: string
          done_at?: string
          done_by?: string | null
        }
        Update: {
          id?: string
          business_id?: string
          contact_id?: string
          kind?: string
          subject_key?: string
          outcome?: string
          done_at?: string
          done_by?: string | null
        }
        Relationships: []
      }
      winback_nudges: {
        Row: {
          contact_id: string
          business_id: string
          nudged_at: string
          nudged_by: string | null
          sent_at: string | null
        }
        Insert: {
          contact_id: string
          business_id: string
          nudged_at?: string
          nudged_by?: string | null
          sent_at?: string | null
        }
        Update: {
          contact_id?: string
          business_id?: string
          nudged_at?: string
          nudged_by?: string | null
          sent_at?: string | null
        }
        Relationships: []
      }
      referrer_codes: {
        Row: {
          id: string
          business_id: string
          contact_id: string
          code: string
          created_at: string
        }
        Insert: {
          id?: string
          business_id: string
          contact_id: string
          code: string
          created_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          contact_id?: string
          code?: string
          created_at?: string
        }
        Relationships: []
      }
      attributions: {
        Row: {
          id: string
          business_id: string
          kind: string
          referrer_id: string
          visit_id: string | null
          invitee_id: string | null
          via: string | null
          recorded_by: string | null
          created_at: string
        }
        Insert: {
          id?: string
          business_id: string
          kind?: string
          referrer_id: string
          visit_id?: string | null
          invitee_id?: string | null
          via?: string | null
          recorded_by?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          kind?: string
          referrer_id?: string
          visit_id?: string | null
          invitee_id?: string | null
          via?: string | null
          recorded_by?: string | null
          created_at?: string
        }
        Relationships: []
      }
      audit_log: {
        Row: {
          id: number
          business_id: string
          at: string
          batch: number
          actor_id: string
          actor_email: string | null
          entity: string
          entity_id: string | null
          label: string | null
          action: string
          changes: Json
        }
        Insert: {
          id?: never
          business_id: string
          at?: string
          batch?: number
          actor_id: string
          actor_email?: string | null
          entity: string
          entity_id?: string | null
          label?: string | null
          action: string
          changes?: Json
        }
        Update: {
          id?: never
          business_id?: string
          at?: string
          batch?: number
          actor_id?: string
          actor_email?: string | null
          entity?: string
          entity_id?: string | null
          label?: string | null
          action?: string
          changes?: Json
        }
        Relationships: []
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
          target_group: string | null
          target_group_id: string | null
          repeat_after_days: number | null
          followup_config: Json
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
          target_group?: string | null
          target_group_id?: string | null
          repeat_after_days?: number | null
          followup_config?: Json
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
          target_group?: string | null
          target_group_id?: string | null
          repeat_after_days?: number | null
          followup_config?: Json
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
          {
            foreignKeyName: "automation_routines_target_group_id_fkey"
            columns: ["business_id", "target_group_id"]
            isOneToOne: false
            referencedRelation: "smart_groups"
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
      business_branding: {
        Row: {
          business_id: string
          primary_color: string | null
          accent_color: string | null
          assets_version: string | null
          updated_at: string
        }
        Insert: {
          business_id: string
          primary_color?: string | null
          accent_color?: string | null
          assets_version?: string | null
          updated_at?: string
        }
        Update: {
          business_id?: string
          primary_color?: string | null
          accent_color?: string | null
          assets_version?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "business_branding_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: true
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
          app_key: string
          customer_app_enabled: boolean
          business_kind: string | null
          daily_summary_enabled: boolean
          post_approval: boolean
          daily_summary_last_on: string | null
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
          whatsapp_quality: string | null
          whatsapp_number_status: string | null
          whatsapp_messaging_limit: string | null
          whatsapp_quality_number: string | null
          whatsapp_quality_checked_at: string | null
          whatsapp_at_risk_since: string | null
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
          assistant_enabled: boolean
          assistant_name: string | null
          assistant_instructions: string | null
          assistant_pause_hours: number
          assistant_can_book: boolean
          loyalty_enabled: boolean
          loyalty_every: number
          loyalty_discount_percent: number
          loyalty_valid_days: number
          loyalty_started_at: string | null
          deposits_online: boolean
          deposit_pay_minutes: number
          deposit_release: boolean
          waitlist_enabled: boolean
          waitlist_offer_minutes: number
          wanted_enabled: boolean
          community_enabled: boolean
          community_name: string | null
          community_welcome: string | null
          no_show_auto_minutes: number | null
          no_show_deposit_after: number | null
          no_show_deposit_amount: number | null
          back_office_shown: boolean
        }
        Insert: {
          business_id: string
          app_key?: string
          customer_app_enabled?: boolean
          business_kind?: string | null
          daily_summary_enabled?: boolean
          post_approval?: boolean
          daily_summary_last_on?: string | null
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
          whatsapp_quality?: string | null
          whatsapp_number_status?: string | null
          whatsapp_messaging_limit?: string | null
          whatsapp_quality_number?: string | null
          whatsapp_quality_checked_at?: string | null
          whatsapp_at_risk_since?: string | null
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
          checkin_slug: string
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
          instagram_token_vault_id?: string | null
          instagram_access_ends_at?: string | null
          instagram_username?: string | null
          instagram_notice?: string | null
          tiktok_client_key?: string | null
          tiktok_client_secret_vault_id?: string | null
          linkedin_client_id?: string | null
          linkedin_client_secret_vault_id?: string | null
          assistant_enabled?: boolean
          assistant_name?: string | null
          assistant_instructions?: string | null
          assistant_pause_hours?: number
          assistant_can_book?: boolean
          loyalty_enabled?: boolean
          loyalty_every?: number
          loyalty_discount_percent?: number
          loyalty_valid_days?: number
          loyalty_started_at?: string | null
          deposits_online?: boolean
          deposit_pay_minutes?: number
          deposit_release?: boolean
          waitlist_enabled?: boolean
          waitlist_offer_minutes?: number
          wanted_enabled?: boolean
          community_enabled?: boolean
          community_name?: string | null
          community_welcome?: string | null
          no_show_auto_minutes?: number | null
          no_show_deposit_after?: number | null
          no_show_deposit_amount?: number | null
          back_office_shown?: boolean
        }
        Update: {
          business_id?: string
          app_key?: string
          customer_app_enabled?: boolean
          business_kind?: string | null
          daily_summary_enabled?: boolean
          post_approval?: boolean
          daily_summary_last_on?: string | null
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
          whatsapp_quality?: string | null
          whatsapp_number_status?: string | null
          whatsapp_messaging_limit?: string | null
          whatsapp_quality_number?: string | null
          whatsapp_quality_checked_at?: string | null
          whatsapp_at_risk_since?: string | null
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
          instagram_token_vault_id?: string | null
          instagram_access_ends_at?: string | null
          instagram_username?: string | null
          instagram_notice?: string | null
          tiktok_client_key?: string | null
          tiktok_client_secret_vault_id?: string | null
          linkedin_client_id?: string | null
          linkedin_client_secret_vault_id?: string | null
          assistant_enabled?: boolean
          assistant_name?: string | null
          assistant_instructions?: string | null
          assistant_pause_hours?: number
          assistant_can_book?: boolean
          loyalty_enabled?: boolean
          loyalty_every?: number
          loyalty_discount_percent?: number
          loyalty_valid_days?: number
          loyalty_started_at?: string | null
          deposits_online?: boolean
          deposit_pay_minutes?: number
          deposit_release?: boolean
          waitlist_enabled?: boolean
          waitlist_offer_minutes?: number
          wanted_enabled?: boolean
          community_enabled?: boolean
          community_name?: string | null
          community_welcome?: string | null
          no_show_auto_minutes?: number | null
          no_show_deposit_after?: number | null
          no_show_deposit_amount?: number | null
          back_office_shown?: boolean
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
          target_group: string | null
          target_group_id: string | null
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
          target_group?: string | null
          target_group_id?: string | null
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
          target_group?: string | null
          target_group_id?: string | null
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
            foreignKeyName: "campaigns_target_group_id_fkey"
            columns: ["business_id", "target_group_id"]
            isOneToOne: false
            referencedRelation: "smart_groups"
            referencedColumns: ["business_id", "id"]
          },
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
          catalog_item_id: string | null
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
          catalog_item_id?: string | null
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
          catalog_item_id?: string | null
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
            foreignKeyName: "comment_reply_rules_item_fkey"
            columns: ["business_id", "catalog_item_id"]
            isOneToOne: false
            referencedRelation: "catalog_items"
            referencedColumns: ["business_id", "id"]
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
          is_reseller: boolean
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
          earlier_visit_on: string | null
          care_notes: string | null
          preferred_member_id: string | null
        }
        Insert: {
          is_reseller?: boolean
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
          earlier_visit_on?: string | null
          care_notes?: string | null
          preferred_member_id?: string | null
        }
        Update: {
          is_reseller?: boolean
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
          earlier_visit_on?: string | null
          care_notes?: string | null
          preferred_member_id?: string | null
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
          assistant_paused_until: string | null
          assistant_handover_at: string | null
          assistant_last_reply_at: string | null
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
          assistant_paused_until?: string | null
          assistant_handover_at?: string | null
          assistant_last_reply_at?: string | null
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
          assistant_paused_until?: string | null
          assistant_handover_at?: string | null
          assistant_last_reply_at?: string | null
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
          assistant_turn_id: string | null
          sent_by: string | null
          billable: boolean | null
          pricing_category: string | null
          pricing_type: string | null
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
          assistant_turn_id?: string | null
          sent_by?: string | null
          billable?: boolean | null
          pricing_category?: string | null
          pricing_type?: string | null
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
          assistant_turn_id?: string | null
          sent_by?: string | null
          billable?: boolean | null
          pricing_category?: string | null
          pricing_type?: string | null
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
          ai_replies: number
          ai_cost_usd: number
          ai_writes: number
        }
        Insert: {
          business_id: string
          month: string
          campaign_messages?: number
          posts_published?: number
          ai_replies?: number
          ai_cost_usd?: number
          ai_writes?: number
        }
        Update: {
          business_id?: string
          month?: string
          campaign_messages?: number
          posts_published?: number
          ai_replies?: number
          ai_cost_usd?: number
          ai_writes?: number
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
          ai_replies: number | null
          ai_writes: number | null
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
          ai_replies?: number | null
          ai_writes?: number | null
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
          ai_replies?: number | null
          ai_writes?: number | null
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
          anthropic_api_key_vault_id: string | null
          ai_model: string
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
          anthropic_api_key_vault_id?: string | null
          ai_model?: string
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
          anthropic_api_key_vault_id?: string | null
          ai_model?: string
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
      reward_grant_sources: {
        Row: {
          id: string
          grant_id: string
          business_id: string
          visit_id: string | null
          signup_id: string | null
        }
        Insert: {
          id?: string
          grant_id: string
          business_id: string
          visit_id?: string | null
          signup_id?: string | null
        }
        Update: {
          id?: string
          grant_id?: string
          business_id?: string
          visit_id?: string | null
          signup_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "reward_grant_sources_grant_id_fkey"
            columns: ["grant_id"]
            isOneToOne: false
            referencedRelation: "reward_grants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reward_grant_sources_visit_fkey"
            columns: ["business_id", "visit_id"]
            isOneToOne: false
            referencedRelation: "visits"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      reward_grants: {
        Row: {
          id: string
          business_id: string
          contact_id: string
          rule_id: string | null
          code: string
          reward_kind: string
          reward_percent: number | null
          reward_amount: number | null
          reward_item_id: string | null
          reward_item_name: string | null
          reward_text: string | null
          earned_at: string
          valid_until: string
          status: string
          used_at: string | null
          used_visit_id: string | null
          withdrawn_at: string | null
          withdrawn_reason: string | null
          taken_back: boolean
          source_count: number
          earned_by_visit: string | null
          imported: boolean
        }
        Insert: {
          id?: string
          business_id?: string
          contact_id: string
          rule_id?: string | null
          code: string
          reward_kind: string
          reward_percent?: number | null
          reward_amount?: number | null
          reward_item_id?: string | null
          reward_item_name?: string | null
          reward_text?: string | null
          earned_at?: string
          valid_until: string
          status?: string
          used_at?: string | null
          used_visit_id?: string | null
          withdrawn_at?: string | null
          withdrawn_reason?: string | null
          taken_back?: boolean
          source_count: number
          earned_by_visit?: string | null
          imported?: boolean
        }
        Update: {
          id?: string
          business_id?: string
          contact_id?: string
          rule_id?: string | null
          code?: string
          reward_kind?: string
          reward_percent?: number | null
          reward_amount?: number | null
          reward_item_id?: string | null
          reward_item_name?: string | null
          reward_text?: string | null
          earned_at?: string
          valid_until?: string
          status?: string
          used_at?: string | null
          used_visit_id?: string | null
          withdrawn_at?: string | null
          withdrawn_reason?: string | null
          taken_back?: boolean
          source_count?: number
          earned_by_visit?: string | null
          imported?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "reward_grants_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reward_grants_contact_fkey"
            columns: ["business_id", "contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "reward_grants_rule_fkey"
            columns: ["business_id", "rule_id"]
            isOneToOne: false
            referencedRelation: "reward_rules"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "reward_grants_used_visit_fkey"
            columns: ["business_id", "used_visit_id"]
            isOneToOne: false
            referencedRelation: "visits"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      reward_rules: {
        Row: {
          id: string
          business_id: string
          audience: string
          kind: string
          target_category_id: string | null
          target_item_id: string | null
          needed: number
          min_spend: number | null
          window_kind: string
          window_months: number | null
          calendar_period: string | null
          reward_kind: string
          reward_percent: number | null
          reward_amount: number | null
          reward_item_id: string | null
          reward_text: string | null
          reward_valid_days: number
          active: boolean
          starts_on: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          business_id?: string
          audience?: string
          kind?: string
          target_category_id?: string | null
          target_item_id?: string | null
          needed: number
          min_spend?: number | null
          window_kind?: string
          window_months?: number | null
          calendar_period?: string | null
          reward_kind: string
          reward_percent?: number | null
          reward_amount?: number | null
          reward_item_id?: string | null
          reward_text?: string | null
          reward_valid_days?: number
          active?: boolean
          starts_on?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          audience?: string
          kind?: string
          target_category_id?: string | null
          target_item_id?: string | null
          needed?: number
          min_spend?: number | null
          window_kind?: string
          window_months?: number | null
          calendar_period?: string | null
          reward_kind?: string
          reward_percent?: number | null
          reward_amount?: number | null
          reward_item_id?: string | null
          reward_text?: string | null
          reward_valid_days?: number
          active?: boolean
          starts_on?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "reward_rules_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reward_rules_category_fkey"
            columns: ["business_id", "target_category_id"]
            isOneToOne: false
            referencedRelation: "catalog_categories"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "reward_rules_item_fkey"
            columns: ["business_id", "target_item_id"]
            isOneToOne: false
            referencedRelation: "catalog_items"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "reward_rules_reward_item_fkey"
            columns: ["business_id", "reward_item_id"]
            isOneToOne: false
            referencedRelation: "catalog_items"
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
          photos_withdrawn_at: string | null
          source_visit_id: string | null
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
          captions: Json
          team_note: string | null
          source_unit_id: string | null
          plan_counted: boolean
          posted_by_hand: boolean
          posted_link: string | null
          approval: string | null
          approval_note: string | null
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
          photos_withdrawn_at?: string | null
          source_visit_id?: string | null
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
          captions?: Json
          team_note?: string | null
          source_unit_id?: string | null
          plan_counted?: boolean
          posted_by_hand?: boolean
          posted_link?: string | null
          approval?: string | null
          approval_note?: string | null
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
          photos_withdrawn_at?: string | null
          source_visit_id?: string | null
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
          captions?: Json
          team_note?: string | null
          source_unit_id?: string | null
          plan_counted?: boolean
          posted_by_hand?: boolean
          posted_link?: string | null
          approval?: string | null
          approval_note?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "social_posts_source_unit_fkey"
            columns: ["business_id", "source_unit_id"]
            isOneToOne: false
            referencedRelation: "product_units"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "social_posts_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      wanted_alerts: {
        Row: {
          id: string
          business_id: string
          wanted_id: string
          contact_id: string
          unit_id: string | null
          status: string
          via: string | null
          error: string | null
          answer: string | null
          missed_at: string | null
          lease_until: string | null
          sent_at: string | null
          answered_at: string | null
          created_at: string
        }
        Insert: {
          id?: string
          business_id: string
          wanted_id: string
          contact_id: string
          unit_id?: string | null
          status?: string
          via?: string | null
          error?: string | null
          answer?: string | null
          missed_at?: string | null
          lease_until?: string | null
          sent_at?: string | null
          answered_at?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          wanted_id?: string
          contact_id?: string
          unit_id?: string | null
          status?: string
          via?: string | null
          error?: string | null
          answer?: string | null
          missed_at?: string | null
          lease_until?: string | null
          sent_at?: string | null
          answered_at?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "wanted_alerts_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "wanted_alerts_contact_fkey"
            columns: ["business_id", "contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "wanted_alerts_unit_fkey"
            columns: ["business_id", "unit_id"]
            isOneToOne: false
            referencedRelation: "product_units"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "wanted_alerts_wanted_fkey"
            columns: ["business_id", "wanted_id"]
            isOneToOne: false
            referencedRelation: "wanted_requests"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      wanted_requests: {
        Row: {
          id: string
          business_id: string
          contact_id: string
          catalog_item_id: string | null
          terms: string[]
          max_price: number | null
          min_grade: string | null
          status: string
          source: string
          note: string | null
          expires_on: string
          asked_at: string
          alerts: number
          last_alert_at: string | null
          tried_at: string | null
          next_try_at: string | null
          waiting: string | null
          ended_at: string | null
          created_by: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          business_id?: string
          contact_id: string
          catalog_item_id?: string | null
          terms?: string[]
          max_price?: number | null
          min_grade?: string | null
          status?: string
          source: string
          note?: string | null
          expires_on: string
          asked_at?: string
          alerts?: number
          last_alert_at?: string | null
          tried_at?: string | null
          next_try_at?: string | null
          waiting?: string | null
          ended_at?: string | null
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          contact_id?: string
          catalog_item_id?: string | null
          terms?: string[]
          max_price?: number | null
          min_grade?: string | null
          status?: string
          source?: string
          note?: string | null
          expires_on?: string
          asked_at?: string
          alerts?: number
          last_alert_at?: string | null
          tried_at?: string | null
          next_try_at?: string | null
          waiting?: string | null
          ended_at?: string | null
          created_by?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "wanted_requests_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "wanted_requests_contact_fkey"
            columns: ["business_id", "contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "wanted_requests_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "wanted_requests_item_fkey"
            columns: ["business_id", "catalog_item_id"]
            isOneToOne: false
            referencedRelation: "catalog_items"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      community_members: {
        Row: {
          business_id: string
          contact_id: string
          status: string
          joined_at: string
          joined_via: string
          joined_by: string | null
          join_message_id: string | null
          join_wamid: string | null
          join_text: string | null
          join_confirmed_at: string | null
          left_at: string | null
          left_via: string | null
          updated_at: string
        }
        Insert: {
          business_id?: string
          contact_id: string
          status?: string
          joined_at?: string
          joined_via: string
          joined_by?: string | null
          join_message_id?: string | null
          join_wamid?: string | null
          join_text?: string | null
          join_confirmed_at?: string | null
          left_at?: string | null
          left_via?: string | null
          updated_at?: string
        }
        Update: {
          business_id?: string
          contact_id?: string
          status?: string
          joined_at?: string
          joined_via?: string
          joined_by?: string | null
          join_message_id?: string | null
          join_wamid?: string | null
          join_text?: string | null
          join_confirmed_at?: string | null
          left_at?: string | null
          left_via?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "community_members_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "community_members_contact_fkey"
            columns: ["business_id", "contact_id"]
            isOneToOne: true
            referencedRelation: "contacts"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "community_members_joined_by_fkey"
            columns: ["joined_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "community_members_message_fkey"
            columns: ["business_id", "join_message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      community_updates: {
        Row: {
          id: string
          business_id: string
          body: string
          photo_url: string | null
          campaign_id: string | null
          social_post_id: string | null
          created_by: string | null
          created_at: string
          to_app: boolean
          app_send_at: string | null
          app_recipients: number | null
        }
        Insert: {
          id?: string
          business_id?: string
          body: string
          photo_url?: string | null
          campaign_id?: string | null
          social_post_id?: string | null
          created_by?: string | null
          created_at?: string
          to_app?: boolean
          app_send_at?: string | null
          app_recipients?: number | null
        }
        Update: {
          id?: string
          business_id?: string
          body?: string
          photo_url?: string | null
          campaign_id?: string | null
          social_post_id?: string | null
          created_by?: string | null
          created_at?: string
          to_app?: boolean
          app_send_at?: string | null
          app_recipients?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "community_updates_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "community_updates_campaign_fkey"
            columns: ["business_id", "campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "community_updates_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "community_updates_post_fkey"
            columns: ["business_id", "social_post_id"]
            isOneToOne: false
            referencedRelation: "social_posts"
            referencedColumns: ["business_id", "id"]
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
          tracked_by_unit: boolean
          warranty_days: number | null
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
          tracked_by_unit?: boolean
          warranty_days?: number | null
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
          tracked_by_unit?: boolean
          warranty_days?: number | null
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
          stylist_id: string | null
          checked_in_at: string
          started_at: string | null
          completed_at: string | null
          first_completed_at: string | null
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
          photos_shareable: boolean
          photos_shareable_at: string | null
          photos_shareable_by: string | null
          package_amount: number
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
          stylist_id?: string | null
          checked_in_at?: string
          started_at?: string | null
          completed_at?: string | null
          first_completed_at?: string | null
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
          photos_shareable?: boolean
          photos_shareable_at?: string | null
          photos_shareable_by?: string | null
          package_amount?: number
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
          stylist_id?: string | null
          checked_in_at?: string
          started_at?: string | null
          completed_at?: string | null
          first_completed_at?: string | null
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
          photos_shareable?: boolean
          photos_shareable_at?: string | null
          photos_shareable_by?: string | null
          package_amount?: number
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
          customer_package_id: string | null
          product_unit_id: string | null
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
          customer_package_id?: string | null
          product_unit_id?: string | null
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
          customer_package_id?: string | null
          product_unit_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "visit_items_unit_fkey"
            columns: ["business_id", "product_unit_id"]
            isOneToOne: false
            referencedRelation: "product_units"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "visit_items_customer_package_fkey"
            columns: ["business_id", "customer_package_id"]
            isOneToOne: false
            referencedRelation: "customer_packages"
            referencedColumns: ["business_id", "id"]
          },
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
          kind: "winback" | "loyalty"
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
          kind?: "winback" | "loyalty"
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
          kind?: "winback" | "loyalty"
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
      customer_links: {
        Row: {
          id: string
          business_id: string
          contact_id: string
          token_hash: string | null
          code_hash: string | null
          created_at: string
          expires_at: string
          code_expires_at: string | null
          consumed_at: string | null
          revoked_at: string | null
          created_via: string
          created_by: string | null
        }
        Insert: {
          id?: string
          business_id: string
          contact_id: string
          token_hash?: string | null
          code_hash?: string | null
          created_at?: string
          expires_at: string
          code_expires_at?: string | null
          consumed_at?: string | null
          revoked_at?: string | null
          created_via: string
          created_by?: string | null
        }
        Update: {
          id?: string
          business_id?: string
          contact_id?: string
          token_hash?: string | null
          code_hash?: string | null
          created_at?: string
          expires_at?: string
          code_expires_at?: string | null
          consumed_at?: string | null
          revoked_at?: string | null
          created_via?: string
          created_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "customer_links_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_sessions: {
        Row: {
          id: string
          business_id: string
          contact_id: string
          token_hash: string
          created_at: string
          last_seen_at: string
          expires_at: string
          revoked_at: string | null
          link_id: string | null
        }
        Insert: {
          id?: string
          business_id: string
          contact_id: string
          token_hash: string
          created_at?: string
          last_seen_at?: string
          expires_at: string
          revoked_at?: string | null
          link_id?: string | null
        }
        Update: {
          id?: string
          business_id?: string
          contact_id?: string
          token_hash?: string
          created_at?: string
          last_seen_at?: string
          expires_at?: string
          revoked_at?: string | null
          link_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "customer_sessions_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_sessions_link_id_fkey"
            columns: ["link_id"]
            isOneToOne: false
            referencedRelation: "customer_links"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_insights: {
        Row: {
          contact_id: string
          business_id: string
          visits_12m: number
          spend_12m: number
          first_visit_at: string
          anchor_at: string
          usual_gap_days: number
          gap_basis: "personal" | "catalog" | "category" | "business" | "default"
          gaps_seen: number
          next_booking_at: string | null
          expected_back_at: string
          risk_level: "booked" | "on_track" | "due" | "at_risk" | "lost"
          risk_score: number
          value_score: number | null
          value_tier: "vip" | "high" | "medium" | "low" | null
          refreshed_at: string
        }
        Insert: {
          contact_id: string
          business_id: string
          visits_12m: number
          spend_12m: number
          first_visit_at: string
          anchor_at: string
          usual_gap_days: number
          gap_basis: "personal" | "catalog" | "category" | "business" | "default"
          gaps_seen: number
          next_booking_at?: string | null
          expected_back_at: string
          risk_level: "booked" | "on_track" | "due" | "at_risk" | "lost"
          risk_score: number
          value_score?: number | null
          value_tier?: "vip" | "high" | "medium" | "low" | null
          refreshed_at?: string
        }
        Update: {
          contact_id?: string
          business_id?: string
          visits_12m?: number
          spend_12m?: number
          first_visit_at?: string
          anchor_at?: string
          usual_gap_days?: number
          gap_basis?: "personal" | "catalog" | "category" | "business" | "default"
          gaps_seen?: number
          next_booking_at?: string | null
          expected_back_at?: string
          risk_level?: "booked" | "on_track" | "due" | "at_risk" | "lost"
          risk_score?: number
          value_score?: number | null
          value_tier?: "vip" | "high" | "medium" | "low" | null
          refreshed_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_insights_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_insights_contact_fkey"
            columns: ["business_id", "contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      smart_groups: {
        Row: {
          id: string
          business_id: string
          name: string
          rules: Json
          archived_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          business_id?: string
          name: string
          rules: Json
          archived_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          name?: string
          rules?: Json
          archived_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "smart_groups_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      appointment_deposits: {
        Row: {
          account_ref: string
          amount: number
          appointment_id: string | null
          asked_at: string | null
          business_id: string
          check_after: string
          checked_at: string | null
          checks: number
          created_at: string
          created_by: string | null
          done_at: string | null
          due_at: string
          ended_at: string | null
          fapshi_status: string | null
          fapshi_trans_id: string | null
          handled_at: string | null
          handled_by: string | null
          id: string
          last_error: string | null
          link: string | null
          link_closed_at: string | null
          medium: string | null
          mode: string
          paid_at: string | null
          retries: number
          status: string
          updated_at: string
        }
        Insert: {
          account_ref: string
          amount: number
          appointment_id?: string | null
          asked_at?: string | null
          business_id: string
          check_after?: string
          checked_at?: string | null
          checks?: number
          created_at?: string
          created_by?: string | null
          done_at?: string | null
          due_at: string
          ended_at?: string | null
          fapshi_status?: string | null
          fapshi_trans_id?: string | null
          handled_at?: string | null
          handled_by?: string | null
          id?: string
          last_error?: string | null
          link?: string | null
          link_closed_at?: string | null
          medium?: string | null
          mode: string
          paid_at?: string | null
          retries?: number
          status?: string
          updated_at?: string
        }
        Update: {
          account_ref?: string
          amount?: number
          appointment_id?: string | null
          asked_at?: string | null
          business_id?: string
          check_after?: string
          checked_at?: string | null
          checks?: number
          created_at?: string
          created_by?: string | null
          done_at?: string | null
          due_at?: string
          ended_at?: string | null
          fapshi_status?: string | null
          fapshi_trans_id?: string | null
          handled_at?: string | null
          handled_by?: string | null
          id?: string
          last_error?: string | null
          link?: string | null
          link_closed_at?: string | null
          medium?: string | null
          mode?: string
          paid_at?: string | null
          retries?: number
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "appointment_deposits_appointment_fkey"
            columns: ["business_id", "appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      deposit_accounts: {
        Row: {
          account_ref: string
          api_key_vault_id: string
          api_user_vault_id: string
          business_id: string
          connected_at: string
          connected_by: string | null
          disconnected_at: string | null
          keys_problem: string | null
          mode: string
          service_name: string | null
          updated_at: string
          webhook_token: string
        }
        Insert: {
          account_ref: string
          api_key_vault_id: string
          api_user_vault_id: string
          business_id: string
          connected_at?: string
          connected_by?: string | null
          disconnected_at?: string | null
          keys_problem?: string | null
          mode: string
          service_name?: string | null
          updated_at?: string
          webhook_token?: string
        }
        Update: {
          account_ref?: string
          api_key_vault_id?: string
          api_user_vault_id?: string
          business_id?: string
          connected_at?: string
          connected_by?: string | null
          disconnected_at?: string | null
          keys_problem?: string | null
          mode?: string
          service_name?: string | null
          updated_at?: string
          webhook_token?: string
        }
        Relationships: []
      }
      visit_photos: {
        Row: {
          id: string
          business_id: string
          visit_id: string
          contact_id: string
          kind: "before" | "after"
          path: string
          created_by: string | null
          created_at: string
        }
        Insert: {
          id?: string
          business_id?: string
          visit_id: string
          contact_id?: string
          kind: "before" | "after"
          path: string
          created_by?: string | null
          created_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          visit_id?: string
          contact_id?: string
          kind?: "before" | "after"
          path?: string
          created_by?: string | null
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "visit_photos_visit_fkey"
            columns: ["business_id", "visit_id"]
            isOneToOne: false
            referencedRelation: "visits"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "visit_photos_contact_fkey"
            columns: ["business_id", "contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      waitlist_entries: {
        Row: {
          appointment_id: string | null
          business_id: string
          catalog_item_id: string | null
          contact_id: string
          created_at: string
          created_by: string | null
          day: string
          declined_starts: string[]
          duration_mins: number | null
          id: string
          last_error: string | null
          offer_end: string | null
          offer_expires_at: string | null
          offer_start: string | null
          offers: number
          part_of_day: string
          service_name: string | null
          source: string
          status: string
          turn_at: string
          updated_at: string
        }
        Insert: {
          appointment_id?: string | null
          business_id?: string
          catalog_item_id?: string | null
          contact_id: string
          created_at?: string
          created_by?: string | null
          day: string
          declined_starts?: string[]
          duration_mins?: number | null
          id?: string
          last_error?: string | null
          offer_end?: string | null
          offer_expires_at?: string | null
          offer_start?: string | null
          offers?: number
          part_of_day?: string
          service_name?: string | null
          source: string
          status?: string
          turn_at?: string
          updated_at?: string
        }
        Update: {
          appointment_id?: string | null
          business_id?: string
          catalog_item_id?: string | null
          contact_id?: string
          created_at?: string
          created_by?: string | null
          day?: string
          declined_starts?: string[]
          duration_mins?: number | null
          id?: string
          last_error?: string | null
          offer_end?: string | null
          offer_expires_at?: string | null
          offer_start?: string | null
          offers?: number
          part_of_day?: string
          service_name?: string | null
          source?: string
          status?: string
          turn_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "waitlist_entries_appointment_fkey"
            columns: ["business_id", "appointment_id"]
            isOneToOne: false
            referencedRelation: "appointments"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "waitlist_entries_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "waitlist_entries_contact_fkey"
            columns: ["business_id", "contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "waitlist_entries_item_fkey"
            columns: ["business_id", "catalog_item_id"]
            isOneToOne: false
            referencedRelation: "catalog_items"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      waitlist_checks: {
        Row: {
          business_id: string
          day: string
          due_at: string
        }
        Insert: {
          business_id: string
          day: string
          due_at?: string
        }
        Update: {
          business_id?: string
          day?: string
          due_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "waitlist_checks_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      packages: {
        Row: {
          business_id: string
          catalog_item_id: string | null
          category_id: string | null
          created_at: string
          id: string
          is_active: boolean
          name: string
          price_amount: number
          sort_order: number
          updated_at: string
          uses: number
          valid_days: number
        }
        Insert: {
          business_id?: string
          catalog_item_id?: string | null
          category_id?: string | null
          created_at?: string
          id?: string
          is_active?: boolean
          name: string
          price_amount: number
          sort_order?: number
          updated_at?: string
          uses: number
          valid_days?: number
        }
        Update: {
          business_id?: string
          catalog_item_id?: string | null
          category_id?: string | null
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
          price_amount?: number
          sort_order?: number
          updated_at?: string
          uses?: number
          valid_days?: number
        }
        Relationships: [
          {
            foreignKeyName: "packages_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "packages_category_fkey"
            columns: ["business_id", "category_id"]
            isOneToOne: false
            referencedRelation: "catalog_categories"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "packages_item_fkey"
            columns: ["business_id", "catalog_item_id"]
            isOneToOne: false
            referencedRelation: "catalog_items"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      customer_packages: {
        Row: {
          business_id: string
          cancel_note: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          catalog_item_id: string | null
          category_id: string | null
          contact_id: string
          created_at: string
          expires_on: string
          id: string
          name: string
          package_id: string | null
          payment_method: Database["public"]["Enums"]["visit_payment_method"]
          payment_reference: string | null
          price_paid: number
          refunded_amount: number | null
          refund_method: Database["public"]["Enums"]["visit_payment_method"] | null
          sold_at: string
          sold_by: string | null
          updated_at: string
          uses_total: number
        }
        Insert: {
          business_id?: string
          cancel_note?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          catalog_item_id?: string | null
          category_id?: string | null
          contact_id: string
          created_at?: string
          expires_on: string
          id?: string
          name: string
          package_id?: string | null
          payment_method: Database["public"]["Enums"]["visit_payment_method"]
          payment_reference?: string | null
          price_paid: number
          refunded_amount?: number | null
          refund_method?: Database["public"]["Enums"]["visit_payment_method"] | null
          sold_at?: string
          sold_by?: string | null
          updated_at?: string
          uses_total: number
        }
        Update: {
          business_id?: string
          cancel_note?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          catalog_item_id?: string | null
          category_id?: string | null
          contact_id?: string
          created_at?: string
          expires_on?: string
          id?: string
          name?: string
          package_id?: string | null
          payment_method?: Database["public"]["Enums"]["visit_payment_method"]
          payment_reference?: string | null
          price_paid?: number
          refunded_amount?: number | null
          refund_method?: Database["public"]["Enums"]["visit_payment_method"] | null
          sold_at?: string
          sold_by?: string | null
          updated_at?: string
          uses_total?: number
        }
        Relationships: [
          {
            foreignKeyName: "customer_packages_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_packages_category_fkey"
            columns: ["business_id", "category_id"]
            isOneToOne: false
            referencedRelation: "catalog_categories"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "customer_packages_contact_fkey"
            columns: ["business_id", "contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "customer_packages_item_fkey"
            columns: ["business_id", "catalog_item_id"]
            isOneToOne: false
            referencedRelation: "catalog_items"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "customer_packages_package_fkey"
            columns: ["business_id", "package_id"]
            isOneToOne: false
            referencedRelation: "packages"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      catalog_suggestions: {
        Row: {
          business_id: string
          created_at: string
          product_id: string
          service_id: string
          sort_order: number
        }
        Insert: {
          business_id?: string
          created_at?: string
          product_id: string
          service_id: string
          sort_order?: number
        }
        Update: {
          business_id?: string
          created_at?: string
          product_id?: string
          service_id?: string
          sort_order?: number
        }
        Relationships: [
          {
            foreignKeyName: "catalog_suggestions_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "catalog_suggestions_product_fkey"
            columns: ["business_id", "product_id"]
            isOneToOne: false
            referencedRelation: "catalog_items"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "catalog_suggestions_service_fkey"
            columns: ["business_id", "service_id"]
            isOneToOne: false
            referencedRelation: "catalog_items"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      product_reservations: {
        Row: {
          business_id: string
          cancelled_at: string | null
          catalog_item_id: string
          collected_at: string | null
          collected_visit_id: string | null
          contact_id: string
          created_at: string
          created_by: string | null
          id: string
          product_name: string
          quantity: number
          reserved_until: string
          source: string
          status: string
          updated_at: string
          visit_id: string | null
          product_unit_id: string | null
        }
        Insert: {
          business_id?: string
          cancelled_at?: string | null
          catalog_item_id: string
          collected_at?: string | null
          collected_visit_id?: string | null
          contact_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          product_name: string
          quantity?: number
          reserved_until: string
          source: string
          status?: string
          updated_at?: string
          visit_id?: string | null
          product_unit_id?: string | null
        }
        Update: {
          business_id?: string
          cancelled_at?: string | null
          catalog_item_id?: string
          collected_at?: string | null
          collected_visit_id?: string | null
          contact_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          product_name?: string
          quantity?: number
          reserved_until?: string
          source?: string
          status?: string
          updated_at?: string
          visit_id?: string | null
          product_unit_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "product_reservations_unit_fkey"
            columns: ["business_id", "product_unit_id"]
            isOneToOne: false
            referencedRelation: "product_units"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "product_reservations_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_reservations_collected_visit_fkey"
            columns: ["business_id", "collected_visit_id"]
            isOneToOne: false
            referencedRelation: "visits"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "product_reservations_contact_fkey"
            columns: ["business_id", "contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "product_reservations_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_reservations_item_fkey"
            columns: ["business_id", "catalog_item_id"]
            isOneToOne: false
            referencedRelation: "catalog_items"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "product_reservations_visit_fkey"
            columns: ["business_id", "visit_id"]
            isOneToOne: false
            referencedRelation: "visits"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      product_units: {
        Row: {
          battery_health: number | null
          business_id: string
          catalog_item_id: string
          created_at: string
          created_by: string | null
          grade: string
          id: string
          image_urls: string[]
          notes: string | null
          price_amount: number | null
          received_on: string
          serial: string | null
          sold_at: string | null
          sold_contact_id: string | null
          sold_price: number | null
          sold_visit_id: string | null
          specs: string | null
          status: string | null
          updated_at: string
          warranty_until: string | null
          withdrawn: boolean
        }
        Insert: {
          battery_health?: number | null
          business_id?: string
          catalog_item_id: string
          created_at?: string
          created_by?: string | null
          grade?: string
          id?: string
          image_urls?: string[]
          notes?: string | null
          price_amount?: number | null
          received_on?: string
          serial?: string | null
          sold_at?: string | null
          sold_contact_id?: string | null
          sold_price?: number | null
          sold_visit_id?: string | null
          specs?: string | null
          status?: never
          updated_at?: string
          warranty_until?: string | null
          withdrawn?: boolean
        }
        Update: {
          battery_health?: number | null
          business_id?: string
          catalog_item_id?: string
          created_at?: string
          created_by?: string | null
          grade?: string
          id?: string
          image_urls?: string[]
          notes?: string | null
          price_amount?: number | null
          received_on?: string
          serial?: string | null
          sold_at?: string | null
          sold_contact_id?: string | null
          sold_price?: number | null
          sold_visit_id?: string | null
          specs?: string | null
          status?: never
          updated_at?: string
          warranty_until?: string | null
          withdrawn?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "product_units_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_units_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_units_item_fkey"
            columns: ["business_id", "catalog_item_id"]
            isOneToOne: false
            referencedRelation: "catalog_items"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "product_units_sold_contact_fkey"
            columns: ["business_id", "sold_contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["business_id", "id"]
          },
          {
            foreignKeyName: "product_units_sold_visit_fkey"
            columns: ["business_id", "sold_visit_id"]
            isOneToOne: false
            referencedRelation: "visits"
            referencedColumns: ["business_id", "id"]
          },
        ]
      }
      contact_origins: {
        Row: {
          contact_id: string
          business_id: string
          channel: string
          social_post_id: string | null
          ad_id: string | null
          ad_headline: string | null
          source_url: string | null
          recorded_at: string
        }
        Insert: {
          contact_id: string
          business_id: string
          channel: string
          social_post_id?: string | null
          ad_id?: string | null
          ad_headline?: string | null
          source_url?: string | null
          recorded_at?: string
        }
        Update: {
          contact_id?: string
          business_id?: string
          channel?: string
          social_post_id?: string | null
          ad_id?: string | null
          ad_headline?: string | null
          source_url?: string | null
          recorded_at?: string
        }
        Relationships: []
      }
      offer_holds: {
        Row: {
          id: string
          business_id: string
          contact_id: string
          dedupe_key: string
          routine_id: string | null
          held_at: string
        }
        Insert: {
          id?: string
          business_id: string
          contact_id: string
          dedupe_key: string
          routine_id?: string | null
          held_at?: string
        }
        Update: {
          id?: string
          business_id?: string
          contact_id?: string
          dedupe_key?: string
          routine_id?: string | null
          held_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      add_wanted: {
        Args: {
          p_contact_id: string
          p_catalog_item_id?: string
          p_terms?: string[]
          p_max_price?: number
          p_min_grade?: string
          p_source?: string
          p_note?: string
        }
        Returns: {
          alerts: number
          asked_at: string
          business_id: string
          catalog_item_id: string | null
          contact_id: string
          created_at: string
          created_by: string | null
          ended_at: string | null
          expires_on: string
          id: string
          last_alert_at: string | null
          max_price: number | null
          min_grade: string | null
          next_try_at: string | null
          note: string | null
          source: string
          status: string
          terms: string[]
          tried_at: string | null
          updated_at: string
          waiting: string | null
        }
      }
      answer_wanted_alert: {
        Args: {
          p_alert_id: string
          p_contact_id: string
          p_answer: string
        }
        Returns: {
          answer: string | null
          answered_at: string | null
          business_id: string
          contact_id: string
          created_at: string
          error: string | null
          id: string
          lease_until: string | null
          missed_at: string | null
          sent_at: string | null
          status: string
          unit_id: string | null
          via: string | null
          wanted_id: string
        }
      }
      claim_wanted_alerts: {
        Args: {
          p_limit?: number
        }
        Returns: {
          alert_id: string
          business_id: string
          wanted_id: string
          contact_id: string
          unit_id: string
        }[]
      }
      end_wanted: {
        Args: {
          p_wanted_id: string
          p_status?: string
        }
        Returns: {
          alerts: number
          asked_at: string
          business_id: string
          catalog_item_id: string | null
          contact_id: string
          created_at: string
          created_by: string | null
          ended_at: string | null
          expires_on: string
          id: string
          last_alert_at: string | null
          max_price: number | null
          min_grade: string | null
          next_try_at: string | null
          note: string | null
          source: string
          status: string
          terms: string[]
          tried_at: string | null
          updated_at: string
          waiting: string | null
        }
      }
      smart_group_contacts: {
        Args: {
          p_group?: string | null
          p_group_id?: string | null
        }
        Returns: Database["public"]["Tables"]["contacts"]["Row"][]
        SetofOptions: {
          from: "*"
          to: "contacts"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      attach_deposit_page: {
        Args: { p_deposit_id: string; p_link: string; p_trans_id: string }
        Returns: {
          account_ref: string
          amount: number
          appointment_id: string | null
          asked_at: string | null
          business_id: string
          check_after: string
          checked_at: string | null
          checks: number
          created_at: string
          created_by: string | null
          done_at: string | null
          due_at: string
          ended_at: string | null
          fapshi_status: string | null
          fapshi_trans_id: string | null
          handled_at: string | null
          handled_by: string | null
          id: string
          last_error: string | null
          link: string | null
          link_closed_at: string | null
          medium: string | null
          mode: string
          paid_at: string | null
          retries: number
          status: string
          updated_at: string
        }
      }
      begin_deposit: {
        Args: { p_appointment_id: string; p_business_id: string; p_created_by?: string }
        Returns: {
          account_ref: string
          amount: number
          appointment_id: string | null
          asked_at: string | null
          business_id: string
          check_after: string
          checked_at: string | null
          checks: number
          created_at: string
          created_by: string | null
          done_at: string | null
          due_at: string
          ended_at: string | null
          fapshi_status: string | null
          fapshi_trans_id: string | null
          handled_at: string | null
          handled_by: string | null
          id: string
          last_error: string | null
          link: string | null
          link_closed_at: string | null
          medium: string | null
          mode: string
          paid_at: string | null
          retries: number
          status: string
          updated_at: string
        }
      }
      claim_deposit_check: {
        Args: { p_deposit_id: string; p_min_seconds: number }
        Returns: boolean
      }
      claim_deposits_due: {
        Args: { p_limit?: number }
        Returns: {
          account_ref: string
          amount: number
          appointment_id: string | null
          asked_at: string | null
          business_id: string
          check_after: string
          checked_at: string | null
          checks: number
          created_at: string
          created_by: string | null
          done_at: string | null
          due_at: string
          ended_at: string | null
          fapshi_status: string | null
          fapshi_trans_id: string | null
          handled_at: string | null
          handled_by: string | null
          id: string
          last_error: string | null
          link: string | null
          link_closed_at: string | null
          medium: string | null
          mode: string
          paid_at: string | null
          retries: number
          status: string
          updated_at: string
        }[]
      }
      deposit_done: {
        Args: { p_deposit_id: string; p_note?: string }
        Returns: undefined
      }
      deposit_page_closed: {
        Args: { p_deposit_id: string }
        Returns: undefined
      }
      deposit_page_failed: {
        Args: { p_deposit_id: string; p_error: string }
        Returns: undefined
      }
      deposit_retry_later: {
        Args: { p_deposit_id: string; p_error: string }
        Returns: undefined
      }
      disconnect_deposit_account: {
        Args: { p_business_id: string }
        Returns: undefined
      }
      end_deposit_request: {
        Args: { p_deposit_id: string; p_reason: string }
        Returns: undefined
      }
      end_unpaid_deposit: {
        Args: { p_deposit_id: string; p_release?: boolean }
        Returns: boolean
      }
      finish_deposit_disconnects: {
        Args: never
        Returns: number
      }
      get_deposit_account: {
        Args: { p_business_id: string }
        Returns: {
          account_ref: string
          api_key: string
          api_user: string
          can_ask: boolean
          mode: string
          webhook_token: string
        }[]
      }
      note_deposit_keys_problem: {
        Args: { p_business_id: string; p_problem: string }
        Returns: undefined
      }
      resolve_deposit: {
        Args: { p_deposit_id: string; p_refunded: boolean }
        Returns: boolean
      }
      save_deposit_account: {
        Args: {
          p_api_key: string
          p_api_user: string
          p_business_id: string
          p_mode: string
          p_service_name: string
          p_user_id: string
        }
        Returns: undefined
      }
      settle_deposit: {
        Args: { p_amount?: number; p_deposit_id: string; p_error?: string; p_medium?: string; p_status: string }
        Returns: {
          account_ref: string
          amount: number
          appointment_id: string | null
          asked_at: string | null
          business_id: string
          check_after: string
          checked_at: string | null
          checks: number
          created_at: string
          created_by: string | null
          done_at: string | null
          due_at: string
          ended_at: string | null
          fapshi_status: string | null
          fapshi_trans_id: string | null
          handled_at: string | null
          handled_by: string | null
          id: string
          last_error: string | null
          link: string | null
          link_closed_at: string | null
          medium: string | null
          mode: string
          paid_at: string | null
          retries: number
          status: string
          updated_at: string
        }
      }
      deposit_page_not_closed: {
        Args: { p_deposit_id: string }
        Returns: undefined
      }
      deposits_to_sort_out: {
        Args: { p_limit?: number }
        Returns: {
          amount: number
          contact_id: string | null
          full_name: string | null
          id: string
          mode: string
          paid_at: string | null
          phone_e164: string | null
          start_time: string | null
          status: string
          whatsapp_profile_name: string | null
          whatsapp_username: string | null
        }[]
      }
      book_waitlist_offer: {
        Args: { p_contact_id: string; p_entry_id: string; p_offer_start: string }
        Returns: {
          appointment_id: string | null
          end_time: string | null
          outcome: string
          start_time: string | null
          status: Database["public"]["Enums"]["appointment_status"] | null
        }[]
      }
      claim_waitlist_days: {
        Args: { p_limit?: number }
        Returns: {
          business_id: string
          day: string
          lease: string
        }[]
      }
      decline_waitlist_offer: {
        Args: { p_contact_id: string; p_entry_id: string; p_leave?: boolean; p_offer_start?: string }
        Returns: string
      }
      join_waitlist: {
        Args: {
          p_catalog_item_id?: string
          p_contact_id: string
          p_day: string
          p_part_of_day?: string
          p_service_name?: string
          p_source?: string
        }
        Returns: {
          appointment_id: string | null
          business_id: string
          catalog_item_id: string | null
          contact_id: string
          created_at: string
          created_by: string | null
          day: string
          declined_starts: string[]
          duration_mins: number | null
          id: string
          last_error: string | null
          offer_end: string | null
          offer_expires_at: string | null
          offer_start: string | null
          offers: number
          part_of_day: string
          service_name: string | null
          source: string
          status: string
          turn_at: string
          updated_at: string
        }
      }
      leave_waitlist: {
        Args: { p_entry_id: string }
        Returns: boolean
      }
      offer_waitlist_slot: {
        Args: { p_end: string; p_entry_id: string; p_start: string }
        Returns: {
          appointment_id: string | null
          business_id: string
          catalog_item_id: string | null
          contact_id: string
          created_at: string
          created_by: string | null
          day: string
          declined_starts: string[]
          duration_mins: number | null
          id: string
          last_error: string | null
          offer_end: string | null
          offer_expires_at: string | null
          offer_start: string | null
          offers: number
          part_of_day: string
          service_name: string | null
          source: string
          status: string
          turn_at: string
          updated_at: string
        }
      }
      open_days: {
        Args: { p_business_id: string; p_days: number; p_duration_mins?: number; p_from: string }
        Returns: {
          day: string
        }[]
      }
      waitlist_day_checked: {
        Args: { p_business_id: string; p_day: string; p_lease: string }
        Returns: undefined
      }
      waitlist_offer_not_sent: {
        Args: { p_entry_id: string; p_error: string }
        Returns: undefined
      }
      cancel_customer_package: {
        Args: { p_customer_package_id: string; p_note?: string; p_refunded_amount?: number }
        Returns: boolean
      }
      contact_packages: {
        Args: { p_contact_id: string }
        Returns: {
          cancel_note: string | null
          cancelled_at: string | null
          catalog_item_id: string | null
          category_id: string | null
          covers: string | null
          expires_on: string
          id: string
          name: string
          payment_method: Database["public"]["Enums"]["visit_payment_method"]
          price_paid: number
          refunded_amount: number | null
          sold_at: string
          state: string
          uses_left: number
          uses_total: number
          uses_used: number
        }[]
      }
      contacts_packages: {
        Args: { p_contact_ids: string[] }
        Returns: {
          cancelled_at: string | null
          catalog_item_id: string | null
          category_id: string | null
          contact_id: string
          covers: string | null
          expires_on: string
          id: string
          name: string
          price_paid: number
          sold_at: string
          state: string
          uses_left: number
          uses_total: number
          uses_used: number
        }[]
      }
      sell_package: {
        Args: {
          p_contact_id: string
          p_package_id: string
          p_payment_method: Database["public"]["Enums"]["visit_payment_method"]
          p_payment_reference?: string
          p_price_paid: number
        }
        Returns: {
          business_id: string
          cancel_note: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          catalog_item_id: string | null
          category_id: string | null
          contact_id: string
          created_at: string
          expires_on: string
          id: string
          name: string
          package_id: string | null
          payment_method: Database["public"]["Enums"]["visit_payment_method"]
          payment_reference: string | null
          price_paid: number
          refunded_amount: number | null
          sold_at: string
          sold_by: string | null
          updated_at: string
          uses_total: number
        }
      }
      set_customer_package_expiry: {
        Args: { p_customer_package_id: string; p_expires_on: string }
        Returns: undefined
      }
      set_service_suggestions: {
        Args: { p_product_ids: string[]; p_service_id: string }
        Returns: undefined
      }
      visit_product_suggestions: {
        Args: { p_visit_id: string }
        Returns: {
          name: string
          price_amount: number | null
          price_display: Database["public"]["Enums"]["price_display"]
          product_id: string
        }[]
      }
      reserve_product: {
        Args: { p_catalog_item_id: string; p_contact_id: string; p_quantity?: number; p_source?: string; p_visit_id?: string }
        Returns: {
          business_id: string
          cancelled_at: string | null
          catalog_item_id: string
          collected_at: string | null
          collected_visit_id: string | null
          contact_id: string
          created_at: string
          created_by: string | null
          id: string
          product_name: string
          product_unit_id: string | null
          quantity: number
          reserved_until: string
          source: string
          status: string
          updated_at: string
          visit_id: string | null
        }
      }
      reserve_unit: {
        Args: { p_contact_id: string; p_source?: string; p_unit_id: string }
        Returns: {
          business_id: string
          cancelled_at: string | null
          catalog_item_id: string
          collected_at: string | null
          collected_visit_id: string | null
          contact_id: string
          created_at: string
          created_by: string | null
          id: string
          product_name: string
          product_unit_id: string | null
          quantity: number
          reserved_until: string
          source: string
          status: string
          updated_at: string
          visit_id: string | null
        }
      }
      close_product_reservation: {
        Args: { p_collected: boolean; p_reservation_id: string }
        Returns: boolean
      }
      client_last_visits: {
        Args: {
          p_contact_ids: string[]
        }
        Returns: {
          contact_id: string
          completed_at: string | null
          services: string | null
          photo_path: string | null
        }[]
      }
      contact_loyalty: {
        Args: {
          p_contact_id: string
        }
        Returns: {
          enabled: boolean
          every: number
          discount_percent: number
          visits: number | null
          reward_id: string | null
          reward_code: string | null
          reward_valid_until: string | null
        }[]
      }
      contact_acquisition_sources: {
        Args: never
        Returns: {
          source: string
        }[]
      }
      contact_smart_groups: {
        Args: {
          p_contact_id: string
        }
        Returns: {
          group_key: string
          group_id: string | null
        }[]
      }
      smart_group_counts: {
        Args: never
        Returns: {
          group_key: string
          group_id: string | null
          contacts: number
          reachable: number
        }[]
      }
      ai_usage_by_client: {
        Args: {
          p_month: string
        }
        Returns: {
          business_id: string
          business_name: string
          plan_name: string
          ai_replies: number
          ai_replies_limit: number | null
          ai_writes: number
          ai_writes_limit: number | null
          ai_cost_usd: number
        }[]
      }
      assistant_book_slot: {
        Args: {
          p_contact_id: string
          p_slot_start: string
          p_catalog_item_id?: string
          p_service_name?: string
        }
        Returns: {
          appointment_id: string
          status: Database["public"]["Enums"]["appointment_status"]
          start_time: string
          end_time: string
        }[]
      }
      assistant_cancel_appointment: {
        Args: {
          p_contact_id: string
          p_appointment_id: string
        }
        Returns: {
          appointment_id: string
          start_time: string
          service_name: string | null
        }[]
      }
      assistant_move_appointment: {
        Args: {
          p_contact_id: string
          p_appointment_id: string
          p_slot_start: string
        }
        Returns: {
          appointment_id: string
          status: Database["public"]["Enums"]["appointment_status"]
          start_time: string
          end_time: string
        }[]
      }
      claim_assistant_turn: {
        Args: {
          p_turn_id: string
        }
        Returns: Database["public"]["Tables"]["assistant_turns"]["Row"][]
        SetofOptions: {
          from: "*"
          to: "assistant_turns"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      claim_due_assistant_turns: {
        Args: {
          p_limit?: number
        }
        Returns: Database["public"]["Tables"]["assistant_turns"]["Row"][]
        SetofOptions: {
          from: "*"
          to: "assistant_turns"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      finish_assistant_turn: {
        Args: {
          p_turn_id: string
          p_status: string
          p_replies?: number
          p_tool_calls?: number
          p_model?: string
          p_input_tokens?: number
          p_output_tokens?: number
          p_cache_write_tokens?: number
          p_cache_read_tokens?: number
          p_cost_usd?: number
          p_note?: string
          p_retry_in_seconds?: number
          p_handover_summary?: string
          p_attempt?: number
          p_seen_until?: string
        }
        Returns: string | null
      }
      get_ai_credentials: {
        Args: never
        Returns: {
          model: string
          api_key: string | null
        }[]
      }
      queue_assistant_turn: {
        Args: {
          p_business_id: string
          p_conversation_id: string
          p_message_id: string
          p_delay_seconds?: number
        }
        Returns: {
          turn_id: string | null
          due_at: string | null
          blocked: string | null
        }[]
      }
      release_stalled_assistant_turns: {
        Args: never
        Returns: number
      }
      set_ai_secret: {
        Args: {
          p_value: string
        }
        Returns: undefined
      }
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
      save_branding: {
        Args: {
          p_business_id: string
          p_primary_color: string | null
          p_accent_color: string | null
          p_assets_version: string | null
          p_change_assets: boolean
        }
        Returns: string | null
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
      settle_ai_writes: {
        Args: {
          p_business_id: string
          p_month: string
          p_taken: number
          p_written: number
          p_cost_usd: number
        }
        Returns: undefined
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
      issue_customer_link: {
        Args: {
          p_business_id: string
          p_contact_id: string
          p_token_hash: string
          p_code_hash?: string | null
          p_via: string
          p_by?: string | null
        }
        Returns: string
      }
      issue_session_code: {
        Args: {
          p_business_id: string
          p_session_hash: string
          p_code_hash: string
        }
        Returns: string
      }
      redeem_customer_link: {
        Args: {
          p_business_id: string
          p_token_hash: string | null
          p_code_hash: string | null
          p_session_hash: string
          p_ip_hash?: string | null
        }
        Returns: Json
      }
      customer_home: {
        Args: {
          p_business_id: string
          p_contact_id: string
        }
        Returns: Json
      }
      push_keys: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      save_push_keys: {
        Args: { p_private: string; p_public: string }
        Returns: Json
      }
      save_push_subscription: {
        Args: { p_auth: string; p_business_id: string; p_endpoint: string; p_p256dh: string; p_session_hash: string }
        Returns: string
      }
      push_subscription_state: {
        Args: { p_business_id: string; p_endpoint: string; p_session_hash: string }
        Returns: Json
      }
      remove_push_subscription: {
        Args: { p_business_id: string; p_endpoint: string; p_session_hash: string }
        Returns: boolean
      }
      note_app_opened: {
        Args: { p_business_id: string; p_session_hash: string }
        Returns: undefined
      }
      claim_push_batch: {
        Args: { p_limit?: number }
        Returns: {
          app_key: string
          auth: string
          business_name: string
          endpoint: string
          expires_at: string
          kind: string
          language: string
          lease: string
          look: string
          outbox_id: string
          p256dh: string
          payload: Json
          time_zone: string
        }[]
      }
      finish_push: {
        Args: { p_error?: string; p_id: string; p_lease: string; p_outcome: string }
        Returns: undefined
      }
      customer_app_numbers: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      replace_customer_session: {
        Args: { p_business_id: string; p_new_hash: string; p_old_hash: string }
        Returns: undefined
      }
      set_visit_sold_by: {
        Args: { p_reseller_id: string | null; p_visit_id: string }
        Returns: boolean
      }
      reseller_sales: {
        Args: { p_from: string; p_to: string }
        Returns: {
          buyer_name: string
          discount: number
          items: string | null
          paid: number | null
          reseller_id: string
          reseller_name: string
          sold_at: string
          subtotal: number
          visit_id: string
        }[]
      }
      referrer_code: {
        Args: { p_business_id: string; p_contact_id: string }
        Returns: string
      }
      contact_referrer_code: {
        Args: { p_contact_id: string }
        Returns: string
      }
      record_invite: {
        Args: { p_business_id: string; p_code: string; p_contact_id: string; p_via: string }
        Returns: Json
      }
      set_contact_invited_by: {
        Args: { p_contact_id: string; p_referrer_id: string | null }
        Returns: boolean
      }
      contact_invites: {
        Args: { p_contact_id: string }
        Returns: Json
      }
      customer_invites: {
        Args: { p_business_id: string; p_contact_id: string }
        Returns: Json
      }
      decide_pending_reward: {
        Args: { p_approve: boolean; p_grant_id: string; p_reason?: string }
        Returns: boolean
      }
      public_event: {
        Args: { p_business_id: string; p_event_key: string; p_contact_id?: string | null }
        Returns: Json
      }
      event_sign_up: {
        Args: { p_business_id: string; p_event_id: string; p_full_name: string | null; p_phone_e164: string | null; p_contact_id: string | null; p_ref_code: string | null; p_via: string }
        Returns: Json
      }
      customer_events: {
        Args: { p_business_id: string; p_contact_id: string }
        Returns: Json
      }
      set_event_attendance: {
        Args: { p_signup_id: string; p_status: string }
        Returns: boolean
      }
      add_event_attendee: {
        Args: { p_event_id: string; p_contact_id: string }
        Returns: string
      }
      remove_event_signup: {
        Args: { p_signup_id: string }
        Returns: boolean
      }
      set_package_refund_method: {
        Args: { p_customer_package_id: string; p_method: Database["public"]["Enums"]["visit_payment_method"] | null }
        Returns: boolean
      }
      begin_checkout_payment: {
        Args: { p_business_id: string; p_contact_id: string | null; p_amount: number; p_created_by: string | null; p_mode: string; p_account_ref: string }
        Returns: {
          id: string
          business_id: string
          contact_id: string | null
          visit_id: string | null
          amount: number
          status: string
          mode: string
          account_ref: string
          fapshi_trans_id: string | null
          link: string | null
          medium: string | null
          method: Database["public"]["Enums"]["visit_payment_method"] | null
          fapshi_status: string | null
          asked_at: string | null
          swept_at: string | null
          last_error: string | null
          created_by: string | null
          created_at: string
          paid_at: string | null
          closed_at: string | null
          deposit_ahead: number | null
          second_look_done: boolean
          sorted_at: string | null
          sorted_by: string | null
          sorted_note: string | null
        }
      }
      attach_checkout_page: {
        Args: { p_id: string; p_trans_id: string; p_link: string }
        Returns: {
          id: string
          business_id: string
          contact_id: string | null
          visit_id: string | null
          amount: number
          status: string
          mode: string
          account_ref: string
          fapshi_trans_id: string | null
          link: string | null
          medium: string | null
          method: Database["public"]["Enums"]["visit_payment_method"] | null
          fapshi_status: string | null
          asked_at: string | null
          swept_at: string | null
          last_error: string | null
          created_by: string | null
          created_at: string
          paid_at: string | null
          closed_at: string | null
          deposit_ahead: number | null
          second_look_done: boolean
          sorted_at: string | null
          sorted_by: string | null
          sorted_note: string | null
        }
      }
      checkout_payment_failed: {
        Args: { p_id: string; p_error: string }
        Returns: undefined
      }
      claim_checkout_check: {
        Args: { p_id: string; p_min_seconds: number }
        Returns: boolean
      }
      settle_checkout_payment: {
        Args: { p_id: string; p_status: string; p_amount?: number | null; p_medium?: string | null; p_error?: string | null }
        Returns: {
          id: string
          business_id: string
          contact_id: string | null
          visit_id: string | null
          amount: number
          status: string
          mode: string
          account_ref: string
          fapshi_trans_id: string | null
          link: string | null
          medium: string | null
          method: Database["public"]["Enums"]["visit_payment_method"] | null
          fapshi_status: string | null
          asked_at: string | null
          swept_at: string | null
          last_error: string | null
          created_by: string | null
          created_at: string
          paid_at: string | null
          closed_at: string | null
          deposit_ahead: number | null
          second_look_done: boolean
          sorted_at: string | null
          sorted_by: string | null
          sorted_note: string | null
        }
      }
      cancel_checkout_payment: {
        Args: { p_id: string }
        Returns: {
          id: string
          business_id: string
          contact_id: string | null
          visit_id: string | null
          amount: number
          status: string
          mode: string
          account_ref: string
          fapshi_trans_id: string | null
          link: string | null
          medium: string | null
          method: Database["public"]["Enums"]["visit_payment_method"] | null
          fapshi_status: string | null
          asked_at: string | null
          swept_at: string | null
          last_error: string | null
          created_by: string | null
          created_at: string
          paid_at: string | null
          closed_at: string | null
          deposit_ahead: number | null
          second_look_done: boolean
          sorted_at: string | null
          sorted_by: string | null
          sorted_note: string | null
        }
      }
      claim_checkout_stale: {
        Args: { p_limit?: number }
        Returns: {
          id: string
          business_id: string
          contact_id: string | null
          visit_id: string | null
          amount: number
          status: string
          mode: string
          account_ref: string
          fapshi_trans_id: string | null
          link: string | null
          medium: string | null
          method: Database["public"]["Enums"]["visit_payment_method"] | null
          fapshi_status: string | null
          asked_at: string | null
          swept_at: string | null
          last_error: string | null
          created_by: string | null
          created_at: string
          paid_at: string | null
          closed_at: string | null
          deposit_ahead: number | null
          second_look_done: boolean
          sorted_at: string | null
          sorted_by: string | null
          sorted_note: string | null
        }[]
      }
      check_checkout_payment_use: {
        Args: { p_payment_id: string; p_visit_id: string | null; p_contact_id: string | null; p_amount_paid: number | null }
        Returns: undefined
      }
      attach_checkout_payment: {
        Args: { p_payment_id: string; p_visit_id: string }
        Returns: boolean
      }
      visit_checkout_payments: {
        Args: { p_visit_ids: string[] }
        Returns: { visit_id: string; payment_id: string; amount: number; method: Database["public"]["Enums"]["visit_payment_method"]; reference: string | null }[]
      }
      unlinked_checkout_payments: {
        Args: { p_days?: number }
        Returns: {
          payment_id: string
          amount: number
          method: Database["public"]["Enums"]["visit_payment_method"] | null
          reference: string | null
          paid_at: string
          customer: string
          visit_status: Database["public"]["Enums"]["visit_status"] | null
          note: string | null
        }[]
      }
      sort_out_checkout_payment: {
        Args: { p_payment_id: string; p_note?: string | null }
        Returns: boolean
      }
      checkout_second_look_done: {
        Args: { p_id: string }
        Returns: undefined
      }
      deposit_account_status: {
        Args: Record<PropertyKey, never>
        Returns: { can_ask: boolean; test: boolean }[]
      }
      day_takings: {
        Args: { p_day: string }
        Returns: Json
      }
      day_close_overview: {
        Args: { p_days?: number }
        Returns: Json
      }
      day_drawer: {
        Args: { p_day: string }
        Returns: Json
      }
      add_expense: {
        Args: { p_amount: number; p_category: string; p_paid_from: string; p_day?: string | null; p_note?: string | null; p_request_id?: string | null }
        Returns: string
      }
      set_expense_removed: {
        Args: { p_id: string; p_removed: boolean }
        Returns: undefined
      }
      set_product_cost: {
        Args: { p_item_id: string; p_amount: number | null; p_always?: boolean }
        Returns: undefined
      }
      set_unit_cost: {
        Args: { p_unit_id: string; p_amount: number | null }
        Returns: undefined
      }
      profit_month: {
        Args: { p_month: string }
        Returns: Json
      }
      save_stylist: {
        Args: { p_id: string | null; p_name: string; p_user_id?: string | null; p_own_hours?: boolean; p_hours?: Json | null }
        Returns: Json
      }
      contact_no_show_count: {
        Args: { p_business_id: string; p_contact_id: string }
        Returns: number
      }
      sweep_no_shows: {
        Args: { p_limit?: number }
        Returns: number
      }
      public_storefront_item: {
        Args: { p_key: string; p_item_id: string }
        Returns: Json
      }
      archive_stylist: {
        Args: { p_id: string; p_archived: boolean }
        Returns: Json
      }
      add_stylist_day_off: {
        Args: { p_stylist: string; p_start: string; p_end: string; p_note?: string | null }
        Returns: number
      }
      remove_stylist_day_off: {
        Args: { p_id: string }
        Returns: undefined
      }
      set_stylist_rate: {
        Args: { p_stylist: string; p_percent: number }
        Returns: undefined
      }
      set_visit_stylist: {
        Args: { p_visit: string; p_stylist: string | null }
        Returns: undefined
      }
      stylist_commission: {
        Args: { p_month: string }
        Returns: Json
      }
      save_day_close: {
        Args: { p_day: string; p_opening: number; p_paid_out: number; p_left: number | null; p_counted: Json; p_note?: string | null }
        Returns: Json
      }
      save_day_count: {
        Args: { p_day: string; p_opening: number; p_other_out: number; p_left: number | null; p_counted: Json; p_note?: string | null }
        Returns: Json
      }
      event_counts: {
        Args: { p_event_ids: string[] }
        Returns: { event_id: string; signups: number; attended: number }[]
      }
      public_giveaway: {
        Args: { p_business_id: string; p_giveaway_key: string; p_contact_id?: string | null }
        Returns: Json
      }
      giveaway_enter: {
        Args: {
          p_business_id: string
          p_giveaway_id: string
          p_full_name: string | null
          p_phone_e164: string | null
          p_contact_id: string | null
          p_ref_code: string | null
          p_offers: boolean
          p_via: string
        }
        Returns: Json
      }
      draw_giveaway: {
        Args: { p_giveaway_id: string }
        Returns: number
      }
      pass_giveaway_winner: {
        Args: { p_entry_id: string }
        Returns: string | null
      }
      set_giveaway_winner_told: {
        Args: { p_entry_id: string; p_told: boolean }
        Returns: boolean
      }
      giveaway_counts: {
        Args: { p_giveaway_ids: string[] }
        Returns: { giveaway_id: string; entries: number; offers: number }[]
      }
      daily_summaries_due: {
        Args: Record<PropertyKey, never>
        Returns: { business_id: string; business_name: string; time_zone: string; local_date: string; owner_emails: string[]; email_enabled: boolean; whatsapp_to: string | null; whatsapp_language: string | null }[]
      }
      daily_summary: {
        Args: { p_business_id: string }
        Returns: Json
      }
      verify_summary_whatsapp: {
        Args: { p_business_id: string; p_phone: string | null }
        Returns: Json
      }
      claim_daily_summary: {
        Args: { p_business_id: string; p_on: string }
        Returns: boolean
      }
      unclaim_daily_summary: {
        Args: { p_business_id: string; p_on: string }
        Returns: boolean
      }
      audit_people: {
        Args: Record<PropertyKey, never>
        Returns: { actor_id: string; actor_email: string | null; changes: number; last_at: string }[]
      }
      audit_feed: {
        Args: { p_actor?: string | null; p_entities?: string[] | null; p_before?: number | null; p_limit?: number }
        Returns: { last_id: number; at: string; actor_id: string; actor_email: string | null; entity: string; action: string; how_many: number; entity_id: string | null; labels: string[]; changes: Json | null }[]
      }
      winback_candidates: {
        Args: { p_limit?: number }
        Returns: Json
      }
      ask_post_approval: {
        Args: { p_post_id: string }
        Returns: undefined
      }
      decide_post_approval: {
        Args: { p_post_id: string; p_approve: boolean; p_seen: string; p_note?: string | null }
        Returns: undefined
      }
      mark_post_posted: {
        Args: { p_post_id: string; p_link?: string | null }
        Returns: undefined
      }
      unmark_post_posted: {
        Args: { p_post_id: string }
        Returns: undefined
      }
      set_post_approval: {
        Args: { p_on: boolean }
        Returns: number
      }
      post_today: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      set_visit_owed: {
        Args: { p_visit_id: string; p_amount: number; p_due_on?: string | null; p_check_only?: boolean }
        Returns: number
      }
      add_owed: {
        Args: { p_contact_id: string; p_amount: number; p_note?: string | null; p_since?: string | null; p_due_on?: string | null; p_request_id?: string | null }
        Returns: number
      }
      record_owed_payment: {
        Args: { p_contact_id: string; p_amount: number; p_method: Database['public']['Enums']['visit_payment_method']; p_reference?: string | null; p_request_id?: string | null }
        Returns: number
      }
      forgive_owed: {
        Args: { p_contact_id: string; p_amount: number; p_note?: string | null; p_request_id?: string | null }
        Returns: number
      }
      undo_owed_entry: {
        Args: { p_entry_id: string }
        Returns: number
      }
      owed_overview: {
        Args: { p_limit?: number }
        Returns: Json
      }
      contact_has_bought: {
        Args: { p_contact_id: string }
        Returns: boolean
      }
      contact_owed: {
        Args: { p_contact_id: string }
        Returns: Json
      }
      visits_owed: {
        Args: { p_visit_ids: string[] }
        Returns: { visit_id: string; amount: number; due_on: string | null; left_to_pay: number }[]
      }
      visit_receipt_link: {
        Args: { p_visit_id: string }
        Returns: string
      }
      public_receipt: {
        Args: { p_key: string }
        Returns: Json
      }
      save_quote: {
        Args: { p_contact_id: string; p_items: Json; p_note?: string | null; p_valid_until?: string | null; p_request_id?: string | null }
        Returns: string
      }
      cancel_quote: {
        Args: { p_id: string }
        Returns: boolean
      }
      quote_sold: {
        Args: { p_id: string; p_visit_id: string }
        Returns: boolean
      }
      public_quote: {
        Args: { p_key: string }
        Returns: Json
      }
      send_list: {
        Args: { p_limit?: number }
        Returns: Json
      }
      mark_send_done: {
        Args: { p_kind: string; p_key: string; p_outcome: string }
        Returns: boolean
      }
      mark_winback: {
        Args: { p_contact_id: string }
        Returns: boolean
      }
      mark_winback_sent: {
        Args: { p_contact_id: string }
        Returns: boolean
      }
      record_number_health: {
        Args: {
          p_business_id: string
          p_phone_number_id: string
          p_quality: string | null
          p_status: string | null
          p_limit: string | null
        }
        Returns: Json
      }
      numbers_to_check: {
        Args: { p_limit?: number }
        Returns: { business_id: string; phone_number_id: string }[]
      }
      offers_wait: {
        Args: { p_business_id: string }
        Returns: { waits: boolean; reason: string | null; until: string | null }[]
      }
      record_contact_origin: {
        Args: {
          p_contact_id: string
          p_channel: string
          p_post_hex?: string
          p_ad_id?: string
          p_ad_headline?: string
          p_source_url?: string
        }
        Returns: boolean
      }
      brought_back_report: {
        Args: { p_since: string }
        Returns: {
          source_kind: string
          source_id: string
          label: string
          sent: number
          customers: number
          visits: number
          revenue: number
        }[]
      }
      message_cost_report: {
        Args: { p_since: string }
        Returns: {
          source_kind: string
          source_id: string
          category: string
          messages: number
          paid: number
          cost: number
        }[]
      }
      origin_report: {
        Args: { p_since?: string }
        Returns: {
          channel: string
          social_post_id: string
          post_caption: string
          ad_id: string
          ad_headline: string
          customers: number
          spent: number
        }[]
      }
      pending_rewards: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      set_push_offers: {
        Args: { p_business_id: string; p_endpoint: string; p_on: boolean; p_session_hash: string; p_wording?: string | null }
        Returns: boolean
      }
      customer_news: {
        Args: { p_business_id: string }
        Returns: Json
      }
      app_update_check: {
        Args: { p_send_at?: string | null }
        Returns: Json
      }
      queue_app_update: {
        Args: { p_body: string; p_campaign_id: string | null; p_photo_url: string | null; p_post_id: string | null; p_send_at?: string | null }
        Returns: Json
      }
      customer_session_get: {
        Args: {
          p_business_id: string
          p_session_hash: string
        }
        Returns: Json
      }
      customer_sign_out: {
        Args: {
          p_business_id: string
          p_session_hash: string
        }
        Returns: undefined
      }
      revoke_customer_access: {
        Args: {
          p_contact_id: string
        }
        Returns: number
      }
      customer_rewards: {
        Args: {
          p_business_id: string
          p_contact_id: string
        }
        Returns: Json
      }
      reward_board: {
        Args: never
        Returns: Json
      }
      reward_progress: {
        Args: {
          p_contact_id: string
        }
        Returns: {
          rule_id: string
          state: string
          counted: number
          needed: number
          started_at: string
          window_end: string
          grant_id: string
        }[]
      }
      withdraw_reward_grant: {
        Args: {
          p_grant_id: string
          p_reason?: string
        }
        Returns: undefined
      }
      public_app: {
        Args: {
          p_key: string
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
          p_stylist_id?: string | null
        }
        Returns: Json
      }
      public_booking_stylists: {
        Args: { p_slug: string }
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
          p_stylist_id?: string | null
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
      save_visit_with_reward: {
        Args: {
          p_reward_grant_id: string
          p_visit_id: string | null
          p_contact_id: string
          p_status: Database["public"]["Enums"]["visit_status"]
          p_items?: Json
          p_request_notes?: string | null
          p_staff_notes?: string | null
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
          p_billable?: boolean
          p_pricing_category?: string
          p_pricing_type?: string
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
          p_stylist_id?: string | null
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
          p_group?: string | null
          p_group_id?: string | null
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
          item_name: string
          item_price_amount: number
          item_price_display: string
          item_image: string
          item_in_stock: boolean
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
      take_ai_writes: {
        Args: {
          p_business_id: string
          p_writes: number
        }
        Returns: {
          left_count: number | null
          month: string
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
      wanted_alert_outcome: {
        Args: {
          p_alert_id: string
          p_outcome: string
          p_via?: string
          p_error?: string
          p_retry_minutes?: number
        }
        Returns: undefined
      }
      release_health: {
        Args: {
          p_worker_secret_sha256?: string
        }
        Returns: Json
      }
      wanted_alert_ready: {
        Args: {
          p_alert_id: string
        }
        Returns: boolean
      }
      leave_community: {
        Args: {
          p_contact_id: string
        }
        Returns: boolean
      }
      join_community: {
        Args: {
          p_contact_id: string
          p_message_id?: string
        }
        Returns: boolean
      }
      wanted_business_wait: {
        Args: {
          p_business_id: string
          p_minutes: number
          p_why: string
        }
        Returns: undefined
      }
      wanted_latest_alerts: {
        Args: {
          p_ids: string[]
        }
        Returns: unknown[]
        SetofOptions: {
          from: "*"
          to: "wanted_alerts"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      wanted_match_counts: {
        Args: {
          p_ids?: string[]
        }
        Returns: {
          wanted_id: string
          matches: number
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
      shop_order_status: "asked" | "quoted" | "paid" | "picked_up" | "cancelled"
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
        | "manager"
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
        | "smart_group"
        | "visit_followup"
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
      member_role: ["owner", "manager", "staff"],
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
      routine_type: ["birthday", "special_date", "appointment_reminder", "review_request", "inactivity_winback", "smart_group", "visit_followup"],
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

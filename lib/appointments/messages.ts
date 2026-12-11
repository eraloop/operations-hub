/**
 * What the customer is told when an appointment is booked, moved or
 * cancelled, in the business's customer language. Template values use the
 * same fields (and wording) as the worker's reminder context: service_name,
 * appointment_date ("Friday 4 December", "vendredi 4 décembre"),
 * appointment_time ("10:30"), business_name.
 */
import type { CustomerLanguage } from '@/lib/customer-language.mjs'

import { clock, localTime, longDay } from './calendar'

export type AppointmentEvent = 'booked' | 'rescheduled' | 'cancelled'
export const APPOINTMENT_EVENTS: AppointmentEvent[] = ['booked', 'rescheduled', 'cancelled']

/** The messages set up under Campaigns, Automations: the appointment events, and offers to the waitlist. */
export type AppointmentMessageEvent = AppointmentEvent | 'waitlist_offer'
export const MESSAGE_EVENTS: AppointmentMessageEvent[] = [...APPOINTMENT_EVENTS, 'waitlist_offer']

export const EVENT_LABELS: Record<AppointmentMessageEvent, { title: string; when: string }> = {
  booked: { title: 'Booking confirmation', when: 'When an appointment is booked as confirmed, or a request is confirmed' },
  rescheduled: { title: 'Reschedule notice', when: 'When the time of a pending or confirmed appointment changes' },
  cancelled: { title: 'Cancellation notice', when: 'When an appointment is cancelled' },
  waitlist_offer: { title: 'Waitlist offer', when: 'When a time opens up for a customer on the waitlist (Appointments → Availability → Waitlist)' },
}

export interface AppointmentFields extends Record<string, string> {
  service_name: string
  appointment_date: string
  appointment_time: string
  appointment_start: string
  business_name: string
}

export function appointmentFields(
  appointment: { start_time: string; service_name: string | null },
  timeZone: string,
  businessName: string | null,
  language: CustomerLanguage = 'en',
): AppointmentFields {
  const local = localTime(appointment.start_time, timeZone)
  return {
    service_name: appointment.service_name ?? '',
    appointment_date: longDay(local.date, language),
    appointment_time: clock(local.minutes),
    appointment_start: appointment.start_time,
    business_name: businessName ?? '',
  }
}

/** "Manicure on Friday 4 December at 10:30", "Manucure le vendredi 4 décembre à 10:30" */
export function describeAppointment(fields: AppointmentFields, language: CustomerLanguage = 'en'): string {
  if (language === 'fr') return `${fields.service_name ? `${fields.service_name} ` : ''}le ${fields.appointment_date} à ${fields.appointment_time}`
  return `${fields.service_name ? `${fields.service_name} on ` : ''}${fields.appointment_date} at ${fields.appointment_time}`
}

const EVENT_TEXTS: Record<CustomerLanguage, Record<AppointmentEvent, (what: string) => string>> = {
  en: {
    booked: (what) => `Your appointment is confirmed: ${what}. See you then!`,
    rescheduled: (what) => `Your appointment has moved: it is now ${what}.`,
    cancelled: (what) => `Your appointment (${what}) has been cancelled. Reply here if you would like a new time.`,
  },
  fr: {
    booked: (what) => `Votre rendez-vous est confirmé : ${what}. À bientôt !`,
    rescheduled: (what) => `Votre rendez-vous a été déplacé : ${what}.`,
    cancelled: (what) => `Votre rendez-vous (${what}) a été annulé. Répondez ici si vous souhaitez un autre créneau.`,
  },
}

/** Plain text sent inside the 24-hour window when no template is active. */
export function eventText(event: AppointmentEvent, fields: AppointmentFields, language: CustomerLanguage = 'en'): string {
  const from = fields.business_name ? ` — ${fields.business_name}` : ''
  return `${EVENT_TEXTS[language][event](describeAppointment(fields, language))}${from}`
}

/** One message per event and appointment (and per new time when rescheduled). */
export function eventDedupeKey(event: AppointmentEvent, appointment: { id: string; start_time: string }): string {
  return event === 'rescheduled'
    ? `appt:rescheduled:${appointment.id}:${Math.round(Date.parse(appointment.start_time) / 1000)}`
    : `appt:${event}:${appointment.id}`
}

import 'server-only'

import { appendFile } from 'node:fs/promises'

import nodemailer from 'nodemailer'

/**
 * Emails the app sends itself (plan reminders), from the same Gmail account as
 * the sign-in and invitation emails: GMAIL_USER and GMAIL_APP_PASSWORD (the
 * setup puts them in the app's environment). Without them nothing is sent.
 */

export interface Email {
  to: string
  subject: string
  text: string
}

export function mailerConfigured(): boolean {
  return Boolean(process.env.MAIL_OUTBOX_FILE || (process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD))
}

let transport: ReturnType<typeof nodemailer.createTransport> | null = null

export async function sendEmail(email: Email): Promise<void> {
  // Tests: the emails are written to a file instead of being sent.
  const outbox = process.env.MAIL_OUTBOX_FILE
  if (outbox) {
    await appendFile(outbox, `${JSON.stringify(email)}\n`)
    return
  }
  const user = process.env.GMAIL_USER
  const password = process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, '')
  if (!user || !password) throw new Error('No email sender: set GMAIL_USER and GMAIL_APP_PASSWORD')
  // (pooled: a morning of emails to many owners reuses a connection instead of opening one for each)
  transport ??= nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, pool: true, maxConnections: 2, auth: { user, pass: password } })
  await transport.sendMail({ from: { name: 'Operations Hub', address: user }, to: email.to, subject: email.subject, text: email.text })
}

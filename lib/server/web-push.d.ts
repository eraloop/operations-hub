// The part of the web-push library (which ships no types) that this app uses.
declare module 'web-push' {
  export interface WebPushSubscription {
    endpoint: string
    keys: { p256dh: string; auth: string }
  }
  export interface WebPushOptions {
    /** Seconds the push service keeps the message for a phone that is off. */
    TTL?: number
    urgency?: 'very-low' | 'low' | 'normal' | 'high'
    topic?: string
    /** Milliseconds. */
    timeout?: number
    vapidDetails?: { subject: string; publicKey: string; privateKey: string }
  }
  export interface WebPushResult {
    statusCode: number
    body: string
    headers: Record<string, string>
  }
  export class WebPushError extends Error {
    statusCode: number
    headers: Record<string, string>
    body: string
    endpoint: string
  }
  export function generateVAPIDKeys(): { publicKey: string; privateKey: string }
  export function sendNotification(subscription: WebPushSubscription, payload?: string | Buffer | null, options?: WebPushOptions): Promise<WebPushResult>
}

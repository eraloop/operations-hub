// The phone's cookie and the visitor's address (lib/customers/session.ts) (npm run test:unit).
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { networkOf, SESSION_COOKIE, SESSION_SECONDS, sessionCookie, visitorAddress } from '@/lib/customers/session'

describe('the cookie', () => {
  test('only that business’s app pages get it, never scripts, never another site’s request', () => {
    const cookie = sessionCookie('0123456789abcdef', 'secret', true)
    assert.deepEqual(cookie, { name: 'hub_card', value: 'secret', httpOnly: true, secure: true, sameSite: 'lax', path: '/c/0123456789abcdef', maxAge: 90 * 24 * 60 * 60 })
    assert.equal(SESSION_COOKIE, 'hub_card')
    assert.equal(SESSION_SECONDS, 7_776_000)
  })

  test('another business gets another path, so the cookies never meet', () => {
    assert.notEqual(sessionCookie('0123456789abcdef', 'a', true).path, sessionCookie('fedcba9876543210', 'a', true).path)
  })

  test('secure follows the site: on in production, off on a computer without https', () => {
    assert.equal(sessionCookie('0123456789abcdef', 'x', false).secure, false)
  })
})

describe('where a visit comes from', () => {
  test('an IPv4 address is itself; IPv6 is its /64 (one home has 2^64 addresses)', () => {
    assert.equal(networkOf('203.0.113.7'), '203.0.113.7')
    assert.equal(networkOf('2001:db8:abcd:12::1'), '2001:0db8:abcd:0012::/64')
    assert.equal(networkOf('2001:DB8:ABCD:12:ffff:eeee:dddd:cccc'), '2001:0db8:abcd:0012::/64')
    assert.equal(networkOf('2001:db8::1'), '2001:0db8:0000:0000::/64')
    assert.equal(networkOf('::1'), '0000:0000:0000:0000::/64')
    assert.equal(networkOf('fe80::1%en0'), 'fe80:0000:0000:0000::/64', 'a zone is not part of it')
    assert.equal(networkOf('::ffff:203.0.113.7'), '203.0.113.7')
    assert.equal(networkOf(' 203.0.113.7 '), '203.0.113.7')
  })

  test('Vercel’s own address header first, else the first of x-forwarded-for, else none', () => {
    const headers = (object) => (name) => object[name] ?? null
    assert.equal(visitorAddress(headers({ 'x-real-ip': '203.0.113.7', 'x-forwarded-for': '1.1.1.1, 2.2.2.2' })), '203.0.113.7')
    assert.equal(visitorAddress(headers({ 'x-forwarded-for': '198.51.100.9, 10.0.0.1' })), '198.51.100.9')
    assert.equal(visitorAddress(headers({ 'x-forwarded-for': '  ' })), null)
    assert.equal(visitorAddress(headers({})), null)
  })
})

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  formatPercent,
  parseCommission,
  stylistClosed,
  stylistRefusal,
  stylistRules,
  worksAt,
} from '../../lib/appointments/stylists.ts'

describe('stylists helpers', () => {
  it('maps known database refusal hints and ignores unknown ones', () => {
    assert.equal(stylistRefusal('stylist_busy'), 'That stylist is already booked at that time.')
    assert.equal(stylistRefusal('name_taken'), 'Another stylist has this name.')
    assert.equal(stylistRefusal('unknown_hint'), null)
    assert.equal(stylistRefusal(null), null)
    assert.equal(stylistRefusal(undefined), null)
  })

  it('uses business rules unless the stylist keeps own hours', () => {
    const business = [{ day_of_week: 1, start_time: '09:00:00', end_time: '18:00:00', is_active: true }]
    assert.deepEqual(stylistRules(business, { ownHours: false, hours: [] }), business)

    const own = [{ day_of_week: 2, start_time: '10:00:00', end_time: '14:00:00' }]
    assert.deepEqual(stylistRules(business, { ownHours: true, hours: own }), [
      { day_of_week: 2, start_time: '10:00:00', end_time: '14:00:00', is_active: true },
    ])
  })

  it('combines business closed dates with stylist days off', () => {
    const combined = stylistClosed(
      [{ start_date: '2026-12-25', end_date: '2026-12-25' }],
      { daysOff: [{ id: '1', start_date: '2026-12-28', end_date: '2026-12-30', note: 'Leave' }] },
    )
    assert.deepEqual(combined, [
      { start_date: '2026-12-25', end_date: '2026-12-25' },
      { start_date: '2026-12-28', end_date: '2026-12-30' },
    ])
  })

  it('checks worksAt against days off and own weekly hours', () => {
    const stylist = {
      ownHours: true,
      // 2026-12-21 is a Monday (day_of_week = 1)
      hours: [{ day_of_week: 1, start_time: '09:00:00', end_time: '17:00:00' }],
      daysOff: [{ id: '1', start_date: '2026-12-28', end_date: '2026-12-29', note: null }],
    }
    assert.equal(worksAt(stylist, '2026-12-21', 9 * 60, 10 * 60), true)
    assert.equal(worksAt(stylist, '2026-12-21', 8 * 60, 9 * 60), false)
    assert.equal(worksAt(stylist, '2026-12-22', 10 * 60, 11 * 60), false)
    assert.equal(worksAt(stylist, '2026-12-28', 10 * 60, 11 * 60), false)

    const businessHoursStylist = { ownHours: false, hours: [], daysOff: stylist.daysOff }
    assert.equal(worksAt(businessHoursStylist, '2026-12-22', 10 * 60, 11 * 60), true)
    assert.equal(worksAt(businessHoursStylist, '2026-12-28', 10 * 60, 11 * 60), false)
  })

  it('parses commission reports defensively and formats percentages', () => {
    assert.equal(parseCommission(null), null)
    assert.equal(parseCommission({ month: '2026-12' }), null)

    const parsed = parseCommission({
      month: '2026-12-01',
      today: '2026-12-17',
      time_zone: 'Africa/Douala',
      rows: [
        {
          stylist_id: 's1',
          name: 'Amina',
          archived: false,
          visits: 12,
          services: 150000,
          percent: 30,
          changed: false,
          commission: 45000,
        },
        { bad: true },
      ],
      none: { visits: 2, services: 10000 },
    })
    assert.deepEqual(parsed, {
      month: '2026-12-01',
      today: '2026-12-17',
      timeZone: 'Africa/Douala',
      rows: [
        {
          stylistId: 's1',
          name: 'Amina',
          archived: false,
          visits: 12,
          services: 150000,
          percent: 30,
          changed: false,
          commission: 45000,
        },
      ],
      none: { visits: 2, services: 10000 },
    })

    assert.equal(formatPercent(30), '30')
    assert.equal(formatPercent(12.5), '12.5')
    assert.equal(formatPercent(33.333), '33.33')
  })
})


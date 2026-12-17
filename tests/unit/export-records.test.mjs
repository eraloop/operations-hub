import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { buildExpensesCsv, buildOwedCsv, buildPaymentsCsv, buildSalesCsv, isExportKind } from '../../lib/export/records.ts'

describe('export records CSV builders', () => {
  it('validates export kinds', () => {
    assert.equal(isExportKind('sales'), true)
    assert.equal(isExportKind('owed'), true)
    assert.equal(isExportKind('expenses'), true)
    assert.equal(isExportKind('payments'), true)
    assert.equal(isExportKind('other'), false)
    assert.equal(isExportKind(null), false)
  })

  it('builds sales CSV with timezone formatting and formula-injection escaping', () => {
    const csv = buildSalesCsv(
      [
        {
          completedAt: '2026-12-17T10:30:00Z',
          customer: '=CMD()',
          phone: '+237670000001',
          source: 'walk_in',
          stylist: 'Amina',
          items: 'Braids x1; Oil x2',
          subtotal: 20000,
          discount: 2000,
          packageAmount: 0,
          amountPaid: 18000,
          paymentMethod: 'mtn_momo',
          paymentReference: 'TX-1',
        },
      ],
      'Africa/Douala',
    )
    const [header, line] = csv.trim().split('\r\n')
    assert.ok(header.startsWith('date,time,customer,'))
    assert.ok(line.startsWith('2026-12-17,11:30,'))
    assert.ok(line.includes("'=CMD()"))
    assert.ok(line.includes('Amina'))
    assert.ok(line.includes('MTN Mobile Money'))
  })

  it('builds owed, expenses, and payments CSVs', () => {
    const owed = buildOwedCsv(
      [
        {
          at: '2026-12-17T08:00:00Z',
          customer: 'Paul',
          phone: '+237690000001',
          kind: 'manual',
          amount: 5000,
          method: null,
          dueOn: '2026-12-20',
          note: 'From notebook',
          voided: false,
        },
      ],
      'UTC',
    )
    assert.ok(owed.includes('2026-12-17,08:00,Paul,+237690000001,manual,5000,,2026-12-20,From notebook,active'))

    const expenses = buildExpensesCsv([
      { day: '2026-12-17', category: 'rent', amount: 75000, paidFrom: 'drawer', note: 'December rent' },
    ])
    assert.ok(expenses.includes('2026-12-17,Rent,75000,Cash from the drawer,December rent'))

    const payments = buildPaymentsCsv(
      [
        {
          createdAt: '2026-12-17T09:15:00Z',
          customer: 'Marie',
          phone: '+237670000002',
          amount: 12000,
          method: 'orange_money',
          status: 'paid',
          mode: 'live',
          reference: 'FAP-99',
        },
      ],
      'UTC',
    )
    assert.ok(payments.includes('2026-12-17,09:15,Marie,+237670000002,12000,Orange Money,paid,live,FAP-99'))
  })
})

// Reward rules in words (lib/rewards/sentence.ts): what the team reads and what customers read, in English and French
// (npm run test:unit).
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { goalText, rewardText, ruleSentence } from '@/lib/rewards/sentence'

const free = (item) => ({ kind: 'free_item', percent: null, amount: null, item, text: null })
const percent = (p) => ({ kind: 'percent', percent: p, amount: null, item: null, text: null })
const rule = (extra = {}) => ({ audience: 'customers', kind: 'visits', target: 'Hair', needed: 3, windowKind: 'from_first', windowMonths: 3, calendarPeriod: null, reward: free('Nails'), ...extra })

describe('the rule for the team', () => {
  test('the example from the plan', () => {
    assert.equal(ruleSentence(rule()), 'A customer who has 3 Hair visits within 3 months of the first earns a free Nails.')
  })

  test('visits of anything, no time limit, a percent', () => {
    assert.equal(ruleSentence(rule({ target: null, windowKind: 'none', windowMonths: null, needed: 5, reward: percent(15) })), 'A customer who has 5 visits earns 15% off their next visit.')
    assert.equal(ruleSentence(rule({ target: null, windowKind: 'none', windowMonths: null, needed: 1, reward: percent(10) })), 'A customer who has 1 visit earns 10% off their next visit.')
  })

  test('resellers buying items, in a calendar period, an amount', () => {
    assert.equal(
      ruleSentence(rule({ audience: 'resellers', kind: 'items', target: 'Laptops', needed: 5, windowKind: 'calendar', windowMonths: null, calendarPeriod: 'quarter', reward: { kind: 'amount', percent: null, amount: 25000, item: null, text: null } })),
      'A reseller who buys 5 Laptops in one calendar quarter earns 25,000 XAF off their next visit.',
    )
    assert.equal(ruleSentence(rule({ audience: 'resellers', kind: 'items', target: null, needed: 1, windowKind: 'none', windowMonths: null, reward: free('Laptop bag') })), 'A reseller who buys 1 item earns a free Laptop bag.')
  })

  test('resellers making sales for the shop', () => {
    const sales = (extra = {}) => rule({ audience: 'resellers', kind: 'sales', target: 'Laptops', needed: 5, windowKind: 'calendar', windowMonths: null, calendarPeriod: 'year', reward: percent(10), ...extra })
    assert.equal(ruleSentence(sales()), 'A reseller who makes 5 sales of Laptops in one calendar year earns 10% off their next visit.')
    assert.equal(ruleSentence(sales({ target: null, needed: 1, windowKind: 'none', windowMonths: null, calendarPeriod: null })), 'A reseller who makes 1 sale earns 10% off their next visit.')
    assert.equal(goalText(sales(), 'fr'), '5 ventes de Laptops dans la même année')
    assert.equal(goalText(sales({ target: 'Ordinateurs' }), 'fr'), '5 ventes d’Ordinateurs dans la même année', 'before a vowel')
    assert.equal(goalText(sales({ target: 'Hauts' }), 'fr'), '5 ventes de Hauts dans la même année', 'an h is left alone (it is aspirated as often as not)')
    assert.equal(goalText(sales({ target: null, needed: 1, windowKind: 'none', calendarPeriod: null }), 'fr'), '1 vente')
  })

  test('friends: the number, a minimum spend when one is asked, the window', () => {
    const friends = (extra = {}) => rule({ kind: 'friends', target: null, needed: 3, windowKind: 'calendar', windowMonths: null, calendarPeriod: 'month', reward: percent(10), ...extra })
    assert.equal(ruleSentence(friends()), 'A customer who brings 3 friends in one calendar month earns 10% off their next visit.')
    assert.equal(ruleSentence(friends({ needed: 1, windowKind: 'none', calendarPeriod: null })), 'A customer who brings 1 friend earns 10% off their next visit.')
    assert.equal(ruleSentence(friends({ minSpend: 20000 })), 'A customer who brings 3 friends (paying at least 20,000 XAF) in one calendar month earns 10% off their next visit.')
    assert.equal(ruleSentence(friends({ audience: 'resellers' })), 'A reseller who brings 3 friends in one calendar month earns 10% off their next visit.')
    assert.equal(goalText(friends(), 'fr'), '3 amis amenés dans le même mois')
    assert.equal(goalText(friends({ needed: 1, windowKind: 'none', calendarPeriod: null }), 'fr'), '1 ami amené')
    assert.match(goalText(friends({ minSpend: 20000 }), 'fr'), /^3 amis amenés \(dépensant au moins 20 000 FCFA\)/)
  })

  test('something handed over by hand is in the business’s own words', () => {
    assert.equal(ruleSentence(rule({ reward: { kind: 'other', percent: null, amount: null, item: null, text: 'Lunch for two' } })), 'A customer who has 3 Hair visits within 3 months of the first earns Lunch for two.')
  })

  test('one month is "month"', () => {
    assert.match(ruleSentence(rule({ windowMonths: 1 })), /within 1 month of the first/)
  })
})

describe('what a customer reads', () => {
  test('the goal, in two languages', () => {
    assert.equal(goalText(rule(), 'en'), '3 Hair visits within 3 months of the first')
    assert.equal(goalText(rule(), 'fr'), '3 visites (Hair) en 3 mois à partir de la première')
    assert.equal(goalText(rule({ kind: 'items', target: 'Laptops', needed: 5, windowKind: 'calendar', windowMonths: null, calendarPeriod: 'year' }), 'en'), '5 Laptops bought in one calendar year')
    assert.equal(goalText(rule({ kind: 'items', target: 'Laptops', needed: 5, windowKind: 'calendar', windowMonths: null, calendarPeriod: 'year' }), 'fr'), '5 articles (Laptops) achetés dans la même année')
    assert.equal(goalText(rule({ kind: 'items', target: null, needed: 1, windowKind: 'calendar', windowMonths: null, calendarPeriod: 'month' }), 'fr'), '1 article acheté dans le même mois')
    assert.equal(goalText(rule({ target: null, windowKind: 'none', windowMonths: null, needed: 1 }), 'fr'), '1 visite')
  })

  test('the reward, in two languages and for you or for them', () => {
    assert.equal(rewardText(percent(15), 'en'), '15% off your next visit')
    assert.equal(rewardText(percent(15), 'fr'), '15 % de réduction sur votre prochaine visite')
    assert.equal(rewardText(percent(15), 'en', 'them'), '15% off their next visit')
    assert.equal(rewardText(free('Nails'), 'en'), 'A free Nails')
    assert.equal(rewardText(free('Nails'), 'fr'), 'Offert : Nails')
    assert.equal(rewardText({ kind: 'amount', percent: null, amount: 5000, item: null, text: null }, 'fr'), '5 000 FCFA de réduction sur votre prochaine visite')
    assert.equal(rewardText({ kind: 'other', percent: null, amount: null, item: null, text: 'A coffee' }, 'fr'), 'A coffee')
  })
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { getCommunityCalendar, getCommunityDate } from '../src/communityDate.ts'

const date = value => getCommunityDate(new Date(value))
test('replaces the screenshot date with the correct Gregorian and Hebrew dates', () => {
  assert.deepEqual(date('2025-09-16T16:00:00Z'), {civil: 'Tuesday, September 16, 2025', civilISO: '2025-09-16', hebrew: '23 Elul 5785'})
  assert.deepEqual(date('2026-10-30T16:00:00Z'), {civil:'Friday, October 30, 2026',civilISO:'2026-10-30',hebrew:'19 Cheshvan 5787'})
})
test('uses New York midnight rather than UTC or the visitor timezone', () => {
  assert.equal(date('2026-10-30T03:59:59Z').civilISO, '2026-10-29')
  assert.equal(date('2026-10-30T04:00:00Z').civilISO, '2026-10-30')
  assert.equal(date('2026-10-30T03:59:59Z').hebrew, date('2026-10-30T04:00:00Z').hebrew)
})
test('Hebrew month changes at the calculated sunset, while civil day stays fixed', () => {
  // Central Catskills sunset from Hebcal's NOAA calculation for this location.
  assert.equal(date('2024-04-08T23:32:13Z').hebrew, '29 Adar II 5784')
  assert.equal(date('2024-04-08T23:32:14Z').hebrew, '1 Nisan 5784')
  assert.equal(date('2024-04-08T23:32:14Z').civilISO, '2024-04-08')
})
test('Hebrew year changes on the evening before Rosh Hashanah', () => {
  assert.equal(date('2025-09-22T16:00:00Z').hebrew, '29 Elul 5785')
  assert.equal(date('2025-09-23T00:00:00Z').hebrew, '1 Tishrei 5786')
})
test('handles daylight saving transitions and leap day', () => {
  assert.equal(date('2026-03-08T06:59:59Z').civilISO, '2026-03-08')
  assert.equal(date('2026-03-08T07:00:00Z').civilISO, '2026-03-08')
  assert.equal(date('2026-11-01T05:59:59Z').civilISO, '2026-11-01')
  assert.equal(date('2026-11-01T06:00:00Z').civilISO, '2026-11-01')
  assert.equal(date('2024-02-29T17:00:00Z').hebrew, '20 Adar I 5784')
})
test('rejects invalid clock input', () => assert.throws(() => getCommunityDate(new Date('invalid')), /Invalid/))

const calendar = value => getCommunityCalendar(new Date(value))
test('keeps the same solar times at sunset and through UTC midnight in summer', () => {
  const morning = calendar('2026-06-27T15:00:00Z')
  const evening = calendar('2026-06-28T03:59:59Z')
  assert.notEqual(evening.hebrew, morning.hebrew)
  assert.equal(evening.civilISO, '2026-06-27')
  assert.equal(evening.sunrise, morning.sunrise)
  assert.equal(evening.sunset, morning.sunset)
  assert.equal(new Date(evening.sunrise).toISOString(), '2026-06-27T09:26:15.000Z')
  assert.equal(new Date(evening.sunset).toISOString(), '2026-06-28T00:37:06.000Z')

  const nextDay = calendar('2026-06-28T04:00:00Z')
  assert.equal(nextDay.civilISO, '2026-06-28')
  assert.equal(new Date(nextDay.sunrise).toISOString(), '2026-06-28T09:26:40.000Z')
  assert.equal(new Date(nextDay.sunset).toISOString(), '2026-06-29T00:37:05.000Z')
})

test('uses the New York winter offset and the correct day on the DST transition', () => {
  assert.equal(calendar('2026-01-05T04:59:59Z').civilISO, '2026-01-04')
  const winter = calendar('2026-01-05T05:00:00Z')
  assert.equal(winter.civilISO, '2026-01-05')
  assert.equal(new Date(winter.sunrise).toISOString(), '2026-01-05T12:25:38.000Z')
  assert.equal(new Date(winter.sunset).toISOString(), '2026-01-05T21:42:44.000Z')

  const beforeClockChange = calendar('2026-03-08T06:59:59Z')
  const afterClockChange = calendar('2026-03-08T07:00:00Z')
  assert.deepEqual(beforeClockChange, afterClockChange)
  assert.equal(new Date(afterClockChange.sunrise).toISOString(), '2026-03-08T11:21:56.000Z')
  assert.equal(new Date(afterClockChange.sunset).toISOString(), '2026-03-08T22:57:19.000Z')
})

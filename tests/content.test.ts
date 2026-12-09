import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EVENT } from '../shared/event-config';

/**
 * Confirmed event facts. These are used on the site, the invitation artwork,
 * the pass and the email, so they must not drift.
 */
test('the confirmed event details are exact', () => {
  assert.equal(EVENT.name, 'AAGAAZ 2K26');
  assert.equal(EVENT.dateISO, '2026-12-14');
  assert.equal(EVENT.dateLabel, '14 DECEMBER 2026');
  assert.equal(EVENT.time, '10:30 AM');
  assert.equal(EVENT.venue.hall, 'Engineering Seminar Hall');
  assert.equal(EVENT.venue.place, 'Sapkal Knowledge Hub');
  assert.equal(EVENT.venue.city, 'Nashik');
  assert.deepEqual(
    EVENT.dressCode.map((item) => [item.label, item.value]),
    [
      ['Girls', 'Western'],
      ['Boys', 'Blazer'],
    ],
  );
});

test('the invitation programme is the confirmed four-part preview', () => {
  assert.equal(EVENT.programme.length, 4);
  assert.deepEqual(
    EVENT.programme.map((item) => item.title),
    [
      'A Traditional Welcome',
      "Freshers' Spotlight",
      'Games & Interactive Challenges',
      'Celebrations & Lunch',
    ],
  );
  const text = EVENT.programme
    .map((item) => `${item.title} ${item.detail ?? ''}`)
    .join(' ');
  assert.match(text, /Saraswati Vandana/);
  assert.match(text, /Cake-cutting ceremony followed by lunch/);
  // No invented performance times or slots.
  assert.equal(/\b\d{1,2}:\d{2}\b/.test(text), false);
});

test('the confidential item is absent from every shared event string', () => {
  const text = JSON.stringify(EVENT);
  assert.equal(/mr\.?\s*(and|&)\s*miss/i.test(text), false);
  assert.equal(/miss\s+fresher/i.test(text), false);
  assert.equal(/fresher(s)?'?\s+(contest|pageant|title)/i.test(text), false);
});

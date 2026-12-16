import { describe, expect, it } from 'vitest';
import {
	dayKey,
	formatDay,
	formatSpan,
	formatTimes,
	fromLocalInput,
	toLocalInput,
	zoneLabel
} from './format';
import { byDay } from './timeline';

// A venue's staff enter a slot as the venue's clock reads, wherever they are, and hosts read it the
// same way: before this, a slot typed as 18:00 by someone in California showed as 03:00 on a Berlin
// venue's calendar.
describe('slot times in the calendar’s own zone', () => {
	it('reads what is typed as the calendar’s wall clock, not the reader’s', () => {
		expect(fromLocalInput('2026-12-02T18:00', 'Europe/Berlin')).toBe('2026-12-02T17:00:00.000Z');
		expect(fromLocalInput('2026-07-02T18:00', 'Europe/Berlin')).toBe('2026-07-02T16:00:00.000Z');
	});

	it('gives back what was typed, so changing a slot starts from its own times', () => {
		for (const typed of ['2026-12-02T18:00', '2026-03-29T03:30', '2026-10-25T23:15']) {
			expect(toLocalInput(fromLocalInput(typed, 'Europe/Berlin'), 'Europe/Berlin')).toBe(typed);
		}
	});

	it('says which zone a span is in, once, when it ends the day it starts', () => {
		const span = formatSpan(
			'2026-12-02T17:00:00.000Z',
			'2026-12-02T22:00:00.000Z',
			'Europe/Berlin'
		);
		expect(span).toMatch(/6:00\s?PM to 11:00\s?PM GMT\+1$/);
		expect(span.match(/GMT/g)).toHaveLength(1);
	});

	it('falls back to the reader’s own zone for a calendar without one, or with one Intl does not know', () => {
		expect(fromLocalInput('2026-12-02T18:00', 'Not/AZone')).toBe(
			new Date('2026-12-02T18:00').toISOString()
		);
		expect(fromLocalInput('2026-12-02T18:00')).toBe(new Date('2026-12-02T18:00').toISOString());
	});
});

// A venue's timeline is read in the venue's zone, with the zone said once on the page: a night at
// 23:30 in Berlin is that Berlin day for a reader anywhere, and its times don't each repeat the
// zone.
describe('a timeline in the calendar’s zone', () => {
	it('puts a late night on the venue’s day, not the reader’s or UTC’s', () => {
		// 23:30 in Berlin on 3 December is 22:30 UTC, and still the 3rd in Berlin, though 4 December
		// has begun in Tokyo.
		expect(dayKey('2026-12-03T22:30:00.000Z', 'Europe/Berlin')).toBe('2026-12-03');
		expect(dayKey('2026-12-03T22:30:00.000Z', 'Asia/Tokyo')).toBe('2026-12-04');
	});

	it('gives the times of a span without the zone, and the end’s day when it ends on another', () => {
		const same = formatTimes(
			'2026-12-03T18:00:00.000Z',
			'2026-12-03T22:00:00.000Z',
			'Europe/Berlin'
		);
		expect(same).toMatch(/^7:00\s?PM – 11:00\s?PM$/);
		const late = formatTimes(
			'2026-12-03T22:00:00.000Z',
			'2026-12-04T01:00:00.000Z',
			'Europe/Berlin'
		);
		expect(late).toMatch(/^11:00\s?PM – Fri, Dec 4, 2:00\s?AM$/);
	});

	it('names the zone once, by its place and offset, or says the reader’s own', () => {
		expect(zoneLabel('Europe/Berlin', new Date('2026-12-01T12:00:00Z'))).toBe(
			'Berlin time (GMT+1)'
		);
		expect(zoneLabel('America/New_York', new Date('2026-07-01T12:00:00Z'))).toBe(
			'New York time (EDT)'
		);
		expect(zoneLabel(null)).toBe('your own time zone');
	});

	it('heads a day without the year, unless it is another year', () => {
		const now = new Date('2026-12-01T12:00:00Z');
		expect(formatDay('2026-12-03T18:00:00.000Z', 'Europe/Berlin', now)).toBe('Thu, Dec 3');
		expect(formatDay('2027-01-08T18:00:00.000Z', 'Europe/Berlin', now)).toBe('Fri, Jan 8, 2027');
	});

	it('groups what starts on one day under that day, soonest first', () => {
		const days = byDay(
			[
				{ startsAt: '2026-12-04T18:00:00.000Z', name: 'b' },
				{ startsAt: '2026-12-03T22:30:00.000Z', name: 'late' },
				{ startsAt: '2026-12-03T18:00:00.000Z', name: 'a' }
			],
			'Europe/Berlin',
			new Date('2026-12-01T12:00:00Z')
		);
		expect(days.map((day) => [day.label, day.items.map((item) => item.name)])).toEqual([
			['Thu, Dec 3', ['a', 'late']],
			['Fri, Dec 4', ['b']]
		]);
	});
});

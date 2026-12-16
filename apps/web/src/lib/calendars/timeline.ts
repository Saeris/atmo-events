// A calendar's timeline: whatever has a start (listed events, open slots, a host's own events),
// sorted and grouped by the day it starts on in the calendar's own zone, so a slot at 23:30 in
// Berlin sits under the Berlin day whoever reads it.
import { dayKey, formatDay } from './format';

export interface Day<T> {
	/** `YYYY-MM-DD` in the calendar's zone. */
	key: string;
	/** "Thu, Dec 3". */
	label: string;
	items: T[];
}

export function byDay<T extends { startsAt: string }>(
	items: readonly T[],
	timezone?: string | null,
	now = new Date()
): Day<T>[] {
	const days = new Map<string, Day<T>>();
	const sorted = [...items].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
	for (const item of sorted) {
		const key = dayKey(item.startsAt, timezone);
		let day = days.get(key);
		if (!day) {
			day = { key, label: formatDay(item.startsAt, timezone, now), items: [] };
			days.set(key, day);
		}
		day.items.push(item);
	}
	return [...days.values()];
}

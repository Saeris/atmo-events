// Times as a calendar shows them: in the calendar's own time zone when it names one, so a venue's
// slots read as the venue means them, and in the reader's otherwise. A time shown in the calendar's
// zone says which zone, and a slot is entered in that zone too, so what staff type is what hosts
// read wherever either of them is.

/** A zone `Intl` knows, or undefined to use the reader's own. */
export function zone(timezone: string | null | undefined): string | undefined {
	if (!timezone) return undefined;
	try {
		new Intl.DateTimeFormat('en', { timeZone: timezone });
		return timezone;
	} catch {
		return undefined;
	}
}

const DATE = { year: 'numeric', month: 'short', day: 'numeric' } as const;
const TIME = { hour: 'numeric', minute: '2-digit' } as const;

/** A time, naming the calendar's zone when it is shown in one. */
export function formatWhen(iso: string, timezone?: string | null): string {
	const timeZone = zone(timezone);
	return new Intl.DateTimeFormat(undefined, {
		...DATE,
		...TIME,
		timeZone,
		...(timeZone ? { timeZoneName: 'short' } : {})
	}).format(new Date(iso));
}

/** A span, with its end's date left out when it ends the day it starts. */
export function formatSpan(startsAt: string, endsAt: string, timezone?: string | null): string {
	const timeZone = zone(timezone);
	const day = (iso: string) =>
		new Intl.DateTimeFormat('en-CA', { ...DATE, timeZone }).format(new Date(iso));
	if (day(startsAt) !== day(endsAt)) {
		return `${formatWhen(startsAt, timezone)} to ${formatWhen(endsAt, timezone)}`;
	}
	const start = new Intl.DateTimeFormat(undefined, { ...DATE, ...TIME, timeZone }).format(
		new Date(startsAt)
	);
	const end = new Intl.DateTimeFormat(undefined, {
		...TIME,
		timeZone,
		...(timeZone ? { timeZoneName: 'short' } : {})
	}).format(new Date(endsAt));
	return `${start} to ${end}`;
}

/** How far `timeZone` is ahead of UTC at `ms`, in ms; the reader's own zone when none is given. */
function offsetAt(ms: number, timeZone: string | undefined): number {
	if (!timeZone) return -new Date(ms).getTimezoneOffset() * 60_000;
	const parts = Object.fromEntries(
		new Intl.DateTimeFormat('en-US', {
			timeZone,
			hourCycle: 'h23',
			year: 'numeric',
			month: '2-digit',
			day: '2-digit',
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit'
		})
			.formatToParts(new Date(ms))
			.map((part) => [part.type, part.value])
	);
	const asUtc = Date.UTC(
		Number(parts.year),
		Number(parts.month) - 1,
		Number(parts.day),
		Number(parts.hour),
		Number(parts.minute),
		Number(parts.second)
	);
	return asUtc - Math.floor(ms / 1000) * 1000;
}

/** A value for an `<input type="datetime-local">`: the wall-clock time in the calendar's zone, or
 *  the reader's own without one. */
export function toLocalInput(iso: string, timezone?: string | null): string {
	const ms = new Date(iso).getTime();
	return new Date(ms + offsetAt(ms, zone(timezone))).toISOString().slice(0, 16);
}

/** An `<input type="datetime-local">` value, read as a wall-clock time in the calendar's zone (the
 *  reader's own without one), as an ISO timestamp. */
export function fromLocalInput(value: string, timezone?: string | null): string {
	const timeZone = zone(timezone);
	const wall = Date.parse(`${value}Z`);
	// The zone's offset at the guess, then again at the time that gives, for a guess across a change
	// of offset.
	let ms = wall - offsetAt(wall, timeZone);
	ms = wall - offsetAt(ms, timeZone);
	return new Date(ms).toISOString();
}

/** The day a time falls on in the calendar's zone, `YYYY-MM-DD`, for grouping a timeline by day. */
export function dayKey(iso: string, timezone?: string | null): string {
	return new Intl.DateTimeFormat('en-CA', {
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		timeZone: zone(timezone)
	}).format(new Date(iso));
}

/** A day as a timeline heads it, "Thu, Dec 3", with the year only when it isn't this one. */
export function formatDay(iso: string, timezone?: string | null, now = new Date()): string {
	const timeZone = zone(timezone);
	const year = (date: Date) =>
		new Intl.DateTimeFormat('en-CA', { year: 'numeric', timeZone }).format(date);
	return new Intl.DateTimeFormat(undefined, {
		weekday: 'short',
		month: 'short',
		day: 'numeric',
		...(year(new Date(iso)) !== year(now) ? { year: 'numeric' } : {}),
		timeZone
	}).format(new Date(iso));
}

/** The times of a span within its day, "7:00 PM – 11:00 PM", or with the end's day when it ends on
 *  another. The zone is said once on the page, so not here. */
export function formatTimes(
	startsAt: string,
	endsAt: string | null | undefined,
	timezone?: string | null
): string {
	const timeZone = zone(timezone);
	const clock = (iso: string) =>
		new Intl.DateTimeFormat(undefined, { ...TIME, timeZone }).format(new Date(iso));
	if (!endsAt) return clock(startsAt);
	const end =
		dayKey(startsAt, timezone) === dayKey(endsAt, timezone)
			? clock(endsAt)
			: `${formatDay(endsAt, timezone)}, ${clock(endsAt)}`;
	return `${clock(startsAt)} – ${end}`;
}

/** Which zone a page's times are in, in words: "Berlin time (GMT+1)", or the reader's own without a
 *  zone `Intl` knows. */
export function zoneLabel(timezone?: string | null, at = new Date()): string {
	const timeZone = zone(timezone);
	if (!timeZone) return 'your own time zone';
	const place = timeZone.split('/').at(-1)!.replaceAll('_', ' ');
	const offset = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'short' })
		.formatToParts(at)
		.find((part) => part.type === 'timeZoneName')?.value;
	return offset && offset !== place ? `${place} time (${offset})` : `${place} time`;
}

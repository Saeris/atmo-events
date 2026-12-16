import { describe, expect, it } from 'vitest';
import {
	changedSinceListed,
	countsInInbox,
	decideAcceptSeries,
	decideAcceptSubmission,
	decideChangeStanding,
	decideCreateCalendar,
	decideDeclineSubmission,
	decideDeleteCalendar,
	decideEditCalendar,
	decideListEvent,
	decideNote,
	decideSlotChange,
	decideSubmission,
	decideSubmitEvent,
	decideSubmitter,
	decideUnlist,
	decideWithdrawSubmission,
	declinedSubmissions,
	fits,
	groupSeries,
	holderOf,
	inboxReaders,
	isShown,
	viewOf,
	type CalendarState,
	type NewSubmissionInput
} from './calendars';
import {
	EVENT_CANCELLED,
	SLOT_CLOSED,
	SUBMISSIONS_CLOSED,
	SUBMISSIONS_OPEN,
	UNLISTED
} from './records';
import {
	accepted,
	AGENT,
	BAR,
	calendar,
	ELSEWHERE,
	event,
	GROUP,
	HOST,
	HOST_2,
	listing,
	MAIN,
	NOW,
	OUTSIDER,
	OWNER,
	PATIO,
	PROMOTER,
	PROMOTER_MEMBER,
	slot,
	STAFF,
	standing,
	STANDING,
	stateOf,
	submission,
	uri,
	VENUE
} from './testing';

const empty: CalendarState = stateOf();

const input = (overrides: Partial<NewSubmissionInput> = {}): NewSubmissionInput => ({
	submission: submission(HOST),
	slot: slot(),
	event: event(HOST),
	state: empty,
	now: NOW,
	submitted: [],
	...overrides
});

/** A submission with no slot, which asks only to be listed. */
const plain = (author: string, overrides: Partial<NewSubmissionInput> = {}): NewSubmissionInput =>
	input({
		submission: submission(author, null),
		slot: undefined,
		event: event(author),
		...overrides
	});

const codeOf = (decision: { ok: boolean; code?: string }) => (decision.ok ? 'ok' : decision.code);

describe('a submission for an open slot', () => {
	it('is taken for staff to decide: no submitter, however trusted, is listed without them', () => {
		expect(decideSubmission(GROUP, input())).toEqual({ ok: true });
		expect(
			decideSubmission(GROUP, input({ submission: submission(PROMOTER), event: event(PROMOTER) }))
		).toEqual({ ok: true });
	});

	it.each([
		['slotClosed', { slot: slot({ status: SLOT_CLOSED }) }],
		// A slot that has begun can't be planned for, and taking it would rewrite the past.
		['slotPast', { now: new Date('2026-12-04T18:00:00.000Z') }],
		['doesNotFit', { event: event(HOST, { endsAt: '2026-12-04T23:30:00.000Z' }) }],
		['doesNotFit', { event: event(HOST, { startsAt: '2026-12-04T17:59:00.000Z' }) }],
		// Without an end, nobody can tell whether it overruns the slot into the next one.
		['doesNotFit', { event: event(HOST, { endsAt: undefined }) }],
		['eventCancelled', { event: event(HOST, { status: EVENT_CANCELLED }) }],
		['eventMissing', { event: null }],
		['wrongSlot', { slot: slot({}, 'saturday') }],
		// The slot was deleted after the submission named it.
		['slotMissing', { slot: null }]
	] as const)('is refused as %s', (code, overrides) => {
		const decision = decideSubmission(GROUP, input(overrides));

		expect(codeOf(decision)).toBe(code);
	});

	it('fits when the event fills the slot exactly, since the bounds are inclusive', () => {
		const exact = event(HOST, {
			startsAt: '2026-12-04T18:00:00.000Z',
			endsAt: '2026-12-04T23:00:00.000Z'
		});

		expect(codeOf(decideSubmission(GROUP, input({ event: exact })))).toBe('ok');
	});

	it("can't hold someone else's event, so a host can't book a slot for an event they don't run", () => {
		const others = submission(HOST, slot(), event(HOST_2));

		expect(
			codeOf(decideSubmission(GROUP, input({ submission: others, event: event(HOST_2) })))
		).toBe('notYourEvent');
	});

	it("can't hold someone else's event for a booking agent either, so no event is listed without its author's own record", () => {
		const forHost = submission(AGENT, slot(), event(HOST));

		expect(
			codeOf(decideSubmission(GROUP, input({ submission: forHost, event: event(HOST) })))
		).toBe('notYourEvent');
		// The agent authors the event themselves instead.
		expect(
			codeOf(decideSubmission(GROUP, input({ submission: submission(AGENT), event: event(AGENT) })))
		).toBe('ok');
	});

	it("is refused on another venue's calendar, however much the submitter may do here", () => {
		const theirs = {
			uri: 'at://did:plc:elsewhere/community.lexicon.calendar.slot/friday',
			value: { ...slot().value, calendar: ELSEWHERE }
		};

		expect(
			codeOf(
				decideSubmission(
					GROUP,
					input({ slot: theirs, submission: submission(PROMOTER, theirs), event: event(PROMOTER) })
				)
			)
		).toBe('notThisGroup');
	});

	it('is refused on a calendar the host has no standing on, since standing given for one calendar is for that one only', () => {
		const patio = slot({ calendar: PATIO }, 'patio-friday');

		expect(
			codeOf(
				decideSubmission(
					GROUP,
					input({
						slot: patio,
						submission: submission(HOST, patio),
						state: stateOf({ calendar: calendar({}, 'patio') })
					})
				)
			)
		).toBe('cannotSubmit');
	});

	it("is refused when the slot isn't on the calendar it was submitted to, so a host allowed on one calendar can't take another's slots", () => {
		const patio = slot({ calendar: PATIO }, 'patio-friday');
		const toMain = {
			...submission(HOST, patio),
			value: { ...submission(HOST, patio).value, calendar: MAIN }
		};

		expect(codeOf(decideSubmission(GROUP, input({ slot: patio, submission: toMain })))).toBe(
			'slotNotInCalendar'
		);
	});
});

describe('a submission without a slot', () => {
	it("needs only the calendar's consent and the author's own event, not a free or open slot", () => {
		expect(codeOf(decideSubmission(GROUP, plain(HOST)))).toBe('ok');
		expect(codeOf(decideSubmission(GROUP, plain(PROMOTER)))).toBe('ok');
		// No slot is checked, so the time of a slot it never named can't refuse it.
		expect(
			codeOf(decideSubmission(GROUP, plain(HOST, { event: event(HOST, { endsAt: undefined }) })))
		).toBe('ok');
	});

	it('is refused to someone the calendar takes no submissions from', () => {
		const toPatio = {
			...submission(HOST, null),
			value: { ...submission(HOST, null).value, calendar: PATIO }
		};

		expect(
			codeOf(
				decideSubmission(
					GROUP,
					plain(HOST, { submission: toPatio, state: stateOf({ calendar: calendar({}, 'patio') }) })
				)
			)
		).toBe('cannotSubmit');
	});

	it("is refused with someone else's event", () => {
		expect(
			codeOf(
				decideSubmission(
					GROUP,
					plain(HOST, { submission: submission(HOST, null, event(HOST_2)), event: event(HOST_2) })
				)
			)
		).toBe('notYourEvent');
	});

	it('is taken for an event already on the calendar as a request to change its listing, which accepting updates rather than listing the event twice', () => {
		const listed = listing({ event: event(HOST).uri }, event(HOST));
		const state = stateOf({ listings: [listed] });

		expect(codeOf(decideSubmission(GROUP, plain(HOST, { state })))).toBe('ok');
		expect(decideAcceptSubmission(GROUP, STAFF, plain(HOST, { state }))).toEqual({
			ok: true,
			updates: listed.uri
		});
	});

	it('is refused for an event that no longer exists', () => {
		expect(codeOf(decideSubmission(GROUP, plain(HOST, { event: null })))).toBe('eventMissing');
	});
});

describe('who may submit', () => {
	/** Whether `account` may submit its own event to the main calendar as `theState` has it. */
	const may = (account: string, theState: CalendarState = empty) =>
		codeOf(decideSubmission(GROUP, plain(account, { state: theState })));
	const withPolicy = (submissions: string | undefined) =>
		stateOf({ calendar: calendar({ submissions }) });

	it('is any account at all when the calendar is open, a person or a group, with or without standing', () => {
		for (const account of [HOST, HOST_2, OUTSIDER, PROMOTER]) {
			expect(may(account, withPolicy(SUBMISSIONS_OPEN)), account).toBe('ok');
		}
	});

	it('is only accounts the owner gave standing when it takes submissions from them only, so a venue chooses who asks without making them members', () => {
		expect(may(HOST)).toBe('ok');
		// The Night Shift's standing is for every calendar the Hop Yard has.
		expect(may(PROMOTER)).toBe('ok');
		expect(may(HOST_2)).toBe('cannotSubmit');
		expect(may(OUTSIDER)).toBe('cannotSubmit');
	});

	it('counts standing only from the owner, so nobody gives themselves or anyone else standing at a venue', () => {
		const selfMade = {
			...standing(HOST_2),
			uri: uri(HOST_2, 'community.lexicon.calendar.standing', 's')
		};
		const otherVenues = {
			...standing(HOST_2),
			uri: uri('did:plc:elsewhere', 'community.lexicon.calendar.standing', 's')
		};

		expect(may(HOST_2, stateOf({ standing: [...STANDING, selfMade, otherVenues] }))).toBe(
			'cannotSubmit'
		);
	});

	it('is nobody when the calendar is closed, or says something this package does not know, or nothing at all', () => {
		for (const policy of [
			SUBMISSIONS_CLOSED,
			'community.lexicon.calendar.calendar#members',
			undefined
		]) {
			expect(may(HOST, withPolicy(policy)), policy).toBe('submissionsClosed');
		}
	});

	it("gives the owner's own members nothing for being members: staff list events directly instead", () => {
		for (const member of [VENUE, OWNER, STAFF, BAR]) {
			expect(may(member), member).toBe('cannotSubmit');
		}
		expect(
			codeOf(
				decideListEvent(GROUP, STAFF, {
					calendar: MAIN,
					event: event(STAFF),
					state: empty,
					now: NOW
				})
			)
		).toBe('ok');
	});

	it("refuses an account the owner blocked, even with standing or on an open calendar, in the words it gives an account without standing, so the block isn't announced as one", () => {
		const blocked = (theState: CalendarState) => ({ ...theState, blocked: [HOST, PROMOTER] });

		expect(may(HOST, blocked(empty))).toBe('cannotSubmit');
		expect(may(PROMOTER, blocked(withPolicy(SUBMISSIONS_OPEN)))).toBe('cannotSubmit');
		expect(decideSubmitter(HOST, blocked(empty))).toEqual(decideSubmitter(HOST_2, empty));
	});

	it("takes a group's submission as the group's: the promoter submits its own event as itself, and its members can't put its events forward as theirs", () => {
		expect(
			codeOf(
				decideSubmission(
					GROUP,
					plain(PROMOTER_MEMBER, {
						submission: submission(PROMOTER_MEMBER, null, event(PROMOTER)),
						event: event(PROMOTER),
						state: withPolicy(SUBMISSIONS_OPEN)
					})
				)
			)
		).toBe('notYourEvent');
		// Nor does belonging to a group with standing give its members any.
		expect(may(PROMOTER_MEMBER)).toBe('cannotSubmit');
	});

	it("is checked again when staff accept, so an account whose standing was withdrawn since isn't listed", () => {
		const withdrawn = stateOf({
			standing: STANDING.filter((given) => given.value.subject !== HOST)
		});

		expect(codeOf(decideAcceptSubmission(GROUP, STAFF, plain(HOST, { state: withdrawn })))).toBe(
			'cannotSubmit'
		);
	});

	it("refuses a state read for another calendar, so one calendar is never judged by another's policy", () => {
		const open = stateOf({ calendar: calendar({ submissions: SUBMISSIONS_OPEN }, 'patio') });

		expect(may(HOST_2, open)).toBe('wrongCalendar');
	});
});

describe('giving an account standing', () => {
	const give = (actor: string, onCalendar: string | null) =>
		codeOf(decideChangeStanding(GROUP, actor, standing(HOST_2, onCalendar).value));

	it("is for whoever answers a calendar's submissions, on that calendar", () => {
		expect(give(STAFF, MAIN)).toBe('ok');
		expect(give(STAFF, PATIO)).toBe('cannotManageListings');
		expect(give(BAR, MAIN)).toBe('cannotManageListings');
		expect(give(HOST, MAIN)).toBe('cannotManageListings');
	});

	it('is for every calendar only for someone who answers submissions on every calendar, since it reaches calendars made later too', () => {
		expect(give(STAFF, null)).toBe('cannotManageListings');
		expect(give(OWNER, null)).toBe('ok');
		expect(give(VENUE, null)).toBe('ok');
	});

	it("never names another owner's calendar", () => {
		expect(give(OWNER, ELSEWHERE)).toBe('notThisGroup');
	});
});

describe('submitting an event again to the same calendar', () => {
	/** HOST's earlier request for Friday, still in their repo; the new one asks only to be listed. */
	const earlier = submission(HOST);
	const again = (overrides: Partial<NewSubmissionInput> = {}) =>
		codeOf(decideSubmission(GROUP, plain(HOST, { submitted: [earlier], ...overrides })));

	it('is refused while an earlier request for it there waits, so staff never weigh one event twice, whatever slot it asks for', () => {
		expect(again()).toBe('alreadyWaiting');
		expect(
			codeOf(
				decideSubmission(
					GROUP,
					input({
						submission: { ...earlier, uri: earlier.uri.replace('sub-friday', 'sub-again') },
						submitted: [earlier]
					})
				)
			)
		).toBe('alreadyWaiting');
	});

	it('is refused for a declined one in just the same words, since the owner may keep its declines to itself and a different answer would announce one', () => {
		const waiting = decideSubmission(GROUP, plain(HOST, { submitted: [earlier] }));
		const declined = decideSubmission(
			GROUP,
			plain(HOST, {
				submitted: [earlier],
				state: stateOf({ listings: [], declined: [earlier.uri] })
			})
		);

		expect(declined).toEqual(waiting);
	});

	it("is allowed once the earlier one is withdrawn, which deletes it from the host's repo", () => {
		expect(again({ submitted: [] })).toBe('ok');
	});

	it('is allowed once staff took the listing that answered it off the calendar, as the host is told they may', () => {
		const off = {
			...accepted(earlier, event(HOST)),
			value: { ...accepted(earlier, event(HOST)).value, status: UNLISTED }
		};

		expect(again({ state: stateOf({ listings: [off] }) })).toBe('ok');
	});

	it('is taken while that listing is still on the calendar, as a move, since the listing answered the earlier one', () => {
		expect(again({ state: stateOf({ listings: [accepted(earlier, event(HOST))] }) })).toBe('ok');
	});

	it("doesn't stop the same event going to another calendar, or the host's other events going to this one", () => {
		expect(
			decideSubmitEvent({
				calendar: PATIO,
				event: event(HOST).uri,
				submitted: [earlier],
				state: empty
			}).ok
		).toBe(true);
		const other = { ...event(HOST), uri: event(HOST).uri.replace('/gig', '/other') };
		expect(again({ submission: submission(HOST, null, other), event: other })).toBe('ok');
	});
});

describe('two submissions for one slot', () => {
	const first = submission(PROMOTER);
	const second = submission(AGENT);
	const afterFirst = stateOf({ listings: [accepted(first, event(PROMOTER))] });

	it('lets only the first be accepted: the slot is held once a listing names it', () => {
		expect(
			codeOf(decideSubmission(GROUP, input({ submission: first, event: event(PROMOTER) })))
		).toBe('ok');
		expect(
			codeOf(
				decideSubmission(
					GROUP,
					input({ submission: second, event: event(AGENT), state: afterFirst })
				)
			)
		).toBe('slotTaken');
		expect(
			codeOf(
				decideAcceptSubmission(GROUP, STAFF, {
					...input({ submission: second, event: event(AGENT), state: afterFirst })
				})
			)
		).toBe('slotTaken');
	});

	it('never accepts the same submission twice, which would write a second listing', () => {
		expect(
			codeOf(
				decideAcceptSubmission(
					GROUP,
					STAFF,
					input({ submission: first, event: event(PROMOTER), state: afterFirst })
				)
			)
		).toBe('alreadyAnswered');
	});

	it('never accepts a submission staff declined, though it still meets every other rule', () => {
		// The decline is the application's own state, never a public listing.
		const declined: CalendarState = stateOf({ listings: [], declined: [first.uri] });

		expect(
			codeOf(
				decideSubmission(
					GROUP,
					input({ submission: first, event: event(PROMOTER), state: declined })
				)
			)
		).toBe('alreadyAnswered');
		expect(
			codeOf(
				decideAcceptSubmission(
					GROUP,
					STAFF,
					input({ submission: first, event: event(PROMOTER), state: declined })
				)
			)
		).toBe('alreadyAnswered');
		expect(
			codeOf(decideDeclineSubmission(GROUP, STAFF, { submission: first, state: declined }))
		).toBe('alreadyAnswered');
	});

	it('frees the slot once the listed event is deleted, so it can be submitted for again', () => {
		const gone = stateOf({ listings: [accepted(first, null)] });

		expect(holderOf(gone, slot().uri)).toBeUndefined();
		expect(
			codeOf(
				decideSubmission(GROUP, input({ submission: second, event: event(AGENT), state: gone }))
			)
		).toBe('ok');
	});

	it('keeps the slot held when the host moves their event out of it, until staff sort it out', () => {
		const moved = event(PROMOTER, {
			startsAt: '2026-12-05T19:00:00.000Z',
			endsAt: '2026-12-05T22:00:00.000Z'
		});
		const state = stateOf({ listings: [accepted(first, moved)] });

		expect(
			codeOf(decideSubmission(GROUP, input({ submission: second, event: event(AGENT), state })))
		).toBe('slotTaken');
	});

	it('lets one event be on the calendar only once: asking for a second slot moves it, and accepting updates its one listing', () => {
		// A second slot on the same evening, perhaps another room.
		const saturday = slot({}, 'saturday');
		const sameEvent = submission(HOST, saturday);
		const listed = accepted(submission(HOST), event(HOST));
		const state = stateOf({ listings: [listed], slots: [slot(), saturday] });

		expect(
			decideAcceptSubmission(GROUP, STAFF, input({ submission: sameEvent, slot: saturday, state }))
		).toEqual({ ok: true, updates: listed.uri });
	});
});

describe('moving a listed event', () => {
	// The singer's gig was accepted into Friday's slot; they move it to Saturday and ask for Saturday's slot.
	const saturday = slot(
		{ startsAt: '2026-12-05T18:00:00.000Z', endsAt: '2026-12-05T23:00:00.000Z' },
		'saturday'
	);
	const original = submission(HOST);
	const moved = event(HOST, {
		startsAt: '2026-12-05T19:00:00.000Z',
		endsAt: '2026-12-05T22:00:00.000Z'
	});
	const move = submission(HOST, saturday, moved);
	const listed = accepted(original, moved);
	const waiting = (overrides: Partial<CalendarState> = {}) =>
		stateOf({ listings: [listed], slots: [slot(), saturday], submissions: [move], ...overrides });
	const moving = (theState: CalendarState) =>
		input({
			submission: move,
			slot: saturday,
			event: moved,
			state: theState,
			submitted: [original]
		});

	it('is asked with a new submission for the same event, which the earlier, answered one does not block', () => {
		expect(
			decideSubmitEvent({
				calendar: MAIN,
				event: moved.uri,
				submitted: [original],
				state: waiting({ submissions: [] })
			}).ok
		).toBe(true);
		expect(codeOf(decideSubmission(GROUP, moving(waiting({ submissions: [] }))))).toBe('ok');
	});

	it('shows the event as moveRequested while it waits: hidden at a time nobody agreed to, and still holding its old slot', () => {
		const state = waiting();

		expect(viewOf(listed, state)).toBe('moveRequested');
		expect(isShown(listed, state)).toBe(false);
		expect(holderOf(state, slot().uri)?.uri).toBe(listed.uri);
		expect(
			codeOf(
				decideSubmission(
					GROUP,
					input({ submission: submission(AGENT), event: event(AGENT), state })
				)
			)
		).toBe('slotTaken');
	});

	it('is accepted by updating the listing it already has, never by writing a second one', () => {
		expect(decideAcceptSubmission(GROUP, STAFF, moving(waiting()))).toEqual({
			ok: true,
			updates: listed.uri
		});
		// A first submission has no listing to update.
		expect(decideAcceptSubmission(GROUP, STAFF, input())).toEqual({ ok: true });
	});

	it('once accepted, shows the event at its new time and counts the earlier submission as answered, so nothing waits twice', () => {
		const updated = {
			...listed,
			value: { ...listed.value, slot: saturday.uri, submission: move.uri }
		};
		const state = waiting({ listings: [updated] });

		expect(viewOf(updated, state)).toBe('listed');
		expect(codeOf(decideDeclineSubmission(GROUP, STAFF, { submission: original, state }))).toBe(
			'alreadyAnswered'
		);
		expect(
			decideSubmitEvent({ calendar: MAIN, event: moved.uri, submitted: [original, move], state }).ok
		).toBe(true);
		// Friday is free again.
		expect(holderOf(state, slot().uri)).toBeUndefined();
	});

	it('leaves the event out of its slot if staff decline, or the host withdraws, until the host moves it back or staff unlist it', () => {
		expect(viewOf(listed, waiting({ declined: [move.uri] }))).toBe('outOfSlot');
		expect(viewOf(listed, waiting({ submissions: [] }))).toBe('outOfSlot');
	});

	it('is refused for a slot another event holds, like any submission', () => {
		const agents = accepted(
			submission(AGENT, saturday, event(AGENT, { startsAt: moved.startsAt, endsAt: moved.endsAt })),
			event(AGENT, { startsAt: moved.startsAt, endsAt: moved.endsAt }),
			'l2'
		);

		expect(codeOf(decideSubmission(GROUP, moving(waiting({ listings: [listed, agents] }))))).toBe(
			'slotTaken'
		);
	});

	it('may ask for the slot the event already holds, after moving it back, since it holds that slot itself', () => {
		const back = submission(HOST, slot(), event(HOST));
		const again = { ...back, uri: back.uri.replace('sub-friday', 'sub-friday-again') };

		expect(
			decideAcceptSubmission(
				GROUP,
				STAFF,
				input({ submission: again, event: event(HOST), state: waiting({ submissions: [] }) })
			)
		).toEqual({ ok: true, updates: listed.uri });
	});

	it("never collides with the event's own old time on an exclusive calendar", () => {
		const late = slot(
			{ startsAt: '2026-12-04T21:00:00.000Z', endsAt: '2026-12-05T02:00:00.000Z' },
			'friday-late'
		);
		const later = event(HOST, {
			startsAt: '2026-12-04T21:30:00.000Z',
			endsAt: '2026-12-05T01:00:00.000Z'
		});
		const state = stateOf({
			calendar: calendar({ exclusive: true }),
			listings: [accepted(original, later)],
			slots: [slot(), late]
		});

		expect(
			codeOf(
				decideAcceptSubmission(
					GROUP,
					STAFF,
					input({ submission: submission(HOST, late, later), slot: late, event: later, state })
				)
			)
		).toBe('ok');
	});

	it('still waits one request at a time: a second move while the first waits is refused', () => {
		const another = { ...move, uri: move.uri.replace('sub-saturday', 'sub-saturday-2') };

		expect(
			codeOf(
				decideSubmission(GROUP, {
					...moving(waiting()),
					submission: another,
					submitted: [original, move]
				})
			)
		).toBe('alreadyWaiting');
	});
});

describe('a listing without a slot', () => {
	// The singer's gig was listed without a slot, 19:00 to 22:00 on Friday, and the listing records that time: the time the owner agreed to.
	const confirmed = { startsAt: event(HOST).startsAt, endsAt: event(HOST).endsAt };
	const gigAt = (times: { startsAt: string; endsAt: string }) => event(HOST, times);
	const listedAt = (theEvent = event(HOST), rkey = '3kaaaaaaaaa22') =>
		listing({ event: theEvent.uri, ...confirmed }, theEvent, rkey);
	const saturday = { startsAt: '2026-12-05T19:00:00.000Z', endsAt: '2026-12-05T22:00:00.000Z' };
	const again = submission(HOST, null, gigAt(saturday));

	it('stays on the calendar while its event keeps within the time it was listed at', () => {
		const shorter = gigAt({
			startsAt: '2026-12-04T19:30:00.000Z',
			endsAt: '2026-12-04T21:00:00.000Z'
		});

		expect(viewOf(listedAt(), stateOf({ listings: [listedAt()] }))).toBe('listed');
		expect(viewOf(listedAt(shorter), stateOf({ listings: [listedAt(shorter)] }))).toBe('listed');
	});

	it('is hidden once its author moves the event outside that time, since the owner never agreed to the new one, until a move is asked and accepted, or it is moved back', () => {
		const moved = listedAt(gigAt(saturday));

		expect(viewOf(moved, stateOf({ listings: [moved] }))).toBe('outOfTime');
		expect(isShown(moved, stateOf({ listings: [moved] }))).toBe(false);
		// Asking to move it, with a new submission and no slot, waits for staff, hidden all the while.
		const asking = stateOf({ listings: [moved], submissions: [again] });
		expect(viewOf(moved, asking)).toBe('moveRequested');
		expect(
			decideAcceptSubmission(
				GROUP,
				STAFF,
				plain(HOST, { submission: again, event: gigAt(saturday), state: asking })
			)
		).toEqual({ ok: true, updates: moved.uri });
		// Declined, it is out of its time again; moved back, it shows once more.
		expect(
			viewOf(moved, stateOf({ listings: [moved], submissions: [again], declined: [again.uri] }))
		).toBe('outOfTime');
		expect(viewOf(listedAt(), stateOf({ listings: [listedAt()], submissions: [again] }))).toBe(
			'listed'
		);
	});

	it('on an exclusive calendar, keeps the time it was listed at taken while its event is elsewhere, and never lets the moved event hide one listed after it', () => {
		// The agent's act was listed later, 22:00 to 23:00; the singer then edits the gig onto the act's time.
		const act = event(AGENT, {
			startsAt: '2026-12-04T22:00:00.000Z',
			endsAt: '2026-12-04T23:00:00.000Z'
		});
		const theirs = listing(
			{ event: act.uri, startsAt: act.startsAt, endsAt: act.endsAt },
			act,
			'3kbbbbbbbbb22'
		);
		const nudged = listedAt(gigAt({ startsAt: act.startsAt!, endsAt: act.endsAt! }));
		const state = stateOf({ calendar: calendar({ exclusive: true }), listings: [nudged, theirs] });

		expect(viewOf(theirs, state)).toBe('listed');
		expect(viewOf(nudged, state)).toBe('outOfTime');
		// The gig's own time stays taken, so nobody else is listed into it meanwhile.
		const intoOldTime = event(OUTSIDER, {
			startsAt: '2026-12-04T19:30:00.000Z',
			endsAt: '2026-12-04T20:30:00.000Z'
		});
		expect(
			codeOf(decideListEvent(GROUP, STAFF, { calendar: MAIN, event: intoOldTime, state, now: NOW }))
		).toBe('timeTaken');
		// And the move onto the act's time is refused when staff answer it.
		const onto = submission(HOST, null, nudged.event!);
		expect(
			codeOf(
				decideAcceptSubmission(
					GROUP,
					STAFF,
					plain(HOST, {
						submission: onto,
						event: nudged.event,
						state: { ...state, submissions: [onto] }
					})
				)
			)
		).toBe('timeTaken');
	});
});

describe('a series of submissions made together', () => {
	// The agent books a run of three Fridays at once, each a real event with its own submission.
	const SERIES = '3jzfcijpj2z2a';
	const friday = (week: number, rkey: string) => {
		const day = 4 + 7 * week;
		const theSlot = slot(
			{
				startsAt: `2026-12-${String(day).padStart(2, '0')}T18:00:00.000Z`,
				endsAt: `2026-12-${String(day).padStart(2, '0')}T23:00:00.000Z`
			},
			week === 0 ? 'friday' : `friday-${week}`
		);
		const theEvent = {
			...event(AGENT, {
				startsAt: theSlot.value.startsAt.replace('T18', 'T19'),
				endsAt: theSlot.value.endsAt.replace('T23', 'T22')
			}),
			uri: uri(AGENT, 'community.lexicon.calendar.event', `gig-${week}`)
		};
		const made = submission(AGENT, theSlot, theEvent);

		return {
			submission: {
				uri: uri(AGENT, 'community.lexicon.calendar.submission', rkey),
				value: { ...made.value, series: SERIES }
			},
			slot: theSlot,
			event: theEvent
		};
	};
	const run = [friday(0, '3kaa'), friday(1, '3kab'), friday(2, '3kac')];
	const theState = stateOf({ slots: run.map((item) => item.slot) });
	const answers = (items: typeof run, state = theState) =>
		decideAcceptSeries(GROUP, STAFF, { items, state, now: NOW }).map(codeOf);

	it('are grouped by their author and series, each group in the order it was made, and anything else alone, groups in the order they began', () => {
		const loose = submission(AGENT, null);
		const someoneElses = {
			...submission(HOST),
			value: { ...submission(HOST).value, series: SERIES }
		};
		const [third, first, second] = [run[2], run[0], run[1]].map((item) => item?.submission);

		expect(groupSeries([third!, loose, someoneElses, first!, second!])).toEqual([
			[first, second, third],
			[someoneElses],
			[loose]
		]);
	});

	it('are answered in order against a state that advances with each acceptance, so staff accept a whole run at once', () => {
		expect(answers(run)).toEqual(['ok', 'ok', 'ok']);
	});

	it('never give two events in one series the same slot', () => {
		const twice = [
			run[0]!,
			{
				...run[1]!,
				slot: run[0]!.slot,
				submission: {
					...run[1]!.submission,
					value: { ...run[1]!.submission.value, slot: run[0]!.slot.uri }
				},
				event: { ...run[1]!.event, startsAt: run[0]!.event.startsAt, endsAt: run[0]!.event.endsAt }
			}
		];

		expect(answers(twice)).toEqual(['ok', 'slotTaken']);
	});

	it('never let two events in one series overlap on an exclusive calendar, slots or none', () => {
		const plainRun = run.slice(0, 2).map((item) => ({
			submission: { ...item.submission, value: { ...item.submission.value, slot: undefined } },
			event: { ...item.event, startsAt: run[0]!.event.startsAt, endsAt: run[0]!.event.endsAt }
		}));
		const exclusive = stateOf({ calendar: calendar({ exclusive: true }) });

		expect(answers(plainRun as typeof run, exclusive)).toEqual(['ok', 'timeTaken']);
		expect(answers(plainRun as typeof run)).toEqual(['ok', 'ok']);
	});

	it('let staff accept some and not others: they answer only those they accept, and decline the rest one by one', () => {
		expect(answers([run[0]!, run[2]!])).toEqual(['ok', 'ok']);
		expect(
			codeOf(
				decideDeclineSubmission(GROUP, STAFF, { submission: run[1]!.submission, state: theState })
			)
		).toBe('ok');
	});

	it('take nothing from later answers for an earlier one that is refused', () => {
		const tooLong = { ...run[0]!, event: { ...run[0]!.event, endsAt: '2026-12-05T01:00:00.000Z' } };
		const sameSlot = {
			...run[1]!,
			slot: run[0]!.slot,
			submission: {
				...run[1]!.submission,
				value: { ...run[1]!.submission.value, slot: run[0]!.slot.uri }
			},
			event: { ...run[1]!.event, startsAt: run[0]!.event.startsAt, endsAt: run[0]!.event.endsAt }
		};

		expect(answers([tooLong, sameSlot])).toEqual(['doesNotFit', 'ok']);
	});

	it('free a slot a move in the series leaves, for a later answer in the same series', () => {
		// The agent's first gig was listed in the second Friday; the series moves it to the first and puts a new gig in the second.
		const listed = accepted(
			{
				...run[0]!.submission,
				uri: uri(AGENT, 'community.lexicon.calendar.submission', '3jaa'),
				value: { ...run[0]!.submission.value, slot: run[1]!.slot.uri }
			},
			run[0]!.event
		);
		const state = stateOf({ slots: theState.slots, listings: [listed] });

		expect(answers([run[0]!, run[1]!], state)).toEqual(['ok', 'ok']);
		expect(decideAcceptSeries(GROUP, STAFF, { items: [run[0]!], state, now: NOW })).toEqual([
			{ ok: true, updates: listed.uri }
		]);
	});
});

describe('two listings naming one slot', () => {
	// As two apps writing at once could leave them. Record keys are TIDs, so the lower was written first.
	const earlier = accepted(submission(PROMOTER), event(PROMOTER), '3kaaaaaaaaa22');
	const later = accepted(submission(HOST_2), event(HOST_2), '3kbbbbbbbbb22');

	it('give the slot to the lower record key, whichever order a reader sees them in', () => {
		expect(holderOf(stateOf({ listings: [earlier, later] }), slot().uri)?.uri).toBe(earlier.uri);
		expect(holderOf(stateOf({ listings: [later, earlier] }), slot().uri)?.uri).toBe(earlier.uri);
	});

	it('show only the holder on the public calendar, so no reader shows two events in one slot', () => {
		const state = stateOf({ listings: [later, earlier] });

		expect(viewOf(earlier, state)).toBe('listed');
		expect(viewOf(later, state)).toBe('slotHeldByAnother');
		expect(isShown(later, state)).toBe(false);
	});

	it('break a tie of record keys by the whole URI, so every reader names one holder and shows only it, whatever order it read them in', () => {
		const sameKey = { ...later, uri: earlier.uri.replace('.listing/', '.listings/') };

		for (const listings of [
			[earlier, sameKey],
			[sameKey, earlier]
		]) {
			const state = stateOf({ listings });

			expect(holderOf(state, slot().uri)?.uri).toBe(earlier.uri);
			expect([viewOf(earlier, state), viewOf(sameKey, state)]).toEqual([
				'listed',
				'slotHeldByAnother'
			]);
		}
	});

	it('ignore a listing whose URI names no record, which has no key to be ordered by and would otherwise come first', () => {
		for (const broken of [
			uri(VENUE, 'community.lexicon.calendar.listing', 'bad key'),
			`at://${VENUE}/community.lexicon.calendar.listing`
		]) {
			const state = stateOf({ listings: [later, { ...earlier, uri: broken }] });

			expect(holderOf(state, slot().uri)?.uri).toBe(later.uri);
			expect(viewOf(later, state)).toBe('listed');
		}
	});

	it("pass the slot to the other once the holder's event is deleted", () => {
		const state = stateOf({ listings: [{ ...earlier, event: null }, later] });

		expect(holderOf(state, slot().uri)?.uri).toBe(later.uri);
		expect(viewOf(later, state)).toBe('listed');
	});
});

describe('a time without an offset', () => {
	// The lexicons' `datetime` format requires an offset. A time without one would be read in the server's own time zone, so one event would fit a slot on one server and not on another; it counts as no time at all, wherever the rules run.
	const local = event(HOST, { startsAt: '2026-12-04T12:00:00', endsAt: '2026-12-04T13:00:00' });
	/** Three days wide, so the event would fit it in any time zone. */
	const wide = slot({ startsAt: '2026-12-03T00:00:00.000Z', endsAt: '2026-12-06T00:00:00.000Z' });

	it('fits no slot, and is refused in the words a missing time gets', () => {
		expect(fits(local, wide.value)).toBe(false);
		expect(decideSubmission(GROUP, input({ slot: wide, event: local }))).toEqual({
			ok: false,
			code: 'doesNotFit',
			reason: 'Give the event a start and an end time so it can be checked against the slot.'
		});
	});

	it('is refused on an exclusive calendar as a missing time is', () => {
		const state = stateOf({ calendar: calendar({ exclusive: true }) });

		expect(codeOf(decideSubmission(GROUP, plain(HOST, { event: local, state })))).toBe(
			'needsTimes'
		);
	});
});

describe('one event listed twice', () => {
	// An event is listed at most once on a calendar, but two apps writing at once, or a listing made by hand, can leave two. If readers each took a different one, one page would show the event where another doesn't, and accepting a move would rewrite a listing that isn't shown.
	const first = accepted(submission(HOST), event(HOST), '3kaaaaaaaaa22');
	const second = listing({ event: event(HOST).uri }, event(HOST), '3kbbbbbbbbb22');
	const move = {
		...submission(HOST, null),
		uri: uri(HOST, 'community.lexicon.calendar.submission', 'sub-later')
	};

	it('lets the one first in the order stand, whatever order a reader sees them in: it alone is shown, and accepting a move updates it', () => {
		for (const listings of [
			[first, second],
			[second, first]
		]) {
			const state = stateOf({ listings });

			expect([viewOf(first, state), viewOf(second, state)]).toEqual(['listed', 'listedTwice']);
			expect(
				decideAcceptSubmission(GROUP, STAFF, plain(HOST, { submission: move, state }))
			).toEqual({ ok: true, updates: first.uri });
		}
	});

	it('gives the other no slot and no time, since it is not on the calendar', () => {
		const plainFirst = listing({ event: event(HOST).uri }, event(HOST), '3kaaaaaaaaa22');
		const slotted = accepted(submission(HOST), event(HOST), '3kbbbbbbbbb22');
		const state = stateOf({ listings: [slotted, plainFirst] });

		expect(holderOf(state, slot().uri)).toBeUndefined();
		expect(
			codeOf(
				decideSubmission(
					GROUP,
					input({ submission: submission(AGENT), event: event(AGENT), state })
				)
			)
		).toBe('ok');
	});
});

describe('a listing someone other than the owner wrote', () => {
	// A listing is the owner's word. Anyone can write a record shaped like one in their own repository, and an index of the network hands it to a reader like any other; if it counted, a stranger could hold any slot, hide any event and refuse any submission.
	const forged = (theSubmission = submission(HOST_2), theEvent = event(HOST_2)) => ({
		...accepted(theSubmission, theEvent),
		uri: uri(OUTSIDER, 'community.lexicon.calendar.listing', '2aaaaaaaaaaa2')
	});

	it('holds no slot, so a submission for it is still taken', () => {
		const state = stateOf({ listings: [forged()] });

		expect(holderOf(state, slot().uri)).toBeUndefined();
		expect(codeOf(decideSubmission(GROUP, input({ state })))).toBe('ok');
	});

	it('is never shown, whatever it says', () => {
		expect(viewOf(forged(), stateOf({ listings: [forged()] }))).toBe('notListed');
	});

	it('answers no submission, so the owner still decides it', () => {
		const state = stateOf({ listings: [forged(submission(HOST), event(HOST))] });

		expect(
			codeOf(decideDeclineSubmission(GROUP, STAFF, { submission: submission(HOST), state }))
		).toBe('ok');
	});

	it('takes no time on an exclusive calendar', () => {
		const state = stateOf({ calendar: calendar({ exclusive: true }), listings: [forged()] });

		expect(
			codeOf(
				decideListEvent(GROUP, STAFF, { calendar: MAIN, event: event(AGENT), state, now: NOW })
			)
		).toBe('ok');
	});
});

describe('a calendar whose time is exclusive', () => {
	/** A room that holds one event at a time: the main calendar, exclusive, with a late slot overlapping Friday's. */
	const late = slot(
		{ startsAt: '2026-12-04T21:00:00.000Z', endsAt: '2026-12-05T02:00:00.000Z' },
		'friday-late'
	);
	const exclusive = (overrides: Partial<CalendarState> = {}) =>
		stateOf({ calendar: calendar({ exclusive: true }), slots: [slot(), late], ...overrides });
	/** The singer's 19:00 to 22:00 gig, listed without a slot. */
	const gig = listing({ event: event(HOST).uri }, event(HOST), '3kaaaaaaaaa22');
	/** The agent's act, 21:00 to 23:00 on the same night. */
	const clash = event(AGENT, {
		startsAt: '2026-12-04T21:00:00.000Z',
		endsAt: '2026-12-04T23:00:00.000Z'
	});
	const accept = (theState: CalendarState, theEvent = clash, theSlot: typeof late | null = null) =>
		codeOf(
			decideAcceptSubmission(GROUP, STAFF, {
				submission: submission(AGENT, theSlot, theEvent),
				...(theSlot ? { slot: theSlot } : {}),
				event: theEvent,
				state: theState,
				now: NOW
			})
		);

	it('refuses to accept an event at a time another listed event takes, with or without a slot', () => {
		expect(accept(exclusive({ listings: [gig] }))).toBe('timeTaken');
		// The late slot is free, but its first hour overlaps the gig.
		expect(
			accept(
				exclusive({ listings: [gig] }),
				event(AGENT, { startsAt: '2026-12-04T21:30:00.000Z', endsAt: '2026-12-05T01:00:00.000Z' }),
				late
			)
		).toBe('timeTaken');
	});

	it('refuses staff listing such an event directly too, since exclusive means nobody double-books the room', () => {
		expect(
			codeOf(
				decideListEvent(GROUP, STAFF, {
					calendar: MAIN,
					event: clash,
					state: exclusive({ listings: [gig] }),
					now: NOW
				})
			)
		).toBe('timeTaken');
	});

	it('lets one event start the moment another ends', () => {
		const after = event(AGENT, {
			startsAt: '2026-12-04T22:00:00.000Z',
			endsAt: '2026-12-04T23:00:00.000Z'
		});

		expect(accept(exclusive({ listings: [gig] }), after)).toBe('ok');
	});

	it('needs an event to say when it starts and ends, or nobody can tell what it overlaps', () => {
		expect(accept(exclusive(), event(AGENT, { endsAt: undefined }))).toBe('needsTimes');
	});

	it('behaves as before when the calendar is not exclusive: events may share time', () => {
		expect(accept(stateOf({ listings: [gig] }))).toBe('ok');
	});

	it("keeps a slot's whole time taken while its event, moved out of it, waits to be sorted out, but not the new time nobody agreed to", () => {
		const moved = accepted(
			submission(HOST),
			event(HOST, { startsAt: '2026-12-06T19:00:00.000Z', endsAt: '2026-12-06T22:00:00.000Z' })
		);
		const atFriday = event(AGENT, {
			startsAt: '2026-12-04T18:00:00.000Z',
			endsAt: '2026-12-04T19:00:00.000Z'
		});
		const atSunday = event(AGENT, {
			startsAt: '2026-12-06T20:00:00.000Z',
			endsAt: '2026-12-06T21:00:00.000Z'
		});

		expect(accept(exclusive({ listings: [moved] }), atFriday)).toBe('timeTaken');
		expect(accept(exclusive({ listings: [moved] }), atSunday)).toBe('ok');
	});

	describe('when two listed events overlap all the same, as two apps writing at once can leave them', () => {
		const second = listing({ event: clash.uri }, clash, '3kbbbbbbbbb22');

		it('shows the one with the lower record key, whichever order a reader sees them in, and hides the other', () => {
			for (const listings of [
				[gig, second],
				[second, gig]
			]) {
				const state = exclusive({ listings });

				expect(viewOf(gig, state)).toBe('listed');
				expect(viewOf(second, state)).toBe('overlapsAnother');
				expect(isShown(second, state)).toBe(false);
			}
		});

		it('shows both on a calendar that is not exclusive', () => {
			const state = stateOf({ listings: [gig, second] });

			expect(viewOf(second, state)).toBe('listed');
		});

		it("never lets an event its host moved onto another's time hide that one, since nobody agreed to the move", () => {
			// The singer held Friday first, then moved the gig out of its slot onto the agent's Saturday.
			const saturday = slot(
				{ startsAt: '2026-12-05T18:00:00.000Z', endsAt: '2026-12-05T23:00:00.000Z' },
				'saturday'
			);
			const agents = event(AGENT, {
				startsAt: '2026-12-05T19:00:00.000Z',
				endsAt: '2026-12-05T22:00:00.000Z'
			});
			const theirs = accepted(submission(AGENT, saturday, agents), agents, '3kbbbbbbbbb22');
			const nudged = accepted(
				submission(HOST),
				event(HOST, { startsAt: agents.startsAt, endsAt: agents.endsAt }),
				'3kaaaaaaaaa22'
			);
			const state = exclusive({ listings: [nudged, theirs], slots: [slot(), saturday] });

			expect(viewOf(nudged, state)).toBe('outOfSlot');
			expect(viewOf(theirs, state)).toBe('listed');
		});

		it('hides an event listed later over the time an event moved out of its slot still holds, as a new event there is refused, so what is shown and what is refused agree', () => {
			// The singer's gig, listed first in Friday's slot, moved to Saturday; the agent's act was then listed without a slot inside Friday's slot.
			const moved = accepted(
				submission(HOST),
				event(HOST, { startsAt: '2026-12-05T19:00:00.000Z', endsAt: '2026-12-05T20:00:00.000Z' }),
				'3kaaaaaaaaa22'
			);
			const act = listing(
				{ event: clash.uri, startsAt: clash.startsAt, endsAt: clash.endsAt },
				clash,
				'3kbbbbbbbbb22'
			);
			const state = exclusive({ listings: [moved, act] });
			const another = event(OUTSIDER, {
				startsAt: '2026-12-04T19:00:00.000Z',
				endsAt: '2026-12-04T20:00:00.000Z'
			});

			expect(viewOf(moved, state)).toBe('outOfSlot');
			expect(viewOf(act, state)).toBe('overlapsAnother');
			expect(
				codeOf(decideListEvent(GROUP, STAFF, { calendar: MAIN, event: another, state, now: NOW }))
			).toBe('timeTaken');
		});
	});

	it("judges a listing by its own calendar's exclusivity, never that of a state read for another calendar", () => {
		const patio = (rkey: string, theEvent = clash) =>
			listing({ calendar: PATIO, event: theEvent.uri }, theEvent, rkey);
		const [first, second] = [patio('3kaaaaaaaaa22', event(HOST)), patio('3kbbbbbbbbb22')];

		for (const exclusiveMain of [false, true]) {
			const main = stateOf({
				calendar: calendar({ exclusive: exclusiveMain }),
				listings: [first, second]
			});

			expect(viewOf(second, main)).toBe('notListed');
		}

		expect(
			viewOf(second, stateOf({ calendar: calendar({}, 'patio'), listings: [first, second] }))
		).toBe('listed');
		expect(
			viewOf(
				second,
				stateOf({ calendar: calendar({ exclusive: true }, 'patio'), listings: [first, second] })
			)
		).toBe('overlapsAnother');
	});
});

describe('accepting a submission', () => {
	it('works without a slot, for staff only', () => {
		expect(codeOf(decideAcceptSubmission(GROUP, STAFF, plain(HOST)))).toBe('ok');
		expect(codeOf(decideAcceptSubmission(GROUP, HOST_2, plain(HOST)))).toBe('cannotManageListings');
	});
});

describe('declining a submission', () => {
	it("refuses a submission to another group's calendar", () => {
		const elsewhere = {
			...submission(HOST, null),
			value: { ...submission(HOST, null).value, calendar: ELSEWHERE }
		};

		expect(
			codeOf(decideDeclineSubmission(GROUP, STAFF, { submission: elsewhere, state: empty }))
		).toBe('notThisGroup');
	});

	it('is not possible once the submission was accepted, which a listing records', () => {
		const answered = stateOf({ listings: [accepted(submission(HOST), event(HOST))] });

		expect(
			codeOf(
				decideDeclineSubmission(GROUP, STAFF, { submission: submission(HOST), state: answered })
			)
		).toBe('alreadyAnswered');
	});
});

describe('the private side of a submission, in inboxes', () => {
	/** A decline written by `author` into the singer's inbox, about the singer's submission to `onCalendar`. */
	const decline = (author: string, onCalendar = MAIN, rkey = '3kdecline0001') => ({
		uri: `at:space/${HOST}/community.lexicon.calendar.inbox/self/${author}/community.lexicon.calendar.decline/${rkey}`,
		value: {
			$type: 'community.lexicon.calendar.decline' as const,
			submission: submission(HOST).uri,
			calendar: onCalendar,
			createdAt: NOW.toISOString()
		}
	});

	it("count a decline only when the calendar's owner wrote it, since anyone may write in an inbox", () => {
		expect(declinedSubmissions([decline(VENUE)])).toEqual([submission(HOST).uri]);
		// Someone else posing as the venue, and the venue writing about another owner's calendar.
		expect(declinedSubmissions([decline(HOST_2), decline(VENUE, ELSEWHERE)])).toEqual([]);
	});

	it('give the rules the same answer from a decline read back from an inbox as from one the app holds', () => {
		const declined = stateOf({ declined: declinedSubmissions([decline(VENUE)]) });

		expect(codeOf(decideAcceptSubmission(GROUP, STAFF, input({ state: declined })))).toBe(
			'alreadyAnswered'
		);
	});

	it("let the submitter write a note to the owner's inbox, and staff answer in the submitter's, as the owner", () => {
		expect(decideNote(GROUP, HOST, { submission: submission(HOST) })).toEqual({
			ok: true,
			inbox: VENUE
		});
		expect(decideNote(GROUP, STAFF, { submission: submission(HOST) })).toEqual({
			ok: true,
			inbox: HOST
		});
	});

	it("keep everyone else out, a member who doesn't answer submissions among them, and notes about another owner's calendar", () => {
		for (const who of [BAR, HOST_2, OUTSIDER]) {
			expect(codeOf(decideNote(GROUP, who, { submission: submission(HOST) })), who).toBe(
				'cannotNote'
			);
		}
		const elsewhere = {
			...submission(HOST, null),
			value: { ...submission(HOST, null).value, calendar: ELSEWHERE }
		};

		expect(codeOf(decideNote(GROUP, HOST, { submission: elsewhere }))).toBe('notThisGroup');
	});

	/** A record of `collection` written by `writer` into `inbox`'s calendar inbox, about the singer's submission. */
	const written = (
		inbox: string,
		writer: string,
		collection: 'decline' | 'note',
		value: Record<string, unknown> = {}
	) => ({
		uri: `at:space/${inbox}/community.lexicon.calendar.inbox/self/${writer}/community.lexicon.calendar.${collection}/3knote0000001`,
		value: {
			$type: `community.lexicon.calendar.${collection}` as const,
			submission: submission(HOST).uri,
			...(collection === 'decline' ? { calendar: MAIN } : { text: 'We bring our own PA.' }),
			createdAt: NOW.toISOString(),
			...value
		} as never
	});

	it("believe a record in an inbox only from the other side of the submission it names, since anyone may write there: the owner's decline or note in the submitter's inbox, the submitter's note in the owner's", () => {
		expect(countsInInbox(written(HOST, VENUE, 'decline'), submission(HOST))).toBe(true);
		expect(countsInInbox(written(HOST, VENUE, 'note'), submission(HOST))).toBe(true);
		expect(countsInInbox(written(VENUE, HOST, 'note'), submission(HOST))).toBe(true);
	});

	it("ignore anything else in an inbox: a third account posing as either side, a side writing in its own inbox, a decline from the submitter or in the owner's inbox, and a record about another submission", () => {
		const ignored = [
			written(HOST, HOST_2, 'decline'),
			written(HOST, HOST_2, 'note'),
			written(VENUE, HOST_2, 'note'),
			written(HOST, HOST, 'note'),
			written(VENUE, VENUE, 'note'),
			written(VENUE, HOST, 'decline'),
			written(HOST_2, VENUE, 'decline'),
			written(HOST, VENUE, 'note', { submission: submission(HOST_2).uri })
		];

		for (const record of ignored) {
			expect(countsInInbox(record, submission(HOST)), record.uri).toBe(false);
		}
	});

	it('ignore a decline the owner writes naming a calendar the submission was not made to, so one owner can never decline what was asked of another', () => {
		const mine = { ...submission(HOST), value: { ...submission(HOST).value, calendar: ELSEWHERE } };

		expect(countsInInbox(written(HOST, VENUE, 'decline'), mine)).toBe(false);
		expect(
			countsInInbox(written(HOST, VENUE, 'decline', { calendar: PATIO }), submission(HOST))
		).toBe(false);
	});

	it('ignore a record that is not in a calendar inbox, or not a decline or a note', () => {
		const declined = written(HOST, VENUE, 'decline');

		for (const uri of [
			declined.uri.replace('community.lexicon.calendar.inbox', 'org.atgrp.inbox'),
			declined.uri.replace('/self/', '/other/'),
			declined.uri.replace('community.lexicon.calendar.decline', 'community.lexicon.calendar.slot'),
			`at://${VENUE}/community.lexicon.calendar.decline/3knote0000001`
		]) {
			expect(countsInInbox({ ...declined, uri }, submission(HOST)), uri).toBe(false);
		}
	});

	it('let the roles that answer submissions on some calendar read the inbox where notes to the owner arrive, and no other role', () => {
		// The admin answers everywhere; staff answer on the main calendar alone; bar and door answer nowhere.
		expect(inboxReaders(GROUP)).toEqual(['admin', 'staff']);
		expect(inboxReaders({ ...GROUP, access: {} })).toEqual([]);
	});
});

describe('withdrawing a submission', () => {
	it('is its author’s alone: staff answer a submission, they never delete it for the host', () => {
		for (const who of [STAFF, OWNER, HOST_2]) {
			expect(
				codeOf(decideWithdrawSubmission(who, { submission: submission(HOST), state: empty }))
			).toBe('notYourSubmission');
		}
		expect(
			codeOf(decideWithdrawSubmission(HOST, { submission: submission(HOST), state: empty }))
		).toBe('ok');
	});

	it('is allowed after a decline, which its author must not be able to tell from waiting', () => {
		const declined = stateOf({ listings: [], declined: [submission(HOST).uri] });

		expect(
			codeOf(decideWithdrawSubmission(HOST, { submission: submission(HOST), state: declined }))
		).toBe('ok');
	});

	it('is refused once a listing answers it, since deleting it would leave the event on the calendar', () => {
		const listed = stateOf({ listings: [accepted(submission(HOST), event(HOST))] });
		const off = stateOf({
			listings: [
				{
					...accepted(submission(HOST), event(HOST)),
					value: { ...accepted(submission(HOST), event(HOST)).value, status: UNLISTED }
				}
			]
		});

		for (const state of [listed, off]) {
			expect(codeOf(decideWithdrawSubmission(HOST, { submission: submission(HOST), state }))).toBe(
				'alreadyAnswered'
			);
		}
	});

	it('leaves the event free to be submitted again, and seen by staff as new, even after a decline', () => {
		// The withdrawn submission is gone from the host's repository, so no listing names it; the decline stays with the app, keyed by the old submission, and can't hold against a new one without announcing it.
		const afterwards: CalendarState = stateOf({ listings: [], declined: [submission(HOST).uri] });
		const again = { ...submission(HOST), uri: submission(HOST).uri.replace(/[^/]+$/, 'again') };

		expect(codeOf(decideSubmission(GROUP, input({ submission: again, state: afterwards })))).toBe(
			'ok'
		);
	});
});

describe('how a listing shows', () => {
	const hosts = submission(HOST);
	const state = (listed: ReturnType<typeof accepted>) => stateOf({ listings: [listed] });

	it('is on the public calendar while its event fits its slot', () => {
		const listed = accepted(hosts, event(HOST));

		expect(viewOf(listed, state(listed))).toBe('listed');
	});

	it('is hidden once the host moves the event out of the slot, since the venue never agreed to the new time', () => {
		const later = accepted(hosts, event(HOST, { endsAt: '2026-12-05T01:00:00.000Z' }));

		expect(viewOf(later, state(later))).toBe('outOfSlot');
		expect(isShown(later, state(later))).toBe(false);
	});

	it('is hidden once the event is deleted', () => {
		const gone = accepted(hosts, null);

		expect(viewOf(gone, state(gone))).toBe('eventGone');
	});

	it('says when the event has changed since it was listed, so staff can see what they approved is not what is shown, without hiding it', () => {
		const approved = 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm';
		const edited = 'bafyreihffx5a2e7k5uwrmmgofbvzujc5cmw5h4espouwuxt3liqoflx3ee';
		const listed = (cid?: string) => ({
			...accepted(hosts, event(HOST, cid === undefined ? {} : { cid })),
			value: { ...accepted(hosts, event(HOST)).value, eventCid: approved }
		});

		expect(changedSinceListed(listed(approved))).toBe(false);
		expect(changedSinceListed(listed(edited))).toBe(true);
		expect(viewOf(listed(edited), state(listed(edited)))).toBe('listed');
		// Without both CIDs there is nothing to compare, and nothing is claimed.
		expect(changedSinceListed(listed())).toBe(false);
		expect(changedSinceListed(accepted(hosts, event(HOST, { cid: edited })))).toBe(false);
	});

	it('is shown for an event listed without a slot whenever it is, when the listing records no time, as listings written before they did', () => {
		const listed = listing({ event: event(HOST).uri }, event(HOST));

		expect(viewOf(listed, empty)).toBe('listed');
	});

	it('is hidden when unlisted, or a status this package does not know, such as the declined status that is no longer written', () => {
		for (const status of [
			UNLISTED,
			'community.lexicon.calendar.listing#declined',
			'community.lexicon.calendar.listing#featured'
		]) {
			const off = {
				...accepted(hosts, event(HOST)),
				value: { ...accepted(hosts, event(HOST)).value, status }
			};

			expect(viewOf(off, state(off))).toBe('notListed');
		}
	});
});

describe('changing slots', () => {
	const held = stateOf({ listings: [accepted(submission(HOST), event(HOST))] });
	const update = (next: Partial<ReturnType<typeof slot>['value']>) =>
		({ action: 'update', slot: slot(), next: { ...slot().value, ...next } }) as const;

	it.each([
		[
			'endsBeforeStart',
			{ action: 'create', next: slot({ endsAt: '2026-12-04T17:00:00.000Z' }).value }
		],
		[
			'slotInPast',
			{ action: 'create', next: slot({ startsAt: '2026-11-30T18:00:00.000Z' }).value }
		],
		['wrongCalendar', { action: 'create', next: slot({ calendar: PATIO }).value }],
		['wrongCalendar', update({ calendar: PATIO })]
	] as const)('refuses %s', (code, change) => {
		expect(codeOf(decideSlotChange(GROUP, STAFF, MAIN, change, empty, NOW))).toBe(code);
	});

	it("won't remove a slot an event is listed in, so a host's event never quietly drops off", () => {
		expect(
			codeOf(decideSlotChange(GROUP, STAFF, MAIN, { action: 'delete', slot: slot() }, held, NOW))
		).toBe('slotHeld');
		expect(
			codeOf(decideSlotChange(GROUP, STAFF, MAIN, { action: 'delete', slot: slot() }, empty, NOW))
		).toBe('ok');
	});

	it("won't shrink a held slot so its event no longer fits, but may change it around the event", () => {
		expect(
			codeOf(
				decideSlotChange(
					GROUP,
					STAFF,
					MAIN,
					update({ endsAt: '2026-12-04T21:00:00.000Z' }),
					held,
					NOW
				)
			)
		).toBe('heldEventWouldNotFit');
		expect(
			codeOf(
				decideSlotChange(
					GROUP,
					STAFF,
					MAIN,
					update({ endsAt: '2026-12-04T22:00:00.000Z' }),
					held,
					NOW
				)
			)
		).toBe('ok');
		// Closing a held slot stops new submissions and leaves the listing alone.
		expect(
			codeOf(decideSlotChange(GROUP, STAFF, MAIN, update({ status: SLOT_CLOSED }), held, NOW))
		).toBe('ok');
	});
});

describe('listing without a submission', () => {
	it('lets staff put an event in a slot themselves, with the same checks a submission gets', () => {
		const base = { calendar: MAIN, event: event(HOST), slot: slot(), now: NOW };

		expect(codeOf(decideListEvent(GROUP, STAFF, { ...base, state: empty }))).toBe('ok');
		expect(
			codeOf(
				decideListEvent(GROUP, STAFF, {
					...base,
					state: stateOf({ listings: [accepted(submission(HOST_2), event(HOST_2))] })
				})
			)
		).toBe('slotTaken');
		expect(
			codeOf(
				decideListEvent(GROUP, STAFF, {
					...base,
					event: event(HOST, { endsAt: '2026-12-05T00:00:00.000Z' }),
					state: empty
				})
			)
		).toBe('doesNotFit');
		// A closed slot is closed to submissions, not to staff.
		expect(
			codeOf(
				decideListEvent(GROUP, STAFF, {
					...base,
					slot: slot({ status: SLOT_CLOSED }),
					state: empty
				})
			)
		).toBe('ok');
	});
});

describe('unlisting', () => {
	it('only acts on a listed event, so an unlisted one is not unlisted again', () => {
		const off = {
			...accepted(submission(HOST), event(HOST)),
			value: { ...accepted(submission(HOST), event(HOST)).value, status: UNLISTED }
		};

		expect(codeOf(decideUnlist(GROUP, STAFF, off))).toBe('notListed');
	});
});

describe('the calendar itself', () => {
	it("can't be edited or deleted through another venue's roles", () => {
		expect(codeOf(decideEditCalendar(GROUP, OWNER, ELSEWHERE))).toBe('notThisGroup');
		expect(codeOf(decideDeleteCalendar(GROUP, OWNER, ELSEWHERE))).toBe('notThisGroup');
	});

	it('is deleted only by those who may create calendars, since deleting takes every listing with it', () => {
		expect(codeOf(decideDeleteCalendar(GROUP, STAFF, MAIN))).toBe('cannotDeleteCalendar');
		expect(codeOf(decideDeleteCalendar(GROUP, OWNER, MAIN))).toBe('ok');
	});

	it("can't be keyed self, since access/self means every calendar and the calendar's own access record would be everyone's", () => {
		expect(codeOf(decideCreateCalendar(GROUP, OWNER, 'self'))).toBe('reservedKey');
		expect(codeOf(decideCreateCalendar(GROUP, VENUE, 'self'))).toBe('reservedKey');
		expect(codeOf(decideCreateCalendar(GROUP, OWNER, 'selfie'))).toBe('ok');
	});
});

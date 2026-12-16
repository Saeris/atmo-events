import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileLexicons, toLexicon, type LexiconDoc } from '@saeris/valicon';
import { lexiconMocks } from '@saeris/valicon/valimock';
import * as v from 'valibot';
import { Valimock } from 'valimock';
import { describe, expect, it } from 'vitest';
import { generate, pulled, readLexicons } from '../scripts/generate.mjs';
import { allCapabilities } from './capabilities';
import { capabilitiesIn, type Group } from './group';
import * as manageCalendarAccess from './lexicons/community.lexicon.calendar.authManageCalendarAccess';
import * as manageCalendars from './lexicons/community.lexicon.calendar.authManageCalendars';
import * as submitToCalendars from './lexicons/community.lexicon.calendar.authSubmitToCalendars';
import { schemas } from './records';
import { BAR, GROUP, MAIN } from './testing';

/**
 * The lexicons are the contract other apps will read, and the schemas are generated from them. These
 * tests keep the two in step, check that records Valimock makes from the schemas validate, and that
 * records which break the lexicons don't.
 */

const here = fileURLToPath(new URL('.', import.meta.url));
const mock = new Valimock({ ...lexiconMocks, seed: 7 });
const docs = readLexicons();
/** Ours, without the published lexicons copied in for `calendar.locations` to reference. */
const pulledIds = new Set(readLexicons(pulled).map((doc) => doc.id));
const ours = docs.filter((doc) => !pulledIds.has(doc.id));
const isPermissionSet = (doc: LexiconDoc) => doc.defs.main?.type === 'permission-set';

describe('the generated schemas', () => {
	it('match the lexicons, so nobody edits one without regenerating the other (pnpm generate)', () => {
		for (const [file, source] of Object.entries(generate())) {
			// Git may check the files out with CRLF line endings on Windows.
			expect(readFileSync(join(here, 'lexicons', file), 'utf8').replaceAll('\r\n', '\n')).toBe(
				source
			);
		}
	});

	it('cover every lexicon, the permission sets among them', () => {
		expect(Object.keys(generate()).sort()).toEqual(docs.map((doc) => `${doc.id}.ts`).sort());
	});

	it('say exactly what our lexicons say: each one survives a round trip through Valicon', () => {
		// Compiled together, so the location union can resolve the published lexicons it names.
		const compiled = compileLexicons(docs);

		for (const doc of ours) {
			expect(toLexicon(compiled[doc.id] ?? {})).toEqual(doc);
		}
	});

	it('include the published lexicons calendar.locations references, so its schema can import them', () => {
		expect([...pulledIds].sort()).toEqual([
			'community.lexicon.calendar.event',
			'community.lexicon.location.address',
			'community.lexicon.location.fsq',
			'community.lexicon.location.geo',
			'community.lexicon.location.hthree'
		]);
	});

	it('give each permission set, in the module generated for it, exactly what its lexicon says', () => {
		const generated = [manageCalendars.main, manageCalendarAccess.main, submitToCalendars.main];

		expect(generated.map((set) => set.id).sort()).toEqual(
			docs
				.filter(isPermissionSet)
				.map((doc) => doc.id)
				.sort()
		);
		for (const set of generated) {
			expect(set).toMatchObject({ kind: 'definition', type: 'permission-set' });
			expect(toLexicon(set)).toEqual(docs.find((doc) => doc.id === set.id));
		}
	});
});

describe('the permission sets', () => {
	type Permission = {
		resource: string;
		collection?: string[];
		spaceType?: string;
		authority?: string;
		action?: string[];
	};
	const permissionsOf = (id: string) =>
		(docs.find((doc) => doc.id === id)?.defs.main as unknown as { permissions: Permission[] })
			.permissions;
	const repoOf = (id: string) =>
		permissionsOf(id)
			.filter((permission) => permission.resource === 'repo')
			.flatMap((permission) => permission.collection ?? [])
			.sort();
	const spacesOf = (id: string) =>
		permissionsOf(id).filter((permission) => permission.resource === 'space');
	const SETS = [
		'community.lexicon.calendar.authManageCalendars',
		'community.lexicon.calendar.authManageCalendarAccess',
		'community.lexicon.calendar.authSubmitToCalendars'
	];

	it('keep writing access records apart from running calendars, so managing slots never carries changing who may', () => {
		expect(repoOf('community.lexicon.calendar.authManageCalendars')).toEqual([
			'community.lexicon.calendar.calendar',
			'community.lexicon.calendar.listing',
			'community.lexicon.calendar.slot',
			'community.lexicon.calendar.standing'
		]);
		expect(repoOf('community.lexicon.calendar.authManageCalendarAccess')).toEqual([
			'community.lexicon.calendar.access'
		]);
	});

	it('give the submitting side only its own submissions in its repo, so submitting never carries running anything', () => {
		expect(repoOf('community.lexicon.calendar.authSubmitToCalendars')).toEqual([
			'community.lexicon.calendar.submission'
		]);
	});

	it("never claim the collection space type, which upstream uses for a single private event, so a calendar app's consent never covers someone's private events", () => {
		for (const id of SETS) {
			expect(JSON.stringify(permissionsOf(id))).not.toContain(
				'community.lexicon.calendar.collection'
			);
		}
	});

	it("reach other accounts' inboxes only to write notes and declines and read back their own, and read in full only the account's own inbox", () => {
		const others = (id: string) =>
			spacesOf(id).filter((permission) => permission.authority === '*');

		expect(others('community.lexicon.calendar.authManageCalendars')).toEqual([
			expect.objectContaining({
				spaceType: 'community.lexicon.calendar.inbox',
				collection: ['community.lexicon.calendar.decline', 'community.lexicon.calendar.note'],
				action: ['read_self', 'create']
			})
		]);
		// A submitter writes notes, never declines.
		expect(others('community.lexicon.calendar.authSubmitToCalendars')).toEqual([
			expect.objectContaining({
				spaceType: 'community.lexicon.calendar.inbox',
				collection: ['community.lexicon.calendar.note'],
				action: ['read_self', 'create']
			})
		]);
		for (const id of SETS) {
			for (const permission of spacesOf(id)) {
				expect(permission.spaceType).toBe('community.lexicon.calendar.inbox');
				expect(permission.authority === 'self' || !permission.action?.includes('read')).toBe(true);
			}
		}
		expect(spacesOf('community.lexicon.calendar.authManageCalendarAccess')).toEqual([]);
	});
});

describe('the inbox', () => {
	it('is a space type holding notes and declines and nothing else, so an app allowed to write into inboxes writes only those', () => {
		const inbox = docs.find((doc) => doc.id === 'community.lexicon.calendar.inbox')?.defs.main as
			{ type: string; collections: string[] } | undefined;

		expect(inbox?.type).toBe('space');
		expect([...(inbox?.collections ?? [])].sort()).toEqual([
			'community.lexicon.calendar.decline',
			'community.lexicon.calendar.note'
		]);
	});
});

describe('the capability tokens', () => {
	const accessDoc = docs.find((doc) => doc.id === 'community.lexicon.calendar.access');
	const grant = accessDoc?.defs.grant as unknown as {
		properties: { capabilities: { items: { knownValues: string[] } } };
	};

	it('are exactly the ones the rules know, each declared as a token and listed in knownValues', () => {
		const tokens = allCapabilities().map((found) => found.token);

		expect(grant.properties.capabilities.items.knownValues).toEqual(tokens);
		for (const found of allCapabilities()) {
			expect(accessDoc?.defs[found.id]).toMatchObject({ type: 'token' });
		}
		expect(
			Object.entries(accessDoc?.defs ?? {})
				.filter(([, def]) => def.type === 'token')
				.map(([name]) => `community.lexicon.calendar.access#${name}`)
		).toEqual(tokens);
	});
});

describe('each lexicon', () => {
	it.each(docs.map((doc) => [doc.id, doc] as const))(
		'%s names only tokens it defines',
		(_, doc) => {
			const known =
				JSON.stringify(doc).match(/community\.lexicon\.calendar\.[a-zA-Z]+#[a-zA-Z]+/gu) ?? [];

			for (const ref of known) {
				const [id, name = ''] = ref.split('#');

				if (id === doc.id) {
					expect(doc.defs).toHaveProperty(name);
				}
			}
		}
	);
});

describe('the words our lexicons use', () => {
	it.each(ours.map((doc) => [doc.id, doc] as const))(
		'%s says owner and submitter, never venue or host, since the same records serve a tour, where an artist owns the calendar and venues submit',
		(_, doc) => {
			// A group host is the server that hosts a group, not a role in a booking.
			const text = JSON.stringify(doc).replaceAll(/group host/giu, '');

			expect(text).not.toMatch(/\bvenues?\b|\bhosts?\b/iu);
		}
	);
});

describe.each(Object.entries(schemas))('mocked %s records', (_, schema) => {
	const records = Array.from({ length: 25 }, () => mock.mock(schema));

	it('validate against the schema they were made from', () => {
		for (const record of records) {
			expect(v.safeParse(schema, record).issues).toBeUndefined();
		}
	});

	it('carry their $type, which every reader dispatches on', () => {
		for (const record of records) {
			expect((record as { $type: string }).$type).toMatch(/^community\.lexicon\.calendar\./u);
		}
	});
});

describe('records that break the lexicons', () => {
	const slot = {
		$type: 'community.lexicon.calendar.slot',
		calendar: MAIN,
		startsAt: '2026-12-04T18:00:00.000Z',
		endsAt: '2026-12-04T23:00:00.000Z',
		createdAt: '2026-11-20T00:00:00.000Z'
	};

	it('are refused', () => {
		expect(v.is(schemas.slot, slot)).toBe(true);
		expect(v.is(schemas.slot, { ...slot, startsAt: 'Friday at six' })).toBe(false);
		expect(v.is(schemas.slot, { ...slot, calendar: 'https://example.com/calendar' })).toBe(false);
		// A submission names the calendar it asks to be listed on.
		expect(
			v.is(schemas.submission, {
				$type: 'community.lexicon.calendar.submission',
				slot: slot.calendar,
				event: MAIN,
				createdAt: slot.createdAt
			})
		).toBe(false);
		expect(
			v.is(schemas.listing, {
				$type: 'community.lexicon.calendar.listing',
				calendar: MAIN,
				event: MAIN,
				createdAt: slot.createdAt
			})
		).toBe(false);
		expect(
			v.is(schemas.access, {
				$type: 'community.lexicon.calendar.access',
				grants: [{ role: 'a/b', capabilities: [] }]
			})
		).toBe(false);
	});

	it('let a submission leave out the slot, so a calendar with no slots can take submissions', () => {
		expect(
			v.is(schemas.submission, {
				$type: 'community.lexicon.calendar.submission',
				calendar: MAIN,
				event: 'at://did:plc:host/community.lexicon.calendar.event/gig',
				createdAt: slot.createdAt
			})
		).toBe(true);
	});

	it('let a listing record the CID of the event it approved, and only a CID', () => {
		const listing = {
			$type: 'community.lexicon.calendar.listing',
			calendar: MAIN,
			event: 'at://did:plc:host/community.lexicon.calendar.event/gig',
			status: 'community.lexicon.calendar.listing#listed',
			createdAt: slot.createdAt
		};

		expect(v.is(schemas.listing, listing)).toBe(true);
		expect(
			v.is(schemas.listing, {
				...listing,
				eventCid: 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm'
			})
		).toBe(true);
		expect(v.is(schemas.listing, { ...listing, eventCid: 'the first version' })).toBe(false);
	});

	it('mark submissions made together with a TID, so a series is one key and never a name the submitter might reuse', () => {
		const made = {
			$type: 'community.lexicon.calendar.submission',
			calendar: MAIN,
			event: 'at://did:plc:agent/community.lexicon.calendar.event/gig',
			createdAt: slot.createdAt
		};

		expect(v.is(schemas.submission, { ...made, series: '3jzfcijpj2z2a' })).toBe(true);
		expect(v.is(schemas.submission, { ...made, series: 'fridays' })).toBe(false);
	});

	it("take a calendar's locations in the form an event's take, so an event can copy them unchanged", () => {
		const locations = [
			{
				$type: 'community.lexicon.calendar.event#uri',
				uri: 'urn:atgeo:osm:node:123',
				name: 'The Hop Yard'
			},
			{ $type: 'community.lexicon.location.address', country: 'DE', locality: 'Berlin' }
		];
		const calendar = {
			$type: 'community.lexicon.calendar.calendar',
			name: 'Live at the Hop Yard',
			locations,
			createdAt: slot.createdAt
		};

		expect(v.parse(schemas.calendar, calendar).locations).toEqual(locations);
		// A union member says which it is.
		expect(
			v.is(schemas.calendar, { ...calendar, locations: [{ uri: 'urn:atgeo:osm:node:123' }] })
		).toBe(false);
	});

	it('default a calendar to taking no submissions, so no calendar takes them until its owner says so, and to letting events share time, as calendars did before', () => {
		const parsed = v.parse(schemas.calendar, {
			$type: 'community.lexicon.calendar.calendar',
			name: 'Live at the Hop Yard',
			createdAt: slot.createdAt
		});

		expect(parsed.submissions).toBe('community.lexicon.calendar.calendar#closed');
		expect(parsed.exclusive).toBe(false);
	});

	it('give standing to an account by its DID, for one calendar or, with none named, for all of them', () => {
		const standing = {
			$type: 'community.lexicon.calendar.standing',
			subject: 'did:plc:nightshift',
			createdAt: slot.createdAt
		};

		expect(v.is(schemas.standing, standing)).toBe(true);
		expect(v.is(schemas.standing, { ...standing, calendar: MAIN })).toBe(true);
		// A handle can change hands, so standing never names one.
		expect(v.is(schemas.standing, { ...standing, subject: 'nightshift.example' })).toBe(false);
	});

	it('default a slot to open, as the lexicon says', () => {
		expect(v.parse(schemas.slot, slot).status).toBe('community.lexicon.calendar.slot#open');
	});

	it('keep fields a newer version adds, so a record from a newer app still validates', () => {
		expect(v.parse(schemas.slot, { ...slot, capacity: 120 })).toHaveProperty('capacity', 120);
	});
});

describe('mocked access records', () => {
	// Valimock draws capabilities from the lexicon's knownValues; strings no lexicon declares are added to each grant.
	const unknown = [
		'community.lexicon.calendar.access#superSubmit',
		// An earlier draft's submitting tokens, which no grant can give any more.
		'community.lexicon.calendar.access#submit',
		'community.lexicon.calendar.access#autoAccept',
		'submit',
		'claims:claim=instant',
		'com.example.forum.access#submit'
	];

	it('give a calendar exactly the known calendar-wide tokens they hold, and nothing through anything else', () => {
		for (let index = 0; index < 25; index += 1) {
			const record = mock.mock(schemas.access);
			const group: Group = {
				...GROUP,
				access: {
					calendars: {
						[MAIN]: {
							...record,
							grants: record.grants.map((grant) => ({
								role: 'bar',
								capabilities: [...grant.capabilities, ...unknown]
							}))
						}
					}
				}
			};
			const stored = new Set(record.grants.flatMap((grant) => grant.capabilities));
			// Group-wide capabilities never count from one calendar's record.
			const expected = allCapabilities()
				.filter((found) => found.scope === 'calendar' && stored.has(found.token))
				.map((found) => found.token);

			expect(capabilitiesIn(group, BAR, MAIN)).toEqual(expected);
		}
	});
});

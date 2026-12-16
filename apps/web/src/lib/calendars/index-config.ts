// What shared calendars add to the index (lib/contrail.config.ts): submissions, which live in every
// host's own repository, so only an index can say which name a calendar. A venue's own records
// (calendars, slots, listings, access) are read from the group's repository instead, where the one
// app writing them can read them back at once. Values only, with the NSID written out, so
// contrail's CLI can load the config without the calendars package.

/** The index's short name for submissions: its table is `records_calendarSubmission`. */
export const SUBMISSION_INDEX = 'calendarSubmission';

export const calendarCollections = {
	[SUBMISSION_INDEX]: {
		collection: 'community.lexicon.calendar.submission',
		queryable: { calendar: {}, slot: {}, event: {} }
	}
};

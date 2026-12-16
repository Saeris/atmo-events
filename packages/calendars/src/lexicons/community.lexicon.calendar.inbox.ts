// Generated from the community.lexicon.calendar.inbox Lexicon by Valicon. Do not edit.
import * as v from "valibot";
import * as lex from "@saeris/valicon";

/**
 * An account's private inbox for its calendars' business: one space under the account's own authority, which any account may write in and only the account reads in full; each writer can read back only its own records. It holds the private side of a submission, so nothing private needs a shared space or membership of anyone's group: a calendar owner's community.lexicon.calendar.decline records, written into the submitter's inbox, and community.lexicon.calendar.note records, written by the submitter into the owner's inbox or by the owner into the submitter's. A reader trusts a record here only as far as its author: anyone may write in an inbox.
 */
export const main = lex.space("community.lexicon.calendar.inbox", {
  description: "An account's private inbox for its calendars' business: one space under the account's own authority, which any account may write in and only the account reads in full; each writer can read back only its own records. It holds the private side of a submission, so nothing private needs a shared space or membership of anyone's group: a calendar owner's community.lexicon.calendar.decline records, written into the submitter's inbox, and community.lexicon.calendar.note records, written by the submitter into the owner's inbox or by the owner into the submitter's. A reader trusts a record here only as far as its author: anyone may write in an inbox.",
  key: "literal:self",
  title: "Calendar inbox",
  collections: ["community.lexicon.calendar.note", "community.lexicon.calendar.decline"]
});

// Generated from the community.lexicon.calendar.note Lexicon by Valicon. Do not edit.
import * as v from "valibot";
import * as lex from "@saeris/valicon";

/**
 * A private note about a submission, written into the other side's community.lexicon.calendar.inbox: by the submitter into the calendar owner's inbox ("we'll bring our own PA"), or by the owner into the submitter's. Never public, and never part of the submission, which stays a public request with no message.
 */
export const main = v.pipe(
  lex.record(
    "community.lexicon.calendar.note",
    {
      submission: v.pipe(
        v.string(),
        lex.atUri(),
        v.description(
          "The community.lexicon.calendar.submission the note is about."
        )
      ),
      text: v.pipe(
        v.string(),
        v.maxBytes(30000),
        v.maxGraphemes(3000),
        v.description("The note.")
      ),
      createdAt: v.pipe(
        v.string(),
        lex.datetime(),
        v.description("Client-declared timestamp when the note was written.")
      )
    },
    { key: "tid" }
  ),
  v.description(
    "A private note about a submission, written into the other side's community.lexicon.calendar.inbox: by the submitter into the calendar owner's inbox (\"we'll bring our own PA\"), or by the owner into the submitter's. Never public, and never part of the submission, which stays a public request with no message."
  )
);

// Generated from the community.lexicon.calendar.standing Lexicon by Valicon. Do not edit.
import * as v from "valibot";
import * as lex from "@saeris/valicon";

/**
 * A calendar owner's word that an account may submit its own events to the owner's calendars that take submissions only from accounts with standing. Written by the calendar's owner, in its own repository. The account may be a person or a group, and is not made a member of anything: it keeps its own records, and the owner still decides each submission. One record per account and scope, so giving standing is writing a record and withdrawing it is deleting one. It says nothing negative: an account without standing has simply not been given it.
 */
export const main = v.pipe(
  lex.record(
    "community.lexicon.calendar.standing",
    {
      subject: v.pipe(
        v.string(),
        lex.did(),
        v.description(
          "The account given standing. A submission counts as its account's when it is in that account's repository."
        )
      ),
      calendar: v.optional(
        v.pipe(
          v.string(),
          lex.atUri(),
          v.description(
            "The community.lexicon.calendar.calendar, in the same repository, the standing is for. Without one, it is for every calendar of the owner."
          )
        )
      ),
      createdAt: v.pipe(
        v.string(),
        lex.datetime(),
        v.description("Client-declared timestamp when the standing was given.")
      )
    },
    { key: "tid" }
  ),
  v.description(
    "A calendar owner's word that an account may submit its own events to the owner's calendars that take submissions only from accounts with standing. Written by the calendar's owner, in its own repository. The account may be a person or a group, and is not made a member of anything: it keeps its own records, and the owner still decides each submission. One record per account and scope, so giving standing is writing a record and withdrawing it is deleting one. It says nothing negative: an account without standing has simply not been given it."
  )
);

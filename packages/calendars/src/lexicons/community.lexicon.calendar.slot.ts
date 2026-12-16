// Generated from the community.lexicon.calendar.slot Lexicon by Valicon. Do not edit.
import * as v from "valibot";
import * as lex from "@saeris/valicon";

/**
 * A span of time a calendar offers for an event, written by the calendar's owner. Someone asks for it with a community.lexicon.calendar.submission that names it; it is taken once the owner writes a community.lexicon.calendar.listing with status #listed that names it (if two do, the one with the lower record key holds it). Whether a slot is taken is never stored on the slot: it is read from the listings, so the slot record has one writer and no second copy of the truth.
 */
export const main = v.pipe(
  lex.record(
    "community.lexicon.calendar.slot",
    {
      calendar: v.pipe(
        v.string(),
        lex.atUri(),
        v.description(
          "The community.lexicon.calendar.calendar this slot belongs to, in the same repository."
        )
      ),
      startsAt: v.pipe(
        v.string(),
        lex.datetime(),
        v.description(
          "When the slot begins. An event fits the slot when it starts no earlier than this."
        )
      ),
      endsAt: v.pipe(
        v.string(),
        lex.datetime(),
        v.description(
          "When the slot ends, later than startsAt. An event fits the slot when it ends no later than this."
        )
      ),
      status: v.optional(
        v.pipe(
          v.string(),
          lex.knownValues([
            "community.lexicon.calendar.slot#open",
            "community.lexicon.calendar.slot#closed"
          ]),
          v.description(
            "Whether the slot takes new submissions. Closing a slot does not take a listed event off it."
          )
        ),
        "community.lexicon.calendar.slot#open"
      ),
      name: v.optional(
        v.pipe(
          v.string(),
          v.maxBytes(640),
          v.maxGraphemes(64),
          v.description("A short label, e.g. \"Thursday quiz night\".")
        )
      ),
      description: v.optional(
        v.pipe(
          v.string(),
          v.maxBytes(30000),
          v.maxGraphemes(3000),
          v.description(
            "What the calendar's owner offers or expects in this slot, shown to people who might ask for it."
          )
        )
      ),
      createdAt: v.pipe(
        v.string(),
        lex.datetime(),
        v.description("Client-declared timestamp when the slot was created.")
      )
    },
    { key: "tid" }
  ),
  v.description(
    "A span of time a calendar offers for an event, written by the calendar's owner. Someone asks for it with a community.lexicon.calendar.submission that names it; it is taken once the owner writes a community.lexicon.calendar.listing with status #listed that names it (if two do, the one with the lower record key holds it). Whether a slot is taken is never stored on the slot: it is read from the listings, so the slot record has one writer and no second copy of the truth."
  )
);

/**
 * The slot takes submissions.
 */
export const open = v.pipe(
  lex.token("community.lexicon.calendar.slot#open"),
  v.description("The slot takes submissions.")
);

/**
 * The slot takes no new submissions.
 */
export const closed = v.pipe(
  lex.token("community.lexicon.calendar.slot#closed"),
  v.description("The slot takes no new submissions.")
);

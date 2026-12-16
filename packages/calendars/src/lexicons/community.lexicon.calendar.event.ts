// Generated from the community.lexicon.calendar.event Lexicon by Valicon. Do not edit.
import * as v from "valibot";
import * as lex from "@saeris/valicon";
import * as CommunityLexiconLocationAddress from "./community.lexicon.location.address.js";
import * as CommunityLexiconLocationFsq from "./community.lexicon.location.fsq.js";
import * as CommunityLexiconLocationGeo from "./community.lexicon.location.geo.js";
import * as CommunityLexiconLocationHthree from "./community.lexicon.location.hthree.js";

/**
 * A URI associated with the event.
 */
export const uri = v.pipe(
  lex.object("community.lexicon.calendar.event#uri", {
    uri: v.pipe(v.string(), lex.uri()),
    name: v.optional(
      v.pipe(v.string(), v.description("The display name of the URI."))
    )
  }),
  v.description("A URI associated with the event.")
);

/**
 * The mode of the event.
 */
export const mode = v.pipe(
  v.string(),
  lex.knownValues([
    "community.lexicon.calendar.event#hybrid",
    "community.lexicon.calendar.event#inperson",
    "community.lexicon.calendar.event#virtual"
  ]),
  v.description("The mode of the event."),
  lex.id("community.lexicon.calendar.event#mode")
);

/**
 * The status of the event.
 */
export const status = v.pipe(
  v.string(),
  lex.knownValues([
    "community.lexicon.calendar.event#cancelled",
    "community.lexicon.calendar.event#planned",
    "community.lexicon.calendar.event#postponed",
    "community.lexicon.calendar.event#rescheduled",
    "community.lexicon.calendar.event#scheduled"
  ]),
  v.description("The status of the event."),
  lex.id("community.lexicon.calendar.event#status")
);

/**
 * A calendar event.
 */
export const main = v.pipe(
  lex.record(
    "community.lexicon.calendar.event",
    {
      mode: v.optional(
        v.pipe(mode, v.description("The attendance mode of the event."))
      ),
      name: v.pipe(v.string(), v.description("The name of the event.")),
      uris: v.optional(
        v.pipe(v.array(uri), v.description("URIs associated with the event."))
      ),
      endsAt: v.optional(
        v.pipe(
          v.string(),
          lex.datetime(),
          v.description("Client-declared timestamp when the event ends.")
        )
      ),
      status: v.optional(v.pipe(status, v.description("The status of the event."))),
      startsAt: v.optional(
        v.pipe(
          v.string(),
          lex.datetime(),
          v.description("Client-declared timestamp when the event starts.")
        )
      ),
      createdAt: v.pipe(
        v.string(),
        lex.datetime(),
        v.description("Client-declared timestamp when the event was created.")
      ),
      locations: v.optional(
        v.pipe(
          v.array(
            lex.union([
              uri,
              v.lazy(() => CommunityLexiconLocationAddress.main),
              v.lazy(() => CommunityLexiconLocationFsq.main),
              v.lazy(() => CommunityLexiconLocationGeo.main),
              v.lazy(() => CommunityLexiconLocationHthree.main)
            ])
          ),
          v.description("The locations where the event takes place.")
        )
      ),
      description: v.optional(
        v.pipe(v.string(), v.description("The description of the event."))
      ),
      rsvpExpected: v.optional(
        v.pipe(
          v.boolean(),
          v.description("Whether a response is requested from attendees.")
        )
      )
    },
    { key: "tid" }
  ),
  v.description("A calendar event.")
);

/**
 * A hybrid event that takes place both online and offline.
 */
export const hybrid = v.pipe(
  lex.token("community.lexicon.calendar.event#hybrid"),
  v.description("A hybrid event that takes place both online and offline.")
);

/**
 * The event has been created, but not finalized.
 */
export const planned = v.pipe(
  lex.token("community.lexicon.calendar.event#planned"),
  v.description("The event has been created, but not finalized.")
);

/**
 * A virtual event that takes place online.
 */
export const virtual = v.pipe(
  lex.token("community.lexicon.calendar.event#virtual"),
  v.description("A virtual event that takes place online.")
);

/**
 * An in-person event that takes place offline.
 */
export const inperson = v.pipe(
  lex.token("community.lexicon.calendar.event#inperson"),
  v.description("An in-person event that takes place offline.")
);

/**
 * The event has been cancelled.
 */
export const cancelled = v.pipe(
  lex.token("community.lexicon.calendar.event#cancelled"),
  v.description("The event has been cancelled.")
);

/**
 * The event has been postponed and a new start date has not been set.
 */
export const postponed = v.pipe(
  lex.token("community.lexicon.calendar.event#postponed"),
  v.description(
    "The event has been postponed and a new start date has not been set."
  )
);

/**
 * The event has been created and scheduled.
 */
export const scheduled = v.pipe(
  lex.token("community.lexicon.calendar.event#scheduled"),
  v.description("The event has been created and scheduled.")
);

/**
 * The event has been rescheduled.
 */
export const rescheduled = v.pipe(
  lex.token("community.lexicon.calendar.event#rescheduled"),
  v.description("The event has been rescheduled.")
);

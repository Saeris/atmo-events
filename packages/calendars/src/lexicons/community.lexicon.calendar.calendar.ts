// Generated from the community.lexicon.calendar.calendar Lexicon by Valicon. Do not edit.
import * as v from "valibot";
import * as lex from "@saeris/valicon";
import * as CommunityLexiconCalendarEvent from "./community.lexicon.calendar.event.js";
import * as CommunityLexiconLocationAddress from "./community.lexicon.location.address.js";
import * as CommunityLexiconLocationFsq from "./community.lexicon.location.fsq.js";
import * as CommunityLexiconLocationGeo from "./community.lexicon.location.geo.js";
import * as CommunityLexiconLocationHthree from "./community.lexicon.location.hthree.js";

/**
 * A calendar that lists events, owned by the account that writes it, a person or a group account. A group owner's staff are members of its group; accounts that submit events need not be, and normally are not. The events themselves stay in their authors' repositories; the calendar lists them through community.lexicon.calendar.listing records its owner writes, takes requests through community.lexicon.calendar.submission records in their authors' repositories, and may offer open times through community.lexicon.calendar.slot records. Which accounts may submit is the calendar's submissions policy and the owner's community.lexicon.calendar.standing records; what the owner's own roles may do in the calendar is declared by community.lexicon.calendar.access. The record key `self` is not used for a calendar, because an access record keyed `self` applies to every calendar.
 */
export const main = v.pipe(
  lex.record(
    "community.lexicon.calendar.calendar",
    {
      name: v.pipe(
        v.string(),
        v.maxBytes(640),
        v.maxGraphemes(64),
        v.description("The calendar's name, e.g. \"Live at the Taproom\".")
      ),
      description: v.optional(
        v.pipe(
          v.string(),
          v.maxBytes(30000),
          v.maxGraphemes(3000),
          v.description(
            "What the calendar is for, shown to visitors and to people who might submit events to it."
          )
        )
      ),
      locations: v.optional(
        v.pipe(
          v.array(
            lex.union([
              v.lazy(() => CommunityLexiconCalendarEvent.uri),
              v.lazy(() => CommunityLexiconLocationAddress.main),
              v.lazy(() => CommunityLexiconLocationFsq.main),
              v.lazy(() => CommunityLexiconLocationGeo.main),
              v.lazy(() => CommunityLexiconLocationHthree.main)
            ])
          ),
          v.description(
            "Where the calendar's events usually happen, in the same form as community.lexicon.calendar.event's locations, so a new event can copy the value unchanged. Prefer a reference to a place: an ATGeo URN (urn:atgeo:{dataset}:{collection}:{id}) or an org.atgeo.place at:// URI in a community.lexicon.calendar.event#uri. This is the calendar owner's public place; never write anyone else's location here. Each event still says where it is."
          )
        )
      ),
      submissions: v.optional(
        v.pipe(
          v.string(),
          lex.knownValues([
            "community.lexicon.calendar.calendar#open",
            "community.lexicon.calendar.calendar#standingOnly",
            "community.lexicon.calendar.calendar#closed"
          ]),
          v.description(
            "Which accounts may ask to have their events listed, with a community.lexicon.calendar.submission. Readers treat an unknown value as #closed. Whoever may submit, the owner decides each submission. Membership of the owner's group gives nothing here: the owner's own staff list events directly."
          )
        ),
        "community.lexicon.calendar.calendar#closed"
      ),
      exclusive: v.optional(
        v.pipe(
          v.boolean(),
          v.description(
            "Whether the calendar's time is exclusive, as a room's is: if true, the owner lists no event whose time overlaps another listed event's, with or without slots. If two listed events overlap all the same, as two writers at once can leave them, readers show the one whose listing has the lower record key."
          )
        ),
        false
      ),
      timezone: v.optional(
        v.pipe(
          v.string(),
          v.maxBytes(64),
          v.description(
            "IANA time zone name, e.g. Europe/Berlin, for showing slots and events in the owner's local time. Times on slots and events are absolute; this only affects display."
          )
        )
      ),
      createdAt: v.pipe(
        v.string(),
        lex.datetime(),
        v.description(
          "Client-declared timestamp when the calendar was created."
        )
      )
    },
    { key: "any" }
  ),
  v.description(
    "A calendar that lists events, owned by the account that writes it, a person or a group account. A group owner's staff are members of its group; accounts that submit events need not be, and normally are not. The events themselves stay in their authors' repositories; the calendar lists them through community.lexicon.calendar.listing records its owner writes, takes requests through community.lexicon.calendar.submission records in their authors' repositories, and may offer open times through community.lexicon.calendar.slot records. Which accounts may submit is the calendar's submissions policy and the owner's community.lexicon.calendar.standing records; what the owner's own roles may do in the calendar is declared by community.lexicon.calendar.access. The record key `self` is not used for a calendar, because an access record keyed `self` applies to every calendar."
  )
);

/**
 * Any account, a person or a group, may submit its own events.
 */
export const open = v.pipe(
  lex.token("community.lexicon.calendar.calendar#open"),
  v.description("Any account, a person or a group, may submit its own events.")
);

/**
 * Only accounts the owner has given standing, with a community.lexicon.calendar.standing record for this calendar or for all of the owner's calendars, may submit their own events.
 */
export const standingOnly = v.pipe(
  lex.token("community.lexicon.calendar.calendar#standingOnly"),
  v.description(
    "Only accounts the owner has given standing, with a community.lexicon.calendar.standing record for this calendar or for all of the owner's calendars, may submit their own events."
  )
);

/**
 * The calendar takes no submissions; only its owner lists events on it.
 */
export const closed = v.pipe(
  lex.token("community.lexicon.calendar.calendar#closed"),
  v.description(
    "The calendar takes no submissions; only its owner lists events on it."
  )
);

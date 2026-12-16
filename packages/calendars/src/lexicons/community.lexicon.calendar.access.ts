// Generated from the community.lexicon.calendar.access Lexicon by Valicon. Do not edit.
import * as v from "valibot";
import * as lex from "@saeris/valicon";

/**
 * One role's capabilities, the shape of org.atgrp.policy#grant. Readers ignore capabilities they do not know, so a newer one never widens what an older reader allows.
 */
export const grant = v.pipe(
  lex.object("community.lexicon.calendar.access#grant", {
    role: v.pipe(
      v.string(),
      lex.recordKey(),
      v.description("An org.atgrp.role record's key.")
    ),
    capabilities: v.pipe(
      v.array(
        v.pipe(
          v.string(),
          v.minBytes(1),
          v.maxBytes(128),
          lex.knownValues([
            "community.lexicon.calendar.access#administrator",
            "community.lexicon.calendar.access#createCalendar",
            "community.lexicon.calendar.access#editCalendar",
            "community.lexicon.calendar.access#manageAccess",
            "community.lexicon.calendar.access#manageSlots",
            "community.lexicon.calendar.access#manageListings"
          ])
        )
      ),
      v.maxLength(50)
    )
  }),
  v.description(
    "One role's capabilities, the shape of org.atgrp.policy#grant. Readers ignore capabilities they do not know, so a newer one never widens what an older reader allows."
  )
);

/**
 * What each of a group's roles may do in its calendars: the calendar's own declaration of the app-level access that Atmosphere Groups leaves to each modality's lexicon. Written by the group (the calendar's owner). The record with key `self` applies to every calendar of the group, like an org.atgrp.role record's group-wide grants; a record keyed by a calendar's record key applies to that calendar only, like an org.atgrp.policy for one space. What a member may do in a calendar is the union of what their roles get from both, with no deny. Roles are org.atgrp.role record keys; capabilities are the tokens this lexicon defines. It is for the owner's own staff, who run the calendars: who may submit events is not a role's to say, but the calendar's submissions policy and the owner's community.lexicon.calendar.standing records, so a submitter never needs to be a member. It names the group's roles by key and says what each may do, never who holds them.
 */
export const main = v.pipe(
  lex.record(
    "community.lexicon.calendar.access",
    {
      grants: v.pipe(
        v.array(grant),
        v.maxLength(100),
        v.description("At most one entry per role.")
      )
    },
    { key: "any" }
  ),
  v.description(
    "What each of a group's roles may do in its calendars: the calendar's own declaration of the app-level access that Atmosphere Groups leaves to each modality's lexicon. Written by the group (the calendar's owner). The record with key `self` applies to every calendar of the group, like an org.atgrp.role record's group-wide grants; a record keyed by a calendar's record key applies to that calendar only, like an org.atgrp.policy for one space. What a member may do in a calendar is the union of what their roles get from both, with no deny. Roles are org.atgrp.role record keys; capabilities are the tokens this lexicon defines. It is for the owner's own staff, who run the calendars: who may submit events is not a role's to say, but the calendar's submissions policy and the owner's community.lexicon.calendar.standing records, so a submitter never needs to be a member. It names the group's roles by key and says what each may do, never who holds them."
  )
);

/**
 * Everything in every calendar of the group, including anything added later. Counts only when given for every calendar.
 */
export const administrator = v.pipe(
  lex.token("community.lexicon.calendar.access#administrator"),
  v.description(
    "Everything in every calendar of the group, including anything added later. Counts only when given for every calendar."
  )
);

/**
 * Create the group's calendars, and delete one with every slot and listing in it. Counts only when given for every calendar.
 */
export const createCalendar = v.pipe(
  lex.token("community.lexicon.calendar.access#createCalendar"),
  v.description(
    "Create the group's calendars, and delete one with every slot and listing in it. Counts only when given for every calendar."
  )
);

/**
 * Change a calendar's name, description, locations and time zone.
 */
export const editCalendar = v.pipe(
  lex.token("community.lexicon.calendar.access#editCalendar"),
  v.description(
    "Change a calendar's name, description, locations and time zone."
  )
);

/**
 * Change what roles may do here: only for roles the member may assign, and only giving what the member may do themselves.
 */
export const manageAccess = v.pipe(
  lex.token("community.lexicon.calendar.access#manageAccess"),
  v.description(
    "Change what roles may do here: only for roles the member may assign, and only giving what the member may do themselves."
  )
);

/**
 * Add, change, close and remove the openings a calendar offers.
 */
export const manageSlots = v.pipe(
  lex.token("community.lexicon.calendar.access#manageSlots"),
  v.description("Add, change, close and remove the openings a calendar offers.")
);

/**
 * Accept and decline submissions, list events directly, take any event off a calendar, and say which accounts may submit to it.
 */
export const manageListings = v.pipe(
  lex.token("community.lexicon.calendar.access#manageListings"),
  v.description(
    "Accept and decline submissions, list events directly, take any event off a calendar, and say which accounts may submit to it."
  )
);

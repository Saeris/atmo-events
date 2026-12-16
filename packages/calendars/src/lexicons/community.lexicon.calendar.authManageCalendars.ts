// Generated from the community.lexicon.calendar.authManageCalendars Lexicon by Valicon. Do not edit.
import * as v from "valibot";
import * as lex from "@saeris/valicon";

/**
 * For sessions on the account that owns the calendars, a person's or an Atmosphere Groups group account. Writes the calendars, slots, listings and standing records in the account's public repository; writes community.lexicon.calendar.decline and community.lexicon.calendar.note records into other accounts' community.lexicon.calendar.inbox spaces, reading back only its own there; and reads the account's own inbox. A permission set is an upper bound: on a group account a session gets only what the authorizing member's roles grant. It cannot tell one calendar from another, so where one trusted app holds a shared group session and checks each member's community.lexicon.calendar.access capabilities before writing for them, the group's roles should not carry this set themselves. Who may do what is a separate set, community.lexicon.calendar.authManageCalendarAccess. Submissions are written by their authors in their own repositories, with community.lexicon.calendar.authSubmitToCalendars, and are not part of this set.
 */
export const main = lex.permissionSet("community.lexicon.calendar.authManageCalendars", {
  description: "For sessions on the account that owns the calendars, a person's or an Atmosphere Groups group account. Writes the calendars, slots, listings and standing records in the account's public repository; writes community.lexicon.calendar.decline and community.lexicon.calendar.note records into other accounts' community.lexicon.calendar.inbox spaces, reading back only its own there; and reads the account's own inbox. A permission set is an upper bound: on a group account a session gets only what the authorizing member's roles grant. It cannot tell one calendar from another, so where one trusted app holds a shared group session and checks each member's community.lexicon.calendar.access capabilities before writing for them, the group's roles should not carry this set themselves. Who may do what is a separate set, community.lexicon.calendar.authManageCalendarAccess. Submissions are written by their authors in their own repositories, with community.lexicon.calendar.authSubmitToCalendars, and are not part of this set.",
  title: "Manage calendars",
  detail: "Create and edit the account's event calendars, their open slots, which events they list and which accounts may submit to them, and answer submissions privately.",
  permissions: [
    {
      type: "permission",
      resource: "repo",
      collection: [
        "community.lexicon.calendar.calendar",
        "community.lexicon.calendar.slot",
        "community.lexicon.calendar.listing",
        "community.lexicon.calendar.standing"
      ]
    },
    {
      type: "permission",
      resource: "space",
      spaceType: "community.lexicon.calendar.inbox",
      authority: "*",
      collection: ["community.lexicon.calendar.decline", "community.lexicon.calendar.note"],
      action: ["read_self", "create"]
    },
    {
      type: "permission",
      resource: "space",
      spaceType: "community.lexicon.calendar.inbox",
      authority: "self",
      action: ["read"]
    }
  ]
});

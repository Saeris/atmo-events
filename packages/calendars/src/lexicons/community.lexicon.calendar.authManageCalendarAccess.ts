// Generated from the community.lexicon.calendar.authManageCalendarAccess Lexicon by Valicon. Do not edit.
import * as v from "valibot";
import * as lex from "@saeris/valicon";

/**
 * For sessions on the account that owns the calendars, such as an Atmosphere Groups group account. Writes community.lexicon.calendar.access records in the account's public repository only, kept apart from community.lexicon.calendar.authManageCalendars so that running a calendar's slots and listings never carries the power to change who may do so. A permission set is an upper bound: on a group account a session gets only what the authorizing member's roles grant. Where one trusted app holds a shared group session and checks each member's capabilities before writing for them, the group's roles should not carry this set themselves.
 */
export const main = lex.permissionSet("community.lexicon.calendar.authManageCalendarAccess", {
  description: "For sessions on the account that owns the calendars, such as an Atmosphere Groups group account. Writes community.lexicon.calendar.access records in the account's public repository only, kept apart from community.lexicon.calendar.authManageCalendars so that running a calendar's slots and listings never carries the power to change who may do so. A permission set is an upper bound: on a group account a session gets only what the authorizing member's roles grant. Where one trusted app holds a shared group session and checks each member's capabilities before writing for them, the group's roles should not carry this set themselves.",
  title: "Manage who may do what in calendars",
  detail: "Change what each of the account's roles may do in its event calendars.",
  permissions: [
    {
      type: "permission",
      resource: "repo",
      collection: ["community.lexicon.calendar.access"]
    }
  ]
});

// Generated from the community.lexicon.calendar.authSubmitToCalendars Lexicon by Valicon. Do not edit.
import * as v from "valibot";
import * as lex from "@saeris/valicon";

/**
 * For sessions on an account that submits its own events to other accounts' calendars, a person's or a group's. Writes community.lexicon.calendar.submission records in the account's public repository; writes community.lexicon.calendar.note records into calendar owners' community.lexicon.calendar.inbox spaces, reading back only its own there; and reads the account's own inbox, where owners' notes and declines arrive. It never makes the account a member of the calendar owner's group, and writes nothing of the owner's.
 */
export const main = lex.permissionSet("community.lexicon.calendar.authSubmitToCalendars", {
  description: "For sessions on an account that submits its own events to other accounts' calendars, a person's or a group's. Writes community.lexicon.calendar.submission records in the account's public repository; writes community.lexicon.calendar.note records into calendar owners' community.lexicon.calendar.inbox spaces, reading back only its own there; and reads the account's own inbox, where owners' notes and declines arrive. It never makes the account a member of the calendar owner's group, and writes nothing of the owner's.",
  title: "Submit events to calendars",
  detail: "Ask other accounts' calendars to list your events, and write to their owners about what you asked.",
  permissions: [
    {
      type: "permission",
      resource: "repo",
      collection: ["community.lexicon.calendar.submission"]
    },
    {
      type: "permission",
      resource: "space",
      spaceType: "community.lexicon.calendar.inbox",
      authority: "*",
      collection: ["community.lexicon.calendar.note"],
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

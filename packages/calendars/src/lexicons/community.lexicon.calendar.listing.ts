// Generated from the community.lexicon.calendar.listing Lexicon by Valicon. Do not edit.
import * as v from "valibot";
import * as lex from "@saeris/valicon";

/**
 * A calendar owner's word on one event: that it is on the calendar, or that it was taken off. Written by the calendar's owner, never by the event's author, so the owner controls the calendar and the author controls the event. Staff take an event off the calendar by changing its listing to #unlisted, never by touching the event. A listing that answered a submission names it, so the same submission is never answered twice; an unlisted listing is kept rather than deleted for the same reason. An event is listed at most once on a calendar: when its author moves it and the owner accepts the new submission, the owner updates this listing to name that submission and the slot it now holds, and the submission it replaced counts as answered. A submission the owner turns down gets no listing: a refusal is not published. When two #listed listings name one slot, the one with the lower record key holds it.
 */
export const main = v.pipe(
  lex.record(
    "community.lexicon.calendar.listing",
    {
      calendar: v.pipe(
        v.string(),
        lex.atUri(),
        v.description(
          "The community.lexicon.calendar.calendar, in the same repository."
        )
      ),
      event: v.pipe(
        v.string(),
        lex.atUri(),
        v.description(
          "The community.lexicon.calendar.event, in its author's repository. An at-uri rather than a strongRef, so the listing survives the author's edits; readers check the event's current time against the slot, and eventCid says which version was approved."
        )
      ),
      status: v.pipe(
        v.string(),
        lex.knownValues([
          "community.lexicon.calendar.listing#listed",
          "community.lexicon.calendar.listing#unlisted"
        ]),
        v.description(
          "Whether the event is on the calendar. Readers treat an unknown value as not listed."
        )
      ),
      slot: v.optional(
        v.pipe(
          v.string(),
          lex.atUri(),
          v.description(
            "The community.lexicon.calendar.slot the event holds, if any. An event can be listed without one. If another #listed listing names the same slot, the one with the lower record key holds it."
          )
        )
      ),
      startsAt: v.optional(
        v.pipe(
          v.string(),
          lex.datetime(),
          v.description(
            "When the event started when the owner listed it, or last accepted a move of it: with endsAt, the time the owner confirmed. Without a slot, readers show the event only while its time lies within this span, and an exclusive calendar keeps the span taken while the event is elsewhere. With a slot, the slot's span is what was confirmed. A listing without it confirms no time of its own."
          )
        )
      ),
      endsAt: v.optional(
        v.pipe(
          v.string(),
          lex.datetime(),
          v.description(
            "When the event ended when the owner listed it, or last accepted a move of it. See startsAt."
          )
        )
      ),
      eventCid: v.optional(
        v.pipe(
          v.string(),
          lex.cid(),
          v.description(
            "The CID of the event record as it was when the owner listed it, or last accepted a move of it: the version the owner approved. Readers compare it with the event's current CID to say when the event has changed since; a change alone does not take the event off the calendar."
          )
        )
      ),
      submission: v.optional(
        v.pipe(
          v.string(),
          lex.atUri(),
          v.description(
            "The community.lexicon.calendar.submission this listing answers, if it answers one: the latest accepted, when the event has been moved."
          )
        )
      ),
      createdAt: v.pipe(
        v.string(),
        lex.datetime(),
        v.description("Client-declared timestamp when the listing was created.")
      ),
      updatedAt: v.optional(
        v.pipe(
          v.string(),
          lex.datetime(),
          v.description(
            "Client-declared timestamp of the last change of status."
          )
        )
      )
    },
    { key: "tid" }
  ),
  v.description(
    "A calendar owner's word on one event: that it is on the calendar, or that it was taken off. Written by the calendar's owner, never by the event's author, so the owner controls the calendar and the author controls the event. Staff take an event off the calendar by changing its listing to #unlisted, never by touching the event. A listing that answered a submission names it, so the same submission is never answered twice; an unlisted listing is kept rather than deleted for the same reason. An event is listed at most once on a calendar: when its author moves it and the owner accepts the new submission, the owner updates this listing to name that submission and the slot it now holds, and the submission it replaced counts as answered. A submission the owner turns down gets no listing: a refusal is not published. When two #listed listings name one slot, the one with the lower record key holds it."
  )
);

/**
 * The event is on the calendar.
 */
export const listed = v.pipe(
  lex.token("community.lexicon.calendar.listing#listed"),
  v.description("The event is on the calendar.")
);

/**
 * The event was on the calendar and has been taken off, by the owner's staff or at its author's request.
 */
export const unlisted = v.pipe(
  lex.token("community.lexicon.calendar.listing#unlisted"),
  v.description(
    "The event was on the calendar and has been taken off, by the owner's staff or at its author's request."
  )
);

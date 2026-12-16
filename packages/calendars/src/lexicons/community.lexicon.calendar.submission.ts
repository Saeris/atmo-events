// Generated from the community.lexicon.calendar.submission Lexicon by Valicon. Do not edit.
import * as v from "valibot";
import * as lex from "@saeris/valicon";

/**
 * A request to list one's own event on a calendar, written by the event's author in their own repository. It may name one of the calendar's slots, which makes it a request for that opening; without one, it asks only to be listed. A submission is a request, not a booking: the event is on the calendar only once the calendar's owner answers with a community.lexicon.calendar.listing that names this submission. It carries no status of its own, because its author cannot be the one to say it was accepted; read the answer from the listings. A submission the owner turns down gets no public answer. Delete the submission to withdraw it. To move an event that is already listed, change the event and write a new submission for it naming the slot it now fits, if any; while that waits, the event stays in its old slot and is hidden at the new time.
 */
export const main = v.pipe(
  lex.record(
    "community.lexicon.calendar.submission",
    {
      calendar: v.pipe(
        v.string(),
        lex.atUri(),
        v.description(
          "The community.lexicon.calendar.calendar asked to list the event."
        )
      ),
      slot: v.optional(
        v.pipe(
          v.string(),
          lex.atUri(),
          v.description(
            "A community.lexicon.calendar.slot of that calendar for the event to take, if the request is for one. It must belong to the calendar named above."
          )
        )
      ),
      event: v.pipe(
        v.string(),
        lex.atUri(),
        v.description(
          "The community.lexicon.calendar.event to list. It must be the submitter's own: calendars refuse a submission whose event is in another repository, so nobody's event is put forward without a record of its author's. An at-uri rather than a strongRef: the author keeps editing the event, and the submission is about the event, not one version of it."
        )
      ),
      series: v.optional(
        v.pipe(
          v.string(),
          lex.tid(),
          v.description(
            "Marks submissions made together, such as a run of dates booked at once: the submitter gives each submission of the run the same value, a TID it makes once for the run. Each submission still names one real event and is answered on its own; the owner may accept some and decline others, and answers them in order, so no two take one slot or overlapping time."
          )
        )
      ),
      createdAt: v.pipe(
        v.string(),
        lex.datetime(),
        v.description("Client-declared timestamp when the submission was made.")
      )
    },
    { key: "tid" }
  ),
  v.description(
    "A request to list one's own event on a calendar, written by the event's author in their own repository. It may name one of the calendar's slots, which makes it a request for that opening; without one, it asks only to be listed. A submission is a request, not a booking: the event is on the calendar only once the calendar's owner answers with a community.lexicon.calendar.listing that names this submission. It carries no status of its own, because its author cannot be the one to say it was accepted; read the answer from the listings. A submission the owner turns down gets no public answer. Delete the submission to withdraw it. To move an event that is already listed, change the event and write a new submission for it naming the slot it now fits, if any; while that waits, the event stays in its old slot and is hidden at the new time."
  )
);

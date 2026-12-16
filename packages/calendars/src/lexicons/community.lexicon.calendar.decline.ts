// Generated from the community.lexicon.calendar.decline Lexicon by Valicon. Do not edit.
import * as v from "valibot";
import * as lex from "@saeris/valicon";

/**
 * A calendar owner's private word that it has declined a submission, written by the owner into the submitter's community.lexicon.calendar.inbox. A decline is never public: to everyone but the owner and the submitter, a declined submission looks unanswered. Only a decline written by the owner of the calendar it names counts, since anyone may write in an inbox. The owner can read back the declines it wrote. To explain a decline, write a community.lexicon.calendar.note beside it.
 */
export const main = v.pipe(
  lex.record(
    "community.lexicon.calendar.decline",
    {
      submission: v.pipe(
        v.string(),
        lex.atUri(),
        v.description("The community.lexicon.calendar.submission declined.")
      ),
      calendar: v.pipe(
        v.string(),
        lex.atUri(),
        v.description(
          "The community.lexicon.calendar.calendar it was submitted to, in the repository of the account that writes this decline."
        )
      ),
      createdAt: v.pipe(
        v.string(),
        lex.datetime(),
        v.description(
          "Client-declared timestamp when the submission was declined."
        )
      )
    },
    { key: "tid" }
  ),
  v.description(
    "A calendar owner's private word that it has declined a submission, written by the owner into the submitter's community.lexicon.calendar.inbox. A decline is never public: to everyone but the owner and the submitter, a declined submission looks unanswered. Only a decline written by the owner of the calendar it names counts, since anyone may write in an inbox. The owner can read back the declines it wrote. To explain a decline, write a community.lexicon.calendar.note beside it."
  )
);

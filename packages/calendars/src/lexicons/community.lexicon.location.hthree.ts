// Generated from the community.lexicon.location.hthree Lexicon by Valicon. Do not edit.
import * as v from "valibot";
import * as lex from "@saeris/valicon";

/**
 * A physical location in the form of a H3 encoded location.
 */
export const main = v.pipe(
  lex.object("community.lexicon.location.hthree", {
    name: v.optional(v.pipe(v.string(), v.description("The name of the location."))),
    value: v.pipe(v.string(), v.description("The h3 encoded location."))
  }),
  v.description("A physical location in the form of a H3 encoded location.")
);

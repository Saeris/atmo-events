// Generated from the community.lexicon.location.geo Lexicon by Valicon. Do not edit.
import * as v from "valibot";
import * as lex from "@saeris/valicon";

/**
 * A physical location in the form of a WGS84 coordinate.
 */
export const main = v.pipe(
  lex.object("community.lexicon.location.geo", {
    name: v.optional(v.pipe(v.string(), v.description("The name of the location."))),
    altitude: v.optional(v.string()),
    latitude: v.string(),
    longitude: v.string()
  }),
  v.description("A physical location in the form of a WGS84 coordinate.")
);

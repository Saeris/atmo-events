// Generated from the community.lexicon.location.fsq Lexicon by Valicon. Do not edit.
import * as v from "valibot";
import * as lex from "@saeris/valicon";

/**
 * A physical location contained in the Foursquare Open Source Places dataset.
 */
export const main = v.pipe(
  lex.object("community.lexicon.location.fsq", {
    name: v.optional(v.pipe(v.string(), v.description("The name of the location."))),
    latitude: v.optional(v.string()),
    longitude: v.optional(v.string()),
    fsq_place_id: v.pipe(
      v.string(),
      v.description("The unique identifier of a Foursquare POI.")
    )
  }),
  v.description(
    "A physical location contained in the Foursquare Open Source Places dataset."
  )
);

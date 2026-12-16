// Generated from the community.lexicon.location.address Lexicon by Valicon. Do not edit.
import * as v from "valibot";
import * as lex from "@saeris/valicon";

/**
 * A physical location in the form of a street address.
 */
export const main = v.pipe(
  lex.object("community.lexicon.location.address", {
    name: v.optional(v.pipe(v.string(), v.description("The name of the location."))),
    region: v.optional(
      v.pipe(
        v.string(),
        v.description(
          "The administrative region of the country. For example, a state in the USA."
        )
      )
    ),
    street: v.optional(v.pipe(v.string(), v.description("The street address."))),
    country: v.pipe(
      v.string(),
      v.minBytes(2),
      v.maxBytes(10),
      v.description("The ISO 3166 country code. Preferably the 2-letter code.")
    ),
    locality: v.optional(
      v.pipe(
        v.string(),
        v.description(
          "The locality of the region. For example, a city in the USA."
        )
      )
    ),
    postalCode: v.optional(
      v.pipe(v.string(), v.description("The postal code of the location."))
    )
  }),
  v.description("A physical location in the form of a street address.")
);

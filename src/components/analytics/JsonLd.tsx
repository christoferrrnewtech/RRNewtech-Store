/**
 * A schema.org block for search engines. `<` is escaped because names and descriptions come from
 * the admin, and one containing "</script>" would otherwise end the tag early.
 */
export function JsonLd({ data }: { data: object }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}

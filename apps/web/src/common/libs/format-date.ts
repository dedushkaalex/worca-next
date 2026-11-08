const DATE_TIME_FORMATTER = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
})

/** Formats an instant for display. Framework-agnostic: takes a plain `Date`,
 *  never a contract type, so any layer can use it. */
export const formatDateTime = (value: Date): string => DATE_TIME_FORMATTER.format(value)

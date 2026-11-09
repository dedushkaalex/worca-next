/** Safe diff renderer: no HTML injection, line prefix drives the tone. */
export const DiffPre = ({ text }: { readonly text: string }) => {
  const occurrences = new Map<string, number>()

  const rows = text.split("\n").map((line) => {
    const occurrence = occurrences.get(line) ?? 0

    occurrences.set(line, occurrence + 1)

    return { line, key: `${line}#${occurrence}` }
  })

  return (
    <pre
      aria-label="Diff"
      className="max-h-96 overflow-auto rounded-sm border border-border bg-surface p-3 text-caption leading-relaxed"
    >
      {rows.map(({ line, key }) => {
        const tone =
          line.startsWith("+++") || line.startsWith("---") || line.startsWith("@@")
            ? "text-muted-foreground"
            : line.startsWith("+")
              ? "text-status-success-ink"
              : line.startsWith("-")
                ? "text-status-danger-ink"
                : "text-foreground"

        return (
          <span key={key} className={`block whitespace-pre-wrap ${tone}`}>
            {line}
          </span>
        )
      })}
    </pre>
  )
}

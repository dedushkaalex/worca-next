export type EngineSelectorProps = {
  readonly value: "mock" | "real"
  readonly onChange: (value: "mock" | "real") => void
}

/** Engine choice: only the mock engine is honoured today (T5.1b-1), so the real
 *  option is disabled with an explanation instead of pretending to work. */
export const EngineSelector = ({ value, onChange }: EngineSelectorProps) => (
  <fieldset className="flex flex-col gap-2">
    <legend className="text-label text-foreground">Engine</legend>
    <div className="flex items-center gap-2">
      <input
        id="engine-mock"
        type="radio"
        name="engine"
        value="mock"
        checked={value === "mock"}
        onChange={() => {
          onChange("mock")
        }}
      />
      <label htmlFor="engine-mock" className="text-body">
        Mock engine
      </label>
    </div>
    <p className="text-caption text-muted-foreground">
      Mock engine — real engines arrive with T5.2.
    </p>
    <div className="flex items-center gap-2">
      <input
        id="engine-real"
        type="radio"
        name="engine"
        value="real"
        checked={value === "real"}
        readOnly
        disabled
        aria-describedby="engine-real-description"
      />
      <label htmlFor="engine-real" className="text-body text-muted-foreground">
        Real engine
      </label>
    </div>
    <p id="engine-real-description" className="text-caption text-muted-foreground">
      Real engines arrive with T5.2; the mock engine is the only engine today.
    </p>
  </fieldset>
)

export type EngineSelectorProps = {
  readonly value: "mock" | "real"
  readonly onChange: (value: "mock" | "real") => void
}

/** Engine choice: mock is deterministic and offline; real runs through the
 *  server's OMP adapter (needs `omp` installed and logged in on the server). */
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
      Mock engine — deterministic, no provider calls.
    </p>
    <div className="flex items-center gap-2">
      <input
        id="engine-real"
        type="radio"
        name="engine"
        value="real"
        checked={value === "real"}
        onChange={() => {
          onChange("real")
        }}
        aria-describedby="engine-real-description"
      />
      <label htmlFor="engine-real" className="text-body">
        Real engine (OMP)
      </label>
    </div>
    <p id="engine-real-description" className="text-caption text-muted-foreground">
      Runs through OMP on the server; needs `omp` installed and logged in there.
    </p>
  </fieldset>
)

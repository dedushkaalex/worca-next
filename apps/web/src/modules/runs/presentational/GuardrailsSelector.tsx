import { GUARDRAIL_MODES, type GuardrailsMode } from "@worca-next/contracts"

export type GuardrailsSelectorProps = {
  /** `undefined` = inherit the server default (field absent from the request). */
  readonly value: GuardrailsMode | undefined
  readonly onChange: (value: GuardrailsMode | undefined) => void
}

const DESCRIPTION: Readonly<Record<GuardrailsMode, string>> = {
  permissive: "All built-in tools, every approval auto-accepted.",
  normal: "Read/search plus edits, writes and shell; writes are accepted, other actions ask.",
  strict: "Read-only tools; policy always-ask (read-only auto-approved).",
}

const LABEL: Readonly<Record<GuardrailsMode, string>> = {
  permissive: "Permissive",
  normal: "Normal",
  strict: "Strict",
}

/** Guardrail choice for the run (not a sandbox: OMP still runs with the server's
 *  permissions). Sends `CreateRunInput.guardrails`; the server env default is
 *  only used when the field is absent. */
export const GuardrailsSelector = ({ value, onChange }: GuardrailsSelectorProps) => (
  <fieldset className="flex flex-col gap-2">
    <legend className="text-label text-foreground">Guardrails</legend>
    <div className="flex items-center gap-2">
      <input
        id="guardrails-default"
        type="radio"
        name="guardrails"
        value="default"
        checked={value === undefined}
        onChange={() => {
          const unset: GuardrailsMode | undefined = undefined

          onChange(unset)
        }}
        aria-describedby="guardrails-description"
      />
      <label htmlFor="guardrails-default" className="text-body">
        Server default
      </label>
    </div>
    {GUARDRAIL_MODES.map((mode) => (
      <div key={mode} className="flex items-center gap-2">
        <input
          id={`guardrails-${mode}`}
          type="radio"
          name="guardrails"
          value={mode}
          checked={value === mode}
          onChange={() => {
            onChange(mode)
          }}
          aria-describedby="guardrails-description"
        />
        <label htmlFor={`guardrails-${mode}`} className="text-body">
          {LABEL[mode]}
        </label>
      </div>
    ))}
    <p id="guardrails-description" className="text-caption text-muted-foreground">
      {value === undefined
        ? "Uses WORCA_OMP_GUARDRAILS on the server, or normal when unset."
        : DESCRIPTION[value]}
    </p>
  </fieldset>
)

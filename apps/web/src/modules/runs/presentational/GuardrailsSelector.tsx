import { GUARDRAIL_MODES, type GuardrailsMode } from "@worca-next/contracts"

export type GuardrailsSelectorProps = {
  readonly value: GuardrailsMode
  readonly onChange: (value: GuardrailsMode) => void
}

const DESCRIPTION: Readonly<Record<GuardrailsMode, string>> = {
  permissive: "All built-in tools, every approval auto-accepted.",
  normal: "Read/search plus edits, writes and shell; writes are accepted, other actions ask.",
  strict: "Read-only tools, no shell or network edits; every action still asks.",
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
          aria-describedby={`guardrails-${mode}-description`}
        />
        <label htmlFor={`guardrails-${mode}`} className="text-body">
          {LABEL[mode]}
        </label>
      </div>
    ))}
    <p id={`guardrails-${value}-description`} className="text-caption text-muted-foreground">
      {DESCRIPTION[value]}
    </p>
  </fieldset>
)

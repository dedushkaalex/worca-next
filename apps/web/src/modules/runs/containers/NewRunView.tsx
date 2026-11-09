import { useRef } from "react"
import { Button } from "@/common/ui/button"
import { ErrorState } from "@/common/ui/error-state"
import { Field } from "@/common/ui/field"
import { Textarea } from "@/common/ui/textarea"
import { DiscardPromptConfirm } from "../presentational/DiscardPromptConfirm"
import { EngineSelector } from "../presentational/EngineSelector"
import { GuardrailsSelector } from "../presentational/GuardrailsSelector"
import { NewRunHeader } from "../presentational/NewRunHeader"
import { useNewRunForm } from "../model/use-new-run-form"

/** `/runs/new`: the minimal T6.3a form — prompt + the engine selector (mock default).
 *  Create is one POST; success replaces the route with the new run's detail. */
export const NewRunView = () => {
  const promptRef = useRef<HTMLTextAreaElement>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)

  const form = useNewRunForm(promptRef, confirmRef, () => {
    cancelRef.current?.focus()
  })

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6">
      <NewRunHeader />
      <form
        className="flex flex-col gap-6 rounded-md border border-border bg-card p-6"
        onSubmit={(event) => {
          event.preventDefault()
          void form.performSubmit()
        }}
      >
        <Field
          id="prompt"
          label="What should the run do?"
          required
          error={form.errorMessage}
          description={<span>{form.prompt.length} characters</span>}
        >
          <Textarea
            ref={promptRef}
            name="prompt"
            value={form.prompt}
            rows={8}
            invalid={form.errorMessage !== undefined}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => {
              form.changePrompt(event.target.value)
            }}
          />
        </Field>
        <EngineSelector value={form.engine} onChange={form.changeEngine} />
        <GuardrailsSelector value={form.guardrails} onChange={form.changeGuardrails} />
        {form.failure === undefined || form.failure.kind === "field" ? null : (
          <ErrorState
            role="alert"
            title="Could not start the run."
            description={form.failure.message}
            note="Nothing changed."
            code={form.failure.code}
            details={form.failure.detail}
            onRetry={() => {
              void form.performSubmit()
            }}
            focusOnMount
          />
        )}
        <DiscardPromptConfirm
          open={form.confirmOpen}
          confirmRef={confirmRef}
          onKeepEditing={form.keepEditing}
          onDiscard={form.discard}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="submit"
            variant="primary"
            loading={form.isSubmitting}
            disabled={!form.canSubmit}
          >
            Start run
          </Button>
          <Button ref={cancelRef} type="button" variant="ghost" onClick={form.handleCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </div>
  )
}

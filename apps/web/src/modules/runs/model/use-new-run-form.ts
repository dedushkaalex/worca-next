import { useEvent } from "@siberiacancode/reactuse"
import { useEffect, useRef, useState, type RefObject } from "react"
import { CreateRunInputSchema, type GuardrailsMode } from "@worca-next/contracts"
import { Schema } from "effect"
import { useNavigate } from "react-router-dom"
import { ROUTES } from "@/common/config/routes"
import { useCreateRun } from "./use-create-run"

const TITLE = "New run · Runs · Worca"

const decodeCreateInput = Schema.decodeUnknownSync(Schema.toCodecJson(CreateRunInputSchema))

/** Contract validation before the POST; null means the field is empty. */
const parseCreateInput = (
  prompt: string,
  engine: "mock" | "real",
  guardrails: GuardrailsMode | undefined,
): typeof CreateRunInputSchema.Type | null => {
  const trimmed = prompt.trim()

  if (trimmed === "") {
    return null
  }

  try {
    return decodeCreateInput({
      prompt: trimmed,
      mock: engine === "mock",
      ...(guardrails === undefined ? {} : { guardrails }),
    })
  } catch {
    return null
  }
}

type NewRunEffectsParams = {
  readonly promptRef: RefObject<HTMLTextAreaElement | null>
  readonly confirmRef: RefObject<HTMLButtonElement | null>
  readonly failure: { readonly kind: string } | undefined
  readonly confirmOpen: boolean
}

/** Document title + the three focus effects; keeps the form hook small. */
const useNewRunEffects = ({
  promptRef,
  confirmRef,
  failure,
  confirmOpen,
}: NewRunEffectsParams): void => {
  useEffect(() => {
    document.title = TITLE
    promptRef.current?.focus()
  }, [promptRef])

  useEffect(() => {
    if (failure?.kind === "field") {
      promptRef.current?.focus()
    }
  }, [failure, promptRef])

  useEffect(() => {
    if (confirmOpen) {
      confirmRef.current?.focus()
    }
  }, [confirmOpen, confirmRef])
}

/** Form state, effects and handlers for `/runs/new`; the view stays a renderer. */
export const useNewRunForm = (
  promptRef: RefObject<HTMLTextAreaElement | null>,
  confirmRef: RefObject<HTMLButtonElement | null>,
  onDismissConfirm: () => void,
) => {
  const navigate = useNavigate()
  const { isSubmitting, failure, submit, clearFailure, isActive } = useCreateRun()
  const [prompt, setPrompt] = useState("")
  const [fieldError, setFieldError] = useState<string | undefined>()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [engine, setEngine] = useState<"mock" | "real">("mock")
  const [guardrails, setGuardrails] = useState<GuardrailsMode | undefined>()
  const submittingRef = useRef(false)

  useNewRunEffects({ promptRef, confirmRef, failure, confirmOpen })

  const performSubmit = useEvent(async (): Promise<void> => {
    if (submittingRef.current) {
      return
    }

    clearFailure()
    setConfirmOpen(false)

    const input = parseCreateInput(prompt, engine, guardrails)

    if (input === null) {
      setFieldError("Enter a task.")

      return
    }

    setFieldError(undefined)
    submittingRef.current = true

    const run = await submit(input)

    submittingRef.current = false

    if (run !== null && isActive()) {
      void navigate(ROUTES.run(run.id), { replace: true })
    }
  })

  const handleCancel = useEvent((): void => {
    if (isSubmitting || prompt.trim() === "") {
      void navigate(ROUTES.runs)

      return
    }

    setConfirmOpen(true)
  })

  const keepEditing = useEvent((): void => {
    setConfirmOpen(false)
    onDismissConfirm()
  })

  const discard = useEvent((): void => {
    void navigate(ROUTES.runs)
  })

  const changePrompt = useEvent((value: string): void => {
    setPrompt(value)
    clearFailure()

    if (fieldError !== undefined) {
      setFieldError(undefined)
    }
  })

  return {
    prompt,
    changePrompt,
    errorMessage: fieldError ?? (failure?.kind === "field" ? failure.message : undefined),
    canSubmit: prompt.trim() !== "" && !isSubmitting,
    engine,
    changeEngine: setEngine,
    guardrails,
    changeGuardrails: setGuardrails,
    isSubmitting,
    failure,
    confirmOpen,
    performSubmit,
    handleCancel,
    keepEditing,
    discard,
  }
}

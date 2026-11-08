import { useEvent } from "@siberiacancode/reactuse"
import { useEffect, useRef, useState, type RefObject } from "react"
import { useNavigate } from "react-router-dom"
import { ROUTES } from "@/common/config/routes"
import { useCreateRun } from "./use-create-run"

const TITLE = "New run · Runs · Worca"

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
) => {
  const navigate = useNavigate()
  const { isSubmitting, failure, submit, clearFailure } = useCreateRun()
  const [prompt, setPrompt] = useState("")
  const [fieldError, setFieldError] = useState<string | undefined>()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const leftRef = useRef(false)

  useNewRunEffects({ promptRef, confirmRef, failure, confirmOpen })

  const errorMessage = fieldError ?? (failure?.kind === "field" ? failure.message : undefined)
  const canSubmit = prompt.trim() !== "" && !isSubmitting

  const performSubmit = useEvent(async (): Promise<void> => {
    clearFailure()
    setConfirmOpen(false)

    if (prompt.trim() === "") {
      setFieldError("Enter a task.")

      return
    }

    setFieldError(undefined)

    const run = await submit({ prompt, mock: true })

    if (run !== null && !leftRef.current) {
      void navigate(ROUTES.run(run.id), { replace: true })
    }
  })

  const handleCancel = useEvent((): void => {
    if (isSubmitting || prompt.trim() === "") {
      leftRef.current = true
      void navigate(ROUTES.runs)

      return
    }

    setConfirmOpen(true)
  })

  const keepEditing = useEvent((): void => {
    setConfirmOpen(false)
  })

  const discard = useEvent((): void => {
    void navigate(ROUTES.runs)
  })

  const changePrompt = useEvent((value: string): void => {
    setPrompt(value)

    if (fieldError !== undefined) {
      setFieldError(undefined)
    }
  })

  return {
    prompt,
    changePrompt,
    errorMessage,
    canSubmit,
    isSubmitting,
    failure,
    confirmOpen,
    performSubmit,
    handleCancel,
    keepEditing,
    discard,
  }
}

export const STATUS_TONES = ["neutral", "live", "attention", "success", "danger"] as const

export type StatusTone = (typeof STATUS_TONES)[number]

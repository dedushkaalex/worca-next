import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

/** Joins Tailwind class names and lets later utilities win over earlier ones
 *  (`px-2` + `px-4` → `px-4`). The one styling helper shared by `common/ui`. */
export const cn = (...inputs: ReadonlyArray<ClassValue>): string => twMerge(clsx(inputs))

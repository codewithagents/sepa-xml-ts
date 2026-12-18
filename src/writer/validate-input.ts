import type { z } from 'zod'

/** Validate before emitting XML and retain every indexed field error in the exception. */
export function validateInput<T>(name: string, schema: z.ZodType<T>, input: T): T {
  const result = schema.safeParse(input)
  if (result.success) return result.data
  const messages = result.error.issues
    .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
    .join('; ')
  throw new Error(`Invalid ${name}: ${messages}`)
}

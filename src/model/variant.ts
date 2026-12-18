import type { z } from 'zod'
import { CreditTransferVariant, DirectDebitVariant } from '../message-types.js'
import { BASIC_ONLY, SepaCharset, type TextCharset } from './charset.js'
import { creditTransferSchemasFor, type CreditTransferDocument } from './schema.js'
import { directDebitSchemasFor, type DirectDebitDocument } from './pain008.js'

type Variant = CreditTransferVariant | DirectDebitVariant

function checkDkCharset(ctx: z.RefinementCtx, charset: TextCharset, variant: Variant) {
  if (charset === SepaCharset.Extended) {
    ctx.addIssue({
      code: 'custom',
      path: ['charset'],
      message: `Extended charset is not supported for ${variant}`,
    })
  }
}

// BICIdentifier in both DK schemas and legacy ISO SCT, not modern BICFI.
const OLD_BIC = /^[A-Z]{6}[A-Z2-9][A-NP-Z0-9](?:[A-Z0-9]{3})?$/
function checkBic(
  ctx: z.RefinementCtx,
  variant: Variant,
  bic: string | undefined,
  path: (string | number)[]
) {
  if (bic !== undefined && !OLD_BIC.test(bic)) {
    ctx.addIssue({
      code: 'custom',
      path,
      message: `Invalid BIC for ${variant}: expected six letters, then A-Z or 2-9, then a letter or digit other than O, and an optional three-character branch`,
    })
  }
}

export function creditTransferSchema(
  charset: TextCharset,
  variant: Variant = CreditTransferVariant.SCT_V09
): z.ZodType<CreditTransferDocument> {
  const dk = variant === CreditTransferVariant.SCT_DK
  const schema = creditTransferSchemasFor(dk ? BASIC_ONLY : charset).CreditTransferDocument
  if (variant === CreditTransferVariant.SCT_V09) return schema
  return schema.superRefine((doc, ctx) => {
    if (!dk && variant !== CreditTransferVariant.SCT_Legacy) {
      ctx.addIssue({
        code: 'custom',
        path: ['variant'],
        message: 'Expected a credit transfer variant',
      })
      return
    }
    if (dk) checkDkCharset(ctx, charset, variant)
    doc.batches.forEach((batch, i) => {
      checkBic(ctx, variant, batch.debtor.bic, ['batches', i, 'debtor', 'bic'])
      batch.transfers.forEach((tx, j) =>
        checkBic(ctx, variant, tx.creditor.bic, ['batches', i, 'transfers', j, 'creditor', 'bic'])
      )
    })
  })
}

// Both MndtId and OrgnlMndtId use RestrictedIdentificationSEPA2, not Max35Text.
function checkMandateId(
  ctx: z.RefinementCtx,
  value: string | undefined,
  path: (string | number)[]
) {
  if (value?.includes(' ')) {
    ctx.addIssue({
      code: 'custom',
      path,
      message: `Mandate identifiers must not contain spaces for ${DirectDebitVariant.SDD_DK}`,
    })
  }
}

export function directDebitSchema(
  charset: TextCharset,
  variant: Variant = DirectDebitVariant.SDD_V08
): z.ZodType<DirectDebitDocument> {
  const dk = variant === DirectDebitVariant.SDD_DK
  const schema = directDebitSchemasFor(dk ? BASIC_ONLY : charset).DirectDebitDocument
  if (variant === DirectDebitVariant.SDD_V08) return schema
  return schema.superRefine((doc, ctx) => {
    if (!dk) {
      ctx.addIssue({
        code: 'custom',
        path: ['variant'],
        message: 'Expected a direct debit variant',
      })
      return
    }
    checkDkCharset(ctx, charset, variant)
    checkBic(ctx, variant, doc.creditor.bic, ['creditor', 'bic'])
    doc.batches.forEach((batch, i) => {
      batch.collections.forEach(({ mandate, debtor }, j) => {
        const path = ['batches', i, 'collections', j]
        checkBic(ctx, variant, debtor.bic, [...path, 'debtor', 'bic'])
        checkMandateId(ctx, mandate.id, [...path, 'mandate', 'id'])
        checkMandateId(ctx, mandate.amendment?.originalMandateId, [
          ...path,
          'mandate',
          'amendment',
          'originalMandateId',
        ])
      })
    })
  })
}

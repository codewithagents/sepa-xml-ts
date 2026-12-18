import { describe, expect, it } from 'vitest'
import { CreditTransferVariant, parse, writeCreditTransfer } from '../src/index.js'
import { validateXsd } from '../src/xsd.js'
import { GOLDEN_CREDIT_TRANSFER } from './golden/generate-snapshots.js'

describe('SCT payment method', () => {
  it.each([CreditTransferVariant.SCT_V09, CreditTransferVariant.SCT_Legacy])(
    'rejects XSD-valid CHK and TRA instead of rewriting them to TRF in %s',
    async (variant) => {
      const xml = writeCreditTransfer(GOLDEN_CREDIT_TRANSFER, { variant })
      for (const method of ['TRF', 'CHK', 'TRA']) {
        const input = xml.replace('<PmtMtd>TRF</PmtMtd>', `<PmtMtd>${method}</PmtMtd>`)
        expect((await validateXsd(input)).valid).toBe(true)
        const parsed = parse(input)
        if (method === 'TRF') {
          expect(parsed).toMatchObject({ ok: true, data: GOLDEN_CREDIT_TRANSFER })
        } else {
          expect(parsed).toMatchObject({ ok: false, error: expect.stringContaining('PmtMtd') })
        }
      }
    }
  )

  it('requires a method in every batch', () => {
    const xml = writeCreditTransfer(GOLDEN_CREDIT_TRANSFER)
    expect(parse(xml.replace('<PmtMtd>TRF</PmtMtd>', '')).ok).toBe(false)
  })
})

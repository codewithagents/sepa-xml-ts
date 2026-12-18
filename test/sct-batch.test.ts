import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  CreditTransferVariant,
  LocalInstrumentSchema,
  type LocalInstrument,
  type PaymentBatch,
  parse,
  validateCreditTransfer,
  writeCreditTransfer,
} from '../src/index.js'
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

  it.each(['PmtInfId', 'ReqdExctnDt'])('requires %s even on a later batch', (field) => {
    const xml = writeCreditTransfer(GOLDEN_CREDIT_TRANSFER)
    const start = xml.lastIndexOf(`<${field}>`)
    const end = xml.lastIndexOf(`</${field}>`) + field.length + 3
    expect(parse(xml.slice(0, start) + xml.slice(end)).ok).toBe(false)
  })

  it('requires a method in every batch', () => {
    const xml = writeCreditTransfer(GOLDEN_CREDIT_TRANSFER)
    expect(parse(xml.replace('<PmtMtd>TRF</PmtMtd>', '')).ok).toBe(false)
  })
})

describe('SCT Inst', () => {
  const mixed = structuredClone(GOLDEN_CREDIT_TRANSFER)
  const second = mixed.batches[1]!
  second.localInstrument = 'INST'

  it('keeps the existing direct debit code set separate', () => {
    expectTypeOf<PaymentBatch['localInstrument']>().toEqualTypeOf<'INST' | undefined>()
    expectTypeOf<LocalInstrument>().toEqualTypeOf<'CORE' | 'B2B'>()
    expect(LocalInstrumentSchema.safeParse('INST').success).toBe(false)
  })

  it('preserves the regular batch and writes INST between SEPA and category purpose', async () => {
    const doc = structuredClone(mixed)
    doc.batches[1]!.categoryPurpose = 'SUPP'
    const xml = writeCreditTransfer(doc)
    expect(xml).toEqual(writeCreditTransfer(doc, { variant: CreditTransferVariant.SCT_V09 }))
    expect(xml.split('<PmtInf>')[1]).toEqual(
      writeCreditTransfer(GOLDEN_CREDIT_TRANSFER).split('<PmtInf>')[1]
    )
    expect(xml.match(/<LclInstrm>/g)).toHaveLength(1)
    expect(xml.replace(/\s/g, '')).toContain(
      '<PmtTpInf><SvcLvl><Cd>SEPA</Cd></SvcLvl><LclInstrm><Cd>INST</Cd></LclInstrm><CtgyPurp><Cd>SUPP</Cd></CtgyPurp></PmtTpInf>'
    )
    expect((await validateXsd(xml)).valid).toBe(true)
    const parsed = parse(xml)
    expect(parsed.ok && parsed.data).toStrictEqual(doc)
  })

  it.each([CreditTransferVariant.SCT_Legacy, CreditTransferVariant.SCT_DK])(
    'refuses to drop INST on %s',
    (variant) => {
      expect(() => writeCreditTransfer(mixed, { variant })).toThrow(
        `localInstrument is not supported for variant ${variant}`
      )
    }
  )

  it.each(['CORE', 'B2B', 'inst', '', 'INŠT'])('rejects invalid SCT code %j', (code) => {
    const doc = structuredClone(mixed)
    Object.assign(doc.batches[1]!, { localInstrument: code })
    expect(validateCreditTransfer(doc).ok).toBe(false)
    expect(() => writeCreditTransfer(doc)).toThrow('localInstrument')
  })

  it.each(['<Cd>CORE</Cd>', '<Prtry>INST</Prtry>', '', '<Cd>INST</Cd><Prtry>X</Prtry>'])(
    'does not silently reinterpret LclInstrm with %j',
    (content) => {
      const xml = writeCreditTransfer(mixed).replace('<Cd>INST</Cd>', content)
      expect(parse(xml).ok).toBe(false)
    }
  )

  it('does not promote a single transfer to an instant batch or discard its instrument', async () => {
    const xml = writeCreditTransfer(GOLDEN_CREDIT_TRANSFER).replace(
      '</PmtId>',
      '</PmtId><PmtTpInf><LclInstrm><Cd>INST</Cd></LclInstrm></PmtTpInf>'
    )
    expect((await validateXsd(xml)).valid).toBe(true)
    expect(parse(xml)).toMatchObject({
      ok: false,
      error: expect.stringContaining('transaction-level'),
    })
  })

  it('rejects a local instrument in legacy ISO input', async () => {
    const xml = writeCreditTransfer(GOLDEN_CREDIT_TRANSFER, {
      variant: CreditTransferVariant.SCT_Legacy,
    }).replace('</SvcLvl>', '</SvcLvl><LclInstrm><Cd>INST</Cd></LclInstrm>')
    expect((await validateXsd(xml)).valid).toBe(true)
    expect(parse(xml).ok).toBe(false)
  })
})

import { expect, it } from 'vitest'
import {
  euros,
  validateCreditTransfer,
  validateDirectDebit,
  writeCreditTransfer,
  writeDirectDebit,
} from '../src/index.js'
import { validateXsd } from '../src/xsd.js'

const header = { messageId: 'D', createdAt: '2025-01-01T00:00:00Z', initiatingParty: 'Test' }
const party = { name: 'Test', iban: 'DE87200500001234567890' }
const payment = { endToEndId: 'E', amount: euros('1.00') }
const transfer = { ...payment, creditor: party }
const batch = { id: 'B', executionDate: '2025-03-01', debtor: party, transfers: [transfer] }
const ct = { ...header, batches: [batch] }
const mandate = { id: 'M', signatureDate: '2024-01-01' }
const collection = { ...payment, debtor: party, mandate }
const debit = {
  id: 'B',
  sequenceType: 'FRST' as const,
  collectionDate: '2025-03-01',
  collections: [collection],
}
const dd = { ...header, creditor: { ...party, creditorId: 'DE98ZZZ09999999999' }, batches: [debit] }

it.each(['2025-02-29', '1900-02-29', '0000-01-01', '2025-04-31', '2025-13-01', '2025-01-00'])(
  'rejects invalid date %s in both models',
  (date) => {
    const sct = {
      ...ct,
      batches: [
        {
          ...batch,
          executionDate: date,
          transfers: [
            {
              ...transfer,
              structuredRemittance: { referredDocuments: [{ relatedDate: date }] },
              ultimateDebtor: {
                name: 'Test',
                id: {
                  privateId: {
                    dateAndPlaceOfBirth: {
                      birthDate: date,
                      cityOfBirth: 'Bonn',
                      countryOfBirth: 'DE',
                    },
                  },
                },
              },
            },
          ],
        },
      ],
    }
    const sdd = {
      ...dd,
      batches: [
        {
          ...debit,
          collectionDate: date,
          collections: [
            {
              ...collection,
              mandate: {
                ...mandate,
                signatureDate: date,
                amendment: { originalFinalCollectionDate: date },
              },
            },
          ],
        },
      ],
    }
    const a = validateCreditTransfer(sct),
      b = validateDirectDebit(sdd)
    expect(a.ok || b.ok).toBe(false)
    if (!a.ok && !b.ok) {
      expect(a.errors.map((e) => e.path.at(-1)).sort()).toEqual([
        'birthDate',
        'executionDate',
        'relatedDate',
      ])
      expect(b.errors.map((e) => e.path.at(-1)).sort()).toEqual([
        'collectionDate',
        'originalFinalCollectionDate',
        'signatureDate',
      ])
    }
    expect(() => writeCreditTransfer(sct)).toThrow(/executionDate/)
    expect(() => writeDirectDebit(sdd)).toThrow(/collectionDate/)
  }
)

it.each([
  '2025-02-29T00:00:00Z',
  ...[
    '00:60:00',
    '00:00:60',
    '24:01:00',
    '24:00:00.1',
    '25:00:00',
    '00:00:00+14:01',
    '00:00:00-15:00',
    '00:00:00+01:60',
  ].map((clock) => `2025-01-01T${clock}`),
])('rejects timestamp %s', (createdAt) => {
  expect(validateCreditTransfer({ ...ct, createdAt }).ok).toBe(false)
  expect(validateDirectDebit({ ...dd, createdAt }).ok).toBe(false)
  expect(() => writeCreditTransfer({ ...ct, createdAt })).toThrow(/createdAt/)
  expect(() => writeDirectDebit({ ...dd, createdAt })).toThrow(/createdAt/)
})

it.each(['23:59:59.123+14:00', '24:00:00.0-14:00', '00:00:00', '12:00:00Z'])(
  'retains XSD datetime %s',
  async (clock) => {
    const createdAt = `2000-02-29T${clock}`
    const xml = writeCreditTransfer({ ...ct, createdAt })
    expect(xml).toContain(createdAt)
    expect((await validateXsd(xml)).valid).toBe(true)
  }
)

const dk = { variant: 'pain.008.003.02' } as const
const idPath = 'batches.1.collections.1.mandate.id'
const oldPath = 'batches.1.collections.1.mandate.amendment.originalMandateId'

it.each([
  { id: 'M 1', original: undefined, paths: [idPath] },
  { id: 'M1', original: 'Old ID', paths: [oldPath] },
  { id: 'M 1', original: 'Old ID', paths: [idPath, oldPath] },
])('reports DK spaces at $paths before the amendment guard', async ({ id, original, paths }) => {
  const changed = {
    ...mandate,
    id,
    ...(original === undefined ? {} : { amendment: { originalMandateId: original } }),
  }
  const doc = {
    ...dd,
    batches: [
      debit,
      { ...debit, id: 'B2', collections: [collection, { ...collection, mandate: changed }] },
    ],
  }
  const result = validateDirectDebit(doc, dk)
  expect(result.ok).toBe(false)
  if (!result.ok) {
    expect(result.errors.map((e) => e.path.join('.'))).toEqual(paths)
    for (const issue of result.errors) expect(issue.message).toMatch(/spaces.*pain\.008\.003\.02/)
  }
  for (const path of paths)
    expect(() => writeDirectDebit(doc, dk)).toThrow(
      `${path}: Mandate identifiers must not contain spaces`
    )
  expect(validateDirectDebit(doc).ok).toBe(true)
  const xml = writeDirectDebit(doc, { variant: 'pain.008.001.08' })
  expect(xml).toContain(`<MndtId>${id}</MndtId>`)
  if (original) expect(xml).toContain(`<OrgnlMndtId>${original}</OrgnlMndtId>`)
  expect((await validateXsd(xml)).valid).toBe(true)
})

it('keeps DK amendments unsupported and checks both ID restrictions against the DK XSD', async () => {
  const amended = {
    ...collection,
    mandate: { ...mandate, amendment: { originalMandateId: 'Old-ID' } },
  }
  expect(() =>
    writeDirectDebit({ ...dd, batches: [{ ...debit, collections: [amended] }] }, dk)
  ).toThrow(/mandate amendment is not yet supported/)
  const xml = writeDirectDebit(dd, dk)
  expect((await validateXsd(xml)).valid).toBe(true)
  expect((await validateXsd(xml.replace('<MndtId>M', '<MndtId>M 1'))).valid).toBe(false)
  const amendedXml = xml.replace(
    '</DtOfSgntr>',
    '</DtOfSgntr><AmdmntInd>true</AmdmntInd><AmdmntInfDtls><OrgnlMndtId>Old-ID</OrgnlMndtId></AmdmntInfDtls>'
  )
  expect((await validateXsd(amendedXml)).valid).toBe(true)
  expect((await validateXsd(amendedXml.replace('Old-ID', 'Old ID'))).valid).toBe(false)
})

it('requires a single DK local instrument even across distinct mandates', async () => {
  const b2b = {
    ...debit,
    id: 'B2',
    localInstrument: 'B2B' as const,
    collections: [{ ...collection, mandate: { ...mandate, id: 'M2' } }],
  }
  const mixed = { ...dd, batches: [debit, b2b] }
  expect(validateDirectDebit(mixed, dk)).toMatchObject({
    ok: false,
    ruleIssues: [{ path: 'batches.1.localInstrument' }],
  })
  expect(() => writeDirectDebit(mixed, dk)).toThrow(
    /batches.1.localInstrument: Cannot mix CORE and B2B/
  )
  expect((await validateXsd(writeDirectDebit(mixed))).valid).toBe(true)
  const matching = { ...dd, batches: [debit, { ...b2b, localInstrument: 'CORE' as const }] }
  expect(validateDirectDebit(matching, dk).ok).toBe(true)
  expect((await validateXsd(writeDirectDebit(matching, dk))).valid).toBe(true)
})

it.each(['ABCDDE01', 'ABCDDE11', 'ABCDDE2OXXX', 'ABC1DE21'])(
  'rejects %s at every old BIC position but permits modern BICFI',
  async (bic) => {
    const account = { ...party, bic }
    const sct = {
      ...ct,
      batches: [{ ...batch, debtor: account, transfers: [{ ...transfer, creditor: account }] }],
    }
    const sdd = {
      ...dd,
      creditor: { ...dd.creditor, bic },
      batches: [{ ...debit, collections: [{ ...collection, debtor: account }] }],
    }
    for (const variant of ['pain.001.001.03', 'pain.001.003.03'] as const) {
      expect(validateCreditTransfer(sct, { variant })).toMatchObject({
        ok: false,
        errors: [
          { path: ['batches', 0, 'debtor', 'bic'] },
          { path: ['batches', 0, 'transfers', 0, 'creditor', 'bic'] },
        ],
      })
      expect(() => writeCreditTransfer(sct, { variant })).toThrow(
        /debtor.bic: Invalid BIC.*creditor.bic: Invalid BIC/
      )
    }
    expect(validateDirectDebit(sdd, dk)).toMatchObject({
      ok: false,
      errors: [
        { path: ['creditor', 'bic'] },
        { path: ['batches', 0, 'collections', 0, 'debtor', 'bic'] },
      ],
    })
    expect(() => writeDirectDebit(sdd, dk)).toThrow(
      /creditor.bic: Invalid BIC.*debtor.bic: Invalid BIC/
    )
    expect((await validateXsd(writeCreditTransfer(sct))).valid).toBe(true)
    expect((await validateXsd(writeDirectDebit(sdd))).valid).toBe(true)
  }
)

it.each(['ABCDDE21', 'ABCDDE21XXX'])(
  'checks %s against each old BICIdentifier oracle',
  async (bic) => {
    const sct = { ...ct, batches: [{ ...batch, debtor: { ...party, bic } }] }
    const sdd = { ...dd, creditor: { ...dd.creditor, bic } }
    for (const xml of [
      writeCreditTransfer(sct, { variant: 'pain.001.001.03' }),
      writeCreditTransfer(sct, { variant: 'pain.001.003.03' }),
      writeDirectDebit(sdd, dk),
    ]) {
      expect((await validateXsd(xml)).valid).toBe(true)
      expect((await validateXsd(xml.replace(bic, 'ABCDDE01'))).valid).toBe(false)
    }
  }
)

it('rejects mismatched targets and incompatible DK charset options', () => {
  expect(validateCreditTransfer(ct, dk).ok).toBe(false)
  expect(validateDirectDebit(dd, { variant: 'pain.001.001.03' }).ok).toBe(false)
  expect(validateDirectDebit(dd, { ...dk, charset: 'extended' }).ok).toBe(false)
  expect(validateCreditTransfer(ct, { variant: 'pain.001.003.03', charset: 'extended' }).ok).toBe(
    false
  )
})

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

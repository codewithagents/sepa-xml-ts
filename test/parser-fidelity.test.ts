import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { parse, writeCreditTransfer, writeDirectDebit } from '../src/index.js'
import { validateXsd } from '../src/xsd.js'

function snapshot(version: string): string {
  return readFileSync(new URL(`./golden/snapshots/pain.${version}.xml`, import.meta.url), 'utf8')
}

const sct = snapshot('001.001.09')
const sdd = snapshot('008.001.08') // Two batches with the same creditor.
const ct = parse(sct)
const dd = parse(sdd)
if (!ct.ok || ct.type !== 'pain.001' || !dd.ok || dd.type !== 'pain.008') {
  throw new Error('Expected readable golden snapshots')
}
const debits = [
  sdd,
  sdd.replace('008.001.08', '008.001.02').replaceAll('BICFI', 'BIC'),
  writeDirectDebit(dd.data, { variant: 'pain.008.003.02' }),
]

it.each(
  [
    sct,
    snapshot('001.001.03'),
    writeCreditTransfer(ct.data, { variant: 'pain.001.003.03' }),
    ...debits,
  ].map((xml) => [xml.match(/pain\.\d+\.\d+\.\d+/)?.[0] ?? '', xml] as const)
)('%s requires InstdAmt currency', async (_, xml) => {
  expect((await validateXsd(xml)).valid).toBe(true)
  expect(parse(xml).ok).toBe(true)
  const missing = xml.replace(' Ccy="EUR"', '')
  expect((await validateXsd(missing)).valid).toBe(false)
  expect(parse(missing).ok).toBe(false)
})

it('rejects unsupported optional remittance amounts rather than defaulting or omitting them', async () => {
  const xml = sct.replace(
    '<Ustrd>Invoice 2025/001</Ustrd>',
    '<Strd><RfrdDocAmt><RmtdAmt Ccy="EUR">12.00</RmtdAmt></RfrdDocAmt></Strd>'
  )
  expect((await validateXsd(xml)).valid).toBe(true)
  expect(parse(xml).ok).toBe(true)
  const usd = xml.replace('<RmtdAmt Ccy="EUR">', '<RmtdAmt Ccy="USD">')
  expect((await validateXsd(usd)).valid).toBe(true)
  expect(parse(usd).ok).toBe(false)
  expect(parse(xml.replace('>12.00</RmtdAmt>', '>bad</RmtdAmt>')).ok).toBe(false)
  expect(parse(xml.replace('<RmtdAmt Ccy="EUR">', '<RmtdAmt>')).ok).toBe(false)
})

it.each(debits)('rejects mixed creditor IBANs in SDD variant %#', async (xml) => {
  const mixed = xml.replace('DE89370400440532013000', 'NL91ABNA0417164300')
  expect((await validateXsd(mixed)).valid).toBe(true)
  expect(parse(mixed).ok).toBe(false)
})

it.each(debits)('rejects COR1 instead of substituting CORE in SDD variant %#', async (xml) => {
  const cor1 = xml.replaceAll('>CORE<', '>COR1<')
  expect((await validateXsd(cor1)).valid).toBe(true)
  expect(parse(cor1).ok).toBe(false)
})

it.each([
  ['<Nm>Golden Test Corp</Nm>', '<Nm>Other Corp</Nm>'],
  ['COBADEFFXXX', 'DEUTDEDBFRA'],
  ['DE98ZZZ09999999999', 'DE98ABC09999999999'],
  ['</Cdtr>', '<PstlAdr><AdrLine>Main Road</AdrLine></PstlAdr></Cdtr>'],
  ['<IBAN>DE89370400440532013000</IBAN>', ''],
])('checks later creditor field %s', (from, to) => {
  const split = sdd.lastIndexOf('<PmtInf>')
  expect(parse(sdd.slice(0, split) + sdd.slice(split).replace(from, to)).ok).toBe(false)
})

it('compares extracted creditors, not XML spelling', () => {
  expect(parse(sdd.replace('COBADEFFXXX', ' COBADEFFXXX '))).toEqual(dd)
})

it('defaults only an omitted local instrument to CORE', () => {
  const replace = (value: string) => sdd.replace(/<LclInstrm>[^]*?<\/LclInstrm>/, value)
  expect(parse(replace(''))).toEqual(dd)
  for (const value of ['', '<Cd/>', '<Prtry>CORE</Prtry>', '<Cd>CORE</Cd><Prtry>X</Prtry>']) {
    expect(parse(replace(`<LclInstrm>${value}</LclInstrm>`)).ok).toBe(false)
  }
  expect(parse(replace('<LclInstrm><Cd>B2B</Cd></LclInstrm>'))).toMatchObject({
    ok: true,
    data: {
      batches: expect.arrayContaining([expect.objectContaining({ localInstrument: 'B2B' })]),
    },
  })
})

it('reads both XML Schema boolean spellings for mandate amendments', async () => {
  const xml = sdd.replace(
    '</DtOfSgntr>',
    '</DtOfSgntr><AmdmntInd>1</AmdmntInd><AmdmntInfDtls><OrgnlMndtId>OLD</OrgnlMndtId></AmdmntInfDtls>'
  )
  expect((await validateXsd(xml)).valid).toBe(true)
  const result = parse(xml)
  expect(result).toEqual(parse(xml.replace('>1</AmdmntInd>', '>true</AmdmntInd>')))
  if (!result.ok || result.type !== 'pain.008') throw new Error('Expected direct debit')
  expect(result.data.batches[0]?.collections[0]?.mandate.amendment).toEqual({
    originalMandateId: 'OLD',
  })
  for (const value of ['0', 'false']) {
    expect(
      parse(sdd.replace('</DtOfSgntr>', `</DtOfSgntr><AmdmntInd>${value}</AmdmntInd>`))
    ).toEqual(dd)
  }
})

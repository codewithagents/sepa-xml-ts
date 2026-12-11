import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { GOLDEN_CREDIT_TRANSFER } from './golden/generate-snapshots.js'

const require = createRequire(import.meta.url)
const packageRoot = fileURLToPath(new URL('..', import.meta.url))
const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

const supportsRequireEsm = Boolean(process.features.require_module)
const runsInCi = Boolean(process.env.CI)

function collectTargets(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (value !== null && typeof value === 'object') {
    return Object.values(value).flatMap(collectTargets)
  }
  return []
}

describe('package entry points', () => {
  it('declares legacy and conditional entry points consistently', () => {
    expect(packageJson.main).toBe('./dist/index.js')
    expect(packageJson.types).toBe('./dist/index.d.ts')
    expect(packageJson.exports['.']).toEqual({
      types: './dist/index.d.ts',
      import: './dist/index.js',
      default: './dist/index.js',
    })
    expect(packageJson.exports['./xsd']).toEqual({
      types: './dist/xsd.d.ts',
      import: './dist/xsd.js',
      default: './dist/xsd.js',
    })
  })

  it('orders each conditional export with types first and default last', () => {
    for (const subpath of ['.', './xsd']) {
      expect(Object.keys(packageJson.exports[subpath]), subpath).toEqual([
        'types',
        'import',
        'default',
      ])
    }
  })

  it('points main, types and every export target at a file that exists', () => {
    const targets = collectTargets([packageJson.main, packageJson.types, packageJson.exports])
    const missing = targets.filter((target) => !existsSync(join(packageRoot, target)))

    expect(targets).toEqual(
      expect.arrayContaining([
        './dist/index.js',
        './dist/index.d.ts',
        './dist/xsd.js',
        './dist/xsd.d.ts',
      ])
    )
    expect(missing).toEqual([])
  })

  it.runIf(runsInCi)('runs on a runtime that supports require(esm) in CI', () => {
    expect(supportsRequireEsm, `Node ${process.versions.node} cannot require(esm)`).toBe(true)
  })

  it.runIf(supportsRequireEsm)(
    'writes a credit transfer through the required main entry point',
    () => {
      const mod = require('sepa-xml-ts') as typeof import('../src/index.js')

      const xml = mod.writeCreditTransfer(GOLDEN_CREDIT_TRANSFER)

      expect(xml).toContain('urn:iso:std:iso:20022:tech:xsd:pain.001.001.09')
      expect(xml).toContain('<MsgId>GOLDEN-CT-001</MsgId>')
      expect(xml).toContain('<CtrlSum>1123.45</CtrlSum>')
      expect(typeof mod.writeDirectDebit).toBe('function')
    }
  )

  it.runIf(supportsRequireEsm)(
    'validates written XML against the XSD through the required xsd entry point',
    async () => {
      const main = require('sepa-xml-ts') as typeof import('../src/index.js')
      const xsd = require('sepa-xml-ts/xsd') as typeof import('../src/xsd.js')

      const result = await xsd.validateXsd(main.writeCreditTransfer(GOLDEN_CREDIT_TRANSFER))

      expect(result).toEqual({ valid: true, errors: [] })
    }
  )
})

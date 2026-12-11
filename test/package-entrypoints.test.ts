import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

const supportsRequireEsm = Boolean(
  (process.features as { require_module?: boolean }).require_module
)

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

  it.runIf(supportsRequireEsm)('loads the main entry point through require(esm)', () => {
    const mod = require('sepa-xml-ts') as typeof import('../src/index.js')

    expect(typeof mod.writeCreditTransfer).toBe('function')
    expect(typeof mod.writeDirectDebit).toBe('function')
  })

  it.runIf(supportsRequireEsm)('loads the xsd entry point through require(esm)', () => {
    const mod = require('sepa-xml-ts/xsd') as typeof import('../src/xsd.js')

    expect(typeof mod.validateXsd).toBe('function')
  })
})

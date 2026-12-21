import { readFileSync } from 'node:fs'
import { defineConfig } from 'tsdown'

const modernScreenshotLicense = readFileSync(new URL('node_modules/modern-screenshot/LICENSE', import.meta.url), 'utf8')
const zodLicense = readFileSync(new URL('node_modules/zod/LICENSE', import.meta.url), 'utf8')

export default defineConfig([
  {
    entry: ['src/index.ts'],
    format: ['esm', 'cjs'],
    fixedExtension: false,
    dts: true,
  },
  {
    entry: { v1: 'src/browser.ts' },
    format: ['iife'],
    platform: 'browser',
    target: 'es2020',
    minify: true,
    dts: false,
    // A dependency left out of the bundle becomes an undefined global, which only warns.
    failOnWarn: true,
    deps: { alwaysBundle: [/^zod(\/|$)/], onlyBundle: ['modern-screenshot', 'zod'] },
    // The sources are ES modules, which always run in strict mode; an IIFE runs sloppy unless it says so.
    outputOptions: { strict: true },
    // The MIT licenses of modern-screenshot and zod require their notices in every copy; their own files carry none.
    banner: `/*!\n${modernScreenshotLicense}*/\n/*!\n${zodLicense}*/`,
  },
])

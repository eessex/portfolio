// /**
//  * For a detailed explanation regarding each configuration property, visit:
//  * https://jestjs.io/docs/configuration
//  */
import fs from 'node:fs'
import path from 'node:path'

import type { Config } from 'jest'
import nextJest from 'next/jest.js'

// Match CI/Vercel (UTC) so timezone-dependent date bugs fail locally
// too. Set here, before workers spawn, so every worker inherits it.
process.env.TZ = 'UTC'

// Fixed storage env, so image URLs don't depend on a local .env (CI
// has none). Set before next/jest loads .env, which won't override
// a set variable, so blank rather than delete the rest.
process.env.BLOB_STORE_ID = ''
process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_teststore_secret'

const createJestConfig = nextJest({ dir: './' })

const config: Config = {
  coverageProvider: 'v8',
  testEnvironment: 'jsdom',
  moduleNameMapper: { '^@/(.*)$': '<rootDir>/src/$1' },
  setupFilesAfterEnv: ['<rootDir>/src/test/jest.setup.ts'],
  // Claude Code worktrees: other checkouts with their own tests and mocks
  testPathIgnorePatterns: ['/node_modules/', '<rootDir>/.claude/'],
  modulePathIgnorePatterns: ['<rootDir>/.claude/']
}

// ESM-only packages Jest must transform: these and their dependencies
const ESM_ROOTS = ['react-markdown']

type PackageJson = {
  name: string
  type?: string
  dependencies?: Record<string, string>
}

function readPackage(dir: string): PackageJson {
  return JSON.parse(
    fs.readFileSync(path.join(dir, 'package.json'), 'utf8')
  )
}

// Node's lookup: each ancestor's node_modules, nearest first
function findPackageDir(name: string, fromDir: string) {
  for (let dir = fromDir; ; dir = path.dirname(dir)) {
    if (path.basename(dir) !== 'node_modules') {
      const candidate = path.join(dir, 'node_modules', name)
      if (fs.existsSync(candidate)) return fs.realpathSync(candidate)
    }
    if (dir === path.dirname(dir)) {
      throw new Error(`jest.config: can't find ${name}`)
    }
  }
}

function esmPackageNames(roots: string[]) {
  const names = new Set<string>()
  const seen = new Set<string>()
  const visit = (dir: string) => {
    if (seen.has(dir)) return
    seen.add(dir)
    const pkg = readPackage(dir)
    if (pkg.type === 'module') names.add(pkg.name)
    for (const dep of Object.keys(pkg.dependencies ?? {})) {
      visit(findPackageDir(dep, dir))
    }
  }
  for (const root of roots) visit(findPackageDir(root, process.cwd()))
  return [...names]
}

// regex alternatives matching the package dir and pnpm's store dir,
// where a scoped `@scope/name` is `@scope+name@<version>`
const esmPackages = esmPackageNames(ESM_ROOTS)
  .map((name) =>
    name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace('/', '[+/]')
  )
  .join('|')

// any matching ignore pattern skips the transform, so extend them all
const NEXT_ALLOWLIST_START = '(?!(geist|'

export default async function jestConfig() {
  const resolved = await createJestConfig(config)()
  const patterns = resolved.transformIgnorePatterns ?? []
  if (!patterns.some((p) => p.includes(NEXT_ALLOWLIST_START))) {
    throw new Error('next/jest transformIgnorePatterns changed shape')
  }
  return {
    ...resolved,
    transformIgnorePatterns: patterns.map((pattern) =>
      pattern.replaceAll(
        NEXT_ALLOWLIST_START,
        `(?!(${esmPackages}|geist|`
      )
    )
  }
}

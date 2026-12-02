import { build } from 'esbuild'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const testsDir = resolve('tests')
const entryPoints = readdirSync(testsDir)
  .filter((name) => name.endsWith('.test.ts'))
  .sort()
  .map((name) => join(testsDir, name))

if (entryPoints.length === 0) {
  console.error('No test files found in tests/*.test.ts')
  process.exit(1)
}

const outdir = mkdtempSync(join(tmpdir(), 'sequencecreator-web-tests-'))

try {
  await build({
    entryPoints,
    outdir,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    outExtension: { '.js': '.mjs' },
  })

  const builtFiles = readdirSync(outdir)
    .filter((name) => name.endsWith('.mjs'))
    .sort()
    .map((name) => join(outdir, name))

  const result = spawnSync(process.execPath, ['--test', ...builtFiles], {
    stdio: 'inherit',
  })

  process.exit(result.status ?? 1)
} finally {
  rmSync(outdir, { recursive: true, force: true })
}

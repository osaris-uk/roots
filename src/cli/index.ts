#!/usr/bin/env node
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { generateTypes } from '../types/codegen'
import { loadManifestSync } from '../vite/manifest'

const HELP = `roots — Laravel named routes for Vite

Usage:
  roots manifest [--cwd <dir>] [--php <bin>] [--out <file>]
      Print the route manifest JSON (for builds without PHP, e.g. multi-stage Docker):
        npx roots manifest > routes.manifest.json
      then: roots({ manifest: 'routes.manifest.json' }). Never put this file in public/.

  roots types [--cwd <dir>] [--php <bin>] [--manifest <file>] [--defaults a,b] [--out <file>]
      Write the generated route types (default resources/js/types/roots.d.ts).
`

function main(argv: string[]): number {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      cwd: { type: 'string' },
      php: { type: 'string' },
      out: { type: 'string', short: 'o' },
      manifest: { type: 'string' },
      defaults: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  const command = positionals[0]
  if (values.help || !command) {
    process.stdout.write(HELP)
    return command || values.help ? 0 : 1
  }
  const root = resolve(values.cwd ?? process.cwd())

  if (command === 'manifest') {
    const json = JSON.stringify(loadManifestSync({ root, php: values.php }), null, 2) + '\n'
    if (values.out) writeFileSync(resolve(root, values.out), json)
    else process.stdout.write(json)
    return 0
  }

  if (command === 'types') {
    const manifest = loadManifestSync({ root, php: values.php, file: values.manifest })
    const defaults = values.defaults ? values.defaults.split(',').map((s) => s.trim()).filter(Boolean) : []
    const out = resolve(root, values.out ?? 'resources/js/types/roots.d.ts')
    writeFileSync(out, generateTypes(manifest, defaults))
    process.stderr.write(`roots: wrote ${out}\n`)
    return 0
  }

  process.stderr.write(`roots: unknown command '${command}'\n\n${HELP}`)
  return 1
}

try {
  process.exitCode = main(process.argv.slice(2))
} catch (e) {
  process.stderr.write(`${(e as Error).message}\n`)
  process.exitCode = 1
}

import { execFile, execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertManifest, type Manifest } from '../shared/manifest'

/** Absolute path of the bundled `php/manifest.php` (works from `dist/` and from `src/`). */
export function manifestScript(): string {
  let dir = dirname(fileURLToPath(import.meta.url))
  for (let i = 0; i < 4; i++) {
    const candidate = resolve(dir, 'php/manifest.php')
    if (existsSync(candidate)) return candidate
    dir = dirname(dir)
  }
  throw new Error('roots: cannot locate php/manifest.php inside the @osaris-uk/roots package.')
}

export interface ManifestSource {
  /** Laravel app root (where `artisan` lives). */
  root: string
  /** Pre-generated manifest JSON (relative to root). Skips PHP entirely. */
  file?: string
  /** PHP binary. */
  php?: string
}

function parse(stdout: string, source: string): Manifest {
  let json: unknown
  try {
    json = JSON.parse(stdout)
  } catch {
    throw new Error(`roots: ${source} did not print valid JSON:\n${stdout.slice(0, 500)}`)
  }
  return assertManifest(json, source)
}

function phpError(e: any, php: string): Error {
  if (e?.code === 'ENOENT') {
    return new Error(
      `roots: could not run '${php}'. Install PHP, set the plugin's \`php\` option, or pre-generate a manifest ` +
        `(\`npx roots manifest > routes.manifest.json\`) and pass \`manifest: 'routes.manifest.json'\`.`,
    )
  }
  const stderr = String(e?.stderr ?? '').trim()
  return new Error(stderr || `roots: '${php} manifest.php' failed: ${e?.message ?? e}`)
}

export function loadManifestSync(src: ManifestSource): Manifest {
  if (src.file) {
    const path = resolve(src.root, src.file)
    return assertManifest(JSON.parse(readFileSync(path, 'utf8')), path)
  }
  const php = src.php ?? process.env.ROOTS_PHP ?? 'php'
  try {
    const out = execFileSync(php, [manifestScript()], {
      cwd: src.root,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return parse(out, 'php/manifest.php')
  } catch (e) {
    if ((e as Error).message?.startsWith('roots:')) throw e
    throw phpError(e, php)
  }
}

export function loadManifest(src: ManifestSource): Promise<Manifest> {
  if (src.file) return Promise.resolve().then(() => loadManifestSync(src))
  const php = src.php ?? process.env.ROOTS_PHP ?? 'php'
  return new Promise((ok, fail) => {
    execFile(php, [manifestScript()], { cwd: src.root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) return fail(phpError(Object.assign(err, { stderr }), php))
      try {
        ok(parse(stdout, 'php/manifest.php'))
      } catch (e) {
        fail(e)
      }
    })
  })
}

import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from 'vitest'
import type { Manifest } from '../../src/shared/manifest'
import { generateTypes, wildcardPatterns } from '../../src/types/codegen'

const r = (uri: string, parameters: string[] = [], extra: Partial<Manifest['routes'][string]> = {}) => ({
  uri, domain: null, methods: ['GET'], wheres: {}, parameters, optional: [], bindings: {}, ...extra,
})

export const typesManifest: Manifest = {
  version: 1,
  routes: {
    home: r('/'),
    'posts.index': r('posts'),
    'posts.show': r('posts/{post}', ['post'], { bindings: { post: 'slug' } }),
    'posts.comments.show': r('posts/{post}/comments/{comment}', ['post', 'comment'], { bindings: { post: 'slug', comment: 'id' } }),
    'tags.show': r('tags/{tag}', ['tag'], { bindings: { tag: 'name' } }),
    archive: r('archive/{year}/{month?}', ['year', 'month'], { optional: ['month'] }),
    about: r('{locale}/about', ['locale']),
    'tenant.dashboard': r('dashboard', ['account'], { domain: '{account}.example.test' }),
    'admin.users.index': r('admin/users'),
  },
}

test('wildcard patterns are every dotted prefix', () => {
  expect(wildcardPatterns(Object.keys(typesManifest.routes))).toEqual([
    '*', 'admin.*', 'admin.users.*', 'posts.*', 'posts.comments.*', 'tags.*', 'tenant.*',
  ])
})

test('generated declarations typecheck call sites (and reject the wrong ones)', () => {
  const dir = resolve(__dirname, '../types')
  writeFileSync(resolve(dir, 'roots.d.ts'), generateTypes(typesManifest, ['locale']))
  expect(readFileSync(resolve(dir, 'roots.d.ts'), 'utf8')).toContain(`"posts.show": { required: { "post": "slug" }; optional: {  } }`)
  const tsc = resolve(__dirname, '../../node_modules/typescript/bin/tsc')
  let output = ''
  try {
    execFileSync(process.execPath, [tsc, '-p', resolve(dir, 'tsconfig.json')], { encoding: 'utf8' })
  } catch (e: any) {
    output = String(e.stdout ?? '') + String(e.stderr ?? '')
  }
  expect(output).toBe('')
})

import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    runtime: 'src/runtime/index.ts',
    vite: 'src/vite/index.ts',
    vue: 'src/vue/index.ts',
    cli: 'src/cli/index.ts',
  },
  format: 'esm',
  platform: 'node',
  target: 'es2020',
  dts: true,
  clean: true,
  // keep the runtime readable-but-small; consumers minify
  minify: false,
  fixedExtension: false,
  deps: { neverBundle: true },
})

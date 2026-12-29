import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

/** React's live reload needs an inline script, which the built app forbids. */
const devCsp = {
  name: 'dev-csp',
  apply: 'serve' as const,
  transformIndexHtml: (html: string) => html.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'"),
}

const OUT = new URL('out/', import.meta.url)

/** What has not changed is not written again. Otherwise the shell, which has it all inside, would be compiled anew on every start. */
const onlyChanges = {
  name: 'only-changes',
  apply: 'build' as const,
  generateBundle: {
    order: 'post' as const,
    handler(_: unknown, bundle: Record<string, { type: 'asset'; source: string | Uint8Array } | { type: 'chunk'; code: string }>) {
      if (!existsSync(OUT)) return
      for (const entry of readdirSync(OUT, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue
        const file = `${entry.parentPath}/${entry.name}`
        const name = relative(fileURLToPath(OUT), file).replaceAll('\\', '/')
        const made = bundle[name]
        if (!made) rmSync(file)
        else if (readFileSync(file).equals(Buffer.from(made.type === 'asset' ? made.source : made.code))) delete bundle[name]
      }
    },
  },
}

const page = (window: string) => new URL(`src/windows/${window}/index.html`, import.meta.url).pathname.slice(1)

export default defineConfig({
  root: 'src/windows',
  plugins: [react(), devCsp, onlyChanges],
  worker: { format: 'es' },
  // The shell looks for it there.
  server: { port: 5173, strictPort: true, host: 'localhost' },
  build: {
    outDir: '../../out',
    emptyOutDir: false,
    // The only browser there is, kept up to date by Windows.
    target: 'esnext',
    rollupOptions: { input: { dm: page('dm'), tv: page('tv'), print: page('print') } },
  },
})

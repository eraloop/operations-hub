// Node module hooks for the tests: TypeScript (transpiled, not type-checked), the
// project's "@/..." paths, extensionless relative imports, and module mocks.
import { existsSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

let root = ''
let mocks = {}
let ts
export async function initialize(data) {
  root = data.root
  mocks = data.mocks ?? {}
  ts = createRequire(path.join(root, 'package.json'))('typescript')
}

const isFile = (p) => existsSync(p) && statSync(p).isFile()
const candidates = (base) => [base, `${base}.ts`, `${base}.tsx`, `${base}.mjs`, `${base}.js`, path.join(base, 'index.ts')]
const mocked = (file) => {
  const rel = path.relative(root, file).split(path.sep).join('/')
  return mocks[rel] ? { url: pathToFileURL(mocks[rel]).href, shortCircuit: true } : null
}

export async function resolve(specifier, context, next) {
  if (specifier === 'server-only' && mocks['server-only']) return { url: pathToFileURL(mocks['server-only']).href, shortCircuit: true }
  let base = null
  if (specifier.startsWith('@/')) base = path.join(root, specifier.slice(2))
  else if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL?.startsWith('file:')) {
    base = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier)
  }
  if (base) {
    for (const file of candidates(base)) {
      if (isFile(file)) return mocked(file) ?? { url: pathToFileURL(file).href, shortCircuit: true }
    }
  }
  // Packages imported by the tests (outside the project): from the project's node_modules.
  const bare = !specifier.startsWith('.') && !specifier.startsWith('/') && !specifier.startsWith('node:') && !specifier.includes(':')
  if (bare && context.parentURL && !fileURLToPath(context.parentURL).startsWith(root)) {
    return next(specifier, { ...context, parentURL: pathToFileURL(path.join(root, 'package.json')).href })
  }
  return next(specifier, context)
}

export async function load(url, context, next) {
  if (url.startsWith('file:') && /\.tsx?$/.test(url)) {
    const file = fileURLToPath(url)
    const out = ts.transpileModule(await readFile(file, 'utf8'), {
      fileName: file,
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, isolatedModules: true },
    })
    return { format: 'module', source: out.outputText, shortCircuit: true }
  }
  return next(url, context)
}

#!/usr/bin/env node
// Entry point of `npm run setup` (see setup.mjs for what it does).
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { createPrompter } from './prompt.mjs'
import { runSetup } from './setup.mjs'

const projectDir = fileURLToPath(new URL('../../', import.meta.url))
const color = (code) => (text) => (process.stdout.isTTY ? `\u001b[${code}m${text}\u001b[0m` : text)
const bold = color('1')
const green = color('32')
const yellow = color('33')
const dim = color('2')

/** Runs a command; its progress (stderr) is shown indented while it works. */
function exec(command, args, { cwd, env }) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
      for (const line of String(chunk).split(/\r?\n/)) if (line.trim()) process.stdout.write(dim(`    ${line.trim().slice(0, 160)}\n`))
    })
    child.on('error', (error) => resolve({ code: 127, stdout, stderr: `${stderr}\n${error.message}` }))
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }))
  })
}

const log = {
  step: (text) => process.stdout.write(`\n${bold(text)}\n`),
  info: (text) => process.stdout.write(`  ${text}\n`),
  ok: (text) => process.stdout.write(`  ${green('✓')} ${text}\n`),
  warn: (text) => process.stdout.write(`  ${yellow('!')} ${text}\n`),
}

if (Number(process.versions.node.split('.')[0]) < 20) {
  console.error('The setup needs Node.js 20 or newer.')
  process.exit(1)
}

const only = process.argv.includes('--supabase-only') ? 'supabase' : null
const unknown = process.argv.slice(2).filter((arg) => arg !== '--supabase-only')
if (unknown.length) {
  console.error(`Unknown option ${unknown.join(' ')}. Use npm run setup, or npm run setup -- --supabase-only.`)
  process.exit(1)
}

process.stdout.write(
  only
    ? `${bold('Operations Hub setup: Supabase first')}\nThe database, the background worker, your business and your login. Meta and Vercel come later. Answers are kept in .env.setup (not committed).\n`
    : `${bold('Operations Hub setup')}\nPuts the app online: Supabase, Vercel and Meta. Answers are kept in .env.setup (not committed).\n`,
)
const result = await runSetup({ cwd: projectDir, env: process.env, fetch: globalThis.fetch, exec, prompt: createPrompter(), log, only })
process.exit(result.ok ? 0 : 1)

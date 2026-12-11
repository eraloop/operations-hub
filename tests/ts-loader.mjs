import { register } from 'node:module'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '')
const mocks = process.env.TEST_MOCKS ? JSON.parse(process.env.TEST_MOCKS) : {}
register('./ts-hooks.mjs', import.meta.url, { data: { root, mocks } })

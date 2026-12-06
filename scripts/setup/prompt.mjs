// Terminal questions for the setup. Secrets are read without echo. Without a
// terminal (CI, scripts) nothing is asked: missing answers are an error that
// names the .env.setup keys to fill in.
import { createInterface } from 'node:readline'

export class MissingAnswerError extends Error {
  constructor(key, question) {
    super(`${question} Set ${key} in .env.setup (or run the setup in a terminal).`)
    this.name = 'MissingAnswerError'
    this.key = key
  }
}

function readLine(question, { secret = false, input = process.stdin, output = process.stdout } = {}) {
  return new Promise((resolve, reject) => {
    const rl = createInterface({ input, output, terminal: true })
    if (secret) {
      // Show the question, then nothing for each key typed.
      rl._writeToOutput = (text) => {
        if (text.includes(question)) output.write(question)
      }
    }
    rl.on('SIGINT', () => {
      rl.close()
      reject(new Error('Setup cancelled.'))
    })
    rl.question(question, (answer) => {
      rl.close()
      if (secret) output.write('\n')
      resolve(answer.trim())
    })
  })
}

export function createPrompter({ interactive = Boolean(process.stdin.isTTY), input, output } = {}) {
  return {
    interactive,
    /** A free-text answer; `validate` returns an error message or null. */
    async ask(key, question, { secret = false, fallback = null, validate = () => null } = {}) {
      if (!interactive) {
        if (fallback !== null) return fallback
        throw new MissingAnswerError(key, question)
      }
      for (;;) {
        const answer = (await readLine(`${question}${fallback ? ` [${fallback}]` : ''} `, { secret, input, output })) || fallback || ''
        const problem = answer ? validate(answer) : 'An answer is needed.'
        if (!problem) return answer
        ;(output ?? process.stdout).write(`  ${problem}\n`)
      }
    },
    /** One of `choices` ({ value, label }); the first is the default. */
    async choose(key, question, choices) {
      if (choices.length === 1) return choices[0].value
      if (!interactive) throw new MissingAnswerError(key, `${question} (${choices.map((c) => c.value).join(', ')})`)
      const out = output ?? process.stdout
      out.write(`${question}\n`)
      choices.forEach((choice, index) => out.write(`  ${index + 1}. ${choice.label}\n`))
      for (;;) {
        const answer = (await readLine(`Choose 1-${choices.length} [1] `, { input, output })) || '1'
        const index = Number(answer) - 1
        if (Number.isInteger(index) && choices[index]) return choices[index].value
        out.write('  Type the number of one of the choices.\n')
      }
    },
    async confirm(key, question, fallback = true) {
      if (!interactive) return fallback
      const answer = (await readLine(`${question} ${fallback ? '[Y/n]' : '[y/N]'} `, { input, output })).toLowerCase()
      return answer ? answer.startsWith('y') : fallback
    },
  }
}

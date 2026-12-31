// What `get` and `fix` run. It only hands the words to the server in this container, which holds the keys and the rules.
import { randomBytes } from 'node:crypto'

export const PORT = 7999

if (import.meta.main) {
  const [verb, ...words] = process.argv.slice(2)
  try {
    const response = await fetch(`http://127.0.0.1:${PORT}/${verb}`, { method: 'POST', body: JSON.stringify(words), signal: AbortSignal.timeout(570_000) })
    // the random id keeps text inside from pretending the data ended
    const id = randomBytes(6).toString('hex')
    console.log(`<data id="${id}">\n${await response.text()}\n</data id="${id}">`)
    if (!response.ok) process.exitCode = 1
  } catch (error) {
    console.log(`The Doctarr's own server did not answer: ${error.message}`)
    process.exitCode = 1
  }
}

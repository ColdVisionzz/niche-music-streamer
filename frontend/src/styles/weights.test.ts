import { expect, it } from 'vitest'
// No @types/node in this project; vitest runs on Node, and turns imported CSS into nothing.
// @ts-expect-error
import { globSync, readFileSync } from 'node:fs'

// Only 400 and 700 are shipped (main.tsx). Chromium has failed the whole regular face, and drawn
// the app in a serif, when a rule asked for exactly 500.
it('asks only for the font weights the app ships', () => {
  const files: string[] = globSync('src/**/*.css')
  expect(files.length).toBeGreaterThan(10)
  for (const file of files)
    for (const [rule, weight] of (readFileSync(file, 'utf8') as string).matchAll(/(?:font-weight|font):\s*(\d{3})\b/g)) expect(['400', '700'], `${file}: ${rule}`).toContain(weight)
})

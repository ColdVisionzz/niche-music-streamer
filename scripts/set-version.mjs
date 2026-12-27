// Writes a version into everything that carries one: the desktop app, its Arch package and the Android app.
// usage: node scripts/set-version.mjs 0.2.0     (the workflow Apps does this for every release)
//        node scripts/set-version.mjs --next    prints the next one: a patch above the last tag of this major.minor
// For a new major or minor version, run it by hand and commit: the releases go on from there.
import { execFileSync } from 'child_process'
import fs from 'fs'

const root = new URL('../', import.meta.url)
const read = (f) => fs.readFileSync(new URL(f, root), 'utf8')
function change(file, ...pairs) {
  let text = read(file)
  for (const [from, to] of pairs) {
    if (!from.test(text)) throw new Error(`${file}: no ${from}`)
    text = text.replace(from, to)
  }
  fs.writeFileSync(new URL(file, root), text)
}

const [arg] = process.argv.slice(2)
if (arg === '--next') {
  const [, line, patch] = /^version = "(\d+\.\d+)\.(\d+)"/m.exec(read('desktop/Cargo.toml'))
  const tags = execFileSync('git', ['ls-remote', '--tags', 'origin', `v${line}.*`], { cwd: root, encoding: 'utf8' })
  const used = [...tags.matchAll(/refs\/tags\/v\d+\.\d+\.(\d+)$/gm)].map((m) => +m[1])
  console.log(`${line}.${Math.max(patch, ...used.map((n) => n + 1))}`)
} else {
  const v = /^(\d+)\.(\d{1,2})\.(\d{1,4})$/.exec(arg ?? '')
  if (!v) throw new Error('usage: set-version.mjs <major.minor.patch> | --next')
  const [, major, minor, patch] = v.map(Number)
  change('desktop/Cargo.toml', [/^version = ".*"/m, `version = "${arg}"`])
  change('desktop/Cargo.lock', ...['niche', 'niche-audio'].map((n) => [new RegExp(`(name = "${n}"\\r?\\nversion = )".*"`), `$1"${arg}"`]))
  change('desktop/arch/PKGBUILD', [/^pkgver=.*/m, `pkgver=${arg}`])
  // Android goes by the number: each release needs a higher one.
  change('android/app/build.gradle.kts', [/versionCode = \d+/, `versionCode = ${major * 1000000 + minor * 10000 + patch}`], [/versionName = ".*"/, `versionName = "${arg}"`])
}

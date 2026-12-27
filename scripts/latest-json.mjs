// The file the installed apps look at for a newer version, for a folder with a release's files: latest.json.
// The desktop apps check the signatures in it against their key, and Android and Linux read the version only.
// usage: node scripts/latest-json.mjs <version> <address the files will have> <folder>
import fs from 'fs'
import path from 'path'

const [version, base, dir] = process.argv.slice(2)
const files = { 'windows-x86_64': `niche-${version}-windows-setup.exe`, 'darwin-aarch64': `niche-${version}-macos.app.tar.gz`, 'darwin-x86_64': `niche-${version}-macos.app.tar.gz` }
const platforms = {}
for (const [platform, file] of Object.entries(files)) {
  const signature = path.join(dir, `${file}.sig`)
  if (!fs.existsSync(signature) && process.env.PART) continue // the check of one system's app has only its own
  platforms[platform] = { signature: fs.readFileSync(signature, 'utf8').trim(), url: `${base}/${file}` }
}
fs.writeFileSync(path.join(dir, 'latest.json'), JSON.stringify({ version, pub_date: new Date().toISOString(), platforms }, null, 2))
console.log(`latest.json: ${version} for ${Object.keys(platforms).join(', ')}`)

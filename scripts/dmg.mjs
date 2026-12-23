// Builds release/Gullp-<version>-mac-<arch>.dmg from release/Gullp.app. `npm run installer` on a Mac
// packages the app first, then runs this through scripts/installer.mjs.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const app = path.join(root, 'release/Gullp.app')
const run = (command, args) => execFileSync(command, args, { stdio: 'inherit' })

// dmgbuild lays out the window without needing Finder, so it also works on a build server.
async function ensureDmgbuild() {
  const venv = path.join(root, 'vendor/dmgbuild')
  const tool = path.join(venv, 'bin/dmgbuild')
  if (existsSync(tool)) return tool
  await rm(venv, { recursive: true, force: true })
  await mkdir(path.dirname(venv), { recursive: true })
  try {
    run('python3', ['-m', 'venv', venv])
    run(path.join(venv, 'bin/pip'), [
      ...['install', '--quiet', '--disable-pip-version-check', '--only-binary', ':all:'],
      ...['dmgbuild==2.0.0', 'ds_store==1.3.4', 'mac_alias==2.2.4'],
    ])
  } catch (error) {
    await rm(venv, { recursive: true, force: true })
    throw Error('The Mac installer needs Python 3.11 or newer (`brew install python`). ' + error.message)
  }
  return tool
}

export async function buildDmg() {
  const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
  if (!existsSync(app)) throw Error('Run `npm run package` first.')
  const packed = JSON.parse(await readFile(path.join(app, 'Contents/Resources/app/package.json'), 'utf8'))
  if (packed.version !== version)
    throw Error(
      `release/Gullp.app is version ${packed.version}, not ${version}. Run \`npm run package\` again.`
    )
  const output = path.join(root, `release/Gullp-${version}-mac-${process.arch}.dmg`)
  const tool = await ensureDmgbuild()
  await rm(output, { force: true })
  run(tool, [
    ...['-s', path.join(root, 'scripts/installer/dmg.py')],
    ...['-D', 'app=' + app, '-D', 'here=' + path.join(root, 'scripts/installer')],
    ...['Gullp!', output],
  ])
  run('hdiutil', ['verify', '-quiet', output])
  console.log(`Built ${output} (${((await stat(output)).size / 1e6).toFixed(0)} MB)`)
}

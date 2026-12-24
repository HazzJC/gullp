// Moves the download links in the README and website to the version in package.json. `npm version` runs it.
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const pages = ['README.md', 'docs/index.html'].map((page) => path.join(root, page))
export const relink = (text, version) =>
  text
    .replace(
      /(releases\/download\/)v[\d.]+(\/Gullp-(?:Setup-|v)?)\d+\.\d+\.\d+/g,
      `$1v${version}$2${version}`
    )
    .replace(/(<span data-version>)[^<]*/g, `$1v${version}`)

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { version } = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
  for (const page of pages) await writeFile(page, relink(await readFile(page, 'utf8'), version))
}

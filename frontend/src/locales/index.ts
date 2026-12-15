import baseEn from './en.json'
import baseEs from './es.json'

/**
 * The two dictionaries: `en.json` / `es.json` plus every `parts/<feature>.json`, a file shaped
 * `{ "en": {...}, "es": {...} }` that one feature owns. Parts keep each screen's strings in its own
 * file, so features built side by side do not edit the same lines of the big files.
 */
type Tree = Record<string, unknown>

function merge(target: Tree, source: Tree): Tree {
  for (const [key, value] of Object.entries(source)) {
    const current = target[key]
    if (
      typeof value === 'object' &&
      value !== null &&
      typeof current === 'object' &&
      current !== null
    ) {
      merge(current as Tree, value as Tree)
    } else {
      target[key] = value
    }
  }
  return target
}

const parts = import.meta.glob<{ en: Tree; es: Tree }>('./parts/*.json', {
  eager: true,
  import: 'default',
})

export const en = structuredClone(baseEn) as Tree
export const es = structuredClone(baseEs) as Tree
for (const part of Object.values(parts)) {
  merge(en, part.en ?? {})
  merge(es, part.es ?? {})
}

/// <reference types="node" />

import { describe, it, expect } from 'vitest'
import { readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const SRC = join(__dirname, '..')

// An import has no extension, so `./AppContext` may resolve to `appContext.ts`
// on a case-insensitive filesystem (macOS, Windows) and miss `AppContext.tsx`.
// Linux CI never sees it; this guard fails there too.
function importStem(name: string, isDir: boolean): string {
  return isDir ? name : name.replace(/\.[^.]+$/, '')
}

function findClashes(dir: string): string[] {
  const byStem = new Map<string, string[]>()
  const names = new Map<string, string[]>()
  const clashes: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    const isDir = statSync(full).isDirectory()
    if (isDir) clashes.push(...findClashes(full))
    const stem = importStem(name, isDir)
    const key = stem.toLowerCase()
    byStem.set(key, [...(byStem.get(key) ?? []), stem])
    names.set(stem, [...(names.get(stem) ?? []), name])
  }
  for (const stems of byStem.values()) {
    const spellings = [...new Set(stems)]
    if (spellings.length > 1) {
      const clashing = spellings.flatMap(s => names.get(s) ?? []).sort()
      clashes.push(`${relative(SRC, dir) || '.'}: ${clashing.join(', ')}`)
    }
  }
  return clashes
}

describe('case clash guard', () => {
  it('no two names in one src folder differ only by case (import path without extension)', () => {
    expect(findClashes(SRC), 'rename one of each pair so the import paths differ by more than case').toEqual([])
  })
})

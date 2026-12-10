/// <reference types="node" />

import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

// Swipelux retired API v1 and v2 (2026-12-24). Live mode must call v3 only, so
// no source file, test or comment under src/ may name a v1 or v2 path.
const SRC = join(__dirname, '..')
const RETIRED_PATH = /\/v[12]\//

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const full = join(dir, name)
    return statSync(full).isDirectory() ? walk(full) : [full]
  })
}

describe('API version guard', () => {
  it('no v1 or v2 API path anywhere under src/', () => {
    const offenders: string[] = []
    for (const file of walk(SRC)) {
      readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        if (RETIRED_PATH.test(line)) offenders.push(`${relative(SRC, file)}:${i + 1}  ${line.trim()}`)
      })
    }
    expect(offenders, `Retired API paths found:\n${offenders.join('\n')}`).toEqual([])
  })
})

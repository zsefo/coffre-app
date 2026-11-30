import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/**
 * Une base D1 en mémoire pour les tests (SQLite de Node), avec toutes les migrations appliquées.
 * Couvre ce que le Worker utilise : prepare/bind/first/all/run et batch.
 */
export function memoryD1(): D1Database {
  const sqlite = new DatabaseSync(':memory:')
  const dir = join(__dirname, '../../migrations')
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) sqlite.exec(readFileSync(join(dir, f), 'utf8'))

  type Param = string | number | null
  const statement = (sql: string, params: Param[] = []) => {
    const stmt = {
      bind: (...p: unknown[]) => statement(sql, p.map((v) => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v)) as Param[]),
      first: async <T>(col?: string) => {
        const row = sqlite.prepare(sql).get(...params) as Record<string, unknown> | undefined
        if (!row) return null
        return (col ? row[col] : { ...row }) as T
      },
      all: async <T>() => ({ results: sqlite.prepare(sql).all(...params).map((r) => ({ ...r })) as T[], success: true, meta: {} }),
      run: async () => {
        if (/\bRETURNING\b/i.test(sql)) {
          const results = sqlite.prepare(sql).all(...params)
          return { results, success: true, meta: { changes: results.length } }
        }
        const r = sqlite.prepare(sql).run(...params)
        return { results: [], success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }
      },
      raw: async () => sqlite.prepare(sql).all(...params).map((r) => Object.values(r as object)),
    }
    return stmt
  }
  const db = {
    prepare: (sql: string) => statement(sql),
    batch: async (stmts: ReturnType<typeof statement>[]) => {
      sqlite.exec('BEGIN')
      try {
        const out = []
        for (const s of stmts) out.push(await s.all())
        sqlite.exec('COMMIT')
        return out
      } catch (e) {
        sqlite.exec('ROLLBACK')
        throw e
      }
    },
    exec: async (sql: string) => {
      sqlite.exec(sql)
      return { count: 0, duration: 0 }
    },
  }
  return db as unknown as D1Database
}

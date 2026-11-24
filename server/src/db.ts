import pg from 'pg'

/**
 * The database as the server uses it: plain SQL with numbered parameters. PostgreSQL in production (`pg`),
 * PGlite - the same PostgreSQL compiled to WebAssembly - in tests, so they need no database server.
 */
export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>
  /** Several statements in one go, no parameters: one implicit transaction (migrations). */
  exec(sql: string): Promise<unknown>
}

export function createPgDb(url: string): Db & { end(): Promise<void> } {
  const pool = new pg.Pool({ connectionString: url, max: 10 })
  // An idle connection dropped by the database (a restart) must not crash the server.
  pool.on('error', (err) => console.warn(`db: ${err.message}`))
  return {
    query: async <T>(sql: string, params?: unknown[]) => ({ rows: (await pool.query(sql, params)).rows as T[] }),
    exec: (sql) => pool.query(sql),
    end: () => pool.end(),
  }
}

/**
 * The schema, step by step. A step is never edited once released - a change is a new step.
 * Emails are kept lower-case. Tokens and recovery codes are kept only as SHA-256 hashes.
 */
export const MIGRATIONS: string[] = [
  /* 1 - accounts, sign-in methods, sessions, progress */ `
  create table users (
    id uuid primary key default gen_random_uuid(),
    email text not null unique,
    -- true once Google has vouched for the address; a password sign-up cannot prove it (no mail is sent)
    email_verified boolean not null default false,
    name text,
    password_hash text,
    recovery_hash text,
    created_at timestamptz not null default now()
  );
  create table identities (
    provider text not null,
    subject text not null,
    user_id uuid not null references users on delete cascade,
    created_at timestamptz not null default now(),
    primary key (provider, subject)
  );
  create index identities_user on identities (user_id);
  create table sessions (
    token_hash text primary key,
    user_id uuid not null references users on delete cascade,
    created_at timestamptz not null default now(),
    last_seen_at timestamptz not null default now(),
    expires_at timestamptz not null,
    user_agent text
  );
  create index sessions_user on sessions (user_id);
  create table progress (
    user_id uuid primary key references users on delete cascade,
    data jsonb not null,
    revision integer not null default 1,
    updated_at timestamptz not null default now()
  );`,
]

/** Brings the schema up to date on start; each step and its record are one transaction. */
export async function migrate(db: Db): Promise<number> {
  await db.exec('create table if not exists schema_migrations (version integer primary key, at timestamptz not null default now())')
  const { rows } = await db.query<{ v: number | null }>('select max(version) as v from schema_migrations')
  const done = rows[0]?.v ?? 0
  for (let i = done; i < MIGRATIONS.length; i++) {
    await db.exec(`begin; ${MIGRATIONS[i]}; insert into schema_migrations (version) values (${i + 1}); commit;`)
  }
  return MIGRATIONS.length - done
}

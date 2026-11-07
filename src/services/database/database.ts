import Database from 'better-sqlite3';
import type { Database as DatabaseType } from 'better-sqlite3';

export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
}

/**
 * Immutable, versioned migrations. Each migration runs once inside a
 * transaction and the resulting schema version is stored in `schema_migrations`.
 */
export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'initial_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS guild_configs (
        guild_id                  TEXT PRIMARY KEY,
        audio_id                  TEXT,
        audio_file_name           TEXT,
        audio_size_bytes          INTEGER,
        audio_duration_seconds    REAL,
        audio_codec               TEXT,
        audio_sample_rate         INTEGER,
        audio_channels            INTEGER,
        audio_updated_at          INTEGER,
        voice_channel_id          TEXT,
        notification_channel_id   TEXT,
        notification_role_id      TEXT,
        notifications_enabled     INTEGER NOT NULL DEFAULT 0 CHECK (notifications_enabled IN (0,1)),
        still_in_voice            INTEGER NOT NULL DEFAULT 0 CHECK (still_in_voice IN (0,1)),
        playback_delay_ms         INTEGER NOT NULL DEFAULT 3000 CHECK (playback_delay_ms BETWEEN 0 AND 60000),
        max_audio_bytes           INTEGER,
        max_audio_duration_seconds INTEGER,
        created_at                INTEGER NOT NULL,
        updated_at                INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cooldowns (
        guild_id    TEXT NOT NULL,
        user_id     TEXT NOT NULL,
        expires_at  INTEGER NOT NULL,
        created_at  INTEGER NOT NULL,
        PRIMARY KEY (guild_id, user_id)
      );
      CREATE INDEX IF NOT EXISTS idx_cooldowns_expires ON cooldowns (expires_at);
    `,
  },
  {
    version: 2,
    name: 'per_guild_cooldown',
    /*
     * A guild-wide cooldown replaces the per-member one: after a member hears the
     * audio, nobody else hears it for the configured duration. `playback_at`
     * anchors the window to the moment the audio actually started playing, so a
     * member who leaves and re-enters before that moment cannot refresh it.
     * `scope` is the adoption marker: the audio engine refuses to run until the
     * cooldown was configured explicitly.
     */
    sql: `
      ALTER TABLE guild_configs ADD COLUMN cooldown_scope TEXT NOT NULL DEFAULT 'unset';
      ALTER TABLE guild_configs ADD COLUMN cooldown_seconds INTEGER NOT NULL DEFAULT 30;
      CREATE TABLE IF NOT EXISTS guild_cooldown (
        guild_id     TEXT PRIMARY KEY,
        playback_at  INTEGER NOT NULL,
        expires_at   INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_guild_cooldown_expires ON guild_cooldown (expires_at);
      DROP TABLE IF EXISTS cooldowns;
    `,
  },
  {
    version: 3,
    name: 'playback_delay_one_second',
    /*
     * The grouping window before playback is shortened from 3 s to 1 s. It is
     * stored per guild, so the new default only reaches existing servers through
     * an explicit update; leaving it at 3 s makes a fresh join feel like "the
     * bot did nothing" and hides the audio behind a long silence.
     */
    sql: `
      UPDATE guild_configs SET playback_delay_ms = 1000 WHERE playback_delay_ms = 3000;
    `,
  },
  {
    version: 4,
    name: 'playback_delay_one_three_quarter_seconds',
    /*
     * Tuned again by hand: 1.75 s is long enough for the support team to notice
     * a new arrival and short enough that the audio still feels immediate. The
     * stored copy of the old default is moved to the new one; a guild that tuned
     * the delay itself keeps its own value.
     */
    sql: `
      UPDATE guild_configs SET playback_delay_ms = 1750 WHERE playback_delay_ms = 1000;
    `,
  },
];

export class AppDatabase {
  public readonly db: DatabaseType;
  private closed = false;

  private constructor(
    db: DatabaseType,
    /** Filesystem path, or `:memory:` for an in-memory database. */
    public readonly path: string,
  ) {
    this.db = db;
  }

  public static open(path: string): AppDatabase {
    const db = new Database(path, { timeout: 5_000 });
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');
    const instance = new AppDatabase(db, path);
    instance.migrate();
    return instance;
  }

  /** Open an in-memory database for tests. */
  public static openInMemory(): AppDatabase {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    const instance = new AppDatabase(db, ':memory:');
    instance.migrate();
    return instance;
  }

  public migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name    TEXT NOT NULL,
        applied_at INTEGER NOT NULL
      );
    `);
    const applied = new Set(
      (
        this.db.prepare('SELECT version FROM schema_migrations').all() as {
          version: number;
        }[]
      ).map((row) => row.version),
    );
    for (const migration of MIGRATIONS) {
      if (applied.has(migration.version)) continue;
      const run = this.db.transaction(() => {
        this.db.exec(migration.sql);
        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(migration.version, migration.name, Date.now());
      });
      run();
    }
  }

  public schemaVersion(): number {
    const row = this.db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get() as
      { version: number | null } | undefined;
    return row?.version ?? 0;
  }

  public healthCheck(): boolean {
    try {
      const row = this.db.prepare('SELECT 1 AS ok').get() as { ok: number };
      return row.ok === 1;
    } catch {
      return false;
    }
  }

  /** Copy the database to a backup file using SQLite's online backup API. */
  public async backup(destination: string): Promise<void> {
    await this.db.backup(destination);
  }

  public transaction<T>(fn: () => T): T {
    return this.db.transaction(fn)();
  }

  public close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.db.pragma('wal_checkpoint(TRUNCATE)');
    } catch {
      // Checkpoint failures on shutdown are non-fatal.
    }
    this.db.close();
  }
}

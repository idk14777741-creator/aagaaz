import type { Queryable } from '../db';
import { env } from '../env';

/**
 * Runtime switches the organiser console can change without a redeploy.
 *
 * `registration_open` is an operational pause, never a capacity limit. The
 * planning target is a number the organisers watch; it never blocks a
 * registration.
 */

export interface AppSettings {
  registrationOpen: boolean;
  planningTarget: number;
}

const DEFAULTS: AppSettings = {
  registrationOpen: env.registrationOpen,
  planningTarget: 85,
};

export async function readSettings(db: Queryable): Promise<AppSettings> {
  const { rows } = await db.query<{ key: string; value: unknown }>(
    "select key, value from app_settings where key in ('registration_open', 'planning_target')",
  );
  const settings = { ...DEFAULTS };
  for (const row of rows) {
    if (row.key === 'registration_open') settings.registrationOpen = row.value === true;
    if (row.key === 'planning_target') {
      const value = Number(row.value);
      if (Number.isFinite(value) && value > 0) settings.planningTarget = Math.floor(value);
    }
  }
  return settings;
}

export async function writeSetting(
  db: Queryable,
  key: 'registration_open' | 'planning_target',
  value: boolean | number,
): Promise<void> {
  await db.query(
    `insert into app_settings (key, value, updated_at) values ($1, $2::jsonb, now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [key, JSON.stringify(value)],
  );
}

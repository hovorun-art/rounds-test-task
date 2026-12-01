export type MigrateMigratorResponse = void;

/** Brings the database schema up to date with the app's migrations. */
export interface Migrator {
  migrate(): Promise<MigrateMigratorResponse>;
}

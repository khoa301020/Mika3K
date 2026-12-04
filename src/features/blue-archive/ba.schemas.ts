import { Schema } from 'mongoose';

// SchaleDB data lives on its own connection (MONGO_URI_BA). Documents are
// stored as-is (strict: false); only the keys used to upsert and look them up
// are indexed, so the bulk upserts in BaService don't scan the collection.
export const SCHALE_COLLECTIONS = [
  'Students',
  'Currencies',
  'Enemies',
  'Equipments',
  'Furnitures',
  'Items',
  'Raids',
  'RaidSeasons',
  'TimeAttacks',
  'WorldRaids',
  'MultiFloorRaids',
  'Summons',
] as const;

export type SchaleCollection = (typeof SCHALE_COLLECTIONS)[number];

/** Upsert key per collection; everything not listed is keyed by `Id`. */
const SCHALE_KEYS: Partial<Record<SchaleCollection, Record<string, 1>>> = {
  RaidSeasons: { RegionId: 1, Season: 1, RaidId: 1 },
};

export function createSchaleSchema(collection: SchaleCollection): Schema {
  const schema = new Schema({}, { strict: false });
  schema.index(SCHALE_KEYS[collection] ?? { Id: 1 });
  return schema;
}

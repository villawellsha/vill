import { randomUUID } from "node:crypto";
import type { TestDb } from "./db";

/** Fixtures for inventory tests. Everything here is made up for the test and lives only in memory. */

type Fields = Record<string, unknown>;

async function insert(db: TestDb, table: string, fields: Fields): Promise<string> {
  const columns = Object.keys(fields);
  const [row] = await db.sql.query<{ id: string }>(
    `insert into rentals.${table} (${columns.join(", ")}) values (${columns.map((_, i) => `$${i + 1}`).join(", ")}) returning id`,
    columns.map((column) => fields[column]),
  );
  return row.id;
}

export function makeProperty(db: TestDb, name: string, fields: Fields = {}) {
  return insert(db, "properties", { name, ...fields });
}

let counter = 0;

export function makeUnit(db: TestDb, propertyId: string, fields: Fields = {}) {
  counter += 1;
  return insert(db, "units", {
    property_id: propertyId,
    code: `U${counter}`,
    name: `Test unit ${counter}`,
    type: "apartment",
    ...fields,
  });
}

export function makeBed(db: TestDb, unitId: string, fields: Fields = {}) {
  counter += 1;
  return insert(db, "beds", { unit_id: unitId, code: `B${counter}`, label: `Test bed ${counter}`, ...fields });
}

export function photoPath(folder: "photos" | "thumbs" = "photos") {
  return `${randomUUID()}/${folder}/${randomUUID()}.jpg`;
}

export function addPhoto(db: TestDb, parent: { unitId: string } | { bedId: string }, fields: Fields = {}) {
  return insert(db, "unit_media", {
    ...("unitId" in parent ? { unit_id: parent.unitId } : { bed_id: parent.bedId }),
    path: photoPath(),
    ...fields,
  });
}

/** A whole unit that meets rule 12, with the given terms. Not yet published. */
export async function makeReadyUnit(db: TestDb, propertyId: string, fields: Fields = {}) {
  const id = await makeUnit(db, propertyId, {
    description: "A test description.",
    monthly_rent_centavos: 1_000_000,
    ...fields,
  });
  await addPhoto(db, { unitId: id });
  return id;
}

/** A by-the-bed unit that meets rule 12. Not yet published. */
export async function makeReadyBedUnit(db: TestDb, propertyId: string, fields: Fields = {}) {
  const id = await makeUnit(db, propertyId, { rent_mode: "by_bed", type: "room", description: "A shared room for tests.", ...fields });
  await addPhoto(db, { unitId: id });
  return id;
}

/**
 * Sets a status the way server rules do: on the privileged connection, through
 * rentals.status_apply (0009). Not available to signed-in people.
 */
export async function applyStatus(
  db: TestDb,
  target: { unitId: string } | { bedId: string },
  status: string,
  options: { source?: string; availableFrom?: string | null } = {},
) {
  await db.as("app_rentals", (run) =>
    run("select rentals.status_apply($1, $2, $3, $4, $5, $6)", [
      "unitId" in target ? target.unitId : null,
      "bedId" in target ? target.bedId : null,
      status,
      options.source ?? "system",
      "test fixture",
      options.availableFrom ?? null,
    ]),
  );
}

/** A whole unit a visitor can see: ready (rule 12), available and published (rule 4). */
export async function makeListedUnit(db: TestDb, propertyId: string, fields: Fields = {}) {
  const id = await makeReadyUnit(db, propertyId, fields);
  await applyStatus(db, { unitId: id }, "available");
  await db.sql.query("update rentals.units set published = true where id = $1", [id]);
  return id;
}

/** A published by-the-bed room with one listed bed. */
export async function makeListedBed(db: TestDb, propertyId: string, fields: Fields = {}) {
  const unitId = await makeReadyBedUnit(db, propertyId);
  await db.sql.query("update rentals.units set published = true where id = $1", [unitId]);
  const bedId = await makeBed(db, unitId, { monthly_rent_centavos: 400_000, ...fields });
  await applyStatus(db, { bedId }, "available");
  await db.sql.query("update rentals.beds set published = true where id = $1", [bedId]);
  return { unitId, bedId };
}

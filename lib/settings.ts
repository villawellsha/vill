// Categories, units, suppliers and the bulk minimum editor. Owner only.
import { requireOwner, RuleError, transaction, type Db } from "./db-core";
import type { Actor } from "./types";

type Table = "categories" | "units" | "suppliers";
const LABEL: Record<Table, string> = { categories: "category", units: "unit", suppliers: "supplier" };

function cleanName(name: string, table: Table): string {
  const value = name.trim().replace(/\s+/g, " ");
  const max = table === "units" ? 12 : 60;
  if (!value) throw new RuleError(`Type a name for the ${LABEL[table]}.`);
  if (value.length > max) throw new RuleError(`That ${LABEL[table]} name is too long (${max} characters at most).`);
  return value;
}

async function ensureFree(t: Db, table: Table, name: string, selfId: number | null): Promise<void> {
  const clash = await t.get<{ id: number }>(`select id from ${table} where lower(name) = lower($1)`, [name]);
  if (clash && clash.id !== selfId) throw new RuleError(`There is already a ${LABEL[table]} called ${name}.`);
}

async function addNamed(db: Db, actor: Actor, table: "categories" | "units", name: string): Promise<number> {
  requireOwner(actor);
  const value = cleanName(name, table);
  return transaction(db, async (t) => {
    await ensureFree(t, table, value, null);
    return (await t.get<{ id: number }>(`insert into ${table} (name) values ($1) returning id`, [value]))!.id;
  });
}

async function renameNamed(db: Db, actor: Actor, table: Table, id: number, name: string): Promise<void> {
  requireOwner(actor);
  const value = cleanName(name, table);
  await transaction(db, async (t) => {
    await ensureFree(t, table, value, id);
    const { rowCount } = await t.run(`update ${table} set name = $1 where id = $2`, [value, id]);
    if (rowCount === 0) throw new RuleError(`That ${LABEL[table]} no longer exists.`);
  });
}

const USED_BY: Record<Table, string[]> = {
  categories: ["select 1 from items where category_id = $1", "select 1 from count_sessions where category_id = $1"],
  units: ["select 1 from items where unit_id = $1"],
  suppliers: ["select 1 from movements where supplier_id = $1"],
};

export async function isInUse(db: Db, table: Table, id: number): Promise<boolean> {
  for (const sql of USED_BY[table]) if (await db.get(`${sql} limit 1`, [id])) return true;
  return false;
}

async function deleteNamed(db: Db, actor: Actor, table: Table, id: number): Promise<void> {
  requireOwner(actor);
  await transaction(db, async (t) => {
    if (await isInUse(t, table, id)) {
      throw new RuleError(
        table === "suppliers"
          ? "This supplier is in use by receipts in the ledger and cannot be deleted. Deactivate it instead."
          : `This ${LABEL[table]} is in use and cannot be deleted. Move its items to another ${LABEL[table]} first.`,
      );
    }
    await t.run(`delete from ${table} where id = $1`, [id]);
  });
}

export const addCategory = (db: Db, actor: Actor, name: string) => addNamed(db, actor, "categories", name);
export const renameCategory = (db: Db, actor: Actor, id: number, name: string) => renameNamed(db, actor, "categories", id, name);
export const deleteCategory = (db: Db, actor: Actor, id: number) => deleteNamed(db, actor, "categories", id);
export const addUnit = (db: Db, actor: Actor, name: string) => addNamed(db, actor, "units", name);
export const renameUnit = (db: Db, actor: Actor, id: number, name: string) => renameNamed(db, actor, "units", id, name);
export const deleteUnit = (db: Db, actor: Actor, id: number) => deleteNamed(db, actor, "units", id);
export const deleteSupplier = (db: Db, actor: Actor, id: number) => deleteNamed(db, actor, "suppliers", id);

export async function addSupplier(db: Db, actor: Actor, input: { name: string; contact: string }): Promise<number> {
  requireOwner(actor);
  const name = cleanName(input.name, "suppliers");
  const contact = input.contact.trim().slice(0, 120);
  return transaction(db, async (t) => {
    await ensureFree(t, "suppliers", name, null);
    return (await t.get<{ id: number }>("insert into suppliers (name, contact) values ($1, $2) returning id", [name, contact]))!.id;
  });
}

export async function updateSupplier(db: Db, actor: Actor, id: number, input: { name: string; contact: string }): Promise<void> {
  requireOwner(actor);
  const name = cleanName(input.name, "suppliers");
  await transaction(db, async (t) => {
    await ensureFree(t, "suppliers", name, id);
    await t.run("update suppliers set name = $1, contact = $2 where id = $3", [name, input.contact.trim().slice(0, 120), id]);
  });
}

export async function setSupplierActive(db: Db, actor: Actor, id: number, active: boolean): Promise<void> {
  requireOwner(actor);
  await transaction(db, (t) => t.run("update suppliers set active = $1 where id = $2", [active, id]));
}

/** The bulk editor: one Save for every item's minimum on hand. Returns how many changed. */
export async function saveMinimums(db: Db, actor: Actor, rows: { itemId: number; minOnHand: number }[]): Promise<number> {
  requireOwner(actor);
  for (const row of rows) {
    if (!Number.isInteger(row.itemId) || !Number.isInteger(row.minOnHand) || row.minOnHand < 0 || row.minOnHand > 1_000_000_000) {
      throw new RuleError("Every minimum must be a number of 0 or more, with up to 3 decimals.");
    }
  }
  return transaction(db, async (t) => {
    let changed = 0;
    for (const row of rows) {
      changed += (await t.run("update items set min_on_hand = $1 where id = $2 and min_on_hand <> $1", [row.minOnHand, row.itemId])).rowCount;
    }
    return changed;
  });
}

/**
 * Whether a unit is counted in whole numbers only (pc, pack) or allows
 * decimals (kg, L). Only whole-number units can be sold in the shop, so it
 * cannot be opened to decimals while an item in it is flagged (SPEC-07 6.3).
 */
export async function setUnitWholeOnly(db: Db, actor: Actor, id: number, wholeOnly: boolean): Promise<void> {
  requireOwner(actor);
  await transaction(db, async (t) => {
    if (!wholeOnly) {
      const flagged = await t.get<{ name: string }>("select name from items where unit_id = $1 and sold_in_shop order by name limit 1", [id]);
      if (flagged) throw new RuleError(`This unit must stay whole numbers only: ${flagged.name} is sold in the shop. Untick “Sold in the shop” on its items first.`);
    }
    const { rowCount } = await t.run("update units set whole_only = $1 where id = $2", [wholeOnly, id]);
    if (rowCount === 0) throw new RuleError("That unit no longer exists.");
  });
}

export type Named = { id: number; name: string; inUse: boolean; wholeOnly?: boolean };
export type SupplierRow = Named & { contact: string; active: boolean };

export async function listCategories(db: Db): Promise<Named[]> {
  return db.all<Named>(
    `select c.id, c.name, (exists (select 1 from items i where i.category_id = c.id) or exists (select 1 from count_sessions s where s.category_id = c.id)) as "inUse"
       from categories c order by c.name`,
  );
}
export async function listUnits(db: Db): Promise<Named[]> {
  return db.all<Named>(`select u.id, u.name, u.whole_only as "wholeOnly", exists (select 1 from items i where i.unit_id = u.id) as "inUse" from units u order by u.name`);
}
export async function listSuppliers(db: Db): Promise<SupplierRow[]> {
  return db.all<SupplierRow>(
    `select s.id, s.name, s.contact, s.active, exists (select 1 from movements m where m.supplier_id = s.id) as "inUse" from suppliers s order by s.name`,
  );
}

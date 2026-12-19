import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BUCKETS, SIGNED_URL_SECONDS, newObjectName } from "@/lib/storage";
import { createCast, createTestDb, type Actor, type Cast, type TestDb } from "../helpers/db";

let db: TestDb;
let cast: Cast;

beforeAll(async () => {
  db = await createTestDb();
  cast = await createCast(db);
  await db.sql.query("insert into storage.buckets (id, name) values ('shop-private', 'shop-private')");
  await db.sql.query(
    `insert into storage.objects (bucket_id, name) values
      ('rentals-public', 'units/u1/cover.jpg'),
      ('rentals-private', $1),
      ('rentals-private', $2),
      ('shop-private', 'orders/1.pdf')`,
    [`${cast.tenant.id}/id/front.jpg`, `${cast.employee.id}/id/front.jpg`],
  );
});
afterAll(() => db.close());

const visible = (actor: Actor) =>
  db.as(actor, (run) => run<{ bucket_id: string; name: string }>("select bucket_id, name from storage.objects order by bucket_id, name"));
const put = (actor: Actor, bucket: string, name: string) =>
  db.as(actor, (run) => run("insert into storage.objects (bucket_id, name) values ($1, $2) returning id", [bucket, name]));

describe("storage buckets", () => {
  it("one public bucket for unit photos, one private bucket for everything else", async () => {
    const rows = await db.sql.query("select id, public from storage.buckets where id like 'rentals-%' order by id");
    expect(rows).toEqual([
      { id: "rentals-private", public: false },
      { id: "rentals-public", public: true },
    ]);
    expect(BUCKETS).toEqual({ public: "rentals-public", private: "rentals-private" });
  });

  it("both limit file size and type", async () => {
    const rows = await db.sql.query<{ id: string; file_size_limit: number; allowed_mime_types: string[] }>(
      "select id, file_size_limit, allowed_mime_types from storage.buckets where id like 'rentals-%' order by id",
    );
    for (const row of rows) {
      expect(Number(row.file_size_limit)).toBeGreaterThan(0);
      expect(row.allowed_mime_types.length).toBeGreaterThan(0);
    }
    expect(rows[1].allowed_mime_types.every((type) => type.startsWith("image/"))).toBe(true);
  });

  it("signed links last 10 minutes", () => {
    expect(SIGNED_URL_SECONDS).toBe(600);
  });

  it("uploads get a new name in the owner's folder, keeping only a known extension", () => {
    const name = newObjectName("3f0e8a52-0f1c-4a55-9b1e-0d5a3c6f7a11", "ids", "My Passport (final).JPG");
    expect(name).toMatch(/^3f0e8a52-0f1c-4a55-9b1e-0d5a3c6f7a11\/ids\/[0-9a-f-]{36}\.jpg$/);
    expect(name).not.toMatch(/passport/i);
    expect(() => newObjectName("3f0e8a52-0f1c-4a55-9b1e-0d5a3c6f7a11", "ids", "run.exe")).toThrow(/type/i);
    expect(() => newObjectName("3f0e8a52-0f1c-4a55-9b1e-0d5a3c6f7a11", "../x", "a.png")).toThrow(/folder/i);
  });
});

describe("storage: policies", () => {
  it("everyone, signed in or not, can read the public bucket and nothing else of ours by default", async () => {
    expect(await visible("anon")).toEqual([{ bucket_id: "rentals-public", name: "units/u1/cover.jpg" }]);
  });

  it("a tenant reads the public bucket and only their own folder of the private bucket", async () => {
    expect(await visible(cast.tenant)).toEqual([
      { bucket_id: "rentals-private", name: `${cast.tenant.id}/id/front.jpg` },
      { bucket_id: "rentals-public", name: "units/u1/cover.jpg" },
    ]);
  });

  for (const role of ["staff", "admin"] as const) {
    it(`${role}: reads everything in both rentals buckets, and nothing of another app's bucket`, async () => {
      const rows = await visible(cast[role]);
      expect(rows).toHaveLength(3);
      expect(rows.some((row) => row.bucket_id === "shop-private")).toBe(false);
    });

    it(`${role}: can add, replace and delete in both buckets`, async () => {
      await put(cast[role], "rentals-public", `units/u2/${role}.jpg`);
      await put(cast[role], "rentals-private", `contracts/${role}.pdf`);
      const changed = await db.as(cast[role], (run) =>
        run("update storage.objects set metadata = '{}' where name = $1 returning id", [`contracts/${role}.pdf`]),
      );
      expect(changed).toHaveLength(1);
      const gone = await db.as(cast[role], (run) =>
        run("delete from storage.objects where name in ($1, $2) returning id", [`units/u2/${role}.jpg`, `contracts/${role}.pdf`]),
      );
      expect(gone).toHaveLength(2);
    });

    it(`${role}: cannot write to another app's bucket`, async () => {
      await expect(put(cast[role], "shop-private", "x.pdf")).rejects.toThrow(/row-level security/);
    });
  }

  for (const role of ["tenant", "employee", "caretaker"] as const) {
    it(`${role}: can upload into their own private folder only`, async () => {
      expect(await put(cast[role], "rentals-private", `${cast[role].id}/proofs/a.jpg`)).toHaveLength(1);
      await expect(put(cast[role], "rentals-private", `${cast.admin.id}/proofs/a.jpg`)).rejects.toThrow(/row-level security/);
      await expect(put(cast[role], "rentals-private", "proofs/a.jpg")).rejects.toThrow(/row-level security/);
      await expect(put(cast[role], "rentals-public", "units/u1/x.jpg")).rejects.toThrow(/row-level security/);
    });

    it(`${role}: cannot replace or delete a file, even their own`, async () => {
      const changed = await db.as(cast[role], (run) => run("update storage.objects set metadata = '{}' returning id"));
      expect(changed).toEqual([]);
      const gone = await db.as(cast[role], (run) => run("delete from storage.objects returning id"));
      expect(gone).toEqual([]);
    });
  }

  it("a visitor cannot upload anywhere", async () => {
    await expect(put("anon", "rentals-public", "units/u1/x.jpg")).rejects.toThrow(/row-level security/);
    await expect(put("anon", "rentals-private", "x/y.jpg")).rejects.toThrow(/row-level security/);
  });
});

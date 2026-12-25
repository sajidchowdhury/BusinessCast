/**
 * Phase 8: fetchAllRows against a stub client — the 1,000-row page loop,
 * exact-count handling, empty tables and the null-count guard, plus error
 * propagation for both the head-count query and a failing page select.
 * This is the pagination loop every screen's data load depends on; until
 * now it had no test at all.
 */
import { describe, expect, it } from "vitest";
import { fetchAllRows } from "./fetch-all";
import { createStubClient, type StubClient } from "./stub-client";

// fetchAllRows types its parameter as the real Supabase client; the stub
// implements exactly the slice the loop calls, so the cast is test-only.
type Client = Awaited<ReturnType<typeof import("./server").createClient>>;
const asClient = (stub: StubClient) => stub as unknown as Client;

function manyRows(n: number): Record<string, unknown>[] {
  return Array.from({ length: n }, (_, i) => ({
    id: String(i + 1).padStart(7, "0"),
    name: `row-${i + 1}`,
  }));
}

describe("fetchAllRows pagination", () => {
  it("paginates a 1,250-row table into two ordered pages", async () => {
    const stub = createStubClient({ tables: { products: manyRows(1250) } });
    const rows = await fetchAllRows<{ id: string; name: string }>(
      asClient(stub),
      "products",
      "id,name",
    );
    expect(rows).toHaveLength(1250);
    expect(rows[0]).toEqual({ id: "0000001", name: "row-1" });
    expect(rows[1249]).toEqual({ id: "0001250", name: "row-1250" });
    // One head-count, then exactly two paged selects (0–999, 1000–1999).
    expect(stub.__log.filter((e) => e.kind === "head-count")).toHaveLength(1);
    const selects = stub.__log.filter((e) => e.kind === "select");
    expect(selects).toHaveLength(2);
    expect(selects[0].range).toEqual([0, 999]);
    expect(selects[1].range).toEqual([1000, 1999]);
  });

  it("fetches a 1,000-row table in a single page", async () => {
    const stub = createStubClient({ tables: { products: manyRows(1000) } });
    const rows = await fetchAllRows<{ id: string }>(asClient(stub), "products", "id");
    expect(rows).toHaveLength(1000);
    expect(stub.__log.filter((e) => e.kind === "select")).toHaveLength(1);
  });

  it("returns [] for an empty table without issuing a data query", async () => {
    const stub = createStubClient({ tables: { products: [] } });
    const rows = await fetchAllRows<{ id: string }>(asClient(stub), "products", "id");
    expect(rows).toEqual([]);
    expect(stub.__log.some((e) => e.table === "products" && e.kind === "select")).toBe(false);
  });

  it("treats a null count as an empty table (loop guard)", async () => {
    const stub = createStubClient({
      tables: { products: manyRows(5) },
      headCountOverrides: { products: null },
    });
    const rows = await fetchAllRows<{ id: string }>(asClient(stub), "products", "id");
    expect(rows).toEqual([]);
  });

  it("sorts by the ordered column even when the rows arrive unsorted", async () => {
    const rowsUnsorted = [
      { id: "0000003", name: "c" },
      { id: "0000001", name: "a" },
      { id: "0000002", name: "b" },
    ];
    const stub = createStubClient({ tables: { products: rowsUnsorted } });
    const rows = await fetchAllRows<{ id: string }>(asClient(stub), "products", "id");
    expect(rows.map((r) => r.id)).toEqual(["0000001", "0000002", "0000003"]);
  });

  it("throws the head-count error message (missing table)", async () => {
    const stub = createStubClient({
      headErrors: { sales_rows: 'relation "public.sales_rows" does not exist' },
    });
    await expect(
      fetchAllRows<{ id: string }>(asClient(stub), "sales_rows", "id"),
    ).rejects.toThrow(/does not exist/);
  });

  it("throws when the page select fails (missing column)", async () => {
    const stub = createStubClient({
      tables: { sales_rows: manyRows(3) },
      errors: { sales_rows: "column sales_rows.opening_stock does not exist" },
    });
    await expect(
      fetchAllRows<{ id: string }>(asClient(stub), "sales_rows", "id,opening_stock"),
    ).rejects.toThrow(/opening_stock does not exist/);
  });
});

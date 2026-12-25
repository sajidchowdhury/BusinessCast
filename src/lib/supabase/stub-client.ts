/**
 * Test-only stub of the Supabase PostgREST client slice the app's read
 * paths use (`fetchAllRows` head-count + paged selects, `loadCalendarEvents`
 * plain select, settings `maybeSingle`). No network, no dependency: an
 * in-memory table map with per-table error injection and a query log the
 * tests can assert on. Never imported by production code.
 *
 * Cast with `asClient()` where a real `Client` type is expected — the stub
 * deliberately implements only the methods the read paths call, and the
 * cast keeps the production signatures untouched.
 */
export interface StubClientOptions {
  /** Table name → rows (plain objects, shaped like the DB returns them). */
  tables?: Record<string, Record<string, unknown>[]>;
  /** Error returned by every data select against the table (e.g. a 42703 column error). */
  errors?: Record<string, string>;
  /** Error returned only by the count/head query (e.g. a 42P01 missing table). */
  headErrors?: Record<string, string>;
  /**
   * Override what the head-count query reports for a table (number, or null
   * to simulate Supabase declining to report a count).
   */
  headCountOverrides?: Record<string, number | null>;
}

export interface StubQueryLogEntry {
  table: string;
  kind: "head-count" | "select";
  range?: [number, number];
}

interface StubResult {
  data: Record<string, unknown>[] | Record<string, unknown> | null;
  error: { message: string } | null;
  count: number | null;
}

export interface StubClient {
  from(table: string): {
    select(
      select: string,
      options?: { count?: string; head?: boolean },
    ): {
      order(column: string, options?: { ascending?: boolean }): {
        range(from: number, to: number): PromiseLike<StubResult>;
      };
      range(from: number, to: number): PromiseLike<StubResult>;
      maybeSingle(): PromiseLike<StubResult>;
    };
  };
  __log: StubQueryLogEntry[];
}

export function createStubClient(options: StubClientOptions = {}): StubClient {
  const tables = options.tables ?? {};
  const errors = options.errors ?? {};
  const headErrors = options.headErrors ?? {};
  const headCountOverrides = options.headCountOverrides ?? {};
  const log: StubQueryLogEntry[] = [];

  function buildFrom(table: string) {
    let head = false;
    let countExact = false;
    let orderColumn: string | null = null;
    let rangeFrom: number | null = null;
    let rangeTo: number | null = null;
    let single = false;

    function result(): StubResult {
      const rows = tables[table] ?? [];
      if (head) {
        log.push({ table, kind: "head-count" });
        const message = headErrors[table];
        if (message) return { data: null, error: { message }, count: null };
        if (table in headCountOverrides) {
          return { data: null, error: null, count: headCountOverrides[table] };
        }
        return { data: null, error: null, count: countExact ? rows.length : null };
      }
      log.push({
        table,
        kind: "select",
        range: rangeFrom !== null && rangeTo !== null ? [rangeFrom, rangeTo] : undefined,
      });
      const message = errors[table];
      if (message) return { data: null, error: { message }, count: null };
      let data = [...rows];
      if (orderColumn !== null) {
        const column = orderColumn;
        data.sort((a, b) =>
          String(a[column] ?? "").localeCompare(String(b[column] ?? "")),
        );
      }
      if (rangeFrom !== null && rangeTo !== null) {
        data = data.slice(rangeFrom, rangeTo + 1);
      }
      if (single) return { data: data[0] ?? null, error: null, count: null };
      return { data, error: null, count: data.length };
    }

    const api = {
      select(_select: string, opts?: { count?: string; head?: boolean }) {
        head = Boolean(opts?.head);
        countExact = opts?.count === "exact";
        return api;
      },
      order(column: string, _opts?: { ascending?: boolean }) {
        orderColumn = column;
        return api;
      },
      range(from: number, to: number) {
        rangeFrom = from;
        rangeTo = to;
        return api;
      },
      maybeSingle() {
        single = true;
        return Promise.resolve(result());
      },
      then(
        onFulfilled?: (value: StubResult) => unknown,
        onRejected?: (reason: unknown) => unknown,
      ) {
        return Promise.resolve(result()).then(onFulfilled, onRejected);
      },
    };
    return api;
  }

  // The builder matches the declared shape; the cast is needed because the
  // chainable builder type is declared structurally while `buildFrom` is
  // inferred loosely.
  const client: StubClient = {
    from: (table) => buildFrom(table) as ReturnType<StubClient["from"]>,
    __log: log,
  };
  return client;
}

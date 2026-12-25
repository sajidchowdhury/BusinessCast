"use client";

/**
 * Calendar editor (migration 0007) — two-region inline editing.
 *
 * Global seed rows (owner_id null) are never written directly: saving an
 * edit on one creates an owner override row, and the resolver in
 * src/lib/festivals.ts hides the global row of the same
 * (region, kind, year of start_date) bucket. "Revert" deletes the owner
 * row and the global seed shows through again. Islamic dates show a
 * moon-sighting hint; China shutdown windows are marked and feed the
 * order timeline (Phase 6).
 *
 * Editing state is a dirty-patch map keyed by row identity: after every
 * save + router.refresh() the props arrive fresh from the server and the
 * drafts re-derive, so a global row that turned into an owner row cannot
 * leave stale state behind.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { DEMAND_FESTIVAL_KINDS, ISLAMIC_KINDS } from "@/lib/festivals";

export interface EditorRow {
  id: string | null;
  ownerId: string | null;
  /** True when this owner row overrides a built-in seed row of the same bucket. */
  isOverride?: boolean;
  region: "BD" | "CN";
  kind: string;
  name: string;
  startDate: string;
  endDate: string;
  demandRelevant: boolean;
  supplyRelevant: boolean;
  shutdown: boolean;
  preDays: number;
  source: string | null;
  note: string | null;
}

interface Draft {
  startDate: string;
  endDate: string;
  preDays: string;
  note: string;
  shutdown: boolean;
}

type DirtyPatch = Partial<Draft>;

interface NewEvent {
  region: "BD" | "CN";
  kind: string;
  name: string;
  startDate: string;
  endDate: string;
  preDays: string;
  demandRelevant: boolean;
  supplyRelevant: boolean;
  shutdown: boolean;
  note: string;
}

function emptyNewEvent(year: number): NewEvent {
  return {
    region: "BD",
    kind: "",
    name: "",
    startDate: `${year}-01-01`,
    endDate: `${year}-01-01`,
    preDays: "0",
    demandRelevant: true,
    supplyRelevant: false,
    shutdown: false,
    note: "",
  };
}

function toDraft(row: EditorRow): Draft {
  return {
    startDate: row.startDate,
    endDate: row.endDate,
    preDays: String(row.preDays),
    note: row.note ?? "",
    shutdown: row.shutdown,
  };
}

function sameDraft(a: Draft, b: Draft): boolean {
  return (
    a.startDate === b.startDate &&
    a.endDate === b.endDate &&
    String(a.preDays) === String(b.preDays) &&
    a.note === b.note &&
    a.shutdown === b.shutdown
  );
}

function keyOf(row: EditorRow): string {
  return row.ownerId ? `o:${row.id}` : `g:${row.region}:${row.kind}:${row.startDate}`;
}

const inputCls =
  "w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs outline-none focus:border-teal-600 focus:ring-1 focus:ring-teal-100";

const sourceChipCls: Record<string, string> = {
  fixed: "bg-slate-100 text-slate-600",
  announced: "bg-emerald-50 text-emerald-700",
  official: "bg-emerald-50 text-emerald-700",
  expected: "bg-amber-50 text-amber-700",
  estimated: "bg-amber-50 text-amber-700",
  planning: "bg-teal-50 text-teal-700",
  "owner edit": "bg-teal-50 text-teal-700",
};

export default function CalendarEditor({
  year,
  today,
  editable,
  rows,
}: {
  year: number;
  today: string;
  editable: boolean;
  rows: EditorRow[];
}) {
  const router = useRouter();
  const [dirty, setDirty] = useState<Record<string, DirtyPatch>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [savingNew, setSavingNew] = useState(false);
  // Defaults land in the year being viewed, so the new row is visible after save.
  const [draftNew, setDraftNew] = useState<NewEvent>(() => emptyNewEvent(year));

  function setNew<K extends keyof NewEvent>(key: K, value: NewEvent[K]) {
    setDraftNew((prev) => ({ ...prev, [key]: value }));
  }

  /**
   * Insert a brand-new event as an owner row. The resolver in
   * src/lib/festivals.ts shows owner rows alongside the seed, so a new kind
   * appears immediately; a new row in an existing (region, kind, year) bucket
   * overrides the built-in one, exactly like an in-place edit.
   */
  async function addEvent() {
    setError(null);
    setNotice(null);
    const kind = draftNew.kind.trim();
    const name = draftNew.name.trim();
    if (!kind || !name) {
      setError("An event needs a kind (for example eid_fitr) and a display name.");
      return;
    }
    if (!draftNew.startDate || !draftNew.endDate) {
      setError("An event needs both a start and an end date.");
      return;
    }
    if (draftNew.endDate < draftNew.startDate) {
      setError("The end date is before the start date.");
      return;
    }
    if (!/^[a-z0-9_]+$/.test(kind)) {
      setError("Use lowercase letters, digits and underscores for the kind (for example eid_fitr).");
      return;
    }
    setSavingNew(true);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("Not signed in.");
      const { error: insertError } = await supabase.from("calendar_events").insert({
        owner_id: user.id,
        region: draftNew.region,
        kind,
        name,
        start_date: draftNew.startDate,
        end_date: draftNew.endDate,
        demand_relevant: draftNew.demandRelevant,
        supply_relevant: draftNew.supplyRelevant,
        shutdown: draftNew.shutdown,
        pre_days: Math.max(0, Number(draftNew.preDays) || 0),
        note: draftNew.note.trim() || null,
        source: "owner added",
      });
      if (insertError) throw new Error(insertError.message);
      setNotice(`${name} added for ${draftNew.startDate.slice(0, 4)}.`);
      setDraftNew(emptyNewEvent(year));
      setAdding(false);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSavingNew(false);
    }
  }

  const draftOf = (row: EditorRow): Draft => ({ ...toDraft(row), ...dirty[keyOf(row)] });
  const isChanged = (row: EditorRow): boolean => sameDraft(draftOf(row), toDraft(row)) === false;

  const bd = rows.filter((r) => r.region === "BD");
  const cn = rows.filter((r) => r.region === "CN");

  function update(key: string, patch: DirtyPatch) {
    setDirty((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }));
  }

  async function saveRow(row: EditorRow) {
    const key = keyOf(row);
    const draft = draftOf(row);
    if (sameDraft(draft, toDraft(row))) return;
    if (draft.endDate < draft.startDate) {
      setError(`${row.name}: end date is before the start date.`);
      return;
    }
    setError(null);
    setNotice(null);
    setBusyKey(key);
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("Not signed in.");
      const payload = {
        start_date: draft.startDate,
        end_date: draft.endDate,
        pre_days: Math.max(0, Number(draft.preDays) || 0),
        note: draft.note.trim() || null,
        shutdown: draft.shutdown,
      };
      if (row.ownerId) {
        // Owner row: update in place.
        const { error: updateError } = await supabase
          .from("calendar_events")
          .update(payload)
          .eq("id", row.id)
          .eq("owner_id", user.id);
        if (updateError) throw new Error(updateError.message);
      } else {
        // Global seed row: replace any previous override of the same
        // (region, kind, year) bucket, then insert the owner override.
        const yearStart = `${year}-01-01`;
        const yearEnd = `${year}-12-31`;
        const { error: deleteError } = await supabase
          .from("calendar_events")
          .delete()
          .eq("owner_id", user.id)
          .eq("region", row.region)
          .eq("kind", row.kind)
          .gte("start_date", yearStart)
          .lte("start_date", yearEnd);
        if (deleteError) throw new Error(deleteError.message);
        const { error: insertError } = await supabase
          .from("calendar_events")
          .insert({
            owner_id: user.id,
            region: row.region,
            kind: row.kind,
            name: row.name,
            demand_relevant: row.demandRelevant,
            supply_relevant: row.supplyRelevant,
            source: "owner edit",
            ...payload,
          });
        if (insertError) throw new Error(insertError.message);
      }
      setNotice(`${row.name} saved — your row now overrides the built-in date.`);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyKey(null);
    }
  }

  async function revertOverride(row: EditorRow) {
    if (!row.ownerId || !row.id) return;
    setError(null);
    setNotice(null);
    setBusyKey(keyOf(row));
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("Not signed in.");
      const { error: deleteError } = await supabase
        .from("calendar_events")
        .delete()
        .eq("id", row.id)
        .eq("owner_id", user.id);
      if (deleteError) throw new Error(deleteError.message);
      setNotice(
        row.isOverride
          ? `${row.name} reverted to the built-in date.`
          : `${row.name} deleted — it was your own row, so nothing replaces it.`,
      );
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="space-y-4">
      {!editable ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
          Editing is disabled until migration 0007_calendar_events.sql has been
          run in Supabase.
        </p>
      ) : null}
      {error ? (
        <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">{error}</p>
      ) : null}
      {notice ? (
        <p className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700">{notice}</p>
      ) : null}

      {editable ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold">Add an event</h2>
              <p className="text-xs text-slate-500">
                A new festival, a new shutdown window, or a year the built-in calendar
                does not cover yet.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setAdding((v) => !v);
                setError(null);
                setNotice(null);
              }}
              className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
            >
              {adding ? "Close" : "Add event"}
            </button>
          </div>

          {adding ? (
            <div className="mt-4 space-y-3 border-t border-slate-100 pt-4">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <label className="block text-[11px] text-slate-500">
                  Region
                  <select
                    value={draftNew.region}
                    onChange={(e) => setNew("region", e.target.value as "BD" | "CN")}
                    className={`mt-1 ${inputCls}`}
                  >
                    <option value="BD">Bangladesh (demand)</option>
                    <option value="CN">China (supply)</option>
                  </select>
                </label>
                <label className="block text-[11px] text-slate-500">
                  Kind
                  <input
                    type="text"
                    value={draftNew.kind}
                    placeholder="eid_fitr"
                    onChange={(e) => setNew("kind", e.target.value)}
                    className={`mt-1 ${inputCls}`}
                  />
                </label>
                <label className="block text-[11px] text-slate-500 sm:col-span-2">
                  Display name
                  <input
                    type="text"
                    value={draftNew.name}
                    placeholder="Eid-ul-Fitr"
                    onChange={(e) => setNew("name", e.target.value)}
                    className={`mt-1 ${inputCls}`}
                  />
                </label>
                <label className="block text-[11px] text-slate-500">
                  Start
                  <input
                    type="date"
                    value={draftNew.startDate}
                    onChange={(e) => setNew("startDate", e.target.value)}
                    className={`mt-1 ${inputCls}`}
                  />
                </label>
                <label className="block text-[11px] text-slate-500">
                  End
                  <input
                    type="date"
                    value={draftNew.endDate}
                    min={draftNew.startDate}
                    onChange={(e) => setNew("endDate", e.target.value)}
                    className={`mt-1 ${inputCls}`}
                  />
                </label>
                <label className="block text-[11px] text-slate-500">
                  Pre-days
                  <input
                    type="number"
                    min={0}
                    value={draftNew.preDays}
                    onChange={(e) => setNew("preDays", e.target.value)}
                    className={`mt-1 ${inputCls}`}
                  />
                </label>
                <label className="block text-[11px] text-slate-500">
                  Note
                  <input
                    type="text"
                    value={draftNew.note}
                    onChange={(e) => setNew("note", e.target.value)}
                    className={`mt-1 ${inputCls}`}
                  />
                </label>
              </div>
              <div className="flex flex-wrap gap-4 text-xs text-slate-700">
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={draftNew.demandRelevant}
                    onChange={(e) => setNew("demandRelevant", e.target.checked)}
                  />
                  affects demand (forecast learns from it)
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={draftNew.supplyRelevant}
                    onChange={(e) => setNew("supplyRelevant", e.target.checked)}
                  />
                  affects supply
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={draftNew.shutdown}
                    onChange={(e) => setNew("shutdown", e.target.checked)}
                  />
                  factories closed
                </label>
              </div>
              <button
                type="button"
                onClick={addEvent}
                disabled={savingNew}
                className="rounded-lg bg-teal-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                {savingNew ? "Adding…" : "Add this event"}
              </button>
              <p className="text-[11px] text-slate-500">
                New rows are yours: they override the built-in calendar for that year
                and can be deleted again. Only the three forecast kinds
                (eid_fitr, eid_azha, durga_puja) are scored on the Forecast screen.
              </p>
            </div>
          ) : null}
        </section>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <RegionPanel
          title="Bangladesh — demand events"
          subtitle="The forecast learns its festival windows from these rows."
          rows={bd}
          editable={editable}
          year={year}
          today={today}
          draftOf={draftOf}
          busyKey={busyKey}
          isChanged={isChanged}
          onUpdate={update}
          onSave={saveRow}
          onRevert={revertOverride}
        />
        <RegionPanel
          title="China — supply events"
          subtitle="Shutdown windows tell the order timeline when factories are closed."
          rows={cn}
          editable={editable}
          year={year}
          today={today}
          draftOf={draftOf}
          busyKey={busyKey}
          isChanged={isChanged}
          onUpdate={update}
          onSave={saveRow}
          onRevert={revertOverride}
        />
      </div>
    </div>
  );
}

function RegionPanel({
  title,
  subtitle,
  rows,
  editable,
  year,
  today,
  busyKey,
  draftOf,
  isChanged,
  onUpdate,
  onSave,
  onRevert,
}: {
  title: string;
  subtitle: string;
  rows: EditorRow[];
  editable: boolean;
  year: number;
  today: string;
  busyKey: string | null;
  draftOf: (row: EditorRow) => Draft;
  isChanged: (row: EditorRow) => boolean;
  onUpdate: (key: string, patch: DirtyPatch) => void;
  onSave: (row: EditorRow) => void;
  onRevert: (row: EditorRow) => void;
}) {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-base font-semibold">{title}</h2>
        <p className="text-xs text-slate-500">{subtitle}</p>
      </div>
      <ul className="space-y-2">
        {rows.map((row) => (
          <EventCard
            key={keyOf(row)}
            row={row}
            year={year}
            today={today}
            editable={editable}
            draft={draftOf(row)}
            busy={busyKey === keyOf(row)}
            changed={isChanged(row)}
            onUpdate={onUpdate}
            onSave={onSave}
            onRevert={onRevert}
          />
        ))}
      </ul>
    </section>
  );
}

function EventCard({
  row,
  year,
  today,
  editable,
  draft,
  busy,
  changed,
  onUpdate,
  onSave,
  onRevert,
}: {
  row: EditorRow;
  year: number;
  today: string;
  editable: boolean;
  draft: Draft;
  busy: boolean;
  changed: boolean;
  onUpdate: (key: string, patch: DirtyPatch) => void;
  onSave: (row: EditorRow) => void;
  onRevert: (row: EditorRow) => void;
}) {
  const key = keyOf(row);
  const islamic = (ISLAMIC_KINDS as readonly string[]).includes(row.kind);
  const forecastable = (DEMAND_FESTIVAL_KINDS as readonly string[]).includes(row.kind);
  const duration = Math.max(
    1,
    daysBetween(draft.startDate, draft.endDate) + 1,
  );
  const countdown = daysBetween(today, draft.startDate);
  const source = row.ownerId ? "owner edit" : row.source ?? "";

  return (
    <li
      className={`rounded-xl border bg-white p-3 shadow-sm ${
        changed ? "border-teal-500" : "border-slate-200"
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">{row.name}</span>
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
            sourceChipCls[source] ?? "bg-slate-100 text-slate-600"
          }`}
        >
          {source || "seed"}
        </span>
        {row.ownerId ? (
          <span className="rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-700">
            your edit
          </span>
        ) : null}
        {draft.shutdown ? (
          <span className="rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-semibold text-red-700">
            factories closed
          </span>
        ) : null}
        <span className="ml-auto text-[11px] text-slate-500">
          {duration} day{duration === 1 ? "" : "s"}
        </span>
      </div>

      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label className="block text-[11px] text-slate-500">
          Start
          <input
            type="date"
            value={draft.startDate}
            disabled={!editable || busy}
            onChange={(e) => onUpdate(key, { startDate: e.target.value })}
            className={`mt-1 ${inputCls}`}
          />
        </label>
        <label className="block text-[11px] text-slate-500">
          End
          <input
            type="date"
            value={draft.endDate}
            disabled={!editable || busy}
            min={draft.startDate}
            onChange={(e) => onUpdate(key, { endDate: e.target.value })}
            className={`mt-1 ${inputCls}`}
          />
        </label>
        <label className="block text-[11px] text-slate-500">
          Pre-days
          <input
            type="number"
            min={0}
            value={draft.preDays}
            disabled={!editable || busy || row.region === "CN"}
            onChange={(e) => onUpdate(key, { preDays: e.target.value })}
            className={`mt-1 ${inputCls}`}
          />
        </label>
        {row.region === "CN" ? (
          <label className="block text-[11px] text-slate-500">
            Shutdown
            <select
              value={draft.shutdown ? "yes" : "no"}
              disabled={!editable || busy}
              onChange={(e) => onUpdate(key, { shutdown: e.target.value === "yes" })}
              className={`mt-1 ${inputCls}`}
            >
              <option value="no">open</option>
              <option value="yes">closed</option>
            </select>
          </label>
        ) : (
          <div className="text-[11px] text-slate-500">
            Window start
            <p className="mt-1 font-semibold text-slate-700">
              {draft.preDays === "0"
                ? "at event start"
                : shiftISO(draft.startDate, -(Number(draft.preDays) || 0))}
            </p>
          </div>
        )}
      </div>

      {islamic ? (
        <p className="mt-2 text-[11px] text-amber-700">
          Islamic date — confirm after moon sighting before trusting the window.
        </p>
      ) : null}
      {row.region === "BD" && countdown !== undefined ? (
        <p className="mt-1 text-[11px] text-slate-500">
          {countdown > 0
            ? `${countdown} days from today`
            : countdown === 0
              ? "today"
              : `${Math.abs(countdown)} days ago`}
        </p>
      ) : null}

      <label className="mt-2 block text-[11px] text-slate-500">
        Note
        <input
          type="text"
          value={draft.note}
          disabled={!editable || busy}
          placeholder={row.note ?? ""}
          onChange={(e) => onUpdate(key, { note: e.target.value })}
          className={`mt-1 ${inputCls}`}
        />
      </label>

      <div className="mt-2 flex flex-wrap items-center gap-3">
        {editable && changed ? (
          <button
            type="button"
            onClick={() => onSave(row)}
            disabled={busy}
            className="rounded-lg bg-teal-700 px-3 py-1 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
          >
            {busy ? "Saving…" : "Save"}
          </button>
        ) : null}
        {editable && row.ownerId ? (
          <button
            type="button"
            onClick={() => onRevert(row)}
            disabled={busy}
            className="rounded-lg border border-slate-300 px-3 py-1 text-xs font-semibold text-slate-600 hover:border-red-400 hover:text-red-600 disabled:opacity-50"
          >
            {row.isOverride ? "Revert to built-in" : "Delete"}
          </button>
        ) : null}
        {forecastable ? (
          <a
            href={`/forecast?festival=${row.kind}`}
            className="text-xs font-semibold text-teal-700 hover:underline"
          >
            Forecast this festival →
          </a>
        ) : null}
      </div>
    </li>
  );
}

function shiftISO(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function daysBetween(a: string, b: string): number {
  const ms = Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`);
  return Math.round(ms / 86400000);
}

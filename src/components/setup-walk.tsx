"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { addAnswerPhotos, addUnit, removeAnswerPhoto, removeUnit, saveAnswer } from "@/app/actions/setup-walk";
import { captureFields, fieldKind, fieldLabel, itemName, lastKey, type Answer, type ChecklistItem, type Result } from "@/lib/checklist";
import { shrink } from "./photo-input";
import { inputClass, secondaryButtonClass } from "./ui";

// The checklist for one section of a setup walk. Every tap saves by itself;
// the bar at the top says whether everything has reached the server.

type Draft = Omit<Answer, "id" | "sectionId"> & { id: string | null };
type SaveState = "saved" | "saving" | "failed";

const key = (itemId: string, seq: number) => `${itemId}:${seq}`;
const blank = (itemId: string, seq: number): Draft => ({
  id: null,
  itemId,
  seq,
  name: null,
  result: null,
  failedChecks: [],
  capture: {},
  lastDone: {},
  later: [],
  note: null,
  priority: null,
  photos: [],
});

const RESULT_STYLE: Record<Result, string> = {
  pass: "border-emerald-600 bg-emerald-600 text-white",
  fail: "border-red-600 bg-red-600 text-white",
  na: "border-slate-600 bg-slate-600 text-white",
  later: "border-amber-500 bg-amber-400 text-slate-900",
};
const offClass = "border-slate-300 bg-white text-slate-700 hover:bg-slate-50";
const laterOn = "border-amber-500 bg-amber-100 text-amber-900";

export function SetupWalk({
  walkId,
  sectionId,
  items,
  initial,
}: {
  walkId: string;
  sectionId: string;
  items: ChecklistItem[];
  initial: Answer[];
}) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() => Object.fromEntries(initial.map((a) => [key(a.itemId, a.seq), a])));
  const [state, setState] = useState<SaveState>("saved");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const router = useRouter();
  const latest = useRef(drafts);
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const dirty = useRef(new Set<string>());
  const running = useRef(0);

  useEffect(() => {
    latest.current = drafts;
  }, [drafts]);

  // warn before leaving while something has not reached the server
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty.current.size || running.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  async function push(k: string) {
    const d = latest.current[k];
    if (!d) {
      dirty.current.delete(k);
      return;
    }
    dirty.current.delete(k);
    running.current++;
    setState("saving");
    let res: Awaited<ReturnType<typeof saveAnswer>>;
    try {
      res = await saveAnswer(walkId, d.itemId, d.seq, d);
    } catch {
      res = { error: "No connection. Your answers are still on this screen. Tap Try again when you have signal." };
    }
    running.current--;
    if (res.error || !res.answer) {
      dirty.current.add(k);
      setError(res.error ?? "That didn't save.");
      setState("failed");
      return;
    }
    const id = res.answer.id;
    setDrafts((all) => (all[k] && !all[k].id ? { ...all, [k]: { ...all[k], id } } : all));
    if (!dirty.current.size && !running.current) {
      setError(null);
      setState("saved");
      router.refresh(); // the progress counts beside the checklist
    }
  }

  function change(itemId: string, seq: number, patch: Partial<Draft>) {
    const k = key(itemId, seq);
    setDrafts((all) => {
      const next = { ...all, [k]: { ...(all[k] ?? blank(itemId, seq)), ...patch } };
      latest.current = next;
      return next;
    });
    dirty.current.add(k);
    setState("saving");
    clearTimeout(timers.current[k]);
    timers.current[k] = setTimeout(() => push(k), 500);
  }

  function retry() {
    setError(null);
    for (const k of [...dirty.current]) push(k);
  }

  async function newUnit(itemId: string) {
    setBusy(itemId);
    let res: Awaited<ReturnType<typeof addUnit>>;
    try {
      res = await addUnit(walkId, itemId);
    } catch {
      res = { error: "No connection. Try again when you have signal." };
    }
    setBusy(null);
    if (res.error || !res.answer) {
      setError(res.error ?? "That didn't save.");
      setState("failed");
      return;
    }
    const a = res.answer;
    setDrafts((all) => {
      const next = { ...all, [key(a.itemId, a.seq)]: a };
      delete next[key(itemId, 0)];
      return next;
    });
  }

  async function dropUnit(d: Draft) {
    if (!window.confirm("Remove this one and its photos from the walk?")) return;
    const k = key(d.itemId, d.seq);
    clearTimeout(timers.current[k]);
    dirty.current.delete(k);
    if (d.id) {
      try {
        const res = await removeUnit(walkId, d.id);
        if (res.error) throw new Error(res.error);
      } catch {
        setError("That didn't remove. Check your signal and try again.");
        setState("failed");
        return;
      }
    }
    setDrafts((all) => {
      const next = { ...all };
      delete next[k];
      return next;
    });
  }

  async function addPhotos(itemId: string, seq: number, input: HTMLInputElement) {
    const files = Array.from(input.files ?? []);
    input.value = "";
    if (!files.length) return;
    const k = key(itemId, seq);
    setBusy(k);
    const fd = new FormData();
    for (const f of files.slice(0, 6)) {
      const small = await shrink(f);
      fd.append("photos", small, small.name);
    }
    let res: Awaited<ReturnType<typeof addAnswerPhotos>>;
    try {
      res = await addAnswerPhotos(walkId, itemId, seq, fd);
    } catch {
      res = { error: "The photo didn't upload. It is still in your camera roll: check your signal and add it again." };
    }
    setBusy(null);
    if (res.error || !res.answer) {
      setError(res.error ?? "The photo didn't upload.");
      setState("failed");
      return;
    }
    const a = res.answer;
    setDrafts((all) => ({ ...all, [k]: { ...(all[k] ?? blank(itemId, seq)), id: a.id, photos: a.photos } }));
  }

  async function dropPhoto(d: Draft, photo: string) {
    if (!d.id) return;
    try {
      const res = await removeAnswerPhoto(walkId, d.id, photo);
      if (res.answer) {
        const photos = res.answer.photos;
        setDrafts((all) => ({ ...all, [key(d.itemId, d.seq)]: { ...all[key(d.itemId, d.seq)], photos } }));
      }
    } catch {
      setError("That photo didn't remove. Check your signal and try again.");
      setState("failed");
    }
  }

  const yesNo = sectionId === "docs";

  function body(item: ChecklistItem, d: Draft) {
    const fields = captureFields(item);
    const set = (patch: Partial<Draft>) => change(item.id, d.seq, patch);
    const toggleLater = (k: string) => set({ later: d.later.includes(k) ? d.later.filter((x) => x !== k) : [...d.later, k] });
    const results: [Result, string][] = [
      ["pass", yesNo ? "Yes" : "Pass"],
      ["fail", yesNo ? "No" : "Fail"],
      ["na", "N/A"],
      ["later", "Later"],
    ];
    const k = key(item.id, d.seq);
    return (
      <div className="space-y-4">
        {fields.length > 0 && (
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
            {fields.map((f) => {
              const kind = fieldKind(f);
              const later = d.later.includes(f);
              const value = d.capture[f] ?? "";
              const setValue = (v: string) =>
                set({ capture: { ...d.capture, [f]: v }, later: v ? d.later.filter((x) => x !== f) : d.later });
              return (
                <div key={f} data-field={f}>
                  <span className="mb-1 block text-sm font-medium text-slate-700">{fieldLabel(f)}</span>
                  <div className="flex gap-2">
                    {kind === "yesno" ? (
                      <select value={value} onChange={(e) => setValue(e.target.value)} aria-label={fieldLabel(f)} className={inputClass}>
                        <option value="">{later ? "Find out later" : ""}</option>
                        <option>Yes</option>
                        <option>No</option>
                      </select>
                    ) : (
                      <input
                        type={kind === "date" ? "date" : "text"}
                        inputMode={kind === "number" ? "decimal" : undefined}
                        value={value}
                        onChange={(e) => setValue(e.target.value)}
                        placeholder={later ? "Find out later" : ""}
                        aria-label={fieldLabel(f)}
                        maxLength={300}
                        className={`${inputClass} ${later ? "!border-amber-400 !bg-amber-50" : ""}`}
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => toggleLater(f)}
                      aria-pressed={later}
                      title="Find out later"
                      className={`shrink-0 rounded-lg border px-3 text-sm font-semibold ${later ? laterOn : offClass}`}
                    >
                      Later
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {(item.compliance ?? []).length > 0 && (
          <div className="space-y-3 rounded-lg bg-slate-50 p-3">
            <p className="text-sm font-semibold text-slate-800">When was this last done?</p>
            {item.compliance!.map((c) => {
              const lk = lastKey(c.name);
              const v = d.lastDone[c.name] ?? "";
              const later = d.later.includes(lk);
              const pick = (value: string, isLater: boolean) => {
                const lastDone = { ...d.lastDone };
                if (value) lastDone[c.name] = value;
                else delete lastDone[c.name];
                set({ lastDone, later: isLater ? [...d.later.filter((x) => x !== lk), lk] : d.later.filter((x) => x !== lk) });
              };
              return (
                <div key={c.name} data-rule={c.name}>
                  <p className="text-sm text-slate-800">
                    <span className="font-medium">{c.name}</span>{" "}
                    <span className="text-slate-500">
                      · every {c.frequencyDays} days{c.who ? ` · ${c.who}` : ""}
                      {c.optional ? " · optional" : ""}
                    </span>
                  </p>
                  {c.rule && <p className="text-xs text-slate-500">{c.rule}</p>}
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    <input
                      type="date"
                      value={v === "never" ? "" : v}
                      onChange={(e) => pick(e.target.value, false)}
                      aria-label={`${c.name}: date last done`}
                      className={`${inputClass} !w-44`}
                    />
                    <button
                      type="button"
                      onClick={() => pick("", !later)}
                      aria-pressed={later}
                      className={`rounded-lg border px-3 py-2 text-sm font-semibold ${later ? laterOn : offClass}`}
                    >
                      Find out later
                    </button>
                    <button
                      type="button"
                      onClick={() => pick(v === "never" ? "" : "never", false)}
                      aria-pressed={v === "never"}
                      className={`rounded-lg border px-3 py-2 text-sm font-semibold ${v === "never" ? RESULT_STYLE.na : offClass}`}
                    >
                      Never done
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="grid grid-cols-4 gap-2" role="group" aria-label="Result">
          {results.map(([r, label]) => (
            <button
              key={r}
              type="button"
              data-result={r}
              aria-pressed={d.result === r}
              onClick={() => set({ result: d.result === r ? null : r })}
              className={`rounded-lg border px-2 py-3 text-sm font-bold ${d.result === r ? RESULT_STYLE[r] : offClass}`}
            >
              {label}
            </button>
          ))}
        </div>

        {d.result === "fail" && (
          <div className="space-y-3 rounded-lg border border-red-200 bg-red-50 p-3">
            {(item.checks ?? []).length > 0 && (
              <fieldset>
                <legend className="mb-1.5 text-sm font-semibold text-slate-800">What&apos;s wrong? Tap all that apply.</legend>
                <div className="flex flex-wrap gap-2">
                  {item.checks!.map((c) => {
                    const on = d.failedChecks.includes(c);
                    return (
                      <button
                        key={c}
                        type="button"
                        aria-pressed={on}
                        onClick={() => set({ failedChecks: on ? d.failedChecks.filter((x) => x !== c) : [...d.failedChecks, c] })}
                        className={`rounded-full border px-3 py-1.5 text-left text-sm font-medium ${on ? "border-red-600 bg-red-600 text-white" : offClass}`}
                      >
                        {on ? "✕ " : ""}
                        {c}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            )}
            <label className="block">
              <span className="mb-1 block text-sm font-semibold text-slate-800">How soon?</span>
              <select value={d.priority ?? "normal"} onChange={(e) => set({ priority: e.target.value })} className={`${inputClass} sm:!w-56`}>
                <option value="urgent">Safety problem, now</option>
                <option value="high">Within 90 days</option>
                <option value="normal">When convenient</option>
                <option value="low">Budget for it (1 to 5 years)</option>
              </select>
            </label>
          </div>
        )}

        <textarea
          value={d.note ?? ""}
          onChange={(e) => set({ note: e.target.value })}
          rows={d.result === "fail" ? 2 : 1}
          maxLength={2000}
          placeholder={d.result === "fail" ? "What did you see?" : "Note (optional)"}
          aria-label="Note"
          className={inputClass}
        />

        <div className="flex flex-wrap items-center gap-2">
          <label className={`${secondaryButtonClass} cursor-pointer`}>
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
              <path d="M4 8h3l1.5-2h7L17 8h3v11H4z" strokeLinejoin="round" />
              <circle cx="12" cy="13" r="3.2" />
            </svg>
            {busy === k ? "Uploading…" : "Photo"}
            <input
              type="file"
              accept="image/*"
              capture="environment"
              multiple
              className="sr-only"
              disabled={busy === k}
              onChange={(e) => addPhotos(item.id, d.seq, e.currentTarget)}
            />
          </label>
          {d.photos.map((p) => (
            <span key={p} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/files/${p}`} alt="Photo from the walk" loading="lazy" className="h-14 w-14 rounded-lg border border-slate-200 object-cover" />
              <button
                type="button"
                onClick={() => dropPhoto(d, p)}
                aria-label="Remove this photo"
                className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full bg-slate-900 text-[10px] font-bold text-white"
              >
                ✕
              </button>
            </span>
          ))}
        </div>
      </div>
    );
  }

  const bar =
    state === "saved"
      ? { text: "✓ All saved", style: "bg-emerald-50 text-emerald-800" }
      : state === "saving"
        ? { text: "Saving…", style: "bg-slate-100 text-slate-700" }
        : { text: "Not saved", style: "bg-red-50 text-red-800" };

  return (
    <div className="space-y-4">
      <div
        role="status"
        data-save={state}
        className={`sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm font-semibold ${bar.style}`}
      >
        <span>
          {bar.text}
          {state === "failed" && error ? <span className="font-normal">: {error}</span> : null}
        </span>
        {state === "failed" && (
          <button type="button" onClick={retry} className="rounded-md bg-red-700 px-3 py-1 text-white">
            Try again
          </button>
        )}
      </div>

      {items.map((item) => {
        if (!item.repeatable) {
          const d = drafts[key(item.id, 0)] ?? blank(item.id, 0);
          return (
            <section key={item.id} data-item={item.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <h3 className="mb-3 font-semibold text-slate-900">{item.label}</h3>
              {body(item, d)}
            </section>
          );
        }
        const units = Object.values(drafts)
          .filter((d) => d.itemId === item.id && d.seq > 0)
          .sort((a, b) => a.seq - b.seq);
        const none = drafts[key(item.id, 0)]?.result === "na";
        return (
          <section key={item.id} data-item={item.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <h3 className="font-semibold text-slate-900">
              {itemName(item)} <span className="font-normal text-slate-500">· {units.length || (none ? "none here" : "one entry each")}</span>
            </h3>
            <div className="mt-3 space-y-3">
              {units.map((d, i) => (
                <details key={d.seq} data-unit={d.seq} open={i === units.length - 1} className="rounded-lg border border-slate-200">
                  <summary className="cursor-pointer px-3 py-2.5 text-sm font-semibold text-slate-800">
                    {d.name || `${itemName(item)} ${i + 1}`}
                    {d.result && (
                      <span className={`ml-2 rounded-full px-2 py-0.5 text-xs ${RESULT_STYLE[d.result]}`}>
                        {d.result === "na" ? "N/A" : d.result.charAt(0).toUpperCase() + d.result.slice(1)}
                      </span>
                    )}
                    {d.later.length > 0 && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">{d.later.length} for later</span>}
                  </summary>
                  <div className="space-y-4 border-t border-slate-200 p-3">
                    <div className="flex gap-2">
                      <input
                        value={d.name ?? ""}
                        onChange={(e) => change(item.id, d.seq, { name: e.target.value })}
                        placeholder="What do you call it? e.g. RTU-1, Kitchen hallway"
                        aria-label="Name"
                        maxLength={120}
                        className={inputClass}
                      />
                      <button type="button" onClick={() => dropUnit(d)} className="shrink-0 text-sm font-medium text-red-700 hover:underline">
                        Remove
                      </button>
                    </div>
                    {body(item, d)}
                  </div>
                </details>
              ))}
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => newUnit(item.id)} disabled={busy === item.id} className={secondaryButtonClass}>
                  {busy === item.id ? "Adding…" : units.length ? "＋ Add another" : "＋ Add one"}
                </button>
                {units.length === 0 && (
                  <button
                    type="button"
                    aria-pressed={none}
                    onClick={() => change(item.id, 0, { result: none ? null : "na" })}
                    className={`rounded-lg border px-4 py-2.5 text-sm font-semibold ${none ? RESULT_STYLE.na : offClass}`}
                  >
                    None here
                  </button>
                )}
              </div>
            </div>
          </section>
        );
      })}
    </div>
  );
}

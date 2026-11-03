"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { extractEmails, parseRecipientFile } from "@/lib/recipients";
import type { Sender } from "@/types/api";
import { ArrowLeftIcon, PlusIcon, UploadIcon, XIcon } from "./icons";
import { Button } from "./ui/Button";
import { Input } from "./ui/Input";
import { Modal } from "./ui/Modal";
import { useToast } from "./ui/Toast";

const VISIBLE_CHIPS = 6;

// datetime-local value ("2026-11-04T09:00") for a Date, in the viewer's time zone.
function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Tomorrow at the given hour, local time.
function tomorrowAt(hour: number): Date {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(hour, 0, 0, 0);
  return d;
}

const PRESETS = [
  { label: "In 5 minutes", at: () => new Date(Date.now() + 5 * 60_000) },
  { label: "Tomorrow 10:00 AM", at: () => tomorrowAt(10) },
  { label: "Tomorrow 3:00 PM", at: () => tomorrowAt(15) },
];

// Compose form in a modal, laid out like the Figma compose page. Recipients come from typing (Enter/comma)
// or a CSV/TXT file parsed in the browser; Schedule posts the campaign and reports via toast.
export function ComposeModal({ open, onClose, onScheduled }: { open: boolean; onClose: () => void; onScheduled: () => void }) {
  return (
    <Modal open={open} onClose={onClose} labelledBy="compose-title">
      <ComposeForm onClose={onClose} onScheduled={onScheduled} />
    </Modal>
  );
}

// The form itself; mounted only while the modal is open, so every open starts fresh.
function ComposeForm({ onClose, onScheduled }: { onClose: () => void; onScheduled: () => void }) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [senders, setSenders] = useState<Sender[] | null>(null);
  const [senderId, setSenderId] = useState("");
  const [creatingSender, setCreatingSender] = useState(false);
  const [recipients, setRecipients] = useState<string[]>([]);
  const [invalid, setInvalid] = useState<string[]>([]);
  const [fileName, setFileName] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [showAllChips, setShowAllChips] = useState(false);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [start, setStart] = useState(() => toLocalInput(new Date(Date.now() + 5 * 60_000)));
  const [delaySec, setDelaySec] = useState("2");
  const [hourlyLimit, setHourlyLimit] = useState("200");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .senders()
      .then((list) => {
        setSenders(list);
        setSenderId(list[0]?.id ?? "");
      })
      .catch((err: Error) => {
        setSenders([]);
        toast("error", `Couldn't load senders. ${err.message}`);
      });
  }, [toast]);

  // Adds parsed addresses to the chip list (deduped) and remembers the invalid ones.
  function addRecipients(parsed: { valid: string[]; invalid: string[] }) {
    setRecipients((r) => [...new Set([...r, ...parsed.valid])]);
    setInvalid((i) => [...new Set([...i, ...parsed.invalid])]);
  }

  // Commits the typed text on Enter or comma.
  function onDraftKey(e: KeyboardEvent<HTMLInputElement>) {
    if ((e.key === "Enter" || e.key === ",") && draft.trim()) {
      e.preventDefault();
      addRecipients(extractEmails([draft]));
      setDraft("");
    } else if (e.key === "Backspace" && !draft && recipients.length) {
      setRecipients((r) => r.slice(0, -1));
    }
  }

  // Parses the chosen CSV/TXT client-side and merges its addresses.
  async function onFile(file: File | undefined) {
    if (!file) return;
    try {
      const parsed = await parseRecipientFile(file);
      addRecipients(parsed);
      setFileName(file.name);
      if (parsed.valid.length === 0) toast("error", `No email addresses found in ${file.name}.`);
    } catch {
      toast("error", `Couldn't read ${file.name}. Upload a .csv or .txt file.`);
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  // Creates an Ethereal test account so a brand-new user can send right away.
  async function createSender() {
    setCreatingSender(true);
    try {
      const sender = await api.createSender(`Ethereal sender ${(senders?.length ?? 0) + 1}`);
      setSenders((s) => [...(s ?? []), sender]);
      setSenderId(sender.id);
    } catch (err) {
      toast("error", `Couldn't create a sender. ${(err as Error).message}`);
    } finally {
      setCreatingSender(false);
    }
  }

  // Validates locally, then schedules the campaign.
  async function submit(e: FormEvent) {
    e.preventDefault();
    const all = draft.trim() ? [...new Set([...recipients, ...extractEmails([draft]).valid])] : recipients;
    const startDate = new Date(start);
    const problem =
      !senderId ? "Choose a sender." :
      all.length === 0 ? "Add at least one recipient." :
      !subject.trim() ? "Add a subject." :
      !body.trim() ? "Write a message." :
      Number.isNaN(startDate.getTime()) ? "Pick a start time." :
      null;
    if (problem) return setError(problem);

    setError(null);
    setSubmitting(true);
    try {
      const res = await api.createCampaign({
        subject: subject.trim(),
        body,
        recipients: all,
        startTime: startDate.toISOString(),
        delayBetweenMs: Math.round(Number(delaySec) * 1000),
        hourlyLimit: Number(hourlyLimit),
        senderId,
      });
      toast("success", `Scheduled ${res.emailCount} ${res.emailCount === 1 ? "email" : "emails"}. First send ${formatDateTime(res.firstSendAt)}.`);
      onScheduled();
      onClose();
    } catch (err) {
      toast("error", `Couldn't schedule. ${(err as Error).message}`);
    } finally {
      setSubmitting(false);
    }
  }

  const chips = showAllChips ? recipients : recipients.slice(0, VISIBLE_CHIPS);
  const hidden = recipients.length - chips.length;

  return (
    <form onSubmit={submit} className="flex h-full flex-col">
      <header className="flex items-center gap-3 border-b border-zinc-100 px-6 py-4">
        <button type="button" onClick={onClose} aria-label="Close compose" className="rounded-md p-1 text-zinc-700 hover:bg-zinc-100">
          <ArrowLeftIcon className="size-5" />
        </button>
        <h2 id="compose-title" className="flex-1 text-xl text-zinc-900">
          Compose New Email
        </h2>
        <Button type="submit" variant="outline" loading={submitting} className="px-5">
          Schedule
        </Button>
      </header>

      <div className="flex-1 overflow-y-auto px-6 py-6">
        <div className="mx-auto flex max-w-3xl flex-col gap-1">
          <Row label="From" htmlFor="compose-from">
            {senders === null ? (
              <div className="h-9 w-56 animate-pulse rounded-lg bg-zinc-100" />
            ) : senders.length === 0 ? (
              <Button variant="soft" onClick={createSender} loading={creatingSender}>
                <PlusIcon /> Create an Ethereal sender
              </Button>
            ) : (
              <div className="flex items-center gap-2">
                <select
                  id="compose-from"
                  value={senderId}
                  onChange={(e) => setSenderId(e.target.value)}
                  className="rounded-lg bg-zinc-100 px-3 py-2 text-sm text-zinc-900 outline-none focus-visible:ring-2 focus-visible:ring-green-600/40"
                >
                  {senders.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.fromEmail}
                    </option>
                  ))}
                </select>
                <Button variant="ghost" onClick={createSender} loading={creatingSender} className="px-2" aria-label="Add a sender">
                  <PlusIcon />
                </Button>
              </div>
            )}
          </Row>

          <Row label="To" htmlFor="compose-to" align="start">
            <div className="flex flex-wrap items-center gap-1.5 border-b border-zinc-200 py-1.5 focus-within:border-green-600">
              {chips.map((r) => (
                <span key={r} className="inline-flex items-center gap-1 rounded-full border border-green-600 px-2.5 py-0.5 text-xs text-zinc-800">
                  {r}
                  <button type="button" aria-label={`Remove ${r}`} onClick={() => setRecipients((all) => all.filter((x) => x !== r))} className="text-zinc-400 hover:text-zinc-700">
                    <XIcon className="size-3" />
                  </button>
                </span>
              ))}
              {hidden > 0 && (
                <button type="button" onClick={() => setShowAllChips(true)} className="rounded-full border border-green-600 px-2.5 py-0.5 text-xs text-green-700 hover:bg-green-50">
                  +{hidden}
                </button>
              )}
              <input
                id="compose-to"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={onDraftKey}
                onBlur={() => {
                  if (draft.trim()) {
                    addRecipients(extractEmails([draft]));
                    setDraft("");
                  }
                }}
                placeholder={recipients.length ? "" : "recipient@example.com"}
                className="min-w-40 flex-1 bg-transparent px-1 py-1 text-sm outline-none placeholder:text-zinc-400"
              />
              <button type="button" onClick={() => fileRef.current?.click()} className="ml-auto inline-flex items-center gap-1.5 rounded-md px-1 py-1 text-sm font-medium text-green-700 hover:text-green-800">
                <UploadIcon /> Upload List
              </button>
              <input ref={fileRef} type="file" accept=".csv,.txt,text/csv,text/plain" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
            </div>
            {(recipients.length > 0 || invalid.length > 0) && (
              <p className="mt-1.5 text-xs text-zinc-500" aria-live="polite">
                <span className="font-medium text-zinc-800">{recipients.length}</span> {recipients.length === 1 ? "recipient" : "recipients"}
                {fileName && <> including {fileName}</>}
                {invalid.length > 0 && (
                  <span className="text-red-600" title={invalid.slice(0, 20).join(", ")}>
                    {" "}and {invalid.length} invalid {invalid.length === 1 ? "address" : "addresses"} skipped
                  </span>
                )}
                {recipients.length > 0 && (
                  <button type="button" onClick={() => { setRecipients([]); setInvalid([]); setFileName(null); }} className="ml-2 text-zinc-400 underline hover:text-zinc-700">
                    Clear
                  </button>
                )}
              </p>
            )}
          </Row>

          <Row label="Subject" htmlFor="compose-subject">
            <Input id="compose-subject" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" maxLength={998} />
          </Row>

          <Row label="Start" htmlFor="compose-start" align="start">
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <input
                id="compose-start"
                type="datetime-local"
                value={start}
                onChange={(e) => setStart(e.target.value)}
                className="rounded-md border border-zinc-200 px-2.5 py-1.5 text-sm text-zinc-900 outline-none focus:border-green-600"
              />
              {PRESETS.map((p) => (
                <button key={p.label} type="button" onClick={() => setStart(toLocalInput(p.at()))} className="rounded-full bg-zinc-100 px-3 py-1 text-xs text-zinc-700 hover:bg-green-50 hover:text-green-800">
                  {p.label}
                </button>
              ))}
            </div>
          </Row>

          <div className="flex flex-wrap items-center gap-x-8 gap-y-3 py-3">
            <label className="flex items-center gap-3 text-sm text-zinc-800">
              Delay between 2 emails
              <span className="flex items-center gap-1.5">
                <Input variant="box" type="number" min={0} max={86400} step="any" value={delaySec} onChange={(e) => setDelaySec(e.target.value)} className="w-20" />
                <span className="text-zinc-500">sec</span>
              </span>
            </label>
            <label className="flex items-center gap-3 text-sm text-zinc-800">
              Hourly Limit
              <Input variant="box" type="number" min={1} max={100000} value={hourlyLimit} onChange={(e) => setHourlyLimit(e.target.value)} className="w-20" />
            </label>
          </div>

          <label htmlFor="compose-body" className="sr-only">
            Message
          </label>
          <textarea
            id="compose-body"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Type your message…"
            className="mt-2 min-h-72 w-full resize-y rounded-xl bg-zinc-50 p-4 text-sm leading-relaxed text-zinc-900 outline-none placeholder:text-zinc-400 focus:ring-2 focus:ring-green-600/30"
          />
          <p className="text-xs text-zinc-400">HTML is allowed.</p>

          {error && (
            <p role="alert" className="mt-3 text-sm text-red-600">
              {error}
            </p>
          )}
        </div>
      </div>
    </form>
  );
}

// One "label | field" row of the compose form, like the Figma layout.
function Row({ label, htmlFor, align = "center", children }: { label: string; htmlFor: string; align?: "center" | "start"; children: React.ReactNode }) {
  return (
    <div className={`grid grid-cols-[72px_1fr] gap-3 py-1.5 ${align === "center" ? "items-center" : "items-start"}`}>
      <label htmlFor={htmlFor} className={`text-sm text-zinc-800 ${align === "start" ? "pt-2.5" : ""}`}>
        {label}
      </label>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

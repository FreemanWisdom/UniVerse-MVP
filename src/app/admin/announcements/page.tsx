"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  publishAdminAnnouncement,
  listAdminSchools,
  AnnouncementAttributionMode,
} from "@/services/admin/admin.service";
import {
  holdsOfficialGrant,
  listOfficialPublishers,
  publishAsOfficial,
} from "@/services/official/service";
import {
  AdminAlert,
  AdminButton,
  AdminCard,
  AdminCardHeader,
  AdminInput,
  AdminPageHeader,
  AdminSelect,
  AdminTextarea,
} from "@/components/admin/ui";

type ScopeMode = "global" | "campus";

/** Maps server error codes from admin_publish_announcement to friendly copy. */
function publishErrorMessage(message: string): string {
  if (message.includes("unknown_campus_scope")) {
    return "That campus is not in the registry. Pick a campus from the list.";
  }
  if (message.includes("invalid_announcement_scope")) {
    return "Choose a valid audience: everyone, or a specific campus.";
  }
  if (message.includes("display_name_required")) {
    return "Pseudonymous announcements need a public byline students will see.";
  }
  if (message.includes("invalid_attribution_mode")) {
    return "Choose a valid attribution: official or pseudonymous.";
  }
  if (message.includes("admin_access_required")) {
    return "Your account does not have permission to publish announcements.";
  }
  return message || "Unable to publish announcement.";
}

export default function AdminAnnouncementsPage() {
  const [scopeMode, setScopeMode] = useState<ScopeMode>("global");
  const [schoolName, setSchoolName] = useState("");
  const [schools, setSchools] = useState<string[]>([]);
  const [attributionMode, setAttributionMode] = useState<AnnouncementAttributionMode>("official");
  const [displayName, setDisplayName] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  // Publish-as-UniVerse. The toggle only appears for holders of an active grant;
  // the server re-checks the grant on every publish, so this is convenience.
  const [officialGrant, setOfficialGrant] = useState(false);
  const [asOfficial, setAsOfficial] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");

  useEffect(() => {
    let cancelled = false;
    listAdminSchools(createClient())
      .then((rows) => {
        if (!cancelled) setSchools(rows.map((row) => row.name).sort((a, b) => a.localeCompare(b)));
      })
      .catch(() => {
        // Campus targeting stays unusable until the school list loads;
        // the form shows an explicit hint instead of failing silently.
        if (!cancelled) setSchools([]);
      });
    (async () => {
      try {
        const supabase = createClient();
        const { data: auth } = await supabase.auth.getUser();
        const rows = await listOfficialPublishers(supabase);
        if (!cancelled) setOfficialGrant(holdsOfficialGrant(rows, auth.user?.id ?? null));
      } catch {
        // Not an admin, or the RPC is unavailable: leave the toggle hidden.
        if (!cancelled) setOfficialGrant(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const scopeValue = scopeMode === "global" ? "global" : `campus:${schoolName}`;

  const publish = async (event: React.FormEvent) => {
    event.preventDefault();
    // Publishing as UniVerse is irreversible and reaches real students, so it
    // always goes through the confirmation dialog below. Never one click.
    if (asOfficial) {
      setConfirmText("");
      setConfirmOpen(true);
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await publishAdminAnnouncement(
        createClient(),
        scopeValue,
        title.trim(),
        body.trim(),
        attributionMode,
        attributionMode === "pseudonymous" ? displayName.trim() : null
      );
      setMessage(
        scopeMode === "global"
          ? "Announcement published to every student."
          : `Announcement published to students at ${schoolName}.`
      );
      setTitle("");
      setBody("");
      setDisplayName("");
    } catch (publishError) {
      setError(
        publishError instanceof Error
          ? publishErrorMessage(publishError.message)
          : "Unable to publish announcement."
      );
    } finally {
      setBusy(false);
    }
  };

  const scopeLabel =
    scopeMode === "global" ? "everyone on UniVerse" : schoolName ? `${schoolName} only` : "a campus";

  const runPublish = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const supabase = createClient();
      const scope = scopeMode === "global" ? "global" : `campus:${schoolName}`;
      if (asOfficial) {
        const result = await publishAsOfficial(supabase, scope, title, body);
        setMessage(
          `Published as UniVerse. ${result.notified} ${result.notified === 1 ? "person was" : "people were"} notified. This cannot be undone.`
        );
      } else {
        const result = await publishAdminAnnouncement(
          supabase,
          scope,
          title,
          body,
          attributionMode,
          displayName
        );
        setMessage(`Announcement published to ${scopeLabel}. It cannot be undone.`);
        void result;
      }
      setTitle("");
      setBody("");
      setDisplayName("");
      setConfirmOpen(false);
      setConfirmText("");
    } catch (publishError) {
      const raw = publishError instanceof Error ? publishError.message : "";
      if (raw.includes("official_publish_not_granted")) {
        setError(
          "You do not currently hold the publish-as-UniVerse grant. A super admin can grant it on the Official publishers page."
        );
      } else {
        setError(
          publishError instanceof Error ? publishErrorMessage(raw) : "Unable to publish announcement."
        );
      }
      setConfirmOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const formValid =
    title.trim().length > 0 &&
    body.trim().length > 0 &&
    (scopeMode === "global" || schoolName.length > 0) &&
    (attributionMode === "official" || displayName.trim().length > 0);

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Announcements"
        description="Platform-wide and campus-targeted announcements. Students see them on the Announcements page; scope is enforced server-side."
      />

      {error ? <AdminAlert tone="error">{error}</AdminAlert> : null}
      {message ? <AdminAlert tone="success">{message}</AdminAlert> : null}

      <AdminCard className="max-w-2xl">
        <AdminCardHeader
          title="Publish announcement"
          description="Every publish is audit-logged with its scope and attribution. Students never see the publishing account."
        />
        <form className="space-y-3 p-5" onSubmit={publish}>
          <AdminSelect
            aria-label="Audience"
            value={scopeMode}
            onChange={(event) => setScopeMode(event.target.value as ScopeMode)}
          >
            <option value="global">Everyone (all campuses)</option>
            <option value="campus">One campus</option>
          </AdminSelect>

          {scopeMode === "campus" ? (
            schools.length > 0 ? (
              <AdminSelect
                aria-label="Campus"
                value={schoolName}
                onChange={(event) => setSchoolName(event.target.value)}
              >
                <option value="">Select a campus…</option>
                {schools.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </AdminSelect>
            ) : (
              <AdminAlert tone="neutral">
                Campus list is unavailable right now. You can still publish to everyone.
              </AdminAlert>
            )
          ) : null}

          <AdminInput
            aria-label="Announcement title"
            placeholder="Title"
            value={title}
            maxLength={200}
            required
            onChange={(event) => setTitle(event.target.value)}
          />
          <AdminTextarea
            aria-label="Announcement body"
            placeholder="Body"
            value={body}
            maxLength={2000}
            rows={4}
            required
            onChange={(event) => setBody(event.target.value)}
          />

          <AdminSelect
            aria-label="Attribution"
            value={attributionMode}
            onChange={(event) =>
              setAttributionMode(event.target.value as AnnouncementAttributionMode)
            }
          >
            <option value="official">Official — signed “UniVerse Team”</option>
            <option value="pseudonymous">Pseudonymous — custom byline</option>
          </AdminSelect>

          {attributionMode === "pseudonymous" ? (
            <AdminInput
              aria-label="Public byline"
              placeholder="Byline students will see (e.g. Campus Desk)"
              value={displayName}
              maxLength={80}
              required
              onChange={(event) => setDisplayName(event.target.value)}
            />
          ) : null}

          {officialGrant ? (
            <label className="flex items-start gap-2 rounded-md border border-surface-200 p-3 text-sm">
              <input
                type="checkbox"
                checked={asOfficial}
                onChange={(event) => setAsOfficial(event.target.checked)}
                className="mt-0.5"
              />
              <span>
                <span className="font-medium">Publish as UniVerse</span>
                <span className="block text-xs text-slate-500">
                  Signs the announcement as the official account with the Official badge. Your own
                  account still appears in the audit log.
                </span>
              </span>
            </label>
          ) : null}

          <AdminButton type="submit" variant="primary" disabled={busy || !formValid}>
            {busy ? "Publishing…" : asOfficial ? "Review and publish as UniVerse…" : "Publish announcement"}
          </AdminButton>
        </form>

        {confirmOpen ? (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="official-confirm-title"
            className="border-t border-surface-200 p-5"
          >
            <h3 id="official-confirm-title" className="text-sm font-semibold text-foreground">
              Publish as UniVerse to {scopeLabel}?
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              This creates a real notification for every eligible account and cannot be undone.
              The announcement is signed by the official account; your admin account is recorded
              in the audit log.
            </p>
            <div className="mt-3 flex items-center gap-2 rounded-md bg-surface-100/60 p-2">
              <span
                aria-hidden="true"
                className="flex h-6 w-6 items-center justify-center rounded-full bg-campus-500/20 text-[10px] font-semibold text-campus-300"
              >
                U
              </span>
              <span className="text-xs text-slate-300">UniVerse</span>
              <span className="rounded-full bg-campus-500/15 px-2 py-0.5 text-[11px] font-semibold text-campus-300">
                Official
              </span>
            </div>
            {scopeMode === "global" ? (
              <label className="mt-3 block text-xs text-slate-400">
                Type <strong className="text-foreground">PUBLISH</strong> to confirm a platform-wide
                send.
                <AdminInput
                  aria-label="Type PUBLISH to confirm"
                  value={confirmText}
                  onChange={(event) => setConfirmText(event.target.value)}
                  placeholder="PUBLISH"
                  className="mt-1"
                />
              </label>
            ) : null}
            <div className="mt-4 flex gap-2">
              <AdminButton
                type="button"
                variant="primary"
                disabled={busy || (scopeMode === "global" && confirmText !== "PUBLISH")}
                onClick={runPublish}
              >
                {busy ? "Publishing…" : "Publish as UniVerse"}
              </AdminButton>
              <AdminButton
                type="button"
                variant="ghost"
                onClick={() => {
                  setConfirmOpen(false);
                  setConfirmText("");
                }}
              >
                Cancel
              </AdminButton>
            </div>
          </div>
        ) : null}
      </AdminCard>

      <AdminAlert tone="neutral">
        Scheduled sends and user-segment targeting are not supported by the current
        backend. Students only ever see published, active announcements — drafts do
        not exist in this table.
      </AdminAlert>
    </div>
  );
}

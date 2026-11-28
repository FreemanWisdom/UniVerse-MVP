"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  AdminAlert,
  AdminButton,
  AdminCard,
  AdminCardHeader,
  AdminInput,
  AdminPageHeader,
} from "@/components/admin/ui";
import {
  OfficialPublisher,
  listOfficialPublishers,
  setOfficialPublisher,
} from "@/services/official/service";

/**
 * Super-admin screen: who may publish as the official account.
 *
 * The list RPC returns the whole roster to super admins and only the caller's
 * own row to everyone else, so a non-super-admin who opens this page sees just
 * their own grant and cannot grant anyone.
 */
export default function OfficialPublishersPage() {
  const [rows, setRows] = useState<OfficialPublisher[]>([]);
  const [userId, setUserId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await listOfficialPublishers(createClient()));
      setError(null);
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? "Only super admins can view the full roster of official publishers."
          : "Unable to load grants."
      );
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const rows = await listOfficialPublishers(createClient());
        if (!cancelled) {
          setRows(rows);
          setError(null);
        }
      } catch {
        if (!cancelled) {
          setError("Only super admins can view the full roster of official publishers.");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const update = async (target: string, grant: boolean) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await setOfficialPublisher(createClient(), target, grant);
      setMessage(grant ? "Grant saved. It applies on the next publish." : "Grant revoked. It applies on the next publish.");
      setUserId("");
      await load();
    } catch (updateError) {
      setError(
        updateError instanceof Error ? updateError.message : "Unable to update the grant."
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Official publishers"
        description="Admins allowed to publish announcements as the UniVerse account. Super admins are not implicitly allowed; every holder needs an explicit grant."
      />

      {error ? <AdminAlert tone="error">{error}</AdminAlert> : null}
      {message ? <AdminAlert tone="success">{message}</AdminAlert> : null}

      <AdminCard className="max-w-3xl">
        <AdminCardHeader
          title="Grant the right"
          description="Paste the admin's user id. Every grant and revoke is written to the audit log."
        />
        <div className="flex flex-wrap items-end gap-2 p-5">
          <AdminInput
            aria-label="Admin user id"
            placeholder="00000000-0000-0000-0000-000000000000"
            value={userId}
            onChange={(event) => setUserId(event.target.value.trim())}
            className="min-w-[280px] flex-1"
          />
          <AdminButton
            type="button"
            variant="primary"
            disabled={busy || userId.length < 36}
            onClick={() => update(userId, true)}
          >
            Grant
          </AdminButton>
        </div>
      </AdminCard>

      <AdminCard className="max-w-3xl">
        <AdminCardHeader
          title="Current holders"
          description="Active grants first. Revoking takes effect on the very next publish."
        />
        <div className="divide-y divide-surface-200">
          {rows.length === 0 ? (
            <p className="p-5 text-sm text-slate-500">No grants yet.</p>
          ) : (
            rows.map((row) => (
              <div key={row.user_id} className="flex flex-wrap items-center justify-between gap-2 p-4">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground">
                    {row.full_name ?? row.user_id}
                  </p>
                  <p className="truncate text-xs text-slate-500">
                    granted by {row.granted_by_name ?? row.granted_by} ·{" "}
                    {new Date(row.granted_at).toLocaleString()}
                    {row.revoked_at ? ` · revoked ${new Date(row.revoked_at).toLocaleString()}` : ""}
                  </p>
                </div>
                {row.revoked_at === null ? (
                  <AdminButton
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => update(row.user_id, false)}
                  >
                    Revoke
                  </AdminButton>
                ) : (
                  <AdminButton
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => update(row.user_id, true)}
                  >
                    Re-grant
                  </AdminButton>
                )}
              </div>
            ))
          )}
        </div>
      </AdminCard>
    </div>
  );
}

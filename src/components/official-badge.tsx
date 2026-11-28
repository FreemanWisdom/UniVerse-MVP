/**
 * The platform-official badge. Deliberately distinct from the student badges
 * ("Email verified", "Verified student") so a student is never mistaken for
 * the UniVerse account, and vice versa.
 */
export function OfficialBadge({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full bg-campus-500/15 px-2 py-0.5 text-[11px] font-semibold text-campus-300 ${className}`}
      title="Official UniVerse account"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" className="h-3 w-3" fill="currentColor">
        <path d="M12 2 4 5.5v6c0 4.6 3.4 8.9 8 10.5 4.6-1.6 8-5.9 8-10.5v-6L12 2Zm-1.2 13.4-3.1-3.1 1.4-1.4 1.7 1.7 4.1-4.1 1.4 1.4-5.5 5.5Z" />
      </svg>
      Official
    </span>
  );
}

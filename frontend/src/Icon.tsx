export function Mark() {
  return (
    <svg
      viewBox="0 0 40 40"
      width="36"
      height="36"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <circle cx="20" cy="20" r="10" />
      <ellipse cx="20" cy="20" rx="20" ry="5" transform="rotate(-38 20 20)" />
      <circle cx="34" cy="8" r="2.3" fill="currentColor" />
    </svg>
  );
}
export function Icon({ name }: { name: "refresh" | "link" }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
    >
      {name === "refresh" ? (
        <path d="M20 10a8 8 0 1 0-1 7 M20 4v6h-6" />
      ) : (
        <path d="m10 14 4-4 M8 15l-2 2a3 3 0 0 1-4-4l5-5a3 3 0 0 1 4 0m2 8a3 3 0 0 0 4 0l5-5a3 3 0 0 0-4-4l-2 2" />
      )}
    </svg>
  );
}

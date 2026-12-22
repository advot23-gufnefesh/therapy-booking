// Error text for the server logs, without personal details: library errors (mail, auth, database)
// can quote an email address, a phone number or a one-time token.
export function safeErr(e: unknown): string {
  // deno-lint-ignore no-explicit-any
  const x = e as any;
  const text = [x?.name, x?.code, x?.status ?? x?.responseCode, x?.message ?? (typeof e === "string" ? e : "")]
    .filter(Boolean).join(" ");
  return text
    .replace(/[^\s<>"'(),:;=]+@[^\s<>"'(),:;=]+/g, "[email]")
    .replace(/\b[\w-]{32,}(\.[\w-]+)*/g, "[id]")
    .replace(/\+?\d[\d-]{7,}\d/g, "[number]")
    .slice(0, 300);
}

export function eligible(o: { status: string; stale: boolean; outlier?: boolean }) {
  return o.status === "active" && !o.stale && !o.outlier;
}

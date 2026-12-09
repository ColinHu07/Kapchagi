export type SkipReason = 'screenshot' | 'date' | 'camera' | 'unsupported';
export type ImportReport = {
  source: 'google-photos' | 'local'; selected: number; eligible: number; imported: number;
  skipped: Record<SkipReason, number>; failed: { id: string; name: string; reason: string }[];
  pending: number; latestSelected?: string; complete: boolean;
};
export function emptyImportReport(source: ImportReport['source']): ImportReport {
  return { source, selected: 0, eligible: 0, imported: 0, skipped: { screenshot: 0, date: 0, camera: 0, unsupported: 0 }, failed: [], pending: 0, complete: false };
}
export function newestCapture(dates: (string | undefined)[]) {
  let latest: string | undefined;
  for (const value of dates) if (value && Number.isFinite(Date.parse(value)) && (!latest || Date.parse(value) > Date.parse(latest))) latest = value;
  return latest;
}
export function importCountText(report: ImportReport) {
  const skipped = Object.values(report.skipped).reduce((a, b) => a + b, 0);
  return `${report.selected} selected · ${report.imported} imported · ${skipped} filtered · ${report.failed.length} failed${report.pending ? ` · ${report.pending} pending` : ''}`;
}

export type SkipReason = 'screenshot' | 'date' | 'camera' | 'unsupported';
export type ImportReport = {
  source: 'google-photos' | 'local'; selected: number; eligible: number; imported: number;
  skipped: Record<SkipReason, number>; failed: { id: string; name: string; reason: string }[];
  alreadySaved?: number; pending: number; latestSelected?: string; complete: boolean;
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
  return `${report.selected} selected · ${report.imported} imported${report.alreadySaved ? ` · ${report.alreadySaved} already saved` : ''} · ${skipped} filtered · ${report.failed.length} failed${report.pending ? ` · ${report.pending} pending` : ''}`;
}

// Count what will actually appear after the editor's skip filters, independently
// of the most recent batch. Use the same local calendar as the review grid.
export function recapCoverage(
  assets: readonly { id: string; captureTime: string; kind: string }[],
  beats: readonly { assetId: string }[],
) {
  const included = new Set(beats.map(beat => beat.assetId));
  const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ').map((name, index) =>
    ({ name, index, photos: 0, clips: 0, highlights: 0 }));
  let lastHighlight: string | undefined;
  let lastMonth = -1;
  for (const asset of assets) {
    const date = new Date(asset.captureTime);
    if (!Number.isFinite(date.valueOf())) continue;
    const month = months[date.getMonth()];
    lastMonth = Math.max(lastMonth, month.index);
    if (asset.kind === 'video') month.clips++;
    else month.photos++;
    if (included.has(asset.id)) {
      month.highlights++;
      if (!lastHighlight || date.getTime() > Date.parse(lastHighlight)) lastHighlight = asset.captureTime;
    }
  }
  const rows = months.slice(0, lastMonth + 1);
  return { rows, lastHighlight, missing: rows.filter(row => !row.highlights).map(row => row.name) };
}

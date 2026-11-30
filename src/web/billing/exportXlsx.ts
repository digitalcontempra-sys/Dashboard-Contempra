import { exportFileName, SHEET_NAME, statusLabel } from "../../shared/nonBilledTable";
import type { NonBilledItem, NonBilledTab } from "../../shared/types";
import { downloadBlob } from "../docket/renderPdf";

/** Same columns as the table (no checkbox). Widths in Excel characters. */
const COLUMNS = [
  { key: "wo", header: "WO", width: 10 },
  { key: "customer", header: "Customer", width: 32 },
  { key: "project", header: "Project", width: 36 },
  { key: "am", header: "AM", width: 8 },
  { key: "date", header: "Date", width: 12, date: true },
  { key: "due", header: "Due Date", width: 12, date: true },
  { key: "status", header: "Status", width: 12 },
  { key: "days", header: "Days", width: 8 },
  { key: "quotePo", header: "Quote/PO/Deposit", width: 24 },
] as const;

/** An ISO day as an Excel date (Excel dates carry no time zone: midnight UTC keeps the day). */
const excelDate = (iso: string | null) => {
  if (!iso) return null;
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};

function values(r: NonBilledItem): Record<(typeof COLUMNS)[number]["key"], unknown> {
  return {
    wo: /^\d+$/.test(r.workOrder) ? Number(r.workOrder) : r.workOrder,
    customer: r.customer,
    project: r.project,
    am: r.accountManager,
    date: excelDate(r.dateIso),
    // A due date typed as text in the sheet (ASAP, RUSH…) stays text.
    due: r.dueIso ? excelDate(r.dueIso) : r.dueRaw,
    status: statusLabel(r.status),
    days: r.ageDays,
    quotePo: r.quotePo,
  };
}

/**
 * Builds a real .xlsx in the browser and saves it. exceljs is loaded on demand (its own chunk):
 * nothing goes to the server.
 */
export async function exportNonBilled(tab: NonBilledTab, rows: readonly NonBilledItem[], now = new Date()): Promise<void> {
  const mod = await import("exceljs");
  const ExcelJS = (mod as unknown as { default?: typeof mod }).default ?? mod;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(SHEET_NAME[tab], { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = COLUMNS.map((c) => ({
    header: c.header,
    key: c.key,
    width: c.width,
    ...("date" in c ? { style: { numFmt: "yyyy-mm-dd" } } : {}),
  }));
  for (const r of rows) ws.addRow(values(r));
  ws.getRow(1).font = { bold: true };
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  downloadBlob(blob, exportFileName(tab, now));
}

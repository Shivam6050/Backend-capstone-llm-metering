import { Download, FileText } from 'lucide-react';

export function ExportButtons() {
  return (
    <>
      <a className="menu-action" href="/api/v1/user/export/csv"><Download size={16} aria-hidden="true" /> Subscription CSV</a>
      <a className="menu-action" href="/api/v1/user/export/invoice"><FileText size={16} aria-hidden="true" /> Cost summary PDF</a>
    </>
  );
}

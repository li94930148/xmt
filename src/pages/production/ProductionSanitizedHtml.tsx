import { sanitizeHtml } from '../../utils/sanitizeHtml';

export default function ProductionSanitizedHtml({ html, className }: { html: string; className: string }) {
  return <div className={className} dangerouslySetInnerHTML={{ __html: sanitizeHtml(html) }} />;
}

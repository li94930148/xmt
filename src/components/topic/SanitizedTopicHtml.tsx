import { normalizeLegacyEditorHtmlTheme } from '@/utils/editorTheme';
import { sanitizeHtml } from '@/utils/sanitizeHtml';

type SanitizedTopicHtmlProps = {
  html: string;
  className: string;
};

export default function SanitizedTopicHtml({ html, className }: SanitizedTopicHtmlProps) {
  const normalizedHtml = normalizeLegacyEditorHtmlTheme(html);
  return <div className={className} dangerouslySetInnerHTML={{ __html: sanitizeHtml(normalizedHtml) }} />;
}

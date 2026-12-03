import { Parser } from 'htmlparser2';

// Cloud summaries can contain HTML even when the artifact is text/plain.
// Parse to text without creating DOM nodes or executing provider markup.
export function meetingDisplayText(content: string, kind: 'summary' | 'transcript') {
  if (kind === 'transcript') return content
    .replace(/^WEBVTT[^\n]*\n+/, '')
    .replace(/^NOTE Transcription for meeting:[^\n]*\n+/m, '')
    .replace(/^<v\s+([^>]+)>/gm, '$1: ')
    .replace(/<\/v>/g, '');
  const source = content.replace(/^Meeting Summary for:[^\n]*\n+\s*---\s*/, '');
  const blocks = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'div', 'ul', 'ol', 'blockquote']);
  const hidden = new Set(['script', 'style', 'head', 'template']);
  let output = '', suppressed = 0;
  const parser = new Parser({
    onopentag(name) {
      if (hidden.has(name)) suppressed++;
      if (suppressed) return;
      if (blocks.has(name)) output += '\n\n';
      if (name === 'li') output += '\n• ';
      if (name === 'br') output += '\n';
    },
    ontext(value) { if (!suppressed) output += value; },
    onclosetag(name) {
      if (hidden.has(name)) { suppressed = Math.max(0, suppressed - 1); return; }
      if (!suppressed && blocks.has(name)) output += '\n\n';
    },
  }, { decodeEntities: true });
  parser.end(source);
  return output.replace(/\n[\t ]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

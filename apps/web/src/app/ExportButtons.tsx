import { useState } from 'react';
import { useJob } from '@/api/api';
import { exportFileName, nameLine, toDocModel } from './docModel';

type Kind = 'CV' | 'Cover note';
type Format = 'pdf' | 'docx';

/**
 * Hand a file to the owner. On a phone the share sheet opens (Save to Files, Mail, Pages); where
 * sharing files is not offered, or the browser refuses it because the tap is too long ago, the
 * file downloads instead. Cancelling the share sheet is not an error.
 */
export async function saveFile(file: File): Promise<'shared' | 'downloaded' | 'cancelled'> {
  if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: file.name });
      return 'shared';
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
      // NotAllowedError and the rest: fall through to a download.
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return 'downloaded';
}

/**
 * PDF and Word export for an approved or sent CV or cover note (ADR-023). The file holds the
 * approved text and nothing else; last tweaks happen in Pages or Word, not here (owner's choice,
 * 2026-12-10). The renderers load on the first tap.
 */
export function ExportButtons({ jobId, kind, text }: { jobId: string; kind: Kind; text: string }) {
  const job = useJob(jobId);
  const [busy, setBusy] = useState<Format | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(format: Format) {
    setBusy(format);
    setError(null);
    setMessage(format === 'pdf' ? 'Making the PDF…' : 'Making the Word file…');
    try {
      const { renderDocx, renderPdf, DOCX_TYPE } = await import('./exportRender');
      const record = job.data?.job;
      const cv = kind === 'CV';
      const name = exportFileName(record?.company, record?.title, kind, format, cv ? nameLine(text) : null);
      const model = toDocModel(text, name.replace(/\.[a-z]+$/, ''), { cv });
      const blob = format === 'pdf' ? await renderPdf(model) : await renderDocx(model);
      const file = new File([blob], name, { type: format === 'pdf' ? 'application/pdf' : DOCX_TYPE });
      const how = await saveFile(file);
      setMessage(how === 'cancelled' ? null : how === 'shared' ? `${name} ready` : `${name} downloaded`);
    } catch {
      setMessage(null);
      setError(
        `The ${format === 'pdf' ? 'PDF' : 'Word file'} could not be made. Try again, or copy the text instead.`,
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="export">
      <div className="acts two">
        <button
          type="button"
          className="btn"
          disabled={busy !== null}
          onClick={() => void run('pdf')}
          aria-label={`${kind} as PDF`}
        >
          PDF
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy !== null}
          onClick={() => void run('docx')}
          aria-label={`${kind} as Word`}
        >
          Word
        </button>
      </div>
      <p className="copy-msg" role="status" aria-live="polite">
        {message ?? ''}
      </p>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

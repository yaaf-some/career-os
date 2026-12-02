import { lazy, Suspense, useState, type ReactNode } from 'react';
import { Textarea } from './Input';
import { SegmentedControl, type SegmentedOption } from './SegmentedControl';

const LazyLexicalEditor = lazy(() => import('./LexicalEditorInner'));

type EditorMode = 'rich' | 'markdown';

const MODE_OPTIONS: readonly SegmentedOption<EditorMode>[] = [
  { value: 'rich', label: 'Rich text' },
  { value: 'markdown', label: 'Markdown' },
];

export interface RichTextEditorProps {
  value: string;
  onChange: (nextMarkdown: string) => void;
  readOnly?: boolean;
  placeholder?: string;
  ariaLabel: string;
  initialMode?: EditorMode;
  headerActions?: ReactNode;
}

/**
 * Tactile Markdown-backed live document editor: lazy-loads Lexical rich text
 * by default with instant switching to raw Markdown source.
 */
export function RichTextEditor({
  value,
  onChange,
  readOnly = false,
  placeholder = 'Start writing…',
  ariaLabel,
  initialMode = 'rich',
  headerActions,
}: RichTextEditorProps) {
  const [mode, setMode] = useState<EditorMode>(initialMode);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl
          value={mode}
          onValueChange={setMode}
          options={MODE_OPTIONS}
          ariaLabel={`${ariaLabel} editor mode`}
        />
        {headerActions ? <div className="flex flex-wrap items-center gap-2">{headerActions}</div> : null}
      </div>

      {mode === 'markdown' ? (
        <Textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          readOnly={readOnly}
          placeholder={placeholder}
          aria-label={`${ariaLabel} Markdown source`}
          rows={14}
          className="font-mono-meta min-h-48"
        />
      ) : (
        <Suspense
          fallback={
            <Textarea
              value={value}
              readOnly
              rows={14}
              aria-label={`${ariaLabel} loading`}
              className="font-mono-meta min-h-48"
            />
          }
        >
          <LazyLexicalEditor
            value={value}
            onChange={onChange}
            readOnly={readOnly}
            placeholder={placeholder}
            ariaLabel={ariaLabel}
          />
        </Suspense>
      )}
    </div>
  );
}

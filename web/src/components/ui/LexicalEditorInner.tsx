import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import {
  $createParagraphNode,
  $getSelection,
  $insertNodes,
  $isRangeSelection,
  CAN_REDO_COMMAND,
  CAN_UNDO_COMMAND,
  COMMAND_PRIORITY_HIGH,
  COMMAND_PRIORITY_LOW,
  FORMAT_TEXT_COMMAND,
  PASTE_COMMAND,
  type PasteCommandType,
  REDO_COMMAND,
  SELECTION_CHANGE_COMMAND,
  UNDO_COMMAND,
  type LexicalEditor,
} from 'lexical';
import { LexicalComposer } from '@lexical/react/LexicalComposer';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin';
import { LinkPlugin } from '@lexical/react/LexicalLinkPlugin';
import { ListPlugin } from '@lexical/react/LexicalListPlugin';
import { MarkdownShortcutPlugin } from '@lexical/react/LexicalMarkdownShortcutPlugin';
import { OnChangePlugin } from '@lexical/react/LexicalOnChangePlugin';
import { RichTextPlugin } from '@lexical/react/LexicalRichTextPlugin';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { $createHeadingNode, $isHeadingNode, HeadingNode, QuoteNode } from '@lexical/rich-text';
import {
  $isListNode,
  INSERT_ORDERED_LIST_COMMAND,
  INSERT_UNORDERED_LIST_COMMAND,
  ListItemNode,
  ListNode,
  REMOVE_LIST_COMMAND,
} from '@lexical/list';
import { $isLinkNode, AutoLinkNode, LinkNode, TOGGLE_LINK_COMMAND } from '@lexical/link';
import {
  $convertFromMarkdownString,
  $convertToMarkdownString,
  HEADING,
  LINK,
  ORDERED_LIST,
  QUOTE,
  TEXT_FORMAT_TRANSFORMERS,
  TEXT_MATCH_TRANSFORMERS,
  UNORDERED_LIST,
} from '@lexical/markdown';
import { $generateNodesFromDOM } from '@lexical/html';
import { $setBlocksType } from '@lexical/selection';
import { $getNearestNodeOfType, mergeRegister } from '@lexical/utils';
import {
  Bold,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListOrdered,
  Redo2,
  Undo2,
  Unlink,
} from 'lucide-react';
import { Button } from './Button';
import { Input } from './Input';
import { cn } from '@/lib/cn';
import { safeHttpUrl } from '@/lib/untrusted/safeHttpUrl';

export const EDITOR_TRANSFORMERS = [
  HEADING,
  QUOTE,
  ORDERED_LIST,
  UNORDERED_LIST,
  ...TEXT_FORMAT_TRANSFORMERS,
  ...TEXT_MATCH_TRANSFORMERS,
  LINK,
];

const EDITOR_THEME = {
  root: 'editor-root',
  paragraph: 'editor-p',
  heading: {
    h1: 'editor-h1',
    h2: 'editor-h2',
    h3: 'editor-h3',
  },
  list: {
    ul: 'editor-ul',
    ol: 'editor-ol',
    listitem: 'editor-li',
  },
  quote: 'editor-quote',
  link: 'editor-link',
  text: {
    bold: 'editor-bold',
    italic: 'editor-italic',
    code: 'editor-code',
  },
};

type TrustedHtmlWrapper = string;
interface PastePolicy {
  createHTML: (input: string) => TrustedHtmlWrapper;
}
interface TrustedTypesApi {
  createPolicy: (name: string, rules: { createHTML: (input: string) => string }) => PastePolicy;
}

let pastePolicySingleton: PastePolicy | null = null;
let pastePolicyInitialized = false;

function preSanitizeClipboardHtml(rawHtml: string): string {
  return rawHtml
    .replace(/<(script|style|iframe|object|embed|svg|math|form)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|style|iframe|object|embed|meta|link|base)\b[^>]*\/?>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
}

function getEditorPastePolicy(): PastePolicy | null {
  if (pastePolicyInitialized) return pastePolicySingleton;
  pastePolicyInitialized = true;
  const api = (globalThis as { trustedTypes?: TrustedTypesApi }).trustedTypes;
  if (!api || typeof api.createPolicy !== 'function') return null;
  try {
    pastePolicySingleton = api.createPolicy('editor-paste', {
      createHTML: preSanitizeClipboardHtml,
    });
  } catch {
    pastePolicySingleton = null;
  }
  return pastePolicySingleton;
}

const DISALLOWED_PASTE_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'SVG',
  'MATH',
  'FORM',
  'META',
  'LINK',
  'BASE',
]);

function scrubParsedPasteDom(root: HTMLElement): void {
  const walk = (el: Element) => {
    const children = Array.from(el.children);
    for (const child of children) {
      if (DISALLOWED_PASTE_TAGS.has(child.tagName.toUpperCase())) {
        child.remove();
        continue;
      }
      for (const attr of Array.from(child.attributes)) {
        const name = attr.name.toLowerCase();
        if (child.tagName.toUpperCase() === 'A' && name === 'href') {
          const safe = safeHttpUrl(attr.value);
          if (safe) {
            child.setAttribute('href', safe);
          } else {
            child.removeAttribute('href');
          }
          continue;
        }
        child.removeAttribute(attr.name);
      }
      walk(child);
    }
  };
  walk(root);
}

function parseClipboardHtmlToNodes(editor: LexicalEditor, rawHtml: string) {
  const policy = getEditorPastePolicy();
  const payload = policy ? policy.createHTML(rawHtml) : preSanitizeClipboardHtml(rawHtml);
  const doc = new DOMParser().parseFromString(payload as unknown as string, 'text/html');
  scrubParsedPasteDom(doc.body);
  return $generateNodesFromDOM(editor, doc);
}

function ExternalValueSyncPlugin({
  value,
  lastEmittedRef,
  isSyncingRef,
}: {
  value: string;
  lastEmittedRef: MutableRefObject<string>;
  isSyncingRef: MutableRefObject<boolean>;
}) {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    if (value === lastEmittedRef.current) return;
    lastEmittedRef.current = value;
    isSyncingRef.current = true;
    editor.update(() => {
      $convertFromMarkdownString(value, EDITOR_TRANSFORMERS);
    });
    queueMicrotask(() => {
      isSyncingRef.current = false;
    });
  }, [editor, isSyncingRef, lastEmittedRef, value]);

  return null;
}

function EditableSyncPlugin({ readOnly }: { readOnly: boolean }) {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    editor.setEditable(!readOnly);
  }, [editor, readOnly]);

  return null;
}

function TrustedPastePlugin({ readOnly }: { readOnly: boolean }) {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    return editor.registerCommand(
      PASTE_COMMAND,
      (event: PasteCommandType) => {
        if (readOnly) return true;
        const data = 'clipboardData' in event ? event.clipboardData : null;
        if (!data) return false;
        const html = data.getData('text/html');
        if (!html || !html.trim()) return false;

        event.preventDefault();
        editor.update(() => {
          const nodes = parseClipboardHtmlToNodes(editor, html);
          if (nodes.length > 0) {
            $insertNodes(nodes);
          }
        });
        return true;
      },
      COMMAND_PRIORITY_HIGH,
    );
  }, [editor, readOnly]);

  return null;
}

type BlockKind = 'paragraph' | 'h1' | 'h2' | 'h3' | 'bullet' | 'number' | 'quote';

function EditorToolbar({ readOnly }: { readOnly: boolean }) {
  const [editor] = useLexicalComposerContext();
  const [isBold, setIsBold] = useState(false);
  const [isItalic, setIsItalic] = useState(false);
  const [isLink, setIsLink] = useState(false);
  const [blockKind, setBlockKind] = useState<BlockKind>('paragraph');
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);

  const refreshToolbar = useCallback(() => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection)) return;

    setIsBold(selection.hasFormat('bold'));
    setIsItalic(selection.hasFormat('italic'));

    const anchorNode = selection.anchor.getNode();
    const element =
      anchorNode.getKey() === 'root' ? anchorNode : anchorNode.getTopLevelElementOrThrow();

    if ($isHeadingNode(element)) {
      const tag = element.getTag();
      setBlockKind(tag === 'h1' || tag === 'h2' || tag === 'h3' ? tag : 'paragraph');
    } else if ($isListNode(element)) {
      const parentList = $getNearestNodeOfType(anchorNode, ListNode) ?? element;
      setBlockKind(parentList.getListType() === 'number' ? 'number' : 'bullet');
    } else {
      setBlockKind('paragraph');
    }

    const parent = anchorNode.getParent();
    const linkNode = $isLinkNode(anchorNode)
      ? anchorNode
      : $isLinkNode(parent)
        ? parent
        : null;
    setIsLink(linkNode !== null);
    if (linkNode) {
      setLinkUrl(linkNode.getURL());
    }
  }, []);

  useEffect(() => {
    return mergeRegister(
      editor.registerUpdateListener(({ editorState }) => {
        editorState.read(() => {
          refreshToolbar();
        });
      }),
      editor.registerCommand(
        SELECTION_CHANGE_COMMAND,
        () => {
          refreshToolbar();
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
      editor.registerCommand(
        CAN_UNDO_COMMAND,
        (payload) => {
          setCanUndo(payload);
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
      editor.registerCommand(
        CAN_REDO_COMMAND,
        (payload) => {
          setCanRedo(payload);
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
    );
  }, [editor, refreshToolbar]);

  const toggleHeading = (tag: 'h1' | 'h2' | 'h3') => {
    if (readOnly) return;
    editor.update(() => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) return;
      if (blockKind === tag) {
        $setBlocksType(selection, () => $createParagraphNode());
      } else {
        $setBlocksType(selection, () => $createHeadingNode(tag));
      }
    });
  };

  const toggleList = (kind: 'bullet' | 'number') => {
    if (readOnly) return;
    if (blockKind === kind) {
      editor.dispatchCommand(REMOVE_LIST_COMMAND, undefined);
    } else if (kind === 'bullet') {
      editor.dispatchCommand(INSERT_UNORDERED_LIST_COMMAND, undefined);
    } else {
      editor.dispatchCommand(INSERT_ORDERED_LIST_COMMAND, undefined);
    }
  };

  const applyLink = () => {
    if (readOnly) return;
    const valid = safeHttpUrl(linkUrl);
    if (!valid) {
      setLinkError('Enter an http:// or https:// URL');
      return;
    }
    setLinkError(null);
    editor.dispatchCommand(TOGGLE_LINK_COMMAND, valid);
    setLinkOpen(false);
  };

  const removeLink = () => {
    if (readOnly) return;
    setLinkError(null);
    editor.dispatchCommand(TOGGLE_LINK_COMMAND, null);
    setLinkOpen(false);
    setLinkUrl('');
  };

  const btnClass = (active: boolean) =>
    cn(
      'tap-control inline-flex min-h-control-sm items-center justify-center rounded-sm px-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40',
      active
        ? 'bg-raised text-accent-strong'
        : 'text-secondary hover:bg-surface hover:text-primary',
    );

  return (
    <div className="divide-y divide-hairline">
      <div
        role="toolbar"
        aria-label="Formatting"
        className="flex flex-wrap items-center gap-1 px-3 py-2"
      >
        <button
          type="button"
          aria-label="Bold"
          aria-pressed={isBold}
          disabled={readOnly}
          onClick={() => editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'bold')}
          className={btnClass(isBold)}
        >
          <Bold className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="Italic"
          aria-pressed={isItalic}
          disabled={readOnly}
          onClick={() => editor.dispatchCommand(FORMAT_TEXT_COMMAND, 'italic')}
          className={btnClass(isItalic)}
        >
          <Italic className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="Heading 1"
          aria-pressed={blockKind === 'h1'}
          disabled={readOnly}
          onClick={() => toggleHeading('h1')}
          className={btnClass(blockKind === 'h1')}
        >
          <Heading1 className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="Heading 2"
          aria-pressed={blockKind === 'h2'}
          disabled={readOnly}
          onClick={() => toggleHeading('h2')}
          className={btnClass(blockKind === 'h2')}
        >
          <Heading2 className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="Heading 3"
          aria-pressed={blockKind === 'h3'}
          disabled={readOnly}
          onClick={() => toggleHeading('h3')}
          className={btnClass(blockKind === 'h3')}
        >
          <Heading3 className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="Bullet list"
          aria-pressed={blockKind === 'bullet'}
          disabled={readOnly}
          onClick={() => toggleList('bullet')}
          className={btnClass(blockKind === 'bullet')}
        >
          <List className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="Numbered list"
          aria-pressed={blockKind === 'number'}
          disabled={readOnly}
          onClick={() => toggleList('number')}
          className={btnClass(blockKind === 'number')}
        >
          <ListOrdered className="h-4 w-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label={isLink ? 'Edit link' : 'Insert link'}
          aria-pressed={isLink || linkOpen}
          disabled={readOnly}
          onClick={() => {
            setLinkError(null);
            setLinkOpen((prev) => !prev);
          }}
          className={btnClass(isLink || linkOpen)}
        >
          <Link2 className="h-4 w-4" aria-hidden="true" />
        </button>
        {isLink && (
          <button
            type="button"
            aria-label="Remove link"
            disabled={readOnly}
            onClick={removeLink}
            className={btnClass(false)}
          >
            <Unlink className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            aria-label="Undo"
            disabled={readOnly || !canUndo}
            onClick={() => editor.dispatchCommand(UNDO_COMMAND, undefined)}
            className={btnClass(false)}
          >
            <Undo2 className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Redo"
            disabled={readOnly || !canRedo}
            onClick={() => editor.dispatchCommand(REDO_COMMAND, undefined)}
            className={btnClass(false)}
          >
            <Redo2 className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {linkOpen && !readOnly && (
        <div className="flex flex-wrap items-center gap-2 px-3 py-2">
          <Input
            type="url"
            value={linkUrl}
            onChange={(e) => {
              setLinkUrl(e.target.value);
              setLinkError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                e.preventDefault();
                applyLink();
              } else if (e.key === 'Escape') {
                setLinkOpen(false);
              }
            }}
            placeholder="https://example.com"
            aria-label="Link URL"
            className="min-w-0 flex-1"
          />
          <Button type="button" size="sm" variant="primary" onClick={applyLink}>
            Apply
          </Button>
          {isLink && (
            <Button type="button" size="sm" variant="ghost" onClick={removeLink}>
              Remove
            </Button>
          )}
          <Button type="button" size="sm" variant="ghost" onClick={() => setLinkOpen(false)}>
            Cancel
          </Button>
          {linkError && <p className="w-full text-xs text-danger">{linkError}</p>}
        </div>
      )}
    </div>
  );
}

export interface LexicalEditorInnerProps {
  value: string;
  onChange: (nextMarkdown: string) => void;
  readOnly?: boolean;
  placeholder?: string;
  ariaLabel: string;
}

export default function LexicalEditorInner({
  value,
  onChange,
  readOnly = false,
  placeholder = 'Start writing…',
  ariaLabel,
}: LexicalEditorInnerProps) {
  const lastEmittedRef = useRef<string>(value);
  const isSyncingRef = useRef<boolean>(false);

  const initialConfig = useMemo(
    () => ({
      namespace: 'CareerOsDocEditor',
      theme: EDITOR_THEME,
      editable: !readOnly,
      nodes: [HeadingNode, QuoteNode, ListNode, ListItemNode, LinkNode, AutoLinkNode],
      editorState: () => {
        $convertFromMarkdownString(value, EDITOR_TRANSFORMERS);
      },
      onError(error: Error) {
        throw error;
      },
    }),
    // Only configure once per composer mount; external prop updates run through ExternalValueSyncPlugin.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  return (
    <LexicalComposer initialConfig={initialConfig}>
      <div className="rounded-md bg-canvas divide-y divide-hairline">
        <EditorToolbar readOnly={readOnly} />
        <div className="relative">
          <RichTextPlugin
            contentEditable={
              <ContentEditable
                aria-label={ariaLabel}
                className="min-h-48 px-4 py-3 text-sm"
              />
            }
            placeholder={
              <div className="editor-placeholder pointer-events-none absolute top-3 left-4 text-sm">
                {placeholder}
              </div>
            }
            ErrorBoundary={LexicalErrorBoundary}
          />
          <HistoryPlugin />
          <ListPlugin />
          <LinkPlugin />
          <MarkdownShortcutPlugin transformers={EDITOR_TRANSFORMERS} />
          <EditableSyncPlugin readOnly={readOnly} />
          <TrustedPastePlugin readOnly={readOnly} />
          <ExternalValueSyncPlugin
            value={value}
            lastEmittedRef={lastEmittedRef}
            isSyncingRef={isSyncingRef}
          />
          <OnChangePlugin
            ignoreSelectionChange
            onChange={(editorState) => {
              if (isSyncingRef.current) return;
              editorState.read(() => {
                const md = $convertToMarkdownString(EDITOR_TRANSFORMERS);
                if (md !== lastEmittedRef.current) {
                  lastEmittedRef.current = md;
                  onChange(md);
                }
              });
            }}
          />
        </div>
      </div>
    </LexicalComposer>
  );
}

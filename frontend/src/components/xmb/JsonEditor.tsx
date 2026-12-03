import { useEffect, useRef } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { basicSetup } from 'codemirror';
import { json } from '@codemirror/lang-json';
import { oneDark } from '@codemirror/theme-one-dark';
import { useTheme } from '@/app/theme';
import { cn } from '@/components/ui/utils';

export interface JsonEditorProps {
  value: string;
  onChange: (next: string) => void;
  className?: string;
  minHeight?: string;
  readOnly?: boolean;
  ariaLabel?: string;
}

export function JsonEditor({
  value,
  onChange,
  className,
  minHeight = '320px',
  readOnly = false,
  ariaLabel = 'JSON 配置编辑器',
}: JsonEditorProps) {
  const { isDark } = useTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const initialDocRef = useRef(value);
  initialDocRef.current = value;

  useEffect(() => {
    const host = containerRef.current;
    if (!host) return;

    const extensions = [
      basicSetup,
      json(),
      EditorView.lineWrapping,
      EditorState.readOnly.of(readOnly),
      EditorView.contentAttributes.of({ 'aria-label': ariaLabel }),
      EditorView.theme({
        '&': {
          fontSize: '12.5px',
          minHeight,
          backgroundColor: isDark ? 'rgba(15, 20, 28, 0.85)' : 'rgba(255, 255, 255, 0.75)',
          borderRadius: '10px',
        },
        '.cm-scroller': {
          fontFamily:
            'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
          minHeight,
        },
        '.cm-gutters': {
          backgroundColor: 'transparent',
          borderRight: '1px solid var(--xmb-border-subtle)',
        },
      }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          onChangeRef.current(update.state.doc.toString());
        }
      }),
    ];

    if (isDark) {
      extensions.push(oneDark);
    }

    const state = EditorState.create({
      doc: initialDocRef.current,
      extensions,
    });

    const view = new EditorView({
      state,
      parent: host,
    });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [isDark, minHeight, readOnly, ariaLabel]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  return (
    <div
      ref={containerRef}
      data-testid="json-editor"
      className={cn(
        'overflow-hidden rounded-[10px] border border-[color:var(--xmb-border-subtle)]',
        className,
      )}
    />
  );
}

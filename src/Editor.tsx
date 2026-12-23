import { useLayoutEffect, useRef } from 'react'
import { basicSetup } from 'codemirror'
import { EditorView, keymap } from '@codemirror/view'
import { EditorState, Compartment } from '@codemirror/state'
import { indentWithTab } from '@codemirror/commands'
import {
  syntaxHighlighting,
  HighlightStyle,
  LanguageDescription,
  bracketMatching,
} from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { javascript } from '@codemirror/lang-javascript'
import { tags as t } from '@lezer/highlight'
import { ext, type Doc } from './core'
const colors = HighlightStyle.define([
  { tag: [t.variableName, t.propertyName], color: 'var(--ink)' },
  { tag: [t.definition(t.variableName), t.local(t.variableName)], color: 'var(--codeA)' },
  {
    tag: [
      t.keyword,
      t.modifier,
      t.operatorKeyword,
      t.controlKeyword,
      t.definitionKeyword,
      t.moduleKeyword,
    ],
    color: 'var(--codeC)',
    fontWeight: 'bold',
  },
  { tag: [t.self, t.bool, t.null, t.atom], color: 'var(--codeB)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.labelName], color: 'var(--codeA)' },
  { tag: [t.typeName, t.className, t.namespace, t.tagName], color: 'var(--codeA)' },
  { tag: [t.string, t.special(t.string), t.regexp, t.attributeValue], color: 'var(--codeB)' },
  { tag: [t.number, t.literal, t.constant(t.name)], color: 'var(--codeB)' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: 'var(--muted)', fontStyle: 'italic' },
  { tag: [t.operator, t.punctuation, t.bracket], color: 'var(--punct)' },
  { tag: [t.heading, t.strong], color: 'var(--codeC)', fontWeight: 'bold' },
  { tag: t.link, color: 'var(--codeA)', textDecoration: 'underline' },
])
const skin = EditorView.theme(
  {
    '&': { height: '100%', background: 'var(--bg)', color: 'var(--ink)' },
    '.cm-scroller': {
      fontFamily: 'var(--mono)',
      fontSize: 'var(--fontSize)',
      lineHeight: '1.68',
      fontVariantLigatures: 'none',
    },
    '.cm-content': { padding: '10px 0 36px', caretColor: 'var(--accent)' },
    '.cm-line': { paddingLeft: '12px' },
    '.cm-gutters': { background: 'var(--bg)', color: 'var(--edge)', border: 'none', paddingLeft: '7px' },
    '.cm-lineNumbers .cm-gutterElement': { minWidth: '33px', paddingRight: '8px' },
    '.cm-activeLineGutter': { background: 'transparent', color: 'var(--ink)' },
    '.cm-foldGutter': { width: '15px', color: 'var(--edge)' },
    '.cm-foldGutter .cm-gutterElement': { opacity: '.5' },
    '.cm-foldGutter:hover .cm-gutterElement': { opacity: '1' },
    '.cm-activeLine': { background: 'var(--hover)' },
    '.cm-cursor': { borderLeftColor: 'var(--accent)' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
      background: 'var(--select)!important',
    },
    '.cm-matchingBracket': { color: 'var(--strong)!important', background: 'var(--select)!important' },
    '.cm-panels, .cm-tooltip': {
      background: 'var(--card)',
      color: 'var(--ink)',
      border: '1px solid var(--border)',
    },
    '.cm-search input, .cm-search button': {
      font: '12px var(--ui)',
      background: 'var(--panel)',
      color: 'var(--ink)',
      border: '1px solid var(--border)',
      padding: '4px',
    },
    '.cm-search': { font: '12px var(--ui)', padding: '6px' },
    '&.cm-focused': { outline: 'none' },
  },
  { dark: true },
)
export type Cursor = { line: number; col: number; selected: string }
export function Editor({
  doc,
  active,
  wrap,
  register,
  update,
  cursor,
}: {
  doc: Doc
  active: boolean
  wrap: boolean
  register: (v: EditorView | null) => void
  update: (s: string) => void
  cursor: (c: Cursor) => void
}) {
  const host = useRef<HTMLDivElement>(null),
    view = useRef<EditorView | null>(null)
  const lineWrap = useRef(new Compartment())
  const callbacks = useRef({ update, cursor })
  callbacks.current = { update, cursor }
  function report(state: EditorState) {
    const sel = state.selection.main,
      line = state.doc.lineAt(sel.head)
    callbacks.current.cursor({
      line: line.number,
      col: sel.head - line.from + 1,
      selected: state.sliceDoc(sel.from, sel.to),
    })
  }
  useLayoutEffect(() => {
    const kind = ext(doc.path),
      lang = new Compartment()
    const js = ['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs'].includes(kind)
    const v = new EditorView({
      parent: host.current!,
      doc: doc.text,
      extensions: [
        basicSetup,
        keymap.of([indentWithTab]),
        skin,
        syntaxHighlighting(colors),
        bracketMatching(),
        lang.of(js ? javascript({ typescript: kind.startsWith('ts'), jsx: kind.endsWith('x') }) : []),
        lineWrap.current.of(wrap ? EditorView.lineWrapping : []),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) callbacks.current.update(u.state.doc.toString())
          if (u.docChanged || u.selectionSet) report(u.state)
        }),
      ],
    })
    if (!js)
      LanguageDescription.matchFilename(languages, doc.path)
        ?.load()
        .then((l) => {
          if (view.current === v) v.dispatch({ effects: lang.reconfigure(l) })
        })
        .catch(() => {})
    view.current = v
    register(v)
    return () => {
      view.current = null
      register(null)
      v.destroy()
    }
  }, [])
  useLayoutEffect(() => {
    const v = view.current!
    v.dispatch({ effects: lineWrap.current.reconfigure(wrap ? EditorView.lineWrapping : []) })
    if (active) {
      v.requestMeasure()
      report(v.state)
    }
  }, [active, wrap])
  return <div className="editor" style={{ display: active ? 'block' : 'none' }} ref={host} />
}

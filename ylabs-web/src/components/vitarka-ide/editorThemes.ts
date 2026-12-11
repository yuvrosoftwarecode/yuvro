import { HighlightStyle, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { RangeSetBuilder, type Extension } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";

/**
 * Visual Studio Code Light+ (Default Light Modern) editor chrome and semantic mark classes.
 * Strictly isolated to Light Mode so Dark Mode retains its existing Dark+ configuration untouched.
 */
export const vscodeLightPlusEditorTheme = EditorView.theme(
  {
    "&": {
      backgroundColor: "#FFFFFF",
      color: "#000000",
    },
    ".cm-scroller": {
      backgroundColor: "#FFFFFF",
      fontFamily:
        'Menlo, Monaco, Consolas, "Andale Mono", "Ubuntu Mono", "Courier New", monospace',
    },
    ".cm-content": {
      caretColor: "#000000",
      color: "#000000",
    },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "#000000",
    },
    ".cm-gutters": {
      backgroundColor: "#FFFFFF",
      color: "#237893",
      border: "none",
    },
    ".cm-gutterElement": {
      color: "#237893",
    },
    ".cm-activeLine": {
      backgroundColor: "#F3F3F3",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "#F3F3F3",
      color: "#0B216F",
      fontWeight: "600",
    },
    "&.cm-focused .cm-selectionBackground, & .cm-selectionBackground, & .cm-line::selection, & .cm-selectionLayer .cm-selectionBackground, .cm-content ::selection":
      {
        backgroundColor: "#ADD6FF !important",
        background: "#ADD6FF !important",
      },
    "& .cm-selectionMatch": {
      backgroundColor: "rgba(173, 214, 255, 0.45)",
    },
    ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": {
      backgroundColor: "rgba(0, 100, 0, 0.1)",
      outline: "1px solid #B9B9B9",
      color: "#000000",
    },
    ".cm-indent-guide": {
      boxShadow: "inset 1px 0 0 0 #D3D3D3",
      paddingBlock: "3px",
    },
    ".cm-tooltip": {
      backgroundColor: "#F3F3F3",
      border: "1px solid #C8C8C8",
      color: "#000000",
    },
    ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": {
      backgroundColor: "#0060C0",
      color: "#FFFFFF",
    },

    /* Semantic Light+ overrides (always win over base token classes) */
    ".cm-lp-kw, .cm-lp-kw span": { color: "#0000FF !important" },
    ".cm-lp-str, .cm-lp-str span": { color: "#A31515 !important" },
    ".cm-lp-doc, .cm-lp-doc span": { color: "#008000 !important" },
    ".cm-lp-num, .cm-lp-num span": { color: "#098658 !important" },
    ".cm-lp-fn, .cm-lp-fn span": { color: "#795E26 !important" },
    ".cm-lp-dec, .cm-lp-dec span": { color: "#795E26 !important" },
    ".cm-lp-type, .cm-lp-type span": { color: "#267F99 !important" },
    ".cm-lp-var, .cm-lp-var span": { color: "#001080 !important" },
    ".cm-lp-const, .cm-lp-const span": { color: "#0070C1 !important" },
    ".cm-lp-op, .cm-lp-op span": { color: "#000000 !important" },
    ".cm-lp-tag, .cm-lp-tag span": { color: "#800000 !important" },
  },
  { dark: false },
);

/**
 * VS Code Light+ TextMate-aligned Lezer highlight style across Python, JS/TS, Java, C++, SQL, HTML, CSS, JSON, Markdown.
 */
export const vscodeLightPlusHighlight = HighlightStyle.define([
  {
    tag: [
      t.keyword,
      t.controlKeyword,
      t.moduleKeyword,
      t.definitionKeyword,
      t.operatorKeyword,
      t.modifier,
      t.processingInstruction,
    ],
    color: "#0000FF",
  },
  {
    tag: [t.bool, t.null, t.atom],
    color: "#0000FF",
  },
  {
    tag: [t.string, t.special(t.string), t.character, t.escape, t.inserted],
    color: "#A31515",
  },
  {
    tag: [t.comment, t.lineComment, t.blockComment, t.docComment],
    color: "#008000",
  },
  {
    tag: [t.number, t.integer, t.float],
    color: "#098658",
  },
  {
    tag: [
      t.function(t.variableName),
      t.function(t.definition(t.variableName)),
      t.function(t.propertyName),
      t.function(t.definition(t.propertyName)),
      t.annotation,
      t.macroName,
      t.meta,
    ],
    color: "#795E26",
  },
  {
    tag: [
      t.typeName,
      t.standard(t.typeName),
      t.definition(t.typeName),
      t.className,
      t.definition(t.className),
      t.namespace,
    ],
    color: "#267F99",
  },
  {
    tag: [
      t.constant(t.name),
      t.constant(t.variableName),
      t.standard(t.variableName),
      t.special(t.name),
    ],
    color: "#0070C1",
  },
  {
    tag: [
      t.variableName,
      t.definition(t.variableName),
      t.local(t.variableName),
      t.propertyName,
      t.definition(t.propertyName),
      t.special(t.variableName),
      t.special(t.propertyName),
      t.self,
      t.name,
      t.labelName,
    ],
    color: "#001080",
  },
  {
    tag: [
      t.operator,
      t.arithmeticOperator,
      t.logicOperator,
      t.bitwiseOperator,
      t.compareOperator,
      t.updateOperator,
      t.definitionOperator,
      t.derefOperator,
      t.punctuation,
      t.separator,
      t.paren,
      t.squareBracket,
      t.brace,
      t.bracket,
      t.angleBracket,
    ],
    color: "#000000",
  },
  {
    tag: [t.tagName, t.standard(t.tagName)],
    color: "#800000",
  },
  {
    tag: t.attributeName,
    color: "#E50000",
  },
  {
    tag: t.attributeValue,
    color: "#0000FF",
  },
  {
    tag: t.regexp,
    color: "#811F3F",
  },
  {
    tag: t.heading,
    fontWeight: "bold",
    color: "#800000",
  },
  { tag: t.strong, fontWeight: "bold" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  {
    tag: t.link,
    color: "#0070C1",
    textDecoration: "underline",
  },
  {
    tag: t.invalid,
    color: "#CD3131",
  },
]);

/** Base Light+ CodeMirror theme (drop-in replacement for @uiw/codemirror-theme-vscode vscodeLight). */
export const vscodeLightPlus: Extension = [
  vscodeLightPlusEditorTheme,
  syntaxHighlighting(vscodeLightPlusHighlight),
];

const PYTHON_BUILTIN_TYPES = new Set([
  "int",
  "str",
  "float",
  "bool",
  "bytes",
  "bytearray",
  "complex",
  "list",
  "dict",
  "set",
  "tuple",
  "frozenset",
  "memoryview",
  "object",
  "type",
  "slice",
  "range",
  "Any",
  "Optional",
  "Union",
  "List",
  "Dict",
  "Set",
  "Tuple",
  "FrozenSet",
  "Sequence",
  "MutableSequence",
  "Mapping",
  "MutableMapping",
  "Iterable",
  "Iterator",
  "Generator",
  "Coroutine",
  "Awaitable",
  "AsyncIterable",
  "AsyncIterator",
  "AsyncGenerator",
  "Callable",
  "Protocol",
  "TypeVar",
  "ParamSpec",
  "Concatenate",
  "Literal",
  "Final",
  "ClassVar",
  "TypedDict",
  "NamedTuple",
  "Self",
  "Never",
  "NoReturn",
  "Annotated",
  "Generic",
  "Type",
  "IO",
  "TextIO",
  "BinaryIO",
  "Path",
  "Decimal",
  "UUID",
  "Enum",
  "IntEnum",
  "StrEnum",
  "Pattern",
  "Match",
  "datetime",
  "date",
  "time",
  "timedelta",
]);

const PYTHON_EXCEPTIONS = new Set([
  "BaseException",
  "Exception",
  "ArithmeticError",
  "AssertionError",
  "AttributeError",
  "BlockingIOError",
  "BrokenPipeError",
  "BufferError",
  "ChildProcessError",
  "ConnectionAbortedError",
  "ConnectionError",
  "ConnectionRefusedError",
  "ConnectionResetError",
  "EOFError",
  "FileExistsError",
  "FileNotFoundError",
  "FloatingPointError",
  "GeneratorExit",
  "ImportError",
  "IndentationError",
  "IndexError",
  "InterruptedError",
  "IsADirectoryError",
  "KeyError",
  "KeyboardInterrupt",
  "LookupError",
  "MemoryError",
  "ModuleNotFoundError",
  "NameError",
  "NotADirectoryError",
  "NotImplementedError",
  "OSError",
  "OverflowError",
  "PermissionError",
  "ProcessLookupError",
  "RecursionError",
  "ReferenceError",
  "RuntimeError",
  "StopAsyncIteration",
  "StopIteration",
  "SyntaxError",
  "SystemError",
  "SystemExit",
  "TabError",
  "TimeoutError",
  "TypeError",
  "UnboundLocalError",
  "UnicodeDecodeError",
  "UnicodeEncodeError",
  "UnicodeError",
  "UnicodeTranslateError",
  "ValueError",
  "ZeroDivisionError",
  "Warning",
  "DeprecationWarning",
  "PendingDeprecationWarning",
  "RuntimeWarning",
  "SyntaxWarning",
  "UserWarning",
  "FutureWarning",
]);

const PYTHON_BUILTIN_FUNCTIONS = new Set([
  "abs",
  "aiter",
  "all",
  "anext",
  "any",
  "ascii",
  "bin",
  "breakpoint",
  "callable",
  "chr",
  "classmethod",
  "compile",
  "delattr",
  "dir",
  "divmod",
  "enumerate",
  "eval",
  "exec",
  "filter",
  "format",
  "getattr",
  "globals",
  "hasattr",
  "hash",
  "help",
  "hex",
  "id",
  "input",
  "isinstance",
  "issubclass",
  "iter",
  "len",
  "locals",
  "map",
  "max",
  "min",
  "next",
  "oct",
  "open",
  "ord",
  "pow",
  "print",
  "property",
  "repr",
  "reversed",
  "round",
  "setattr",
  "sorted",
  "staticmethod",
  "sum",
  "super",
  "vars",
  "zip",
  "__import__",
]);

const PYTHON_CONSTANTS = new Set([
  "__name__",
  "__file__",
  "__doc__",
  "__package__",
  "__spec__",
  "__all__",
  "__version__",
  "__author__",
  "NotImplemented",
  "Ellipsis",
]);

const TS_JS_TYPES = new Set([
  "Array",
  "ReadonlyArray",
  "Record",
  "Partial",
  "Required",
  "Readonly",
  "Pick",
  "Omit",
  "Exclude",
  "Extract",
  "NonNullable",
  "ReturnType",
  "Parameters",
  "Promise",
  "Map",
  "Set",
  "WeakMap",
  "WeakSet",
  "Date",
  "RegExp",
  "Error",
  "TypeError",
  "RangeError",
  "SyntaxError",
  "Object",
  "String",
  "Number",
  "Boolean",
  "Symbol",
  "BigInt",
  "Function",
  "HTMLElement",
  "HTMLInputElement",
  "Event",
  "Response",
  "Request",
]);

const CONSTANT_NAME_RE = /^[A-Z][A-Z0-9_]+$/;
const PASCAL_TYPE_RE = /^[A-Z][A-Za-z0-9]*(?:Error|Exception|Warning)$/;

const MARK_KW = Decoration.mark({ class: "cm-lp-kw" });
const MARK_DOC = Decoration.mark({ class: "cm-lp-doc" });
const MARK_FN = Decoration.mark({ class: "cm-lp-fn" });
const MARK_DEC = Decoration.mark({ class: "cm-lp-dec" });
const MARK_TYPE = Decoration.mark({ class: "cm-lp-type" });
const MARK_CONST = Decoration.mark({ class: "cm-lp-const" });
const MARK_VAR = Decoration.mark({ class: "cm-lp-var" });
const MARK_TAG = Decoration.mark({ class: "cm-lp-tag" });
const MARK_INDENT = Decoration.mark({ class: "cm-indent-guide" });

type SpanEntry = { from: number; to: number; mark: Decoration };

function buildSortedDecos(spans: SpanEntry[]): DecorationSet {
  spans.sort((a, b) => a.from - b.from || a.to - b.to);
  const builder = new RangeSetBuilder<Decoration>();
  let lastFrom = -1;
  let lastTo = -1;
  for (const s of spans) {
    if (s.to <= s.from) continue;
    if (s.from === lastFrom && s.to === lastTo) continue;
    // RangeSetBuilder requires non-decreasing `from`.
    if (s.from < lastFrom) continue;
    builder.add(s.from, s.to, s.mark);
    lastFrom = s.from;
    lastTo = s.to;
  }
  return builder.finish();
}

function collectPythonDeclaredClasses(view: EditorView): Set<string> {
  const classes = new Set<string>();
  const doc = view.state.doc;
  const tree = syntaxTree(view.state);
  tree.cursor().iterate((node) => {
    if (node.name === "ClassDefinition") {
      const nameNode = node.node.getChild("VariableName");
      if (nameNode) {
        classes.add(doc.sliceString(nameNode.from, nameNode.to));
      }
      const argList = node.node.getChild("ArgList");
      if (argList) {
        for (let ch = argList.firstChild; ch; ch = ch.nextSibling) {
          if (ch.name === "VariableName") {
            classes.add(doc.sliceString(ch.from, ch.to));
          }
        }
      }
    } else if (node.name === "TryStatement") {
      // `except CustomErr as e:` -> treat caught symbol as exception/type
      let afterExcept = false;
      for (let ch = node.node.firstChild; ch; ch = ch.nextSibling) {
        if (ch.name === "except") {
          afterExcept = true;
        } else if (ch.name === "as" || ch.name === "Body" || ch.name === ":") {
          afterExcept = false;
        } else if (afterExcept && ch.name === "VariableName") {
          classes.add(doc.sliceString(ch.from, ch.to));
        }
      }
    }
  });
  return classes;
}

function isInsideNodeType(node: any, ancestorNames: Set<string>): boolean {
  for (let p = node.parent; p; p = p.parent) {
    if (ancestorNames.has(p.name)) return true;
  }
  return false;
}

function buildSemanticDecorations(view: EditorView, language: string): DecorationSet {
  const spans: SpanEntry[] = [];
  const doc = view.state.doc;
  const tree = syntaxTree(view.state);

  if (language === "py") {
    const declaredClasses = collectPythonDeclaredClasses(view);
    const typeAncestors = new Set(["TypeDef"]);

    for (const { from, to } of view.visibleRanges) {
      tree.iterate({
        from,
        to,
        enter(node) {
          const name = node.name;

          // 1. Standalone triple-quoted docstrings (`ExpressionStatement > String`)
          if (name === "ExpressionStatement") {
            const first = node.node.firstChild;
            const last = node.node.lastChild;
            if (first && last && first === last && first.name === "String") {
              const parentName = node.node.parent?.name;
              if (parentName === "Script" || parentName === "Body") {
                const raw = doc.sliceString(first.from, first.to);
                if (raw.startsWith('"""') || raw.startsWith("'''")) {
                  spans.push({ from: first.from, to: first.to, mark: MARK_DOC });
                  return false;
                }
              }
            }
          }

          // 2. Decorators (`@decorator` and `@app.get(...)`)
          if (name === "Decorator") {
            for (let ch = node.node.firstChild; ch; ch = ch.nextSibling) {
              if (ch.name === "At") {
                spans.push({ from: ch.from, to: ch.to, mark: MARK_DEC });
              } else if (ch.name === "VariableName" || ch.name === "PropertyName") {
                spans.push({ from: ch.from, to: ch.to, mark: MARK_DEC });
              } else if (ch.name === "MemberExpression") {
                for (let m = ch.firstChild; m; m = m.nextSibling) {
                  if (m.name === "VariableName" || m.name === "PropertyName") {
                    spans.push({ from: m.from, to: m.to, mark: MARK_DEC });
                  }
                }
              } else if (ch.name === "CallExpression") {
                const callee = ch.firstChild;
                if (callee?.name === "VariableName") {
                  spans.push({ from: callee.from, to: callee.to, mark: MARK_DEC });
                } else if (callee?.name === "MemberExpression") {
                  for (let m = callee.firstChild; m; m = m.nextSibling) {
                    if (m.name === "VariableName" || m.name === "PropertyName") {
                      spans.push({ from: m.from, to: m.to, mark: MARK_DEC });
                    }
                  }
                }
              }
            }
            return;
          }

          // 3. f-string replacement delimiters `{` and `}`
          if ((name === "{" || name === "}") && node.node.parent?.name === "FormatReplacement") {
            spans.push({ from: node.from, to: node.to, mark: MARK_KW });
            return;
          }

          // 4. Identifiers (`VariableName` and `PropertyName`)
          if (name !== "VariableName" && name !== "PropertyName") {
            return;
          }

          // Skip decorator targets already marked in step 2
          const parent = node.node.parent;
          if (
            parent?.name === "Decorator" ||
            (parent?.name === "MemberExpression" && parent.parent?.name === "Decorator") ||
            (parent?.name === "CallExpression" && parent.parent?.name === "Decorator") ||
            (parent?.name === "MemberExpression" &&
              parent.parent?.name === "CallExpression" &&
              parent.parent.parent?.name === "Decorator")
          ) {
            return;
          }

          const ident = doc.sliceString(node.from, node.to);

          // Function declaration name (`def foo`, `async def bar`)
          if (name === "VariableName" && parent?.name === "FunctionDefinition") {
            spans.push({ from: node.from, to: node.to, mark: MARK_FN });
            return;
          }

          // Class declaration name (`class Foo`)
          if (name === "VariableName" && parent?.name === "ClassDefinition") {
            spans.push({ from: node.from, to: node.to, mark: MARK_TYPE });
            return;
          }

          // Base classes in `class Foo(BaseA, mod.BaseB):`
          if (
            parent?.name === "ArgList" &&
            parent.parent?.name === "ClassDefinition" &&
            name === "VariableName"
          ) {
            spans.push({ from: node.from, to: node.to, mark: MARK_TYPE });
            return;
          }

          // Type annotations (`x: int`, `def f(a: Optional[str]) -> User:`)
          if (isInsideNodeType(node.node, typeAncestors)) {
            if (ident === "None") {
              spans.push({ from: node.from, to: node.to, mark: MARK_KW });
            } else {
              spans.push({ from: node.from, to: node.to, mark: MARK_TYPE });
            }
            return;
          }

          // Built-in types & Exceptions & Declared classes
          if (
            PYTHON_BUILTIN_TYPES.has(ident) ||
            PYTHON_EXCEPTIONS.has(ident) ||
            PASCAL_TYPE_RE.test(ident) ||
            declaredClasses.has(ident)
          ) {
            // Allow methods on objects like `obj.type(...)` or `self.list()` when called as property unless PascalCase Exception
            if (
              name === "PropertyName" &&
              !PASCAL_TYPE_RE.test(ident) &&
              !declaredClasses.has(ident) &&
              !PYTHON_EXCEPTIONS.has(ident)
            ) {
              if (
                parent?.name === "MemberExpression" &&
                parent.parent?.name === "CallExpression"
              ) {
                spans.push({ from: node.from, to: node.to, mark: MARK_FN });
              } else {
                spans.push({ from: node.from, to: node.to, mark: MARK_VAR });
              }
              return;
            }
            spans.push({ from: node.from, to: node.to, mark: MARK_TYPE });
            return;
          }

          // Function / method calls (`foo()`, `obj.bar()`)
          if (
            (name === "VariableName" && parent?.name === "CallExpression") ||
            (name === "PropertyName" &&
              parent?.name === "MemberExpression" &&
              parent.parent?.name === "CallExpression")
          ) {
            spans.push({ from: node.from, to: node.to, mark: MARK_FN });
            return;
          }

          // Built-in functions passed by reference (e.g. `map(len, arr)`)
          if (name === "VariableName" && PYTHON_BUILTIN_FUNCTIONS.has(ident)) {
            spans.push({ from: node.from, to: node.to, mark: MARK_FN });
            return;
          }

          // Constants (`ALL_CAPS`, `__name__`, `NotImplemented`, `Ellipsis`)
          if (PYTHON_CONSTANTS.has(ident) || CONSTANT_NAME_RE.test(ident)) {
            spans.push({ from: node.from, to: node.to, mark: MARK_CONST });
            return;
          }
        },
      });
    }
  } else if (language === "js") {
    for (const { from, to } of view.visibleRanges) {
      tree.iterate({
        from,
        to,
        enter(node) {
          if (node.name === "VariableName" || node.name === "VariableDefinition") {
            const ident = doc.sliceString(node.from, node.to);
            if (ident === "undefined") {
              spans.push({ from: node.from, to: node.to, mark: MARK_KW });
              return;
            }
            if (ident === "NaN" || ident === "Infinity") {
              spans.push({ from: node.from, to: node.to, mark: MARK_CONST });
              return;
            }
            const parent = node.node.parent;
            if (TS_JS_TYPES.has(ident) || PASCAL_TYPE_RE.test(ident)) {
              spans.push({ from: node.from, to: node.to, mark: MARK_TYPE });
              return;
            }
            if (
              CONSTANT_NAME_RE.test(ident) &&
              parent?.name !== "CallExpression" &&
              parent?.name !== "FunctionDeclaration"
            ) {
              spans.push({ from: node.from, to: node.to, mark: MARK_CONST });
            }
          }
        },
      });
    }
  } else if (language === "java" || language === "cpp" || language === "c") {
    for (const { from, to } of view.visibleRanges) {
      tree.iterate({
        from,
        to,
        enter(node) {
          if (node.name === "Identifier") {
            const ident = doc.sliceString(node.from, node.to);
            const parent = node.node.parent;
            if (
              CONSTANT_NAME_RE.test(ident) &&
              parent?.name !== "CallExpression" &&
              parent?.name !== "MethodName" &&
              parent?.name !== "FunctionDeclarator"
            ) {
              spans.push({ from: node.from, to: node.to, mark: MARK_CONST });
            } else if (language === "java" && PASCAL_TYPE_RE.test(ident)) {
              spans.push({ from: node.from, to: node.to, mark: MARK_TYPE });
            }
          }
        },
      });
    }
  } else if (language === "html") {
    for (const { from, to } of view.visibleRanges) {
      tree.iterate({
        from,
        to,
        enter(node) {
          if (
            node.name === "StartTag" ||
            node.name === "StartCloseTag" ||
            node.name === "EndTag" ||
            node.name === "SelfClosingEndTag"
          ) {
            spans.push({ from: node.from, to: node.to, mark: MARK_TAG });
          }
        },
      });
    }
  }

  return buildSortedDecos(spans);
}

function buildIndentGuideDecorations(view: EditorView, tabSize = 4): DecorationSet {
  const spans: SpanEntry[] = [];
  const seenLines = new Set<number>();

  for (const { from, to } of view.visibleRanges) {
    let pos = from;
    while (pos <= to) {
      const line = view.state.doc.lineAt(pos);
      if (!seenLines.has(line.number)) {
        seenLines.add(line.number);
        const text = line.text;
        let wsLen = 0;
        while (wsLen < text.length && (text[wsLen] === " " || text[wsLen] === "\t")) {
          wsLen++;
        }
        // Only draw guides on lines that have leading indentation followed by content (or >= tabSize spaces)
        if (wsLen >= tabSize) {
          let visualCol = 0;
          for (let i = 0; i < wsLen; i++) {
            const ch = text[i];
            if (visualCol % tabSize === 0 && visualCol + tabSize <= wsLen + (ch === "\t" ? tabSize - 1 : 0)) {
              spans.push({
                from: line.from + i,
                to: line.from + i + 1,
                mark: MARK_INDENT,
              });
            }
            visualCol += ch === "\t" ? tabSize - (visualCol % tabSize) : 1;
          }
        }
      }
      if (line.to >= to) break;
      pos = line.to + 1;
    }
  }

  return buildSortedDecos(spans);
}

function createLightPlusSemanticPlugin(language: string): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = buildSemanticDecorations(view, language);
      }
      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) {
          this.decorations = buildSemanticDecorations(update.view, language);
        }
      }
    },
    { decorations: (v) => v.decorations },
  );
}

const lightIndentGuidesPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildIndentGuideDecorations(view, 4);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged) {
        this.decorations = buildIndentGuideDecorations(update.view, 4);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

/**
 * Returns language-aware CodeMirror extensions for VS Code Light+ mode
 * (indent guides at #D3D3D3 + Python/TS/Java/C++/HTML semantic highlighting).
 */
export function getLightPlusExtensions(language: string): Extension[] {
  return [lightIndentGuidesPlugin, createLightPlusSemanticPlugin(language)];
}

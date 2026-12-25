// Run with: npm test
// The words the page never uses, because a person new to computers may not know them. Every piece of text in src that can
// reach the screen is found with the TypeScript parser: JSX text, labels, titles, and the strings
// and templates the code builds. A word in a comment, a regular expression, an import, a class name
// or a fixed code, such as a tab's id, is not text on the screen, so it does not count.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const frontend = fileURLToPath(new URL('..', import.meta.url)).replace(/\\/g, '/');

// [pattern, what to say instead]
const BANNED = [
  [/\bdirector(y|ies)\b/i, 'folder'],
  [/\bextensions?\b/i, 'file type'],
  [/\bkinds?\b/i, 'file type'],
  [/\bcategor/i, 'rule'],
  [/\bscan/i, 'look through'],
  [/\banaly[sz]/i, 'look through'],
  [/\bpreview/i, 'plan, or review the plan'],
  [/\bdry run/i, 'plan'],
  [/\bsimulat/i, 'plan'],
  [/\borgani[sz]/i, 'move, or tidy'],
  [/\bprocess/i, 'move, or tidy'],
  [/\brevert/i, 'put back'],
  [/\broll(ed|s)? ?back/i, 'put back'],
  [/\bskipped\b/i, 'stay where they are'],
  [/\bignored\b/i, 'left alone'],
  [/\bexcluded\b/i, 'left alone'],
  [/\bgrouped\b/i, 'kept together'],
  [/\bsidecar/i, 'kept together'],
  [/\bcompanion/i, 'kept together'],
  [/\bback-? ?end/i, 'file service'],
  [/\bservers?\b/i, 'file service'],
  [/\bAPI\b/, 'file service'],
  [/\bduplicates?\b/i, 'exact copies (only the view is called Duplicates)'],
  [/\bhash/i, 'exact copies'],
  [/\borigin\b/i, 'from example.com'],
  [/\bsource URL/i, 'from example.com'],
  [/Zone\.Identifier/i, 'from example.com'],
  [/successfully/i, 'nothing: leave it out'],
  [/\boops\b/i, 'what happened, then what to do'],
  [/\bplease\b/i, 'nothing: leave it out'],
  [/\berror occurred/i, 'what happened, then what to do'],
  [/\bclick here/i, 'the name of the button'],
  [/\bunknown\b/i, 'what is known, such as "fits no rule"'],
  [/\bdeselect/i, 'Select none'],
  [/\bfailed to fetch/i, 'the file service is not running'],
  [/\bOther\//i, 'a rule name'],
];
// Fine in a sentence, but not as what a button says.
const BANNED_ON_BUTTONS = [[/\bsort\b/i, 'tidy'], [/\brestore\b/i, 'put back']];
const VIEW_NAME = 'Duplicates';

// Attributes that hold names, states or links, never words for people. aria-label and the few
// other aria attributes that are read out are not in this list.
const CODE_ATTRIBUTES = new Set([
  'className', 'id', 'key', 'type', 'role', 'htmlFor', 'name', 'style', 'href', 'ref', 'src', 'lang',
  'dir', 'target', 'rel', 'method', 'autoComplete', 'inputMode', 'tabIndex', 'accept', 'pattern',
]);
const SPOKEN_ARIA = new Set(['aria-label', 'aria-description', 'aria-valuetext', 'aria-roledescription', 'aria-placeholder']);
// Calls whose strings are ids, selectors, keys or log lines for the developer console.
const CODE_METHODS = new Set([
  'getElementById', 'querySelector', 'querySelectorAll', 'addEventListener', 'removeEventListener',
  'setAttribute', 'getAttribute', 'removeAttribute', 'hasAttribute', 'getItem', 'setItem', 'removeItem',
  'matchMedia', 'getPropertyValue', 'setProperty', 'invoke',
]);
const COMPARISONS = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.InKeyword,
]);
const PASS_THROUGH = new Set([
  ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.PlusToken,
]);

/** A type that lets only fixed strings in, such as 'tidy' | 'duplicates' | 'settings'. */
function onlyFixedStrings(type) {
  let fixed = false;
  for (const t of type.isUnion() ? type.types : [type]) {
    if (t.flags & ts.TypeFlags.StringLiteral) fixed = true;
    else if (t.flags & (ts.TypeFlags.String | ts.TypeFlags.TemplateLiteral | ts.TypeFlags.StringMapping
      | ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter)) return false;
    else if ((t.flags & ts.TypeFlags.Intersection) && t.types.some(x => x.flags & ts.TypeFlags.String)) return false;
  }
  return fixed;
}

/** The node that decides what a string is for: past brackets, "a || b", "c ? a : b" and templates. */
function contextOf(node) {
  let child = node;
  let parent = node.parent;
  while (
    ts.isParenthesizedExpression(parent) || ts.isAsExpression(parent) || ts.isSatisfiesExpression(parent)
    || ts.isNonNullExpression(parent) || ts.isTemplateSpan(parent) || ts.isTemplateExpression(parent)
    || ts.isJsxExpression(parent) || (ts.isConditionalExpression(parent) && parent.condition !== child)
    || (ts.isBinaryExpression(parent) && PASS_THROUGH.has(parent.operatorToken.kind))
  ) {
    child = parent;
    parent = parent.parent;
  }
  return { child, parent };
}

function isCodeCall(call) {
  const callee = call.expression.getText();
  if (/^console\./.test(callee) || /\.classList\./.test(callee) || callee === 'fetch') return true;
  const method = ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : callee;
  return CODE_METHODS.has(method);
}

function isCode(node, text, checker) {
  if (/^(\/|\.\.?\/|https?:\/\/)/.test(text)) return true;  // a path or an address
  const type = checker.getContextualType(node);
  if (type && onlyFixedStrings(type)) return true;
  const { child, parent } = contextOf(node);
  if (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent) || ts.isExternalModuleReference(parent)) return true;
  if (ts.isLiteralTypeNode(parent)) return true;
  if ((ts.isPropertyAssignment(parent) || ts.isPropertySignature(parent) || ts.isPropertyDeclaration(parent)
    || ts.isMethodDeclaration(parent) || ts.isEnumMember(parent)) && parent.name === child) return true;
  if (ts.isElementAccessExpression(parent) && parent.argumentExpression === child) return true;
  if (ts.isBinaryExpression(parent) && COMPARISONS.has(parent.operatorToken.kind)) return true;
  if (ts.isCaseClause(parent) && parent.expression === child) return true;
  if (ts.isJsxAttribute(parent)) {
    const name = parent.name.getText();
    const element = parent.parent.parent;  // attributes, then the element
    const intrinsic = /^[a-z]/.test(element.tagName.getText());
    return CODE_ATTRIBUTES.has(name) || name.startsWith('data-')
      || (name.startsWith('aria-') && !SPOKEN_ARIA.has(name)) || (intrinsic && name === 'value');
  }
  if ((ts.isCallExpression(parent) || ts.isNewExpression(parent)) && parent.arguments?.includes(child)) {
    return isCodeCall(parent);
  }
  return false;
}

function onButton(node) {
  for (let n = node.parent; n; n = n.parent) {
    if (ts.isJsxElement(n)) return n.openingElement.tagName.getText() === 'button';
    if (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) return n.tagName.getText() === 'button';
    if (ts.isFunctionLike(n)) return false;
  }
  return false;
}

/** Each text in the file that people can see or hear, with its line. A template's values are "{}". */
function screenTexts(sourceFile, checker) {
  const found = [];
  const add = (node, text) => {
    const line = sourceFile.getLineAndCharacterOfPosition(node.getStart()).line + 1;
    found.push({ text, line, button: onButton(node) });
  };
  const visit = node => {
    if (ts.isJsxText(node)) {
      const text = node.text.replace(/\s+/g, ' ').trim();
      if (text) add(node, text);
    } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (!isCode(node, node.text, checker)) add(node, node.text);
    } else if (ts.isTemplateExpression(node)) {
      const text = [node.head.text, ...node.templateSpans.map(s => s.literal.text)].join('{}');
      if (!isCode(node, text, checker)) add(node, text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}

/** The banned words in these texts, as "file:line "text" uses "word": say ... instead". */
function problems(file, texts) {
  const out = [];
  for (const { text, line, button } of texts) {
    if (text === VIEW_NAME) continue;
    for (const [pattern, instead] of [...BANNED, ...(button ? BANNED_ON_BUTTONS : [])]) {
      const m = pattern.exec(text);
      // The whole word, so the message says "Category" rather than the "Categor" the pattern matched
      const word = m && (/\s/.test(m[0]) ? m[0] : /^[\w/.-]*[\w/]/.exec(text.slice(m.index))[0]);
      if (m) out.push(`${file}:${line} "${text}" uses "${word}": say ${instead}`);
    }
  }
  return out;
}

// A made-up component that puts banned words where they count and where they do not. It is only
// in memory: the program reads it as if it were in src.
const PROBE = `${frontend}src/words-probe.tsx`;
const PROBE_TEXT = `
import { useState } from 'react';
type View = 'tidy' | 'duplicates';
export function Probe({ on }: { on: boolean }) {
  const [view, setView] = useState<View>('tidy');
  const hint = \`Organize \${view}\`;
  const typed: string = view;
  if (typed === 'scan') setView('duplicates');
  document.getElementById('scan-results');
  const pattern = /scan/;
  // Scan the directory: a comment
  return (
    <div className="scan" aria-label="Category list" aria-controls="scan-list" title={on ? 'Restore' : 'Done'}>
      Scan the directory
      <button>Restore</button>
      <button>Duplicates</button>
      <p>Restore the window size</p>
      <select aria-label="When a name is taken"><option value="Skip duplicates">Leave exact copies</option></select>
      {pattern.test(hint) && hint}
    </div>
  );
}
`;

// One program for all of src and the probe, typed as the build types it, so fixed codes are known.
const program = (() => {
  const parsed = ts.getParsedCommandLineOfConfigFile(`${frontend}tsconfig.app.json`, {}, {
    ...ts.sys, onUnRecoverableConfigFileDiagnostic: d => { throw new Error(ts.flattenDiagnosticMessageText(d.messageText, '\n')); },
  });
  const host = ts.createCompilerHost(parsed.options);
  const { getSourceFile, fileExists, readFile } = host;
  host.getSourceFile = (name, ...rest) =>
    (name === PROBE ? ts.createSourceFile(name, PROBE_TEXT, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
      : getSourceFile.call(host, name, ...rest));
  host.fileExists = name => name === PROBE || fileExists.call(host, name);
  host.readFile = name => (name === PROBE ? PROBE_TEXT : readFile.call(host, name));
  return ts.createProgram([...parsed.fileNames, PROBE], parsed.options, host);
})();
const checker = program.getTypeChecker();
const srcFiles = program.getSourceFiles().filter(f => f.fileName.startsWith(`${frontend}src/`) && f.fileName !== PROBE);

test('the word check finds banned words on screen, and only there', () => {
  const found = problems('probe', screenTexts(program.getSourceFile(PROBE), checker))
    .map(p => p.replace(/^probe:\d+ /, ''));
  assert.deepEqual(found.sort(), [
    '"Category list" uses "Category": say rule',
    '"Organize {}" uses "Organize": say move, or tidy',
    '"Restore" uses "Restore": say put back',
    '"Scan the directory" uses "Scan": say look through',
    '"Scan the directory" uses "directory": say folder',
  ]);
});

test('the word check reads every file of src', () => {
  const onDisk = readdirSync(`${frontend}src`, { recursive: true })
    .map(name => `src/${name.replace(/\\/g, '/')}`).filter(name => /\.tsx?$/.test(name)).sort();
  assert.ok(onDisk.length > 20, 'src has its files');
  assert.deepEqual(srcFiles.map(f => f.fileName.slice(frontend.length)).sort(), onDisk);
});

test('no banned word is on the screen', () => {
  const found = srcFiles.flatMap(f => problems(f.fileName.slice(frontend.length), screenTexts(f, checker)));
  assert.deepEqual(found, []);
});

test('the page shell has no banned word either', () => {
  const html = readFileSync(`${frontend}index.html`, 'utf8')
    .replace(/<!--[\s\S]*?-->/g, ' ').replace(/<script\b[\s\S]*?<\/script>/g, ' ');
  const texts = [...html.replace(/<[^>]+>/g, ' ').split(/\s{2,}/), ...[...html.matchAll(/content="([^"]*)"/g)].map(m => m[1])]
    .map(t => t.trim()).filter(Boolean).map(text => ({ text, line: 0, button: false }));
  assert.deepEqual(problems('index.html', texts), []);
});

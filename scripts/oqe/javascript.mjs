import ts from 'typescript';
import { issue } from './core.mjs';

export const rules = ['OQE-JS-CLONE-100','OQE-JS-FACTORY-SCOPE'];
const normalized = node => {
  if (node.kind === ts.SyntaxKind.StringLiteral) return '$STRING';
  if ([ts.SyntaxKind.NumericLiteral,ts.SyntaxKind.BigIntLiteral].includes(node.kind)) return '$NUMBER';
  return null;
};
function astTokens(source) {
  const tokens = [];
  const visit = node => {
    const kids = node.getChildren(source);
    if (kids.length) { kids.forEach(visit); return; }
    if (node.kind === ts.SyntaxKind.EndOfFileToken) return;
    tokens.push({ value: normalized(node) ?? node.getText(source), line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 });
  };
  visit(source);
  return tokens;
}
function cloneIssues(path, source) {
  const tokens = astTokens(source), width = 100, seen = new Map(), results = [];
  for (let i = 0; i + width <= tokens.length; i++) {
    if (tokens[i + width - 1].line - tokens[i].line < 9) continue;
    const key = tokens.slice(i, i + width).map(t => t.value).join('\0');
    const previous = seen.get(key) ?? [];
    for (const a of previous) {
      if (i-a < width) continue;
      let size=width;
      while (i+size<tokens.length && a+size<i && tokens[a+size].value===tokens[i+size].value) size++;
      const first={line:tokens[a].line,endLine:tokens[a+size-1].line};
      const second={line:tokens[i].line,endLine:tokens[i+size-1].line};
      if (!results.some(row=>row.line<=first.line&&row.endLine>=first.endLine&&row.related[0].line<=second.line&&row.related[0].endLine>=second.endLine)) {
        results.push(issue({rule:rules[0],path,...first,severity:'MAJOR',message:`${size} normalized tokens duplicated within the file`,identity:tokens.slice(a,a+size).map(t=>t.value).join('\0'),related:[second]}));
      }
    }
    previous.push(i); seen.set(key,previous);
  }
  return results;
}
function factoryIssues(path, source, checker) {
  const results=[];
  for (const root of source.statements.filter(ts.isFunctionDeclaration)) {
    if (!root.name || !root.body || !/^create[A-Z]/u.test(root.name.text)) continue;
    const functions=root.body.statements.filter(node=>ts.isFunctionDeclaration(node)&&node.name&&node.body);
    const captures=new Map();
    for (const child of functions) {
      const refs=new Set();
      const visit=node=>{
        if(ts.isIdentifier(node)) for(const declaration of checker.getSymbolAtLocation(node)?.declarations??[]) {
          if(declaration.getSourceFile()===source && declaration.pos>=root.pos && declaration.end<=root.end && !(declaration.pos>=child.pos&&declaration.end<=child.end)) refs.add(node.text);
        }
        ts.forEachChild(node,visit);
      };
      visit(child); captures.set(child.name.text,refs);
    }
    // Only immediately capture-free functions are issues; dependent functions are
    // reported as follow-on candidates in the same receipt, to avoid repair loops.
    const movable=new Set(); let progressed=true;
    while(progressed){progressed=false;for(const [name,refs] of captures){if(!movable.has(name)&&[...refs].every(ref=>movable.has(ref))){movable.add(name);progressed=true;}}}
    for(const child of functions.filter(node=>movable.has(node.name.text))) {
      const line=source.getLineAndCharacterOfPosition(child.getStart(source)).line+1;
      const endLine=source.getLineAndCharacterOfPosition(child.end).line+1;
      results.push(issue({rule:rules[1],path,line,endLine,severity:'MAJOR',message:`${child.name.text} can move to module scope; factory captures: ${[...captures.get(child.name.text)].join(', ')||'none'}`,identity:`${root.name.text}:${child.name.text}`}));
    }
  }
  return results;
}
export function analyzeJavaScript(path, text) {
  const options={allowJs:true,noResolve:true,noLib:true,checkJs:false,target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.NodeNext};
  const source=ts.createSourceFile(path,text,ts.ScriptTarget.Latest,true);
  const host={...ts.createCompilerHost(options),getSourceFile:name=>name===path?source:undefined,readFile:name=>name===path?text:undefined,fileExists:name=>name===path};
  const program=ts.createProgram([path],options,host);
  const diagnostics=program.getSyntacticDiagnostics(source);
  if(diagnostics.length)throw Error(`OQE_SOURCE_PARSE_ERROR ${path}: ${diagnostics.map(d=>ts.flattenDiagnosticMessageText(d.messageText,' ')).join('; ')}`);
  return [...cloneIssues(path,source),...factoryIssues(path,source,program.getTypeChecker())];
}

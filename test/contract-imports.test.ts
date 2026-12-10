import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as abletonosc from '../src/shared/abletonosc.ts';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const SHARED_ABLETONOSC = resolve(REPO_ROOT, 'src/shared/abletonosc.ts');

// Exported names a source file imports from a target module (named imports or namespace property reads).
function importedNamesFrom(filePath: string, targetFile: string): Set<string> {
  const source = ts.createSourceFile(filePath, readFileSync(filePath, 'utf8'), ts.ScriptTarget.Latest, true);
  const names = new Set<string>();
  const namespaces = new Set<string>();

  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const specifier = statement.moduleSpecifier.text;
    if (!specifier.startsWith('.')) continue;
    if (resolve(dirname(filePath), specifier) !== targetFile) continue;

    const bindings = statement.importClause?.namedBindings;
    if (!bindings) continue;
    if (ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        names.add((element.propertyName ?? element.name).text);
      }
    } else if (ts.isNamespaceImport(bindings)) {
      namespaces.add(bindings.name.text);
    }
  }

  if (namespaces.size > 0) {
    const visit = (node: ts.Node) => {
      if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && namespaces.has(node.expression.text)) {
        names.add(node.name.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  return names;
}

describe('shared AbletonOSC landing constants', () => {
  it('exports LANDING_TOLERANCE_BEATS as 1e-4 from src/shared/abletonosc', () => {
    expect(abletonosc.LANDING_TOLERANCE_BEATS).toBe(1e-4);
  });

  it('exports COUNT_IN_LANDING_MS as 250 from src/shared/abletonosc', () => {
    expect(abletonosc.COUNT_IN_LANDING_MS).toBe(250);
  });

  it('reads LANDING_TOLERANCE_BEATS and COUNT_IN_LANDING_MS from src/shared/abletonosc in the playback controller', () => {
    const imported = importedNamesFrom(resolve(REPO_ROOT, 'src/server/playback-controller.ts'), SHARED_ABLETONOSC);
    expect([...imported]).toEqual(expect.arrayContaining(['LANDING_TOLERANCE_BEATS', 'COUNT_IN_LANDING_MS']));
  });

  it('reads LANDING_TOLERANCE_BEATS and COUNT_IN_LANDING_MS from src/shared/abletonosc in the contract check', () => {
    const imported = importedNamesFrom(resolve(REPO_ROOT, 'src/contract/run.ts'), SHARED_ABLETONOSC);
    expect([...imported]).toEqual(expect.arrayContaining(['LANDING_TOLERANCE_BEATS', 'COUNT_IN_LANDING_MS']));
  });
});

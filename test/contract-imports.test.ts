import { readdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import * as abletonosc from '../src/shared/abletonosc.ts';

// Shared AbletonOSC landing constants and the contract check's import boundary against src/server.

const REPO_ROOT = resolve(import.meta.dirname, '..');
const CONTRACT_DIR = resolve(REPO_ROOT, 'src/contract');
const SERVER_DIR = resolve(REPO_ROOT, 'src/server');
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

// Every module specifier a TypeScript file imports, re-exports, dynamically imports, or references by import type.
function moduleSpecifiers(filePath: string): string[] {
  const source = ts.createSourceFile(filePath, readFileSync(filePath, 'utf8'), ts.ScriptTarget.Latest, true);
  const specifiers: string[] = [];

  const visit = (node: ts.Node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      specifiers.push(node.moduleSpecifier.text);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      specifiers.push(node.arguments[0].text);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      specifiers.push(node.argument.literal.text);
    } else if (ts.isExternalModuleReference(node) && ts.isStringLiteral(node.expression)) {
      specifiers.push(node.expression.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  return specifiers;
}

function isInside(dir: string, target: string): boolean {
  const rel = relative(dir, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

function tsFilesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
    .map((entry) => join(entry.parentPath, entry.name));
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

describe('src/contract import boundary', () => {
  it('imports nothing from src/server', () => {
    const files = tsFilesUnder(CONTRACT_DIR);
    expect(files.length).toBeGreaterThan(0);

    const serverImports = files.flatMap((file) =>
      moduleSpecifiers(file)
        .filter((specifier) => specifier.startsWith('.') && isInside(SERVER_DIR, resolve(dirname(file), specifier)))
        .map((specifier) => ({ file: relative(REPO_ROOT, file), specifier })),
    );

    expect(serverImports).toEqual([]);
  });
});

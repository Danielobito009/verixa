import * as ts from "typescript";

const LEVELS = new Set(["trace", "debug", "info", "warn", "error", "fatal"]);

/** `log`, `logger`, `dbLogger`, `auditLog`: how every logger in the repository is named. */
const LOGGER_NAME = /^(?:log|logger)$|(?:Log|Logger)$/;

export interface LogCallProblem {
  readonly line: number;
  readonly problem: string;
}

/**
 * Log calls in a source file whose field names are not allowed, or cannot be read from the source.
 * Works on syntax alone, so it needs no build and accepts code samples.
 */
export function findLogCallProblems(
  source: string,
  isAllowed: (field: string) => boolean,
): LogCallProblem[] {
  const file = ts.createSourceFile("source.ts", source, ts.ScriptTarget.Latest, true);
  const problems: LogCallProblem[] = [];

  function report(node: ts.Node, problem: string): void {
    const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
    problems.push({ line: line + 1, problem });
  }

  function checkFields(fields: ts.Expression): void {
    if (ts.isStringLiteralLike(fields) || ts.isTemplateExpression(fields)) return;
    // `log.error(error)`: pino serializes an error under `err` itself.
    if (ts.isIdentifier(fields) && /^err(?:or)?$/.test(fields.text)) return;
    if (!ts.isObjectLiteralExpression(fields)) {
      report(fields, "fields are not written as an object literal");
      return;
    }
    for (const property of fields.properties) {
      const name = property.name;
      if (name === undefined || ts.isComputedPropertyName(name)) {
        report(property, "field name is hidden by a spread or computed key");
      } else if (!isAllowed(name.text)) {
        report(property, `"${name.text}" is not in the log field taxonomy`);
      }
    }
  }

  function visit(node: ts.Node): void {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const { expression: receiver, name: method } = node.expression;
      const receiverName = ts.isPropertyAccessExpression(receiver) ? receiver.name : receiver;
      const fields = node.arguments[0];
      if (
        fields !== undefined &&
        LEVELS.has(method.text) &&
        ts.isIdentifier(receiverName) &&
        LOGGER_NAME.test(receiverName.text)
      ) {
        checkFields(fields);
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(file);
  return problems;
}

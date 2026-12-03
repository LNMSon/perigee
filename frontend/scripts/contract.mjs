// Generate the closed JSON wire contract from the actual TS compiler types.
// Only JSON-serializable types used by the versioned bundle are supported.
import ts from "typescript";
import { fileURLToPath } from "node:url";
import { readFileSync, writeFileSync } from "node:fs";
const input = fileURLToPath(
  new URL("../src/types/perigee.ts", import.meta.url),
);
const output = new URL("../src/types/contract.json", import.meta.url);
const program = ts.createProgram([input], {
  strict: true,
  target: ts.ScriptTarget.ES2022,
});
const checker = program.getTypeChecker(),
  file = program.getSourceFile(input),
  F = ts.TypeFlags;
function schema(t) {
  if (t.flags & F.Boolean) return { type: "boolean" };
  if (t.isUnion()) {
    const choices = t.types.filter((v) => !(v.flags & F.Undefined)).map(schema);
    if (choices.length === 1) return choices[0];
    if (choices.every((v) => "const" in v))
      return { enum: choices.map((v) => v.const) };
    return { anyOf: choices };
  }
  if (t.isLiteral()) return { const: t.value };
  if (t.flags & F.BooleanLiteral) return { const: t.intrinsicName === "true" };
  for (const [f, name] of [
    [F.Null, "null"],
    [F.String, "string"],
    [F.Number, "number"],
  ])
    if (t.flags & f) return { type: name };
  if (checker.isTupleType(t)) {
    const items = checker.getTypeArguments(t).map(schema);
    return {
      type: "array",
      minItems: items.length,
      maxItems: items.length,
      items,
    };
  }
  if (checker.isArrayType(t))
    return { type: "array", items: schema(checker.getTypeArguments(t)[0]) };
  if (t.flags & F.Object) {
    const properties = {},
      required = [];
    for (const p of checker.getPropertiesOfType(t)) {
      properties[p.name] = schema(checker.getTypeOfSymbolAtLocation(p, file));
      if (!(p.flags & ts.SymbolFlags.Optional)) required.push(p.name);
    }
    if (!Object.keys(properties).length)
      throw Error("Unrepresentable type: " + checker.typeToString(t));
    return {
      type: "object",
      properties,
      required,
      additionalProperties: false,
    };
  }
  throw Error("Unsupported wire type: " + checker.typeToString(t));
}
const exports = checker.getExportsOfModule(checker.getSymbolAtLocation(file));
const root = (name) =>
  schema(checker.getDeclaredTypeOfSymbol(exports.find((s) => s.name === name)));
const text =
  JSON.stringify(
    { Manifest: root("Manifest"), BundleFiles: root("PublicationFiles") },
    null,
    2,
  ) + "\n";
if (process.argv.includes("--write")) writeFileSync(output, text);
else if (readFileSync(output, "utf8") !== text)
  throw Error("Wire contract drift. Run node scripts/contract.mjs --write.");

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  issuePosition,
  scriptDomain,
  tsStringContext,
  yamlContext,
  yamlDomains,
} from "../out/core.js";

test("yamlContext completes devicePath values", () => {
  const ctx = yamlContext('      devicePath: "Device.WiFi.SS');
  assert.deepEqual(ctx, { kind: "parameter", prefix: "Device.WiFi.SS" });
});

test("yamlContext completes canonical values", () => {
  const ctx = yamlContext('    - canonical: "canonical.mgmt.conn');
  assert.deepEqual(ctx, { kind: "canonical", prefix: "canonical.mgmt.conn" });
});

test("yamlContext ignores other keys", () => {
  assert.equal(yamlContext('  name: "Device.WiFi.SSID'), null);
});

test("tsStringContext completes inside an open string literal", () => {
  const ctx = tsStringContext('const v = device.get("Device.WiFi.Radio.1.Chan');
  assert.deepEqual(ctx, { kind: "parameter", prefix: "Device.WiFi.Radio.1.Chan" });
});

test("tsStringContext is silent outside strings and in closed ones", () => {
  assert.equal(tsStringContext("const v = Device.WiFi"), null);
  assert.equal(tsStringContext('const v = device.get("Device.WiFi.SSID")'), null);
});

test("tsStringContext completes canonical names", () => {
  const ctx = tsStringContext("device.set('canonical.mgmt.");
  assert.deepEqual(ctx, { kind: "canonical", prefix: "canonical.mgmt." });
});

const KINDS = [
  { kind: "MappingProfile", apiVersion: "mapping.herder.io/v1alpha1", domain: "mapping", schema: "mappingprofile.schema.json" },
  { kind: "TelemetryProfile", apiVersion: "telemetry.herder.io/v1alpha1", domain: "telemetry", schema: "telemetryprofile.schema.json" },
  { kind: "EnrichmentRule", apiVersion: "telemetry.herder.io/v1alpha1", domain: "telemetry_enrichment", schema: "enrichmentrule.schema.json" },
];

test("yamlDomains routes by apiVersion and kind, not apiVersion alone", () => {
  const buffer = [
    "apiVersion: telemetry.herder.io/v1alpha1",
    "kind: EnrichmentRule",
    "---",
    "apiVersion: telemetry.herder.io/v1alpha1",
    "kind: TelemetryProfile",
  ].join("\n");
  assert.deepEqual(yamlDomains(buffer, KINDS), ["telemetry_enrichment", "telemetry"]);
});

test("yamlDomains routes a multi-document mixed-kind buffer to each domain once", () => {
  const buffer = [
    "apiVersion: mapping.herder.io/v1alpha1",
    "kind: MappingProfile",
    "---",
    "apiVersion: telemetry.herder.io/v1alpha1",
    "kind: TelemetryProfile",
    "---",
    "apiVersion: telemetry.herder.io/v1alpha1",
    "kind: TelemetryProfile",
  ].join("\n");
  assert.deepEqual(yamlDomains(buffer, KINDS), ["mapping", "telemetry"]);
});

test("yamlDomains is empty for a non-Herder yaml", () => {
  assert.deepEqual(yamlDomains("services:\n  web:\n    image: nginx\n", KINDS), []);
});

test("scriptDomain routes by glob, first match wins, default provisioning", () => {
  const map = { "**/actions/**": "actions", "**/topology/**": "telemetry_enrichment" };
  assert.equal(scriptDomain("platform/actions/ping.ts", map), "actions");
  assert.equal(scriptDomain("platform/topology/easymesh.ts", map), "telemetry_enrichment");
  assert.equal(scriptDomain("platform/provisioning/boot.ts", map), "provisioning");
});

test("issuePosition prefers structured position, falls back to the message", () => {
  assert.deepEqual(
    issuePosition({ scope: "current_file", file: "a.ts", message: "x", line: 4, column: 2 }),
    { line: 4, column: 2 },
  );
  assert.deepEqual(
    issuePosition({
      scope: "current_file",
      file: "a.ts",
      message: "[TYPESCRIPT_TYPE_ERROR] TS2322 (1:7): Type 'string' is not assignable to type 'number'.",
      line: null,
      column: null,
    }),
    { line: 1, column: 7 },
  );
  assert.deepEqual(
    issuePosition({ scope: "bundle", file: "b.yaml", message: "duplicate name", line: null, column: null }),
    { line: 1, column: 1 },
  );
});

test("yamlContext completes the envelope keys", () => {
  assert.deepEqual(yamlContext("kind: Telem"), { kind: "resourceKind", prefix: "Telem" });
  assert.deepEqual(yamlContext("kind: "), { kind: "resourceKind", prefix: "" });
  assert.deepEqual(yamlContext("apiVersion: telemetry.her"), { kind: "apiVersion", prefix: "telemetry.her" });
  assert.equal(yamlContext("  kind: Telem"), null); // envelope keys are top-level only
});

test("issuePosition parses yaml parse-error line numbers", () => {
  assert.deepEqual(
    issuePosition({ scope: "current_file", file: "a.yaml", message: "doc 0: yaml: yaml: line 8: found unexpected end of stream", line: null, column: null }),
    { line: 8, column: 1 },
  );
});

test("wildcard prefixes query a representative instance and label as typed", async () => {
  const { wildcardQueryPrefix, templatedLabel } = await import("../out/core.js");
  const typed = "InternetGatewayDevice.WANDevice.{i}.WANCommon";
  const q = wildcardQueryPrefix(typed);
  assert.equal(q, "InternetGatewayDevice.WANDevice.1.WANCommon");
  assert.equal(
    templatedLabel(typed, q, "InternetGatewayDevice.WANDevice.1.WANCommonInterfaceConfig.TotalBytesSent"),
    "InternetGatewayDevice.WANDevice.{i}.WANCommonInterfaceConfig.TotalBytesSent",
  );
});

test("yaml path keys complete from the first character", () => {
  assert.deepEqual(yamlContext('    - path: "'), { kind: "parameter", prefix: "" });
  assert.deepEqual(yamlContext('      devicePath: "Int'), { kind: "parameter", prefix: "Int" });
});

test("decode errors anchor relative to the doc's spec block", async () => {
  const { decodeErrorLine } = await import("../out/core.js");
  const buf = [
    "apiVersion: telemetry.herder.io/v1alpha1",
    "kind: TelemetryProfile",
    "metadata:",
    "  name: router-deviceinfo",
    "spec:",
    "  priority: 50",
    "  parameters:",
    "    - name: wan_ip",
    "      path: X",
  ].join("\n");
  const msg = 'doc 0: TelemetryProfile "router-deviceinfo" decode error: yaml: unmarshal errors:\n  line 3: field name not found in type telemetry.ProfileParameter';
  assert.equal(decodeErrorLine(buf, msg), 8);
  assert.equal(decodeErrorLine(buf, "doc 0: yaml: line 8: found unexpected end of stream"), null);
});

// Numbering as the live validator reports it: a leading comment block
// before the first `---` is not a document, a comment-only document
// between separators is.
test("yamlDocuments numbers documents the way the validator does", async () => {
  const { yamlDocuments } = await import("../out/core.js");
  const lead = ["# header", "---", "a: 1", "---", "b: 2"].join("\n");
  assert.deepEqual(yamlDocuments(lead).map((d) => d.firstLine), [2, 4]);
  const mid = ["a: 1", "---", "# only a comment", "---", "b: 2"].join("\n");
  assert.deepEqual(yamlDocuments(mid).map((d) => d.firstLine), [0, 2, 4]);
  assert.equal(yamlDocuments("# just a comment").length, 1);
});

test("decode errors anchor in the right document after a leading separator", async () => {
  const { decodeErrorLine } = await import("../out/core.js");
  const buf = [
    "# header comment only",
    "---",
    "apiVersion: telemetry.herder.io/v1alpha1",
    "kind: TelemetryProfile",
    "metadata:",
    "  name: t-one",
    "spec:",
    "  priority: 10",
    "---",
    "apiVersion: telemetry.herder.io/v1alpha1",
    "kind: TelemetryProfile",
    "metadata:",
    "  name: t-two",
    "spec:",
    "  priority: 10",
    "  bogusField: 1",
  ].join("\n");
  const msg = 'doc 1: TelemetryProfile "t-two" decode error: yaml: unmarshal errors:\n  line 2: field bogusField not found in type telemetry.ProfileConfig';
  assert.equal(decodeErrorLine(buf, msg), 16);
});

test("issuesForDomain drops another domain's undeclared documents only", async () => {
  const { documentDomains, issuesForDomain } = await import("../out/core.js");
  const buffer = [
    "apiVersion: mapping.herder.io/v1alpha1",
    "kind: MappingProfile",
    "---",
    "apiVersion: telemetry.herder.io/v1alpha1",
    "kind: TelemetryProfile",
  ].join("\n");
  const domains = documentDomains(buffer, KINDS);
  assert.deepEqual(domains, ["mapping", "telemetry"]);
  const issue = (message, scope = "current_file") => ({ scope, file: "a.yaml", message, line: null, column: null });
  const fromMappingCall = [
    issue("doc 1: kind TelemetryProfile belongs to domain telemetry, which this source does not declare"),
    issue('doc 0: MappingProfile "x" validation: priority must be set'),
    issue("doc 1: something", "other_file"),
    issue("bundle-level problem"),
  ];
  assert.deepEqual(
    issuesForDomain(fromMappingCall, "mapping", domains).map((i) => i.message),
    ['doc 0: MappingProfile "x" validation: priority must be set', "doc 1: something", "bundle-level problem"],
  );
});

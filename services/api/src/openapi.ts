import { v1 } from "@blackbox/shared";
import { z } from "zod";

type Schema = z.ZodType;
interface Operation {
  method: "get" | "post" | "delete";
  path: string;
  tag: string;
  summary: string;
  /** False for the few routes that work without a session. */
  auth?: boolean;
  query?: Schema;
  body?: Schema;
  response?: Schema;
  status?: number;
}

const json = (schema: Schema) =>
  z.toJSONSchema(schema, { target: "draft-2020-12", io: "output", unrepresentable: "any" });

const idParam = {
  name: "id",
  in: "path",
  required: true,
  schema: { type: "string", pattern: "^[0-9a-f]{24}$" },
};

const FeedbackBody = v1.FeedbackRequestSchema;
const OPERATIONS: Operation[] = [
  {
    method: "post",
    path: "/auth/signup",
    tag: "Auth",
    summary: "Create an account and sign in",
    auth: false,
    body: v1.SignupRequestSchema,
    response: v1.UserSchema,
    status: 201,
  },
  {
    method: "post",
    path: "/auth/login",
    tag: "Auth",
    summary: "Sign in (5 tries per 15 minutes per email and IP)",
    auth: false,
    body: v1.LoginRequestSchema,
    response: v1.UserSchema,
  },
  { method: "post", path: "/auth/logout", tag: "Auth", summary: "Sign out", auth: false, status: 204 },
  {
    method: "post",
    path: "/auth/password",
    tag: "Auth",
    summary: "Change your password",
    body: v1.ChangePasswordRequestSchema,
    status: 204,
  },
  { method: "get", path: "/auth/me", tag: "Auth", summary: "The signed-in user", response: v1.UserSchema },
  {
    method: "get",
    path: "/servers",
    tag: "Servers",
    summary: "Your servers with status and latest metrics",
    response: z.object({ servers: z.array(v1.ServerSummarySchema) }),
  },
  {
    method: "post",
    path: "/servers",
    tag: "Servers",
    summary: "Add a server; returns the one-time install command",
    body: v1.CreateServerRequestSchema,
    response: v1.CreateServerResponseSchema,
    status: 201,
  },
  {
    method: "get",
    path: "/servers/{id}",
    tag: "Servers",
    summary: "One server with its discovered inventory",
    response: v1.ServerDetailSchema,
  },
  {
    method: "delete",
    path: "/servers/{id}",
    tag: "Servers",
    summary: "Delete a server and all its data",
    status: 204,
  },
  {
    method: "post",
    path: "/servers/{id}/rotate-key",
    tag: "Servers",
    summary: "Revoke the agent's key and issue a new install command",
    response: z.object({ enrollment: v1.EnrollmentSchema }),
  },
  {
    method: "get",
    path: "/servers/{id}/metrics",
    tag: "Data",
    summary: "Metrics in time buckets (at most 600 points)",
    query: v1.MetricsQuerySchema,
    response: v1.MetricsResponseSchema,
  },
  {
    method: "get",
    path: "/servers/{id}/logs",
    tag: "Data",
    summary: "Log lines, newest first, cursor pagination",
    query: v1.LogsQuerySchema,
    response: v1.LogsResponseSchema,
  },
  {
    method: "get",
    path: "/servers/{id}/log-sources",
    tag: "Data",
    summary: "Log sources for the filter dropdown",
    response: v1.LogSourcesResponseSchema,
  },
  {
    method: "get",
    path: "/servers/{id}/incidents",
    tag: "Incidents",
    summary: "A server's incidents",
    query: v1.IncidentsQuerySchema,
    response: v1.IncidentsResponseSchema,
  },
  {
    method: "get",
    path: "/incidents",
    tag: "Incidents",
    summary: "Incidents across all your servers",
    query: v1.IncidentsQuerySchema,
    response: v1.AllIncidentsResponseSchema,
  },
  {
    method: "get",
    path: "/incidents/{id}",
    tag: "Incidents",
    summary: "Incident with its report and evidence",
    response: v1.IncidentDetailSchema,
  },
  {
    method: "get",
    path: "/incidents/{id}/replay",
    tag: "Incidents",
    summary: "Data for the 10-minute replay",
    response: v1.ReplaySchema,
  },
  {
    method: "post",
    path: "/incidents/{id}/resolve",
    tag: "Incidents",
    summary: "Mark an incident resolved",
    response: z.object({ incident: v1.IncidentSchema }),
  },
  {
    method: "post",
    path: "/incidents/{id}/feedback",
    tag: "Incidents",
    summary: "Was the report helpful?",
    body: FeedbackBody,
    response: z.object({ report: v1.ReportSchema }),
  },
  {
    method: "get",
    path: "/alert-channels",
    tag: "Alerts",
    summary: "Your alert channels (targets are masked)",
    response: z.object({ channels: z.array(v1.AlertChannelSchema) }),
  },
  {
    method: "post",
    path: "/alert-channels",
    tag: "Alerts",
    summary: "Add a channel; the target is stored encrypted",
    body: v1.CreateAlertChannelRequestSchema,
    response: z.object({ channel: v1.AlertChannelSchema }),
    status: 201,
  },
  { method: "delete", path: "/alert-channels/{id}", tag: "Alerts", summary: "Remove a channel", status: 204 },
  {
    method: "post",
    path: "/alert-channels/{id}/test",
    tag: "Alerts",
    summary: "Queue a test message",
    response: z.object({ queued: z.boolean() }),
    status: 202,
  },
];

function queryParameters(schema: Schema) {
  const js = json(schema) as { properties?: Record<string, unknown>; required?: string[] };
  return Object.entries(js.properties ?? {}).map(([name, s]) => ({
    name,
    in: "query",
    required: js.required?.includes(name) ?? false,
    schema: s,
  }));
}

/** The OpenAPI 3.1 document, built from the same Zod schemas the routes validate with. */
export function buildOpenApi(appName: string, version: string): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const op of OPERATIONS) {
    const status = String(op.status ?? 200);
    const parameters = [
      ...(op.path.includes("{id}") ? [idParam] : []),
      ...(op.query ? queryParameters(op.query) : []),
    ];
    (paths[`/api${op.path}`] ??= {})[op.method] = {
      tags: [op.tag],
      summary: op.summary,
      ...(parameters.length ? { parameters } : {}),
      ...(op.body
        ? { requestBody: { required: true, content: { "application/json": { schema: json(op.body) } } } }
        : {}),
      ...(op.auth === false ? { security: [] } : {}),
      responses: {
        [status]: op.response
          ? { description: "OK", content: { "application/json": { schema: json(op.response) } } }
          : { description: "OK" },
        default: {
          description: "Error",
          content: { "application/json": { schema: json(v1.ErrorBodySchema) } },
        },
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: { title: `${appName} API`, version },
    servers: [{ url: "/" }],
    security: [{ session: [] }],
    components: { securitySchemes: { session: { type: "apiKey", in: "cookie", name: "bb_session" } } },
    paths,
  };
}

/** A dependency-free page listing the endpoints, so the docs work offline in development. */
export function renderDocsPage(spec: ReturnType<typeof buildOpenApi>, appName: string): string {
  const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const rows = Object.entries(
    spec.paths as Record<string, Record<string, { summary: string; tags: string[] }>>,
  )
    .flatMap(([path, methods]) =>
      Object.entries(methods).map(
        ([method, op]) =>
          `<tr><td>${op.tags[0]}</td><td><b>${method.toUpperCase()}</b></td><td><code>${escape(path)}</code></td><td>${escape(op.summary)}</td></tr>`,
      ),
    )
    .join("");
  return `<!doctype html><meta charset="utf-8"><title>${escape(appName)} API</title>
<style>body{font:15px system-ui;margin:2rem auto;max-width:60rem;padding:0 1rem}td,th{padding:.35rem .6rem;border-bottom:1px solid #ddd;text-align:left}</style>
<h1>${escape(appName)} API</h1>
<p>Development only. The machine-readable spec is at <a href="/api/openapi.json">/api/openapi.json</a>; import it into any OpenAPI viewer for schemas.</p>
<table><tr><th>Area</th><th>Method</th><th>Path</th><th>What it does</th></tr>${rows}</table>`;
}

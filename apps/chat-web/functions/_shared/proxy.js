const normalizeOrigin = (value) => {
  const candidate = typeof value === "string" ? value.trim() : "";
  return candidate ? candidate.replace(/\/+$/g, "") : "";
};

const normalizeProjectId = (value) => {
  const candidate = typeof value === "string" ? value.trim() : "";
  return candidate || "";
};

const ALLOWED_REQUEST_HEADERS = new Set([
  "accept",
  "cache-control",
  "content-type",
  "last-event-id",
]);

const DEFAULT_ALLOWED_ORIGINS = new Set([
  "http://localhost:5173",
  "https://dev.rate2cash.com",
  "https://rate2cash.com",
  "https://www.rate2cash.com",
]);

const normalizeAllowedOrigins = (value) => {
  const candidate = typeof value === "string" ? value.trim() : "";
  if (!candidate) {
    return DEFAULT_ALLOWED_ORIGINS;
  }

  const nextOrigins = new Set(
    candidate
      .split(",")
      .map((origin) => normalizeOrigin(origin))
      .filter(Boolean),
  );

  return nextOrigins.size > 0 ? nextOrigins : DEFAULT_ALLOWED_ORIGINS;
};

const getAllowedOrigin = (request, env) => {
  const requestOrigin = normalizeOrigin(request.headers.get("origin"));
  if (!requestOrigin) {
    return "";
  }

  const allowedOrigins = normalizeAllowedOrigins(env.WEBCHAT_ALLOWED_ORIGINS);
  return allowedOrigins.has(requestOrigin) ? requestOrigin : "";
};

export const buildCorsHeaders = (request, env) => {
  const allowedOrigin = getAllowedOrigin(request, env);
  const headers = new Headers({
    "access-control-allow-headers":
      "content-type, authorization, accept, cache-control, last-event-id",
    "access-control-allow-methods": "GET,POST,OPTIONS",
    vary: "origin",
  });

  if (allowedOrigin) {
    headers.set("access-control-allow-origin", allowedOrigin);
  }

  return headers;
};

export const getProxyOrigin = (env) => {
  const origin = normalizeOrigin(env.WEBCHAT_PROXY_ORIGIN);
  if (!origin) {
    throw new Error("WEBCHAT_PROXY_ORIGIN is not configured");
  }

  return origin;
};

export const buildProxyUrl = (request, env, pathname) => {
  const incomingUrl = new URL(request.url);
  const targetUrl = new URL(pathname, `${getProxyOrigin(env)}/`);
  targetUrl.search = incomingUrl.search;
  const fixedProjectId = normalizeProjectId(env.WEBCHAT_FIXED_PROJECT_ID);
  if (fixedProjectId) {
    targetUrl.searchParams.set("projectId", fixedProjectId);
  }
  return targetUrl;
};

const filterForwardHeaders = (headers) => {
  const filteredHeaders = new Headers();

  headers.forEach((value, key) => {
    const normalizedKey = key.toLowerCase();
    if (ALLOWED_REQUEST_HEADERS.has(normalizedKey)) {
      filteredHeaders.set(normalizedKey, value);
    }
  });

  return filteredHeaders;
};

const sanitizeJsonBody = (body, env) => {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return body;
  }

  const nextBody = { ...body };
  const fixedProjectId = normalizeProjectId(env.WEBCHAT_FIXED_PROJECT_ID);
  if (fixedProjectId) {
    nextBody.projectId = fixedProjectId;
  }

  return nextBody;
};

export const forwardRequest = async (request, targetUrl, env) => {
  const method = request.method.toUpperCase();
  const headers = filterForwardHeaders(request.headers);
  const init = {
    method,
    headers,
  };

  if (method !== "GET" && method !== "HEAD") {
    const contentType = (headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("application/json")) {
      const jsonBody = await request.clone().json().catch(() => null);
      init.body = JSON.stringify(sanitizeJsonBody(jsonBody, env));
      headers.set("content-type", "application/json");
    } else {
      init.body = await request.arrayBuffer();
    }
  }

  return fetch(new Request(targetUrl.toString(), init));
};

export const withCorsHeaders = (response, request, env) => {
  const nextHeaders = new Headers(response.headers);
  const corsHeaders = buildCorsHeaders(request, env);

  corsHeaders.forEach((value, key) => {
    nextHeaders.set(key, value);
  });

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: nextHeaders,
  });
};

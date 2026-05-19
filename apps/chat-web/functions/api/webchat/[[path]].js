import {
  buildCorsHeaders,
  buildProxyUrl,
  forwardRequest,
  withCorsHeaders,
} from "../../_shared/proxy";

const normalizePathParam = (value) => {
  if (Array.isArray(value)) {
    return value.join("/");
  }

  return value || "";
};

export async function onRequest(context) {
  try {
    if (context.request.method.toUpperCase() === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: buildCorsHeaders(context.request, context.env),
      });
    }

    const proxyPath = normalizePathParam(context.params.path);
    const targetUrl = buildProxyUrl(
      context.request,
      context.env,
      `/api/webchat/${proxyPath}`,
    );

    const upstreamResponse = await forwardRequest(
      context.request,
      targetUrl,
      context.env,
    );
    return withCorsHeaders(upstreamResponse, context.request, context.env);
  } catch (error) {
    return new Response(
      JSON.stringify({
        ok: false,
        error:
          error instanceof Error ? error.message : "webchat_proxy_failed",
      }),
      {
        status: 500,
        headers: {
          "content-type": "application/json; charset=utf-8",
          ...Object.fromEntries(buildCorsHeaders(context.request, context.env)),
        },
      },
    );
  }
}

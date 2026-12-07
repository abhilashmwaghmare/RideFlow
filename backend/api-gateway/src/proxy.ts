import type { Response } from 'express';
import type { GatewayRequest } from './auth';

export function buildTargetUrl(baseUrl: string, targetPrefix: string, subPathWithQuery: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const cleanPrefix = targetPrefix.replace(/\/+$/, '');
  const cleanSub = subPathWithQuery.startsWith('/') ? subPathWithQuery : `/${subPathWithQuery}`;
  return `${cleanBase}${cleanPrefix}${cleanSub === '/' ? '' : cleanSub}`;
}

export function createServiceProxy(baseUrl: string, targetPrefix: string) {
  return async (req: GatewayRequest, res: Response): Promise<void> => {
    const targetUrl = buildTargetUrl(baseUrl, targetPrefix, req.url);
    const headers: Record<string, string> = {
      accept: 'application/json',
      'x-request-id': req.requestId ?? '',
    };

    if (req.headers.authorization) {
      headers.authorization = req.headers.authorization;
    }
    if (req.user) {
      headers['x-user-id'] = req.user.sub;
      headers['x-user-role'] = req.user.role;
      headers['x-user-email'] = req.user.email;
    }

    const hasBody = !['GET', 'HEAD'].includes(req.method.toUpperCase()) && req.body !== undefined;
    if (hasBody) {
      headers['content-type'] = 'application/json';
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);

    try {
      const upstream = await fetch(targetUrl, {
        method: req.method,
        headers,
        body: hasBody ? JSON.stringify(req.body) : undefined,
        signal: controller.signal,
      });

      const contentType = upstream.headers.get('content-type') ?? 'application/json';
      const bodyText = await upstream.text();

      res.status(upstream.status);
      res.setHeader('Content-Type', contentType);
      res.send(bodyText);
    } catch (err: unknown) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      res.status(isAbort ? 504 : 502).json({
        error: isAbort ? 'Upstream service timeout' : 'Upstream service unavailable',
        upstream: targetPrefix,
      });
    } finally {
      clearTimeout(timeout);
    }
  };
}

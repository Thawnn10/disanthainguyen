/**
 * ============================================================================
 * CLOUDFLARE PAGES FUNCTIONS — PURE STATELESS REVERSE PROXY (/api/*)
 * Dự án: Di Sản Thái Nguyên · Âm Vang Di Sản
 *
 * Kiến trúc:
 * - File này KHÔNG gắn Cloudflare D1 (không sử dụng env.DB) và KHÔNG chứa
 *   bất kỳ logic nghiệp vụ hay truy vấn cơ sở dữ liệu nào.
 * - Toàn bộ logic Chatbot Gemini (GEMINI_EXECUTOR), Đóng góp Cộng đồng và
 *   Quản trị Hệ thống (env.DB = disanthainguyen-contributions) đều nằm tại
 *   Cloudflare Worker chính: `disanthainguyen-backendd`.
 * - Proxy này chỉ chuyển tiếp (forward) các request `/api/*` từ domain
 *   Cloudflare Pages sang Worker `disanthainguyen-backendd` để đảm bảo
 *   Cookie `HttpOnly` hoạt động ổn định cùng Origin (First-Party Cookie) trên
 *   mọi trình duyệt (kể cả Safari iOS/macOS bật chặn Third-Party Cookie).
 * ============================================================================
 */

const DEFAULT_WORKER_ORIGIN = 'https://disanthainguyen-backendd.tathanh72727.workers.dev';
const BACKUP_AI_CHAT_URL = 'https://feature-kira-provider-3-3-0-disanthainguyen-backendd.tathanh72727.workers.dev/api/chat';

export async function onRequest(context) {
    const { request, env } = context;
    const incomingUrl = new URL(request.url);

    const workerOrigin = (env && env.WORKER_API_ORIGIN ? String(env.WORKER_API_ORIGIN) : DEFAULT_WORKER_ORIGIN)
        .trim()
        .replace(/\/+$/, '');

    const targetUrl = `${workerOrigin}${incomingUrl.pathname}${incomingUrl.search}`;

    const headers = new Headers(request.headers);
    headers.set('X-Forwarded-Host', incomingUrl.host);
    headers.set('X-Forwarded-Proto', incomingUrl.protocol.replace(':', ''));
    if (request.headers.get('CF-Connecting-IP')) {
        headers.set('X-Forwarded-Client-IP', request.headers.get('CF-Connecting-IP'));
    }

    const method = request.method.toUpperCase();
    const hasBody = method !== 'GET' && method !== 'HEAD';
    const bodyBuffer = hasBody ? await request.arrayBuffer() : undefined;
    const isAiChatPost = method === 'POST' && (incomingUrl.pathname === '/api/chat' || incomingUrl.pathname === '/api/heritage/ask');

    const upstreamReq = new Request(targetUrl, {
        method,
        headers,
        body: bodyBuffer ? bodyBuffer.slice(0) : undefined,
        redirect: 'manual'
    });

    let upstreamRes = null;
    try {
        upstreamRes = await fetch(upstreamReq);
    } catch (err) {
        if (!isAiChatPost) throw err;
    }

    if (
        isAiChatPost &&
        !request.headers.get('x-ai-failover-hop') &&
        (!upstreamRes || upstreamRes.status >= 500 || upstreamRes.status === 429 || upstreamRes.status === 408)
    ) {
        await upstreamRes?.body?.cancel?.();
        const backupUrl = (env && env.BACKUP_AI_CHAT_URL ? String(env.BACKUP_AI_CHAT_URL) : BACKUP_AI_CHAT_URL).trim();
        const backupHeaders = new Headers(headers);
        backupHeaders.set('x-ai-failover-hop', '1');
        upstreamRes = await fetch(new Request(backupUrl, {
            method: 'POST',
            headers: backupHeaders,
            body: bodyBuffer ? bodyBuffer.slice(0) : undefined,
            redirect: 'manual'
        }));
    }

    const resHeaders = new Headers(upstreamRes.headers);

    return new Response(upstreamRes.body, {
        status: upstreamRes.status,
        statusText: upstreamRes.statusText,
        headers: resHeaders
    });
}

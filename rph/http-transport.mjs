/**
 * 真实 HTTP 传输（最小实现）。
 *
 * 唯一职责：把 `{ url, method, headers, body }` 变成一个真实的网络请求，
 * 返回 `{ status, json }`。**不含任何 RP 业务逻辑。**
 *
 * 设计约束（来自 rph/model.mjs 的契约）：
 * - 这是模型适配器**唯一**的网络出口；
 * - `apiKey` 由调用方通过 headers 传入，本模块**不读环境变量、不读文件**；
 * - 本模块**不记录**任何请求/响应内容（避免 key 与正文进日志）。
 *
 * ⚠️ **本文件不包含任何调用示例。** 真实调用需要用户明确授权（预算 + provider）。
 * 详见 `docs/pending-decisions-for-user.md` A2。
 */

import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';

const DEFAULT_TIMEOUT_MS = 60000;
const MAX_BODY_BYTES = 4 * 1024 * 1024;

/**
 * 创建一个 `request` 函数，供 `createOpenAiCompatibleModel({ request })` 使用。
 *
 * @param {object} [options]
 * @param {number} [options.timeoutMs=60000] 单次请求超时（毫秒）。
 * @param {number} [options.maxBodyBytes=4MiB] 响应体上限，超过即失败。
 * @returns {(req: { url: string, method: string, headers: object, body: object }) => Promise<{ status: number, json: unknown }>}
 */
export function createHttpTransport(options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('create_http_transport_invalid: options');
  }
  const timeoutMs = normalizePositiveInt(options.timeoutMs, DEFAULT_TIMEOUT_MS);
  const maxBodyBytes = normalizePositiveInt(options.maxBodyBytes, MAX_BODY_BYTES);

  return function request({ url, method = 'POST', headers = {}, body }) {
    return new Promise((resolve, reject) => {
      let target;
      try {
        target = new URL(url);
      } catch {
        reject(new Error('http_transport_invalid_url'));
        return;
      }
      if (target.protocol !== 'https:' && target.protocol !== 'http:') {
        reject(new Error('http_transport_unsupported_protocol'));
        return;
      }

      const payload = body === undefined ? '' : JSON.stringify(body);
      const payloadBytes = Buffer.byteLength(payload, 'utf8');

      const requestFn = target.protocol === 'https:' ? httpsRequest : httpRequest;
      const req = requestFn(target, {
        method,
        headers: {
          ...headers,
          'Content-Length': payloadBytes
        }
      }, (res) => {
        const chunks = [];
        let received = 0;
        let aborted = false;

        res.on('data', (chunk) => {
          if (aborted) return;
          received += chunk.length;
          if (received > maxBodyBytes) {
            aborted = true;
            // 不把响应内容带进错误：可能是正文或错误详情。
            const error = new Error('http_transport_response_too_large');
            res.destroy();
            req.destroy(error);
            reject(error);
            return;
          }
          chunks.push(chunk);
        });

        res.on('end', () => {
          if (aborted) return;
          const text = Buffer.concat(chunks).toString('utf8');
          let json;
          try {
            json = text.length === 0 ? null : JSON.parse(text);
          } catch {
            // 保留 status，让上层按 rph_model_invalid('json') 处理。
            resolve({ status: res.statusCode ?? 0, json: null, invalidJson: true });
            return;
          }
          resolve({ status: res.statusCode ?? 0, json });
        });

        res.on('error', () => {
          reject(new Error('http_transport_response_error'));
        });
      });

      req.setTimeout(timeoutMs, () => {
        req.destroy(new Error('http_transport_timeout'));
      });

      req.on('error', (error) => {
        // 只暴露稳定码，不把底层 message 带出去（可能含 URL 或证书细节）。
        const code = error && typeof error.message === 'string'
          && /^http_transport_/.test(error.message)
          ? error.message
          : 'http_transport_failed';
        reject(new Error(code));
      });

      if (payloadBytes > 0) req.write(payload);
      req.end();
    });
  };
}

function normalizePositiveInt(value, fallback) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value <= 0 || value > Number.MAX_SAFE_INTEGER) {
    throw new TypeError('create_http_transport_invalid: positive integer expected');
  }
  return value;
}

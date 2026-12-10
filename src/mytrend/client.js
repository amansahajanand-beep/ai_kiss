import axios from "axios";
import FormData from "form-data";
import fs from "node:fs";
import { config } from "../config.js";
import { ApiError } from "../errors.js";

function toApiError(error) {
  if (error instanceof ApiError) return error;
  if (error.code === "ECONNABORTED" || error.code === "ETIMEDOUT") return new ApiError(504, "MyTrend request timed out");
  const data = error.response?.data;
  const message = data?.detail?.message || data?.detail || data?.error?.message || data?.message || error.message || "MyTrend request failed";
  const upstream = error.response?.status;
  const text = typeof message === "string" ? message : JSON.stringify(message);
  if (upstream === 400 || upstream === 422) return new ApiError(422, text);
  if (upstream === 404) return new ApiError(404, text);
  if (upstream === 429) return new ApiError(429, text);
  return new ApiError(502, text);
}

async function call(method, pathname, options = {}) {
  const { baseUrl, partnerKey } = config.mytrend;
  if (!baseUrl || !partnerKey) throw new ApiError(500, "MYTREND_API_URL / MYTREND_PARTNER_KEY are not configured");
  try {
    const response = await axios({
      method,
      url: `${baseUrl}${pathname}`,
      timeout: 90 * 1000,
      maxBodyLength: Infinity,
      ...options,
      headers: { ...options.headers, "X-API-Key": partnerKey },
    });
    return response.data;
  } catch (error) {
    throw toApiError(error);
  }
}

export const listTemplates = () => call("get", `/v1/categories/${encodeURIComponent(config.mytrend.category)}/templates`);

export const getStatus = (taskId) => call("get", `/v1/generate/${encodeURIComponent(taskId)}`);

/** files: [{ field, path, filename, mimetype }]; fields: plain form fields. Resolves with { task_id }. */
export function startGeneration(files, fields) {
  const form = new FormData();
  for (const f of files) form.append(f.field, fs.createReadStream(f.path), { filename: f.filename || "image", contentType: f.mimetype });
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) form.append(k, String(v));
  return call("post", `/v1/categories/${encodeURIComponent(config.mytrend.category)}/generate`, {
    data: form,
    headers: form.getHeaders(),
  });
}

/**
 * LLM client abstraction
 *
 * Supports three providers via LLM_PROVIDER env var:
 *   anthropic            (default) — Anthropic SDK, ANTHROPIC_API_KEY
 *   anthropic-compatible — Anthropic SDK with custom LLM_BASE_URL + LLM_API_KEY
 *   openai-compatible    — OpenAI chat/completions API with LLM_BASE_URL + LLM_API_KEY
 */

const path = require("path");

// Ensure .env is loaded even if this module is required first
const dotenvResult = require("dotenv").config({ path: path.join(__dirname, ".env") });
if (dotenvResult.parsed) {
  for (const [k, v] of Object.entries(dotenvResult.parsed)) {
    if (!process.env[k]) process.env[k] = v;
  }
}

function getProvider() {
  return (process.env.LLM_PROVIDER || "anthropic").toLowerCase().trim();
}

function getApiKey() {
  return process.env.LLM_API_KEY || process.env.ANTHROPIC_API_KEY;
}

function getBaseUrl() {
  return process.env.LLM_BASE_URL;
}

/**
 * Call the configured LLM provider.
 *
 * @param {string} model       Model name (e.g. "claude-opus-4-6" or "gpt-4o")
 * @param {Array}  messages    Array of {role, content} objects (OpenAI/Anthropic compatible)
 * @param {number} maxTokens   Maximum tokens to generate
 * @returns {Promise<string>}  The assistant's response text
 */
async function callLLM(model, messages, maxTokens) {
  const provider = getProvider();

  if (provider === "anthropic") {
    const Anthropic = require("@anthropic-ai/sdk");
    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    const message = await client.messages.create({ model, max_tokens: maxTokens, messages });
    // Skip thinking/reasoning blocks; find the first text block
    const textBlock = message.content?.find(b => b.type === "text" && b.text != null);
    if (textBlock) return textBlock.text;
    throw new Error(
      `anthropic: cannot extract text from response.\n` +
      `  content[0] = ${JSON.stringify(message.content?.[0])}\n` +
      `  stop_reason = ${message.stop_reason}`
    );
  }

  if (provider === "anthropic-compatible") {
    const Anthropic = require("@anthropic-ai/sdk");
    const baseURL = getBaseUrl();
    if (!baseURL) throw new Error("LLM_BASE_URL is required for anthropic-compatible provider");
    const client = new Anthropic({ apiKey: getApiKey(), baseURL });
    const message = await client.messages.create({ model, max_tokens: maxTokens, messages });
    // Find the first text block (skip thinking/reasoning blocks)
    const textBlock = message.content?.find(b => b.type === "text" && b.text != null);
    if (textBlock) return textBlock.text;
    // Some compatible proxies return content as a plain string
    if (typeof message.content === "string") return message.content;
    // Surface actual structure so the user can diagnose format mismatches
    const block = message.content?.[0];
    throw new Error(
      `anthropic-compatible: cannot extract text from response.\n` +
      `  content[0] = ${JSON.stringify(block)}\n` +
      `  stop_reason = ${message.stop_reason}\n` +
      `  Full message keys: ${Object.keys(message || {}).join(", ")}`
    );
  }

  if (provider === "openai-compatible") {
    const baseURL = (getBaseUrl() || "https://api.openai.com/v1").replace(/\/$/, "");
    const apiKey = getApiKey();
    if (!apiKey) throw new Error("LLM_API_KEY is required for openai-compatible provider");

    const response = await fetch(`${baseURL}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ model, max_tokens: maxTokens, messages }),
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`LLM API error ${response.status}: ${errText}`);
    }

    const data = await response.json();
    return data.choices[0].message.content;
  }

  throw new Error(`Unknown LLM_PROVIDER: "${provider}". Must be anthropic, anthropic-compatible, or openai-compatible.`);
}

/**
 * Resolve model name: env var takes priority over config.js default.
 * @param {string} envKey   e.g. "LLM_ANALYSIS_MODEL"
 * @param {string} fallback value from config.js
 */
function resolveModel(envKey, fallback) {
  return process.env[envKey] || fallback;
}

module.exports = { callLLM, getProvider, resolveModel };

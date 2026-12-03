'use strict';

function safeJsonParseObject(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(String(raw || '{}'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch (_) {
    return {};
  }
}

function extractResponseText(parsed) {
  if (!parsed || typeof parsed !== 'object') return '';
  if (typeof parsed.output_text === 'string' && parsed.output_text) return parsed.output_text;
  if (Array.isArray(parsed.output)) {
    const outTexts = [];
    for (const item of parsed.output) {
      if (!item || typeof item !== 'object') continue;
      if (item.type === 'message' && Array.isArray(item.content)) {
        for (const part of item.content) {
          if (part && (part.type === 'output_text' || part.type === 'text') && typeof part.text === 'string') {
            outTexts.push(part.text);
          }
        }
      }
    }
    if (outTexts.length) return outTexts.join('');
  }
  if (Array.isArray(parsed.content)) {
    const texts = parsed.content
      .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text);
    if (texts.length) return texts.join('');
  }
  const content = parsed.choices && parsed.choices[0]
    && ((parsed.choices[0].message && parsed.choices[0].message.content) || (parsed.choices[0].delta && parsed.choices[0].delta.content));
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((item) => (item && item.text) || '').filter(Boolean).join('');
  return '';
}

function extractMessageThinking(parsed) {
  if (parsed && Array.isArray(parsed.output)) {
    const summaries = [];
    for (const item of parsed.output) {
      if (!item || item.type !== 'reasoning' || !Array.isArray(item.summary)) continue;
      for (const s of item.summary) {
        if (s && typeof s.text === 'string' && s.text) summaries.push(s.text);
      }
    }
    if (summaries.length) return summaries.join('\n');
  }
  if (parsed && Array.isArray(parsed.content)) {
    const thoughts = parsed.content
      .filter((block) => block && block.type === 'thinking' && typeof block.thinking === 'string')
      .map((block) => block.thinking);
    if (thoughts.length) return thoughts.join('');
  }
  const message = parsed && parsed.choices && parsed.choices[0] && parsed.choices[0].message;
  if (!message) return '';
  if (typeof message.reasoning_content === 'string') return message.reasoning_content;
  if (typeof message.reasoning === 'string') return message.reasoning;
  return '';
}

function responseToolCalls(parsed) {
  if (parsed && Array.isArray(parsed.output)) {
    const respCalls = parsed.output
      .filter((item) => item && item.type === 'function_call' && typeof item.name === 'string')
      .map((item, index) => ({
        id: String(item.call_id || item.id || `call_${index}`),
        type: 'function',
        function: {
          name: item.name,
          arguments: typeof item.arguments === 'string' ? item.arguments : JSON.stringify(item.arguments || {}),
        },
      }));
    if (respCalls.length) return respCalls;
  }
  if (parsed && Array.isArray(parsed.content)) {
    const anthropicCalls = parsed.content
      .filter((block) => block && block.type === 'tool_use' && typeof block.name === 'string')
      .map((block, index) => ({
        id: String(block.id || `toolu_${index}`),
        type: 'function',
        function: {
          name: block.name,
          arguments: typeof block.input === 'string' ? block.input : JSON.stringify(block.input || {}),
        },
      }));
    if (anthropicCalls.length) return anthropicCalls;
  }
  const calls = parsed && parsed.choices && parsed.choices[0] && parsed.choices[0].message && parsed.choices[0].message.tool_calls;
  if (!Array.isArray(calls)) return [];
  return calls.filter((call) => call && call.function && typeof call.function.name === 'string').map((call, index) => ({
    id: String(call.id || `call_${index}`),
    type: 'function',
    function: {
      name: call.function.name,
      arguments: typeof call.function.arguments === 'string' ? call.function.arguments : JSON.stringify(call.function.arguments || {}),
    },
  }));
}

function usageCount(...values) {
  for (const value of values) {
    if (Number.isSafeInteger(value) && value >= 0) return value;
  }
  return null;
}

function normalizeUsage(usage) {
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return null;
  const promptDetails = usage.prompt_tokens_details || usage.input_tokens_details || {};
  const completionDetails = usage.completion_tokens_details || usage.output_tokens_details || {};
  const inputTokens = usageCount(usage.prompt_tokens, usage.input_tokens);
  const outputTokens = usageCount(usage.completion_tokens, usage.output_tokens);
  const cacheReadTokens = usageCount(
    usage.cache_hit_tokens,
    usage.cache_read_tokens,
    usage.cache_read_input_tokens,
    promptDetails.cached_tokens,
    promptDetails.cache_read_tokens,
    promptDetails.cache_read_input_tokens,
  );
  const cacheWriteTokens = usageCount(
    usage.cache_creation_input_tokens,
    usage.cache_write_tokens,
    promptDetails.cache_creation_tokens,
    promptDetails.cache_creation_input_tokens,
  );
  const reasoningTokens = usageCount(
    completionDetails.reasoning_tokens,
    usage.reasoning_tokens,
  );
  const predictedTokens = usageCount(
    completionDetails.accepted_prediction_tokens,
    usage.accepted_prediction_tokens,
    completionDetails.predicted_tokens,
    usage.predicted_tokens,
    completionDetails.speculative_tokens,
    usage.speculative_tokens,
  );
  const rejectedPredictedTokens = usageCount(
    completionDetails.rejected_prediction_tokens,
    usage.rejected_prediction_tokens,
  );
  const predictionTotal = predictedTokens == null || rejectedPredictedTokens == null
    ? null
    : predictedTokens + rejectedPredictedTokens;
  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    reasoningTokens,
    predictedTokens,
    rejectedPredictedTokens,
    predictionPercent: predictionTotal > 0 ? (predictedTokens / predictionTotal) * 100 : null,
  };
}

module.exports = {
  safeJsonParseObject,
  extractResponseText,
  extractMessageThinking,
  responseToolCalls,
  usageCount,
  normalizeUsage,
};

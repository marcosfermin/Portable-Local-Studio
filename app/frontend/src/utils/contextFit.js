// Keeps a chat request inside the loaded model's context window.
// Order of sacrifice: oldest turns first, then attached-file text in the newest message.
// The system prompt and the user's own question are always kept.

// Deliberately pessimistic (~3 chars per token) so code, non-English text and
// tokenizer differences don't push a "fitting" request over the limit.
export const CHARS_PER_TOKEN = 3;
const IMAGE_TOKENS = 1024; // rough cost of one image through a vision projector
const MESSAGE_OVERHEAD_TOKENS = 8; // chat-template tokens around each message

export function estimateRequestTokens(text) {
  return Math.ceil(String(text || "").length / CHARS_PER_TOKEN);
}

function messageTokens(message) {
  if (Array.isArray(message.content)) {
    return message.content.reduce((sum, part) => {
      if (part?.type === "image_url") return sum + IMAGE_TOKENS;
      return sum + estimateRequestTokens(part?.text);
    }, MESSAGE_OVERHEAD_TOKENS);
  }
  return MESSAGE_OVERHEAD_TOKENS + estimateRequestTokens(message.content);
}

const totalTokens = (messages) => messages.reduce((sum, m) => sum + messageTokens(m), 0);

function getText(message) {
  if (Array.isArray(message.content)) return message.content.find((p) => p?.type === "text")?.text || "";
  return String(message.content || "");
}

function withText(message, text) {
  if (Array.isArray(message.content)) {
    return { ...message, content: message.content.map((p) => (p?.type === "text" ? { ...p, text } : p)) };
  }
  return { ...message, content: text };
}

/**
 * @param {Array} messages  [system?, ...history, newestUser]
 * @param {object} opts
 * @param {number} opts.contextSize      model context window in tokens
 * @param {number} opts.reserveTokens    tokens kept free for the reply (and web results)
 * @param {string} [opts.attachmentText] the part of the newest message that may be cut
 * @returns {{ messages, droppedMessages, truncatedChars, estimatedTokens, fits }}
 */
export function fitMessagesToContext(messages, { contextSize, reserveTokens = 1024, attachmentText = "" } = {}) {
  const budget = Math.max(256, Number(contextSize || 4096) - reserveTokens);
  let result = messages.slice();
  let droppedMessages = 0;
  let truncatedChars = 0;

  const systemCount = result[0]?.role === "system" ? 1 : 0;

  // 1) Drop the oldest turns, keeping the newest message. Continue dropping until the
  //    history starts with a user turn, because many chat templates require that.
  while (totalTokens(result) > budget && result.length - systemCount > 1) {
    result.splice(systemCount, 1);
    droppedMessages += 1;
    while (result.length - systemCount > 1 && result[systemCount].role !== "user") {
      result.splice(systemCount, 1);
      droppedMessages += 1;
    }
  }

  // 2) Cut the attached-file text in the newest message. The caller may have trimmed
  //    the composed text, so match the attachment without its surrounding whitespace.
  //    If it still can't be found, cut from the end of the message instead.
  const lastIndex = result.length - 1;
  const overBy = totalTokens(result) - budget;
  if (overBy > 0) {
    const last = result[lastIndex];
    const text = getText(last);
    const target = String(attachmentText || "").trim();
    let start = target ? text.lastIndexOf(target) : -1;
    let length = target.length;
    if (start === -1) {
      // Keep the opening of the message (where the question usually is)
      const protectedChars = Math.min(text.length, 2000);
      start = protectedChars;
      length = text.length - protectedChars;
    }
    if (length > 0) {
      const removeChars = Math.min(length, overBy * CHARS_PER_TOKEN + 600);
      const cuttable = text.slice(start, start + length);
      const note = `\n\n[... content truncated: ${removeChars.toLocaleString()} of ${length.toLocaleString()} characters removed so the request fits the model's ${Number(contextSize).toLocaleString()}-token context. Load the model with a larger context size to include more ...]`;
      const shortened = cuttable.slice(0, length - removeChars) + note;
      result[lastIndex] = withText(last, text.slice(0, start) + shortened + text.slice(start + length));
      truncatedChars = removeChars;
    }
  }

  const estimatedTokens = totalTokens(result);
  return { messages: result, droppedMessages, truncatedChars, estimatedTokens, fits: estimatedTokens <= budget };
}

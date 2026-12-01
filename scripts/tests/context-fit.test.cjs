const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { pathToFileURL } = require("url");

const load = () => import(pathToFileURL(path.join(__dirname, "../../app/frontend/src/utils/contextFit.js")).href);

test("a large attachment is cut to fit the model's context and keeps the question", async () => {
  const { fitMessagesToContext, estimateRequestTokens } = await load();
  const doc = "\n[Attached File: big.txt]\n" + "lorem ipsum ".repeat(17000) + "\n"; // ~204k chars, ~52k tokens
  const question = "Summarize this file";
  const messages = [
    { role: "system", content: "You are helpful." },
    { role: "user", content: `${question}\n\n${doc}` },
  ];
  const result = fitMessagesToContext(messages, { contextSize: 16384, reserveTokens: 768, attachmentText: doc });
  assert.equal(result.fits, true);
  assert.ok(result.estimatedTokens <= 16384 - 768);
  assert.ok(result.truncatedChars > 0);
  const last = result.messages.at(-1).content;
  assert.ok(last.startsWith(question));
  assert.match(last, /content truncated/);
  assert.equal(result.messages[0].role, "system");
  assert.ok(estimateRequestTokens(last) < 16384);
});

// Mirrors TextChat.sendMessage: attachments are wrapped in newlines, then the whole text is trimmed
function composeLikeChat(question, files) {
  let documentContext = "";
  files.forEach(({ name, content }) => { documentContext += `\n[Attached File: ${name}]\n${content}\n`; });
  return { documentContext, text: [question, documentContext].filter(Boolean).join("\n\n").trim() };
}

for (const question of ["Summarize this file", ""]) {
  test(`attachments composed like the chat are cut to fit (question: ${question ? "yes" : "none"})`, async () => {
    const { fitMessagesToContext } = await load();
    const { documentContext, text } = composeLikeChat(question, [{ name: "big.pdf", content: "word ".repeat(42000) }]);
    const result = fitMessagesToContext(
      [{ role: "system", content: "You are a helpful local AI assistant." }, { role: "user", content: text }],
      { contextSize: 16384, reserveTokens: 768, attachmentText: documentContext },
    );
    assert.equal(result.fits, true);
    assert.ok(result.truncatedChars > 0);
    const last = result.messages.at(-1).content;
    if (question) assert.ok(last.startsWith(question));
    assert.match(last, /\[Attached File: big\.pdf\]/);
    assert.match(last, /content truncated/);
  });
}

test("text that can't be matched is still cut from the end, keeping the opening", async () => {
  const { fitMessagesToContext } = await load();
  const text = "My question first.\n" + "z".repeat(100000);
  const result = fitMessagesToContext([{ role: "user", content: text }], { contextSize: 8192, reserveTokens: 768, attachmentText: "not present" });
  assert.equal(result.fits, true);
  assert.ok(result.messages[0].content.startsWith("My question first."));
});

test("older turns are dropped before the new attachment is cut, and history starts with a user turn", async () => {
  const { fitMessagesToContext } = await load();
  const old = "x".repeat(30000);
  const messages = [
    { role: "system", content: "sys" },
    { role: "user", content: old },
    { role: "assistant", content: old },
    { role: "user", content: "short follow-up" },
    { role: "assistant", content: "ok" },
    { role: "user", content: "new question" },
  ];
  const result = fitMessagesToContext(messages, { contextSize: 4096, reserveTokens: 512 });
  assert.equal(result.fits, true);
  assert.equal(result.truncatedChars, 0);
  assert.ok(result.droppedMessages >= 2);
  assert.equal(result.messages[0].role, "system");
  assert.equal(result.messages[1].role, "user");
  assert.equal(result.messages.at(-1).content, "new question");
});

test("requests that already fit are left unchanged", async () => {
  const { fitMessagesToContext } = await load();
  const messages = [{ role: "user", content: "hi" }];
  const result = fitMessagesToContext(messages, { contextSize: 4096 });
  assert.deepEqual(result.messages, messages);
  assert.equal(result.droppedMessages, 0);
});

test("image parts are kept while the text part is cut", async () => {
  const { fitMessagesToContext } = await load();
  const doc = "y".repeat(60000);
  const messages = [{ role: "user", content: [{ type: "text", text: `q\n\n${doc}` }, { type: "image_url", image_url: { url: "data:x" } }] }];
  const result = fitMessagesToContext(messages, { contextSize: 8192, reserveTokens: 768, attachmentText: doc });
  assert.equal(result.fits, true);
  assert.equal(result.messages[0].content[1].type, "image_url");
  assert.ok(result.messages[0].content[0].text.startsWith("q\n\n"));
});

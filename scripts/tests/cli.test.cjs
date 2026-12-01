const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { createRequire } = require("module");

const ROOT = path.resolve(__dirname, "..", "..");
const cli = require("../cli/studio.cjs");
const { ingestPath } = require("../cli/ingest.cjs");

let fflate = null;
try { fflate = createRequire(path.join(ROOT, "app", "frontend", "package.json"))("fflate"); } catch (_) {}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "studio-cli-test-"));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test("argument parsing: repeatable files, short flags, booleans and --name=value", () => {
  const { positional, flags } = cli.parseArgs(["hello", "world", "-f", "a.pdf", "--file=b.docx", "--web", "-m", "qwen", "--temperature", "0.2", "--", "--not-a-flag"]);
  assert.deepEqual(positional, ["hello", "world", "--not-a-flag"]);
  assert.deepEqual(flags.file, ["a.pdf", "b.docx"]);
  assert.equal(flags.web, true);
  assert.equal(flags.model, "qwen");
  assert.equal(flags.temperature, "0.2");
  assert.throws(() => cli.parseArgs(["--temperature"]), /needs a value/);
  assert.throws(() => cli.parseArgs(["-z"]), /Unknown option/);
});

test("/attach path splitting respects quotes", () => {
  assert.deepEqual(cli.splitPaths(`a.pdf "my file.docx" 'x y.txt'`), ["a.pdf", "my file.docx", "x y.txt"]);
  assert.deepEqual(cli.splitPaths("~/notes.md"), ["~/notes.md"]);
});

test("user messages use the same attachment framing as the web chat", () => {
  const doc = { type: "document", name: "n.txt", content: "body" };
  const { message, documentContext } = cli.buildUserMessage("question", [doc]);
  assert.equal(documentContext, "\n[Attached File: n.txt]\nbody\n");
  // Same composition as TextChat.sendMessage: [question, documentContext].join("\n\n").trim()
  assert.equal(message.content, ["question", documentContext].join("\n\n").trim());
  const withImage = cli.buildUserMessage("", [{ type: "image", dataUrl: "data:image/png;base64,AA" }]).message;
  assert.equal(withImage.content[0].text, "Describe what is visible in the image.");
  assert.equal(withImage.content[1].type, "image_url");
});

function wav({ rate, channels, bits, float = false, frames }) {
  const bytes = bits / 8;
  const data = Buffer.alloc(frames * channels * bytes);
  for (let i = 0; i < frames; i += 1) {
    const v = Math.sin(i / 10) * 0.5;
    for (let c = 0; c < channels; c += 1) {
      const o = (i * channels + c) * bytes;
      if (float) data.writeFloatLE(v, o);
      else if (bits === 16) data.writeInt16LE(Math.round(v * 32767), o);
      else if (bits === 24) data.writeIntLE(Math.round(v * 8388607), o, 3);
    }
  }
  const h = Buffer.alloc(44);
  h.write("RIFF", 0, "ascii"); h.writeUInt32LE(36 + data.length, 4); h.write("WAVE", 8, "ascii");
  h.write("fmt ", 12, "ascii"); h.writeUInt32LE(16, 16); h.writeUInt16LE(float ? 3 : 1, 20); h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * channels * bytes, 28); h.writeUInt16LE(channels * bytes, 32); h.writeUInt16LE(bits, 34);
  h.write("data", 36, "ascii"); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

test("WAV files of any rate, channel count and depth are converted to Whisper's 16 kHz mono format", () => {
  const ready = wav({ rate: 16000, channels: 1, bits: 16, frames: 1600 });
  assert.equal(cli.isWhisperReadyWav(ready), true);
  for (const spec of [{ rate: 44100, channels: 2, bits: 16 }, { rate: 48000, channels: 2, bits: 32, float: true }, { rate: 22050, channels: 1, bits: 24 }]) {
    const input = wav({ ...spec, frames: spec.rate }); // one second
    assert.equal(cli.isWhisperReadyWav(input), false);
    const converted = cli.convertWavTo16k(input);
    assert.ok(converted, `converts ${JSON.stringify(spec)}`);
    assert.equal(cli.isWhisperReadyWav(converted), true);
    assert.equal(converted.readUInt32LE(40), 32000); // 16000 frames × 2 bytes
  }
  assert.equal(cli.convertWavTo16k(Buffer.from("not a wav file at all, definitely not")), null);
});

test("CLI file extraction handles text, unknown binaries and images without vision", async () => {
  fs.writeFileSync(path.join(tmp, "Makefile"), "all:\n\techo hi\n");
  fs.writeFileSync(path.join(tmp, "blob.bin"), Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 1, ...Buffer.from("VISIBLE_SYMBOL"), 0]));
  fs.writeFileSync(path.join(tmp, "pic.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  fs.writeFileSync(path.join(tmp, "doc.rtf"), "{\\rtf1\\ansi Hello\\par World}");
  assert.equal((await ingestPath(path.join(tmp, "Makefile"))).kind, "text");
  const bin = await ingestPath(path.join(tmp, "blob.bin"));
  assert.equal(bin.kind, "binary");
  assert.match(bin.content, /VISIBLE_SYMBOL/);
  assert.equal((await ingestPath(path.join(tmp, "pic.png"))).kind, "image-info");
  assert.equal((await ingestPath(path.join(tmp, "pic.png"), { supportsVision: true })).type, "image");
  assert.equal((await ingestPath(path.join(tmp, "doc.rtf"))).content, "Hello\nWorld");
});

test("CLI file extraction reads Office, OpenDocument and EPUB files", { skip: !fflate && "frontend packages not installed" }, async () => {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const zip = (name, entries) => {
    const file = path.join(tmp, name);
    fs.writeFileSync(file, fflate.zipSync(Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, fflate.strToU8(v)]))));
    return file;
  };
  const docx = await ingestPath(zip("a.docx", { "word/document.xml": `<w:document ${W}><w:body><w:p><w:pPr/><w:r><w:t>A &amp; B</w:t><w:tab/><w:t>C</w:t></w:r></w:p></w:body></w:document>` }));
  assert.equal(docx.content, "A & B\tC");
  const xlsx = await ingestPath(zip("b.xlsx", {
    "xl/workbook.xml": `<workbook><sheets><sheet name="S1"/></sheets></workbook>`,
    "xl/sharedStrings.xml": `<sst><si><t>x, y</t></si></sst>`,
    "xl/worksheets/sheet1.xml": `<worksheet><cols/><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="C1"><v>5</v></c></row></sheetData></worksheet>`,
  }));
  assert.equal(xlsx.content, `[Sheet: S1]\n"x, y",,5`);
  const pptx = await ingestPath(zip("c.pptx", { "ppt/presentation.xml": "<p/>", "ppt/slides/slide1.xml": `<s><a:p><a:pPr/><a:r><a:t>Hi</a:t></a:r></a:p></s>` }));
  assert.equal(pptx.content, "[Slide 1]\nHi");
  const odt = await ingestPath(zip("d.odt", { mimetype: "application/vnd.oasis.opendocument.text", "content.xml": "<x><text:h>T</text:h><text:p>P <text:span>q</text:span></text:p></x>" }));
  assert.equal(odt.content, "## T\nP q");
  const epub = await ingestPath(zip("e.epub", {
    mimetype: "application/epub+zip",
    "META-INF/container.xml": `<c><rootfile full-path="o/c.opf"/></c>`,
    "o/c.opf": `<p><item id="a" href="a.xhtml"/><itemref idref="a"/></p>`,
    "o/a.xhtml": "<html><body><p>Once &quot;upon&quot;</p></body></html>",
  }));
  assert.equal(epub.content, `Once "upon"`);
});

test("studio help works without a running studio, and commands report an unreachable studio", () => {
  const help = spawnSync(process.execPath, [path.join(ROOT, "scripts", "cli", "studio.cjs"), "help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /studio chat/);
  const status = spawnSync(process.execPath, [path.join(ROOT, "scripts", "cli", "studio.cjs"), "status"], {
    encoding: "utf8",
    env: { ...process.env, STUDIO_URL: "http://127.0.0.1:9", NO_COLOR: "1" },
  });
  assert.equal(status.status, 1);
  assert.match(status.stderr, /Can't reach the studio/);
});

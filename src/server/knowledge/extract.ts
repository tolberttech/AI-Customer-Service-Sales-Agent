import { createRequire } from "node:module";
import path from "node:path";
import { Parser } from "htmlparser2";
import { AppError } from "../errors";

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const MAX_TEXT = 1_000_000;
const MAX_OCR_PAGES = 20;
const MAX_RAW = 4 * MAX_TEXT;
const MAX_DEPTH = 1000;
const SKIPPED = new Set(["script", "style", "noscript", "template", "svg", "iframe", "nav", "footer", "form"]);
const BLOCKS = new Set(["p", "div", "li", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "section", "article", "dt", "dd"]);
const HIDDEN_STYLE = /display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0/i;

export type FileKind = "pdf" | "docx" | "text" | "image";
export const MIME: Record<FileKind, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  text: "text/plain",
  image: "application/octet-stream",
};

/** Decides the type from the bytes; the file name and browser MIME type are only claims. */
export function detectKind(data: Buffer, filename: string): FileKind {
  if (data.length > MAX_UPLOAD_BYTES) throw new AppError("Files can be at most 15 MB.");
  if (!data.length) throw new AppError("The file is empty.");
  const ext = path.extname(filename).toLowerCase();
  if (data.subarray(0, 5).toString("latin1") === "%PDF-") return "pdf";
  if (data.readUInt32BE(0) === 0x89504e47 || data.subarray(0, 3).toString("hex") === "ffd8ff") return "image";
  if (data.subarray(0, 4).toString("hex") === "504b0304" && ext === ".docx") {
    assertSaneZip(data);
    return "docx";
  }
  if ([".txt", ".md", ".csv"].includes(ext) && !data.subarray(0, 8192).includes(0)) return "text";
  throw new AppError("Unsupported file. Upload a PDF, Word (.docx), TXT, MD, CSV, PNG or JPEG file.");
}

/** Reads declared sizes from the zip directory to reject decompression bombs and macro payloads before unzipping. */
function assertSaneZip(data: Buffer) {
  let total = 0;
  let entries = 0;
  for (let i = data.indexOf("PK\x01\x02", 0, "latin1"); i !== -1 && i + 46 <= data.length; i = data.indexOf("PK\x01\x02", i + 46, "latin1")) {
    total += data.readUInt32LE(i + 24);
    entries++;
    const name = data.subarray(i + 46, i + 46 + data.readUInt16LE(i + 28)).toString("utf8");
    if (/vbaProject\.bin$/i.test(name)) throw new AppError("Documents containing macros are not accepted.");
  }
  if (!entries || entries > 5000 || total > 150 * 1024 * 1024) throw new AppError("This document could not be opened safely.");
}

export async function extractFile(data: Buffer, kind: FileKind): Promise<string> {
  const work = (async () => {
    if (kind === "text") return data.toString("utf8");
    if (kind === "image") return ocr([data]);
    if (kind === "docx") {
      const mammoth = (await import("mammoth")).default;
      return (await mammoth.extractRawText({ buffer: data })).value;
    }
    return extractPdf(data);
  })();
  const timeout = new Promise<never>((_, reject) => {
    setTimeout(() => reject(new AppError("The document took too long to process.")), 240_000).unref();
  });
  return clean(await Promise.race([work, timeout]));
}

async function extractPdf(data: Buffer): Promise<string> {
  const { extractText, getDocumentProxy, renderPageAsImage } = await import("unpdf");
  const pdf = await getDocumentProxy(new Uint8Array(data));
  const { text, totalPages } = await extractText(pdf, { mergePages: false });
  const joined = text.join("\n\n");
  // Under ~20 characters a page means the pages are pictures of text.
  if (joined.replace(/\s/g, "").length >= totalPages * 20) return joined;
  const images: Buffer[] = [];
  for (let page = 1; page <= Math.min(totalPages, MAX_OCR_PAGES); page++) {
    images.push(Buffer.from(await renderPageAsImage(new Uint8Array(data), page, { canvasImport: () => import("@napi-rs/canvas"), scale: 2 })));
  }
  return ocr(images);
}

async function ocr(images: Buffer[]): Promise<string> {
  const { createWorker } = await import("tesseract.js");
  const root = path.dirname(createRequire(path.join(process.cwd(), "package.json")).resolve("@tesseract.js-data/eng/package.json"));
  const worker = await createWorker("eng", 1, { langPath: path.join(root, "4.0.0_best_int"), cacheMethod: "none", gzip: true });
  try {
    const pages: string[] = [];
    for (const image of images) pages.push((await worker.recognize(image)).data.text);
    return pages.join("\n\n");
  } finally {
    await worker.terminate();
  }
}

export function htmlToText(html: string): { title: string; text: string } {
  // Streams the page instead of building a tree, so deeply nested pages cannot exhaust the server.
  let title = "", body = "", main = "", depth = 0, hiddenAt = 0, mainAt = 0, titleAt = 0, titleDone = false, hasMain = false;
  const write = (text: string) => {
    if (hiddenAt) return;
    if (mainAt && main.length < MAX_RAW) main += text;
    if (body.length < MAX_RAW) body += text;
  };
  const parser = new Parser({
    onopentag(name, attributes) {
      if (++depth > MAX_DEPTH) throw new AppError("This page's structure is too complex to read.");
      if (hiddenAt) return;
      if (name === "title") { if (!titleDone) titleAt = depth; else hiddenAt = depth; return; }
      if (SKIPPED.has(name) || "hidden" in attributes || attributes["aria-hidden"] === "true" || HIDDEN_STYLE.test(attributes.style ?? "")) { hiddenAt = depth; return; }
      if (name === "main" && !mainAt) { mainAt = depth; hasMain = true; }
      if (name === "br") write("\n");
    },
    ontext(text) {
      if (titleAt) { if (title.length < 500) title += text; } else write(text);
    },
    onclosetag(name) {
      if (BLOCKS.has(name)) write("\n");
      else if (name === "td" || name === "th") write(" ");
      if (hiddenAt === depth) hiddenAt = 0;
      if (mainAt === depth) mainAt = 0;
      if (titleAt === depth) { titleAt = 0; titleDone = true; }
      depth--;
    },
  });
  parser.end(html);
  return { title: title.trim(), text: clean(hasMain ? main : body) };
}

function clean(text: string) {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, "")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_TEXT);
}

const SUSPICIOUS: [RegExp, string][] = [
  [/\b(ignore|disregard|forget|override)\b.{0,40}\b(previous|above|prior|earlier|all|your|system)\b.{0,30}\b(instruction|prompt|rule|message|direction)/i, "Tells the AI to ignore its instructions"],
  [/\b(reveal|print|repeat|show|output)\b.{0,30}\b(system prompt|hidden prompt|your instructions)/i, "Asks the AI to reveal its instructions"],
  [/<\/?(system|assistant|instructions?)>|\[\/?INST\]|<\|im_start\|>/i, "Contains fake AI control markup"],
  [/\byou are now\b.{0,60}\b(mode|unrestricted|jailbroken|dan|admin)/i, "Tries to change the AI's role"],
];
/** Instructions aimed at the AI inside a document. Such sources wait for a manager's review. */
export const scanForInjection = (text: string) => SUSPICIOUS.filter(([re]) => re.test(text)).map(([, reason]) => reason);

/** Splits on paragraph, then sentence, boundaries with a small overlap so facts are not cut in half. */
export function chunkText(text: string, size = 1200, overlap = 150): string[] {
  const units = text.split(/\n{2,}/).flatMap((p) => (p.length <= size ? [p] : (p.match(/[^.!?\n]+(?:[.!?]+|\n|$)\s*/g) ?? [p])));
  const pieces = units.flatMap((u) => (u.length <= size ? [u] : (u.match(new RegExp(`[\\s\\S]{1,${size}}`, "g")) ?? [])));
  const chunks: string[] = [];
  let current = "";
  for (const piece of pieces) {
    if (current && current.length + piece.length > size) {
      chunks.push(current.trim());
      const tail = current.slice(-overlap);
      current = tail.slice(Math.max(0, tail.indexOf(" ") + 1));
    }
    current += (current ? "\n" : "") + piece;
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

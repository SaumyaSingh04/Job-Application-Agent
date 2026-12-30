import mammoth from "mammoth";
import { PDFParse } from "pdf-parse";

export const PDF = "application/pdf";
export const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export class ResumeError extends Error {}

/** Identifies the file by its leading bytes; the client's MIME type is not trusted. */
export function detectResumeType(data: Buffer): typeof PDF | typeof DOCX | null {
  if (data.subarray(0, 5).toString("latin1") === "%PDF-") return PDF;
  if (data.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) return DOCX;
  return null;
}

export async function extractResumeText(data: Buffer): Promise<{ mimeType: string; text: string }> {
  const mimeType = detectResumeType(data);
  if (!mimeType) throw new ResumeError("Upload a PDF or DOCX file.");

  let raw: string;
  try {
    raw = mimeType === PDF ? await readPdf(data) : (await mammoth.extractRawText({ buffer: data })).value;
  } catch {
    throw new ResumeError("This file could not be read. It may be damaged or password-protected.");
  }

  // PostgreSQL text columns reject NUL characters.
  const text = raw.replaceAll("\u0000", "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (text.length < 50) {
    throw new ResumeError("No readable text found. Scanned images are not supported.");
  }
  return { mimeType, text };
}

async function readPdf(data: Buffer): Promise<string> {
  const parser = new PDFParse({ data: new Uint8Array(data) });
  try {
    return (await parser.getText({ pageJoiner: "" })).text;
  } finally {
    await parser.destroy();
  }
}

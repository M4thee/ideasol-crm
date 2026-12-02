import { readFile } from "node:fs/promises";
import path from "node:path";
export async function instructionPdf() {
  return readFile(
    path.join(process.cwd(), "assets/grants/pme2/04-Instrukcja-podpisania.pdf"),
  );
}

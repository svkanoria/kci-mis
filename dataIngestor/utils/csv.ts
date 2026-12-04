import { parse } from "csv-parse";
import fs from "fs";

export async function getMissingCSVColumns(
  filePath: string,
  expectedColumns: string[],
): Promise<string[]> {
  const fileStream = fs.createReadStream(filePath);
  const parser = fileStream.pipe(parse({ to_line: 1, bom: true }));

  try {
    for await (const headerRow of parser) {
      const presentColumns = new Set(
        (headerRow as string[]).map((col) => col.trim()),
      );
      return expectedColumns.filter((col) => !presentColumns.has(col));
    }
    return expectedColumns;
  } finally {
    fileStream.destroy();
  }
}
